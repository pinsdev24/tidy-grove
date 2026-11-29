import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { packager } from '@electron/packager';

process.umask(0o022);

const exec = promisify(execFile);
const require = createRequire(import.meta.url);
const { name, version, productName, description, license } = require('../package.json');
const electronVersion = require('electron/package.json').version;
const args = process.argv.slice(2);
const localApp = args.length === 1 && args[0] === '--local-app';
const arches = localApp ? [process.arch] : [...new Set(args.length ? args : ['arm64', 'x64'])];
const releases = resolve('dist/releases');
const mac = process.platform === 'darwin';
const crossSigner = process.env.TIDY_GROVE_RCODESIGN;
const localZips = process.env.TIDY_GROVE_ELECTRON_ZIPS;
const {
  TIDY_GROVE_DEVELOPER_ID: identity,
  TIDY_GROVE_SIGNING_KEYCHAIN: keychain,
  TIDY_GROVE_NOTARY_KEY_PATH: appleApiKey,
  APPLE_NOTARY_KEY_ID: appleApiKeyId,
  APPLE_NOTARY_ISSUER_ID: appleApiIssuer,
} = process.env;
const distribution = !localApp && Boolean(identity || keychain || appleApiKey);
if (localApp && !mac) throw new Error('Build the local app on your Mac.');
if (distribution && (!mac || !identity || !keychain || !appleApiKey || !appleApiKeyId || !appleApiIssuer)) {
  throw new Error('Developer ID signing and notarization require macOS and complete signing credentials.');
}
const staging = await mkdtemp(join(tmpdir(), 'tidy-grove-package-'));

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function checkLocalZips() {
  if (!localZips) return;
  const checksums = require('electron/checksums.json');
  await Promise.all(arches.map(async (arch) => {
    const filename = 'electron-v' + electronVersion + '-darwin-' + arch + '.zip';
    if (await sha256(join(localZips, filename)) !== checksums[filename]) {
      throw new Error('Electron archive checksum does not match for ' + filename);
    }
  }));
}

async function notices() {
  const licenses = [
    ['React', 'react/LICENSE'],
    ['React DOM', 'react-dom/LICENSE'],
    ['DM Sans', '@fontsource-variable/dm-sans/LICENSE'],
    ['Phosphor Icons', '@phosphor-icons/web/LICENSE'],
    ['xmldom', '@xmldom/xmldom/LICENSE'],
    ['bplist-parser', 'bplist-parser/README.md'],
  ];
  const sections = await Promise.all(licenses.map(async ([title, path]) => {
    const contents = await readFile(join('node_modules', path), 'utf8');
    const text = title === 'bplist-parser' ? contents.slice(contents.indexOf('Copyright (c)')).trim() : contents.trim();
    return title + '\n' + text;
  }));
  return sections.join('\n\n') + '\n';
}

async function sign(bundle) {
  if (mac) {
    await exec('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', bundle]);
    await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]);
  } else if (crossSigner) {
    await exec(crossSigner, ['sign', '--config-file', '/dev/null', bundle], { maxBuffer: 8 * 1024 * 1024 });
    const executable = join(bundle, 'Contents/MacOS', productName);
    const { stdout } = await exec(crossSigner, ['print-signature-info', '--config-file', '/dev/null', executable]);
    if (!/flags:[^\n]*\bADHOC\b/.test(stdout)) throw new Error('Mac bundle is missing its ad-hoc signature.');
  } else {
    console.log('Built on Linux. Sign the app on macOS or supply TIDY_GROVE_RCODESIGN for ad-hoc signing.');
  }
}

async function verifyDistributionArchive(archive) {
  const extracted = await mkdtemp(join(staging, 'verify-'));
  try {
    await exec('/usr/bin/ditto', ['-x', '-k', archive, extracted]);
    const app = join(extracted, productName + '.app');
    await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
    await exec('/usr/bin/xcrun', ['stapler', 'validate', app]);
    await exec('/usr/bin/syspolicy_check', ['distribution', app]);
  } finally {
    await rm(extracted, { recursive: true, force: true });
  }
}

try {
  if (arches.some((arch) => arch !== 'arm64' && arch !== 'x64')) {
    throw new Error('Mac architectures are arm64 and x64.');
  }
  await checkLocalZips();
  const metadata = { name, version, productName, description, license, main: 'dist/electron/index.cjs' };
  await mkdir(join(staging, 'dist'));
  await Promise.all([
    cp('dist/renderer', join(staging, 'dist/renderer'), { recursive: true }),
    cp('dist/electron', join(staging, 'dist/electron'), { recursive: true }),
    cp('LICENSE', join(staging, 'LICENSE')),
    writeFile(join(staging, 'package.json'), JSON.stringify(metadata, null, 2) + '\n'),
    notices().then((text) => writeFile(join(staging, 'ThirdPartyNotices.txt'), text)),
  ]);
  if (!localApp) await mkdir(releases, { recursive: true });
  const packages = await packager({
    dir: staging,
    name: productName,
    appBundleId: 'org.tidygrove.app',
    appCategoryType: 'public.app-category.utilities',
    appCopyright: 'Copyright © 2026 Tidy Grove contributors',
    appVersion: version,
    platform: 'darwin',
    arch: arches,
    electronVersion,
    out: resolve(localApp ? 'dist/local' : 'dist/mac'),
    overwrite: true,
    prune: false,
    asar: true,
    asarIntegrityDigest: mac,
    extraResource: mac ? [resolve('dist/native/grove-app-icons')] : undefined,
    ...(distribution && {
      osxSign: { identity, keychain, hardenedRuntime: true, preAutoEntitlements: false, continueOnError: false },
      osxNotarize: { appleApiKey, appleApiKeyId, appleApiIssuer },
    }),
    icon: resolve('assets/tidy-grove.icns'),
    download: { cacheRoot: process.env.ELECTRON_CACHE },
    electronZipDir: localZips,
    extendInfo: {
      LSMinimumSystemVersion: '13.0.0',
      NSDownloadsFolderUsageDescription: 'Tidy Grove measures Downloads during disk scans and compares files when you choose duplicate review.',
      NSDesktopFolderUsageDescription: 'Tidy Grove measures Desktop files during a full disk scan or when you choose this folder.',
      NSDocumentsFolderUsageDescription: 'Tidy Grove measures Documents during a full disk scan or when you choose this folder.',
    },
  });

  const checksums = [];
  for (const directory of packages) {
    const arch = basename(directory).split('-').at(-1);
    const bundle = join(directory, productName + '.app');
    if (!distribution) await sign(bundle);
    if (localApp) {
      console.log('Built ' + bundle);
      if (!process.env.CI) await exec('/usr/bin/open', ['-R', bundle]);
      continue;
    }
    const file = 'Tidy-Grove-' + version + '-mac-' + arch + '.zip';
    const archive = join(releases, file);
    await rm(archive, { force: true });
    if (mac) {
      await exec('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', bundle, archive]);
    } else {
      await exec('zip', ['-q', '-r', '-y', archive, basename(bundle)], { cwd: dirname(bundle) });
    }
    if (distribution) await verifyDistributionArchive(archive);
    checksums.push(await sha256(archive) + '  ' + file);
    console.log(archive);
  }
  if (checksums.length) await writeFile(join(releases, 'SHA256SUMS'), checksums.sort().join('\n') + '\n');
} finally {
  await rm(staging, { recursive: true, force: true });
}
