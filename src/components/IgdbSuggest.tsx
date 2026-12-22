'use client';

// src/components/IgdbSuggest.tsx
//
// Shows a guessed IGDB link with a Verify button. THE RULE: nothing is filled
// in until the person verifies. An ignored or dismissed guess is never sent.
import React, { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, Loader2 } from 'lucide-react';

export interface IgdbSuggestion {
  igdbId: string;
  igdbSlug: string | null;
  gameName: string | null;
  hasheousUrl: string | null;
  source: 'file' | 'base';
}

type State = { kind: 'idle' | 'loading' | 'none' | 'unavailable' } | { kind: 'found'; s: IgdbSuggestion };

export function IgdbSuggest({
  hash,
  baseRomId,
  igdbId,
  verified,
  onVerify,
  onUndo,
  verifyExtra,
}: {
  hash: { sha1: string; md5: string; crc32: string } | null;
  baseRomId: string | null;
  /** What's in the IGDB field right now. A hand-typed id hides the guess. */
  igdbId: string;
  verified: IgdbSuggestion | null;
  onVerify: (s: IgdbSuggestion) => void;
  onUndo: () => void;
  verifyExtra?: (s: IgdbSuggestion) => React.ReactNode;
}) {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const sha1 = hash?.sha1;
  const md5 = hash?.md5;
  const crc32 = hash?.crc32;

  useEffect(() => {
    if (!sha1 || !md5 || !crc32) return;
    let stale = false;
    let timer: ReturnType<typeof setTimeout>;
    setState({ kind: 'loading' });
    const params = new URLSearchParams({ sha1, md5, crc32, ...(baseRomId ? { baseRomId } : {}) });
    fetch(`/api/submissions/igdb-suggest?${params}`)
      .then(async (res) => {
        if (stale) return;
        if (res.status === 429) {
          // Many rows asking at once: wait and ask again.
          timer = setTimeout(() => setRetry((n) => n + 1), 3000 + Math.random() * 8000);
          return;
        }
        const data = await res.json().catch(() => ({}));
        if (stale) return;
        if (data.suggestion) setState({ kind: 'found', s: data.suggestion });
        else setState({ kind: !res.ok || data.unavailable ? 'unavailable' : 'none' });
      })
      .catch(() => !stale && setState({ kind: 'unavailable' }));
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [sha1, md5, crc32, baseRomId, retry]);

  const link = (s: IgdbSuggestion) =>
    s.igdbSlug ? `https://www.igdb.com/games/${s.igdbSlug}` : s.hasheousUrl;

  if (verified && verified.igdbId === igdbId) {
    return (
      <p className="text-xs text-phosphor flex items-center gap-2 flex-wrap">
        <CheckCircle2 size={13} /> IGDB verified: {verified.gameName ?? `#${verified.igdbId}`}
        <button type="button" onClick={onUndo} className="text-text-muted underline">Undo</button>
      </p>
    );
  }
  if (igdbId) return null;
  if (state.kind === 'loading') {
    return <p className="text-xs text-text-muted flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Looking for an IGDB match…</p>;
  }
  if (state.kind === 'none') return <p className="text-xs text-text-muted">No IGDB match found.</p>;
  if (state.kind === 'unavailable') {
    return (
      <p className="text-xs text-text-muted">
        Couldn&apos;t check for an IGDB match.{' '}
        <button type="button" onClick={() => setRetry((n) => n + 1)} className="underline">Try again</button>
      </p>
    );
  }
  if (state.kind !== 'found' || dismissed === state.s.igdbId) return null;

  const s = state.s;
  const url = link(s);
  return (
    <div className="p-3 rounded-lg border border-border bg-bg-surface space-y-2">
      <p className="text-sm text-text-primary">
        IGDB guess: <span className="font-medium">{s.gameName ?? `#${s.igdbId}`}</span>
      </p>
      <p className="text-xs text-text-muted">
        {s.source === 'file'
          ? 'Matched from this exact file.'
          : "Matched from the base ROM, so this is the original game's page."}{' '}
        Check the link before verifying.
      </p>
      {url && (
        <a href={url} target="_blank" rel="noopener noreferrer" className="text-xs text-phosphor inline-flex items-center gap-1 hover:underline">
          Open {s.igdbSlug ? 'on IGDB' : 'the match on Hasheous'} <ExternalLink size={11} />
        </a>
      )}
      <div className="flex gap-2 flex-wrap">
        <button type="button" onClick={() => onVerify(s)} className="rounded-md bg-phosphor px-3 py-1.5 text-xs font-medium text-bg-base">
          Verify IGDB
        </button>
        <button type="button" onClick={() => setDismissed(s.igdbId)} className="rounded-md border border-border px-3 py-1.5 text-xs">
          Not this game
        </button>
        {verifyExtra?.(s)}
      </div>
    </div>
  );
}
