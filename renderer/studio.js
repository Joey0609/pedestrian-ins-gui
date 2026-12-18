import { models,online,samples,attitude,startMotion,replayMotion,transitions } from './board-view.js';
import { autoColumns } from './card-layout.js';
import { icon } from './studio-icons.js';
import { escapeHtml } from './utils.js';

export function createStudio({electronAPI, getDevices, dialogs, showNotification}) {
 const grid=document.getElementById('grid'), scope=document.getElementById('target-scope');
 const selected=new Set(), hidden=new Set(), cards=new Map();
 let current=null,sync=false,frame=0,dirty=true;
 const page=grid.parentElement;
 scope.onchange=()=>{
  if(scope.value==='all'){selected.clear();selection()}
 };
 const select=document.getElementById('card-layout');
 const button=(id,fn)=>document.getElementById(id).addEventListener('click',fn);
 const forModels=fn=>models.forEach(m=>fn(m.draw));
 button('sync-view',e=>{sync=!sync;e.currentTarget.classList.toggle('active',sync);forModels(d=>d.reset())});
 button('reset-view',()=>forModels(d=>d.reset()));
 button('play-motion',replayMotion);
 button('show-cards',()=>{
  if(!samples.size)return showNotification('请先连接设备','warning');
  dialogs.show('<h3>显示设备</h3>'+Array.from(samples,([ip,s])=>`<label class="deviceChoice"><span>${escapeHtml(s.name)}${s.name===ip?'':' · '+escapeHtml(ip)}</span><input class="cardChoice" type="checkbox" value="${escapeHtml(ip)}" ${hidden.has(ip)?'':'checked'}></label>`).join('')+'<p>仅调整姿态页显示，隐藏的设备仍属于「全部设备」。</p><button class="primary" id="applyCards">应用</button>');
  button('applyCards',()=>{
   const boxes=[...dialogs.content.querySelectorAll('.cardChoice')];
   if(!boxes.some(b=>b.checked))return showNotification('请至少显示一台设备','warning');
   hidden.clear();for(const b of boxes)if(!b.checked){hidden.add(b.value);selected.delete(b.value)}
   dialogs.hide();reconcile();selection();
  });
 });
 function arrange(){
  const n=cards.size;if(!n||!grid.clientWidth)return;
  const gap=parseFloat(getComputedStyle(grid).columnGap);
  const cols=select.selectedIndex||autoColumns(n,grid.clientWidth,grid.clientHeight,gap);
  grid.style.setProperty('--columns',cols);grid.style.setProperty('--rows',Math.ceil(n/cols));
  const remainder=n%cols;
  Array.from(grid.children).forEach((c,i)=>c.style.gridColumn=remainder&&i===n-remainder?(cols-remainder+1)+' / span 2':'span 2');
 }
 select.onchange=arrange;
 let layoutFrame=0;
 new ResizeObserver(()=>{
  if(!layoutFrame)layoutFrame=requestAnimationFrame(()=>{layoutFrame=0;arrange()})
 }).observe(grid);
 const resize=new ResizeObserver(()=>{dirty=true;schedule()});
 const visible=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries)target.offscreen=!isIntersecting;
  dirty=true;schedule()
 },{root:grid});
 function selection(){
  scope.value=selected.size?'selected':'all';
  for(const [ip,c] of cards)c.classList.toggle('selected',selected.has(ip));
 }
 page.addEventListener('click',e=>{
  if(!e.target.closest('.unit,button,select,input')){selected.clear();selection()}
 });
 function targets(){
  const dev=getDevices(),id=dev.getCurrentPage();
  return dev.getConnections().filter(c=>c.state==='open'&&(scope.value==='all'||(scope.value==='selected'?selected.has(c.ip):c.ip===(['attitude','track','navigation'].includes(id)?current:id))));
 }
 function createCard(ip,s){
  const card=document.createElement('div');card.className='card unit';card.dataset.ip=ip;
  card.innerHTML=`<div class="upper"><div><button class="nameBtn"><i></i><span></span>${icon('edit')}</button><small>${escapeHtml(ip)}</small></div>
  <div class="battery">${icon(s.type==='serial'?'usb':'wifi')}<span class="rates" title="设备刷新率 | 到达率"><span><small>设备刷新率</small><b></b></span><span><small>到达率</small><b></b></span></span>${icon('battery')}<span class="power"></span></div></div>
  <div class="model"><canvas></canvas><div class="corner"><span></span><span></span></div></div>
  <div class="readout">${['Roll','Pitch','Yaw'].map(a=>'<div class="f">'+a+' <b>—</b></div>').join('')}</div>`;
  card.querySelector('button').onclick=e=>{e.stopPropagation();getDevices().showRenameModal(ip)};
  card.oncontextmenu=e=>{e.preventDefault();getDevices().showRenameModal(ip)};
  card.ondblclick=e=>{if(!e.target.closest('button')&&online.get(ip))getDevices().switchToPage(ip)};
  const reconnect=document.createElement('button');
  reconnect.className='reconnect';reconnect.textContent='重新连接';card.append(reconnect);
  reconnect.onclick=async e=>{
   e.stopPropagation();reconnect.disabled=true;
   try{
    if(s.type==='serial')document.getElementById('btn-scan-serial').click();
    else {await electronAPI.connectWS({ip});await getDevices().listConns()}
   }catch{showNotification('连接失败，请检查设备','warning')}
   finally{reconnect.disabled=false}
  };
  const c=card.querySelector('canvas');c.dataset.model=ip;
  const draw=attitude(c,card);models.push({c,i:ip,draw});resize.observe(c);visible.observe(c);
  let start,moved=false;
  card.onpointerdown=e=>{start=[e.clientX,e.clientY];moved=false};
  card.onpointermove=e=>{
   if(!c.hasPointerCapture(e.pointerId)||!start)return;
   moved ||= Math.hypot(e.clientX-start[0],e.clientY-start[1])>4;
   if(sync)forModels(d=>{if(d!==draw)d.set(draw.get())})
  };
  card.onclick=e=>{
   if(moved)return;
   current=ip;
   if(!(e.ctrlKey||e.metaKey))selected.clear();
   if(selected.has(ip))selected.delete(ip);else selected.add(ip);
   selection()
  };
  cards.set(ip,card);grid.append(card);s.changed=true
 }
 function reconcile(){
  for(const [ip,c] of cards)if(hidden.has(ip)||!samples.has(ip)){
   const j=models.findIndex(m=>m.i===ip),[m]=models.splice(j,1);
   resize.unobserve(m.c);visible.unobserve(m.c);m.c._dispose();c.remove();cards.delete(ip)
  }
  for(const [ip,s] of samples)if(!hidden.has(ip)&&!cards.has(ip))createCard(ip,s);
  for(const ip of samples.keys())if(cards.has(ip))grid.append(cards.get(ip));
  grid.classList.toggle('empty',!cards.size);
  document.getElementById('studio-empty').hidden=!!cards.size;
  arrange();dirty=true;paint();
 }
 function updateLabels(ip,s,card){
  const active=online.get(ip);
  const put=(node,value)=>{if(node.textContent!==value)node.textContent=value};
  card.classList.toggle('offline',!active);
  put(card.querySelector('.nameBtn span'),s.name===ip?(s.type==='serial'?'USB · ':'IMU · ')+ip:s.name);
  put(card.querySelector('.upper > div:first-child small'),s.name===ip?(s.type==='serial'?'USB JSONL':'WebSocket'):ip);
  const hz=v=>Number.isFinite(v)?v+' Hz':'—';
  const [freq,rate]=card.querySelectorAll('.rates b');
  put(freq,active?hz(s.refresh_hz):'离线');
  put(rate,active&&s.arrival!=null?s.arrival.toFixed(2)+' Hz':'—');
  put(card.querySelector('.power'),active&&Number.isFinite(s.battery)?s.battery+'%':'—');
  const [ins,mode]=card.querySelectorAll('.corner span');
  put(ins,!active?'离线':s.ins_enabled==null?'INS —':s.ins_enabled?'INS 开启':'INS 关闭');
  put(mode,s.ahrs_fusion_mode==null?'—':s.ahrs_fusion_mode?'九轴':'六轴');
  card.querySelectorAll('.readout b').forEach((el,i)=>put(el,active&&s.received?s.angles[i].toFixed(2)+'°':'—'));
 }
 function paint(){
  frame=0;if(!grid.clientWidth)return;
  for(const {i,draw,c} of models){
   if(c.offscreen)continue;
   const s=samples.get(i);
   if(s.changed||dirty){
    if(!transitions.has(i))draw(s.angles);
    s.changed=false;
   }
   if(dirty||performance.now()-(s.labels||0)>95){updateLabels(i,s,cards.get(i));s.labels=performance.now()}
  }
  dirty=false
 }
 function schedule(){if(!frame)frame=requestAnimationFrame(paint)}
 function layoutGrid(force){
  const conns=getDevices().getConnections(), now=new Set();
  let changed=false;
  for(const c of conns){
   const i=c.ip;if(c.state!=='open')continue;now.add(i);
   if(!online.get(i)){
    online.set(i,true);changed=true;
    samples.set(i,{name:c.name||i,type:c.type,angles:[0,0,0],count:0,start:performance.now()});
    startMotion(i,'connect');electronAPI.sendWSCommand({ip:i,cmd:{cmd:'getSettings'}});
   }
   samples.get(i).name=c.name||i; samples.get(i).type=c.type
  }
  for(const [i,active] of online)if(active&&!now.has(i)){
   online.set(i,false);startMotion(i,'disconnect');changed=true;selected.delete(i);cards.get(i)?.classList.remove("selected")
  }
  if(current&&!now.has(current))current=null;
  if(changed||force){
   document.getElementById('studio-count').textContent=now.size+' 台在线';
   document.getElementById('play-motion').hidden=!now.size;
   reconcile()
  }
 }
 function ingest(ip,data){
  const s=samples.get(ip);if(!s||!data)return;
  if(data.timestamp&&s.last?.timestamp>data.timestamp+1000000){
   electronAPI.sendWSCommand({ip,cmd:{cmd:'getSettings'}})
  }
  if(data.ts===0){
   for(const k of ['refresh_hz','ins_enabled','ahrs_fusion_mode'])if(data[k]!=null)s[k]=data[k];
   dirty=true;schedule()
  }
  const angles=data.eular?.[0];
  if(!Array.isArray(angles)||angles.length!==3||!angles.every(Number.isFinite))return;
  s.last=data;s.angles=angles;s.changed=true;s.received=true;s.battery=data.battery;
  s.count++;schedule()
 }
 setInterval(()=>{
  const now=performance.now();
  for(const [ip,s] of samples)if(online.get(ip)){
   if(now-s.start>=950){s.arrival=s.count*1000/(now-s.start);s.count=0;s.start=now}
  }
  schedule()
 },1000);
 new MutationObserver(()=>{dirty=true;schedule()}).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
 return {layoutGrid,ingest,targets,samples,online,getModelCache:()=>null};
}
