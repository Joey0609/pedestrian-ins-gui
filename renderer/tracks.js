import {displayScheduler} from './trajectory-stream.js';
import {createSpaceView} from './space-view.js';
import {icon} from './studio-icons.js';
import { onThemeChange } from './theme.js';



export function createTracks() {
const hiddenUntil=new Map();
let targetIds=()=>Object.keys(tracks);
function displayed(ip){
 const list=tracks[ip]||[],cut=hiddenUntil.get(ip);
 if(cut==null)return list;
 let a=0,b=list.length;
 while(a<b){const m=(a+b)>>1;if(list[m].t<=cut)a=m+1;else b=m}
 return list.slice(a)
}
function scopeIds(){return (focused?[focused]:targetIds()).filter(ip=>tracks[ip]&&trackVisible[ip]!==false)}
function labelClear(){
 const ids=scopeIds(),restore=ids.length&&ids.every(ip=>hiddenUntil.has(ip));
 const b=document.getElementById('clear-visible'),label=restore?'恢复轨迹':'清空轨迹';
 if(b&&b.textContent!==label)b.innerHTML=icon('undo')+label;
 const panel=document.getElementById('clear-tracks');if(panel)panel.textContent=label
}

const MAX_TRACK_POINTS = 12000; // Maximum points per track to prevent memory issues
const MIN_TRACK_POINT_DISTANCE = 0.03; // Only store new point if distance to previous point is greater than 3cm
const ORIGIN_STORAGE_KEY = 'wj.track-origins';
const CHIP_REFRESH_MS = 400;

const TRACK_SERIES_TOKENS = ['--series-1', '--series-2', '--series-3', '--series-4', '--series-5', '--series-6'];


// ---------------------------------------------------------------------------
// Colours come from the theme tokens; Canvas 2D cannot resolve var(), so they
// are read here and re-read whenever the theme changes.
// ---------------------------------------------------------------------------
function readCssVar(name) {
  if (typeof document === 'undefined' || !document.documentElement || !name) return '';
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  } catch (e) {
    return '';
  }
}

function readToken(name, ...fallbacks) {
  const names = [name].concat(fallbacks);
  for (let i = 0; i < names.length; i++) {
    const value = readCssVar(names[i]);
    if (value) return value;
  }
  return 'transparent';
}

function readCanvasPalette() {
  return {
    background: readToken('--track-map-bg', '--viz-bg', '--bg-card'),
    tint: readToken('--track-map-tint', '--viz-bg', '--bg-card'),
    gridMinor: readToken('--track-grid-minor', '--viz-grid'),
    gridMajor: readToken('--track-grid-major', '--viz-grid'),
    text: readToken('--viz-text', '--text-secondary'),
    muted: readToken('--text-tertiary', '--text-secondary'),
    series: ['#3478f6','#12a786','#e89132','#9068dd',...TRACK_SERIES_TOKENS.slice(4).map(token=>readToken(token,'--primary'))],
  };
}

function cssColorToHex(value) {
  const text = String(value || '').trim();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(text);
  if (short) return ('#' + short[1] + short[1] + short[2] + short[2] + short[3] + short[3]).toLowerCase();
  if (/^#[0-9a-f]{6}$/i.test(text)) return text.toLowerCase();
  const match = /^rgba?\(([^)]+)\)$/i.exec(text);
  if (match) {
    const parts = match[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length >= 3) {
      const channel = (part) => {
        const n = parseFloat(part);
        if (!isFinite(n)) return 0;
        return Math.max(0, Math.min(255, Math.round(part.indexOf('%') !== -1 ? n * 2.55 : n)));
      };
      return '#' + [channel(parts[0]), channel(parts[1]), channel(parts[2])]
        .map((n) => n.toString(16).padStart(2, '0')).join('');
    }
  }
  return text;
}

let palette = readCanvasPalette();
let tracks = {}, trackColors = {}, trackVisible = {}, trackOrigin = {};
let getDeviceName = (ip) => ip;
let trackColorIndex = {}, trackColorCustom = {};
let usedColors = new Set();
let themeSubscription = null;

// view state
let focused="";
let selectedIp = null;
let hoverIp = null;
let windowSec = 0;
let replay = { active: false, paused: false, startedAt: 0, elapsed: 0, t0: 0, t1: 0, duration: 1 };
let lastChipRefresh = 0;


// shared handle so helpers defined outside initialize() can reach the canvas API
const apiRefs = { fitToWindow: null, refreshChips: null, scheduleDraw: null, setSelected: null };

// ---------------------------------------------------------------------------
// Per-device start position
// ---------------------------------------------------------------------------
function loadOrigins() {
  try {
    const raw = window.localStorage.getItem(ORIGIN_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object') return {};
    const clean = {};
    Object.keys(parsed).forEach((ip) => {
      const v = parsed[ip];
      if (v && isFinite(Number(v.x)) && isFinite(Number(v.y))) clean[ip] = { x: Number(v.x), y: Number(v.y) };
    });
    return clean;
  } catch (e) {
    return {};
  }
}

function saveOrigins() {
  try {
    window.localStorage.setItem(ORIGIN_STORAGE_KEY, JSON.stringify(trackOrigin));
  } catch (e) { /* storage may be unavailable */ }
}

function getOrigin(ip) { return trackOrigin[ip] || { x: 0, y: 0 }; }

function setOrigin(ip, x, y) {
  trackOrigin[ip] = {
    x: isFinite(Number(x)) ? Number(x) : 0,
    y: isFinite(Number(y)) ? Number(y) : 0,
  };
  saveOrigins();
  if (apiRefs.scheduleDraw) apiRefs.scheduleDraw();
  refreshLegend();
}

trackOrigin = loadOrigins();

function nextSeriesIndex() {
  const taken = new Set(Object.values(trackColorIndex));
  for (let i = 0; i < palette.series.length; i++) if (!taken.has(i)) return i;
  return Object.keys(trackColorIndex).length % palette.series.length;
}

function assignTrackColor(ip) {
  const index = nextSeriesIndex();
  trackColorIndex[ip] = index;
  trackColorCustom[ip] = false;
  trackColors[ip] = palette.series[index % palette.series.length];
  if (trackColors[ip]) usedColors.add(trackColors[ip]);
  return trackColors[ip];
}

function applyThemeToTracks() {
  palette = readCanvasPalette();
  usedColors.clear();
  Object.keys(tracks).forEach((ip) => {
    if (!trackColorCustom[ip]) {
      const index = typeof trackColorIndex[ip] === 'number' ? trackColorIndex[ip] : 0;
      trackColors[ip] = palette.series[index % palette.series.length];
    }
    if (trackColors[ip]) usedColors.add(trackColors[ip]);
  });
  refreshLegend();
  if (apiRefs.refreshChips) apiRefs.refreshChips();
  if (apiRefs.scheduleDraw) apiRefs.scheduleDraw();
}

function subscribeToThemeChanges() {
  if (themeSubscription) return;
  themeSubscription = onThemeChange(applyThemeToTracks);
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------
function initialize() {
  const target=document.getElementById('track-target');
  target.onchange=()=>{
    focused=target.value;
    if(focused)trackVisible[focused]=true;
    replay.active=false;setReplayButton(false);refreshChips();spatial.reset();
  };
  const page = document.getElementById('page-device-track');

  const scheduleDraw=displayScheduler(frame,60);
  const spatial=createSpaceView(page,scheduleDraw,t=>{
    const [a,b]=range();
    if(b>a){seek.value=1000*(t-a)/(b-a);seek.oninput()}
  });
  const speed=document.createElement('select');
  speed.setAttribute('aria-label','回放倍速');
  for(const n of [.5,1,2,4,8])speed.add(new Option(n+'×',n,false,n===1));
  document.getElementById('track-total').after(speed);
  const restart=document.createElement('button');
  restart.className='spaceRestart';restart.innerHTML=icon('undo')+'重播';
  restart.onclick=startReplay;speed.after(restart);
  speed.onchange=()=>{
    if(!replay.active)return;
    const k=(replay.paused?replay.elapsed:performance.now()-replay.startedAt)/replay.duration;
    replay.duration=Math.max(1,(replay.t1-replay.t0)/Number(speed.value));
    replay.elapsed=k*replay.duration;replay.startedAt=performance.now()-replay.elapsed;scheduleDraw();
  };
  function visiblePoints(ip, cutoffT) {
    const all = displayed(ip);
    if (!all || !all.length) return null;
    let start = 0;
    if (cutoffT !== null && cutoffT !== undefined) {
      let end = all.length;
      while (end > 0 && all[end - 1].t > cutoffT) end--;
      if (!end) return null;
      if(windowSec>0)while(start<end&&all[start].t<cutoffT-windowSec*1000)start++;
      return all.slice(start,end);
    }
    if (windowSec > 0) {
      const lastT = all[all.length - 1].t;
      const from = lastT - windowSec * 1000;
      while (start < all.length && all[start].t < from) start++;
    }
    return start ? all.slice(start) : all;
  }

  const seek=document.getElementById('track-seek');
  const formatTime=ms=>[Math.floor(ms/60000),Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,'0')).join(':');
  function range(){
    const nonempty=Object.keys(tracks).filter(ip=>(!focused||focused===ip)&&trackVisible[ip]!==false).map(displayed).filter(t=>t.length);
    if(!nonempty.length)return [0,0];
    return [Math.min(...nonempty.map(t=>t[0].t)),Math.max(...nonempty.map(t=>t.at(-1).t))]
  }
  seek.oninput=()=>{
    const [t0,t1]=range(),duration=Math.max(1,(t1-t0)/Number(speed.value));
    replay={active:+seek.value<1000,paused:+seek.value<1000,t0,t1,duration,elapsed:duration*seek.value/1000};
    setReplayButton(false);scheduleDraw()
  };
  function replayCutoff() {
    if (!replay.active) return null;
    if (replay.paused) {
      return replay.t0 + (replay.t1 - replay.t0) * (replay.elapsed / Math.max(1, replay.duration));
    }
    const elapsed = performance.now() - replay.startedAt;
    const k = Math.min(1, elapsed / Math.max(1, replay.duration));
    if (k >= 1) {
      replay.active = false;
      setReplayButton(false);
      return null;
    }
    return replay.t0 + (replay.t1 - replay.t0) * k;
  }

  function render() {
    const cutoff = replayCutoff();
    const [t0,t1]=replay.active?[replay.t0,replay.t1]:range();
    seek.value=cutoff==null||t0===t1?1000:1000*(cutoff-t0)/(t1-t0);
    document.getElementById('track-current').textContent=formatTime(Math.max(0,(cutoff??t1)-t0));
    document.getElementById('track-total').textContent=formatTime(t1-t0);
    const order = Object.keys(tracks).sort((a, b) => {
      if (a === selectedIp) return 1;
      if (b === selectedIp) return -1;
      return 0;
    });
    const series=[];
    for(const ip of order){
      if(trackVisible[ip]===false||focused&&focused!==ip)continue;
      const points=visiblePoints(ip,cutoff);if(!points?.length)continue;
      const origin=getOrigin(ip);
      series.push({id:ip,revision:alignment.get(ip),primary:ip===(hoverIp||selectedIp),name:getDeviceName(ip),color:trackColors[ip]||palette.series[0],points,profile:displayed(ip),ox:origin.x,oy:origin.y});
    }
    spatial.draw(series,false,[t0,t1,cutoff??t1]);
  }

  function setReplayButton(active) {
    const btn = document.getElementById('track-replay');
    if (!btn) return;
    btn.classList.toggle('active', !!active);
    btn.innerHTML=icon(active?'pause':'play');
    btn.title = active ? '暂停/继续回放（空格）' : '回放轨迹（空格）';
  }

  function startReplay() {
    const [t0,t1]=range();if(!t1)return;
    replay = {
      active: true, paused: false, startedAt: performance.now(), elapsed: 0,
      t0,t1,duration:1,
    };
    replay.duration = Math.max(1,(replay.t1-replay.t0)/Number(speed.value));
    setReplayButton(true);
    scheduleDraw();
  }

  function toggleReplayPause() {
    if (!replay.active) { startReplay(); return; }
    if (replay.paused) {
      replay.startedAt = performance.now() - replay.elapsed;
      replay.paused = false;
    } else {
      replay.elapsed = performance.now() - replay.startedAt;
      replay.paused = true;
    }
    setReplayButton(!replay.paused);scheduleDraw();
  }
  setReplayButton(false);

  // ------------------------------------------------------------------ chips
  function refreshChips() {
    labelClear();
    const box = document.getElementById('track-chips');
    if (!box) return;
    const ips = Object.keys(tracks);
    if(focused&&!tracks[focused])focused='';
    const names=JSON.stringify(ips.map(ip=>[ip,getDeviceName(ip)]));
    if(target.dataset.names!==names){
      target.replaceChildren(new Option('全部设备',''),...ips.map(ip=>new Option(getDeviceName(ip),ip)));
      target.value=focused;target.dataset.names=names;
    }
    const signature = ips.join('|');
    if (box.dataset.signature !== signature) {
      box.dataset.signature = signature;
      box.innerHTML = '';
      ips.forEach((ip) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'track-chip';
        chip.dataset.ip = ip;
        chip.innerHTML = `
          <span class="track-chip-dot" style="background:${trackColors[ip] || palette.series[0]}"></span>
          <span class="track-chip-ip"></span>
          <span class="track-chip-pos">--</span>
        `;
        chip.addEventListener('click', (event) => {
          if(event?.shiftKey)selectedIp=selectedIp===ip?null:ip;
          else trackVisible[ip]=trackVisible[ip]===false;
          chip.classList.toggle('off',trackVisible[ip]===false);
          labelClear();refreshLegend();syncChipSelection();
          scheduleDraw();
        });
        chip.addEventListener('mouseenter', () => { hoverIp = ip; scheduleDraw(); });
        chip.addEventListener('mouseleave', () => { hoverIp = null; scheduleDraw(); });
        box.appendChild(chip);
      });
      syncChipSelection();
    }
    ips.forEach((ip) => {
      const chip = box.querySelector(`.track-chip[data-ip="${ip.replace(/"/g, '\\"')}"]`);
      if (!chip) return;
      chip.hidden=!!focused&&ip!==focused;
      chip.querySelector('.track-chip-ip').textContent = getDeviceName(ip);
      const last = tracks[ip][tracks[ip].length - 1];
      const origin = getOrigin(ip);
      const pos = chip.querySelector('.track-chip-pos');
      if (pos && last) pos.textContent = `(${(origin.x + last.x).toFixed(2)}, ${(origin.y + last.y).toFixed(2)})`;
      const dot = chip.querySelector('.track-chip-dot');
      if (dot) dot.style.background = trackColors[ip] || palette.series[0];
      chip.classList.toggle('off',trackVisible[ip]===false);
      chip.classList.toggle('selected', ip === selectedIp);
    });
  }

  function syncChipSelection() {
    const box = document.getElementById('track-chips');
    if (!box) return;
    box.querySelectorAll('.track-chip').forEach((chip) => {
      chip.classList.toggle('selected', chip.dataset.ip === selectedIp);
    });
  }

  document.getElementById('track-zoom-in').onclick=()=>spatial.zoom(1.25);
  document.getElementById('track-zoom-out').onclick=()=>spatial.zoom(.8);
  document.getElementById('track-fit')?.addEventListener('click', () => fitToWindow());
  document.getElementById('fit-window')?.addEventListener('click', () => fitToWindow());
  document.getElementById('track-replay')?.addEventListener('click', () => toggleReplayPause());
  document.getElementById('clear-tracks')?.addEventListener('click', () => {
    replay.active=false;replay.paused=false;setReplayButton(false);
    const ids=scopeIds(),restore=ids.every(ip=>hiddenUntil.has(ip));
    for(const ip of ids){
      if(restore)hiddenUntil.delete(ip);
      else hiddenUntil.set(ip,tracks[ip].at(-1)?.t??Date.now())
    }
    spatial.reset();
    refreshChips();
    refreshLegend();
    scheduleDraw();
  });

  const windowToggle = document.getElementById('track-window-toggle');
  windowToggle?.querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      windowToggle.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
      windowSec = Number(btn.dataset.sec) || 0;
      scheduleDraw();
    });
  });

  const panel = document.getElementById('track-panel');
  const setPanel = (open) => {
    if (!panel) return;
    panel.classList.toggle('open', open);
    panel.setAttribute('aria-hidden', open ? 'false' : 'true');
  };
  document.getElementById('track-panel-toggle')?.addEventListener('click', () => setPanel(!panel.classList.contains('open')));
  document.getElementById('track-panel-close')?.addEventListener('click', () => setPanel(false));

  window.addEventListener('keydown', (e) => {
    if (e.key==='Escape')setPanel(false);
    if (e.code !== 'Space') return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (!page || !page.classList.contains('active')) return;
    e.preventDefault();
    toggleReplayPause();
  });

  window.addEventListener('resize',scheduleDraw);

  // ------------------------------------------------------------------ loop
  function frame() {
    if (page && !page.classList.contains('active')) return;
    render();
    if (replay.active&&!replay.paused) scheduleDraw();
  }

  window.drawTracks = () => { scheduleDraw(); };
  window.drawTracksScene = () => { scheduleDraw(); };

  function fitToWindow(){spatial.reset()}

  apiRefs.fitToWindow = fitToWindow;
  apiRefs.refreshChips = refreshChips;
  apiRefs.scheduleDraw = scheduleDraw;
  apiRefs.setSelected = (ip) => { selectedIp = ip; syncChipSelection(); scheduleDraw(); };

  // The page is display:none until its tab is selected: fit once it becomes visible.
  let fitted = false;
  const mo = new MutationObserver(() => {
    if (!page || !page.classList.contains('active')) return;

    if (!fitted) { fitted = true; fitToWindow(); }
    render();
    scheduleDraw();
  });
  mo.observe(page, { attributes: true, attributeFilter: ['class'] });
  requestAnimationFrame(() => {
    if (page && page.classList.contains('active')) { fitted = true;  fitToWindow(); render(); }
  });
}

// ---------------------------------------------------------------------------
// Legend / settings panel
// ---------------------------------------------------------------------------
function refreshLegend() {
  const container = document.getElementById('track-legend');
  if (!container) return;
  container.innerHTML = '';
  Object.keys(tracks).forEach((ip) => {
    const item = document.createElement('div');
    item.className = 'track-item';

    const header = document.createElement('div');
    header.className = 'track-item-header';
    const ipLabel = document.createElement('span');
    ipLabel.className = 'track-item-ip';
    ipLabel.textContent = getDeviceName(ip);
    const lastPos = tracks[ip][tracks[ip].length - 1];
    const origin = getOrigin(ip);
    const posLabel = document.createElement('span');
    posLabel.className = 'track-item-pos';
    posLabel.textContent = lastPos ? `(${(origin.x + lastPos.x).toFixed(2)}, ${(origin.y + lastPos.y).toFixed(2)})` : '(No pos)';
    const colorBox = document.createElement('div');
    colorBox.className = 'track-item-color';
    colorBox.style.background = trackColors[ip];
    const colorInput = document.createElement('input');
    colorInput.type = 'color';
    colorInput.value = cssColorToHex(trackColors[ip]);
    colorInput.style.display = 'none';
    colorBox.addEventListener('click', () => colorInput.click());
    colorInput.addEventListener('input', (e) => {
      trackColors[ip] = e.target.value;
      trackColorCustom[ip] = true;
      colorBox.style.background = e.target.value;
      if (apiRefs.refreshChips) apiRefs.refreshChips();
      if (apiRefs.scheduleDraw) apiRefs.scheduleDraw();
    });
    const toggle = document.createElement('input');
    toggle.className = 'track-item-visible';
    toggle.type = 'checkbox';
    toggle.checked = trackVisible[ip] !== false;
    toggle.addEventListener('change', () => {
      trackVisible[ip] = toggle.checked;
      if (apiRefs.scheduleDraw) apiRefs.scheduleDraw();
    });

    header.appendChild(ipLabel);
    header.appendChild(colorBox);
    header.appendChild(toggle);
    item.appendChild(header);
    item.appendChild(posLabel);

    const originRow = document.createElement('div');
    originRow.className = 'track-origin';
    const label = document.createElement('span');
    label.className = 'track-origin-label';
    label.textContent = '起点';
    const inputX = document.createElement('input');
    inputX.type = 'number';
    inputX.step = '0.1';
    inputX.className = 'track-origin-input';
    inputX.value = String(origin.x);
    inputX.title = '起点 X（米）';
    const inputY = document.createElement('input');
    inputY.type = 'number';
    inputY.step = '0.1';
    inputY.className = 'track-origin-input';
    inputY.value = String(origin.y);
    inputY.title = '起点 Y（米）';
    const applyOrigin = () => setOrigin(ip, inputX.value, inputY.value);
    inputX.addEventListener('change', applyOrigin);
    inputY.addEventListener('change', applyOrigin);
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'track-origin-reset';
    resetBtn.textContent = '归零';
    resetBtn.title = '起点回到 (0, 0)';
    resetBtn.addEventListener('click', () => {
      inputX.value = '0';
      inputY.value = '0';
      setOrigin(ip, 0, 0);
    });
    originRow.appendChild(label);
    originRow.appendChild(inputX);
    originRow.appendChild(inputY);
    originRow.appendChild(resetBtn);
    item.appendChild(originRow);

    container.appendChild(item);
  });
}

// ---------------------------------------------------------------------------
// Data intake
// ---------------------------------------------------------------------------
const toe=new Map(), alignment=new Map();
function setToe(ip,degrees){toe.set(ip,degrees);alignment.delete(ip)}
function recordPosition(ip, data) {
  if (!data.displacement || !Array.isArray(data.displacement) || !data.displacement[0]) return;
  const displacement = data.displacement[0];
  const [rawX,rawY,rawZ]=displacement;
  const z=Number.isFinite(rawZ)?rawZ:null;
  if(!Number.isFinite(rawX)||!Number.isFinite(rawY))return;
  const angle=data.anchor_locked&&Number.isFinite(data.mag_north_align_deg)?data.mag_north_align_deg:(toe.get(ip)||0);
  const a=angle*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  if(alignment.get(ip)!==angle){
    for(const point of tracks[ip]||[]){
      point.x=c*point.rawX-s*point.rawY;
      point.y=s*point.rawX+c*point.rawY;
    }
    alignment.set(ip,angle);
    apiRefs.scheduleDraw?.()
  }
  const x=c*rawX-s*rawY,y=s*rawX+c*rawY;
  if (typeof x !== 'number' || typeof y !== 'number' || isNaN(x) || isNaN(y)) return;

  let isNewTrack = false;
  if (!tracks[ip]) {
    tracks[ip] = [];
    assignTrackColor(ip);
    trackVisible[ip] = true;
    isNewTrack = true;
  }
  const prev = tracks[ip].length ? tracks[ip][tracks[ip].length - 1] : null;
  const shouldStore = !prev || !isFinite(prev.x) || !isFinite(prev.y)
    || (z===null)!==(prev.z===null)
    || Math.hypot(x-prev.x,y-prev.y,z!=null&&prev.z!=null?z-prev.z:0)>MIN_TRACK_POINT_DISTANCE;
  if (!shouldStore) return;

  let yaw = NaN;
  if (Array.isArray(data.eular) && data.eular[0] && isFinite(data.eular[0][2])) yaw = data.eular[0][2];
  const distance=prev?prev.distance+Math.hypot(x-prev.x,y-prev.y):0;
  tracks[ip].push({index:(prev?.index??-1)+1,rawX,rawY,x,y,z,yaw,distance,t:Date.now() });
  if (tracks[ip].length > MAX_TRACK_POINTS) tracks[ip] = tracks[ip].slice(-MAX_TRACK_POINTS);

  const now = Date.now();
  if (isNewTrack) {
    if (apiRefs.refreshChips) apiRefs.refreshChips();
    refreshLegend();
  } else if (now - lastChipRefresh > CHIP_REFRESH_MS) {
    lastChipRefresh = now;
    if (apiRefs.refreshChips) apiRefs.refreshChips();
  }
  if (apiRefs.scheduleDraw) apiRefs.scheduleDraw();
}

function removeDevice(ip) {
  hiddenUntil.delete(ip);
  alignment.delete(ip);toe.delete(ip);
  if (!tracks[ip]) return;
  delete tracks[ip];
  delete trackColors[ip];
  delete trackVisible[ip];
  delete trackColorIndex[ip];
  delete trackColorCustom[ip];
  if (selectedIp === ip) selectedIp = null;
  if (apiRefs.refreshChips) apiRefs.refreshChips();
  refreshLegend();
  if (apiRefs.scheduleDraw) apiRefs.scheduleDraw();
}

subscribeToThemeChanges();

return {
  initialize,
  resetOrigin(ip,positionOnly){
    const old=toe.get(ip);
    removeDevice(ip);
    if(positionOnly&&old!=null)setToe(ip,old);
    setOrigin(ip,0,0);
  },
  setToe,recordPosition,
  removeDevice,
  setOrigin,
  getOrigin,
  setTargets(fn){targetIds=fn},
  displayed,
  setNameResolver: (resolver) => { getDeviceName = resolver; },
  refreshNames: () => { if (apiRefs.refreshChips) apiRefs.refreshChips(); refreshLegend(); },
  getCacheData: () => ({ tracks, trackColors, trackVisible, trackOrigin, usedColors }),
};
}
