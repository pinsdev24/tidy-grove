import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';

test('Mac desktop scans real files, respects a keeper, uses Finder Trash and cancels a live disk scan',
  { timeout: 120_000 }, async (t) => {
    assert.equal(process.platform, 'darwin');
    const fixture = await mkdtemp(join(homedir(), 'tidy-grove-ci-'));
    t.after(() => rm(fixture, { recursive: true, force: true }));
    const contents = Buffer.alloc(1_200_000, 19);
    await mkdir(join(fixture, 'Copies'));
    const keep = join(fixture, 'Original.bin');
    const copy = join(fixture, 'Copies/Second.bin');
    await writeFile(keep, contents);
    await writeFile(copy, contents);
    const app = await electron.launch({ executablePath: electronPath, args: ['.'] });
    t.after(() => app.close());
    const window = await app.firstWindow();
    window.setDefaultTimeout(20_000);
    await window.getByRole('heading', { name: 'Storage overview' }).waitFor();
    assert.equal(await window.evaluate(() => typeof window.require), 'undefined');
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
  });
