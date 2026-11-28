import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const preview = process.argv[2] === '--preview';
const output = join(root, 'dist', preview ? 'site-preview' : 'site');
const assets = join(output, 'assets');
const repository = process.env.GITHUB_REPOSITORY ?? 'pinsdev24/tidy-grove';

if (!/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9][a-z0-9._-]{0,99}$/i.test(repository)) {
  throw new Error('Set GITHUB_REPOSITORY to a GitHub owner and repository name.');
}

const github = 'https://github.com/' + repository;
const releases = github + '/releases';
const latest = releases + '/latest/download/';
const install = github + '#build-from-source';

function download(architecture, label) {
  if (preview) return '<span class="download-pending">Release pending</span>';
  const zip = latest + 'Tidy-Grove-mac-' + architecture + '.zip';
  return '<a class="button download-zip" href="' + zip + '" aria-label="Download Tidy Grove for ' + label + '">Download ZIP</a>';
}

const tokens = {
  SOURCE_URL: preview ? '#source' : github,
  NAV_SOURCE: preview ? 'Source' : 'GitHub',
  HERO_SOURCE: preview ? 'View source code' : 'View on GitHub',
  ARM_DOWNLOAD: download('arm64', 'Apple Silicon'),
  INTEL_DOWNLOAD: download('x64', 'Intel'),
  RELEASE_DETAILS: preview
    ? '<div class="release-details"><p>Mac downloads and the GitHub link will be available when the first public release is published.</p></div>'
    : `<div class="release-details">
      <p>The v0.1.0 ZIPs use ad-hoc signing, so Gatekeeper may block them. <a href="${install}">Build and run Tidy Grove from source</a>.</p>
      <div class="release-links"><a href="${releases}">Release notes</a><a href="${latest}SHA256SUMS">SHA-256 checksums</a></div>
    </div>`,
  FOOTER_LINKS: preview
    ? '<a href="./assets/Tidy-Grove-source.zip" download>Download source ZIP</a>'
    : `<a href="${github}">GitHub</a><a href="${github}/issues">Report an issue</a>`,
};

const template = await readFile(join(root, 'site', 'index.html'), 'utf8');
const html = template.replace(/\{\{([A-Z_]+)\}\}/g, (_match, key) => {
  if (!Object.hasOwn(tokens, key)) throw new Error('Unknown site template field ' + key);
  return tokens[key];
});
await rm(output, { recursive: true, force: true });
await mkdir(assets, { recursive: true });
const copies = [
  ['site/styles.css', 'styles.css'],
  ['docs/overview.png', 'assets/overview.png'],
  ['src/ui/assets/grove-glass.webp', 'assets/grove-glass.webp'],
  ['src/ui/assets/icon.png', 'assets/icon.png'],
  ['node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2', 'assets/dm-sans.woff2'],
  ['node_modules/@fontsource-variable/dm-sans/LICENSE', 'assets/DM-Sans-LICENSE.txt'],
  ['node_modules/@phosphor-icons/web/src/regular/Phosphor.woff2', 'assets/phosphor.woff2'],
  ['node_modules/@phosphor-icons/web/LICENSE', 'assets/Phosphor-Icons-LICENSE.txt'],
  ['LICENSE', 'LICENSE.txt'],
];
await Promise.all([
  ...copies.map(([source, destination]) => copyFile(join(root, source), join(output, destination))),
  writeFile(join(output, 'index.html'), html),
]);
if (preview) {
  await promisify(execFile)('git', [
    'archive', '--format=zip', '--prefix=tidy-grove/',
    '--output=' + join(assets, 'Tidy-Grove-source.zip'), 'HEAD',
  ], { cwd: root });
}
console.log(output);
