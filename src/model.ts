export type ScanScope = 'all' | 'junk' | 'large' | 'apps';

export type ItemKind = 'cache' | 'log' | 'large' | 'app' | 'preference' | 'state';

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
  version: string | null;
  related: CleanupItem[];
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

export interface Report {
  storage: Storage | null;
  junk: ScanSection<CleanupItem> | null;
  large: ScanSection<CleanupItem> | null;
  apps: ScanSection<InstalledApp> | null;
  largeFolder: string;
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

export interface GroveApi {
  report(): Promise<Report>;
  scan(scope: ScanScope): Promise<Report>;
  chooseFolder(): Promise<Report>;
  reveal(id: string): Promise<void>;
  trash(ids: string[]): Promise<CleanupResult>;
}

export const LARGE_FILE_MIN = 100_000_000;
