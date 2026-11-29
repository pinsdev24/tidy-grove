import { contextBridge, ipcRenderer } from 'electron';
import type { GroveApi } from './model.ts';

const bridge: GroveApi = {
  report: () => ipcRenderer.invoke('grove:report'),
  scan: (scope) => ipcRenderer.invoke('grove:scan', scope),
  chooseKeeper: (id) => ipcRenderer.invoke('grove:keeper', id),
  progress: () => ipcRenderer.invoke('grove:progress'),
  cancelScan: () => ipcRenderer.invoke('grove:cancel'),
  openDiskSettings: () => ipcRenderer.invoke('grove:disk-settings'),
  appIcon: (id) => ipcRenderer.invoke('grove:app-icon', id),
  chooseFolder: (tool) => ipcRenderer.invoke('grove:choose-folder', tool),
  reveal: (id) => ipcRenderer.invoke('grove:reveal', id),
  trash: (ids) => ipcRenderer.invoke('grove:trash', ids),
};

contextBridge.exposeInMainWorld('grove', bridge);
