import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { _electron as electron } from 'playwright-core';


const exec = promisify(execFile);
const verifyWholeDisk = process.env.TIDY_GROVE_FULL_SCAN === '1';

test('Mac desktop scans real files, respects a keeper, uses Finder Trash and cancels a live disk scan',
  { timeout: verifyWholeDisk ? 40 * 60_000 : 120_000 }, async (t) => {
    assert.equal(process.platform, 'darwin');
    const fixture = await mkdtemp(join(homedir(), 'tidy-grove-ci-'));
    let app;
    t.after(async () => {
      try { await app?.close(); }
      finally { await rm(fixture, { recursive: true, force: true }); }
    });
    const contents = Buffer.alloc(1_200_000, 19);
    await mkdir(join(fixture, 'Copies'));
    const keep = join(fixture, 'Original.bin');
    const copy = join(fixture, 'Copies/Second.bin');
    await writeFile(keep, contents);
    await writeFile(copy, contents);
    const packaged = process.env.TIDY_GROVE_PACKAGED === '1';
    const executablePath = packaged
      ? resolve('dist/local/Tidy Grove-darwin-' + process.arch, 'Tidy Grove.app/Contents/MacOS/Tidy Grove')
      : (await import('electron')).default;
    const helper = packaged
      ? resolve(dirname(executablePath), '../Resources/grove-app-icons')
      : resolve('dist/native/grove-app-icons');
    const { stdout } = await exec(helper, [
      '/System/Applications/Calculator.app', '/System/Applications/TextEdit.app',
    ]);
    const icons = stdout.trimEnd().split('\n');
    assert.equal(icons.length, 2);
    assert.notEqual(icons[0], icons[1]);
    for (const icon of icons) {
      const png = Buffer.from(icon, 'base64');
      assert.equal(png.subarray(12, 16).toString('ascii'), 'IHDR');
      assert.equal(png.readUInt32BE(16), 96);
      assert.equal(png.readUInt32BE(20), 96);
    }

    const args = ['--user-data-dir=' + join(fixture, 'Profile'), ...(packaged ? [] : ['.'])];
    app = await electron.launch({ executablePath, args });
    const window = await app.firstWindow();
    window.setDefaultTimeout(20_000);
    await window.getByRole('heading', { name: 'Storage overview' }).waitFor();
    assert.equal(await window.evaluate(() => typeof window.require), 'undefined');
    await window.waitForFunction(() => navigator.windowControlsOverlay?.visible);
    const titleBar = await window.evaluate(() => {
      const area = navigator.windowControlsOverlay.getTitlebarAreaRect();
      const centerY = area.y + area.height / 2;
      const emptyBar = document.elementFromPoint(innerWidth - 28, centerY);
      const toggle = document.querySelector('.sidebar-toggle');
      const toggleBox = toggle.getBoundingClientRect();
      return {
        freeArea: area.left,
        gap: toggleBox.left - area.left,
        verticalOffset: toggleBox.top + toggleBox.height / 2 - centerY,
        barDrag: getComputedStyle(emptyBar).getPropertyValue('-webkit-app-region'),
        toggleDrag: getComputedStyle(toggle).getPropertyValue('-webkit-app-region'),
      };
    });
    assert.ok(titleBar.freeArea > 0 && titleBar.gap >= 0, 'The toggle leaves room for the macOS controls');
    assert.ok(Math.abs(titleBar.verticalOffset) <= 1, 'The toggle is centered on the macOS title bar');
    assert.deepEqual([titleBar.barDrag, titleBar.toggleDrag], ['drag', 'no-drag']);
    await window.getByRole('button', { name: 'Collapse sidebar' }).click();
    assert.equal(await window.getByRole('button', { name: 'Expand sidebar' }).getAttribute('aria-expanded'), 'false');
    assert.ok((await window.locator('.sidebar').boundingBox()).width < 80);
    await window.reload();
    await window.getByRole('button', { name: 'Expand sidebar' }).click();
    await window.getByRole('heading', { name: 'Storage overview' }).waitFor();
    await window.getByRole('button', { name: 'Manage disk access', exact: true }).click();
    await window.getByRole('button', { name: 'Open Full Disk Access' }).waitFor();
    await window.getByRole('button', { name: 'Close', exact: true }).click();

    // Only the two native user decisions are automated. The installed scanner, IPC and Trash run normally.
    await app.evaluate(({ dialog }, directory) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] });
      dialog.showMessageBox = async (_window, opts) => ({
        response: opts.detail.includes(directory.split('/').at(-1)) ? 1 : 0,
        checkboxChecked: false,
      });
    }, fixture);
    await window.getByRole('button', { name: 'Duplicates', exact: true }).click();
    await window.getByRole('button', { name: 'Choose folder' }).click();
    await window.locator('.keeper-row').waitFor();
    if (!(await window.locator('.keeper-row').innerText()).includes('Original.bin')) {
      await window.getByRole('button', { name: 'Keep this' }).click();
    }
    await window.getByRole('checkbox', { name: /Second.bin/ }).check();
    await window.getByRole('button', { name: 'Move to Trash…' }).click();
    await window.getByText('1 item moved to the Trash', { exact: true }).waitFor();
    await assert.rejects(access(copy), { code: 'ENOENT' });
    assert.deepEqual(await readFile(keep), contents);
    await window.getByRole('button', { name: 'Overview', exact: true }).click();
    await window.getByRole('button', { name: 'Scan my Mac' }).click();
    await window.waitForFunction(() => /[1-9][\d,]* entr/.test(document.querySelector('.scan-progress p')?.textContent ?? ''));
    await window.getByRole('button', { name: 'Stop scan' }).click();
    await window.getByText('Scan stopped. Your previous results are available.').waitFor();
    if (verifyWholeDisk) {
      const started = Date.now();
      await window.getByRole('button', { name: 'Scan my Mac' }).click();
      const progressLog = setInterval(() => {
        void window.evaluate(async () => {
          const p = await window.grove.progress();
          return p && { phase: p.phase, entries: p.entries };
        }).then((counts) => { if (counts) console.log('Hosted Mac progress', JSON.stringify(counts)); }).catch(() => {});
      }, 30_000);
      try {
        await window.waitForFunction(() => {
          const problem = document.querySelector('.notice--warning');
          if (problem) throw new Error('The startup scan reported an error.');
          return document.querySelector('h1')?.textContent === 'Storage map';
        }, undefined, { timeout: 38 * 60_000 });
      } finally { clearInterval(progressLog); }
      // Only aggregate counts from the disposable hosted runner enter the CI log.
      const summary = await window.evaluate(async () => {
        const { disk, apps } = await window.grove.report();
        return { entries: disk.entries, mapMs: disk.elapsedMs, readErrors: disk.skipped, apps: apps.items.length,
          volumes: disk.roots.map(({ name, bytes }) => ({ name, bytes })) };
      });
      assert.ok(summary.entries > 10_000);
      assert.deepEqual(summary.volumes.map((volume) => volume.name), ['Startup data', 'macOS system']);
      assert.ok(summary.volumes.every((volume) => volume.bytes > 0));
      console.log('Hosted Mac full scan', JSON.stringify({ ...summary, totalMs: Date.now() - started }));
      await window.getByRole('button', { name: 'App uninstaller', exact: true }).click();
      await window.waitForFunction(() => {
        const loaded = [...document.querySelectorAll('.app-row .app-icon img')]
          .filter((img) => img.naturalWidth === 96);
        return new Set(loaded.map((img) => img.src)).size >= 2;
      });
    }
  });
