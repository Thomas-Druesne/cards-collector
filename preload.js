const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  warmup: () => ipcRenderer.invoke('speech:warmup'),
  transcribe: (audio, game) => ipcRenderer.invoke('speech:transcribe', audio, game),
  onProgress: (cb) => ipcRenderer.on('speech:progress', (e, p) => cb(p)),
  setTheme: (t) => ipcRenderer.send('theme', t),
});
