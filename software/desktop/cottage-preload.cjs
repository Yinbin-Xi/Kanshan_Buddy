const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kanshanEsp32', {
  status: () => ipcRenderer.invoke('cottage:esp32-status')
});