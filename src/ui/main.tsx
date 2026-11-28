import { createRoot } from 'react-dom/client';
import type { GroveApi } from '../model.ts';
import { App } from './App.tsx';
import { createDemo } from './demo.ts';

declare global {
  interface Window {
    grove?: GroveApi;
  }
}

const demo = import.meta.env.MODE === 'demo' ? createDemo() : null;
const api = demo ?? window.grove;
const root = createRoot(document.getElementById('root')!);

root.render(api
  ? <App api={api} demo={demo} />
  : <main className="startup-error">
      <h1>Tidy Grove couldn’t open</h1>
      <p>Open the installed Tidy Grove app to scan your Mac.</p>
    </main>,
);
