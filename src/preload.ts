import { contextBridge, ipcRenderer } from 'electron';
import type { GroveApi } from './model.ts';

const bridge: GroveApi = {
  report: () => ipcRenderer.invoke('grove:report'),
  scan: (scope) => ipcRenderer.invoke('grove:scan', scope),
  chooseFolder: () => ipcRenderer.invoke('grove:choose-folder'),
  reveal: (id) => ipcRenderer.invoke('grove:reveal', id),
  trash: (ids) => ipcRenderer.invoke('grove:trash', ids),
};

contextBridge.exposeInMainWorld('grove', bridge);
