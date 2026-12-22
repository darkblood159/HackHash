'use client';

// src/components/SubmitForm.tsx
import React, { useState, useRef, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { ROMProcessor, formatBytes } from './ROMProcessor';
import { MappingsSection, type MappingValues } from './MappingsSection';
import { HackNameAutocomplete, type HackFamilySuggestion } from './HackNameAutocomplete';
import { BaseRomPicker, type SelectedBaseRom } from './BaseRomPicker';
import { FranchisePicker, type SelectedFranchise } from './FranchisePicker';
import { AuthorsPicker, type SelectedAuthor } from './AuthorsPicker';
import { authorsCacheString } from '@/lib/authorList';
import { Button } from './ui/Button';
import { AlertTriangle, CheckCircle2, ChevronLeft, Eye, FileWarning, Sparkles } from 'lucide-react';
import type { ROMFileInfo } from '@/types';
import { PLATFORMS, PLATFORM_LABELS } from '@/types';
import { TRANSLATION_TRIGGER_SLUGS } from '@/lib/tags';
import { describeValidationError } from '@/lib/fieldLabels';
import { TagsEditor } from './TagsEditor';
import { LanguagePicker } from './LanguagePicker';
import { parseRomFilename } from '@/lib/filenameParser';
import { MAPPING_FIELD_KEYS } from '@/lib/mappingFields';
import { PATCH_TYPES, patchTypeLabel } from '@/lib/patchTypes';
import { PatchDropzone, type ParsedPatch } from './PatchDropzone';
import { IgdbSuggest, type IgdbSuggestion } from './IgdbSuggest';
import { attachPatch } from '@/lib/attachPatch';
import { SubmissionPreviewOverlay, type SubmissionPreviewData, type SubmissionPreviewFields } from './SubmissionPreview';

interface FormState {
  hackName: string;
  version: string;
  description: string;
  versionChangelog: string;
  releaseYear: string;
  releaseDate: string; // 'YYYY-MM-DD' from <input type="date">, mutually exclusive with releaseYear via the "I only know the year" toggle
  platform: string;
  sourceUrl: string;
  patchType: string;
  patchFilename: string;
  patchSha1: string;
  notes: string;
  releasePageUrl: string;
  githubUrl: string;
  tags: string[];
  translationLanguages: string[];
  // Game database mapping IDs
  igdbId: string;
  theGamesDBId: string;
  launchboxId: string;
  steamGridDBId: string;
  retroAchievementsId: string;
  steamId: string;
  gogId: string;
  giantBombId: string;
  screenScraperId: string;
  epicGamesId: string;
  wikipediaUrl: string;
}

const initialForm: FormState = {
  hackName: '', version: '', description: '', versionChangelog: '', releaseYear: '', releaseDate: '',
  platform: '', sourceUrl: '', patchType: '', patchFilename: '', patchSha1: '',
  notes: '', releasePageUrl: '', githubUrl: '', tags: [], translationLanguages: [],
  igdbId: '', theGamesDBId: '', launchboxId: '', steamGridDBId: '', retroAchievementsId: '',
  steamId: '', gogId: '', giantBombId: '', screenScraperId: '', epicGamesId: '', wikipediaUrl: '',
};

function Field({ label, required, hint, autoFilled, children }: { label: string; required?: boolean; hint?: string; autoFilled?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <label className="flex items-center gap-1.5 text-sm font-medium text-text-primary mb-1.5">
        {label} {required && <span className="text-phosphor">*</span>}
        {autoFilled && (
          <span className="flex items-center gap-0.5 text-[10px] font-normal text-phosphor/80 normal-case tracking-normal">
            <Sparkles size={10} /> auto-filled
          </span>
        )}
      </label>
      {children}
      {hint && <p className="text-xs text-text-muted mt-1">{hint}</p>}
    </div>
  );
}

const inputClass = "w-full px-3 py-2 rounded-md bg-bg-surface border border-border text-text-primary text-sm placeholder:text-text-muted focus:border-phosphor/50 transition-colors";

export function SubmitForm() {
  const { data: session, status, update: updateSession } = useSession();
  const router = useRouter();
  const searchParams = useSearchParams();
  // Set when arriving here via a specific submission's own "Add new
  // version" button (src/app/submissions/[id]/page.tsx) rather than a bare
  // /submit visit — see the version-prefill effect below.
  const fromSubmissionId = searchParams.get('fromSubmission');
  const isAddingNewVersion = !!fromSubmissionId;

  const [romInfo, setRomInfo] = useState<ROMFileInfo | null>(null);
  const [form, setForm] = useState<FormState>(initialForm);
  const [baseRom, setBaseRom] = useState<SelectedBaseRom | null>(null);
  // Optional (null = "no franchise"). Mirrored in a ref so the async
  // prefill paths below — which run from closures that can be stale by the
  // time their fetch resolves — can check "has the person already picked
  // one?" against the CURRENT value, not the one captured when they started.
  const [franchise, setFranchise] = useState<SelectedFranchise | null>(null);
  const franchiseRef = useRef<SelectedFranchise | null>(null);
  // Optional, same shape and same stale-closure-safe ref mirror as franchise
  // above. Authors are picked from the shared Author list (AuthorsPicker), not
  // typed as free text — one or more, in credit order.
  const [authors, setAuthors] = useState<SelectedAuthor[]>([]);
  const authorsRef = useRef<SelectedAuthor[]>([]);
  // A plain author NAME carried over from an earlier version whose author was
  // never linked to Author rows (every hack submitted before the Author
  // list existed). Without this, adding a new version of such a hack would
  // prefill an empty picker, submit with no author at all, and — since a
  // new version's author is pushed out to every other version by default —
  // blank the author on all the existing ones. Sent as the API's plain
  // `author` fallback ONLY while nothing has been picked; picking or adding
  // a real author (or dismissing this) replaces it.
  const [legacyAuthor, setLegacyAuthor] = useState<string | null>(null);
  const [step, setStep] = useState<1 | 2>(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [earlyDuplicate, setEarlyDuplicate] = useState<{ id: string; hackName: string; version: string; status: string } | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<{ id: string; hackName: string } | null>(null);
  const [potentialDupes, setPotentialDupes] = useState<Array<{ id: string; hackName: string }>>([]);
  const [success, setSuccess] = useState<string | null>(null);
  // The dropped patch file, uploaded right after the submission is created.
  const [patchFile, setPatchFile] = useState<File | null>(null);
  const [patchStatus, setPatchStatus] = useState<{ state: 'uploading' | 'done' | 'failed'; message?: string; percent?: number } | null>(null);
  // Set only by pressing "Verify IGDB".
  const [verifiedIgdb, setVerifiedIgdb] = useState<IgdbSuggestion | null>(null);
  const [changeRequestSubmitted, setChangeRequestSubmitted] = useState<string | null>(null);
  const [justPromoted, setJustPromoted] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  // The preview only makes sense on step 2 of a brand-new entry. Defensive:
  // the overlay covers the whole viewport, so "Back"/"Re-hash" can't normally
  // be clicked while it's open — but they're still reachable by keyboard
  // behind it. Without this, that would leave a stale `true` that pops the
  // overlay open again on the next file's step 2. (earlyDuplicate is
  // always settled before step 2 is reached — see handleFileProcessed — so
  // it can't flip while the overlay is open; it's listed for completeness.)
  useEffect(() => {
    if (step !== 2 || earlyDuplicate) setPreviewOpen(false);
  }, [step, earlyDuplicate]);

  // Name-similarity check — tells the submitter if this hackName exactly
  // matches (or closely resembles) an existing hack on the same platform.
  // Checked on blur of the hackName field (and again if platform changes
  // afterward), same discrete-check style as check-duplicate above rather
  // than a live type-ahead.
  const [nameCheck, setNameCheck] = useState<{
    exactMatch: { id: string; name: string; author: string | null; releaseYear: number | null; releaseDate: string | null; description: string | null; tags?: string[] } | null;
    suggestions: Array<{ id: string; name: string; distance: number }>;
  } | null>(null);
  const [dismissedSuggestionFor, setDismissedSuggestionFor] = useState<string | null>(null);
  // Defaults OFF (not on) — this checkbox controls whether submitting this
  // form pushes author/release date/description/tags out to every OTHER
  // version of the hack, overwriting whatever's there now. Defaulting it
  // on meant someone adding a version could silently overwrite another
  // version's already-correct, deliberately-different details just by
  // not noticing a checkbox — a real complaint, not hypothetical. Someone
  // who does want the sync can still tick it; this only changes what
  // happens if nobody touches it.
  const [applyToAllVersions, setApplyToAllVersions] = useState(false);
  // Whether the release-date section is in "I only know the year" mode —
  // toggles between the <input type="date"> and the plain year fallback
  // right below it. Kept outside FormState (like applyToAllVersions above)
  // since it's a UI mode, not itself a submitted value — update() is
  // typed to string-only FormState fields, same reasoning that already
  // applies to applyToAllVersions.
  const [releaseYearOnly, setReleaseYearOnly] = useState(false);
  const nameSuggestionRef = useRef<HTMLDivElement>(null);
  const baseRomRef = useRef<HTMLDivElement>(null);
  // Set true for the duration of the "add new version" flow (see the
  // version-prefill effect below) so applyFamilyPrefill — triggered
  // separately whenever the hack name turns out to match an existing
  // family, which it always will here — never fills releaseDate/
  // releaseYear back in behind the scenes. A ref rather than state so it's
  // read correctly from inside applyFamilyPrefill's closure regardless of
  // exactly when/how many times that function gets called relative to a
  // render.
  const skipDatePrefillRef = useRef(false);
  // Fields populated by a family match (autocomplete pick, an exact
  // filename-parse match, or the blur/submit-time near-match resolving) —
  // tracked purely so those specific fields can get a brief visual marker,
  // distinguishing "the site filled this in for you, please check it" from
  // a field the submitter typed themselves. Cleared per-field the moment
  // it's edited.
  const [autoFilledFields, setAutoFilledFields] = useState<Set<string>>(new Set());

  const update = (field: keyof FormState, value: string) => {
    setForm((f) => ({ ...f, [field]: value }));
    setAutoFilledFields((prev) => {
      if (!prev.has(field)) return prev;
      const next = new Set(prev);
      next.delete(field);
      return next;
    });
  };


  // Full prefill for a known family — author/releaseYear/releaseDate/
  // description/tags (from the family itself) plus game database links (pulled from
  // whichever member submission actually has them; HackFamily itself
  // doesn't store these, see the route's own comment). Deliberately does
  // NOT touch version, patch details, source/release/GitHub URLs, or notes
  // — those are per-version by design, not something to copy from a
  // sibling. Only fills fields that are currently empty, same
  // never-clobber-what-was-typed rule as everywhere else in this flow.
  // Single funnel for changing the franchise, so the state, the ref, and the
  // "auto-filled" badge can never disagree. `auto` = filled from a family or
  // an earlier version rather than picked by the person.
  const applyFranchise = (next: SelectedFranchise | null, auto = false) => {
    franchiseRef.current = next;
    setFranchise(next);
    setAutoFilledFields((prev) => {
      if (auto === prev.has('franchise')) return prev;
      const updated = new Set(prev);
      if (auto) updated.add('franchise'); else updated.delete('franchise');
      return updated;
    });
  };

  // Same single-funnel idea as applyFranchise, for the authors picker — takes
  // the COMPLETE ordered list ([] clears it).
  const applyAuthors = (next: SelectedAuthor[], auto = false) => {
    authorsRef.current = next;
    setAuthors(next);
    // A real pick (or an explicit removal) always supersedes a carried-over
    // plain-text name — the two are never both live.
    setLegacyAuthor(null);
    setAutoFilledFields((prev) => {
      if (auto === prev.has('author')) return prev;
      const updated = new Set(prev);
      if (auto) updated.add('author'); else updated.delete('author');
      return updated;
    });
  };

  // For a prefill that only has a plain name (see legacyAuthor above), or
  // null when the person dismisses it.
  const applyLegacyAuthor = (name: string | null, auto = false) => {
    setLegacyAuthor(name);
    setAutoFilledFields((prev) => {
      const want = auto && !!name;
      if (want === prev.has('author')) return prev;
      const updated = new Set(prev);
      if (want) updated.add('author'); else updated.delete('author');
      return updated;
    });
  };

  const applyFamilyPrefill = async (familyId: string) => {
    try {
      const res = await fetch(`/api/entries/hack-family/${familyId}`);
      if (!res.ok) return;
      const data = await res.json();
      const filled = new Set<string>();
      setForm((f) => {
        const next = { ...f };
        if (!f.platform && data.platform) { next.platform = data.platform; filled.add('platform'); }
        if (!skipDatePrefillRef.current && !f.releaseDate && !f.releaseYear) {
          // Prefer the family's full date when it has one; fall back to
          // year-only. Either way this also sets the toggle so the right
          // input actually shows what just got filled in — silently
          // filling releaseYear while the date picker stays visible (or
          // vice versa) would look like the prefill did nothing.
          if (data.releaseDate) { next.releaseDate = data.releaseDate; filled.add('releaseDate'); setReleaseYearOnly(false); }
          else if (data.releaseYear) { next.releaseYear = String(data.releaseYear); filled.add('releaseYear'); setReleaseYearOnly(true); }
        }
        if (!f.description && data.description) { next.description = data.description; filled.add('description'); }
        if (!f.tags.length && data.tags?.length) { next.tags = data.tags; filled.add('tags'); }
        if (data.gameDatabaseLinks) {
          for (const [key, val] of Object.entries(data.gameDatabaseLinks)) {
            if (val && !f[key as keyof FormState]) {
              (next as Record<string, unknown>)[key] = val;
              filled.add(key);
            }
          }
        }
        return next;
      });
      if (filled.size > 0) setAutoFilledFields((prev) => new Set([...Array.from(prev), ...Array.from(filled)]));
      // Only when nothing's been picked yet — never clobbers a choice.
      if (data.franchise && !franchiseRef.current) applyFranchise(data.franchise, true);
      // Same never-clobber rule. Prefer the linked Authors; fall back to the
      // plain name for a hack whose author was never linked (see legacyAuthor).
      if (authorsRef.current.length === 0) {
        if (Array.isArray(data.authors) && data.authors.length > 0) applyAuthors(data.authors, true);
        else if (data.authorName) applyLegacyAuthor(data.authorName, true);
      }
    } catch {
      // Non-fatal — same convenience-not-gate philosophy as the rest of this.
    }
  };

  // From PatchDropzone below. Sets values directly via setForm rather than
  // the per-field update() helper above (which would immediately clear
  // autoFilledFields for a field touched in the same call), then marks all
  // three auto-filled together in one follow-up call — same two-step shape
  // as applyFamilyPrefill just above. UNLIKE that prefill, this always
  // overwrites patchFilename/patchSha1 even if something was already
  // there: dropping a file is a specific, deliberate "use this file's
  // info" action, not a passive background suggestion, so replacing a
  // stale or placeholder value already sitting there is the expected
  // result, not something to guard against. patchType is the one
  // exception — left alone when the extension isn't recognized, so this
  // never silently overwrites a correct manual pick with nothing.
  // A guess verified from one base ROM (or one file) doesn't carry over to another.
  const guessContext = `${romInfo?.sha1 ?? ''}|${baseRom?.id ?? ''}`;
  useEffect(() => {
    if (!verifiedIgdb) return;
    setForm((f) => (f.igdbId === verifiedIgdb.igdbId ? { ...f, igdbId: '' } : f));
    setVerifiedIgdb(null);
    // Only when the file or base ROM changes, not when the verification itself does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guessContext]);

  const uploadPatch = async (submissionId: string, file: File) => {
    setPatchStatus({ state: 'uploading' });
    const result = await attachPatch(submissionId, file, {
      onPercent: (percent) => setPatchStatus({ state: 'uploading', percent }),
    });
    setPatchStatus(result.ok ? { state: 'done' } : { state: 'failed', message: result.message });
  };

  const applyPatchParse = ({ patchType, patchFilename, patchSha1, file }: ParsedPatch) => {
    setPatchFile(file);
    setForm((f) => ({
      ...f,
      patchFilename,
      patchSha1,
      patchType: patchType ?? f.patchType,
    }));
    setAutoFilledFields((prev) => {
      const next = new Set(prev);
      next.add('patchFilename');
      next.add('patchSha1');
      if (patchType) next.add('patchType');
      return next;
    });
  };

  const checkSimilarName = async (name: string, platform: string) => {
    if (!name.trim() || !platform) {
      setNameCheck(null);
      return null;
    }
    try {
      const res = await fetch(`/api/submissions/check-similar-name?name=${encodeURIComponent(name)}&platform=${encodeURIComponent(platform)}`);
      const data = await res.json();
      setNameCheck(data);
      if (data.exactMatch) {
        await applyFamilyPrefill(data.exactMatch.id);
      }
      return data;
    } catch {
      // Non-fatal — a convenience check, not a hard gate; a network hiccup
      // here shouldn't block filling out the rest of the form.
      return null;
    }
  };

  // Autocomplete suggestion picked directly — already unambiguous (we have
  // the family id right there), no need to re-derive it via a name+platform
  // lookup the way checkSimilarName has to for the blur/submit-time path.
  const handleSuggestionSelect = (s: HackFamilySuggestion) => {
    update('hackName', s.name);
    if (!form.platform) update('platform', s.platform);
    checkSimilarName(s.name, s.platform);
  };

  // "Add new version" flow — arriving here via ?fromSubmission=<id> (set by
  // the button on that submission's own detail page, next to the version
  // switcher) rather than a bare /submit visit. Fetches that ONE
  // submission's own details — not just the family-wide subset
  // applyFamilyPrefill above pulls — and fills nearly everything in ahead
  // of time: hack name, author, description, platform, source/release/
  // GitHub URLs, notes, patch details, tags, translation languages, game
  // database links, and the base ROM. Deliberately excludes version,
  // versionChangelog, and releaseDate/releaseYear — see
  // GET /api/submissions/[id]/version-prefill's own comment for why.
  // Runs once on mount; fromSubmissionId can't change without a fresh page
  // load (it comes from a static link), so there's nothing to re-run for.
  useEffect(() => {
    if (!fromSubmissionId) return;
    skipDatePrefillRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/submissions/${fromSubmissionId}/version-prefill`);
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (cancelled) return;

        const filled = new Set<string>();
        setForm((f) => {
          const next = { ...f };
          // Excludes the two array-typed fields (tags/translationLanguages,
          // handled separately below) — keeping this narrower than
          // `keyof FormState` is what lets the cast just below stay
          // type-safe instead of silently allowing a string into an
          // array-typed field.
          type StringFieldKey = Exclude<keyof FormState, 'tags' | 'translationLanguages'>;
          const maybeFill = (key: StringFieldKey, value: unknown) => {
            if (typeof value === 'string' && value && !next[key]) {
              (next as Record<StringFieldKey, string>)[key] = value;
              filled.add(key);
            }
          };
          maybeFill('hackName', data.hackName);
          maybeFill('platform', data.platform);
          maybeFill('description', data.description);
          maybeFill('sourceUrl', data.sourceUrl);
          maybeFill('notes', data.notes);
          maybeFill('releasePageUrl', data.releasePageUrl);
          maybeFill('githubUrl', data.githubUrl);
          maybeFill('patchType', data.patchType);
          maybeFill('patchFilename', data.patchFilename);
          maybeFill('patchSha1', data.patchSha1);
          if (!next.tags.length && data.tags?.length) { next.tags = data.tags; filled.add('tags'); }
          if (!next.translationLanguages.length && data.translationLanguages?.length) {
            next.translationLanguages = data.translationLanguages;
            filled.add('translationLanguages');
          }
          if (data.gameDatabaseLinks) {
            for (const [key, val] of Object.entries(data.gameDatabaseLinks)) {
              if (val && !next[key as keyof FormState]) {
                (next as Record<string, unknown>)[key] = val;
                filled.add(key);
              }
            }
          }
          return next;
        });
        if (filled.size > 0) setAutoFilledFields((prev) => new Set([...Array.from(prev), ...Array.from(filled)]));
        if (data.baseRom) setBaseRom(data.baseRom);
        if (data.franchise && !franchiseRef.current) applyFranchise(data.franchise, true);
        if (authorsRef.current.length === 0) {
          if (Array.isArray(data.authors) && data.authors.length > 0) applyAuthors(data.authors, true);
          else if (data.authorName) applyLegacyAuthor(data.authorName, true);
        }

        // Surfaces the "this will be added as a new version of X" banner
        // (with this flow's own wording, see isAddingNewVersion below)
        // right away instead of waiting for the user to blur the hack name
        // field or reach submit — the name/platform are already known with
        // certainty here, no need to wait for user interaction to check.
        if (data.hackName && data.platform) {
          checkSimilarName(data.hackName, data.platform);
        }
      } catch {
        // Non-fatal — same convenience-not-gate philosophy as the rest of
        // this form; worst case the submitter fills everything in by hand,
        // same as landing on a bare /submit.
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromSubmissionId]);

  const handleFileProcessed = async (info: ROMFileInfo) => {
    // A different ROM after "Re-hash": the old ROM's patch must not go with it.
    if (romInfo && romInfo.sha1 !== info.sha1 && patchFile) {
      setPatchFile(null);
      setForm((f) => ({ ...f, patchFilename: '', patchSha1: '', patchType: '' }));
    }
    setRomInfo(info);
    setEarlyDuplicate(null);

    // Best-effort starting point from the filename — never authoritative,
    // always editable below. Only fills hackName/version if they're still
    // empty (always true on a first file pick, but this stays safe if a
    // second file is ever processed after the form's already been touched).
    const parsedName = parseRomFilename(info.filename);
    if (parsedName.hackName) {
      setForm((f) => ({
        ...f,
        hackName: f.hackName || parsedName.hackName,
        version: f.version || parsedName.version || '',
      }));
    }

    // Check for an exact-hash duplicate AND, if the filename parse found a
    // name, see whether it uniquely matches one existing hack (platform
    // isn't known yet at this point, so this searches across all of them —
    // only auto-applied if there's exactly one match, to avoid guessing
    // between two same-named hacks on different platforms).
    //
    // Skipped entirely while adding a new version (isAddingNewVersion) —
    // the hack is already unambiguous in that case (see the version-prefill
    // effect above, which already set hackName from the known source
    // submission), and letting a filename-based guess win a single
    // autocomplete match here would call handleSuggestionSelect below,
    // which unconditionally overwrites hackName — clobbering the prefilled
    // value with a close-but-not-necessarily-identical name.
    const [dupResult, matchResult] = await Promise.allSettled([
      fetch(`/api/submissions/check-duplicate?sha1=${info.sha1}`).then((r) => r.json()),
      !isAddingNewVersion && parsedName.hackName
        ? fetch(`/api/entries/autocomplete?q=${encodeURIComponent(parsedName.hackName)}`).then((r) => r.json())
        : Promise.resolve(null),
    ]);

    if (dupResult.status === 'fulfilled' && dupResult.value?.duplicate) {
      setEarlyDuplicate(dupResult.value.duplicate);
    }
    if (matchResult.status === 'fulfilled' && matchResult.value) {
      const matches: HackFamilySuggestion[] = matchResult.value.suggestions ?? [];
      if (matches.length === 1) {
        handleSuggestionSelect(matches[0]);
      }
    }

    setStep(2);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!romInfo) return;

    if (!baseRom) {
      setError('A base ROM is required — select an approved one or hash your own copy above.');
      baseRomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    // The blur/platform-change checks above are convenience/early-warning —
    // this is the guaranteed one. Re-runs the check fresh regardless of
    // whether an earlier one already ran (cheap, and avoids any doubt about
    // stale state), and stops here if there's an unresolved "did you mean"
    // suggestion the submitter hasn't dismissed for this exact name. An
    // exact match doesn't stop anything — it's already shown + prefilled
    // above and needs no further decision to proceed.
    if (dismissedSuggestionFor !== form.hackName) {
      const freshCheck = await checkSimilarName(form.hackName, form.platform);
      if (freshCheck && !freshCheck.exactMatch && freshCheck.suggestions?.length > 0) {
        nameSuggestionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
    }

    // Exact same file already exists in the database — instead of trying
    // (and failing, server-side) to create a disconnected duplicate
    // submission, package everything entered in this form as a proposed
    // update to the EXISTING one, for an admin to review. Only fields that
    // actually have a value get proposed — an admin reviewing this should
    // see "here's what's being suggested," not a wall of empty-string
    // "changes" for everything the submitter left blank.
    if (earlyDuplicate) {
      setSubmitting(true);
      setError(null);

      const changes: Record<string, string | number> = {};
      const maybeSet = (key: string, value: string, isNumber = false) => {
        if (value) changes[key] = isNumber ? parseInt(value, 10) : value;
      };
      maybeSet('hackName', form.hackName);
      maybeSet('version', form.version);
      maybeSet('versionChangelog', form.versionChangelog);
      maybeSet('releaseDate', form.releaseDate);
      maybeSet('releaseYear', form.releaseYear, true);
      maybeSet('description', form.description);
      if (authors.length === 0 && legacyAuthor) maybeSet('author', legacyAuthor);
      maybeSet('sourceUrl', form.sourceUrl);
      maybeSet('platform', form.platform);
      maybeSet('notes', form.notes);
      maybeSet('releasePageUrl', form.releasePageUrl);
      maybeSet('githubUrl', form.githubUrl);
      maybeSet('patchType', form.patchType);
      maybeSet('patchFilename', form.patchFilename);
      maybeSet('patchSha1', form.patchSha1);
      for (const key of MAPPING_FIELD_KEYS) {
        maybeSet(key, form[key as keyof FormState] as string);
      }

      try {
        const res = await fetch(`/api/submissions/${earlyDuplicate.id}/change-request`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            changes,
            proposedTags: form.tags.length > 0 ? form.tags : undefined,
            proposedTranslationLanguages: form.translationLanguages.length > 0 ? form.translationLanguages : undefined,
            // Same "only if it actually has a value" idea as every field
            // above (maybeSet), not the diff-against-current idea
            // ChangeRequestSection/AdminEditPanel use elsewhere — there's
            // no "current" to diff against in this flow's sense; this is
            // "everything the submitter picked in this form," proposed
            // wholesale, whether or not it happens to already match
            // earlyDuplicate's existing base rom.
            ...(baseRom ? { proposedBaseRom: { id: baseRom.id, name: baseRom.name } } : {}),
            // Same "only if it actually has a value" rule as baseRom above.
            ...(franchise ? { proposedFranchise: { id: franchise.id, name: franchise.name } } : {}),
            ...(authors.length > 0 ? { proposedAuthor: { authors: authors.map((a) => ({ id: a.id, name: a.name })) } } : {}),
            applyToAllVersions,
            reason: 'Submitted while trying to upload a file that matched an existing entry\'s hash — proposed information for the existing entry instead of a new submission.',
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(describeValidationError(data.details) ?? data.error ?? 'Failed to submit updated information');
          setSubmitting(false);
          return;
        }
        setChangeRequestSubmitted(earlyDuplicate.id);
      } catch {
        setError('Network error — please try again');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    setError(null);
    setDuplicateWarning(null);

    try {
      const res = await fetch('/api/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hackName: form.hackName,
          version: form.version,
          authorIds: authors.length > 0 ? authors.map((a) => a.id) : undefined,
          // Only while nothing was picked — see legacyAuthor. The server ignores this whenever authorIds is present.
          author: authors.length === 0 && legacyAuthor ? legacyAuthor : undefined,
          releaseYear: form.releaseYear ? parseInt(form.releaseYear, 10) : undefined,
          releaseDate: form.releaseDate || undefined,
          platform: form.platform,
          sourceUrl: form.sourceUrl,
          filename: romInfo.filename,
          fileSize: romInfo.fileSize,
          crc32: romInfo.crc32,
          md5: romInfo.md5,
          sha1: romInfo.sha1,
          description: form.description || undefined,
          versionChangelog: form.versionChangelog || undefined,
          patchType: form.patchType || undefined,
          patchFilename: form.patchFilename || undefined,
          patchSha1: form.patchSha1 || undefined,
          igdbSlug: verifiedIgdb && verifiedIgdb.igdbId === form.igdbId ? verifiedIgdb.igdbSlug ?? undefined : undefined,
          baseRomId: baseRom!.id,
          franchiseId: franchise?.id,
          notes: form.notes || undefined,
          releasePageUrl: form.releasePageUrl || undefined,
          githubUrl: form.githubUrl || undefined,
          tags: form.tags,
          translationLanguages: form.translationLanguages,
          // Game database mappings
          igdbId: form.igdbId || undefined,
          theGamesDBId: form.theGamesDBId || undefined,
          launchboxId: form.launchboxId || undefined,
          steamGridDBId: form.steamGridDBId || undefined,
          retroAchievementsId: form.retroAchievementsId || undefined,
          steamId: form.steamId || undefined,
          gogId: form.gogId || undefined,
          giantBombId: form.giantBombId || undefined,
          screenScraperId: form.screenScraperId || undefined,
          epicGamesId: form.epicGamesId || undefined,
          wikipediaUrl: form.wikipediaUrl || undefined,
          applyToAllVersions,
        }),
      });

      const data = await res.json();

      if (res.status === 409) {
        setDuplicateWarning(data.duplicate);
        setSubmitting(false);
        return;
      }

      if (!res.ok) {
        setError(describeValidationError(data.details) ?? data.error ?? 'Submission failed');
        setSubmitting(false);
        return;
      }

      if (data.potentialDuplicates?.length) {
        setPotentialDupes(data.potentialDuplicates);
      }

      if (data.promotedToContributor) {
        await updateSession();
        setJustPromoted(true);
      }

      setSuccess(data.submission.id);
      if (patchFile) await uploadPatch(data.submission.id, patchFile);
    } catch {
      setError('Network error — please try again');
    } finally {
      setSubmitting(false);
    }
  };

  // Snapshot of the in-progress form as it would look on the real submission
  // page, for SubmissionPreviewOverlay (mode 'new' — nothing to diff against,
  // so no change-highlighting). Nothing here is sent or saved. Field-by-field
  // this mirrors what handleSubmit's POST body would send, so the preview
  // can't show something the submission wouldn't actually contain. Takes the
  // hashed ROM as an argument so the caller (which has already narrowed
  // romInfo to non-null) doesn't need a non-null assertion.
  const buildPreviewData = (rom: ROMFileInfo): SubmissionPreviewData => {
    const mapping: MappingValues = {};
    for (const key of MAPPING_FIELD_KEYS) {
      if (form[key]) mapping[key] = form[key];
    }
    const fields: SubmissionPreviewFields = {
      hackName: form.hackName,
      version: form.version,
      platform: form.platform,
      // Picked Authors win (names joined in credit order, same as the string the
      // server stores); the carried-over plain-text name only stands in while
      // nothing's been picked (same rule as the POST body).
      author: authorsCacheString(authors.map((a) => a.name)) ?? legacyAuthor ?? null,
      releaseYear: form.releaseYear ? parseInt(form.releaseYear, 10) : null,
      releaseDate: form.releaseDate || null,
      description: form.description || null,
      versionChangelog: form.versionChangelog || null,
      notes: form.notes || null,
      releasePageUrl: form.releasePageUrl || null,
      githubUrl: form.githubUrl || null,
      sourceUrl: form.sourceUrl || null,
      patchType: form.patchType || null,
      patchFilename: form.patchFilename || null,
      patchSha1: form.patchSha1 || null,
      tags: form.tags,
      translationLanguages: form.translationLanguages,
      mapping,
      baseRom,
      // Family isn't picked on this form — the server derives it from the
      // hack name. An exact name match is the one case we already know about
      // client-side (it's what drives the "added as a new version of…"
      // banner), so that's the only case worth showing here.
      family: nameCheck?.exactMatch ? { id: nameCheck.exactMatch.id, name: nameCheck.exactMatch.name } : null,
      franchise,
    };
    return {
      mode: 'new',
      // A submission always starts life pending, with no votes yet.
      status: 'PENDING',
      verificationScore: 0,
      fileInfo: {
        filename: rom.filename,
        fileSize: formatBytes(rom.fileSize),
        crc32: rom.crc32,
        md5: rom.md5,
        sha1: rom.sha1,
      },
      // The overlay ignores `current` in 'new' mode; the same object keeps
      // the type honest without inventing a fake "before".
      current: fields,
      proposed: fields,
    };
  };

  // ── Banned gate ──
  if (status === 'authenticated' && session?.user.isBanned) {
    return (
      <div className="text-center py-16 border border-status-rejected/30 bg-status-rejected-bg rounded-xl">
        <p className="text-status-rejected font-medium mb-1">Your account has been banned.</p>
        <p className="text-text-secondary text-sm">You can't submit new hacks. If you think this is a mistake, contact an administrator.</p>
      </div>
    );
  }

  // ── Sign-in gate ──
  if (status === 'unauthenticated') {
    return (
      <div className="text-center py-16 border border-dashed border-border rounded-xl">
        <p className="text-text-secondary mb-4">Sign in to submit a ROM hack for review.</p>
        {/* SEPT-6 FIX: this used to call signIn('github') directly, hardcoding
            GitHub as the only option regardless of whether Discord was also
            configured — the exact same bug already found and fixed on the
            navbar's own sign-in button (Aug 26) and on /auth/signin itself,
            just missed here. Routes to the canonical /auth/signin page
            instead, same as the navbar does, so there's exactly one place
            in the app that decides which providers to show (via
            getProviders()) rather than a second hardcoded copy that can
            drift out of sync with it again. callbackUrl brings the user
            back here — SubmitForm only ever renders on /submit, so this
            doesn't need usePathname() the way the navbar's version does. */}
        <Button onClick={() => router.push(`/auth/signin?callbackUrl=${encodeURIComponent('/submit')}`)}>Sign in</Button>
      </div>
    );
  }

  // ── Success state ──
  if (changeRequestSubmitted) {
    return (
      <div className="text-center py-16 border border-phosphor/30 bg-phosphor/5 rounded-xl">
        <CheckCircle2 size={40} className="text-phosphor mx-auto mb-4" />
        <h2 className="font-display text-xl font-bold mb-2">Updated information submitted</h2>
        <p className="text-text-secondary mb-6 max-w-md mx-auto">
          Since this exact file is already in the database, what you entered was submitted as a proposed update to the
          existing entry instead of a new one — an admin will review it.
        </p>
        {patchFile && (
          <p className="text-sm text-status-pending mb-6 max-w-md mx-auto">
            Your patch file was not uploaded. If the entry has none, open it and attach it there.
          </p>
        )}
        <div className="flex gap-3 justify-center">
          <Button variant="secondary" onClick={() => router.push(`/submissions/${changeRequestSubmitted}`)}>View entry</Button>
          <Button
            variant="ghost"
            onClick={() => {
              setChangeRequestSubmitted(null);
              setPatchFile(null);
              setVerifiedIgdb(null);
              setEarlyDuplicate(null);
              setRomInfo(null);
              setForm(initialForm);
              setStep(1);
            }}
          >
            Submit another
          </Button>
        </div>
      </div>
    );
  }

  if (success) {
    return (
      <div className="text-center py-16 border border-phosphor/30 bg-phosphor/5 rounded-xl">
        <CheckCircle2 size={40} className="text-phosphor mx-auto mb-4" />
        <h2 className="font-display text-xl font-bold mb-2">Submission received</h2>
        <p className="text-text-secondary mb-6 max-w-md mx-auto">
          Your hashes are now visible to the community. Once others verify your hashes match their copy, it moves toward approval.
        </p>
        {justPromoted && (
          <div className="max-w-md mx-auto mb-6 p-3 rounded-lg bg-phosphor/10 border border-phosphor/30 text-sm text-phosphor">
            Welcome aboard — you've been promoted from Guest to Contributor.
          </div>
        )}
        {potentialDupes.length > 0 && (
          <div className="max-w-md mx-auto mb-6 p-3 rounded-lg bg-status-pending-bg border border-status-pending/30 text-left">
            <p className="text-xs font-medium text-status-pending flex items-center gap-1.5 mb-1">
              <FileWarning size={13} /> Possible related entries found
            </p>
            <p className="text-xs text-text-secondary">
              {potentialDupes.length} existing submission(s) share a partial hash match. Verifiers will review this.
            </p>
          </div>
        )}
        {patchFile && patchStatus && (
          <div className="max-w-md mx-auto mb-6 text-sm">
            {patchStatus.state === 'uploading' && (
              <p className="text-text-secondary">Uploading patch{patchStatus.percent != null ? ` ${patchStatus.percent}%` : ''}… keep this page open.</p>
            )}
            {patchStatus.state === 'done' && <p className="text-phosphor">Patch file uploaded.</p>}
            {patchStatus.state === 'failed' && (
              <div className="p-3 rounded-lg border border-status-rejected/30 bg-status-rejected-bg text-status-rejected">
                <p className="mb-2">The hack was submitted, but the patch wasn&apos;t uploaded: {patchStatus.message}</p>
                <button type="button" className="underline" onClick={() => uploadPatch(success, patchFile)}>Try the upload again</button>
              </div>
            )}
          </div>
        )}
        <div className="flex gap-3 justify-center">
          <Button variant="secondary" disabled={patchStatus?.state === 'uploading'} onClick={() => router.push(`/submissions/${success}`)}>View submission</Button>
          <Button variant="ghost" disabled={patchStatus?.state === 'uploading'} onClick={() => { setPatchFile(null); setPatchStatus(null); setVerifiedIgdb(null); setSuccess(null); setJustPromoted(false); setRomInfo(null); setForm(initialForm); setStep(1); }}>
            Submit another
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* Step indicator */}
      <div className="flex items-center gap-2 mb-8 text-sm">
        <span className={step === 1 ? 'text-phosphor font-medium' : 'text-text-muted'}>1. Hash ROM</span>
        <div className="flex-1 h-px bg-border" />
        <span className={step === 2 ? 'text-phosphor font-medium' : 'text-text-muted'}>2. Add details</span>
      </div>

      {step === 1 && (
        <ROMProcessor onFileProcessed={handleFileProcessed} showUseButton />
      )}

      {step === 2 && romInfo && (
        <form onSubmit={handleSubmit} className="space-y-8">
          {/* Confirmed hash summary */}
          <div className="p-4 rounded-lg bg-bg-surface border border-border">
            <div className="flex items-center justify-between mb-3">
              <div>
                <span className="text-sm font-medium text-text-primary">{romInfo.filename}</span>
                {romInfo.sourceArchiveName && (
                  <p className="text-[11px] text-text-muted mt-0.5">extracted from {romInfo.sourceArchiveName}</p>
                )}
              </div>
              <button type="button" onClick={() => { setStep(1); setEarlyDuplicate(null); }} className="text-xs text-text-muted hover:text-phosphor flex items-center gap-1">
                <ChevronLeft size={12} /> Re-hash
              </button>
            </div>
            <div className="grid sm:grid-cols-3 gap-2 font-mono text-xs text-text-secondary">
              <div>CRC <span className="text-phosphor">{romInfo.crc32}</span></div>
              <div className="truncate">MD5 <span className="text-phosphor">{romInfo.md5}</span></div>
              <div className="truncate">SHA1 <span className="text-phosphor">{romInfo.sha1}</span></div>
            </div>
          </div>

          {/* Early duplicate warning — shown immediately after hashing, before the
              user spends time filling in the form. Uses a high-contrast banner so
              it's impossible to miss. The server-side check on final submit is still
              the authoritative guard; this is just a helpful early heads-up. */}
          {earlyDuplicate && (
            <div className="p-4 rounded-lg border-2 border-status-rejected bg-status-rejected-bg">
              <div className="flex items-start gap-3">
                <AlertTriangle size={20} className="text-status-rejected shrink-0 mt-0.5" />
                <div className="flex-1">
                  <p className="text-status-rejected font-semibold text-base">
                    This ROM is already in the database
                  </p>
                  <p className="text-text-secondary text-sm mt-1">
                    <strong className="text-text-primary">{earlyDuplicate.hackName}</strong> (v{earlyDuplicate.version})
                    {' '}is already submitted with this exact SHA-1 hash and is currently{' '}
                    <strong className="text-text-primary">{earlyDuplicate.status.toLowerCase().replace('_', ' ')}</strong>.
                  </p>
                  <a
                    href={`/submissions/${earlyDuplicate.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 mt-3 px-3 py-1.5 rounded-md bg-status-rejected/20 text-status-rejected text-sm font-medium hover:bg-status-rejected/30 transition-colors"
                  >
                    View existing submission →
                  </a>
                  <p className="text-text-muted text-xs mt-3">
                    You can still fill out the form below, but instead of creating a separate entry, it'll be sent in as
                    proposed updated information for the existing one above, for an admin to review.
                  </p>
                </div>
              </div>
            </div>
          )}

          {duplicateWarning && (
            <div className="p-4 rounded-lg bg-status-rejected-bg border border-status-rejected/30 flex items-start gap-3">
              <AlertTriangle size={16} className="text-status-rejected shrink-0 mt-0.5" />
              <div className="text-sm">
                <p className="text-status-rejected font-medium">This exact ROM is already in the database</p>
                <p className="text-text-secondary mt-1">
                  Matches existing submission "{duplicateWarning.hackName}".{' '}
                  <a href={`/submissions/${duplicateWarning.id}`} className="text-phosphor hover:underline" target="_blank" rel="noreferrer">
                    View that submission instead
                  </a>{' '}
                  or verify that entry if you have the same ROM.
                </p>
              </div>
            </div>
          )}

          {/* Guessed IGDB link. Ignored unless verified. */}
          <IgdbSuggest
            key={romInfo.sha1}
            hash={romInfo}
            baseRomId={baseRom?.id ?? null}
            igdbId={form.igdbId}
            verified={verifiedIgdb}
            onVerify={(s) => { setVerifiedIgdb(s); update('igdbId', s.igdbId); }}
            onUndo={() => { setVerifiedIgdb(null); update('igdbId', ''); }}
          />

          {/* Game database mappings — near the top so submitters see it early, but
              collapsible so it doesn't intimidate or clutter the required fields */}
          <MappingsSection
            values={{
              igdbId: form.igdbId, theGamesDBId: form.theGamesDBId, launchboxId: form.launchboxId,
              steamGridDBId: form.steamGridDBId, retroAchievementsId: form.retroAchievementsId,
              steamId: form.steamId, gogId: form.gogId, giantBombId: form.giantBombId,
              screenScraperId: form.screenScraperId, epicGamesId: form.epicGamesId, wikipediaUrl: form.wikipediaUrl,
            }}
            onChange={(m) => {
              Object.entries(m).forEach(([k, v]) => update(k as keyof typeof form, v ?? ''));
            }}
          />

          <div className="grid sm:grid-cols-2 gap-5">
            <Field label="Hack name" required>
              <HackNameAutocomplete
                value={form.hackName}
                onChange={(v) => { update('hackName', v); setNameCheck(null); }}
                onSelect={handleSuggestionSelect}
                onBlur={(v) => checkSimilarName(v, form.platform)}
                platform={form.platform || undefined}
                placeholder="24 Hour Hack"
                className={inputClass}
              />
            </Field>
            <Field label="Version" required>
              <div className="space-y-1.5">
                <input
                  required
                  disabled={form.version === 'Unknown'}
                  className={`${inputClass} disabled:opacity-50`}
                  value={form.version}
                  onChange={(e) => update('version', e.target.value)}
                  placeholder="1.0.1"
                />
                <label className="flex items-center gap-1.5 text-xs text-text-muted cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.version === 'Unknown'}
                    onChange={(e) => update('version', e.target.checked ? 'Unknown' : '')}
                    className="accent-phosphor"
                  />
                  Version isn't marked on this hack
                </label>
              </div>
            </Field>
            <Field label="Author(s)" hint="Pick from the list, or add a new one — add as many as the hack credits. Leave blank if unknown" autoFilled={autoFilledFields.has('author')}>
              <AuthorsPicker value={authors} onChange={(next) => applyAuthors(next)} />
              {authors.length === 0 && legacyAuthor && (
                <p className="mt-1.5 text-xs text-text-secondary">
                  Carried over from an earlier version: &ldquo;{legacyAuthor}&rdquo; (not on the author list yet).
                  Search above to link it, or{' '}
                  <button type="button" onClick={() => applyLegacyAuthor(null)} className="text-phosphor hover:underline">
                    leave it blank
                  </button>.
                </p>
              )}
            </Field>
            <Field label="Release date" hint="Leave blank if unknown" autoFilled={autoFilledFields.has('releaseYear') || autoFilledFields.has('releaseDate')}>
              <div className="space-y-1.5">
                {!releaseYearOnly ? (
                  <input
                    type="date"
                    className={inputClass}
                    value={form.releaseDate}
                    min="1990-01-01"
                    max={`${new Date().getFullYear() + 1}-12-31`}
                    onChange={(e) => update('releaseDate', e.target.value)}
                  />
                ) : (
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1990}
                    max={new Date().getFullYear() + 1}
                    className={inputClass}
                    value={form.releaseYear}
                    placeholder="e.g. 2023"
                    onKeyDown={(e) => {
                      // Block anything that isn't a digit, arrow key, backspace, tab, delete, or Enter
                      if (!/[\d]/.test(e.key) && !['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Backspace','Delete','Tab','Enter'].includes(e.key)) {
                        e.preventDefault();
                      }
                    }}
                    onChange={(e) => {
                      const v = e.target.value.replace(/[^\d]/g, '');
                      update('releaseYear', v);
                    }}
                  />
                )}
                <label className="flex items-center gap-1.5 text-xs text-text-muted cursor-pointer">
                  <input
                    type="checkbox"
                    checked={releaseYearOnly}
                    onChange={(e) => {
                      const yearOnly = e.target.checked;
                      setReleaseYearOnly(yearOnly);
                      // Clear whichever field the toggle is switching AWAY
                      // from, so a value typed before flipping the toggle
                      // can't silently ride along to submit alongside the
                      // one actually shown.
                      if (yearOnly) update('releaseDate', '');
                      else update('releaseYear', '');
                    }}
                    className="accent-phosphor"
                  />
                  I only know the year
                </label>
              </div>
            </Field>
            <Field label="Platform" required hint="Which console/system is this for?" autoFilled={autoFilledFields.has('platform')}>
              <select
                required
                className={inputClass}
                value={form.platform}
                onChange={(e) => {
                  update('platform', e.target.value);
                  if (form.hackName.trim()) checkSimilarName(form.hackName, e.target.value);
                }}
              >
                <option value="" disabled>Select a platform…</option>
                {PLATFORMS.map((p) => <option key={p} value={p}>{PLATFORM_LABELS[p]}</option>)}
              </select>
            </Field>
          </div>

          {/* Fuzzy name match — only while there's no exact match yet, and the
              submitter hasn't already said this one's a different hack */}
          {!nameCheck?.exactMatch && nameCheck?.suggestions && nameCheck.suggestions.length > 0 && dismissedSuggestionFor !== form.hackName && (
            <div ref={nameSuggestionRef} className="p-3 rounded-lg bg-status-pending-bg border border-status-pending/30">
              <p className="text-sm text-text-primary">
                Did you mean <strong>{nameCheck.suggestions[0].name}</strong>? A hack with a similar name already exists on this platform.
              </p>
              <div className="flex gap-2 mt-2">
                <button
                  type="button"
                  onClick={() => {
                    const matchName = nameCheck.suggestions[0].name;
                    update('hackName', matchName);
                    checkSimilarName(matchName, form.platform);
                  }}
                  className="px-2.5 py-1 rounded-md text-xs font-medium bg-status-pending/20 text-status-pending hover:bg-status-pending/30 transition-colors"
                >
                  Use this name
                </button>
                <button
                  type="button"
                  onClick={() => setDismissedSuggestionFor(form.hackName)}
                  className="px-2.5 py-1 rounded-md text-xs font-medium border border-border text-text-muted hover:border-phosphor/30 transition-colors"
                >
                  No, this is different
                </button>
              </div>
            </div>
          )}

          {/* Exact match — this submission will join that hack's existing
              version family. Shared fields + game database links were
              already prefilled above via applyFamilyPrefill; fields that
              got auto-filled carry a small marker (Sparkles icon) so it's
              clear which ones to double-check, not just re-typed blind.
              Wording branches for the "add new version" flow specifically,
              since that flow deliberately does NOT prefill a release date
              (skipDatePrefillRef above) — the generic copy below would
              otherwise claim it did. */}
          {nameCheck?.exactMatch && (
            <div className="p-3 rounded-lg bg-phosphor/5 border border-phosphor/20">
              <p className="text-sm text-text-primary flex items-start gap-1.5">
                <Sparkles size={14} className="text-phosphor shrink-0 mt-0.5" />
                <span>
                  {isAddingNewVersion ? (
                    <>
                      This will be added as a new version of <strong>{nameCheck.exactMatch.name}</strong>. Everything below
                      was pre-filled from that entry except the version number, changelog, and release date — those are
                      exactly the things expected to change this time, so fill those in and adjust anything else that's
                      different for this version.
                    </>
                  ) : (
                    <>
                      This will be added as a new version of <strong>{nameCheck.exactMatch.name}</strong>. Author, release
                      date, description, tags, and any game database links were pre-filled from the existing entry — take a
                      second to check they're still right for this version, and change anything that isn't.
                    </>
                  )}
                </span>
              </p>
              <label className="flex items-center gap-1.5 text-xs text-text-muted mt-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyToAllVersions}
                  onChange={(e) => setApplyToAllVersions(e.target.checked)}
                  className="accent-phosphor"
                />
                Keep author/release date/description/tags/franchise in sync across all versions of this hack
              </label>
            </div>
          )}

          {/* Base ROM (required) — moved up near the top, right after platform
              (which it depends on) and the name-match banners, instead of being
              buried below Patch Details. Required fields shouldn't be easy to miss. */}
          <div ref={baseRomRef} className="p-4 rounded-lg border border-border bg-bg-surface">
            <Field label="Base ROM" required hint="Which unpatched ROM this patch expects — the wrong one usually means a broken result. Pick an approved one, or hash your own copy if it's not listed yet.">
              <BaseRomPicker platform={form.platform} value={baseRom} onChange={setBaseRom} />
            </Field>
          </div>

          {/* Franchise (optional) — same pick-from-the-list-first idea as Base
              ROM above, for the same reason: so hacks of the same franchise
              end up under ONE name instead of three near-duplicates. */}
          <Field
            label="Franchise"
            hint="Optional — the game series this hack belongs to (Super Mario, Zelda, Pokémon…). Pick an existing one so hacks group together; only add a new one if it isn't listed."
            autoFilled={autoFilledFields.has('franchise')}
          >
            <FranchisePicker value={franchise} onChange={(next) => applyFranchise(next)} />
          </Field>

          <Field label="Description" hint="What does this hack change? Optional, but helps verifiers and future archivists." autoFilled={autoFilledFields.has('description')}>
            <textarea rows={4} className={inputClass} value={form.description} onChange={(e) => update('description', e.target.value)} placeholder="A complete overhaul of the original level design with..." />
          </Field>

          <Field label="Version changelog" hint="What's new or different in THIS version compared to earlier ones? Helps people decide whether to update. Leave blank if this is the first version.">
            <textarea rows={3} className={inputClass} value={form.versionChangelog} onChange={(e) => update('versionChangelog', e.target.value)} placeholder="Fixed the softlock in World 3, rebalanced the final boss, added a new title screen." />
          </Field>

          <Field label="Source URL" required hint="Where can others find/download this hack to verify it?">
            <input required type="url" className={inputClass} value={form.sourceUrl} onChange={(e) => update('sourceUrl', e.target.value)} placeholder="https://www.romhacking.net/hacks/..." />
          </Field>

          {/* Tags */}
          <TagsEditor
            value={form.tags}
            autoFilled={autoFilledFields.has('tags')}
            onChange={(tags) => {
              setForm((f) => ({ ...f, tags }));
              setAutoFilledFields((prev) => {
                if (!prev.has('tags')) return prev;
                const next = new Set(prev);
                next.delete('tags');
                return next;
              });
            }}
          />

          {/* Only relevant once a translation-family tag is selected — see
              TRANSLATION_TRIGGER_SLUGS in src/lib/tags.ts. */}
          {form.tags.some((slug) => TRANSLATION_TRIGGER_SLUGS.includes(slug)) && (
            <LanguagePicker
              value={form.translationLanguages}
              onChange={(translationLanguages) => setForm((f) => ({ ...f, translationLanguages }))}
            />
          )}

          {/* Patch info (optional) */}
          <details className="group border border-border rounded-lg">
            <summary className="px-4 py-3 cursor-pointer text-sm font-medium text-text-primary list-none flex items-center justify-between">
              Patch details (optional)
              <span className="text-text-muted text-xs group-open:rotate-180 transition-transform">▾</span>
            </summary>
            <div className="px-4 pb-4 space-y-4">
              <PatchDropzone onParsed={applyPatchParse} />
              {patchFile && (
                <p className="text-xs text-text-secondary">
                  <span className="font-mono">{patchFile.name}</span> will be uploaded when you submit.{' '}
                  <button type="button" className="underline" onClick={() => { setPatchFile(null); setForm((f) => ({ ...f, patchFilename: '', patchSha1: '', patchType: '' })); }}>Remove</button>
                </p>
              )}
              <div className="grid sm:grid-cols-2 gap-5">
                <Field label="Patch type" autoFilled={autoFilledFields.has('patchType')}>
                  <select className={inputClass} value={form.patchType} onChange={(e) => update('patchType', e.target.value)}>
                    <option value="">None</option>
                    {PATCH_TYPES.map((t) => <option key={t} value={t}>{patchTypeLabel(t)}</option>)}
                  </select>
                </Field>
                <Field label="Patch filename" autoFilled={autoFilledFields.has('patchFilename')}>
                  <input className={inputClass} value={form.patchFilename} onChange={(e) => update('patchFilename', e.target.value)} placeholder="hack.bps" />
                </Field>
                <Field label="Patch SHA-1" hint="Drag the patch file in above, or hash it separately and paste the value here" autoFilled={autoFilledFields.has('patchSha1')}>
                  <input className={`${inputClass} font-mono`} value={form.patchSha1} onChange={(e) => update('patchSha1', e.target.value)} placeholder="40-character hex" />
                </Field>
              </div>
            </div>
          </details>

          {/* Links + notes (optional) */}
          <details className="group border border-border rounded-lg">
            <summary className="px-4 py-3 cursor-pointer text-sm font-medium text-text-primary list-none flex items-center justify-between">
              Additional links & notes (optional)
              <span className="text-text-muted text-xs group-open:rotate-180 transition-transform">▾</span>
            </summary>
            <div className="px-4 pb-4 space-y-5">
              <div className="grid sm:grid-cols-2 gap-5">
                <Field label="Release page URL">
                  <input type="url" className={inputClass} value={form.releasePageUrl} onChange={(e) => update('releasePageUrl', e.target.value)} placeholder="https://..." />
                </Field>
                <Field label="GitHub URL">
                  <input type="url" className={inputClass} value={form.githubUrl} onChange={(e) => update('githubUrl', e.target.value)} placeholder="https://github.com/..." />
                </Field>
              </div>
              <Field label="Notes">
                <textarea rows={3} className={inputClass} value={form.notes} onChange={(e) => update('notes', e.target.value)} placeholder="Anything verifiers should know" />
              </Field>
            </div>
          </details>

          {error && (
            <div className="p-3 rounded-lg bg-status-rejected-bg border border-status-rejected/30 text-sm text-status-rejected whitespace-pre-line">
              {error}
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <Button type="submit" loading={submitting} disabled={!!duplicateWarning}>
              {earlyDuplicate ? 'Submit updated information' : 'Submit for review'}
            </Button>
            {/* type="button" is required — Button doesn't default it, and inside
                this <form> an untyped button would submit. Hidden while
                earlyDuplicate is set: in that case submitting doesn't create a
                new entry at all (it proposes changes to the existing one), so
                a "here's your new entry's page" preview would be misleading. */}
            {!earlyDuplicate && (
              <Button type="button" variant="outline" onClick={() => setPreviewOpen(true)}>
                <Eye size={14} /> Preview
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={() => { setStep(1); setEarlyDuplicate(null); }}>Back</Button>
          </div>

          {previewOpen && (
            <SubmissionPreviewOverlay open onClose={() => setPreviewOpen(false)} data={buildPreviewData(romInfo)} />
          )}
        </form>
      )}
    </div>
  );
}
