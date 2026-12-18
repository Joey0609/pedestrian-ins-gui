// Composition root only: domain modules own state, rendering and event handling.
import '../src/imuDataProcessor.js';
import {mountMapLayout} from './map-layout.js';
import {mountDetail} from './device-detail.js';
import { initTheme, mountThemeToggle, onThemeChange } from './theme.js';
import { createDialogs } from './dialogs.js';
import { showNotification } from './notifications.js';
import {createStudio} from './studio.js';
import {createNavigationReset} from './navigation-reset.js';
import {icon} from './studio-icons.js';
import { createTracks } from './tracks.js';
import { createNavigationMode } from './navigation-mode.js';
import { createRecording } from './recording.js';
import { createDevices } from './devices.js';
import { createAppUpdates } from './app-updates.js';
import { createOtaDialog } from './ota-dialog.js';
import { createDiscovery } from './discovery.js';
import { createRuntimeMonitor } from './runtime-monitor.js';
import { bindToolbar } from './toolbar.js';

const electronAPI = window.electronAPI;
initTheme();
// Windows draws its caption buttons over the page (titleBarOverlay), so the
// stylesheet needs to know how much room to reserve in the top bar.
document.documentElement.dataset.platform = (electronAPI && electronAPI.platform) || '';
mountThemeToggle(document.getElementById('btn-theme'));

// Device detail pages are separate documents (src/imupage.html), so the theme
// has to be forwarded to every iframe — on change and whenever one loads.
function broadcastThemeToFrames() {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  document.querySelectorAll('.device-iframe').forEach((frame) => {
    try {
      frame.contentWindow?.postMessage({ type: 'wj-theme', theme }, '*');
    } catch (e) {
      /* the frame may still be navigating */
    }
  });
}
onThemeChange(broadcastThemeToFrames);
document.addEventListener('load', (event) => {
  const target = event.target;
  if (target && target.classList && target.classList.contains('device-iframe')) broadcastThemeToFrames();
}, true);

let devices, discovery;
const dialogs = createDialogs({ onHide: () => discovery.reset() });
mountMapLayout();
const tracks = createTracks();
const navigation = createNavigationMode({ electronAPI, dialogs, showNotification });
const recording = createRecording({ electronAPI, dialogs, showNotification });
const attitude=createStudio({electronAPI, dialogs, showNotification, getDevices:()=>devices});
const reset=createNavigationReset({log:(...args)=>devices.log(...args),electronAPI,attitude,tracks,recording,dialogs,showNotification});
for(const [id,key] of [['sync-view','layers'],['reset-view','undo'],['btn-zero','compass'],['btn-inertial','target'],['btn-ota','upload'],['btn-disconnect','link']]){
 const el=document.getElementById(id);
 if(!el.querySelector('svg'))el.insertAdjacentHTML('afterbegin',icon(key));
}
for(const [id,target] of [['clear-visible','clear-tracks'],['empty-ip','btn-scan-ips'],['empty-serial','btn-scan-serial']]){
 document.getElementById(id).onclick=()=>document.getElementById(target).click();
}
devices = createDevices({ reset, electronAPI, attitude, tracks, recording, navigation, dialogs, showNotification });
tracks.setNameResolver(devices.getDeviceName);
tracks.setTargets(()=>document.getElementById('target-scope').value==='all'?Object.keys(tracks.getCacheData().tracks):devices.targets().map(c=>c.ip));
const updates = createAppUpdates({ electronAPI, dialogs, showNotification });
const ota = createOtaDialog({ devices,recording,electronAPI, getConnections: devices.targets, getTransportTypeById: devices.getTransportTypeById, listConns: devices.listConns, dialogs, showNotification });
discovery = createDiscovery({ devices,electronAPI, listConns: devices.listConns, dialogs, showNotification });
const monitor = createRuntimeMonitor({
  getModelCache: attitude.getModelCache,
  getCaches: () => ({ ...tracks.getCacheData(), ...recording.getCacheData(), ...discovery.getCacheData(), connections: devices.getConnections() }),
});

// Register once, after every dependency has been constructed. No module has
// import-time timers, DOM listeners, IPC subscriptions or hardware operations.
document.addEventListener('load',event=>{
 const frame=event.target;
 if(frame.classList?.contains('device-iframe'))mountDetail(frame,frame.dataset.ip,{tracks,studio:attitude,ota,devices,recording,dialogs,electronAPI,showNotification,rename:devices.showRenameModal});
},true);
monitor.start();
devices.bindFrameMessages();
updates.start();
discovery.start();
bindToolbar({ reset, electronAPI, devices, recording, ota, dialogs, showNotification });
devices.start();
ota.start();
tracks.initialize();
navigation.initialize();
devices.startPolling();
