const { contextBridge, ipcRenderer } = require('electron');

const call = (name) => (input) => ipcRenderer.invoke('companion:' + name, input);
const listen = (name) => (callback) => ipcRenderer.on('companion:' + name, (_event, data) => callback(data));

contextBridge.exposeInMainWorld('companion', {
  openCottage: call('open-cottage'), cottageAction: call('cottage-action'), configureZhihu: call('configure-zhihu'), onCottage: listen('cottage'),
  esp32Pair: call('esp32-pair'), esp32Status: call('esp32-status'), bootstrap: call('bootstrap'), mode: call('mode'), drag: call('drag'), inputRegions: call('input-regions'),
  mute: call('mute'), pin: call('pin'), clipWatch: call('clip-watch'), hide: call('hide'), quit: call('quit'),
  connect: call('connect'), disconnect: call('disconnect'), action: call('action'), dialogue: call('dialogue'),
  report: call('report'), openCard: call('open-card'), onEvent: listen('event'), onState: listen('state'), onCommand: listen('command')
});
