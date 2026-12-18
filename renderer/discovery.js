import {serialDiscovery} from './serial-discovery.js';
import {createIpScan} from './ip-scan.js';
import { enhanceSelect } from './ui-controls.js';

import { modalCloseButton } from './dialogs.js';
import { escapeHtml } from './utils.js';

export function createDiscovery({ devices, electronAPI, listConns, dialogs, showNotification }) {
let scanState = null;
const ports=serialDiscovery({devices,electronAPI,listConns,dialogs,showNotification});

// show subnet select modal with memory + prioritize /24
function showSubnetSelectModalWithMemory(subnets, callback) {
  const key = 'xj_last_subnet_choice';
  const last = localStorage.getItem(key);
  // build options sorted: subnets already sorted by cidr desc at caller
  const html = `<div class="subnet-dialog">
    <div class="subnet-dialog-header"><h3>选择子网</h3><div class="subnet-dialog-tools"><button type="button" id="refreshSubnets" class="modal-icon-button" aria-label="刷新子网" title="刷新子网"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-15.36-6.36L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 15.36 6.36L21 16"/><path d="M16 16h5v5"/></svg></button>${modalCloseButton('closeSubnetX')}</div></div>
    <select id="subnetSelect">${subnets.map(s => `<option value="${encodeURIComponent(JSON.stringify(s))}" data-primary="${escapeHtml(`${s.base}/${s.cidr}`)}" data-detail="${escapeHtml(s.ifname || 'if')}">${escapeHtml(`${s.base}/${s.cidr} (${s.ifname || 'if'})`)}</option>`).join('')}</select>
    <div class="subnet-dialog-actions"><button id="confirmSubnet" class="primary">确认</button></div>
  </div>`;
  dialogs.show(html);
  // close X
  dialogs.content.querySelector('#closeSubnetX').addEventListener('click', () => { dialogs.hide(); });

  const sel = dialogs.content.querySelector('#subnetSelect');
  // if last exists, try to set it
  if (last) {
    try {
      const obj = JSON.parse(last);
      for (let i = 0; i < sel.options.length; i++) {
        if (sel.options[i].textContent.startsWith(`${obj.base}/${obj.cidr}`)) {
          sel.selectedIndex = i; break;
        }
      }
    } catch (e) { }
  }

  sel.setAttribute('aria-label', '选择子网');
  dialogs.select = enhanceSelect(sel, '选择子网');
  dialogs.content.querySelector('#confirmSubnet').disabled = sel.options.length === 0;

  dialogs.content.querySelector('#confirmSubnet').addEventListener('click', () => {
    const raw = sel.value;
    const decoded = decodeURIComponent(raw);
    const selected = JSON.parse(decoded);
    try { localStorage.setItem(key, JSON.stringify(selected)); } catch (e) { }
    dialogs.hide();
    callback(selected);
  });

  dialogs.content.querySelector('#refreshSubnets').addEventListener('click', async (event) => {
    const refreshButton = event.currentTarget;
    const card = dialogs.content;
    refreshButton.disabled = true;
    refreshButton.classList.add('is-refreshing');
    refreshButton.setAttribute('aria-busy', 'true');
    try {
      const subs = await electronAPI.getSubnets();
      if (dialogs.content !== card) return;
      subs.sort((a, b) => b.cidr - a.cidr);
      dialogs.hide();
      showSubnetSelectModalWithMemory(subs, callback);
    } catch (e) {
      if (dialogs.content === card) showNotification('刷新子网失败', 'error');
    } finally {
      refreshButton.disabled = false;
      refreshButton.classList.remove('is-refreshing');
      refreshButton.removeAttribute('aria-busy');
    }
  });
}

// ----------------- scan helpers -----------------
function buildScanRangeFromSubnet(sn) {
  console.log('buildScanRangeFromSubnet', sn);
  if (!sn || !sn.base || !sn.cidr) return [];
  const parts = sn.base.split('.').map(Number);
  const hostBits = 32 - sn.cidr;
  const total = 2 ** hostBits;
  const baseInt = (parts[0] << 24) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
  const ips = [];
  for (let i = 1; i < Math.max(2, total - 1); i++) {
    const ipInt = baseInt + i;
    ips.push(((ipInt >> 24) & 255) + '.' + ((ipInt >> 16) & 255) + '.' + ((ipInt >> 8) & 255) + '.' + (ipInt & 255));
  }
  return ips;
}

function start() {
document.getElementById('btn-scan-ips').addEventListener('click', async () => {
  try {
    const subnets = await electronAPI.getSubnets();
    // sort: prefer smaller host count -> larger cidr first (e.g., /24 before /23)
    subnets.sort((a, b) => b.cidr - a.cidr);
    showSubnetSelectModalWithMemory(subnets, async (selected) => {
      const ips=buildScanRangeFromSubnet(selected);
      scanState=createIpScan({ips,subnet:selected.base+'/'+selected.cidr,electronAPI,dialogs,listConns,showNotification,devices});
      await scanState.run();
    });
  } catch (e) {
    console.error('getSubnets failed', e);
    showNotification('获取子网失败: ' + e.message, 'error');
  }
});

document.getElementById('btn-scan-serial').addEventListener('click', async () => {
  ports.open();
});
electronAPI.onWSScanResult(data=>scanState?.result?.(data));
}
function reset(){
 ports.reset();
 scanState?.dispose?.();
 scanState=null;
}
return { start, reset, getCacheData: () => ({ scanState }) };
}
