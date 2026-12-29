const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('sarnixDesktop',Object.freeze({
  platform:process.platform,version:'0.2.0',
  minimize:()=>ipcRenderer.send('window:minimize'),maximize:()=>ipcRenderer.send('window:maximize'),hide:()=>ipcRenderer.send('window:hide'),quit:()=>ipcRenderer.send('window:quit'),
  openUrl:url=>ipcRenderer.invoke('external:open',url),chooseWorkspace:()=>ipcRenderer.invoke('workspace:choose'),
  voiceStart:mode=>ipcRenderer.invoke('voice:start',mode),voiceStop:()=>ipcRenderer.invoke('voice:stop'),
  voiceFlush:()=>ipcRenderer.invoke('voice:flush'),
  speak:text=>ipcRenderer.invoke('voice:speak',text),cancelSpeech:()=>ipcRenderer.invoke('voice:cancel'),
  speechActive:active=>ipcRenderer.invoke('voice:active',active),
  onVoice:handler=>{const listener=(_event,data)=>handler(data);ipcRenderer.on('voice:event',listener);return()=>ipcRenderer.removeListener('voice:event',listener);},
  onShortcut:handler=>{const listener=()=>handler();ipcRenderer.on('voice:shortcut',listener);return()=>ipcRenderer.removeListener('voice:shortcut',listener);}
}));
