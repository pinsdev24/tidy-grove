export type ScanScope = 'all' | 'full' | 'junk' | 'large' | 'apps' | 'duplicates';
export type ItemKind = 'cache' | 'log' | 'build' | 'installer' | 'large' | 'copy' | 'app'
  | 'preference' | 'state' | 'web' | 'support' | 'container' | 'script';

export interface CleanupItem {
  id: string;
  name: string;
  location: string;
  kind: ItemKind;
  bytes: number;
  modifiedAt: number;
}

export interface InstalledApp {
  bundle: CleanupItem;
  identifier: string | null;
  lastUsed: number | null;
  version: string | null;
  related: CleanupItem[];
}

export interface DuplicateGroup {
  keeper: CleanupItem;
  copies: CleanupItem[];
}

export interface ScanSection<T> {
  items: T[];
  skipped: number;
  limited: boolean;
  scannedAt: number;
}

export interface Storage {
  totalBytes: number;
  availableBytes: number;
}

export interface StorageNode {
  name: string;
  location: string;
  bytes: number;
  children: StorageNode[];
}

export interface DiskMap {
  roots: StorageNode[];
  entries: number;
  elapsedMs: number;
  skipped: number;
  denied: string[];
  limited: boolean;
  scannedAt: number;
}

export interface ScanProgress {
  phase: string;
  entries: number;
  location: string;
  startedAt: number;
}

export interface Report {
  storage: Storage | null;
  disk: DiskMap | null;
  junk: ScanSection<CleanupItem> | null;
  large: ScanSection<CleanupItem> | null;
  apps: ScanSection<InstalledApp> | null;
  leftovers: CleanupItem[];
  duplicates: ScanSection<DuplicateGroup> | null;
  largeFolder: string;
  duplicateFolder: string;
}

export type TrashStatus = 'moved' | 'changed' | 'running' | 'failed';
export interface TrashOutcome {
  item: CleanupItem;
  status: TrashStatus;
}
export interface CleanupResult {
  report: Report;
  cancelled: boolean;
  outcomes: TrashOutcome[];
}

export type FolderTool = 'large' | 'duplicates';
export interface GroveApi {
  report(): Promise<Report>;
  scan(scope: ScanScope): Promise<Report>;
  progress(): Promise<ScanProgress | null>;
  chooseKeeper(id: string): Promise<Report>;
  cancelScan(): Promise<void>;
  appIcon(id: string): Promise<string | null>;
  openDiskSettings(): Promise<void>;
  chooseFolder(tool?: FolderTool): Promise<Report>;
  reveal(id: string): Promise<void>;
  trash(ids: string[]): Promise<CleanupResult>;
}

export const LARGE_FILE_MIN = 100_000_000;
export const DUPLICATE_FILE_MIN = 1_000_000;
export const MAX_SELECTION = 1_000;
