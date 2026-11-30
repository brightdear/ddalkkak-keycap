const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('menu', {
  onState: cb => ipcRenderer.on('menu-state', (_e, state) => cb(state)),
  act: action => ipcRenderer.send('menu-act', action),
  size: height => ipcRenderer.send('menu-size', Number(height) || 0),
});
