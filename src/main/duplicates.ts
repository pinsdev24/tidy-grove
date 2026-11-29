import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { DUPLICATE_FILE_MIN } from '../model.ts';
import type { ScanActivity } from './activity.ts';
import { allocatedBytes, newBudget, recordReadError, sameItem, type Boundary, type Budget } from './filesystem.ts';
import { asTarget, personalFiles, section, type Target } from './scan.ts';

export interface FoundCopies { keeper: Target; copies: Target[] }
const SAMPLE = 32 * 1024;
const CHUNK = 512 * 1024;
const MAX_CANDIDATES = 50_000;

async function fingerprint(target: Target, sample: boolean, budget: Budget): Promise<string | null> {
  budget.activity?.check();
  try {
    if (await realpath(target.path) !== target.path) return null;
    const handle = await open(target.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = await handle.stat({ bigint: true });
      if (!before.isFile() || !sameItem(target.stat, before)) return null;
      const size = Number(before.size);
      const hash = createHash('sha256');
      const buffer = Buffer.allocUnsafe(sample ? SAMPLE : CHUNK);
      const ranges = sample ? [[0, SAMPLE], [size - SAMPLE, size]] : [[0, size]];
      for (const [start, end] of ranges) {
        let offset = start;
        while (offset < end) {
          budget.activity?.check();
          const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, end - offset), offset);
          if (!bytesRead) return null;
          hash.update(buffer.subarray(0, bytesRead));
          offset += bytesRead;
        }
      }
      return sameItem(before, await handle.stat({ bigint: true })) ? hash.digest('hex') : null;
    } finally {
      await handle.close();
    }
  } catch (error) {
    recordReadError(error, budget);
    return null;
  }
}

async function matchingHashes(groups: Target[][], sample: boolean, budget: Budget) {
  const matches: Target[][] = [];
  for (const group of groups) {
    if (group.length < 2) continue;
    const hashes = new Map<string, Target[]>();
    for (const target of group) {
      if (budget.activity) budget.activity.progress.location = target.path;
      const hash = await fingerprint(target, sample, budget);
      if (hash) {
        const set = hashes.get(hash);
        if (set) set.push(target);
        else hashes.set(hash, [target]);
      }
    }
    for (const values of hashes.values()) if (values.length > 1) matches.push(values);
  }
  return matches;
}

export async function scanDuplicates(home: Boundary, path: string, activity: ScanActivity) {
  const budget = newBudget(activity);
  const sizes = new Map<bigint, Target[]>();
  let count = 0;
  for await (const { entry, folder } of personalFiles(home, path, budget)) {
    if (entry.stat.nlink !== 1n || entry.stat.size < BigInt(DUPLICATE_FILE_MIN)) continue;
    const bytes = allocatedBytes(entry.stat);
    if (!bytes) continue;
    if (count >= MAX_CANDIDATES) { budget.limited = true; break; }
    const target = asTarget(home, folder, entry, 'copy', bytes);
    const group = sizes.get(entry.stat.size);
    if (group) group.push(target);
    else sizes.set(entry.stat.size, [target]);
    count++;
  }
  activity.stage('Comparing file samples');
  const samples = await matchingHashes([...sizes.values()], true, budget);
  activity.stage('Verifying exact copies');
  const matches = await matchingHashes(samples, false, budget);
  const groups = matches.map((files) => {
    files.sort((a, b) => a.item.modifiedAt - b.item.modifiedAt || a.path.localeCompare(b.path));
    const [keeper, ...copies] = files;
    for (const copy of copies) copy.keeper = keeper;
    return { keeper, copies };
  });
  const extraBytes = (group: FoundCopies) => group.copies.reduce((total, target) => total + target.item.bytes, 0);
  return section(groups.sort((a, b) => extraBytes(b) - extraBytes(a)), budget);
}
