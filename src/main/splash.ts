import { BrowserWindow, screen } from 'electron';

const MINIMUM = 2300;
const FADE = 420;
const SIZE = 440;

export function showSplash(main: BrowserWindow, reveal: () => void): void {
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const splash = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    x: Math.round(workArea.x + (workArea.width - SIZE) / 2),
    y: Math.round(workArea.y + (workArea.height - SIZE) / 2),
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
    hasShadow: false,
    show: false,
    title: 'Nocturne',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  splash.setIgnoreMouseEvents(true);

  let shownAt = 0;
  let ready = false;
  let done = false;
  const finish = () => {
    if (done || !ready || !shownAt) return;
    done = true;
    setTimeout(() => {
      reveal();
      if (splash.isDestroyed()) return;
      void splash.webContents.executeJavaScript("document.body.classList.add('leave')").catch(() => {});
      setTimeout(() => { if (!splash.isDestroyed()) splash.destroy(); }, FADE);
    }, Math.max(0, MINIMUM - (Date.now() - shownAt)));
  };

  splash.once('ready-to-show', () => {
    splash.showInactive();
    shownAt = Date.now();
    finish();
  });
  main.once('ready-to-show', () => {
    ready = true;
    finish();
  });
  splash.webContents.once('did-fail-load', () => { shownAt = 1; finish(); });
  main.once('closed', () => { if (!splash.isDestroyed()) splash.destroy(); });
  void splash.loadURL('app://bundle/splash.html');
}
