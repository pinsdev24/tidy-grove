import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';

test('the production demo supports disk drill-down, duplicate review, app data and small windows',
  { timeout: 90_000 }, async (t) => {
    const root = resolve('dist/site/demo/app');
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png' };
    const server = createServer(async (req, res) => {
      try {
        const path = join(root, new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html');
        if (!path.startsWith(root + sep)) { res.writeHead(404).end(); return; }
        const data = await readFile(path);
        res.writeHead(200, { 'Content-Type': mime[extname(path)] }).end(data);
      } catch { res.writeHead(404).end(); }
    });
    await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
    t.after(() => server.close());
    const browser = await chromium.launch(process.env.TIDY_GROVE_CHROME
      ? { executablePath: process.env.TIDY_GROVE_CHROME } : { channel: 'chrome' });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
    page.setDefaultTimeout(7_000);
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.getByRole('heading', { name: 'Storage overview' }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    if (process.env.TIDY_GROVE_SCREENSHOT) await page.screenshot({ path: process.env.TIDY_GROVE_SCREENSHOT });
    await page.getByRole('button', { name: 'Scan my Mac' }).click();
    await page.getByRole('button', { name: 'Stop scan' }).click();
    await page.getByText('Scan stopped. Your previous results are available.').waitFor();
    await page.getByRole('button', { name: 'Scan my Mac' }).click();
    await page.getByRole('button', { name: /Startup data/ }).click();
    await page.getByRole('button', { name: /Users.*132 GB/ }).click();
    await page.getByRole('button', { name: /Studio.*131 GB/ }).click();
    await page.getByText('~/Movies', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Startup disk', exact: true }).click();
    await page.getByText('Show permission-denied locations').click();
    await page.getByText('~/Library/Mail', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Review cleanup', exact: true }).click();
    await page.getByRole('heading', { name: 'Junk cleanup' }).waitFor();
    await page.getByRole('button', { name: 'Duplicates', exact: true }).click();
    await page.getByRole('button', { name: 'Keep this' }).click();
    assert.match(await page.locator('.keeper-row').innerText(), /Archive/);
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Move to Trash…' }).click();
    await page.getByRole('button', { name: 'Move to Trash', exact: true }).click();
    await page.getByText('1 item moved in preview', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'App uninstaller', exact: true }).click();
    await page.getByRole('combobox', { name: 'Filter applications' }).selectOption('unused');
    await page.getByRole('button', { name: 'Review Blender' }).click();
    await page.getByRole('checkbox', { name: 'Select all matching items' }).check();
    assert.equal(await page.getByRole('row').filter({ hasText: 'Application Support' }).getByRole('checkbox').isChecked(), false);
    await page.getByRole('button', { name: 'All apps' }).click();
    await page.getByRole('button', { name: /Unmatched caches/ }).click();
    await page.getByText('io.studio.oldeditor', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Large files', exact: true }).click();
    await page.getByRole('button', { name: 'Choose folder' }).click();
    await page.getByRole('button', { name: 'Movies', exact: true }).click();
    await page.getByText('Coastline master.mov', { exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 800 });
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await page.getByRole('button', { name: 'Scan my Mac' }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await page.getByRole('button', { name: 'Manage disk access', exact: true }).click();
    await page.getByRole('dialog', { name: 'Disk access' }).waitFor();
    await page.keyboard.press('Escape');
    assert.deepEqual(errors, []);
  });
