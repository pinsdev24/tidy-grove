import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { promisify } from 'node:util';
import { build } from 'esbuild';

await build({
  entryPoints: {
    index: 'src/main/index.ts',
    preload: 'src/preload.ts',
  },
  outdir: 'dist/electron',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['electron'],
  legalComments: 'linked',
});

if (process.platform === 'darwin') {
  const exec = promisify(execFile);
  try {
    await exec('/usr/bin/xcode-select', ['-p']);
  } catch {
    throw new Error('Install Apple’s Command Line Tools with xcode-select --install, then retry.');
  }
  await mkdir('dist/native', { recursive: true });
  await exec('/usr/bin/xcrun', [
    'clang', '-fobjc-arc', '-Os', '-arch', 'arm64', '-arch', 'x86_64',
    '-mmacosx-version-min=13.0', '-framework', 'AppKit',
    'src/main/native/app-icons.m', '-o', 'dist/native/grove-app-icons',
  ]);
}
