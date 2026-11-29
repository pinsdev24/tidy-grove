import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScanActivity } from '../src/main/activity.ts';
import { scanDisk } from '../src/main/disk.ts';
import { pinDirectory } from '../src/main/filesystem.ts';

const root = await realpath(await mkdtemp(join(tmpdir(), 'tidy-grove-benchmark-')));
try {
  const home = join(root, 'Users', 'benchmark');
  await mkdir(home, { recursive: true });
  const data = Buffer.alloc(256, 1);
  for (let group = 0; group < 120; group++) {
    const folder = join(home, 'Folder-' + group);
    await mkdir(folder);
    await Promise.all(Array.from({ length: 100 }, (_, index) => writeFile(join(folder, 'File-' + index), data)));
  }
  const boundary = await pinDirectory(home);
  assert.ok(boundary);
  const { disk } = await scanDisk(boundary, [{ path: root, logicalRoot: root, name: 'Fixture' }], new ScanActivity());
  assert.equal(disk.entries, 12_122);
  assert.equal(disk.skipped, 0);
  console.log(`${process.platform}/${process.arch}: ${disk.entries} entries, ${disk.elapsedMs} ms (local warm fixture, metadata only)`);
} finally { await rm(root, { recursive: true, force: true }); }
