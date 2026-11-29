import type { ScanProgress } from '../model.ts';

export class ScanActivity {
  readonly controller = new AbortController();
  readonly progress: ScanProgress = { phase: 'Starting scan', location: '', entries: 0, startedAt: Date.now() };
  // Shared only within one scan. Several tools measure the same Library directories.
  readonly measured = new Map<string, number>();

  stage(phase: string): void {
    this.check();
    this.progress.phase = phase;
    this.progress.location = '';
  }

  check(): void {
    if (this.controller.signal.aborted) throw new Error('Scan stopped. Your previous results are available.');
  }
}
