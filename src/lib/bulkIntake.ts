// src/lib/bulkIntake.ts
//
// Turns what the person dropped on the bulk screen into individual Files
// ready to hash — ROMs or patches — opening zip / 7z / RAR / gz archives in
// the browser along the way. Built ON archiveExtract.ts's primitives
// (classifyArchive, readZipCandidates, read7zCandidates, readGzipFile): it
// does not re-implement any archive reading, only the "take EVERY matching
// file" policy bulk needs. The single-file screens (ROMProcessor,
// PatchFileUpload) instead ask the person to pick one file from an archive;
// here an archive holding several versions is the normal case, so every
// match becomes a row.
//
// Nothing here ever leaves the browser.

import {
  classifyArchive,
  readZipCandidates,
  read7zCandidates,
  readGzipFile,
  pickAutoCandidate,
  pickAutoPatchCandidate,
  type ArchiveCandidate,
} from './archiveExtract';
import { extensionOf, looksLikeKnownNonRomFile, looksLikeRomFile } from './romExtensions';
import { patchTypeFromFilename, type PatchTypeValue } from './patchTypes';

export type IntakeKind = 'rom' | 'patch';

export interface IntakeResult {
  files: File[];
  /** Plain-language things the person should know (skipped files, failures). */
  notes: string[];
}

// Guards the TOTAL pulled out of archives in one drop. Each extraction is
// already individually capped inside archiveExtract.ts; this stops a big
// multi-version archive from holding several of those in memory at once.
const MAX_TOTAL_EXTRACT_BYTES = 1.5 * 1024 * 1024 * 1024;

function wrap(bytes: Uint8Array, name: string, lastModified: number): File {
  // Same construction ROMProcessor.tsx / PatchFileUpload.tsx use.
  return new File([new Uint8Array(bytes)], name, { lastModified });
}

function selectFromArchive(kind: IntakeKind, candidates: ArchiveCandidate[]): ArchiveCandidate[] {
  const matching = candidates.filter((c) => (kind === 'rom' ? c.looksLikeRom : patchTypeFromFilename(c.basename) !== null));
  if (matching.length > 0) return matching;
  // Nothing matched by extension: fall back to the single-file screens' own
  // rule — exactly one plausible file is taken, anything less certain isn't.
  const only = kind === 'rom' ? pickAutoCandidate(candidates) : pickAutoPatchCandidate(candidates);
  return only ? [only] : [];
}

type OpenedArchive = Extract<Awaited<ReturnType<typeof readZipCandidates | typeof read7zCandidates>>, { ok: true }>;

async function extractAll(file: File, archive: OpenedArchive, chosen: ArchiveCandidate[], notes: string[]): Promise<File[]> {
  const files: File[] = [];
  let total = 0;
  for (const c of chosen) {
    total += c.size ?? 0;
    if (total > MAX_TOTAL_EXTRACT_BYTES) {
      notes.push(`${file.name}: too much to open at once — opened ${files.length} of ${chosen.length} files. Drop the rest separately.`);
      break;
    }
    try {
      files.push(wrap(await archive.extract(c.path), c.basename, file.lastModified));
    } catch (err) {
      notes.push(`${file.name} › ${c.basename}: ${err instanceof Error ? err.message : "couldn't be extracted"}`);
    }
  }
  return files;
}

export async function expandDropped(file: File, kind: IntakeKind): Promise<IntakeResult> {
  const out: IntakeResult = { files: [], notes: [] };
  const what = kind === 'rom' ? 'ROM' : 'patch';
  const format = classifyArchive(file.name);

  if (format.kind === 'unsupported') {
    out.notes.push(`${file.name}: ${format.label} archives can't be opened in your browser — extract it on your device and drop the ${what} files in directly.`);
    return out;
  }

  if (format.kind === 'gzip') {
    const result = await readGzipFile(file);
    if (!result.ok) out.notes.push(`${file.name}: ${result.error}`);
    else out.files.push(wrap(result.bytes, result.innerName, file.lastModified));
    return out;
  }

  if (format.kind === 'zip' || format.kind === 'sevenzip') {
    const outcome = format.kind === 'zip' ? await readZipCandidates(file) : await read7zCandidates(file, format.label);
    if (!outcome.ok) {
      out.notes.push(`${file.name}: ${outcome.error}`);
      return out;
    }
    const chosen = selectFromArchive(kind, outcome.candidates);
    if (chosen.length === 0) {
      out.notes.push(`${file.name}: no ${what} files found inside.`);
      return out;
    }
    out.files.push(...(await extractAll(file, outcome, chosen, out.notes)));
    return out;
  }

  // A plain file. A ROM drop accepts anything that isn't obviously a
  // readme/manual/image (the person picked it on purpose, and ROM extensions
  // are open-ended); a patch drop needs a recognised patch extension.
  if (kind === 'rom') {
    if (looksLikeKnownNonRomFile(file.name)) out.notes.push(`${file.name}: skipped — that doesn't look like a ROM.`);
    else out.files.push(file);
  } else if (patchTypeFromFilename(file.name) === null) {
    out.notes.push(`${file.name}: skipped — not a recognised patch type (.ips, .bps, .ups, .xdelta, .ppf, .aps).`);
  } else {
    out.files.push(file);
  }
  return out;
}

// ─── One box for both ──────────────────────────────────────────────────────

export interface MixedIntakeResult {
  roms: File[];
  patches: Array<{ file: File; patchType: PatchTypeValue | null }>;
  notes: string[];
}

/**
 * For a patch saved under an unexpected extension: the format's opening bytes.
 * A browser-side guess only — the server still checks every upload itself.
 * IPS also needs its "EOF" ending, so a text file that starts "PATCH NOTES"
 * isn't mistaken for one.
 */
async function sniffPatchType(file: File): Promise<PatchTypeValue | null> {
  try {
    const bytes = async (blob: Blob) => Array.from(new Uint8Array(await blob.arrayBuffer()));
    const head = await bytes(file.slice(0, 5));
    const text = String.fromCharCode(...head);
    if (text === 'PATCH') return String.fromCharCode(...(await bytes(file.slice(-3)))) === 'EOF' ? 'IPS' : null;
    if (text.startsWith('BPS1')) return 'BPS';
    if (text.startsWith('UPS1')) return 'UPS';
    if (text.startsWith('APS1')) return 'APS';
    if (/^PPF\d\d$/.test(text)) return 'PPF';
    if (head[0] === 0xd6 && head[1] === 0xc3 && head[2] === 0xc4 && head[3] === 0x00) return 'XDELTA';
  } catch {
    /* unreadable: the hashing step reports it */
  }
  return null;
}

async function sortFile(file: File, out: MixedIntakeResult): Promise<void> {
  let patchType = patchTypeFromFilename(file.name);
  if (!patchType && !looksLikeRomFile(file.name)) patchType = await sniffPatchType(file);
  if (patchType) out.patches.push({ file, patchType });
  else if (looksLikeKnownNonRomFile(file.name)) out.notes.push(`${file.name}: skipped — that doesn't look like a ROM or a patch.`);
  else out.roms.push(file);
}

/** Like expandDropped, but takes ROMs and patches together and tells them apart. */
export async function expandMixed(file: File): Promise<MixedIntakeResult> {
  const out: MixedIntakeResult = { roms: [], patches: [], notes: [] };
  const format = classifyArchive(file.name);

  if (format.kind === 'unsupported') {
    out.notes.push(`${file.name}: ${format.label} archives can't be opened in your browser — extract it on your device and drop the files in directly.`);
  } else if (format.kind === 'gzip') {
    const result = await readGzipFile(file);
    if (!result.ok) out.notes.push(`${file.name}: ${result.error}`);
    else await sortFile(wrap(result.bytes, result.innerName, file.lastModified), out);
  } else if (format.kind === 'zip' || format.kind === 'sevenzip') {
    const archive = format.kind === 'zip' ? await readZipCandidates(file) : await read7zCandidates(file, format.label);
    if (!archive.ok) {
      out.notes.push(`${file.name}: ${archive.error}`);
      return out;
    }
    const patches = archive.candidates.filter((c) => patchTypeFromFilename(c.basename) !== null);
    // Patch releases often bundle the patching tool; its .exe is not a ROM.
    const isTool = (name: string) => patches.length > 0 && ['exe', 'com'].includes(extensionOf(name) ?? '');
    let roms = archive.candidates.filter((c) => c.looksLikeRom && !isTool(c.basename));
    if (roms.length === 0 && patches.length === 0) {
      const only = pickAutoCandidate(archive.candidates);
      if (only) roms = [only];
    } else if (roms.length === 0) {
      // Beside a patch, never guess that a leftover file is the ROM.
      const left = archive.candidates.filter((c) => !patches.includes(c) && !looksLikeKnownNonRomFile(c.basename));
      if (left.length > 0) {
        out.notes.push(`${file.name}: took the patch, but left out ${left.map((c) => c.basename).join(', ')}. If one of those is the ROM, extract it and drop it in.`);
      }
    }
    const chosen = [...roms, ...patches];
    if (chosen.length === 0) out.notes.push(`${file.name}: no ROM or patch files found inside.`);
    for (const f of await extractAll(file, archive, chosen, out.notes)) await sortFile(f, out);
  } else {
    await sortFile(file, out);
  }
  return out;
}
