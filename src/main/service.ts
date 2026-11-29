import { realpath } from 'node:fs/promises';
import { dirname, isAbsolute, normalize, join } from 'node:path';
import type {
  CleanupItem, CleanupResult, DiskMap, FolderTool, GroveApi, InstalledApp, Report, ScanScope, ScanSection,
  Storage, TrashOutcome, TrashStatus,
} from '../model.ts';
import { childDirectory, inspectInside, isInside, pinDirectory, sameItem, storageFor, type Boundary } from './filesystem.ts';
import { MAX_SELECTION } from '../model.ts';
import { ScanActivity } from './activity.ts';
import { scanDisk, type ScanVolume } from './disk.ts';
import { scanDuplicates, type FoundCopies } from './duplicates.ts';
import { displayPath, isPersonalFolder, scanApps, scanJunk, scanLarge, type FoundApp, type Target } from './scan.ts';

export interface ServiceOptions {
  home: string;
  systemApps: string;
  ownApp: string | null;
  volumes?: ScanVolume[];
  openDiskSettings?(): Promise<void>;
  fileIcon?(path: string): Promise<string | null>;
  lastUsed?(path: string): Promise<number | null>;
  chooseFolder(): Promise<string | null>;
  confirm(items: CleanupItem[]): Promise<boolean>;
  trash(path: string): Promise<void>;
  reveal(path: string): void;
  runningExecutables(): Promise<string[]>;
}

const SCOPES = new Set<ScanScope>(['all', 'full', 'junk', 'large', 'apps', 'duplicates']);

function project<A, B>(
  section: ScanSection<A> | null, toPublic: (value: A) => B,
): ScanSection<B> | null {
  return section && { ...section, items: section.items.map(toPublic) };
}

function appInfo(app: FoundApp): InstalledApp {
  return { bundle: app.bundle.item, identifier: app.identifier, lastUsed: app.lastUsed, version: app.version, related: app.related.map((target) => target.item) };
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
  private appIcons = new Map<string, Promise<string | null>>();
  private storage: Storage | null = null;
  private home: Boundary;
  private options: ServiceOptions;
  private largeFolder: string;
  private duplicateFolder: string;
  private focusedFolder: string;
  private leftovers: Target[] = [];
  private duplicates: ScanSection<FoundCopies> | null = null;
  private disk: DiskMap | null = null;
  private active: ScanActivity | null = null;
  private busy = false;

  private constructor(home: Boundary, options: ServiceOptions) {
    this.home = home;
    this.options = options;
    this.largeFolder = join(home.path, 'Downloads');
    this.duplicateFolder = this.largeFolder;
    this.focusedFolder = this.largeFolder;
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
      disk: this.disk,
      leftovers: this.leftovers.map((target) => target.item),
      duplicates: project(this.duplicates, ({ keeper, copies }) => ({
        keeper: keeper.item, copies: copies.map((target) => target.item),
      })),
      duplicateFolder: displayPath(this.home.path, this.duplicateFolder),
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

  async progress() {
    if (!this.active) return null;
    const p = this.active.progress;
    return { ...p, location: displayPath(this.home.path, p.location) };
  }

  async cancelScan(): Promise<void> { this.active?.controller.abort(); }

  async chooseKeeper(id: string): Promise<Report> {
    return this.exclusive(async () => {
      const group = this.duplicates?.items.find((group) => group.copies.some((t) => t.item.id === id));
      const keeper = group?.copies.find((target) => target.item.id === id);
      if (!group || !keeper || !await this.unchanged(keeper)) throw new Error('Scan again to verify this copy.');
      group.copies = [group.keeper, ...group.copies.filter((target) => target !== keeper)];
      group.keeper = keeper;
      delete keeper.keeper;
      for (const copy of group.copies) copy.keeper = keeper;
      return this.snapshot();
    });
  }

  async openDiskSettings(): Promise<void> {
    if (!this.options.openDiskSettings) throw new Error('Open Privacy & Security in System Settings.');
    await this.options.openDiskSettings();
  }

  async appIcon(id: string): Promise<string | null> {
    const bundle = this.apps?.items.find((app) => app.bundle.item.id === id)?.bundle;
    const readIcon = this.options.fileIcon;
    if (!bundle || !readIcon) return null;

    const icon = this.appIcons.get(id)
      ?? this.unchanged(bundle).then((valid) => valid ? readIcon(bundle.path) : null);
    this.appIcons.delete(id);
    this.appIcons.set(id, icon);
    const oldest = this.appIcons.keys().next().value;
    if (this.appIcons.size > 128 && oldest) this.appIcons.delete(oldest);
    return icon;
  }

  private async scanning<T>(work: (activity: ScanActivity) => Promise<T>): Promise<T> {
    const activity = new ScanActivity();
    this.active = activity;
    try { return await work(activity); }
    finally { this.active = null; }
  }

  async scan(scope: ScanScope): Promise<Report> {
    if (!SCOPES.has(scope)) throw new Error('Choose a scan to run.');
    return this.exclusive(() => this.scanning(async (activity) => {
      const combined = scope === 'all' || scope === 'full';
      let { apps, junk, large, duplicates, disk, leftovers, largeFolder } = this;
      if (scope === 'full') {
        activity.stage('Mapping startup volumes');
        const volumes = this.options.volumes;
        if (!volumes?.length) throw new Error('The startup volume is unavailable.');
        const mapped = await scanDisk(this.home, volumes, activity);
        disk = mapped.disk;
        large = mapped.large;
        largeFolder = this.home.path;
      }
      if (combined || scope === 'junk') {
        activity.stage('Measuring caches and old logs');
        junk = await scanJunk(this.home, activity);
      }
      if (scope === 'all' || scope === 'large') {
        activity.stage('Finding large files and installers');
        if (scope === 'all') largeFolder = this.focusedFolder;
        large = await scanLarge(this.home, largeFolder, activity);
      }
      if (combined || scope === 'apps') {
        activity.stage('Matching apps with Library files');
        const found = await scanApps(this.home, this.options.systemApps, this.options.ownApp, activity, this.options.lastUsed);
        apps = found.apps;
        leftovers = found.leftovers;
      }
      if (scope === 'duplicates') {
        activity.stage('Finding files of matching sizes');
        duplicates = await scanDuplicates(this.home, this.duplicateFolder, activity);
      }
      const storage = await storageFor(this.home.path);
      activity.check();
      if (apps !== this.apps) this.appIcons.clear();
      Object.assign(this, { disk, apps, junk, large, leftovers, duplicates, largeFolder, storage });
      return this.snapshot();
    }));
  }

  async chooseFolder(tool: FolderTool = 'large'): Promise<Report> {
    if (tool !== 'large' && tool !== 'duplicates') throw new Error('Choose a folder tool.');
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
      return this.scanning(async (activity) => {
        activity.stage(tool === 'large' ? 'Finding large files and installers' : 'Finding files of matching sizes');
        const storage = await storageFor(this.home.path);
        if (tool === 'large') {
          const result = await scanLarge(this.home, path, activity);
          activity.check();
          this.large = result;
          this.largeFolder = path;
          this.focusedFolder = path;
        } else {
          const result = await scanDuplicates(this.home, path, activity);
          activity.check();
          this.duplicates = result;
          this.duplicateFolder = path;
        }
        this.storage = storage;
        return this.snapshot();
      });
    });
  }

  private targets(): Map<string, Target> {
    const entries = [
      ...this.leftovers,
      ...(this.duplicates?.items.flatMap((group) => group.copies) ?? []),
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
      const target = this.targets().get(id) ?? this.duplicates?.items.find((group) => group.keeper.item.id === id)?.keeper;
      if (!target || !await this.unchanged(target)) {
        throw new Error('This item has changed. Scan again to find its current location.');
      }
      this.options.reveal(target.path);
    });
  }

  private forget(paths: string[]): void {
    const forgotten = new Set(paths);
    const remains = (target: Target) => !forgotten.has(target.path) && !isOverlapping(forgotten, target.path);
    this.leftovers = this.leftovers.filter(remains);
    if (this.duplicates) this.duplicates.items = this.duplicates.items.filter((group) => remains(group.keeper))
      .map((group) => ({ ...group, copies: group.copies.filter(remains) })).filter((group) => group.copies.length);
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
    if (target.keeper && !await this.unchanged(target.keeper)) return 'changed';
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
      const appFiles = new Map(this.apps?.items.flatMap((app) => app.related.map((t) => [t.path, app.bundle.path] as const)));
      const chosen = ids.map((id) => {
        const target = targets.get(id);
        if (!target) throw new Error('The scan results have changed. Review the current items.');
        const ownerApp = target.ownerApp ?? appFiles.get(target.path);
        return ownerApp ? { ...target, ownerApp } : target;
      });
      const paths = new Set(chosen.map((target) => target.path));
      if (paths.size !== chosen.length || chosen.some((target) => isOverlapping(paths, target.path))) {
        throw new Error('Choose each file or folder only once.');
      }

      if (chosen.some(({ keeper }) => keeper && (paths.has(keeper.path) || isOverlapping(paths, keeper.path)))) {
        throw new Error('Keep one verified file in each duplicate group.');
      }
      const confirmed = await this.options.confirm(chosen.map((target) => target.item));
      if (!confirmed) return { report: this.snapshot(), cancelled: true, outcomes: [] };

      const running = chosen.some((target) => target.ownerApp)
        ? await this.options.runningExecutables().catch(() => null)
        : [];
      const statuses = new Map<Target, TrashStatus>();
      const blocked = new Map<string, TrashStatus>();
      const owners = new Map(this.apps?.items.map(({ bundle }) => [bundle.path, bundle]));
      for (const path of new Set(chosen.map((t) => t.ownerApp).filter((p) => p !== undefined))) {
        const owner = owners.get(path);
        if (!owner || !await this.unchanged(owner)) blocked.set(path, 'changed');
      }
      const forgotten: string[] = [];
      // Keep the bundle available for retry if one of its selected related files cannot move.
      const bundlesLast = [...chosen].sort((a, b) => Number(a.item.kind === 'app') - Number(b.item.kind === 'app'));
      const holdBundle = new Map<string, TrashStatus>();
      for (const target of bundlesLast) {
        const ownerStatus = target.ownerApp && blocked.get(target.ownerApp);
        const status = ownerStatus || holdBundle.get(target.path) || await this.commit(target, running);
        statuses.set(target, status);
        if (target.ownerApp && target.path !== target.ownerApp && status !== 'moved') {
          holdBundle.set(target.ownerApp, status === 'running' ? 'running' : 'failed');
        }
        if (status === 'moved' || status === 'changed') forgotten.push(target.path);
        if (target.keeper && status === 'changed' && !await this.unchanged(target.keeper)) forgotten.push(target.keeper.path);
      }
      const outcomes: TrashOutcome[] = chosen.map((target) => ({ item: target.item, status: statuses.get(target)! }));
      this.forget(forgotten);
      this.storage = await storageFor(this.home.path);
      return { report: this.snapshot(), cancelled: false, outcomes };
    });
  }
}
