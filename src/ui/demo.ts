import type { CleanupItem, DiskMap, DuplicateGroup, FolderTool, GroveApi, InstalledApp, ItemKind, Report, ScanProgress, ScanSection, ScanScope, StorageNode } from '../model.ts';

const MB = 1_000_000;
const DAY = 86_400_000;

export const demoFolders = ['Downloads', 'Movies', 'Documents'] as const;
export type DemoFolder = typeof demoFolders[number];

export interface DemoApi extends GroveApi {
  selectDemoFolder(folder: DemoFolder, tool: FolderTool): Promise<Report>;
}

function item(name: string, location: string, kind: ItemKind, mb: number, age: number): CleanupItem {
  return {
    id: location,
    name,
    location,
    kind,
    bytes: mb * MB,
    modifiedAt: Date.now() - DAY * age,
  };
}

function section<T>(items: T[]): ScanSection<T> {
  return { items, skipped: 0, limited: false, scannedAt: Date.now() };
}

function app(name: string, id: string, version: string, mb: number, cacheMb: number): InstalledApp {
  return {
    bundle: item(name, '/Applications/' + name + '.app', 'app', mb, 23),
    version, identifier: id, lastUsed: Date.now() - DAY * (name === 'Blender' ? 120 : 5),
    related: [
      item(id, '~/Library/Caches/' + id, 'cache', cacheMb, 2),
      item(id, '~/Library/Application Support/' + id, 'support', 49, 12),
      item(id + '.plist', '~/Library/Preferences/' + id + '.plist', 'preference', 0.068, 11),
    ],
  };
}

export function createDemo(): DemoApi {
  const oldCache = item('io.studio.oldeditor', '~/Library/Caches/io.studio.oldeditor', 'cache', 87, 164);
  const junkItems = [
    oldCache,
    item('Build', '~/Library/Developer/Xcode/DerivedData/Sketchbook-dev/Build', 'build', 2_860, 8),
    item('Arc', '~/Library/Caches/company.thebrowser.Browser', 'cache', 1_730, 2),
    item('Figma', '~/Library/Caches/com.figma.Desktop', 'cache', 1_210, 8),
    item('Spotify', '~/Library/Caches/com.spotify.client', 'cache', 938, 4),
    item('install.log.1', '~/Library/Logs/install.log.1', 'log', 218, 43),
    item('WindowServer-2026-10-03.ips', '~/Library/Logs/DiagnosticReports/WindowServer-2026-10-03.ips', 'log', 86, 56),
    item('render.log', '~/Library/Logs/render.log', 'log', 19, 73),
  ];
  const files: Record<DemoFolder, CleanupItem[]> = {
    Downloads: [
      item('Footage selects.zip', '~/Downloads/Footage selects.zip', 'large', 7_840, 94),
      item('Coastline rough cut.mov', '~/Downloads/Coastline rough cut.mov', 'large', 4_380, 35),
      item('Archive — Spring 2026.zip', '~/Downloads/Archive — Spring 2026.zip', 'large', 3_120, 84),
      item('macOS installer.dmg', '~/Downloads/macOS installer.dmg', 'installer', 2_500, 78),
      item('Portfolio export.pdf', '~/Downloads/Portfolio export.pdf', 'large', 482, 13),
      item('Textures pack.zip', '~/Downloads/Textures pack.zip', 'large', 278, 18),
    ],
    Movies: [
      item('Coastline master.mov', '~/Movies/Coastline master.mov', 'large', 8_933, 7),
      item('Forest walk.mp4', '~/Movies/Forest walk.mp4', 'large', 1_170, 31),
    ],
    Documents: [
      item('Field recordings.zip', '~/Documents/Field recordings.zip', 'large', 1_332, 8),
      item('Studio archive.zip', '~/Documents/Studio archive.zip', 'large', 633, 23),
    ],
  };
  const apps = [
    app('DaVinci Resolve', 'com.blackmagic-design.DaVinciResolve', '20.0', 11_840, 219),
    app('Blender', 'org.blenderfoundation.blender', '4.4.0', 2_780, 415),
    app('Figma', 'com.figma.Desktop', '126.2', 1_580, 1_210),
    app('Arc', 'company.thebrowser.Browser', '1.94', 1_240, 1_730),
    app('Spotify', 'com.spotify.client', '1.2.57', 681, 938),
    app('Visual Studio Code', 'com.microsoft.VSCode', '1.99.0', 455, 340),
    app('IINA', 'com.colliderli.iina', '1.4.0', 249, 63),
    app('Keka', 'com.aone.keka', '1.5.0', 148, 42),
  ];
  const removed = new Set<string>();
  const groups: Record<DemoFolder, DuplicateGroup[]> = { Downloads: [], Movies: [], Documents: [] };
  for (const name of demoFolders) {
    const source = files[name][0];
    groups[name].push({ keeper: source, copies: [
      item(source.name, '~/' + name + '/Archive/' + source.name, 'copy', source.bytes / MB, 2),
    ] });
  }
  let folder: DemoFolder | 'Home' = 'Downloads';
  let duplicateFolder: DemoFolder = 'Downloads';
  let progress: ScanProgress | null = null;
  let cancelled = false;
  const node = (name: string, location: string, gb: number, children: StorageNode[] = []): StorageNode =>
    ({ name, location, bytes: gb * 1000 * MB, children });
  function disk(): DiskMap {
    return {
      entries: 248_612, elapsedMs: 34_100, skipped: 1, denied: ['~/Library/Mail'], limited: false, scannedAt: Date.now(),
      roots: [node('Startup data', '/', 222, [
        node('Users', '/Users', 132, [node('Studio', '~/', 131, [
          node('Movies', '~/Movies', 47), node('Library', '~/Library', 41), node('Downloads', '~/Downloads', 22),
        ])]), node('Applications', '/Applications', 69), node('Library', '/Library', 17),
      ]), node('macOS system', '/', 28, [node('System', '/System', 25), node('usr', '/usr', 2)])],
    };
  }
  const initial: Report = {
    storage: { totalBytes: 500_000 * MB, availableBytes: 186_400 * MB },
    junk: null, large: null, apps: null, duplicates: null, disk: disk(),
    leftovers: [], largeFolder: '~/Downloads', duplicateFolder: '~/Downloads',
  };
  let report = refresh(initial, 'all');
  report = refresh(report, 'duplicates');

  function refresh(previous: Report, scope: ScanScope): Report {
    const remains = (entry: CleanupItem) => !removed.has(entry.id);
    const all = scope === 'all' || scope === 'full';
    const list = folder === 'Home' ? Object.values(files).flat() : files[folder];
    return {
      ...previous, largeFolder: folder === 'Home' ? '~/' : '~/' + folder, duplicateFolder: '~/' + duplicateFolder,
      junk: all || scope === 'junk' ? section(junkItems.filter(remains)) : previous.junk,
      large: all || scope === 'large' ? section(list.filter(remains)) : previous.large,
      apps: all || scope === 'apps' ? section(apps.filter((entry) => remains(entry.bundle))
        .map((entry) => ({ ...entry, related: entry.related.filter(remains) }))) : previous.apps,
      leftovers: [oldCache].filter(remains),
      disk: scope === 'full' ? disk() : previous.disk,
      duplicates: scope === 'duplicates' ? section(groups[duplicateFolder].filter((g) => remains(g.keeper))
        .map((g) => ({ ...g, copies: g.copies.filter(remains) })).filter((g) => g.copies.length)) : previous.duplicates,
    };
  }

  async function animate(scope: ScanScope) {
    cancelled = false;
    const start = Date.now();
    try {
      const phases = scope === 'full' ? ['Mapping startup volumes', 'Measuring caches and old logs', 'Matching apps with Library files']
        : scope === 'duplicates' ? ['Finding files of matching sizes', 'Verifying exact copies'] : ['Scanning sample files'];
      for (const [i, phase] of phases.entries()) {
        progress = { phase, entries: i * 82_400, location: i ? '~/Library' : '~/', startedAt: start };
        await new Promise((resolve) => setTimeout(resolve, 400));
        if (cancelled) throw new Error('Scan stopped. Your previous results are available.');
      }
    } finally { progress = null; }
  }
  return {
    report: async () => report,
    scan: async (scope) => {
      await animate(scope);
      if (scope === 'full') folder = 'Home';
      report = refresh(report, scope);
      return report;
    },
    progress: async () => progress,
    cancelScan: async () => { cancelled = true; },
    appIcon: async () => null,
    openDiskSettings: async () => {},
    chooseFolder: async () => report,
    selectDemoFolder: async (next, tool) => {
      await animate(tool);
      if (tool === 'large') folder = next;
      else duplicateFolder = next;
      report = refresh(report, tool);
      return report;
    },
    chooseKeeper: async (id) => {
      const g = groups[duplicateFolder].find((group) => group.copies.some((copy) => copy.id === id));
      const next = g?.copies.find((copy) => copy.id === id);
      if (g && next) {
        g.copies = [g.keeper, ...g.copies.filter((c) => c.id !== id)];
        g.keeper = next;
      }
      report = refresh(report, 'duplicates');
      return report;
    },
    reveal: async () => {},
    trash: async (ids) => {
      const items = [...junkItems, ...Object.values(files).flat(), ...groups[duplicateFolder].flatMap((g) => g.copies),
        ...apps.flatMap((entry) => [entry.bundle, ...entry.related])];
      const outcomes = ids.flatMap((id) => {
        const found = items.find((entry) => entry.id === id);
        if (!found) return [];
        removed.add(id);
        return [{ item: found, status: 'moved' as const }];
      });
      report = refresh(refresh(report, 'all'), 'duplicates');
      return { report, cancelled: false, outcomes };
    },
  };
}
