import { randomUUID } from 'node:crypto';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { LARGE_FILE_MIN, type CleanupItem, type ItemKind, type ScanSection } from '../model.ts';
import { readBundleInfo } from './bundle.ts';
import {
  allocatedBytes, childDirectory, children, directoryBytes, inspectInside, isInside,
  newBudget, pinDirectory, walk, type Boundary, type Budget, type Entry,
} from './filesystem.ts';

const MAX_ITEMS = 1_000;
const MAX_APPS = 300;
const LOG_AGE_MS = 30 * 24 * 60 * 60 * 1_000;
const LOG_NAME = /\.(?:log(?:\.\d+)?(?:\.gz)?|ips|crash|diag|hang|spin)$/i;
const PERSONAL_EXCLUSIONS = new Set(['library', 'applications']);
const APP_RELATED_FOLDERS = [
  { folder: 'Caches', kind: 'cache', suffix: '' },
  { folder: 'Logs', kind: 'log', suffix: '' },
  { folder: 'Preferences', kind: 'preference', suffix: '.plist' },
  { folder: 'Saved Application State', kind: 'state', suffix: '.savedState' },
] as const;

export const BUNDLE_ID = 'org.tidygrove.app';
const OWN_DIR_NAMES = new Set([BUNDLE_ID, 'tidy grove', 'tidy-grove']);

export interface Target {
  item: CleanupItem;
  path: string;
  boundary: Boundary;
  stat: Entry['stat'];
  ownerApp?: string;
}

export interface FoundApp {
  bundle: Target;
  version: string | null;
  related: Target[];
}

function safeLabel(name: string): string {
  // Control characters could make a path misleading in a confirmation dialog.
  return name.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '�');
}

export function displayPath(home: string, path: string): string {
  if (path === home) return '~/';
  return safeLabel(isInside(home, path) ? '~/' + relative(home, path) : path);
}

function asTarget(
  home: Boundary,
  boundary: Boundary,
  entry: Entry,
  kind: ItemKind,
  bytes: number,
  ownerApp?: string,
): Target {
  return {
    boundary,
    path: entry.path,
    stat: entry.stat,
    ownerApp,
    item: {
      id: randomUUID(),
      name: safeLabel(kind === 'app' ? entry.name.slice(0, -4) : entry.name),
      location: displayPath(home.path, entry.path),
      kind,
      bytes,
      modifiedAt: Number(entry.stat.mtimeMs),
    },
  };
}

function section<T>(items: T[], budget: Budget): ScanSection<T> {
  return { items, skipped: budget.skipped, limited: budget.limited, scannedAt: Date.now() };
}

function bySize(a: Target, b: Target): number {
  return b.item.bytes - a.item.bytes || a.item.name.localeCompare(b.item.name);
}

function visible(name: string): boolean {
  return !name.startsWith('.');
}

export async function scanJunk(home: Boundary): Promise<ScanSection<Target>> {
  const budget = newBudget();
  const result: Target[] = [];
  const cutoff = Date.now() - LOG_AGE_MS;
  const caches = await childDirectory(home, join(home.path, 'Library', 'Caches'), budget);
  const logs = await childDirectory(home, join(home.path, 'Library', 'Logs'), budget);

  if (caches) {
    for await (const entry of children(caches, budget, visible)) {
      if (OWN_DIR_NAMES.has(entry.name.toLowerCase())) continue;
      if (result.length >= MAX_ITEMS) {
        budget.limited = true;
        break;
      }
      const bytes = await directoryBytes(entry, budget);
      if (bytes > 0) result.push(asTarget(home, caches, entry, 'cache', bytes));
    }
  }

  if (logs) {
    const use = (name: string) => visible(name) && !OWN_DIR_NAMES.has(name.toLowerCase());
    for await (const entry of walk(logs, budget, use, () => true)) {
      if (!entry.stat.isFile() || !LOG_NAME.test(entry.name)) continue;
      if (Number(entry.stat.mtimeMs) > cutoff) continue;
      if (result.length >= MAX_ITEMS) {
        budget.limited = true;
        break;
      }
      result.push(asTarget(home, logs, entry, 'log', allocatedBytes(entry.stat)));
    }
  }

  return section(result.sort(bySize), budget);
}

export function isPersonalFolder(home: string, path: string): boolean {
  if (path === home) return true;
  if (!isInside(home, path)) return false;
  const parts = relative(home, path).split(sep);
  return parts.every((part) => visible(part) && !extname(part))
    && !PERSONAL_EXCLUSIONS.has(parts[0].toLowerCase());
}

export async function scanLarge(home: Boundary, path: string): Promise<ScanSection<Target>> {
  const budget = newBudget();
  const result: Target[] = [];
  const folder = path === home.path ? home : await childDirectory(home, path, budget);
  if (!folder) return section(result, budget);
  const descend = (entry: Entry) => !extname(entry.name)
    && !(dirname(entry.path) === home.path && PERSONAL_EXCLUSIONS.has(entry.name.toLowerCase()));

  for await (const entry of walk(folder, budget, visible, descend)) {
    const bytes = allocatedBytes(entry.stat);
    if (!entry.stat.isFile() || bytes < LARGE_FILE_MIN) continue;
    if (result.length >= MAX_ITEMS) {
      budget.limited = true;
      break;
    }
    result.push(asTarget(home, folder, entry, 'large', bytes));
  }
  return section(result.sort(bySize), budget);
}

async function relatedTo(
  home: Boundary, path: string, id: string, budget: Budget,
): Promise<Target[]> {
  const related: Target[] = [];
  for (const { folder, kind, suffix } of APP_RELATED_FOLDERS) {
    const root = await childDirectory(home, join(home.path, 'Library', folder), budget);
    if (!root) continue;

    const name = id + suffix;
    const location = join(root.path, name);
    const stat = await inspectInside(root, location, budget);
    if (!stat || (!stat.isDirectory() && !stat.isFile())) continue;
    if (kind === 'preference' && !stat.isFile()) continue;
    if (kind === 'state' && !stat.isDirectory()) continue;
    const entry = { name, path: location, stat };
    related.push(asTarget(home, root, entry, kind, await directoryBytes(entry, budget), path));
  }
  return related;
}

export async function scanApps(
  home: Boundary,
  systemApps: string,
  ownApp: string | null,
): Promise<ScanSection<FoundApp>> {
  const budget = newBudget();
  const system = await pinDirectory(systemApps, budget);
  const personal = await childDirectory(home, join(home.path, 'Applications'), budget);
  const found: { entry: Entry; root: Boundary; id: string | null; version: string | null }[] = [];
  const ids = new Map<string, number>();

  for (const root of [system, personal]) {
    if (!root) continue;
    for await (const entry of walk(root, budget, visible, ({ name }) => !extname(name))) {
      if (!entry.stat.isDirectory() || extname(entry.name).toLowerCase() !== '.app') continue;
      if (found.length >= MAX_APPS) {
        budget.limited = true;
        break;
      }
      const { id, version } = await readBundleInfo(root, entry.path);
      if (id) ids.set(id.toLowerCase(), (ids.get(id.toLowerCase()) ?? 0) + 1);
      found.push({ entry, root, id, version });
    }
  }

  const result: FoundApp[] = [];
  const completeList = !budget.limited && !budget.skipped;
  for (const { entry, root, id, version } of found) {
    const key = id?.toLowerCase();
    if (entry.path === ownApp || key === BUNDLE_ID || basename(entry.path) === 'Tidy Grove.app') {
      continue;
    }
    const bundle = asTarget(home, root, entry, 'app', await directoryBytes(entry, budget), entry.path);
    // Require an exact bundle-ID match and avoid files shared by known installations or macOS.
    const related = id && key && !key.startsWith('com.apple.') && ids.get(key) === 1 && completeList
      ? await relatedTo(home, entry.path, id, budget)
      : [];
    result.push({ bundle, version, related });
  }

  return section(result.sort((a, b) => bySize(a.bundle, b.bundle)), budget);
}
