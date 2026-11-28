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
