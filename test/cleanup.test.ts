import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  chmod, link, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, truncate, utimes, writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { test, type TestContext } from 'node:test';
import { LARGE_FILE_MIN, type CleanupItem } from '../src/model.ts';
import { parseBundleInfo } from '../src/main/bundle.ts';
import { CleanupService, type ServiceOptions } from '../src/main/service.ts';

function plist(id: string, version = '2.4.1'): Buffer {
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>CFBundleIdentifier</key><string>${id}</string>
    <key>CFBundleShortVersionString</key><string>${version}</string>
    <key>Nested</key><dict><key>CFBundleIdentifier</key><string>com.example.other</string></dict>
  </dict>
</plist>`);
}

async function put(path: string, contents: string | Buffer = 'fixture data'): Promise<string> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, contents);
  return path;
}

async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'tidy-grove-test-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const home = join(root, 'home');
  const systemApps = join(root, 'Applications');
  const trash = join(root, 'Trash');
  await Promise.all([mkdir(home), mkdir(systemApps), mkdir(trash)]);
  const moves: string[] = [];
  const revealed: string[] = [];
  const fail = new Set<string>();
  const options: ServiceOptions = {
    home, systemApps, ownApp: null,
    chooseFolder: async () => null,
    confirm: async () => true,
    trash: async (path) => {
      assert.ok(!relative(root, path).startsWith('..'));
      if (fail.has(path)) throw new Error('Mock permission error');
      await rename(path, join(trash, randomUUID()));
      moves.push(path);
    },
    reveal: (path) => { revealed.push(path); },
    runningExecutables: async () => [],
  };
  const service = await CleanupService.create(options);
  return { root, home, systemApps, service, options, moves, revealed, fail };
}

test('reads app metadata from XML and binary plists, with a restricted identifier', () => {
  const binary = Buffer.from(
    'YnBsaXN0MDDSAQIDBF8QEkNGQnVuZGxlSWRlbnRpZmllcl8QGkNGQnVuZGxlU2hvcnRWZXJzaW9uU3RyaW5nXxASY29tLmV4YW1wbGUuZWRpdG9yVTIuNC4xCA0iP1QAAAAAAAABAQAAAAAAAAAFAAAAAAAAAAAAAAAAAAAAWg==',
    'base64',
  );
  const expected = { id: 'com.example.editor', version: '2.4.1' };
  assert.deepEqual(parseBundleInfo(plist(expected.id)), expected);
  assert.deepEqual(parseBundleInfo(binary), expected);
  assert.equal(parseBundleInfo(plist('../../private')).id, null);
  assert.equal(parseBundleInfo(plist('&unknown;')).id, null);
  assert.equal(parseBundleInfo(Buffer.alloc(513 * 1_024)).id, null);
});

test('scans user caches and old logs while leaving other files outside the results', async (t) => {
  const { root, home, service, moves } = await fixture(t);
  await put(join(home, 'Library/Caches/example.editor/cached.data'));
  await put(join(home, 'Library/Caches/org.tidygrove.app/own-cache'));
  await put(join(home, 'Library/Caches/.hidden/secret'));
  const oldLog = await put(join(home, 'Library/Logs/Editor/editor.log.2.gz'));
  await put(join(home, 'Library/Logs/Editor/recent.log'));
  const note = await put(join(home, 'Library/Logs/Editor/notes.txt'));
  const outside = await put(join(root, 'outside/report.log'));
  const old = new Date(Date.now() - 40 * 86_400_000);
  await Promise.all([utimes(oldLog, old, old), utimes(note, old, old), utimes(outside, old, old)]);
  await symlink(dirname(outside), join(home, 'Library/Caches/link'));
  await symlink(outside, join(home, 'Library/Logs/Editor/link.log'));

  const { junk } = await service.scan('junk');
  assert.deepEqual(junk?.items.map(({ location }) => location).sort(), [
    '~/Library/Caches/example.editor',
    '~/Library/Logs/Editor/editor.log.2.gz',
  ]);
  assert.ok(junk?.items.every(({ bytes }) => bytes > 0));
  assert.deepEqual(moves, []);
  assert.equal(await readFile(outside, 'utf8'), 'fixture data');
});

test('scans allocated space within a chosen personal folder', async (t) => {
  const { root, home, service, options } = await fixture(t);
  const downloads = join(home, 'Downloads');
  const large = await put(join(downloads, 'Footage.mov'), Buffer.alloc(LARGE_FILE_MIN + 16_384, 0x5c));
  await put(join(downloads, 'small.txt'));
  const sparse = await put(join(downloads, 'Sparse.disk'), '');
  await truncate(sparse, LARGE_FILE_MIN * 3);
  for (const directory of ['.hidden', 'Protected.photoslibrary', 'Tool.app']) {
    await mkdir(join(downloads, directory));
    await link(large, join(downloads, directory, 'Do not expose.mov'));
  }
  const documents = join(home, 'Documents');
  await mkdir(documents);
  await link(large, join(documents, 'Storyboard.mov'));
  await symlink(documents, join(downloads, 'Shortcut'));
  await symlink(root, join(home, 'Alias'));

  const { large: result, largeFolder } = await service.scan('large');
  assert.equal(largeFolder, '~/Downloads');
  assert.deepEqual(result?.items.map(({ name }) => name), ['Footage.mov']);

  options.chooseFolder = async () => documents;
  const chosen = await service.chooseFolder();
  assert.equal(chosen.largeFolder, '~/Documents');
  assert.deepEqual(chosen.large?.items.map(({ name }) => name), ['Storyboard.mov']);

  for (const excluded of [root, join(home, 'Library'), join(downloads, '.hidden'), join(home, 'Alias')]) {
    options.chooseFolder = async () => excluded;
    await assert.rejects(() => service.chooseFolder(), /folder/i);
  }
  assert.equal((await service.report()).largeFolder, '~/Documents');
});

test('lists third-party app bundles and associates only exact, unshared Library items', async (t) => {
  const { root, home, systemApps, service } = await fixture(t);
  const bundle = join(systemApps, 'Editor.app');
  await put(join(bundle, 'Contents/Info.plist'), plist('com.example.editor'));
  await put(join(home, 'Library/Caches/com.example.editor/data'));
  await put(join(home, 'Library/Caches/com.example.editor.helper/data'));
  await put(join(home, 'Library/Preferences/com.example.editor.plist'));
  await put(join(home, 'Library/Application Support/com.example.editor/document'));
  await put(join(bundle, 'Contents/Helpers/Editor Helper.app/Contents/Info.plist'), plist('com.example.helper'));
  await put(join(systemApps, 'Studio Suite/Audio.app/Contents/Info.plist'), plist('com.example.audio'));
  await put(join(systemApps, 'Tidy Grove.app/Contents/Info.plist'), plist('org.tidygrove.app'));
  await put(join(root, 'System/Applications/System Tool.app/Contents/Info.plist'), plist('com.apple.systemtool'));
  await put(join(systemApps, 'Apple Utility.app/Contents/Info.plist'), plist('com.apple.example'));
  await put(join(home, 'Library/Caches/com.apple.example/data'));
  await symlink(join(root, 'System/Applications/System Tool.app'), join(systemApps, 'Linked.app'));

  const { apps } = await service.scan('apps');
  assert.deepEqual(apps?.items.map(({ bundle }) => bundle.name).sort(), ['Apple Utility', 'Audio', 'Editor']);
  const editor = apps?.items.find(({ bundle }) => bundle.name === 'Editor');
  assert.equal(editor?.version, '2.4.1');
  assert.deepEqual(editor?.related.map(({ location }) => location), [
    '~/Library/Caches/com.example.editor',
    '~/Library/Preferences/com.example.editor.plist',
    '~/Library/Application Support/com.example.editor',
  ]);
  assert.equal(apps?.items.find(({ bundle }) => bundle.name === 'Apple Utility')?.related.length, 0);

  await put(join(home, 'Applications/Editor copy.app/Contents/Info.plist'), plist('com.example.editor'));
  const duplicates = await service.scan('apps');
  assert.ok(duplicates.apps?.items.every((app) => app.related.length === 0));
});

test('requires scanned IDs and confirmation, and serializes overlapping requests', async (t) => {
  const { home, service, options, moves, revealed } = await fixture(t);
  const path = await put(join(home, 'Library/Caches/example'));
  let reached!: () => void;
  let decide!: (accepted: boolean) => void;
  const confirming = new Promise<void>((resolve) => { reached = resolve; });
  const decision = new Promise<boolean>((resolve) => { decide = resolve; });
  let asked: CleanupItem[] = [];
  options.confirm = async (items) => {
    asked = items;
    reached();
    return decision;
  };
  const item = (await service.scan('junk')).junk!.items[0];
  await assert.rejects(() => service.trash([path]), /scan results/i);
  await assert.rejects(() => service.trash([item.id, item.id]), /choose the items/i);
  assert.deepEqual(asked, []);
  await service.reveal(item.id);
  assert.deepEqual(revealed, [path]);

  const moving = service.trash([item.id]);
  await confirming;
  assert.deepEqual(asked, [item]);
  await assert.rejects(() => service.scan('large'), /current operation/i);
  decide(false);
  const result = await moving;
  assert.equal(result.cancelled, true);
  assert.deepEqual(result.outcomes, []);
  assert.deepEqual(moves, []);
  assert.equal(await readFile(path, 'utf8'), 'fixture data');
});

test('rechecks filesystem identity after confirmation and rejects switched paths', async (t) => {
  const { root, home, service, options, moves } = await fixture(t);
  const outside = await put(join(root, 'outside/keep'));
  const path = await put(join(home, 'Library/Caches/example'));
  const current = (await service.scan('junk')).junk!.items[0];
  options.confirm = async () => {
    await rename(path, join(root, 'previous'));
    await symlink(outside, path);
    return true;
  };

  const result = await service.trash([current.id]);
  assert.equal(result.outcomes[0].status, 'changed');
  assert.deepEqual(result.report.junk?.items, []);
  assert.deepEqual(moves, []);
  assert.equal(await readFile(outside, 'utf8'), 'fixture data');
});

test('keeps failed items reviewable and removes moved items from every view', async (t) => {
  const { home, systemApps, service, moves, fail, options } = await fixture(t);
  const app = join(systemApps, 'Editor.app');
  const cache = await put(join(home, 'Library/Caches/com.example.editor'));
  const preference = await put(join(home, 'Library/Preferences/com.example.editor.plist'));
  await put(join(app, 'Contents/Info.plist'), plist('com.example.editor'));
  const report = await service.scan('all');
  const editor = report.apps!.items[0];
  const choices = editor.related.map(({ id }) => id);
  const duplicate = report.junk!.items.find(({ location }) => location.endsWith('com.example.editor'))!;
  await assert.rejects(() => service.trash([...choices, duplicate.id]), /only once/);

  options.runningExecutables = async () => [join(app, 'Contents/MacOS/Editor')];
  const running = await service.trash([editor.bundle.id, ...choices]);
  assert.ok(running.outcomes.every(({ status }) => status === 'running'));
  assert.deepEqual(moves, []);

  options.runningExecutables = async () => [];
  fail.add(preference);
  const partial = await service.trash(choices);
  assert.deepEqual(partial.outcomes.map(({ status }) => status), ['moved', 'failed']);
  assert.deepEqual(partial.report.junk?.items, []);
  assert.deepEqual(partial.report.apps?.items[0].related.map(({ kind }) => kind), ['preference']);
  assert.deepEqual(moves, [cache]);
  assert.equal(await readFile(preference, 'utf8'), 'fixture data');
});

test('maps the startup volume, counts hard links once and only offers eligible personal files for cleanup', async (t) => {
  const { root, home, options, service, moves } = await fixture(t);
  options.volumes = [{ path: root, logicalRoot: root, name: 'Startup data' }];
  const personal = await put(join(home, 'Documents/Client 2.0/Archive.pkg'));
  const system = await put(join(root, 'System/Protected/System.pkg'), Buffer.alloc(64 * 1024, 17));
  await link(system, join(root, 'System/Protected/Second link'));
  await symlink(home, join(root, 'System/Back to home'));
  const hidden = await put(join(home, '.hidden/Hidden.dmg'));
  const bundleFile = await put(join(home, 'Pictures/Garden.photoslibrary/Contents/File.dmg'));
  const old = new Date(Date.now() - 60 * 86_400_000);
  for (const path of [personal, system, hidden, bundleFile]) await utimes(path, old, old);
  const result = await service.scan('full');
  assert.equal(result.largeFolder, '~/');
  assert.deepEqual(result.large!.items.map((i) => i.location), ['~/Documents/Client 2.0/Archive.pkg']);
  assert.equal(result.large!.items[0].kind, 'installer');
  const mapped = result.disk!;
  const systemNode = mapped.roots[0].children.find((n) => n.name === 'System')!;
  const measured = await Promise.all([system, dirname(system), dirname(dirname(system))].map((p) => lstat(p, { bigint: true })));
  assert.equal(systemNode.bytes, measured.reduce((n, s) => n + Number(s.blocks * 512n), 0));
  assert.ok(mapped.entries >= 10 && mapped.roots[0].bytes >= systemNode.bytes);
  await assert.rejects(() => service.trash([systemNode.location]), /scan results/);
  assert.deepEqual(moves, []);
});

test('reports actual permission errors and can rescan after access is restored', async (t) => {
  if (process.getuid?.() === 0) return t.skip('Requires an unprivileged process');
  const { root, options, service } = await fixture(t);
  options.volumes = [{ path: root, logicalRoot: root, name: 'Startup data' }];
  const directory = join(root, 'Protected');
  await put(join(directory, 'data'));
  await chmod(directory, 0);
  try {
    const { disk } = await service.scan('full');
    assert.ok(disk!.skipped > 0);
    assert.deepEqual(disk!.denied, [directory]);
  } finally { await chmod(directory, 0o700); }
  assert.equal((await service.scan('full')).disk?.skipped, 0);
});

test('publishes progress, cancels atomically and accepts another scan', async (t) => {
  const { root, home, options, service } = await fixture(t);
  options.volumes = [{ path: root, logicalRoot: root, name: 'Volume' }];
  await put(join(home, 'Library/Caches/one'));
  const old = await service.scan('junk');
  const work = service.scan('full');
  assert.equal((await service.progress())?.phase, 'Mapping startup volumes');
  await service.cancelScan();
  await assert.rejects(work, /scan stopped/i);
  assert.equal(await service.progress(), null);
  assert.deepEqual(await service.report(), old);
  assert.ok((await service.scan('full')).disk);
  await assert.rejects(() => service.scan('unsupported' as 'all'), /choose a scan/i);
});

test('compares complete contents, protects a keeper and excludes packages, sparse files and hard links', async (t) => {
  const { home, service, moves } = await fixture(t);
  const downloads = join(home, 'Downloads');
  const data = Buffer.alloc(1_100_000, 0x47);
  const first = await put(join(downloads, 'Original.bin'), data);
  const copy = await put(join(downloads, 'Copies/Second.bin'), data);
  const different = Buffer.from(data);
  different[500_000] = 0x30;
  await put(join(downloads, 'Different middle.bin'), different);
  await put(join(downloads, 'Photo.photoslibrary/Package copy.bin'), data);
  await put(join(downloads, '.hidden/Hidden copy.bin'), data);
  const hard = await put(join(downloads, 'Linked.bin'), data);
  await link(hard, join(downloads, 'Another link.bin'));
  const sparse = await put(join(downloads, 'Sparse.bin'), '');
  await truncate(sparse, data.length);
  await symlink(first, join(downloads, 'shortcut'));
  const old = new Date(Date.now() - 86_400_000);
  await utimes(first, old, old);
  const { duplicates } = await service.scan('duplicates');
  assert.equal(duplicates!.items.length, 1);
  const group = duplicates!.items[0];
  assert.equal(group.keeper.name, 'Original.bin');
  assert.deepEqual(group.copies.map((c) => c.name), ['Second.bin']);
  await assert.rejects(() => service.trash([group.keeper.id]), /scan results/);
  const swapped = (await service.chooseKeeper(group.copies[0].id)).duplicates!.items[0];
  assert.equal(swapped.keeper.name, 'Second.bin');
  await assert.rejects(() => service.trash([swapped.keeper.id]), /scan results/);
  const outcome = await service.trash(swapped.copies.map((f) => f.id));
  assert.deepEqual(outcome.outcomes.map((o) => o.status), ['moved']);
  assert.equal(outcome.report.duplicates?.items.length, 0);
  assert.deepEqual(moves, [first]);
  assert.deepEqual(await readFile(copy), data);
});

test('rejects cross-tool keeper selections and revalidates the kept copy after confirmation', async (t) => {
  const { home, service, options, moves } = await fixture(t);
  const data = Buffer.alloc(1_025_000, 89);
  const keeper = await put(join(home, 'Downloads/Keep.pkg'), data);
  const extra = await put(join(home, 'Downloads/Extra.pkg'), data);
  for (const [path, age] of [[keeper, 50], [extra, 40]] as const) {
    const old = new Date(Date.now() - age * 86_400_000);
    await utimes(path, old, old);
  }
  const item = (await service.scan('large')).large!.items.find((i) => i.name === 'Keep.pkg')!;
  const group = (await service.scan('duplicates')).duplicates!.items[0];
  await assert.rejects(() => service.trash([item.id, group.copies[0].id]), /keep one/i);
  options.confirm = async () => { await writeFile(keeper, 'Different content'); return true; };
  const r = await service.trash([group.copies[0].id]);
  assert.equal(r.outcomes[0].status, 'changed');
  assert.equal(r.report.duplicates?.items.length, 0);
  assert.deepEqual(moves, []);
  assert.deepEqual(await readFile(extra), data);
});

test('finds old installers, generated Xcode output and only plausible unmatched caches', async (t) => {
  const { home, systemApps, service } = await fixture(t);
  const editorId = 'org.example.editor';
  await put(join(systemApps, 'Editor.app/Contents/Info.plist'), plist(editorId));
  for (const folder of ['HTTPStorages', 'WebKit', 'Application Support', 'Containers', 'Application Scripts']) {
    await put(join(home, 'Library', folder, editorId, 'data'));
  }
  await put(join(home, 'Library/Group Containers', editorId, 'keep'));
  for (const name of ['org.removed.old', 'org.example.editor.helper', 'com.apple.system', 'org.tidygrove.app']) {
    await put(join(home, 'Library/Caches', name, 'data'));
  }
  await put(join(home, 'Library/Developer/Xcode/DerivedData/Studio-a/Build/Products/app'));
  await put(join(home, 'Library/Developer/Xcode/Archives/Studio.xcarchive/Keep'));
  const oldFile = await put(join(home, 'Downloads/Old.dmg'));
  const old = new Date(Date.now() - 50 * 86_400_000);
  await utimes(oldFile, old, old);
  await put(join(home, 'Downloads/New.dmg'));
  const result = await service.scan('all');
  assert.deepEqual(result.large!.items.map((i) => i.name), ['Old.dmg']);
  assert.deepEqual(result.junk!.items.filter((i) => i.kind === 'build').map((i) => i.name), ['Build']);
  assert.deepEqual(result.leftovers.map((i) => i.name), ['org.removed.old']);
  assert.deepEqual(result.apps!.items[0].related.map((i) => i.kind), ['web', 'web', 'support', 'container', 'script']);
});

test('leaves the app bundle available when removing a selected related file fails', async (t) => {
  const { home, systemApps, service, fail, moves } = await fixture(t);
  const app = join(systemApps, 'Studio.app');
  await put(join(app, 'Contents/Info.plist'), plist('net.studio.editor'));
  const data = await put(join(home, 'Library/Application Support/net.studio.editor'));
  const { bundle, related } = (await service.scan('apps')).apps!.items[0];
  fail.add(data);
  const picked = [bundle.id, related[0].id];
  const partial = await service.trash(picked);
  assert.deepEqual(partial.outcomes.map((o) => o.status), ['failed', 'failed']);
  assert.equal(partial.report.apps!.items.length, 1);
  fail.clear();
  await service.trash(picked);
  assert.deepEqual(moves, [data, app]);
});

test('maps an alternate data-volume path to the actual home file and preserves the quick-scan folder', async (t) => {
  const { root, home, options, service, moves } = await fixture(t);
  const data = join(root, 'Data volume');
  const physical = await put(join(data, 'home/Desktop/Old.pkg'));
  await mkdir(join(home, 'Desktop'), { recursive: true });
  const logical = join(home, 'Desktop/Old.pkg');
  await link(physical, logical);
  const old = new Date(Date.now() - 45 * 86_400_000);
  await utimes(logical, old, old);
  options.volumes = [{ path: data, logicalRoot: root, name: 'Startup data' }];
  const full = await service.scan('full');
  assert.deepEqual(full.large!.items.map((f) => f.location), ['~/Desktop/Old.pkg']);
  await service.trash([full.large!.items[0].id]);
  assert.deepEqual(moves, [logical]);
  assert.equal((await service.scan('all')).largeFolder, '~/Downloads');
});

test('does not trash a cache through a second tool while its known owner is running', async (t) => {
  const { home, systemApps, options, service, moves } = await fixture(t);
  const owner = join(systemApps, 'Artist.app');
  await put(join(owner, 'Contents/Info.plist'), plist('io.grove.artist'));
  await put(join(home, 'Library/Caches/io.grove.artist/data'));
  const report = await service.scan('all');
  options.runningExecutables = async () => [join(owner, 'Contents/MacOS/Artist')];
  const result = await service.trash([report.junk!.items[0].id]);
  assert.equal(result.outcomes[0].status, 'running');
  assert.deepEqual(moves, []);
});

test('matches documented app profiles individually while protecting sibling channels and unrelated folders', async (t) => {
  const { home, systemApps, service } = await fixture(t);
  await put(join(systemApps, 'Browser.app/Contents/Info.plist'), plist('com.google.Chrome'));
  await put(join(systemApps, 'Editor.app/Contents/Info.plist'), plist('com.microsoft.VSCode'));
  const support = join(home, 'Library/Application Support');
  await put(join(support, 'Google/Chrome/Local State'));
  await put(join(support, 'Google/Chrome Beta/Local State'));
  await put(join(support, 'Code/my-documents'));
  let result = await service.scan('apps');
  assert.deepEqual(result.apps!.items.flatMap((a) => a.related.map((r) => r.location)),
    ['~/Library/Application Support/Google/Chrome']);
  await mkdir(join(support, 'Code/User'));
  result = await service.scan('apps');
  assert.equal(result.apps!.items.find((a) => a.bundle.name === 'Editor')!.related[0].kind, 'support');
  await put(join(home, 'Applications/Another.app/Contents/Info.plist'), plist('com.google.Chrome'));
  assert.ok((await service.scan('apps')).apps!.items.filter((a) => a.identifier === 'com.google.Chrome')
    .every((a) => a.related.length === 0));
});
