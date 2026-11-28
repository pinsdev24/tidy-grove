import type { CleanupItem, GroveApi, InstalledApp, ItemKind, Report, ScanSection, ScanScope } from '../model.ts';

const MB = 1_000_000;
const DAY = 86_400_000;

export const demoFolders = ['Downloads', 'Movies', 'Documents'] as const;
export type DemoFolder = typeof demoFolders[number];

export interface DemoApi extends GroveApi {
  selectDemoFolder(folder: DemoFolder): Promise<Report>;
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
    version,
    related: [
      item(id, '~/Library/Caches/' + id, 'cache', cacheMb, 2),
      item(id + '.plist', '~/Library/Preferences/' + id + '.plist', 'preference', 0.068, 11),
    ],
  };
}

export function createDemo(): DemoApi {
  const junkItems = [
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
      item('macOS installer.dmg', '~/Downloads/macOS installer.dmg', 'large', 2_500, 78),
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
  let folder: DemoFolder = 'Downloads';
  const initial: Report = {
    storage: { totalBytes: 500_000 * MB, availableBytes: 186_400 * MB },
    junk: null,
    large: null,
    apps: null,
    largeFolder: '~/Downloads',
  };
  let report = refresh(initial, 'all');

  function remains(entry: CleanupItem): boolean {
    return !removed.has(entry.id);
  }

  function refresh(previous: Report, scope: ScanScope): Report {
    return {
      ...previous,
      largeFolder: '~/' + folder,
      junk: scope === 'all' || scope === 'junk' ? section(junkItems.filter(remains)) : previous.junk,
      large: scope === 'all' || scope === 'large' ? section(files[folder].filter(remains)) : previous.large,
      apps: scope === 'all' || scope === 'apps' ? section(apps.filter((entry) => remains(entry.bundle))
        .map((entry) => ({ ...entry, related: entry.related.filter(remains) }))) : previous.apps,
    };
  }

  return {
    report: async () => report,
    scan: async (scope) => {
      await new Promise((resolve) => setTimeout(resolve, 520));
      report = refresh(report, scope);
      return report;
    },
    chooseFolder: async () => report,
    selectDemoFolder: async (next) => {
      folder = next;
      await new Promise((resolve) => setTimeout(resolve, 300));
      report = refresh(report, 'large');
      return report;
    },
    reveal: async () => {},
    trash: async (ids) => {
      const items = [
        ...junkItems, ...files[folder], ...apps.flatMap((entry) => [entry.bundle, ...entry.related]),
      ];
      const outcomes = ids.flatMap((id) => {
        const found = items.find((entry) => entry.id === id);
        if (!found) return [];
        removed.add(id);
        return [{ item: found, status: 'moved' as const }];
      });
      report = refresh(report, 'all');
      return { report, cancelled: false, outcomes };
    },
  };
}
