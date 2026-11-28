import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  link, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, truncate, utimes, writeFile,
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
