import { modalCloseButton } from './dialogs.js';
import { escapeHtml } from './utils.js';

export function createRecording({ electronAPI, dialogs, showNotification }) {
let recording = false;
// Recording data storage
let recordingData = {}; // { ip: { sensorIndex: [rows...] } }
let recordingCount = 0;
let recordingStartTime = null;
let selectedIps = new Set();
let selectedGroups = new Set();
let recordingFolder = '';
let recordedNames = {};
const FOLDER_KEY = 'wj.recordingFolder';
const FIELD_GROUPS = [
  ['raw_accel', '加速度（已补偿）'], ['raw_gyro', '角速度（已补偿）'], ['quat', '四元数'],
  ['rotation_matrix', '旋转矩阵'], ['eular', '欧拉角'], ['linear_accel', '线性加速度'],
  ['earth_accel', '地球坐标加速度'], ['kf_accel', '滤波加速度'],
  ['kf_velocity', '滤波速度'], ['displacement', '位移'],
  ['raw_temp', '温度'], ['stationary', '静止状态'],
  ['magnetic_field', '磁场'], ['baro', '气压温度'], ['ready', '外设就绪状态'],
  ['estimated_floor', '楼层估计'],
];
const FIELD_PREFIX = {
  raw_temp: ['raw_temp'], stationary: ['stationary'], baro: ['baro_'],
  eular: ['roll', 'pitch', 'yaw'],
  ready: ['lis2mdl_ready', 'bmp390l_ready', 'bmp580_ready'],
  estimated_floor: ['estimated_floor'],
};
function groupForField(field) {
  for (const [key] of FIELD_GROUPS) {
    if ((FIELD_PREFIX[key] || [`${key}_`]).some(prefix => field === prefix || field.startsWith(prefix))) return key;
  }
  return null;
}

// IMU sensor configuration
const BMI088_NUM = 4; // 0..3 actual sensors, 4 is combined/average
const ALL_SENSORS_SLOTS = 1; // all_sensors firmware carries a single IMU

// The number of sensor columns depends on the device family: the 4-IMU board
// records 4 sensors plus the averaged slot, the all_sensors board records one.
function sensorSlotsFor(data) {
  const count = Number(data && data.sensorCount);
  if (Number.isFinite(count) && count > 0) return count;
  if (data && data.protocolFamily === 'all_sensors') return ALL_SENSORS_SLOTS;
  return BMI088_NUM + 1;
}

function startRecording({ ips, groups, folder, names }) {
  recording = true;
  selectedIps = new Set(ips);
  selectedGroups = new Set(groups);
  recordingFolder = folder || '';
  recordedNames = { ...names };
  recordingData = {};
  recordingCount = 0;
  recordingStartTime = new Date();
  
  const btn = document.getElementById('btn-record');
  const dot = btn?.querySelector('.record-dot');
  const textEl = btn?.querySelector('.record-text');
  btn?.classList.add('recording');
  if (dot) dot.hidden = false;
  if (textEl) textEl.textContent = '0 条';
  
  showNotification(`开始录制 ${selectedIps.size} 台设备`, 'success');
}

function showSetup(devices) {
  const connections = devices.getConnections();
  if (!connections.length) { showNotification('请先连接设备', 'warning'); return; }
  let folder = localStorage.getItem(FOLDER_KEY) || '';
  dialogs.show(`<div class="modal-heading"><h3>多设备录制设置</h3>${modalCloseButton('closeRecordSetup')}</div>
    <p>选择本次录制的设备和数据类型；默认全选。每帧均附上位机接收时间戳。</p>
    <strong>设备</strong><div id="recordDevices" style="max-height:130px;overflow:auto;margin:8px 0 14px">
      ${connections.map(c => `<label style="display:block;margin:5px 0"><input type="checkbox" data-ip="${escapeHtml(c.ip)}" checked> ${escapeHtml(devices.getDeviceName(c.ip))} <small>(${escapeHtml(c.ip)})</small></label>`).join('')}
    </div><strong>数据类型</strong><div id="recordGroups" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;max-height:190px;overflow:auto;margin:8px 0 14px">
      ${FIELD_GROUPS.map(([key,label]) => `<label><input type="checkbox" data-group="${key}" checked> ${label}</label>`).join('')}
    </div><strong>保存文件夹</strong><div style="display:flex;gap:8px;margin:8px 0 16px"><input id="recordFolder" readonly style="flex:1;min-width:0" placeholder="默认 dataLogger 文件夹"><button id="chooseRecordFolder" class="secondary">选择</button></div>
    <div style="display:flex;gap:8px"><button id="startConfiguredRecord" class="primary" style="flex:1">开始录制</button><button id="cancelRecordSetup" class="secondary">取消</button></div>`);
  const root = dialogs.content;
  const folderInput = root.querySelector('#recordFolder');
  folderInput.value = folder;
  root.querySelector('#chooseRecordFolder').addEventListener('click', async () => {
    const chosen = await electronAPI.selectRecordingFolder(folder);
    if (chosen) { folder = chosen; folderInput.value = chosen; }
  });
  root.querySelector('#startConfiguredRecord').addEventListener('click', () => {
    const ips = [...root.querySelectorAll('#recordDevices input:checked')].map(el => el.dataset.ip);
    const groups = [...root.querySelectorAll('#recordGroups input:checked')].map(el => el.dataset.group);
    if (!ips.length || !groups.length) { showNotification('至少选择一台设备和一种数据类型', 'warning'); return; }
    const names = Object.fromEntries(ips.map(ip => [ip, devices.getDeviceName(ip)]));
    localStorage.setItem(FOLDER_KEY, folder);
    dialogs.hide();
    startRecording({ ips, groups, folder, names });
  });
  root.querySelector('#closeRecordSetup').addEventListener('click', dialogs.hide);
  root.querySelector('#cancelRecordSetup').addEventListener('click', dialogs.hide);
}

function updateRecordingCount() {
  if (!recording) return;
  const btn = document.getElementById('btn-record');
  const textEl = btn?.querySelector('.record-text');
  if (textEl) {
    textEl.textContent = `${recordingCount} 条`;
  }
}

function recordIMUData(ip, data, hostReceivedAtMs) {
  if (!recording || !data || !selectedIps.has(ip)) return;
  const slots = sensorSlotsFor(data);
  const receivedMs = Number.isFinite(hostReceivedAtMs) ? hostReceivedAtMs : Date.now();
  const receivedIso = new Date(receivedMs).toISOString();

  // Initialize storage for this IP if not exists
  if (!recordingData[ip]) {
    recordingData[ip] = {};
    for (let s = 0; s < slots; s++) {
      recordingData[ip][s] = [];
    }
  }

  // For each sensor, create a row
  for (let s = 0; s < slots; s++) {
    const row = {
      device_id: ip,
      device_name: recordedNames[ip] || ip,
      protocol_family: data.protocolFamily || data.protocol || '',
      packet_type: data.packetType ?? data.type ?? '',
      sensor_index: s,
      timestamp: data.timestamp,
      host_received_at_iso: receivedIso,
      host_received_at_ms: receivedMs,
      // raw_accel (3)
      raw_accel_x: data.raw_accel?.[s]?.[0] ?? '',
      raw_accel_y: data.raw_accel?.[s]?.[1] ?? '',
      raw_accel_z: data.raw_accel?.[s]?.[2] ?? '',
      // raw_gyro (3)
      raw_gyro_x: data.raw_gyro?.[s]?.[0] ?? '',
      raw_gyro_y: data.raw_gyro?.[s]?.[1] ?? '',
      raw_gyro_z: data.raw_gyro?.[s]?.[2] ?? '',
      // quat (4)
      quat_w: data.quat?.[s]?.[0] ?? '',
      quat_x: data.quat?.[s]?.[1] ?? '',
      quat_y: data.quat?.[s]?.[2] ?? '',
      quat_z: data.quat?.[s]?.[3] ?? '',
      // rotation_matrix (9)
      rotation_matrix_0: data.rotation_matrix?.[s]?.[0] ?? '',
      rotation_matrix_1: data.rotation_matrix?.[s]?.[1] ?? '',
      rotation_matrix_2: data.rotation_matrix?.[s]?.[2] ?? '',
      rotation_matrix_3: data.rotation_matrix?.[s]?.[3] ?? '',
      rotation_matrix_4: data.rotation_matrix?.[s]?.[4] ?? '',
      rotation_matrix_5: data.rotation_matrix?.[s]?.[5] ?? '',
      rotation_matrix_6: data.rotation_matrix?.[s]?.[6] ?? '',
      rotation_matrix_7: data.rotation_matrix?.[s]?.[7] ?? '',
      rotation_matrix_8: data.rotation_matrix?.[s]?.[8] ?? '',
      // eular (3)
      roll: data.eular?.[s]?.[0] ?? '',
      pitch: data.eular?.[s]?.[1] ?? '',
      yaw: data.eular?.[s]?.[2] ?? '',
      // linear_accel (3)
      linear_accel_x: data.linear_accel?.[s]?.[0] ?? '',
      linear_accel_y: data.linear_accel?.[s]?.[1] ?? '',
      linear_accel_z: data.linear_accel?.[s]?.[2] ?? '',
      // earth_accel (3)
      earth_accel_x: data.earth_accel?.[s]?.[0] ?? '',
      earth_accel_y: data.earth_accel?.[s]?.[1] ?? '',
      earth_accel_z: data.earth_accel?.[s]?.[2] ?? '',
      // kf_accel (3)
      kf_accel_x: data.kf_accel?.[s]?.[0] ?? '',
      kf_accel_y: data.kf_accel?.[s]?.[1] ?? '',
      kf_accel_z: data.kf_accel?.[s]?.[2] ?? '',
      // kf_velocity (3)
      kf_velocity_x: data.kf_velocity?.[s]?.[0] ?? '',
      kf_velocity_y: data.kf_velocity?.[s]?.[1] ?? '',
      kf_velocity_z: data.kf_velocity?.[s]?.[2] ?? '',
      // displacement (3)
      displacement_x: data.displacement?.[s]?.[0] ?? '',
      displacement_y: data.displacement?.[s]?.[1] ?? '',
      displacement_z: data.displacement?.[s]?.[2] ?? '',
      // stationary (1)
      stationary: data.stationary?.[s] == null ? '' : (data.stationary[s] ? 1 : 0),
      magnetic_field_x: data.magnetic_field?.[0]?.[0] ?? '',
      magnetic_field_y: data.magnetic_field?.[0]?.[1] ?? '',
      magnetic_field_z: data.magnetic_field?.[0]?.[2] ?? '',
      baro_temperature_c: data.baro_temperature_c?.[0] ?? '',
      baro_pressure_pa: data.baro_pressure_pa?.[0] ?? '',
      lis2mdl_ready: data.lis2mdl_ready?.[0] ?? '',
      bmp390l_ready: data.bmp390l_ready?.[0] ?? '',
      bmp580_ready: data.bmp580_ready?.[0] ?? '',
      estimated_floor: data.estimated_floor?.[0] ?? ''
    };
    recordingData[ip][s].push(Object.fromEntries(Object.entries(row).filter(([field]) => {
      const group = groupForField(field);
      return !group || selectedGroups.has(group);
    })));
  }
  
  recordingCount++;
  // Throttle UI update
  if (recordingCount % 10 === 0) {
    updateRecordingCount();
  }
}

function generateCSVContent(rows) {
  if (!rows || rows.length === 0) return '';
  
  // Header
  const headers = Object.keys(rows[0]);
  let csv = headers.join(',') + '\n';
  
  // Data rows
  for (const row of rows) {
    const values = headers.map(h => {
      const value = String(row[h] ?? '');
      return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
    });
    csv += values.join(',') + '\n';
  }
  
  return csv;
}

function formatTimeForFilename(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const h = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${y}${m}${d}${h}${min}${String(date.getSeconds()).padStart(2, '0')}${String(date.getMilliseconds()).padStart(3, '0')}`;
}

async function stopRecording() {
  recording = false;
  const completedData = recordingData;
  const completedCount = recordingCount;
  const completedStartTime = recordingStartTime;
  const completedNames = recordedNames;
  const completedFolder = recordingFolder;
  recordingData = {};
  recordingCount = 0;
  
  const btn = document.getElementById('btn-record');
  const dot = btn?.querySelector('.record-dot');
  const textEl = btn?.querySelector('.record-text');
  btn?.classList.remove('recording');
  if (dot) dot.hidden = true;
  if (textEl) textEl.textContent = '录制';
  
  // Prepare files
  const files = [];
  const timeStr = formatTimeForFilename(completedStartTime);
  
  for (const ip of Object.keys(completedData)) {
    const ipForFilename = ip.replace(/[^a-zA-Z0-9-]/g, '_');
    const nameForFilename = (completedNames[ip] || ip).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 48).trim().replace(/[. ]+$/g, '') || 'device';
    
    for (const slotKey of Object.keys(completedData[ip] || {})) {
      const s = Number(slotKey);
      const rows = completedData[ip][s];
      if (rows && rows.length > 0) {
        const filename = `imudata_${timeStr}_${nameForFilename}_${ipForFilename}_sensor${s}.csv`;
        const content = generateCSVContent(rows);
        files.push({ name: filename, content });
      }
    }
  }
  
  if (files.length === 0) {
    showNotification('没有录制到数据', 'warning');
    return;
  }
  
  // Save files
  try {
    const result = await electronAPI.saveRecordingFiles({ files, folder: completedFolder });
    
    if (result.success) {
      showRecordingSavedModal(result.files, completedCount);
    } else {
      showNotification('保存失败: ' + result.error, 'error');
    }
  } catch (e) {
    console.error('Save recording error:', e);
    showNotification('保存失败', 'error');
  }
  
}

function showRecordingSavedModal(savedFiles, completedCount) {
  const fileListHtml = savedFiles.map(f => `
    <div class="saved-file-item">
    <div class="saved-file-name" title="${escapeHtml(f.path)}">${escapeHtml(f.name)}</div>
      <div class="saved-file-actions">
        <button class="btn-open-file" data-path="${escapeHtml(f.path)}" title="打开文件">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
            <polyline points="14 2 14 8 20 8"/>
            <line x1="16" y1="13" x2="8" y2="13"/>
            <line x1="16" y1="17" x2="8" y2="17"/>
          </svg>
        </button>
        <button class="btn-open-folder" data-folder="${escapeHtml(f.path)}" title="打开文件夹">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
          </svg>
        </button>
      </div>
    </div>
  `).join('');
  
  const html = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
      <h3 style="margin:0">录制完成</h3>
      ${modalCloseButton('closeRecordingModal')}
    </div>
    <div class="recording-stats" style="margin-bottom:16px;padding:12px;background:var(--primary-soft);border-radius:8px">
      <div style="display:flex;gap:20px">
        <div><strong>录制条数：</strong>${completedCount} 条</div>
        <div><strong>文件数量：</strong>${savedFiles.length} 个</div>
      </div>
    </div>
    <div class="saved-files-list" style="max-height:300px;overflow-y:auto">
      ${fileListHtml}
    </div>
    <div style="display:flex;gap:8px;margin-top:16px">
      <button id="openAllFolderBtn" class="primary" style="flex:1">打开文件夹</button>
      ${modalCloseButton('closeRecordingBtn')}
    </div>
  `;
  
  dialogs.show(html);
  
  // Event listeners
  dialogs.content.querySelector('#closeRecordingModal').addEventListener('click', dialogs.hide);
  dialogs.content.querySelector('#closeRecordingBtn').addEventListener('click', dialogs.hide);
  
  dialogs.content.querySelector('#openAllFolderBtn').addEventListener('click', () => {
    if (savedFiles.length > 0) {
      electronAPI.openFolder(savedFiles[0].path);
    }
  });
  
  dialogs.content.querySelectorAll('.btn-open-file').forEach(btn => {
    btn.addEventListener('click', () => {
      electronAPI.openFile(btn.dataset.path);
    });
  });
  
  dialogs.content.querySelectorAll('.btn-open-folder').forEach(btn => {
    btn.addEventListener('click', () => {
      electronAPI.openFolder(btn.dataset.folder);
    });
  });
}

return { showSetup, stopRecording, recordIMUData, isRecording: () => recording, getCacheData: () => ({ recordingData }) };
}
