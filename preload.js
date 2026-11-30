const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('widget', {
  dragStart: () => ipcRenderer.send('drag', true),
  dragEnd: () => ipcRenderer.send('drag', false),
  setClickThrough: on => ipcRenderer.send('click-through', !!on),
  menu: current => ipcRenderer.send('menu', current),
  setLayout: layout => ipcRenderer.send('layout', String(layout)),
  onPick: cb => ipcRenderer.on('pick', (_e, value) => cb(value)),
  onHotkey: cb => ipcRenderer.on('hotkey', (_e, slot, down) => cb(Number(slot) | 0, !!down)),
  onType: cb => ipcRenderer.on('type', (_e, code, down) => cb(Number(code) | 0, !!down)),
  onCapture: cb => ipcRenderer.on('capture', (_e, text, slot) => cb(typeof text === 'string' ? text : null, Number.isInteger(slot) ? slot : null)),
  onLegends: cb => ipcRenderer.on('legends', (_e, names) => cb(Array.isArray(names) ? names.map(String) : [])),
});
