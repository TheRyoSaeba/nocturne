import path from 'node:path';
import { BrowserWindow, ipcMain, screen } from 'electron';
import type { CardState, NowPlayingInfo, PlayerCommand, ToastMode } from '../shared/types';

const WIDTH = 372;
const HEIGHT = 120;

interface Host {
  inView(): boolean;
  mini(): boolean;
  command(command: PlayerCommand): void;
  open(): void;
}

const IDLE: NowPlayingInfo = {
  title: '', artist: '', playing: false, hasTrack: false, trackId: '', artId: null, position: 0, duration: 0, rate: 1,
};

export class CornerCard {
  private win: BrowserWindow | null = null;
  private info = IDLE;
  private receivedAt = 0;
  private mode: ToastMode = 'off';
  private hideTimer: NodeJS.Timeout | null = null;
  private fadeTimer: NodeJS.Timeout | null = null;
  private dismissed = '';
  private hovered = false;
  private shown = false;
  private linger = 0;

  constructor(private readonly host: Host) {
    const mine = (sender: Electron.WebContents) => Boolean(this.win && sender === this.win.webContents);
    ipcMain.on('card:command', (event, command: PlayerCommand) => {
      if (mine(event.sender) && ['toggle', 'next', 'prev'].includes(command)) this.host.command(command);
    });
    ipcMain.on('card:open', (event) => {
      if (!mine(event.sender)) return;
      this.host.open();
      if (this.mode === 'change') this.hide();
    });
    ipcMain.on('card:dismiss', (event) => {
      if (!mine(event.sender)) return;
      this.dismissed = this.info.trackId;
      this.hide();
    });
    ipcMain.on('card:hover', (event, hovered: boolean) => {
      if (!mine(event.sender)) return;
      this.hovered = hovered;
      this.arm();
    });
  }

  setMode(mode: ToastMode): void {
    if (mode === this.mode) return;
    const first = this.mode === 'off' && !this.receivedAt;
    this.mode = mode;
    if (mode === 'off') this.destroy();
    else if (!first && this.info.hasTrack) this.show(mode === 'change' || !this.info.playing ? 5000 : 0);
  }

  update(info: NowPlayingInfo): void {
    const before = this.info;
    this.info = info;
    this.receivedAt = Date.now();
    if (info.trackId !== before.trackId) this.dismissed = '';
    if (this.mode === 'off') return;
    if (!info.hasTrack || this.host.mini()) return this.hide();

    if (this.mode === 'change') {
      const started = info.playing && info.trackId !== before.trackId;
      if (started && !this.host.inView()) this.show(6000);
      else this.push();
      return;
    }
    if (this.dismissed === info.trackId) return;
    if (info.playing) this.show(0);
    else if (this.shown && before.playing) this.show(6000);
    else this.push();
  }

  mainFocused(): void {
    if (this.mode === 'change') this.hide();
  }

  destroy(): void {
    this.clearTimers();
    this.shown = false;
    this.win?.destroy();
    this.win = null;
  }

  private clearTimers(): void {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    if (this.fadeTimer) clearTimeout(this.fadeTimer);
    this.hideTimer = this.fadeTimer = null;
  }

  private create(): BrowserWindow {
    const win = new BrowserWindow({
      width: WIDTH,
      height: HEIGHT,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      alwaysOnTop: true,
      show: false,
      hasShadow: false,
      title: 'Nocturne — now playing',
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'cardPreload.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.webContents.on('did-finish-load', () => this.push());
    win.on('closed', () => { this.win = null; this.shown = false; });
    void win.loadURL('app://bundle/card.html');
    return win;
  }

  private show(forMs: number): void {
    this.clearTimers();
    this.win ??= this.create();
    this.linger = forMs;
    const { workArea } = screen.getPrimaryDisplay();
    this.win.setBounds({
      x: workArea.x + workArea.width - WIDTH - 4,
      y: workArea.y + workArea.height - HEIGHT - 4,
      width: WIDTH,
      height: HEIGHT,
    });
    this.shown = true;
    this.win.showInactive();
    this.push();
    this.arm();
  }

  private arm(): void {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = null;
    if (this.shown && this.linger && !this.hovered) this.hideTimer = setTimeout(() => this.hide(), this.linger);
  }

  private hide(): void {
    this.clearTimers();
    if (!this.shown) return;
    this.shown = false;
    this.push();
    this.fadeTimer = setTimeout(() => this.win?.hide(), 260);
  }

  private push(): void {
    if (!this.win || this.win.isDestroyed()) return;
    const elapsed = this.info.playing ? ((Date.now() - this.receivedAt) / 1000) * this.info.rate : 0;
    const state: CardState = { ...this.info, position: this.info.position + elapsed, visible: this.shown };
    this.win.webContents.send('card', state);
  }
}
