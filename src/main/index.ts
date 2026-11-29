import { execFile } from 'node:child_process';
import { basename, dirname, join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, shell } from 'electron';
import type { CleanupItem, FolderTool, ScanScope } from '../model.ts';
import { macAppIconReader } from './app-icons.ts';
import { startupVolumes } from './disk.ts';
import { CleanupService } from './service.ts';

const GROVE_URL = 'grove://app/';
const exec = promisify(execFile);
let window: BrowserWindow | null = null;

app.setName('Tidy Grove');
app.commandLine.appendSwitch('disable-background-networking');
protocol.registerSchemesAsPrivileged([{
  scheme: 'grove',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);

function installProtocol(): void {
  const renderer = join(__dirname, '..', 'renderer');
  protocol.handle('grove', (request) => {
    const url = new URL(request.url);
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (request.method !== 'GET' || url.protocol !== 'grove:' || url.host !== 'app'
      || url.username || url.password || url.search
      || (file !== 'index.html' && !/^assets\/[a-z0-9_.-]+$/i.test(file))) {
      return new Response(null, { status: 404 });
    }
    return net.fetch(pathToFileURL(join(renderer, file)).href);
  });
}

function guardSession(): void {
  const current = session.defaultSession;
  current.enableNetworkEmulation({ offline: true });
  current.setSpellCheckerLanguages([]);
  current.setSpellCheckerEnabled(false);
  current.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  current.setPermissionCheckHandler(() => false);
  current.webRequest.onBeforeRequest((details, respond) => {
    respond({ cancel: /^(https?|wss?):/i.test(details.url) });
  });
}

async function chooseFolder(): Promise<string | null> {
  if (!window) return null;
  const selected = await dialog.showOpenDialog(window, {
    title: 'Choose a personal folder to scan',
    buttonLabel: 'Scan Folder',
    defaultPath: app.getPath('downloads'),
    properties: ['openDirectory'],
  });
  return selected.canceled ? null : (selected.filePaths[0] ?? null);
}

async function confirm(items: CleanupItem[]): Promise<boolean> {
  if (!window) return false;
  const shown = items.slice(0, 7).map((item) => '• ' + item.location);
  if (items.length > shown.length) shown.push('… and ' + (items.length - shown.length) + ' more');
  const includesData = items.some(({ kind }) => ['support', 'container', 'script', 'web'].includes(kind));
  if (includesData) shown.push('Selected app data can include documents, accounts, and settings.');
  const result = await dialog.showMessageBox(window, {
    type: 'warning',
    message: items.length === 1 ? 'Move this item to the Trash?' : 'Move ' + items.length + ' items to the Trash?',
    detail: shown.join('\n') + '\n\nYou can restore these items from the Trash in Finder.',
    buttons: ['Cancel', 'Move to Trash'],
    cancelId: 0,
    defaultId: 0,
    noLink: true,
  });
  return result.response === 1;
}

async function runningExecutables(): Promise<string[]> {
  const { stdout } = await exec('/bin/ps', ['-axww', '-o', 'comm='], {
    timeout: 4_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout.split('\n').map((line) => line.trim()).filter(isAbsolute);
}

function registerHandlers(service: CleanupService): void {
  function fromWindow<Args extends unknown[]>(channel: string, handler: (...args: Args) => unknown): void {
    ipcMain.handle(channel, async (event, ...args: Args) => {
      const contents = window?.webContents;
      if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame
        || event.senderFrame?.url !== GROVE_URL) {
        throw new Error('This window cannot perform cleanup operations.');
      }
      return handler(...args);
    });
  }

  fromWindow('grove:report', () => service.report());
  fromWindow('grove:scan', (scope: ScanScope) => service.scan(scope));
  fromWindow('grove:keeper', (id: string) => service.chooseKeeper(id));
  fromWindow('grove:progress', () => service.progress());
  fromWindow('grove:cancel', () => service.cancelScan());
  fromWindow('grove:disk-settings', () => service.openDiskSettings());
  fromWindow('grove:app-icon', (id: string) => service.appIcon(id));
  fromWindow('grove:choose-folder', (tool?: FolderTool) => service.chooseFolder(tool));
  fromWindow('grove:reveal', (id: string) => service.reveal(id));
  fromWindow('grove:trash', (ids: string[]) => service.trash(ids));
}

function createWindow(): void {
  const opened = new BrowserWindow({
    title: 'Tidy Grove',
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 21, y: 19 },
    width: 1280,
    height: 900,
    minWidth: 760,
    minHeight: 620,
    backgroundColor: '#f8f9f6',
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  window = opened;
  opened.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  opened.webContents.on('will-navigate', (event) => event.preventDefault());
  opened.once('ready-to-show', () => opened.show());
  opened.on('closed', () => {
    if (window === opened) window = null;
  });
  void opened.loadURL(GROVE_URL).catch(() => {
    dialog.showErrorBox('Tidy Grove could not open', 'Try rebuilding or reinstalling the app.');
    app.quit();
  });
}

async function start(): Promise<void> {
  if (process.platform !== 'darwin') {
    dialog.showErrorBox('Tidy Grove requires macOS', 'Run npm run dev for the browser preview.');
    app.quit();
    return;
  }

  installProtocol();
  guardSession();
  const exeBundle = dirname(dirname(dirname(app.getPath('exe'))));
  const service = await CleanupService.create({
    home: app.getPath('home'),
    systemApps: '/Applications',
    volumes: startupVolumes,
    openDiskSettings: () => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles'),
    fileIcon: macAppIconReader(app.isPackaged
      ? join(process.resourcesPath, 'grove-app-icons')
      : join(__dirname, '..', 'native', 'grove-app-icons')),
    lastUsed: async (path) => {
      try {
        const { stdout } = await exec('/usr/bin/mdls', ['-raw', '-name', 'kMDItemLastUsedDate', path], { timeout: 1500 });
        const date = Date.parse(stdout.trim().replace(/ (\d\d:\d\d:\d\d) ([+-]\d\d)(\d\d)$/, 'T$1$2:$3'));
        return Number.isFinite(date) ? date : null;
      } catch { return null; }
    },
    ownApp: basename(exeBundle).endsWith('.app') ? exeBundle : null,
    chooseFolder,
    confirm,
    runningExecutables,
    trash: (path) => shell.trashItem(path),
    reveal: (path) => shell.showItemInFolder(path),
  });
  registerHandlers(service);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ]));
  createWindow();
  app.on('activate', () => {
    if (!window) createWindow();
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  void app.whenReady().then(start).catch(() => {
    dialog.showErrorBox('Tidy Grove could not start', 'Check that your home folder is available and reopen the app.');
    app.quit();
  });
}
