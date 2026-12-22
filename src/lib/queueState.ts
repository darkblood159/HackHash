// src/lib/queueState.ts
//
// Pure logic for /submit/queue (many DIFFERENT hacks at once). The payload
// itself is built by buildCreatePayload (bulkRowState.ts), not copied here.
import type { PlatformValue } from '@/types';
import { hackNameFromFilename, normalizeStem, normalizeVersion, pairPatches, versionCompare, versionFromFilename } from './bulkPairing';

// Only extensions that mean one platform. .bin/.iso/.chd and friends stay blank.
const EXT_PLATFORM: Record<string, PlatformValue> = {
  sfc: 'SNES', smc: 'SNES', fig: 'SNES', nes: 'NES', fds: 'NES', gb: 'GB', gbc: 'GBC', gba: 'GBA',
  nds: 'NDS', '3ds': 'N3DS', z64: 'N64', n64: 'N64', v64: 'N64', gen: 'GENESIS', smd: 'GENESIS',
  sms: 'SMS', gg: 'GG', pce: 'PCENGINE', '32x': 'S32X', a26: 'ATARI2600', a78: 'ATARI7800',
  lnx: 'LYNX', ngc: 'NGPC', vb: 'VIRTUALBOY',
};

export function guessPlatform(filename: string): PlatformValue | '' {
  return EXT_PLATFORM[filename.slice(filename.lastIndexOf('.') + 1).toLowerCase()] ?? '';
}

/** Same hack = same platform + same name, ignoring case and spacing. */
export function hackKey(row: { hackName: string; platform: string }): string {
  return `${row.platform}|${row.hackName.trim().toLowerCase().replace(/\s+/g, ' ')}`;
}

/** Oldest version first within a hack: version chips are ordered by creation. */
export function queueOrder<T extends { hackName: string; platform: string; version: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => hackKey(a).localeCompare(hackKey(b)) || versionCompare(a.version, b.version));
}

/**
 * Which patch goes with which ROM. Across DIFFERENT hacks a version number
 * alone proves nothing, so only: identical file names, else same name AND
 * version with exactly one candidate on each side.
 */
export function pairQueuePatches(
  rows: Array<{ key: string; filename: string; version: string }>,
  patches: Array<{ key: string; filename: string }>
): Map<string, string> {
  const out = new Map<string, string>();
  pairPatches(rows, patches).pairs.forEach((p, rowKey) => {
    if (p.confidence === 'exact') out.set(rowKey, p.patchKey);
  });
  const used = new Set(out.values());
  const freeRows = rows.filter((r) => !out.has(r.key));
  const freePatches = patches.filter((p) => !used.has(p.key));
  const sig = (name: string, version: string) => {
    const n = normalizeStem(`${hackNameFromFilename(name)}.x`);
    const v = normalizeVersion(version);
    return n && v ? `${n}|${v}` : '';
  };
  for (const r of freeRows) {
    const s = sig(r.filename, r.version);
    if (!s) continue;
    const mine = freePatches.filter((p) => sig(p.filename, versionFromFilename(p.filename) ?? '') === s);
    if (mine.length === 1 && freeRows.filter((o) => sig(o.filename, o.version) === s).length === 1) {
      out.set(r.key, mine[0].key);
    }
  }
  return out;
}
