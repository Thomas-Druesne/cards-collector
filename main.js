// Card Collector — application de bureau (Electron).
// Le serveur local et la reconnaissance vocale tournent dans ce processus, sans navigateur.
const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
const path = require('path');

if (!app.requestSingleInstanceLock()) app.quit();
app.setName('Card Collector');
app.setAppUserModelId('CardCollector.Desktop');

process.env.PORT = process.env.PORT || '5177';
const server = require('./server.js');
const speech = require('./speech.js');

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1480, height: 920, minWidth: 1024, minHeight: 680,
    backgroundColor: '#0a0d10', show: false, title: 'Card Collector',
    icon: path.join(__dirname, 'public', 'assets', 'app.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0a0d10', symbolColor: '#d9d4c7', height: 40 },
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => win.show());
  // liens externes éventuels : navigateur système, jamais dans la fenêtre de l'app
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  const load = () => win.loadURL(`http://127.0.0.1:${process.env.PORT}/`);
  if (server.listening) load(); else server.once('listening', load);
  // port déjà pris (ancienne instance du serveur) : on s'y connecte quand même
  server.once('error', (e) => { if (e.code === 'EADDRINUSE') load(); else throw e; });
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => {
  // micro autorisé pour notre propre page uniquement
  const local = (url) => url.startsWith(`http://127.0.0.1:${process.env.PORT}`);
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(perm === 'media' && local(wc.getURL())));
  session.defaultSession.setPermissionCheckHandler((wc, perm, origin) => perm === 'media' && local(origin || ''));
  createWindow();
});
app.on('window-all-closed', () => app.quit());

ipcMain.handle('speech:warmup', () => speech.load((p) => win && win.webContents.send('speech:progress', p)).then(() => true));
ipcMain.handle('speech:transcribe', (e, audio, game) => speech.transcribe(audio, game));
ipcMain.on('theme', (e, t) => {
  if (win && win.setTitleBarOverlay) win.setTitleBarOverlay({ color: t.bg, symbolColor: t.fg });
});
