import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  base: './',
  build: {
    outDir: mode === 'demo' ? 'dist/preview' : 'dist/renderer',
    emptyOutDir: true,
    assetsInlineLimit: 0,
  },
  plugins: [{
    name: 'grove-demo-csp',
    transformIndexHtml(html) {
      if (mode === 'demo') {
        return html.replace("connect-src 'none'", "connect-src 'self' ws: wss:");
      }
      return html;
    },
  }],
}));
