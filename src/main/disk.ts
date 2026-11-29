import { basename, dirname, join, relative } from 'node:path';
import { LARGE_FILE_MIN, type DiskMap, type StorageNode } from '../model.ts';
import type { ScanActivity } from './activity.ts';
import { allocatedBytes, children, newBudget, pinDirectory, type Boundary } from './filesystem.ts';
import { considerLarge, displayPath, isPersonalFolder, LargestFiles, safeLabel } from './scan.ts';

export interface ScanVolume {
  path: string;
  logicalRoot: string;
  name: string;
}

export const startupVolumes: ScanVolume[] = [
  { path: '/System/Volumes/Data', logicalRoot: '/', name: 'Startup data' },
  { path: '/', logicalRoot: '/', name: 'macOS system' },
];

interface Measurement { path: string; bytes: number; partial: boolean }
interface Pending {
  dir: Boundary;
  logical: string;
  branch: StorageNode[];
  measurement?: Measurement;
  depth: number;
}

const PARALLEL_DIRECTORIES = 4;
const MAP_NODE_LIMIT = 6_000;
const LIBRARY_SIZE_FOLDERS = new Set(['Caches', 'Logs', 'Preferences', 'Saved Application State',
  'HTTPStorages', 'WebKit', 'Application Support', 'Containers', 'Application Scripts']);

function wantsMeasurement(home: string, path: string): boolean {
  if (path.endsWith('.app')) return true;
  const parent = dirname(path);
  return LIBRARY_SIZE_FOLDERS.has(basename(parent)) && dirname(parent) === join(home, 'Library');
}

function makeNode(name: string, location: string): StorageNode {
  return { name: safeLabel(name), location, bytes: 0, children: [] };
}

function rank(node: StorageNode): void {
  node.children.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
  node.children.length = Math.min(40, node.children.length);
  node.children.forEach(rank);
}

export async function scanDisk(home: Boundary, volumes: ScanVolume[], activity: ScanActivity) {
  const start = Date.now();
  const startCount = activity.progress.entries;
  const budget = newBudget(activity);
  const largest = new LargestFiles();
  const roots: StorageNode[] = [];
  const seenDirectories = new Map<bigint, Set<bigint>>();
  const seenLinks = new Map<bigint, Set<bigint>>();
  const measurements: Measurement[] = [];
  const denied = new Set<string>();
  let nodes = 0;

  for (const volume of volumes) {
    activity.check();
    const pinned = await pinDirectory(volume.path, budget);
    if (!pinned) { budget.limited = true; continue; }
    const dirs = seenDirectories.get(pinned.dev) ?? new Set<bigint>();
    const links = seenLinks.get(pinned.dev) ?? new Set<bigint>();
    seenDirectories.set(pinned.dev, dirs);
    seenLinks.set(pinned.dev, links);
    if (dirs.has(pinned.ino)) continue;
    dirs.add(pinned.ino);
    const root = makeNode(volume.name, volume.logicalRoot);
    roots.push(root);
    const pending: Pending[] = [{ dir: pinned, logical: volume.logicalRoot, branch: [root], depth: 0 }];

    async function visit({ dir, logical, branch, measurement, depth }: Pending): Promise<void> {
      const local = newBudget(activity);
      let bytes = 0;
      for await (const entry of children(dir, local, () => true)) {
        const stat = entry.stat;
        if (stat.isDirectory()) {
          const path = join(logical, entry.name);
          // These are mount gateways or backup trees. Other devices are also excluded by children().
          if (path === '/System/Volumes' || path === '/Volumes' || path === '/dev'
            || entry.name === '.MobileBackups' || entry.name === 'Backups.backupdb') continue;
          if (dirs.has(stat.ino)) continue;
          dirs.add(stat.ino);
          if (depth >= 192) { local.limited = true; continue; }
          let nextBranch = branch;
          if (nodes < MAP_NODE_LIMIT && (depth < 2 || logical === home.path || dirname(logical) === home.path)) {
            const node = makeNode(entry.name, displayPath(home.path, path));
            branch[branch.length - 1].children.push(node);
            nextBranch = [...branch, node];
            nodes++;
          }
          let nextMeasure = measurement;
          if (!nextMeasure && wantsMeasurement(home.path, path)) {
            nextMeasure = { path, bytes: allocatedBytes(stat), partial: false };
            measurements.push(nextMeasure);
          }
          pending.push({
            dir: { path: entry.path, dev: stat.dev, ino: stat.ino }, logical: path, branch: nextBranch,
            measurement: nextMeasure, depth: depth + 1,
          });
          const ownBytes = allocatedBytes(stat);
          bytes += ownBytes;
          if (nextBranch !== branch) nextBranch[nextBranch.length - 1].bytes += ownBytes;
        } else {
          const size = allocatedBytes(stat);
          if ((size >= LARGE_FILE_MIN || /\.(dmg|m?pkg)$/i.test(entry.name)) && !entry.name.startsWith('.')
            && !entry.name.endsWith('.icloud') && isPersonalFolder(home.path, logical)) {
            considerLarge(home, home, { ...entry, path: join(logical, entry.name) }, largest);
          }
          if (stat.nlink > 1n) {
            if (links.has(stat.ino)) continue;
            links.add(stat.ino);
          }
          bytes += size;
        }
      }
      for (const node of branch) node.bytes += bytes;
      if (measurement) {
        measurement.bytes += bytes;
        if (local.skipped || local.limited) measurement.partial = true;
      }
      budget.skipped += local.skipped;
      budget.limited ||= local.limited;
      for (const path of local.denied) {
        if (denied.size < 24) denied.add(displayPath(home.path, join(volume.logicalRoot, relative(volume.path, path))));
      }
    }

    while (pending.length) {
      activity.check();
      // Wait for every in-flight directory before discarding a cancelled scan.
      const batch = await Promise.allSettled(pending.splice(-PARALLEL_DIRECTORIES).map(visit));
      for (const job of batch) if (job.status === 'rejected') throw job.reason;
    }
    rank(root);
  }
  activity.check();
  for (const measurement of measurements) {
    if (!measurement.partial) activity.measured.set(measurement.path, measurement.bytes);
  }
  for (const path of budget.denied) if (denied.size < 24) denied.add(displayPath(home.path, path));
  const disk: DiskMap = {
    roots, skipped: budget.skipped, limited: budget.limited, denied: [...denied],
    entries: activity.progress.entries - startCount, elapsedMs: Date.now() - start, scannedAt: Date.now(),
  };
  return { disk, large: largest.finish(budget) };
}
