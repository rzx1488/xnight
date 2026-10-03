'use strict';

/**
 * XNight desktop shell (Electron).
 *
 * A native window that loads https://xnight.online — no browser chrome, no
 * address bar. Microphone/camera are granted so calls and voice messages work.
 * Auto-update is served from the site itself (https://xnight.online/desktop via
 * the generic electron-updater feed): the app checks on launch and hourly,
 * downloads a new version in the background and installs it on quit, or right
 * away if the user agrees.
 */
const { app, BrowserWindow, shell, dialog, session } = require('electron');
const path = require('path');
const { autoUpdater } = require('electron-updater');

const SITE = 'https://xnight.online';
let win = null;

// One running copy; a second launch focuses the existing window.
if (!app.requestSingleInstanceLock()) { app.quit(); }

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 360,
    minHeight: 540,
    backgroundColor: '#050406',
    autoHideMenuBar: true,
    title: 'XNight',
    icon: path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  });

  win.loadURL(SITE);

  // Links to other sites open in the user's real browser, not inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(SITE)) { shell.openExternal(url); return { action: 'deny' }; }
    return { action: 'allow' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(SITE) && !url.startsWith('about:')) { e.preventDefault(); shell.openExternal(url); }
  });
}

// Grant microphone and camera to the site so voice messages and calls work.
function wireMediaPermissions() {
  const allowed = new Set(['media', 'audioCapture', 'videoCapture', 'notifications', 'clipboard-read', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
    cb(allowed.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin) => origin === SITE && allowed.has(permission));
}

// -------------------------------------------------------------- auto-update
function setupUpdates() {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-downloaded', async (info) => {
    const res = await dialog.showMessageBox(win, {
      type: 'info',
      buttons: ['Перезапустить сейчас', 'Позже'],
      defaultId: 0,
      cancelId: 1,
      title: 'Обновление XNight',
      message: `Доступна новая версия ${info.version}`,
      detail: 'Она уже загружена. Перезапустить приложение, чтобы обновиться?',
    });
    if (res.response === 0) autoUpdater.quitAndInstall();
  });
  autoUpdater.on('error', (err) => { console.error('updater:', err == null ? 'unknown' : err.message); });

  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  check();
  setInterval(check, 60 * 60 * 1000); // hourly
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(() => {
  wireMediaPermissions();
  createWindow();
  setupUpdates();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
