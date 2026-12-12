import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, screen, shell, Tray,
  type IpcMainEvent, type IpcMainInvokeEvent, type Rectangle,
} from 'electron';
import type { NowPlayingInfo, PlayerCommand, Snapshot } from '../shared/types';
import { registerAnalysis } from './analysis';
import { setupCast, type CastService } from './cast/ipc';
import { CornerCard } from './cornerCard';
import { registerDiscover } from './discover';
import { readLyrics, readM3u, writeM3u } from './extras';
import { setHotkeys } from './hotkeys';
import { JsonStore } from './jsonStore';
import { registerOnline, type Online } from './online';
import { Library } from './library';
import { registerOrganize } from './organize';
import { registerAlarm, type AlarmService } from './alarm';
import { AUDIO_EXTENSIONS, isAudioFile } from './metadata';
import { registerBackdrops } from './backdrops';
import { handleProtocols, registerSchemes, serveFile } from './protocols';
import { showSplash } from './splash';
import { findFfmpeg, trimTranscodeCache } from './transcode';

if (process.env.NOCTURNE_USER_DATA) app.setPath('userData', process.env.NOCTURNE_USER_DATA);

registerSchemes();
app.setAppUserModelId('app.nocturne.player');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

interface WindowState {
  bounds: Rectangle | null;
  maximized: boolean;
}

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let card: CornerCard | null = null;
let cast: CastService | null = null;
let alarm: AlarmService | null = null;
let library: Library;
let discover: ReturnType<typeof registerDiscover>;
let online: Online;
let windowState: JsonStore<WindowState>;
let quitting = false;
let miniRestore: { bounds: Rectangle; maximized: boolean } | null = null;
let nowPlaying: NowPlayingInfo = {
  title: '', artist: '', playing: false, hasTrack: false, trackId: '', artId: null, position: 0, duration: 0, rate: 1,
};
let pendingOpen: string[] = [];

const assets = (name: string) => path.join(__dirname, '..', 'assets', name);

function filesFromArgs(argv: string[], cwd: string): string[] {
  return argv
    .slice(app.isPackaged ? 1 : 2)
    .filter((arg) => !arg.startsWith('-') && isAudioFile(arg))
    .map((arg) => path.resolve(cwd, arg))
    .filter((file) => fs.existsSync(file));
}

function send(channel: string, payload?: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function command(cmd: PlayerCommand): void {
  send('command', cmd);
}

function showWindow(): void {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function updateTray(): void {
  if (!tray) return;
  const label = nowPlaying.hasTrack ? `${nowPlaying.title} — ${nowPlaying.artist}` : 'Nothing playing';
  tray.setToolTip(nowPlaying.hasTrack ? `Nocturne\n${label}`.slice(0, 127) : 'Nocturne');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: label.length > 60 ? `${label.slice(0, 59)}…` : label, enabled: false },
    { type: 'separator' },
    { label: nowPlaying.playing ? 'Pause' : 'Play', enabled: nowPlaying.hasTrack, click: () => command('toggle') },
    { label: 'Next', enabled: nowPlaying.hasTrack, click: () => command('next') },
    { label: 'Previous', enabled: nowPlaying.hasTrack, click: () => command('prev') },
    { type: 'separator' },
    ...(alarm?.trayItems() ?? []),
    { label: 'Show Nocturne', click: showWindow },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
}

function updateThumbar(): void {
  if (process.platform !== 'win32' || !win || win.isDestroyed() || !win.isVisible()) return;
  const tone = nativeTheme.shouldUseDarkColorsForSystemIntegratedUI ? 'light' : 'dark';
  const icon = (name: string) => nativeImage.createFromPath(assets(`thumb-${name}-${tone}.png`));
  const flags = nowPlaying.hasTrack ? ['enabled'] : ['disabled'];
  win.setThumbarButtons([
    { icon: icon('prev'), tooltip: 'Previous', flags, click: () => command('prev') },
    {
      icon: icon(nowPlaying.playing ? 'pause' : 'play'),
      tooltip: nowPlaying.playing ? 'Pause' : 'Play',
      flags,
      click: () => command('toggle'),
    },
    { icon: icon('next'), tooltip: 'Next', flags, click: () => command('next') },
  ]);
}

function visibleBounds(bounds: Rectangle | null): Rectangle | null {
  if (!bounds) return null;
  const onScreen = screen.getAllDisplays().some(({ workArea: a }) =>
    bounds.x < a.x + a.width - 100 && bounds.x + bounds.width > a.x + 100
    && bounds.y >= a.y - 10 && bounds.y < a.y + a.height - 80);
  return onScreen ? bounds : null;
}

function rememberWindow(): void {
  if (!win || miniRestore || win.isMinimized()) return;
  windowState.set({ bounds: win.getNormalBounds(), maximized: win.isMaximized() });
}

function createWindow(): void {
  const saved = visibleBounds(windowState.data.bounds);
  const area = screen.getPrimaryDisplay().workAreaSize;
  const offscreen = !app.isPackaged && process.env.NOCTURNE_OFFSCREEN === '1';
  win = new BrowserWindow({
    skipTaskbar: offscreen,
    width: saved?.width ?? Math.min(1360, area.width - 40),
    height: saved?.height ?? Math.min(860, area.height - 40),
    x: offscreen ? -4000 : saved?.x,
    y: offscreen ? 0 : saved?.y,
    minWidth: 960,
    minHeight: 620,
    frame: false,
    show: false,
    title: 'Nocturne',
    icon: assets('icon.png'),
    backgroundColor: library.settings.theme === 'light' ? '#f2f0f8' : '#0a0813',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  const reveal = () => {
    if (windowState.data.maximized && !offscreen) win?.maximize();
    win?.show();
    updateThumbar();
  };
  if (library.settings.splash && !offscreen) showSplash(win, reveal);
  else win.once('ready-to-show', reveal);
  win.on('show', updateThumbar);
  win.on('resize', rememberWindow);
  win.on('move', rememberWindow);
  win.on('maximize', () => { send('maximized', true); rememberWindow(); });
  win.on('unmaximize', () => { send('maximized', false); rememberWindow(); });

  let flushed = false;
  win.on('close', (event) => {
    if (!quitting && (library.settings.closeToTray || (!flushed && alarm?.confirmKeep(win!)))) {
      event.preventDefault();
      send('flush');
      win?.hide();
      return;
    }
    if (flushed) return;
    event.preventDefault();
    send('flush');
    setTimeout(() => {
      flushed = true;
      if (!win || win.isDestroyed()) return;
      win.close();
      if (quitting) app.quit();
    }, 200);
  });
  win.on('focus', () => card?.mainFocused());
  win.on('closed', () => { win = null; card?.destroy(); });

  void win.loadURL('app://bundle/index.html');
}

function setMiniMode(mini: boolean): void {
  if (!win) return;
  if (mini && !miniRestore) {
    miniRestore = { bounds: win.getNormalBounds(), maximized: win.isMaximized() };
    if (win.isFullScreen()) win.setFullScreen(false);
    if (win.isMaximized()) win.unmaximize();
    const { workArea } = screen.getDisplayMatching(win.getBounds());
    win.setMinimumSize(260, 260);
    win.setBounds({ x: workArea.x + workArea.width - 280, y: workArea.y + workArea.height - 280, width: 260, height: 260 });
    win.setAlwaysOnTop(true, 'floating');
    win.setMaximizable(false);
    win.setResizable(false);
  } else if (!mini && miniRestore) {
    const restore = miniRestore;
    win.setResizable(true);
    win.setMaximizable(true);
    win.setAlwaysOnTop(false);
    win.setMinimumSize(960, 620);
    win.setBounds(restore.bounds);
    if (restore.maximized) win.maximize();
    miniRestore = null;
  }
}

function trusted(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return Boolean(win && event.sender === win.webContents);
}

function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => R): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trusted(event)) throw new Error('Untrusted sender');
    return fn(...(args as A));
  });
}

function listen<A extends unknown[]>(channel: string, fn: (...args: A) => void): void {
  ipcMain.on(channel, (event, ...args) => {
    if (trusted(event)) fn(...(args as A));
  });
}

const musicFolder = () => (!app.isPackaged && process.env.NOCTURNE_MUSIC_DIR) || app.getPath('music');

async function addPaths(paths: string[]): Promise<string[]> {
  const folders: string[] = [];
  const files: string[] = [];
  for (const item of paths) {
    const stat = await fsp.stat(item).catch(() => null);
    if (!stat) continue;
    if (stat.isDirectory()) folders.push(item);
    else if (/\.m3u8?$/i.test(item)) files.push(...await readM3u(item).catch(() => []));
    else files.push(item);
  }
  if (folders.length) library.addFolders(folders);
  return library.addFiles(files);
}

const DIALOG_EXTENSIONS = [...AUDIO_EXTENSIONS];

function registerIpc(): void {
  registerBackdrops({
    handle, send, window: () => win, dataDir: app.getPath('userData'),
    saved: () => library.settings.backdrop, serve: serveFile,
  });
  registerAnalysis({ handle, get: (id) => library.get(id) });
  registerOrganize({ library, handle, listen, send, window: () => win, coverFor: (t) => online.apply(t).artId,
    extras: {
      save: async () => ({ ...await online.exportData(), discover: discover.exportData(), alarms: alarm?.exportData() }),
      restore: async (data) => {
        const more = data as { discover?: unknown; alarms?: unknown } | undefined;
        await online.importData(data);
        discover.importData(more?.discover);
        alarm?.importData(more?.alarms);
      },
    } });
  handle('snapshot', async (): Promise<Snapshot> => {
    const openIds = await library.addFiles(pendingOpen.splice(0));
    return {
      tracks: online.applyAll(library.allTracks()),
      stats: library.stats,
      playlists: library.playlists,
      smartPlaylists: library.smartPlaylists,
      settings: library.settings,
      session: library.session,
      folders: library.folders(),
      scan: library.scanStatus,
      ffmpeg: Boolean(await findFfmpeg()),
      version: app.getVersion(),
      openIds,
    };
  });

  handle('pickFolders', async () => {
    const result = await dialog.showOpenDialog(win!, {
      title: 'Add music folders',
      defaultPath: musicFolder(),
      properties: ['openDirectory', 'multiSelections'],
    });
    if (!result.canceled) library.addFolders(result.filePaths);
  });

  handle('addMusicFolder', () => { library.addFolders([musicFolder()]); });

  handle('pickFiles', async () => {
    const result = await dialog.showOpenDialog(win!, {
      title: 'Open audio files',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: DIALOG_EXTENSIONS }, { name: 'All files', extensions: ['*'] }],
    });
    return result.canceled ? [] : library.addFiles(result.filePaths);
  });

  handle('addPaths', (paths: string[]) => addPaths(paths));
  handle('removeFolder', (folder: string) => library.removeFolder(folder));
  handle('rescan', (full?: boolean) => { void library.scan(Boolean(full)); });

  listen('setStats', (id: string, patch: object) => library.setStats(id, patch));
  listen('savePlaylists', (list: Snapshot['playlists']) => library.setPlaylists(list));
  listen('saveSmartPlaylists', (list: Snapshot['smartPlaylists']) => library.setSmartPlaylists(list));
  listen('saveSettings', (settings: Snapshot['settings']) => {
    library.setSettings(settings);
    nativeTheme.themeSource = settings.theme;
    card?.setMode(settings.toast);
  });
  listen('saveSession', (session: NonNullable<Snapshot['session']>) => library.setSession(session));

  handle('importPlaylist', async () => {
    const result = await dialog.showOpenDialog(win!, {
      title: 'Import playlist',
      properties: ['openFile'],
      filters: [{ name: 'M3U playlist', extensions: ['m3u', 'm3u8'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const file = result.filePaths[0];
    const entries = await readM3u(file);
    const existing = entries.filter((e) => fs.existsSync(e));
    const trackIds = await library.addFiles(existing);
    return { name: path.basename(file, path.extname(file)), trackIds, missing: entries.length - trackIds.length };
  });

  handle('exportPlaylist', async (name: string, ids: string[]) => {
    const safe = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'Playlist';
    const result = await dialog.showSaveDialog(win!, {
      title: 'Export playlist',
      defaultPath: path.join(app.getPath('music'), `${safe}.m3u8`),
      filters: [{ name: 'M3U playlist', extensions: ['m3u8'] }],
    });
    if (result.canceled || !result.filePath) return false;
    await writeM3u(result.filePath, ids.map((id) => library.get(id)).filter((t) => t !== undefined));
    return true;
  });

  handle('setHotkeys', (enabled: boolean) => setHotkeys(Boolean(enabled), command));

  handle('saveImage', async (name: string, png: Uint8Array) => {
    const safe = String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120) || 'Now playing';
    const result = await dialog.showSaveDialog(win!, {
      title: 'Save image',
      defaultPath: path.join(app.getPath('pictures'), `${safe}.png`),
      filters: [{ name: 'PNG image', extensions: ['png'] }],
    });
    if (result.canceled || !result.filePath || !(png instanceof Uint8Array)) return false;
    await fsp.writeFile(result.filePath, png);
    return true;
  });

  handle('getLyrics', async (id: string) => {
    const track = library.get(id);
    return track ? readLyrics(track) : { synced: null, plain: null, source: null };
  });

  const wavePath = (id: string) => {
    const track = library.get(id);
    return track ? path.join(library.waveDir, `${track.id}-${track.mtime}.bin`) : null;
  };
  handle('getWaveform', async (id: string) => {
    const file = wavePath(id);
    if (!file) return null;
    return fsp.readFile(file).then((data) => [...data], () => null);
  });
  listen('saveWaveform', (id: string, peaks: number[]) => {
    const file = wavePath(id);
    if (file && Array.isArray(peaks)) void fsp.writeFile(file, Uint8Array.from(peaks.slice(0, 4000)));
  });

  listen('showInFolder', (id: string) => {
    const track = library.get(id);
    if (track) shell.showItemInFolder(track.path);
  });
  listen('openFolder', (folder: string) => {
    if (library.folders().some((f) => f.path === folder && f.available)) void shell.openPath(folder);
  });

  listen('windowControl', (action: string) => {
    if (!win) return;
    if (action === 'minimize') win.minimize();
    else if (action === 'maximize') { if (win.isMaximized()) win.unmaximize(); else win.maximize(); }
    else if (action === 'close') win.close();
    else if (action === 'quit') { quitting = true; app.quit(); }
    else if (action === 'fullscreen') win.setFullScreen(!win.isFullScreen());
    else if (action === 'windowed' && win.isFullScreen()) win.setFullScreen(false);
  });
  listen('setMiniMode', (mini: boolean) => setMiniMode(mini));
  listen('setThemeBackground', (color: string) => {
    if (/^#[0-9a-f]{6}$/i.test(color)) win?.setBackgroundColor(color);
  });
  listen('setNowPlaying', (info: NowPlayingInfo) => {
    const trayChanged = info.title !== nowPlaying.title || info.playing !== nowPlaying.playing || info.hasTrack !== nowPlaying.hasTrack;
    nowPlaying = info;
    card?.update(info);
    if (!trayChanged) return;
    updateTray();
    updateThumbar();
  });

  alarm = registerAlarm({ handle, listen, send, window: () => win, dataDir: app.getPath('userData'), changed: updateTray });

  cast = setupCast({
    handle, listen, send,
    library: {
      get: (id) => { const track = library.get(id); return track && online.apply(track); },
      allTracks: () => online.applyAll(library.allTracks()),
      artDir: library.artDir,
      transcodeDir: library.transcodeDir,
    },
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv, cwd) => {
    showWindow();
    const files = filesFromArgs(argv, cwd);
    if (files.length) void library.addFiles(files).then((ids) => send('openTracks', ids));
  });

  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', (event) => {
    setHotkeys(false, command);
    online?.flush();
    alarm?.dispose();
    discover?.flush();
    discover?.dispose();
    library?.flush();
    library?.dispose();
    windowState?.flush();
    if (cast?.active) {
      event.preventDefault();
      const patience = new Promise((done) => setTimeout(done, 1500));
      void Promise.race([cast.dispose(), patience]).finally(() => app.exit(0));
    }
  });
  app.on('window-all-closed', () => app.quit());

  void app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    const data = app.getPath('userData');
    library = new Library(data);
    windowState = new JsonStore<WindowState>(path.join(data, 'window.json'), { bounds: null, maximized: false });
    nativeTheme.themeSource = library.settings.theme;
    nativeTheme.on('updated', updateThumbar);
    pendingOpen = filesFromArgs(process.argv, process.cwd());

    handleProtocols(library, path.join(__dirname, '..', 'renderer'));
    online = registerOnline({
      handle, listen, send,
      window: () => win,
      dataDir: data,
      artDir: library.artDir,
      getTrack: (id) => library.get(id),
      allTracks: () => library.allTracks(),
      settings: () => library.settings.online,
    });
    library.keepArt = () => online.keepArtIds();
    library.onAlbumMoves = (moves) => online.moveAlbums(moves);
    library.on('delta', (delta) => send('delta', online.applyDelta(delta)));
    library.on('scan', (status) => send('scan', status));
    library.on('folders', (folders) => send('folders', folders));
    discover = registerDiscover({ handle, listen, send, dataDir: data });
    registerIpc();
    createWindow();
    card = new CornerCard({
      inView: () => Boolean(win && win.isVisible() && !win.isMinimized() && win.isFocused()),
      mini: () => Boolean(miniRestore),
      command,
      open: showWindow,
    });
    card.setMode(library.settings.toast);
    if (library.settings.globalHotkeys) setHotkeys(true, command);

    tray = new Tray(nativeImage.createFromPath(assets('tray.png')));
    tray.on('click', showWindow);
    updateTray();

    library.watch();
    if (library.folders().length) setTimeout(() => void library.scan(false), 1500);
    void trimTranscodeCache(library.transcodeDir);
  });
}
