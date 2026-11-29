import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const BATCH_SIZE = 16;

export function macAppIconReader(helper: string): (path: string) => Promise<string | null> {
  const queue: { path: string; resolve: (icon: string | null) => void }[] = [];
  let scheduled = false;

  async function loadBatch(): Promise<void> {
    while (queue.length) {
      const batch = queue.splice(0, BATCH_SIZE);
      let icons: string[] = [];
      try {
        const { stdout } = await exec(helper, batch.map(({ path }) => path), {
          timeout: 5_000, maxBuffer: 2 * 1024 * 1024,
        });
        // The helper writes one line per path, including a blank line for a missing image.
        icons = stdout.split('\n');
      } catch { /* The interface can show a fallback icon. */ }
      batch.forEach(({ resolve }, index) => {
        const png = icons[index];
        resolve(png?.startsWith('iVBORw0KGgo') ? 'data:image/png;base64,' + png : null);
      });
    }
    scheduled = false;
  }

  return (path) => new Promise((resolve) => {
    queue.push({ path, resolve });
    if (!scheduled) {
      scheduled = true;
      // Coalesce lazy icon requests from adjacent visible rows into one invocation.
      setTimeout(() => void loadBatch(), 20);
    }
  });
}
