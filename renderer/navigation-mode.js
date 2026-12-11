const SETTINGS_KEY = 'wj.default.navigation';

export function createNavigationMode({ electronAPI, dialogs, showNotification, getTracks }) {
  let settings = { key: '', securityCode: '', host: '', useGnss: false };
  try { settings = { ...settings, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; } catch (_) {}
  let map = null;
  let mapLoad = null;
  let lastToken = '';
  let points = [];
  let line = null;
  let marker = null;
  let polling = false;
  let firstPromptShown = false;
  const page = document.getElementById('page-navigation');
  const status = document.getElementById('navigation-status');
  const checkbox = document.getElementById('navigation-use-gnss');
  const curve = document.getElementById('navigation-curve');
  const save = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  const setStatus = value => { status.textContent = value; };

  function showSettings() {
    dialogs.show(`<div class="modal-heading"><h3>高德地图与 GNSS 设置</h3><button id="nav-close" class="modal-close">×</button></div>
      <p>首次使用请填写高德 Web JS API Key、安全密钥和提供 /api/gnss 的设备 IP。</p>
      <label>API Key<input id="nav-key" style="width:100%" autocomplete="off"></label>
      <label>安全密钥<input id="nav-security" style="width:100%" autocomplete="off"></label>
      <label>GNSS 设备 IP<input id="nav-host" style="width:100%" placeholder="例如 192.168.4.1"></label>
      <button id="nav-save" class="primary">保存</button>`);
    const root = dialogs.content;
    root.querySelector('#nav-key').value = settings.key;
    root.querySelector('#nav-security').value = settings.securityCode;
    root.querySelector('#nav-host').value = settings.host;
    root.querySelector('#nav-close').addEventListener('click', dialogs.hide);
    root.querySelector('#nav-save').addEventListener('click', async () => {
      const key = root.querySelector('#nav-key').value.trim();
      const securityCode = root.querySelector('#nav-security').value.trim();
      const host = root.querySelector('#nav-host').value.trim();
      if (!key || !securityCode || (host && (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) || host.split('.').some(n => Number(n) > 255)))) {
        showNotification('请填写 Key、安全密钥；设备 IP 应为有效 IPv4 地址', 'warning'); return;
      }
      const changed = key !== settings.key || securityCode !== settings.securityCode;
      settings = { ...settings, key, securityCode, host };
      save(); dialogs.hide();
      if (changed) { map?.destroy(); map = null; mapLoad = null; document.getElementById('navigation-map').replaceChildren(); }
      if (settings.useGnss) await ensureMap();
    });
  }

  async function ensureMap() {
    if (map) { map.resize(); return map; }
    if (!settings.key || !settings.securityCode) { showSettings(); return null; }
    if (!mapLoad) mapLoad = new Promise((resolve, reject) => {
      window._AMapSecurityConfig = { securityJsCode: settings.securityCode };
      const script = document.createElement('script');
      script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(settings.key)}`;
      script.onload = () => {
        try { map = new window.AMap.Map('navigation-map', { zoom: 15, viewMode: '2D' }); resolve(map); }
        catch (error) { reject(error); }
      };
      script.onerror = () => reject(new Error('高德地图脚本加载失败'));
      document.head.appendChild(script);
    }).catch(error => { mapLoad = null; setStatus(error.message); return null; });
    return mapLoad;
  }

  function renderCurve() {
    if (!page.classList.contains('active') || settings.useGnss) return;
    const bounds = curve.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const ratio = window.devicePixelRatio || 1;
    curve.width = Math.round(bounds.width * ratio); curve.height = Math.round(bounds.height * ratio);
    const ctx = curve.getContext('2d'); ctx.scale(ratio, ratio);
    const dark = document.documentElement.dataset.theme === 'dark';
    ctx.fillStyle = dark ? '#15181d' : '#f7f9fc'; ctx.fillRect(0, 0, bounds.width, bounds.height);
    ctx.strokeStyle = dark ? 'rgba(180,195,215,.08)' : 'rgba(50,70,100,.08)';
    for (let x = 0; x < bounds.width; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, bounds.height); ctx.stroke(); }
    for (let y = 0; y < bounds.height; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(bounds.width, y); ctx.stroke(); }
    const entries = Object.entries(getTracks()).filter(([, track]) => track.length);
    const all = entries.flatMap(([, track]) => track);
    if (!all.length) { setStatus('等待惯导轨迹'); return; }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const point of all) { minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x); minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y); }
    const scale = Math.min((bounds.width - 100) / Math.max(5, maxX - minX), (bounds.height - 100) / Math.max(5, maxY - minY));
    entries.forEach(([ip, track], index) => {
      ctx.strokeStyle = ['#5288f5', '#ec8a48', '#55b99a', '#a37be8'][index % 4]; ctx.lineWidth = 2.5; ctx.beginPath();
      track.forEach((point, i) => { const x = bounds.width / 2 + (point.x - (minX + maxX) / 2) * scale; const y = bounds.height / 2 - (point.y - (minY + maxY) / 2) * scale; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.stroke();
    });
    setStatus(`${entries.length} 台设备 · 惯导曲线`);
  }

  async function pollGnss() {
    if (!settings.useGnss || polling) return;
    if (!settings.host) { setStatus('请填写 GNSS 设备 IP'); return; }
    polling = true;
    try {
      const snapshot = await electronAPI.readGnssStatus(settings.host);
      const nav = snapshot?.nav;
      if (!nav?.fix_valid || !nav?.data_fresh || !nav?.position_seen || !Number.isFinite(nav.latitude_deg) || !Number.isFinite(nav.longitude_deg) || !Number.isFinite(nav.position_age_ms) || nav.position_age_ms > 3000) { setStatus('GNSS 无有效新鲜定位'); return; }
      const token = `${snapshot.device?.uptime_ms - nav.position_age_ms}:${nav.latitude_deg}:${nav.longitude_deg}`;
      if (token === lastToken) return;
      const activeMap = await ensureMap(); if (!activeMap) return;
      window.AMap.convertFrom([nav.longitude_deg, nav.latitude_deg], 'gps', (state, result) => {
        if (state !== 'complete' || result?.info !== 'ok' || !settings.useGnss) { setStatus('坐标转换失败'); return; }
        const position = result.locations[0]; lastToken = token;
        points.push(position); if (points.length > 12000) points = points.slice(-12000);
        if (!line) line = new window.AMap.Polyline({ path: points, strokeColor: '#5288f5', strokeWeight: 5, map: activeMap });
        else line.setPath(points);
        if (!marker) marker = new window.AMap.Marker({ position, map: activeMap }); else marker.setPosition(position);
        activeMap.setCenter(position); setStatus(`GNSS 已定位 · ${nav.used_satellites ?? '—'} 颗卫星`);
      });
    } catch (error) { setStatus(`GNSS 连接失败：${error.message}`); }
    finally { polling = false; }
  }

  function initialize() {
    checkbox.checked = !!settings.useGnss;
    page.classList.toggle('using-gnss', !!settings.useGnss);
    checkbox.addEventListener('change', async () => { settings.useGnss = checkbox.checked; save(); page.classList.toggle('using-gnss', settings.useGnss); if (settings.useGnss) { if (!settings.host) showSettings(); await ensureMap(); } else renderCurve(); });
    document.getElementById('navigation-map-settings').addEventListener('click', showSettings);
    window.addEventListener('resize', resize);
    setInterval(() => { if (page.classList.contains('active')) { if (settings.useGnss) pollGnss(); else renderCurve(); } }, 1000);
  }
  function resize() {
    if (!firstPromptShown && (!settings.key || !settings.securityCode)) { firstPromptShown = true; showSettings(); return; }
    if (settings.useGnss) ensureMap(); else renderCurve();
  }
  return { initialize, resize };
}
