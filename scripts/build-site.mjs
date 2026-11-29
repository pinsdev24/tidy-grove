import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
const tokens = {
  SOURCE_URL: github,
  CLONE_URL: github + '.git',
  REPO_SLUG: repository.split('/')[1],
  INSTALL_URL: github + '#build-from-source',
  TAGS_URL: github + '/tags',
  ISSUES_URL: github + '/issues',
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
  ['site/site.js', 'site.js'],
  ['site/demo.html', 'demo/index.html'],
  ['docs/overview.png', 'assets/overview.png'],
  ['site/assets/grove-canopy.webp', 'assets/grove-canopy.webp'],
  ...['storage', 'junk', 'duplicates', 'apps'].map((screen) => [
    `site/assets/screen-${screen}.webp`, `assets/screen-${screen}.webp`,
  ]),
  ['src/ui/assets/icon.png', 'assets/icon.png'],
  ['node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2', 'assets/dm-sans.woff2'],
  ['node_modules/@fontsource-variable/dm-sans/LICENSE', 'assets/DM-Sans-LICENSE.txt'],
  ['node_modules/@phosphor-icons/web/src/regular/Phosphor.woff2', 'assets/phosphor.woff2'],
  ['node_modules/@phosphor-icons/web/LICENSE', 'assets/Phosphor-Icons-LICENSE.txt'],
  ['node_modules/lucide-react/LICENSE', 'assets/Lucide-LICENSE.txt'],
  ['LICENSE', 'LICENSE.txt'],
];
await Promise.all([
  ...copies.map(([source, destination]) => copyFile(join(root, source), join(output, destination))),
  writeFile(join(output, 'index.html'), html),
]);
await build({ root, mode: 'demo', build: { outDir: join(output, 'demo/app') } });
console.log(output);
