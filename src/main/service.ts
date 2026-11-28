import { realpath } from 'node:fs/promises';
import { dirname, isAbsolute, normalize, join } from 'node:path';
import type {
  CleanupItem, CleanupResult, GroveApi, InstalledApp, Report, ScanScope, ScanSection,
  Storage, TrashOutcome, TrashStatus,
} from '../model.ts';
import { childDirectory, inspectInside, isInside, pinDirectory, sameItem, storageFor, type Boundary } from './filesystem.ts';
import { displayPath, isPersonalFolder, scanApps, scanJunk, scanLarge, type FoundApp, type Target } from './scan.ts';

export interface ServiceOptions {
  home: string;
  systemApps: string;
  ownApp: string | null;
  chooseFolder(): Promise<string | null>;
  confirm(items: CleanupItem[]): Promise<boolean>;
  trash(path: string): Promise<void>;
  reveal(path: string): void;
  runningExecutables(): Promise<string[]>;
}

const MAX_SELECTION = 1_000;
const SCOPES = new Set<ScanScope>(['all', 'junk', 'large', 'apps']);

function project<A, B>(
  section: ScanSection<A> | null, toPublic: (value: A) => B,
): ScanSection<B> | null {
  return section && { ...section, items: section.items.map(toPublic) };
}

function appInfo(app: FoundApp): InstalledApp {
  return { bundle: app.bundle.item, version: app.version, related: app.related.map((target) => target.item) };
}

function isOverlapping(paths: Set<string>, path: string): boolean {
  for (let parent = dirname(path); parent !== dirname(parent); parent = dirname(parent)) {
    if (paths.has(parent)) return true;
  }
  return false;
}

export class CleanupService implements GroveApi {
  private junk: ScanSection<Target> | null = null;
  private large: ScanSection<Target> | null = null;
  private apps: ScanSection<FoundApp> | null = null;
  private storage: Storage | null = null;
  private home: Boundary;
  private options: ServiceOptions;
  private largeFolder: string;
  private busy = false;

  private constructor(home: Boundary, options: ServiceOptions) {
    this.home = home;
    this.options = options;
    this.largeFolder = join(home.path, 'Downloads');
  }

  static async create(options: ServiceOptions): Promise<CleanupService> {
    const home = await pinDirectory(await realpath(options.home));
    if (!home || home.path === '/') throw new Error('Your home folder is unavailable.');
    const service = new CleanupService(home, options);
    service.storage = await storageFor(home.path);
    return service;
  }

  private snapshot(): Report {
    return {
      storage: this.storage,
      junk: project(this.junk, (target) => target.item),
      large: project(this.large, (target) => target.item),
      apps: project(this.apps, appInfo),
      largeFolder: displayPath(this.home.path, this.largeFolder),
    };
  }

  async report(): Promise<Report> {
    return this.snapshot();
  }

  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('Wait for the current operation to finish.');
    this.busy = true;
    try {
      return await work();
    } finally {
      this.busy = false;
    }
  }

  async scan(scope: ScanScope): Promise<Report> {
    if (!SCOPES.has(scope)) throw new Error('Choose a scan to run.');
    return this.exclusive(async () => {
      const [storage, junk, large, apps] = await Promise.all([
        storageFor(this.home.path),
        scope === 'all' || scope === 'junk' ? scanJunk(this.home) : this.junk,
        scope === 'all' || scope === 'large' ? scanLarge(this.home, this.largeFolder) : this.large,
        scope === 'all' || scope === 'apps'
          ? scanApps(this.home, this.options.systemApps, this.options.ownApp)
          : this.apps,
      ]);
      this.storage = storage;
      this.junk = junk;
      this.large = large;
      this.apps = apps;
      return this.snapshot();
    });
  }

  async chooseFolder(): Promise<Report> {
    return this.exclusive(async () => {
      const selected = await this.options.chooseFolder();
      if (!selected) return this.snapshot();
      const path = normalize(selected);
      if (!isAbsolute(path) || !isPersonalFolder(this.home.path, path)) {
        throw new Error('Choose a visible personal folder inside your home folder.');
      }

      if (path !== this.home.path && !await childDirectory(this.home, path)) {
        throw new Error('This folder could not be opened. Choose a regular folder.');
      }
      const [large, storage] = await Promise.all([scanLarge(this.home, path), storageFor(this.home.path)]);
      this.largeFolder = path;
      this.large = large;
      this.storage = storage;
      return this.snapshot();
    });
  }

  private targets(): Map<string, Target> {
    const entries = [
      ...(this.junk?.items ?? []),
      ...(this.large?.items ?? []),
      ...(this.apps?.items.flatMap((app) => [app.bundle, ...app.related]) ?? []),
    ];
    return new Map(entries.map((entry) => [entry.item.id, entry]));
  }

  private async unchanged(target: Target): Promise<boolean> {
    try {
      if (await realpath(target.path) !== target.path) return false;
      const stat = await inspectInside(target.boundary, target.path);
      return stat !== null && sameItem(target.stat, stat);
    } catch {
      return false;
    }
  }

  async reveal(id: string): Promise<void> {
    if (typeof id !== 'string') throw new Error('Choose an item to show in Finder.');
    return this.exclusive(async () => {
      const target = this.targets().get(id);
      if (!target || !await this.unchanged(target)) {
        throw new Error('This item has changed. Scan again to find its current location.');
      }
      this.options.reveal(target.path);
    });
  }

  private forget(paths: string[]): void {
    const remains = (target: Target) => !paths.some((path) => target.path === path || isInside(path, target.path));
    if (this.junk) this.junk.items = this.junk.items.filter(remains);
    if (this.large) this.large.items = this.large.items.filter(remains);
    if (this.apps) {
      this.apps.items = this.apps.items.filter((app) => remains(app.bundle))
        .map((app) => ({ ...app, related: app.related.filter(remains) }));
    }
  }

  private async commit(target: Target, running: string[] | null): Promise<TrashStatus> {
    if (target.ownerApp) {
      if (!running) return 'failed';
      const path = target.ownerApp;
      if (running.some((executable) => isInside(path, executable))) return 'running';
    }
    if (!await this.unchanged(target)) return 'changed';
    try {
      await this.options.trash(target.path);
      return 'moved';
    } catch {
      return 'failed';
    }
  }

  async trash(ids: string[]): Promise<CleanupResult> {
    return this.exclusive(async () => {
      if (!Array.isArray(ids) || !ids.length || ids.length > MAX_SELECTION
        || ids.some((id) => typeof id !== 'string') || new Set(ids).size !== ids.length) {
        throw new Error('Choose the items you want to move to the Trash.');
      }
      const targets = this.targets();
      const chosen = ids.map((id) => {
        const target = targets.get(id);
        if (!target) throw new Error('The scan results have changed. Review the current items.');
        return target;
      });
      const paths = new Set(chosen.map((target) => target.path));
      if (paths.size !== chosen.length || chosen.some((target) => isOverlapping(paths, target.path))) {
        throw new Error('Choose each file or folder only once.');
      }

      const confirmed = await this.options.confirm(chosen.map((target) => target.item));
      if (!confirmed) return { report: this.snapshot(), cancelled: true, outcomes: [] };

      const running = chosen.some((target) => target.ownerApp)
        ? await this.options.runningExecutables().catch(() => null)
        : [];
      const outcomes: TrashOutcome[] = [];
      const forgotten: string[] = [];
      for (const target of chosen) {
        const status = await this.commit(target, running);
        outcomes.push({ item: target.item, status });
        if (status === 'moved' || status === 'changed') forgotten.push(target.path);
      }
      this.forget(forgotten);
      this.storage = await storageFor(this.home.path);
      return { report: this.snapshot(), cancelled: false, outcomes };
    });
  }
}
