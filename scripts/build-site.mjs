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
const latest = releases + '/latest/download/';
const install = github + '#build-from-source';

function download(architecture, label) {
  if (preview) return '<span class="download-pending">Release pending</span>';
  const zip = latest + 'Tidy-Grove-mac-' + architecture + '.zip';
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
  RELEASE_DETAILS: preview
    ? '<div class="release-details"><p>Mac downloads and the GitHub link will be available when the first public release is published.</p></div>'
    : `<div class="release-details">
      <p>Gatekeeper can block the ad-hoc-signed v0.1.0 ZIPs. <a href="#build-from-source">Run a source build</a>.</p>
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
