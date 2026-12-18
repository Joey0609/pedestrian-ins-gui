import {createHealth} from './device-health.js';
import { isIPv4Address, escapeHtml } from './utils.js';
import { modalCloseButton } from './dialogs.js';

export function createDevices({ reset, electronAPI, attitude, tracks, recording, navigation, dialogs, showNotification }) {
const health=createHealth(),listeners=new Set();
function subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn)}

let connections = [];
let currentPage = 'attitude';
const NAME_KEY = 'wj.deviceNames';
let deviceNames = {};
try { deviceNames = JSON.parse(localStorage.getItem(NAME_KEY) || '{}') || {}; } catch (_) { deviceNames = {}; }
function getDeviceName(ip) { return deviceNames[ip] || ip; }
function showRenameModal(ip) {
  dialogs.show(`<div class="modal-heading"><h3>设备命名</h3>${modalCloseButton('closeRename')}</div>
    <p>设备地址：${escapeHtml(ip)}</p><input id="deviceNameInput" maxlength="64" placeholder="默认使用设备地址" style="width:100%;box-sizing:border-box" />
    <div style="display:flex;gap:8px;margin-top:16px"><button id="saveDeviceName" class="primary">保存名称</button><button id="resetDeviceName" class="secondary">恢复默认</button></div>`);
  const input = dialogs.content.querySelector('#deviceNameInput');
  input.value = deviceNames[ip] || '';
  const apply = (name) => {
    const trimmed = name.trim();
    if (trimmed) deviceNames[ip] = trimmed; else delete deviceNames[ip];
    localStorage.setItem(NAME_KEY, JSON.stringify(deviceNames));
    const conn = connections.find(c => c.ip === ip);
    if (conn) conn.name = getDeviceName(ip);
    const tab = [...document.querySelectorAll('.device-tab')].find(t => t.dataset.ip === ip);
    if (tab) tab.querySelector('.device-label').textContent = getDeviceName(ip);
    attitude.layoutGrid(true);
    tracks.refreshNames();
    dialogs.hide();
  };
  dialogs.content.querySelector('#closeRename').addEventListener('click', dialogs.hide);
  dialogs.content.querySelector('#saveDeviceName').addEventListener('click', () => apply(input.value));
  dialogs.content.querySelector('#resetDeviceName').addEventListener('click', () => apply(''));
  input.addEventListener('keydown', e => { if (e.key === 'Enter') apply(input.value); });
  input.focus();
}

function getTransportTypeById(id) {
  const conn = connections.find((c) => c.ip === id);
  if (conn && conn.type) return conn.type;
  return isIPv4Address(id) ? 'ws' : 'serial';
}

// ---------------- Tab Slider Animation ----------------
function updateTabSlider() {
  const container = document.querySelector('.tab-container');
  const slider = document.querySelector('.tab-slider');
  const activeTab = container?.querySelector('.page-tab.active, .device-tab.active');
  
  if (!container || !slider || !activeTab) return;
  
  const containerRect = container.getBoundingClientRect();
  const tabRect = activeTab.getBoundingClientRect();
  
  slider.style.left = (tabRect.left - containerRect.left) + 'px';
  slider.style.top = (tabRect.top - containerRect.top) + 'px';
  slider.style.width = tabRect.width + 'px';
  slider.style.height = tabRect.height + 'px';
}

function showDisconnectModal() {
  const connections=attitude.targets();
  if(!connections.length)return showNotification("请选择在线设备","warning");
  const html = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
      <h3 style="margin:0">断开设备连接</h3>
      ${modalCloseButton('closeDisconnectX')}
    </div>
    <div id="device-list" style="max-height:300px;overflow-y:auto">
      ${connections.map(conn => `
        <div class="device-disconnect-item" data-ip="${escapeHtml(conn.ip)}" style="display:flex;align-items:center;justify-content:space-between;padding:12px;margin-bottom:8px;background:var(--bg-main);border-radius:8px;cursor:pointer;transition:all 0.2s">
          <div style="display:flex;align-items:center;gap:10px">
            <div style="width:10px;height:10px;background:var(--success);border-radius:50%"></div>
            <span style="font-weight:500">${escapeHtml(getDeviceName(conn.ip))} <small>(${escapeHtml(conn.ip)})</small></span>
          </div>
          <button class="rename-single secondary" data-ip="${escapeHtml(conn.ip)}" style="padding:6px 12px;font-size:12px">命名</button>
          <button class="disconnect-single danger" data-ip="${escapeHtml(conn.ip)}" style="padding:6px 12px;font-size:12px">断开</button>
        </div>
      `).join('')}
    </div>
    <div style="display:flex;gap:8px;margin-top:16px">
      <button id="disconnect-all" class="danger" style="flex:1">断开列表设备</button>
      <button id="close-disconnect" class="secondary" style="flex:1">取消</button>
    </div>
  `;
  dialogs.show(html);
  
  // Close button
  dialogs.content.querySelector('#closeDisconnectX').addEventListener('click', dialogs.hide);
  dialogs.content.querySelector('#close-disconnect').addEventListener('click', dialogs.hide);
  dialogs.content.querySelectorAll('.rename-single').forEach(btn => btn.addEventListener('click', e => {
    e.stopPropagation(); showRenameModal(btn.dataset.ip);
  }));
  
  // Disconnect single device
  dialogs.content.querySelectorAll('.disconnect-single').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const ip = btn.dataset.ip;
      await disconnectDevice(ip);
      // Refresh modal
      if (attitude.targets().length > 0) {
        showDisconnectModal();
      } else {
        dialogs.hide();
      }
    });
  });
  
  // Disconnect all
  dialogs.content.querySelector('#disconnect-all').addEventListener('click', async () => {
    const ips = [...connections.map(c => c.ip)];
    for (const ip of ips) {
      await disconnectDevice(ip);
    }
    dialogs.hide();
    showNotification('已断开列表设备', 'success');
  });
}

async function disconnectDevice(ip) {
  try {
    await electronAPI.disconnectWS({ ip });
    
    // Remove from connections array
    const idx = connections.findIndex(c => c.ip === ip);
    if (idx >= 0) {
      connections.splice(idx, 1);
    }
    
    // Clean up 3D renderer for this device
    reset.disconnect(ip);health.disconnect(ip);
    
    // Remove from tracks
    tracks.removeDevice(ip);
    
    // Remove device tab
    const deviceTab = document.querySelector(`.device-tab[data-ip="${ip}"]`);
    if (deviceTab) {
      deviceTab.remove();
    }
    
    // Remove device page (iframe)
    removeDevicePage(ip);
    
    // If current page is this device, switch to attitude
    if (currentPage === ip) {
      switchToPage('attitude');
    } else {
      updateTabSlider();
    }
    
    // Update connection count
    updateConnectionCount();
    
    // Rebuild grid
    attitude.layoutGrid(true);
    
    showNotification(`已断开 ${ip}`, 'success');
  } catch (e) {
    console.error('Disconnect error:', e);
    showNotification(`断开 ${ip} 失败`, 'error');
  }
}

function isConnectionOpen(conn) {
  return !!conn && conn.state === 'open';
}

function syncDeviceConnection(ip) {
  const conn = connections.find(item => item.ip === ip);
  const connected = isConnectionOpen(conn);
  const tab = [...document.querySelectorAll('.device-tab')].find(item => item.dataset.ip === ip);
  if (tab) {
    tab.classList.toggle('is-disconnected', !connected);
    tab.dataset.connected = String(connected);
    tab.setAttribute('aria-label', `${getDeviceName(ip)}，${ip}，${connected ? '已连接' : '未连接'}`);
    const dot = tab.querySelector('.status-dot');
    if (dot) dot.title = connected ? '已连接' : '未连接';
  }
  const iframe = [...document.querySelectorAll('.device-iframe')].find(item => item.dataset.ip === ip);
  const transport = conn?.type || getTransportTypeById(ip);
  iframe?.contentWindow?.postMessage({ type: 'imu-connection-state', ip, connected, transport }, '*');
}

function updateConnectionCount() {
  const countEl = document.getElementById('connection-count');
  if (countEl) {
    countEl.textContent = `${connections.length} 台设备`;
  }
}

function switchToPage(page) {
  const prevPage = currentPage;

  // Reclaim memory: when leaving a device detail page, destroy its iframe page.
  if (prevPage && prevPage !== page && prevPage !== 'attitude' && prevPage !== 'track' && prevPage !== 'navigation') {
    removeDevicePage(prevPage);
  }

  currentPage = page;
  const scope=document.getElementById('target-scope');
  const globalPages=['attitude','track','navigation'];
  if(!globalPages.includes(page)){
    if(globalPages.includes(prevPage))scope.dataset.previous=scope.value;
    scope.value='current'
  }else if(!globalPages.includes(prevPage)){
    scope.value=scope.dataset.previous||'all'
  }
  
  // Update page-tab active states
  document.querySelectorAll('.page-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.page === page);
  });
  
  // Update device-tab active states
  document.querySelectorAll('.device-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.ip === page);
  });
  
  // Show/hide pages
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.device-page').forEach(p => p.classList.remove('active'));
  
  if (page === 'attitude') {
    document.getElementById('page-device-attitude').classList.add('active');
  } else if (page === 'track') {
    document.getElementById('page-device-track').classList.add('active');
  } else if (page === 'navigation') {
    document.getElementById('page-navigation').classList.add('active');
    navigation.resize();
  } else {
    // Device-specific page - show imupage iframe
    showDevicePage(page);
  }
  
  updateTabSlider();
  if (page === 'attitude') {
    attitude.layoutGrid(true);
  }
}

// Create and show device detail page with embedded imupage
function showDevicePage(ip) {
  const container = document.getElementById('device-pages-container');
  if (!container) return;
  // Check if page already exists
  let devicePage = container.querySelector(`[data-device-ip="${ip}"]`);
  
  if (!devicePage) {
    // Create new device page
    devicePage = document.createElement('div');
    devicePage.className = 'device-page';
    devicePage.dataset.deviceIp = ip;
    devicePage.innerHTML = `
      <div class="device-page-content">
        <iframe class="device-iframe" data-ip="${ip}" src="../src/imupage.html" sandbox="allow-scripts allow-same-origin allow-forms"></iframe>
      </div>
    `;
    container.appendChild(devicePage);
    const iframe = devicePage.querySelector('.device-iframe');
    iframe.addEventListener('load', () => {
      const connected = isConnectionOpen(connections.find(conn => conn.ip === ip));
      const transport = getTransportTypeById(ip);
      iframe.contentWindow.postMessage({ type: 'imu-device-context', ip, connected, transport }, '*');
      syncDeviceConnection(ip);
    });
  }
  
  // Show this device page
  devicePage.classList.add('active');
}

// Remove device page when disconnecting
function removeDevicePage(ip) {
  const container = document.getElementById('device-pages-container');
  if (!container) return;
  
  const devicePage = container.querySelector(`[data-device-ip="${ip}"]`);
  if (devicePage) {
    devicePage.remove();
  }
}

function addDeviceTab(ip, type = null) {
  const deviceTabs = document.getElementById('device-tabs');
  if (!deviceTabs) return;
  
  // Check if tab already exists
  if (deviceTabs.querySelector(`[data-ip="${ip}"]`)) return;
  const transport = type || getTransportTypeById(ip);
  const tag = transport === 'serial' ? '串口' : 'IP';
  
  const tab = document.createElement('button');
  tab.className = 'device-tab animate-slide-in';
  tab.dataset.ip = ip;
  tab.innerHTML = `
    <span class="status-dot"></span>
    <span class="device-label"></span>
    <span class="device-transport-tag">${tag}</span>
    <span class="close-btn" title="断开连接">×</span>
  `;
  tab.querySelector('.device-label').textContent = getDeviceName(ip);
  tab.title = '右键可命名设备';
  tab.addEventListener('contextmenu', e => { e.preventDefault(); showRenameModal(ip); });
  
  tab.addEventListener('click', (e) => {
    if (e.target.classList.contains('close-btn')) {
      e.stopPropagation();
      disconnectDevice(ip);
      return;
    }
    switchToPage(ip);
  });
  
  deviceTabs.appendChild(tab);
  syncDeviceConnection(ip);
}

// ---------------- connection / render grid ----------------
let oldLength = 0;
async function listConns() {
  const list = await electronAPI.listConnections();
  for (const c of connections) if (!(list||[]).some(n=>n.ip===c.ip&&n.state==='open')) {reset.disconnect(c.ip);health.disconnect(c.ip)}
  connections = (list || []).map((c) => ({ ...c, name: getDeviceName(c.ip), type: c.type || getTransportTypeById(c.ip) }));

  const tabsRoot = document.getElementById('device-tabs');
  if (tabsRoot) {
    tabsRoot.querySelectorAll('.device-tab').forEach((tab) => {
      const ip = tab.dataset.ip;
      if (!connections.some((c) => c.ip === ip)) {
        tab.remove();
        removeDevicePage(ip);
      }
    });
    connections.forEach((conn) => {
      if (!tabsRoot.querySelector(`[data-ip="${conn.ip}"]`)) {
        addDeviceTab(conn.ip, conn.type);
      }
      syncDeviceConnection(conn.ip);
    });
  }

  if (currentPage !== 'attitude' && currentPage !== 'track' && currentPage !== 'navigation' && !connections.some(conn => conn.ip === currentPage)) {
    switchToPage('attitude');
  } else {
    updateTabSlider();
  }
  updateConnectionCount();
  if (oldLength !== connections.length) {
    oldLength = connections.length;
    attitude.layoutGrid(true);
  } else {
    oldLength = connections.length;
    attitude.layoutGrid(false);
  }
}

function bindFrameMessages() {
window.addEventListener('message', (event) => {
  // 地图在独立页面中运行，只有当前设备详情页可发送设备命令。
  if(![...document.querySelectorAll('.device-iframe')].some(f=>f.contentWindow===event.source&&f.dataset.ip===currentPage))return;
  if(event.data?.type==='navigation-reset'){
    const frame=[...document.querySelectorAll('.device-iframe')].find(f=>f.contentWindow===event.source&&f.dataset.ip===currentPage);
    if(frame)reset.request(event.data.positionOnly===true,currentPage);
    return;
  }
  if (event.data && event.data.type === 'imu-command') {
    const command = event.data.command;
    console.log('Received command from iframe:', command);
    
    // Find which device's iframe sent the command
    // Check currentPage to see if we're on a device-specific page
    if (currentPage !== 'attitude' && currentPage !== 'track' && currentPage !== 'navigation') {
      // currentPage is an IP address
      const targetIp = currentPage;
      console.log(`Sending command to specific device: ${targetIp}`, command);
      electronAPI.sendWSCommand({ ip: targetIp, cmd: command });
    } else {
      // Fallback: broadcast to all devices (shouldn't happen with iframe)
      console.log('Broadcasting command to all devices:', command);
      electronAPI.broadcastCmd(command);
    }
  }
  if (event.data && event.data.type === 'imu-confirm-reset-request') {
    const frame = [...document.querySelectorAll('.device-iframe')].find(item => item.contentWindow === event.source && item.dataset.ip === currentPage);
    const sensor = Number(event.data.sensor);
    if (!frame || sensor !== 0) return;
    const requestId = event.data.requestId;
    dialogs.showConfirmation('重置标定参数', `确定将传感器 ${sensor} 的标定参数重置为默认值吗？`, '重置', (confirmed) => {
      event.source?.postMessage({ type: 'imu-confirm-reset-response', requestId, confirmed }, '*');
    });
  }
  if (event.data && event.data.type === 'imu-calibration-request') {
    if (currentPage === 'attitude' || currentPage === 'track' || currentPage === 'navigation') return;
    electronAPI.imuCalibrationRequest({ ...event.data.request, ip: currentPage })
      .then((result) => event.source.postMessage({
        type: 'imu-calibration-response', requestId: event.data.requestId, result,
      }, '*'))
      .catch((error) => event.source.postMessage({
        type: 'imu-calibration-response', requestId: event.data.requestId, result: { ok: false, error: error.message },
      }, '*'));
  }
});
}

function start() {
setTimeout(updateTabSlider, 100);
window.addEventListener('resize', updateTabSlider);
// Device labels (including the hover close control) can resize or shift the active tab.
if (window.ResizeObserver) {
  const observer = new window.ResizeObserver(updateTabSlider);
  const container = document.querySelector('.tab-container');
  const deviceTabs = document.getElementById('device-tabs');
  if (container) observer.observe(container);
  if (deviceTabs) observer.observe(deviceTabs);
}
document.querySelectorAll('.page-tab').forEach(btn => {
  btn.addEventListener('click', () => {
    const page = btn.dataset.page;
    switchToPage(page);
  });
});
electronAPI.onWSMessage((msg) => {
  // msg: { ip, msg }
  // find connection and attach lastMsg so UI grid updates
  const idx = connections.findIndex(c => c.ip === msg.ip);
  let isNew = false;
  const sourceType = msg.source || getTransportTypeById(msg.ip);
  if (idx >= 0) {
    connections[idx].state="open";
    connections[idx].lastMsg = msg.msg;
    if (!connections[idx].type) connections[idx].type = sourceType;
  } else {
    // push if not present
    connections.push({ ip: msg.ip, name: getDeviceName(msg.ip), state: 'open', lastMsg: msg.msg, connSettings: msg.connSettings || null, type: sourceType });
    isNew = true;
    // Add device tab for new connection
    addDeviceTab(msg.ip, sourceType);
    updateConnectionCount();
  }
  // if IMU normal data, push to connection and will be used for attitude rendering
  let ip = msg.ip;
  let data = msg.msg;

  
  if (data && typeof data.data === 'string' && Number(data.ts) > 4) {
    const decoded = window.IMUDataProcessor.decodeIMUData(data);
    if (decoded) Object.assign(data, decoded);
  }

  if (isNew || !attitude.online.get(ip)) attitude.layoutGrid(true);
  if(data.timestamp!=null||typeof data.data==='string'&&Number(data.ts)>4)health.observe(ip,data,msg.hostReceivedAtMs,attitude.samples.get(ip)?.refresh_hz);
  attitude.ingest(ip,data);
  if([0,1,2].includes(data.ts))for(const fn of listeners)fn(ip,data);
  const allowPosition=reset.accept(ip,data);
  // Record data if recording is active
  if (recording.isRecording() && data.timestamp) {
    data.deviceHz=attitude.samples.get(ip)?.refresh_hz;
    recording.recordIMUData(ip, data, msg.hostReceivedAtMs);
  }
  
  // Forward data to device page iframe if exists
  const deviceIframe = document.querySelector(`.device-iframe[data-ip="${ip}"]`);
  if (deviceIframe && deviceIframe.contentWindow) {
    if([0,1,2].includes(data.ts))deviceIframe.receiveSettings?.(data);
    deviceIframe.pushSample?.(data);
    try {
      deviceIframe.contentWindow.postMessage({
        type: 'imu-data',
        ip: ip,
        transport: sourceType,
        data: data
      }, '*');
    } catch (e) {
      console.warn('Failed to post message to iframe:', e);
    }
  }
  
  if (allowPosition && attitude.samples.get(ip)?.ins_enabled!==false) tracks.recordPosition(ip,data);
  
});
}

function startPolling() {
setInterval(listConns, 1000);
}

return { writing:new Set(),subscribe,log:health.log,diagnostics:health.diagnostics,settingsFor:ip=>attitude.samples.get(ip),targets:attitude.targets,showRenameModal, bindFrameMessages, start, startPolling, listConns, disconnectDevice, showDisconnectModal, getDeviceName, getTransportTypeById, switchToPage, getConnections: () => connections, getCurrentPage: () => currentPage };
}
