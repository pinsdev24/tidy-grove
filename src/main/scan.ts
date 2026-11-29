import { randomUUID } from 'node:crypto';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { LARGE_FILE_MIN, type CleanupItem, type ItemKind, type ScanSection } from '../model.ts';
import type { ScanActivity } from './activity.ts';
import { readBundleInfo } from './bundle.ts';
import {
  allocatedBytes, childDirectory, children, directoryBytes, inspectInside, isInside,
  newBudget, pinDirectory, walk, type Boundary, type Budget, type Entry,
} from './filesystem.ts';

const MAX_ITEMS = 1_000;
const MAX_APPS = 2_000;
const MONTH = 30 * 86_400_000;
const LOG_NAME = /\.(?:log(?:\.\d+)?(?:\.gz)?|ips|crash|diag|hang|spin)$/i;
const INSTALLER = /\.(dmg|pkg|mpkg)$/i;
const PERSONAL_EXCLUSIONS = new Set(['library', 'applications']);
const PACKAGE = /\.(?:app|bundle|framework|plugin|kext|pkg|rtfd|pages|numbers|key|photoslibrary|photolibrary|musiclibrary|imovielibrary|fcpbundle|logicx|band|xcodeproj|xcworkspace|playground|sparsebundle|backupbundle|vmwarevm|pvm|vmbundle)$/i;
const APP_RELATED_FOLDERS = [
  { folder: 'Caches', kind: 'cache', suffix: '' },
  { folder: 'Logs', kind: 'log', suffix: '' },
  { folder: 'Preferences', kind: 'preference', suffix: '.plist' },
  { folder: 'Saved Application State', kind: 'state', suffix: '.savedState' },
  { folder: 'HTTPStorages', kind: 'web', suffix: '' },
  { folder: 'WebKit', kind: 'web', suffix: '' },
  { folder: 'Application Support', kind: 'support', suffix: '' },
  { folder: 'Containers', kind: 'container', suffix: '' },
  { folder: 'Application Scripts', kind: 'script', suffix: '' },
] as const;

// Vendor-documented profile roots. The marker distinguishes a real profile from a similarly named folder.
const NAMED_PROFILES = new Map<string, { directory: string; marker: string; markerIsFile: boolean }>([
  ['com.microsoft.vscode', { directory: 'Code', marker: 'User', markerIsFile: false }],
  ['com.google.chrome', { directory: 'Google/Chrome', marker: 'Local State', markerIsFile: true }],
  ['org.chromium.chromium', { directory: 'Chromium', marker: 'Local State', markerIsFile: true }],
]);

export const BUNDLE_ID = 'org.tidygrove.app';
const OWN_DIR_NAMES = new Set([BUNDLE_ID, 'tidy grove', 'tidy-grove']);

export interface Target {
  item: CleanupItem;
  path: string;
  boundary: Boundary;
  stat: Entry['stat'];
  ownerApp?: string;
  keeper?: Target;
}

export interface FoundApp {
  bundle: Target;
  identifier: string | null;
  version: string | null;
  lastUsed: number | null;
  related: Target[];
}

export function safeLabel(name: string): string {
  return name.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '�');
}

export function displayPath(home: string, path: string): string {
  if (path === home) return '~/';
  return safeLabel(isInside(home, path) ? '~/' + relative(home, path) : path);
}

export function asTarget(
  home: Boundary, boundary: Boundary, entry: Entry, kind: ItemKind, bytes: number, ownerApp?: string,
): Target {
  return {
    boundary, path: entry.path, stat: entry.stat, ownerApp,
    item: {
      id: randomUUID(), name: safeLabel(kind === 'app' ? entry.name.slice(0, -4) : entry.name),
      location: displayPath(home.path, entry.path), kind, bytes, modifiedAt: Number(entry.stat.mtimeMs),
    },
  };
}

export function section<T>(items: T[], budget: Budget): ScanSection<T> {
  return { items, skipped: budget.skipped, limited: budget.limited, scannedAt: Date.now() };
}

export function bySize(a: Target, b: Target): number {
  return b.item.bytes - a.item.bytes || a.item.name.localeCompare(b.item.name);
}

const visible = (name: string) => !name.startsWith('.');
const descendPersonal = (home: string, entry: Entry) => !PACKAGE.test(entry.name)
  && !(dirname(entry.path) === home && PERSONAL_EXCLUSIONS.has(entry.name.toLowerCase()));

export function isPersonalFolder(home: string, path: string): boolean {
  if (path === home) return true;
  if (!isInside(home, path)) return false;
  const parts = relative(home, path).split(sep);
  return parts.every((part) => visible(part) && !PACKAGE.test(part))
    && !PERSONAL_EXCLUSIONS.has(parts[0].toLowerCase());
}

export async function* personalFiles(home: Boundary, path: string, budget: Budget) {
  const folder = path === home.path ? home : await childDirectory(home, path, budget);
  if (!folder) return;
  for await (const entry of walk(folder, budget, visible, (entry) => descendPersonal(home.path, entry))) {
    if (entry.stat.isFile() && !entry.name.endsWith('.icloud')) yield { entry, folder };
  }
}

// Keep the biggest results even when traversal order puts them last.
export class LargestFiles {
  private items: Target[] = [];
  limited = false;
  add(target: Target): void {
    this.items.push(target);
    if (this.items.length >= MAX_ITEMS * 2) this.trim();
  }
  private trim(): void {
    this.items.sort(bySize);
    if (this.items.length > MAX_ITEMS) {
      this.limited = true;
      this.items.length = MAX_ITEMS;
    }
  }
  finish(budget: Budget): ScanSection<Target> {
    this.trim();
    return { ...section(this.items, budget), limited: this.limited || budget.limited };
  }
}

export function considerLarge(home: Boundary, root: Boundary, entry: Entry, files: LargestFiles): void {
  const bytes = allocatedBytes(entry.stat);
  const installer = INSTALLER.test(entry.name) && Number(entry.stat.mtimeMs) <= Date.now() - MONTH;
  if (bytes > 0 && (bytes >= LARGE_FILE_MIN || installer)) {
    files.add(asTarget(home, root, entry, installer ? 'installer' : 'large', bytes));
  }
}

export async function scanLarge(home: Boundary, path: string, activity: ScanActivity) {
  const budget = newBudget(activity);
  const files = new LargestFiles();
  for await (const { entry, folder } of personalFiles(home, path, budget)) considerLarge(home, folder, entry, files);
  return files.finish(budget);
}

export async function scanJunk(home: Boundary, activity: ScanActivity): Promise<ScanSection<Target>> {
  const budget = newBudget(activity);
  const files = new LargestFiles();
  const cutoff = Date.now() - MONTH;
  const caches = await childDirectory(home, join(home.path, 'Library/Caches'), budget);
  const logs = await childDirectory(home, join(home.path, 'Library/Logs'), budget);
  const derived = await childDirectory(home, join(home.path, 'Library/Developer/Xcode/DerivedData'), budget);
  if (caches) {
    for await (const entry of children(caches, budget, visible)) {
      if (OWN_DIR_NAMES.has(entry.name.toLowerCase())) continue;
      const bytes = await directoryBytes(entry, budget);
      if (bytes > 0) files.add(asTarget(home, caches, entry, 'cache', bytes));
    }
  }
  if (logs) {
    const use = (name: string) => visible(name) && !OWN_DIR_NAMES.has(name.toLowerCase());
    for await (const entry of walk(logs, budget, use, () => true)) {
      if (entry.stat.isFile() && LOG_NAME.test(entry.name) && Number(entry.stat.mtimeMs) <= cutoff) {
        files.add(asTarget(home, logs, entry, 'log', allocatedBytes(entry.stat)));
      }
    }
  }
  if (derived) {
    for await (const project of children(derived, budget, visible)) {
      if (!project.stat.isDirectory()) continue;
      const build = await childDirectory(derived, join(project.path, 'Build'), budget);
      if (!build) continue;
      const stat = await inspectInside(derived, build.path, budget);
      if (!stat?.isDirectory()) continue;
      const entry = { name: 'Build', path: build.path, stat };
      const bytes = await directoryBytes(entry, budget);
      if (bytes > 0) files.add(asTarget(home, derived, entry, 'build', bytes));
    }
  }
  return files.finish(budget);
}

async function relatedTo(
  home: Boundary, path: string, id: string, roots: Map<string, Boundary>, budget: Budget,
): Promise<Target[]> {
  const related: Target[] = [];
  for (const { folder, kind, suffix } of APP_RELATED_FOLDERS) {
    const root = roots.get(folder);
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
  const profile = NAMED_PROFILES.get(id.toLowerCase());
  const support = roots.get('Application Support');
  if (profile && support) {
    const location = join(support.path, profile.directory);
    const marker = await inspectInside(support, join(location, profile.marker), budget);
    const matches = profile.markerIsFile ? marker?.isFile() : marker?.isDirectory();
    if (matches) {
      const stat = await inspectInside(support, location, budget);
      if (stat?.isDirectory()) {
        const entry = { name: basename(location), path: location, stat };
        related.push(asTarget(home, support, entry, 'support', await directoryBytes(entry, budget), path));
      }
    }
  }
  return related;
}

export async function scanApps(
  home: Boundary, systemApps: string, ownApp: string | null, activity: ScanActivity,
  lastUsed?: (path: string) => Promise<number | null>,
) {
  const budget = newBudget(activity);
  const system = await pinDirectory(systemApps, budget);
  const personal = await childDirectory(home, join(home.path, 'Applications'), budget);
  const found: { entry: Entry; root: Boundary; id: string | null; version: string | null }[] = [];
  const ids = new Map<string, number>();
  let unknownOwner = false;
  for (const root of [system, personal]) {
    if (!root) continue;
    for await (const entry of walk(root, budget, visible, ({ name }) => !extname(name))) {
      if (!entry.stat.isDirectory() || extname(entry.name).toLowerCase() !== '.app') continue;
      if (found.length >= MAX_APPS) { budget.limited = true; break; }
      const { id, version } = await readBundleInfo(root, entry.path);
      if (id) ids.set(id.toLowerCase(), (ids.get(id.toLowerCase()) ?? 0) + 1);
      else unknownOwner = true;
      found.push({ entry, root, id, version });
    }
  }
  const completeList = !budget.limited && !budget.skipped;
  const roots = new Map<string, Boundary>();
  for (const { folder } of APP_RELATED_FOLDERS) {
    const root = await childDirectory(home, join(home.path, 'Library', folder), budget);
    if (root) roots.set(folder, root);
  }
  const result: FoundApp[] = [];
  async function measure({ entry, root, id, version }: typeof found[number]): Promise<void> {
    activity.check();
    const key = id?.toLowerCase();
    if (entry.path === ownApp || key === BUNDLE_ID || basename(entry.path) === 'Tidy Grove.app') return;
    const [bytes, used] = await Promise.all([directoryBytes(entry, budget), lastUsed?.(entry.path) ?? null]);
    const bundle = asTarget(home, root, entry, 'app', bytes, entry.path);
    const related = id && key && !key.startsWith('com.apple.') && ids.get(key) === 1 && completeList
      ? await relatedTo(home, entry.path, id, roots, budget) : [];
    result.push({ bundle, version, identifier: id, lastUsed: used, related });
  }
  for (let start = 0; start < found.length; start += 4) {
    const batch = await Promise.allSettled(found.slice(start, start + 4).map(measure));
    for (const job of batch) if (job.status === 'rejected') throw job.reason;
  }
  const leftovers = new LargestFiles();
  const caches = roots.get('Caches');
  if (caches && completeList && !unknownOwner) {
    const families = new Set<string>();
    for (const id of ids.keys()) {
      const parts = id.split('.');
      while (parts.length > 2) { parts.pop(); families.add(parts.join('.')); }
    }
    for await (const entry of children(caches, budget, visible)) {
      const id = entry.name.toLowerCase();
      if (!/^(?:[a-z0-9-]+\.){2,}[a-z0-9-]+$/.test(id) || id.startsWith('com.apple.') || id === BUNDLE_ID
        || ids.has(id) || families.has(id)) continue;
      const parts = id.split('.');
      let matched = false;
      while (parts.length > 1 && !matched) { parts.pop(); matched = ids.has(parts.join('.')); }
      if (matched) continue;
      const bytes = await directoryBytes(entry, budget);
      if (bytes > 0) leftovers.add(asTarget(home, caches, entry, 'cache', bytes));
    }
  }
  const candidates = leftovers.finish(budget);
  return {
    apps: { ...section(result.sort((a, b) => bySize(a.bundle, b.bundle)), budget), limited: candidates.limited },
    leftovers: candidates.items,
  };
}
