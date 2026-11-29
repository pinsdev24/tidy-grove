import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'vite';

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
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid product version');
const tag = 'v' + version;
const hasBinaries = !preview && process.env.TIDY_GROVE_BINARY_TAG === tag;
const downloadBase = releases + '/download/' + tag + '/';
const install = github + '#build-from-source';

function download(architecture, label) {
  if (!hasBinaries) return '<a class="text-link" href="#build-from-source">Build from source</a>';
  const zip = downloadBase + 'Tidy-Grove-mac-' + architecture + '.zip';
  return '<a class="button button--forest download-zip" href="' + zip + '" aria-label="Download Tidy Grove for ' + label + '"><span class="icon" aria-hidden="true">&#xe20c;</span>ZIP</a>';
}

const tokens = {
  SOURCE_URL: preview ? '#source' : github,
  NAV_SOURCE: preview ? 'Source' : 'GitHub',
  CLONE_URL: github + '.git',
  REPO_SLUG: repository.split('/')[1],
  INSTALL_URL: install,
  ARM_DOWNLOAD: download('arm64', 'Apple Silicon'),
  INTEL_DOWNLOAD: download('x64', 'Intel'),
  BINARY_INTRO: hasBinaries
    ? 'Choose your Mac’s chip under <strong>Apple menu → About This Mac</strong>.'
    : 'Version ' + version + ' is available from source for both architectures.',
  RELEASE_DETAILS: hasBinaries
    ? `<div class="release-details"><p>Version ${version}</p><div class="release-links"><a href="${releases}/tag/${tag}">Release notes</a><a href="${downloadBase}SHA256SUMS">Checksums</a></div></div>`
    : `<div class="release-details"><p>The current version awaits signed Mac downloads. The older v0.1.0 ZIPs can trigger Gatekeeper.</p><div class="release-links"><a href="${preview ? './assets/Tidy-Grove-source.zip' : github + '/archive/refs/heads/main.zip'}">Download source ZIP</a><a href="${releases}">Release history</a></div></div>`,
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
await Promise.all([
  mkdir(assets, { recursive: true }),
  mkdir(join(output, 'demo'), { recursive: true }),
]);
const copies = [
  ['site/styles.css', 'styles.css'],
  ['site/features.js', 'features.js'],
  ['site/demo.html', 'demo/index.html'],
  ['docs/overview.png', 'assets/overview.png'],
  ['site/assets/grove-canopy.webp', 'assets/grove-canopy.webp'],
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
await build({ root, mode: 'demo', build: { outDir: join(output, 'demo/app') } });
console.log(output);
