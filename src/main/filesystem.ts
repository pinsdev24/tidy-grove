import type { BigIntStats } from 'node:fs';
import { lstat, opendir, realpath, statfs } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { ScanActivity } from './activity.ts';
import type { Storage } from '../model.ts';

export interface Boundary {
  path: string;
  dev: bigint;
  ino: bigint;
}

export interface Entry {
  path: string;
  name: string;
  stat: BigIntStats;
}

export interface Budget {
  activity?: ScanActivity;
  denied: Set<string>;
  skipped: number;
  limited: boolean;
}

const MAX_DEPTH = 64;
const STAT_BATCH_SIZE = 32;

export function newBudget(activity?: ScanActivity): Budget {
  return { activity, denied: new Set(), skipped: 0, limited: false };
}

export function isInside(root: string, target: string): boolean {
  const distance = relative(root, target);
  return distance !== '' && distance !== '..'
    && !distance.startsWith('..' + sep) && !isAbsolute(distance);
}

export function recordReadError(error: unknown, budget?: Budget): void {
  budget?.activity?.check();
  const { code, path } = (error ?? {}) as NodeJS.ErrnoException;
  if (!budget || code === 'ENOENT' || code === 'ENOTDIR') return;
  budget.skipped++;
  if ((code === 'EPERM' || code === 'EACCES') && path && budget.denied.size < 24) budget.denied.add(path);
}

async function readStat(path: string, budget?: Budget): Promise<BigIntStats | null> {
  try {
    return await lstat(path, { bigint: true });
  } catch (error) {
    recordReadError(error, budget);
    return null;
  }
}

export async function pinDirectory(path: string, budget?: Budget): Promise<Boundary | null> {
  const stat = await readStat(path, budget);
  if (!stat?.isDirectory()) return null;
  try {
    if (await realpath(path) === path) return { path, dev: stat.dev, ino: stat.ino };
  } catch (error) {
    recordReadError(error, budget);
  }
  return null;
}

export async function inspectInside(
  boundary: Boundary,
  target: string,
  budget?: Budget,
): Promise<BigIntStats | null> {
  if (!isInside(boundary.path, target)) return null;
  const root = await readStat(boundary.path, budget);
  if (!root?.isDirectory() || root.dev !== boundary.dev || root.ino !== boundary.ino) return null;

  const segments = relative(boundary.path, target).split(sep);
  let current = boundary.path;
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment);
    const stat = await readStat(current, budget);
    if (!stat || stat.isSymbolicLink() || stat.dev !== boundary.dev) return null;
    if (index === segments.length - 1) return stat;
    if (!stat.isDirectory()) return null;
  }
  return null;
}

export async function childDirectory(
  boundary: Boundary,
  target: string,
  budget?: Budget,
): Promise<Boundary | null> {
  const stat = await inspectInside(boundary, target, budget);
  return stat?.isDirectory() ? { path: target, dev: stat.dev, ino: stat.ino } : null;
}

async function statBatch(directory: Boundary, names: string[], budget: Budget): Promise<Entry[]> {
  const entries = await Promise.all(names.map(async (name) => {
    const path = join(directory.path, name);
    const stat = await readStat(path, budget);
    return stat && stat.dev === directory.dev && (stat.isFile() || stat.isDirectory())
      ? { path, name, stat }
      : null;
  }));
  return entries.filter((entry) => entry !== null);
}

export async function* children(
  directory: Boundary,
  budget: Budget,
  include: (name: string) => boolean,
): AsyncGenerator<Entry> {
  try {
    budget.activity?.check();
    if (budget.activity) budget.activity.progress.location = directory.path;
    const current = await readStat(directory.path, budget);
    if (!current?.isDirectory() || current.ino !== directory.ino || current.dev !== directory.dev
      || await realpath(directory.path) !== directory.path) return;

    const dir = await opendir(directory.path);
    const batch: string[] = [];
    for await (const dirent of dir) {
      if (budget.activity) {
        budget.activity.check();
        budget.activity.progress.entries++;
      }
      if (!include(dirent.name) || dirent.isSymbolicLink()) continue;

      batch.push(dirent.name);
      if (batch.length === STAT_BATCH_SIZE) {
        yield* await statBatch(directory, batch, budget);
        batch.length = 0;
      }
    }
    if (batch.length) yield* await statBatch(directory, batch, budget);
  } catch (error) {
    recordReadError(error, budget);
  }
}

export async function* walk(
  directory: Boundary,
  budget: Budget,
  include: (name: string) => boolean,
  descend: (entry: Entry) => boolean,
  depth = 0,
): AsyncGenerator<Entry> {
  for await (const entry of children(directory, budget, include)) {
    yield entry;
    if (!entry.stat.isDirectory() || !descend(entry)) continue;
    if (depth >= MAX_DEPTH) {
      budget.limited = true;
      continue;
    }
    const pinned = { path: entry.path, dev: entry.stat.dev, ino: entry.stat.ino };
    yield* walk(pinned, budget, include, descend, depth + 1);
  }
}

export function allocatedBytes(stat: BigIntStats): number {
  return Number(stat.blocks * 512n);
}

export async function directoryBytes(entry: Entry, budget: Budget): Promise<number> {
  if (!entry.stat.isDirectory()) return allocatedBytes(entry.stat);
  const key = entry.path;
  const cached = budget.activity?.measured.get(key);
  if (cached !== undefined) return cached;
  const beforeSkipped = budget.skipped;
  let bytes = allocatedBytes(entry.stat);
  const seen = new Set<bigint>();
  const directory = { path: entry.path, dev: entry.stat.dev, ino: entry.stat.ino };
  for await (const child of walk(directory, budget, () => true, () => true)) {
    if (child.stat.nlink > 1n && child.stat.isFile()) {
      if (seen.has(child.stat.ino)) continue;
      seen.add(child.stat.ino);
    }
    bytes += allocatedBytes(child.stat);
  }
  if (!budget.limited && budget.skipped === beforeSkipped) budget.activity?.measured.set(key, bytes);
  return bytes;
}

export function sameItem(previous: BigIntStats, current: BigIntStats): boolean {
  return previous.dev === current.dev && previous.ino === current.ino
    && previous.mode === current.mode && previous.size === current.size
    && previous.mtimeNs === current.mtimeNs && previous.ctimeNs === current.ctimeNs;
}

export async function storageFor(home: string): Promise<Storage | null> {
  try {
    const stat = await statfs(home, { bigint: true });
    const totalBytes = Number(stat.bsize * stat.blocks);
    const availableBytes = Math.max(0, Math.min(totalBytes, Number(stat.bsize * stat.bavail)));
    return totalBytes > 0 ? { totalBytes, availableBytes } : null;
  } catch {
    return null;
  }
}
