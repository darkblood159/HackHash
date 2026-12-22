'use client';

// src/components/queue/QueueForm.tsx
//
// Submit many DIFFERENT hacks in one go. Every row is an ordinary PENDING
// submission sent one at a time through POST /api/submissions under a bulk
// batch (so admins can reject a bad batch in one step), followed by its patch.
// ROMs are hashed here and never uploaded.
import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { BaseRomPicker, type SelectedBaseRom } from '@/components/BaseRomPicker';
import { AuthorsPicker, type SelectedAuthor } from '@/components/AuthorsPicker';
import { FranchisePicker, type SelectedFranchise } from '@/components/FranchisePicker';
import { TagsEditor } from '@/components/TagsEditor';
import { LanguagePicker } from '@/components/LanguagePicker';
import { MappingsSection, type MappingValues } from '@/components/MappingsSection';
import { IgdbSuggest, type IgdbSuggestion } from '@/components/IgdbSuggest';
import { BulkDropZone, inputClass } from '@/components/bulk/ui';
import { PLATFORMS, PLATFORM_LABELS } from '@/types';
import { TRANSLATION_TRIGGER_SLUGS } from '@/lib/tags';
import { describeValidationError } from '@/lib/fieldLabels';
import { computeAllHashes } from '@/lib/romHash';
import { expandMixed } from '@/lib/bulkIntake';
import { sha1Hex } from '@/lib/patchTypes';
import { CHUNKED_UPLOAD_THRESHOLD_BYTES } from '@/lib/patchUploadChunking';
import { hackNameFromFilename, versionFromFilename } from '@/lib/bulkPairing';
import { buildCreatePayload, isValidReleaseDate, type BulkHeader, type BulkRow, type PatchEntry } from '@/lib/bulkRowState';
import { guessPlatform, hackKey, pairQueuePatches, queueOrder } from '@/lib/queueState';
import { attachPatch } from '@/lib/attachPatch';

interface Details {
  platform: string;
  baseRom: SelectedBaseRom | null;
  sourceUrl: string;
  description: string;
  releaseDate: string;
  tags: string[];
  translationLanguages: string[];
  authors: SelectedAuthor[];
  franchise: SelectedFranchise | null;
}

interface Row extends Details {
  key: string;
  file: File;
  hash: { crc32: string; md5: string; sha1: string } | null;
  progress: number;
  hashError: string | null;
  hackName: string;
  version: string;
  mappings: MappingValues;
  igdb: IgdbSuggestion | null;
  patchKey: string | null;
  duplicate: { id: string; hackName: string; version: string } | null;
  selected: boolean;
  open: boolean;
  status: 'waiting' | 'sending' | 'created' | 'done' | 'failed';
  message: string | null;
  submissionId: string | null;
  batchId: string | null;
}

type NameCheck = { exact: boolean; near: string | null };

const emptyDetails: Details = {
  platform: '', baseRom: null, sourceUrl: '', description: '', releaseDate: '',
  tags: [], translationLanguages: [], authors: [], franchise: null,
};

const isHttpUrl = (v: string) => /^https?:\/\/\S+\.\S+/i.test(v.trim());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let nextKey = 0;

function dropBaseGuess(row: Row): Row {
  if (row.igdb?.source !== 'base' || row.igdb.igdbId !== row.mappings.igdbId) return row;
  return { ...row, igdb: null, mappings: { ...row.mappings, igdbId: undefined } };
}

export function QueueForm() {
  const { status } = useSession();
  const router = useRouter();

  // The ref is the truth; async loops read it, React state only re-renders.
  const rowsRef = useRef<Row[]>([]);
  const patchesRef = useRef<PatchEntry[]>([]);
  const [, setTick] = useState(0);
  const render = () => setTick((n) => n + 1);
  const rows = rowsRef.current;
  const patches = patchesRef.current;
  const patchRow = (key: string, change: Partial<Row>) => {
    rowsRef.current = rowsRef.current.map((r) => {
      if (r.key !== key) return r;
      const next = { ...r, ...change };
      // A guess verified from one base ROM doesn't carry over to another.
      if ('baseRom' in change && change.baseRom?.id !== r.baseRom?.id) return dropBaseGuess(next);
      return next;
    });
    render();
  };

  const [bulk, setBulk] = useState<{ enabled: boolean; disabledMessage: string | null; limits: { maxRows: number; maxBatchesPerDay: number } } | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [shared, setShared] = useState<Details & { version: string }>({ ...emptyDetails, version: '' });
  const [names, setNames] = useState<Record<string, NameCheck>>({});
  const [nameRetry, setNameRetry] = useState(0);
  const [accepted, setAccepted] = useState<Record<string, true>>({});
  const [sending, setSending] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const stopRef = useRef(false);
  const batchRef = useRef<{ id: string; count: number } | null>(null);
  const hashChain = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (status !== 'authenticated') return;
    fetch('/api/submissions/batches')
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setBulk)
      .catch(() => setBanner("Couldn't load your upload limits. Reload the page."));
  }, [status]);

  useEffect(() => {
    if (!sending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [sending]);

  // "Is this hack already here, or nearly?" Once per distinct name + platform.
  const wanted = Array.from(new Set(rows.filter((r) => r.hackName.trim().length > 1 && r.platform && !r.submissionId).map(hackKey)));
  const missing = wanted.filter((k) => !names[k]);
  const missingSig = missing.join('\n');
  useEffect(() => {
    if (!missingSig) return;
    let stale = false;
    const timer = setTimeout(async () => {
      let failed = false;
      for (const key of missingSig.split('\n')) {
        const row = rowsRef.current.find((r) => hackKey(r) === key);
        if (!row || stale) continue;
        const res = await fetch(`/api/submissions/check-similar-name?name=${encodeURIComponent(row.hackName.trim())}&platform=${row.platform}`).catch(() => null);
        if (!res?.ok) {
          failed = true;
          continue;
        }
        const data = await res.json();
        if (!stale) setNames((n) => ({ ...n, [key]: { exact: !!data.exactMatch, near: data.exactMatch ? null : data.suggestions?.[0]?.name ?? null } }));
      }
      if (failed && !stale) {
        await sleep(5000);
        if (!stale) setNameRetry((n) => n + 1);
      }
    }, 900);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [missingSig, nameRetry]);

  const pair = () => {
    const taken = new Set(rowsRef.current.map((r) => r.patchKey).filter(Boolean));
    const found = pairQueuePatches(
      rowsRef.current.filter((r) => !r.patchKey && !r.submissionId).map((r) => ({ key: r.key, filename: r.file.name, version: r.version })),
      patchesRef.current.filter((p) => !taken.has(p.key)).map((p) => ({ key: p.key, filename: p.filename }))
    );
    rowsRef.current = rowsRef.current.map((r) => (found.has(r.key) ? { ...r, patchKey: found.get(r.key)! } : r));
    render();
  };

  /** One drop box for both: each file is sorted into ROMs or patches. */
  const addFiles = async (files: File[]) => {
    for (const dropped of files) {
      const { roms, patches: found, notes: n } = await expandMixed(dropped);
      if (n.length) setNotes((old) => [...old, ...n]);
      for (const file of roms) {
        const key = `r${++nextKey}`;
        rowsRef.current = [...rowsRef.current, {
          ...emptyDetails, key, file, hash: null, progress: 0, hashError: null,
          hackName: hackNameFromFilename(file.name), version: versionFromFilename(file.name) ?? '',
          platform: guessPlatform(file.name), mappings: {}, igdb: null, patchKey: null, duplicate: null,
          selected: true, open: false, status: 'waiting', message: null, submissionId: null, batchId: null,
        }];
        render();
        // One hash at a time: several large ROMs at once can exhaust a phone.
        hashChain.current = hashChain.current.then(async () => {
          if (!rowsRef.current.some((r) => r.key === key)) return;
          try {
            const hash = await computeAllHashes(file, (p) => patchRow(key, { progress: p }));
            patchRow(key, { hash });
            const res = await fetch(`/api/submissions/check-duplicate?sha1=${hash.sha1}`).catch(() => null);
            const data = res?.ok ? await res.json() : null;
            if (data?.duplicate) patchRow(key, { duplicate: data.duplicate });
          } catch {
            patchRow(key, { hashError: "Couldn't read this file." });
          }
        });
      }
      for (const { file, patchType } of found) {
        // Large patches are hashed by the server on upload instead.
        const sha1 = file.size > CHUNKED_UPLOAD_THRESHOLD_BYTES ? null : await sha1Hex(file).catch(() => null);
        patchesRef.current = [...patchesRef.current, { key: `p${++nextKey}`, file, filename: file.name, patchType, sha1, error: null }];
      }
    }
    pair();
  };

  const problems = (row: Row): string[] => {
    const out: string[] = [];
    const key = hackKey(row);
    if (row.hashError) out.push(row.hashError);
    else if (!row.hash) out.push('Still reading the file.');
    if (row.duplicate) out.push(`Already in HackHash as ${row.duplicate.hackName} v${row.duplicate.version}.`);
    if (!row.hackName.trim()) out.push('Needs a hack name.');
    else if (row.hackName.trim().length > 200) out.push('Hack name is too long.');
    if (!row.version.trim()) out.push('Needs a version.');
    else if (row.version.trim().length > 50) out.push('Version is too long.');
    if (!row.platform) out.push('Needs a platform.');
    if (!row.baseRom) out.push('Needs a base ROM.');
    if (!isHttpUrl(row.sourceUrl)) out.push('Needs a source URL (https://…).');
    if (row.releaseDate && !isValidReleaseDate(row.releaseDate, new Date().getFullYear())) out.push('Check the release date.');
    if (row.hash && rows.some((o) => o.key !== row.key && o.hash?.sha1 === row.hash!.sha1)) out.push('The same file is in the list twice.');
    if (rows.some((o) => o.key !== row.key && o.version.trim() && hackKey(o) === key && o.version.trim().toLowerCase() === row.version.trim().toLowerCase())) {
      out.push('Two rows are the same hack and version.');
    }
    if (row.hackName.trim().length > 1 && row.platform && !names[key]) out.push('Checking the name…');
    if (names[key]?.near && !accepted[key]) out.push('Similar name already exists (see below).');
    return out;
  };

  const unsent = rows.filter((r) => r.status !== 'done');
  const ready = unsent.filter((r) => r.submissionId || problems(r).length === 0);
  const selected = rows.filter((r) => r.selected && !r.submissionId);

  /** Runs a request, sitting out any "slow down" answer that says how long to wait. */
  const patiently = async (label: string, request: () => Promise<Response>) => {
    for (;;) {
      const res = await request();
      const wait = Number(res.headers.get('Retry-After'));
      if (res.status !== 429 || !(wait > 0) || stopRef.current) return res;
      for (let left = Math.min(wait, 900); left > 0 && !stopRef.current; left--) {
        setBanner(`Rate limit reached. Continuing ${label} in ${left}s…`);
        await sleep(1000);
      }
      setBanner(null);
    }
  };

  const openBatch = async (platform: string) => {
    if (batchRef.current && batchRef.current.count < bulk!.limits.maxRows) return batchRef.current;
    const res = await fetch('/api/submissions/batches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hackName: 'Mixed hacks (queue)', platform }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? "Couldn't start a batch.");
    batchRef.current = { id: data.batch.id, count: 0 };
    return batchRef.current;
  };

  const sendPatch = async (row: Row) => {
    const patch = patchesRef.current.find((p) => p.key === row.patchKey);
    if (!patch) return patchRow(row.key, { status: 'done', message: null });
    for (let attempt = 1; ; attempt++) {
      const result = await attachPatch(row.submissionId!, patch.file, {
        batchId: row.batchId ?? undefined,
        onPercent: (p) => patchRow(row.key, { message: `Uploading patch ${p}%` }),
      });
      if (result.ok) return patchRow(row.key, { status: 'done', message: null });
      // The chunked path doesn't say how long to wait, so assume a minute.
      if (result.status === 429 && attempt <= 12 && !stopRef.current) {
        const wait = result.retryAfterSeconds ?? 60;
        patchRow(row.key, { message: `Patch waiting ${wait}s for the rate limit` });
        await sleep(wait * 1000);
        continue;
      }
      return patchRow(row.key, { status: 'created', message: `Submitted, but the patch failed: ${result.message}` });
    }
  };

  const send = async () => {
    stopRef.current = false;
    setSending(true);
    setBanner(null);
    try {
      for (const { key } of queueOrder(ready)) {
        if (stopRef.current) break;
        let row = rowsRef.current.find((r) => r.key === key)!;
        if (!row.submissionId) {
          // A row that already has a batch may have been created on a lost
          // response; the same batch id makes the server answer "already done".
          const batchId = row.batchId ?? (await openBatch(row.platform)).id;
          patchRow(key, { status: 'sending', batchId, message: null, open: false });
          const patch = patchesRef.current.find((p) => p.key === row.patchKey) ?? null;
          const header: BulkHeader = {
            hackName: row.hackName, platform: row.platform, description: row.description, sourceUrl: row.sourceUrl,
            releasePageUrl: '', githubUrl: '', tags: row.tags, translationLanguages: row.translationLanguages,
            mappings: row.mappings, baseRomId: row.baseRom!.id, authorIds: row.authors.map((a) => a.id),
            legacyAuthor: null, franchiseId: row.franchise?.id ?? null,
          };
          const bulkRow = { version: row.version, releaseDate: row.releaseDate, changelog: '', sourceUrl: '', filename: row.file.name, fileSize: row.file.size, hash: row.hash } as BulkRow;
          const payload = buildCreatePayload({ header, row: bulkRow, patch, batchId });
          if (row.igdb && row.igdb.igdbId === row.mappings.igdbId && row.igdb.igdbSlug) payload.igdbSlug = row.igdb.igdbSlug;

          const res = await patiently('submitting', () =>
            fetch('/api/submissions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
          );
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            const message = describeValidationError(data.details) ?? data.error ?? 'Submission failed.';
            patchRow(key, { status: 'failed', message });
            if (/batch/i.test(message)) {
              batchRef.current = null; // expired or full: the retry starts a new one
              patchRow(key, { batchId: null });
            }
            // These refuse every following row too.
            if ([401, 403, 429, 503].includes(res.status)) throw new Error(message);
            continue;
          }
          if (batchRef.current?.id === batchId) batchRef.current.count++;
          patchRow(key, { status: 'created', submissionId: data.submission.id, selected: false });
          row = rowsRef.current.find((r) => r.key === key)!;
        }
        await sendPatch(row);
      }
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Sending stopped.');
    } finally {
      setSending(false);
    }
  };

  const applyShared = () => {
    const picked = new Set(selected.map((r) => r.key));
    rowsRef.current = rowsRef.current.map((r) => {
      if (!picked.has(r.key)) return r;
      const platform = shared.platform || r.platform;
      const next: Row = {
        ...r,
        // Closed, so a mounted picker can't clear the base ROM being applied.
        open: false,
        platform,
        // A base ROM only fits its own platform.
        baseRom: shared.baseRom && shared.platform === platform ? shared.baseRom : r.platform === platform ? r.baseRom : null,
        version: shared.version || r.version,
        sourceUrl: shared.sourceUrl || r.sourceUrl,
        description: shared.description || r.description,
        releaseDate: shared.releaseDate || r.releaseDate,
        tags: shared.tags.length ? shared.tags : r.tags,
        translationLanguages: shared.translationLanguages.length ? shared.translationLanguages : r.translationLanguages,
        authors: shared.authors.length ? shared.authors : r.authors,
        franchise: shared.franchise ?? r.franchise,
      };
      return next.baseRom?.id !== r.baseRom?.id ? dropBaseGuess(next) : next;
    });
    pair();
  };

  const detailFields = (d: Details, set: (c: Partial<Details>) => void) => (
    <div className="space-y-3">
      <select className={inputClass} value={d.platform} onChange={(e) => set({ platform: e.target.value, baseRom: null })}>
        <option value="">Platform…</option>
        {PLATFORMS.map((p) => <option key={p} value={p}>{PLATFORM_LABELS[p]}</option>)}
      </select>
      {d.platform ? (
        <div><p className="text-xs text-text-muted mb-1">Base ROM</p>
          <BaseRomPicker platform={d.platform} value={d.baseRom} onChange={(baseRom) => set({ baseRom })} /></div>
      ) : <p className="text-xs text-text-muted">Choose a platform to pick a base ROM.</p>}
      <input className={inputClass} type="url" placeholder="Source URL (required)" value={d.sourceUrl} onChange={(e) => set({ sourceUrl: e.target.value })} />
      <textarea className={inputClass} rows={2} maxLength={5000} placeholder="Description" value={d.description} onChange={(e) => set({ description: e.target.value })} />
      <label className="block text-xs text-text-muted">Release date
        <input className={inputClass} type="date" value={d.releaseDate} onChange={(e) => set({ releaseDate: e.target.value })} /></label>
      <div><p className="text-xs text-text-muted mb-1">Authors</p>
        <AuthorsPicker value={d.authors} onChange={(authors) => set({ authors })} /></div>
      <div><p className="text-xs text-text-muted mb-1">Franchise</p>
        <FranchisePicker value={d.franchise} onChange={(franchise) => set({ franchise })} /></div>
      <TagsEditor value={d.tags} onChange={(tags) => set({ tags })} />
      {d.tags.some((t) => TRANSLATION_TRIGGER_SLUGS.includes(t)) && (
        <LanguagePicker value={d.translationLanguages} onChange={(translationLanguages) => set({ translationLanguages })} />
      )}
    </div>
  );

  if (status === 'loading') return null;
  if (status === 'unauthenticated') {
    return <Button onClick={() => router.push(`/auth/signin?callbackUrl=${encodeURIComponent('/submit/queue')}`)}>Sign in</Button>;
  }
  if (bulk && !bulk.enabled) return <p className="text-sm text-status-pending">{bulk.disabledMessage}</p>;

  return (
    <div className="space-y-5">
      {!sending && (
        <BulkDropZone
          label="Drop patched ROMs and patch files"
          hint="Told apart automatically and matched by file name. Archives are opened. ROMs are never uploaded."
          onFiles={(f) => void addFiles(f)}
        />
      )}
      {notes.length > 0 && (
        <div className="text-xs text-status-pending space-y-1">
          {notes.map((n, i) => <p key={i}>{n}</p>)}
          <button type="button" className="underline" onClick={() => setNotes([])}>Clear</button>
        </div>
      )}
      {bulk && <p className="text-xs text-text-muted">Your limit: {bulk.limits.maxRows * bulk.limits.maxBatchesPerDay} hacks a day. Long lists pause for the rate limit and carry on. Keep this page open; the list is not saved.</p>}

      {selected.length > 0 && !sending && (
        <details className="border border-border rounded-lg">
          <summary className="px-4 py-3 cursor-pointer text-sm font-medium">Set details for {selected.length} selected</summary>
          <div className="px-4 pb-4 space-y-3">
            <p className="text-xs text-text-muted">Only the fields you fill in are applied. Pick the platform to set a base ROM.</p>
            <input className={inputClass} maxLength={50} placeholder="Version (e.g. 1.0)" value={shared.version} onChange={(e) => setShared((s) => ({ ...s, version: e.target.value }))} />
            {detailFields(shared, (c) => setShared((s) => ({ ...s, ...c })))}
            <Button type="button" variant="secondary" onClick={applyShared}>Apply to {selected.length}</Button>
          </div>
        </details>
      )}

      {rows.length > 0 && !sending && (
        <div className="flex gap-4 text-xs">
          <button type="button" className="underline" onClick={() => { rowsRef.current = rows.map((r) => ({ ...r, selected: !r.submissionId })); render(); }}>Select all</button>
          <button type="button" className="underline" onClick={() => { rowsRef.current = rows.map((r) => ({ ...r, selected: false })); render(); }}>Select none</button>
        </div>
      )}

      {rows.map((row) => {
        const locked = sending || !!row.submissionId;
        const issues = row.submissionId ? [] : problems(row);
        const key = hackKey(row);
        const name = names[key];
        const sameBase = row.baseRom ? rows.filter((o) => !o.submissionId && o.baseRom?.id === row.baseRom!.id && !o.mappings.igdbId) : [];
        const verify = (s: IgdbSuggestion, keys: string[]) => {
          rowsRef.current = rowsRef.current.map((r) => (keys.includes(r.key) ? { ...r, igdb: s, mappings: { ...r.mappings, igdbId: s.igdbId } } : r));
          render();
        };
        return (
          <div key={row.key} className="p-3 rounded-lg border border-border bg-bg-surface space-y-2">
            <div className="flex items-center gap-2">
              {!locked && <input type="checkbox" aria-label="Select" checked={row.selected} onChange={(e) => patchRow(row.key, { selected: e.target.checked })} />}
              <span className="text-xs font-mono text-text-muted truncate flex-1">{row.file.name}</span>
              {!locked && <button type="button" className="text-xs text-status-rejected" onClick={() => { rowsRef.current = rowsRef.current.filter((r) => r.key !== row.key); render(); }}>Remove</button>}
            </div>
            <div className="flex gap-2">
              <input className={inputClass} disabled={locked} placeholder="Hack name" value={row.hackName} onChange={(e) => patchRow(row.key, { hackName: e.target.value })} />
              <input className={`${inputClass} !w-24`} disabled={locked} maxLength={50} placeholder="Version" value={row.version} onChange={(e) => patchRow(row.key, { version: e.target.value })} />
            </div>
            <select className={inputClass} disabled={locked} value={row.patchKey ?? ''} onChange={(e) => patchRow(row.key, { patchKey: e.target.value || null })}>
              <option value="">No patch file</option>
              {patches.filter((p) => p.key === row.patchKey || !rows.some((r) => r.patchKey === p.key)).map((p) => <option key={p.key} value={p.key}>{p.filename}</option>)}
            </select>
            <p className="text-xs text-text-muted">
              {row.platform ? PLATFORM_LABELS[row.platform as keyof typeof PLATFORM_LABELS] : 'No platform'} · {row.baseRom?.name ?? 'no base ROM'}
              {!row.hash && !row.hashError && ` · reading ${Math.round(row.progress)}%`}
            </p>

            {!locked && name?.exact && <p className="text-xs text-text-secondary">This hack is already on HackHash; this will be added as a version of it.</p>}
            {!locked && name?.near && !accepted[key] && (
              <p className="text-xs text-status-pending">
                Did you mean “{name.near}”?{' '}
                <button type="button" className="underline" onClick={() => patchRow(row.key, { hackName: name.near! })}>Use it</button>{' · '}
                <button type="button" className="underline" onClick={() => setAccepted((a) => ({ ...a, [key]: true }))}>No, it&apos;s different</button>
              </p>
            )}

            {!locked && (
              <IgdbSuggest
                hash={row.hash}
                baseRomId={row.baseRom?.id ?? null}
                igdbId={row.mappings.igdbId ?? ''}
                verified={row.igdb}
                onVerify={(s) => verify(s, [row.key])}
                onUndo={() => patchRow(row.key, { igdb: null, mappings: { ...row.mappings, igdbId: undefined } })}
                verifyExtra={(s) => s.source === 'base' && sameBase.length > 1 && (
                  <button type="button" className="rounded-md border border-phosphor/50 px-3 py-1.5 text-xs text-phosphor" onClick={() => verify(s, sameBase.map((o) => o.key))}>
                    Verify for all {sameBase.length} on this base ROM
                  </button>
                )}
              />
            )}

            {issues.length > 0 && <ul className="text-xs text-status-rejected">{issues.map((i) => <li key={i}>{i}</li>)}</ul>}
            {row.message && <p className={`text-xs ${row.status === 'failed' || row.message.includes('failed') ? 'text-status-rejected' : 'text-text-secondary'}`}>{row.message}</p>}
            {row.submissionId && (
              <p className="text-xs text-phosphor">
                {row.status === 'done' ? 'Submitted. ' : ''}<Link className="underline" href={`/submissions/${row.submissionId}`} target="_blank">View entry</Link>
              </p>
            )}
            {!locked && (
              <>
                <button type="button" className="text-xs underline" onClick={() => patchRow(row.key, { open: !row.open })}>{row.open ? 'Hide details' : 'Details'}</button>
                {row.open && (
                  <div className="space-y-3">
                    {detailFields(row, (c) => patchRow(row.key, c))}
                    <MappingsSection values={row.mappings} onChange={(mappings) => patchRow(row.key, { mappings })} />
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}

      {banner && <p className="text-sm text-status-pending">{banner}</p>}
      {rows.length > 0 && (
        <div className="flex gap-3 items-center flex-wrap">
          <Button type="button" loading={sending} disabled={!bulk || ready.length === 0} onClick={() => void send()}>
            Submit {ready.length} ready
          </Button>
          {sending && <Button type="button" variant="ghost" onClick={() => { stopRef.current = true; }}>Stop after this one</Button>}
          {unsent.length > ready.length && <span className="text-xs text-text-muted">{unsent.length - ready.length} need attention</span>}
        </div>
      )}
    </div>
  );
}
