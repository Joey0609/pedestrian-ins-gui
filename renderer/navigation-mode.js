import {mountRelayStatus,guidance} from './relay-status.js';
import {displayScheduler} from './trajectory-stream.js';
import {createSpaceView} from './space-view.js';
import {sessionControls} from './relay-controls.js';
import {icon} from './studio-icons.js';
import {escapeHtml as esc} from './utils.js';
import {createPlot} from './relay-canvas.js';
import {sources,locationOf,mercator,startTrack,appendFrame,breakTrack,distance,visiblePoints} from './relay-track.js';

const $=id=>document.getElementById(id);
const label={imu:'惯导',rtk:'RTK',gp21:'GP21',local:'局部'};
const button=(id,key,title,text='')=>`<button id="${id}" title="${title}" aria-label="${title}">${icon(key)}${text}</button>`;
const hex=n=>n.toString(16).padStart(8,'0').toUpperCase();
const age=p=>p.ageMs==null?'未收到':(p.ageMs/1000).toFixed(1)+' s';
const format=(n,unit)=>Number.isFinite(n)?n.toFixed(2)+' '+unit:'—';
const caption=d=>d.path+' · RAC '+hex(d.rac);

function diagnostics(d){
 const {imu,rtk,gp21}=d.frame;
 const status=(p,value)=>!d.online?'断流':p.valid?value:p.ageMs>3000?'过期':'无效';
 const row=(k,p,v)=>`<div><b>${label[k]}</b>${esc(status(p,v))}<small>${age(p)}</small></div>`;
 return `<section><strong>${esc(caption(d))}</strong><span class="${d.online?'liveTag':''}">${d.online?'在线':'离线'}</span>
 <p>${d.track?'起点 · '+label[d.track.source]+(d.visible?'':' · 已隐藏'):'未建立起点'}　手机 ${!d.online?'—':d.frame.phone?'在线':'离线'}</p>
 ${row('imu',imu,d.frame.hold?'缓存保活':imu.locked?'锁锚 '+imu.northDeg.toFixed(1)+'°':'相对航向')}
 ${row('rtk',rtk,rtk.fixName+' · '+rtk.sats+' 星')}
 ${row('gp21',gp21,gp21.sats+' 星 · HDOP '+(gp21.hdop??'—'))}
 <p>LoRa ${format(d.rate,'Hz')}　轨迹 ${format(d.pointRate,'Hz')}</p>
 <div>${d.frame.initial?'起点快照':'本批 '+(d.frame.points?.length??0)+' / 10'}　利用率 ${format(d.utilization,'%')}</div>
 <div>累计 ${d.count??0} 帧 · ${d.pointCount??0} 点　保活 ${d.holds??0}</div>
 <div>IMU 异常 ${d.imuErrors??0}　缺帧率 ${format(d.count?100*d.lost/(d.lost+d.count):null,'%')}</div>
 <p>${d.frame.batteryMv?format(d.frame.batteryMv/1000,'V'):'—'}　序号 ${esc(String(d.frame.seq))}</p>
 缺帧 ${d.lost??'—'}　重复 ${d.duplicates??'—'}　串口 CRC 错误 ${d.crc??'—'}</section>`;
}

export function createNavigationMode({electronAPI,dialogs,showNotification}){
 let portsOnline=[],highlighted='',statusPanel;
 const liveDevices=new Map(),layers=new Set(['imu','rtk']);
 let devices=liveDevices,review,record,liveTarget,liveMode;
 let space,timer,plot,page,target,mode='auto',options='';
 const selected=()=>[...devices.values()].filter(d=>!target.value||d.id===target.value);
 const schedule=displayScheduler(render);
 function request(){
  if(page?.classList.contains('active'))schedule();
 }
 function receive(path,frame,snapshot=false){
  const id=path+'/'+frame.rac;
  let d=liveDevices.get(id);
  if(!d){d={path,id,rac:frame.rac};liveDevices.set(id,d)}
  if(snapshot&&d.frame&&frame.receivedAt<d.frame.receivedAt)return d;
  if(!snapshot&&d.track)appendFrame(d.track,frame);
  d.frame=frame;d.online=frame.online??true;
  return d;
 }
 function refresh(ports){
  portsOnline=ports.map(p=>p.path);
  const active=new Set();
  for(const p of ports)for(const n of p.nodes){
   const d=receive(p.path,n,true);
   active.add(d);
   Object.assign(d,{pointRate:n.pointRate,pointCount:n.pointCount,count:n.count,holds:n.holds,imuErrors:n.imuErrors,utilization:n.utilization,rate:n.rate,lost:n.lost,duplicates:n.duplicates,crc:p.stats.crcErrors});
  }
  for(const d of liveDevices.values()){
   if(active.has(d))continue;
   if(d.track){d.online=false;d.rate=0;breakTrack(d.track)}
   else liveDevices.delete(d.id);
  }
  request();
 }
 function live(d){
  if(!d.online)return null;
  if(review)return d.frame;
  const elapsed=Math.max(0,Date.now()-d.frame.receivedAt-(d.frame.elapsed||0));
  const frame={...d.frame};
  for(const k of sources){
   const p=frame[k];
   if(p.ageMs==null)continue;
   const ageMs=p.ageMs+elapsed;
   frame[k]=ageMs>3000?{...p,ageMs,valid:false,fixed:false}:{...p,ageMs};
  }
  return frame;
 }
 function show(list,recording=false){
  if(!list.length)return showNotification('请先连接 LoRa 终端','warning');
  const todo=recording?list:list.filter(d=>!d.track);
  const waiting=todo.filter(d=>!live(d)?.rtk.fixed);
  function commit(choice){
   const plan=[];
   for(const d of todo){
    const f=live(d);
    const source=f?.rtk.fixed?'rtk':choice;
    const track=f&&source&&startTrack(f,source);
    if(!track||devices.get(d.id)!==d)return showNotification('定位状态已变化，请检查终端后重试','warning');
    plan.push([d,track]);
   }
   if(recording){
    return record(plan.map(([d,t])=>({port:d.path,rac:d.rac,source:t.source})),seeds=>{
     for(const {port,frame,source} of seeds){
      const d=liveDevices.get(port+'/'+frame.rac);
      if(!d)continue;
      d.track=startTrack(frame,source);d.visible=true;
      if(d.frame.receivedAt>frame.receivedAt)appendFrame(d.track,d.frame);
     }
     mode='auto';space.reset();plot.reset();render();
    });
   }
   for(const [d,t] of plan)d.track=t;
   for(const d of list)d.visible=true;
   mode='auto';space.reset();plot.reset();render();
  }
  if(!waiting.length)return commit();
  const ok=waiting.every(d=>live(d)?.gp21.valid);
  dialogs.show(`<div class="wjDialog originDialog"><h2>RTK 暂不可用于初始化</h2>
   <p>${waiting.map(d=>esc(caption(d))).join('、')} 尚无 narrow_int 解。其他已固定的终端使用各自的 RTK 起点。</p>
   <p>${ok?'使用 GP21 作为地理起点，或选择局部坐标。':'部分终端没有有效 GP21 定位，可单独选择终端，或使用局部坐标。'}局部轨迹从 (0, 0) 开始，恢复定位后不会自动迁移。</p>
   <div class="action f"><button class="outline" id="waitFix">稍后再试</button><button class="outline" id="useLocal">局部坐标</button>
   <button class="primary" id="useGP" ${ok?'':'disabled'}>使用 GP21</button></div></div>`);
  $('waitFix').onclick=()=>dialogs.hide();
  $('useGP').onclick=()=>{dialogs.hide();commit('gp21')};
  $('useLocal').onclick=()=>{dialogs.hide();commit('local')};
 }
 function render(){
  if(!page.classList.contains('active'))return;
  const all=[...devices.values()];
  const html=all.map(d=>{
   const duplicate=all.some(o=>o!==d&&o.rac===d.rac);
   return `<option value="${esc(d.id)}">${esc(duplicate?d.path+' · '+hex(d.rac):'RAC '+hex(d.rac))}</option>`;
  }).join('');
  if(options!==html){
   options=html;const old=target.value;
   target.innerHTML='<option value="">全部终端</option>'+html;
   target.value=devices.has(old)?old:'';
  }
  const list=selected(),only=list.length===1?list[0]:null;
  const rows=list.map(d=>({d,f:live(d)}));
  if(!rows.some(r=>r.d.id===highlighted)||only)highlighted='';
  const hasGeo=d=>{const f=live(d);return d.visible?!!d.track.origin:!!f&&!!locationOf(f)};
  const geo=mode!=='metric'&&list.some(hasGeo);
  const lines=[];
  const smooth=page.classList.contains('smoothRelay');
  const cutoff=smooth?(review?.time??Date.now())-1000:Infinity;
  let more=false,shown;
  let local=0;
  for(const d of list){
   const f=live(d),t=d.track;
   const name=only?'':hex(d.rac)+([...devices.values()].some(o=>o!==d&&o.rac===d.rac)?' '+d.path:'');
   if(d.visible){
    if(geo&&!t.origin){local++;continue}
    let first=true;
    for(const key of sources){
     if(!layers.has(key)||(!t[key].points.length&&!review?.profile(d.id+'/'+key)?.length))continue;
     const points=key==='imu'?visiblePoints(t.imu.points,cutoff):t[key].points;
     if(points.length<t[key].points.length)more=true;
     if(!points.length){
      if(review)lines.push({id:d.id+'/'+key,key,title:(only?'':name+' · ')+label[key],points});
      continue;
     }
     if(key==='imu')shown=points.at(-1);
     lines.push({id:d.id+'/'+key,revision:t[key].revision,delay:smooth?1000:0,hold:key==='imu'&&f?.hold,estimated:review?.estimated,tag:first?name:'',title:(only?'':name+' · ')+label[key],key,name:first?name:'',points,stale:!f?.[key].valid||t[key].gap});
     first=false;
    }
    // GP21 可独立于手机持续定位。关闭其历史图层时仍保留兜底位置。
    if(f?.gp21.valid&&!layers.has('gp21')&&t.origin&&!f.rtk.fixed&&(!f.imu.valid||first)){
     const point=t.gp21.points.at(-1);
     if(point)lines.push({id:d.id+'/fallback',marker:true,key:'gp21',name,points:[{...point,gap:true}]});
    }
   }else if(f&&geo){
    const p=locationOf(f);
    if(p)lines.push({id:d.id+'/marker',marker:true,key:p===f.rtk?'rtk':'gp21',name,points:[{geo:mercator(p),gap:true}]});
   }
  }
  if(more&&!review&&!timer)timer=setTimeout(()=>{timer=null;request()},33);
  const fallback=space.draw(lines.map(l=>({...l,emphasis:!!highlighted&&l.id.startsWith(highlighted+'/'),name:l.title||l.name,profile:review?.profile(l.id),
    color:{imu:'#3478f6',rtk:'#12a786',gp21:'#e89132'}[l.key]})),geo,review?[0,review.duration,review.time]:null,review?.bounds(target.value,layers,geo));
  const result=fallback?plot.draw(lines,geo):{credit:'',px:0,scale:'',follow:space.following()};
  if(!result)return;
  $('map-scale').style.width=result.px+'px';$('map-scale').textContent=result.scale;
  $('nav-credit').textContent=result.credit;
  $('nav-follow').classList.toggle('active',result.follow);
  $('geo-mode').checked=geo;
  $('geo-mode').disabled=!list.some(hasGeo);
  $('geo-mode').parentElement.title=list.some(hasGeo)?'显示高德地图':'暂无有效地理起点，使用米制画布';
  $('nav-show').textContent=list.some(d=>!d.visible)?'显示轨迹':list.length?'隐藏轨迹':'显示轨迹';
  $('nav-show').disabled=!list.length;
  $('clear-map').disabled=!list.some(d=>d.track);
  const f=only&&live(only),t=only?.visible&&only.track;
  const hasPoints=lines.some(l=>!l.marker&&l.points.length);
  statusPanel(rows,review?[]:portsOnline,review);
  $('nav-hint').textContent=guidance(rows,portsOnline,!!review,local,more,hasPoints);
  $('nav-hint').classList.toggle('centerHint',!lines.length);
  if(!$('nav-info').hidden){
   const info=list.map(d=>diagnostics(d)).join('')||'<p>暂无终端</p>';
   if($('nav-details').innerHTML!==info)$('nav-details').innerHTML=info;
  }
  $('nav-info').querySelector('.mapFooter').hidden=!t;
  const a=t&&(layers.has('imu')?shown:visiblePoints(t.imu.points,cutoff).at(-1)),b=t?.rtk?.points.at(-1);
  const values=[a?a.meters:null,b?t.rtk.meters:null,a&&b&&f?.rtk.fixed&&f.imu.valid&&a.rx===b.time?distance(a,b):null,!review?.estimated&&f?.imu.valid&&!f.hold&&a?a.speed:null];
  values.forEach((v,i)=>$('distance-'+i).textContent=format(v,i===3?'m/s':'m'));
 }

 function initialize(){
  page=$('page-navigation');page.classList.add('mapPage');
  page.innerHTML=`<div class="mapHeading"><h2>导航地图</h2>
   <select id="nav-target" aria-label="LoRa 终端"><option value="">全部终端</option></select>
   <span class="mapPush"></span><button id="nav-show">显示轨迹</button>
   ${button('clear-map','undo','仅清空选中终端的显示轨迹','清空轨迹')}
   </div>
   <div class="mapShell"><div class="mapTools">
   ${sources.map(k=>`<label><input type="checkbox" id="nav-${k}" ${layers.has(k)?'checked':''}>${label[k]}</label>`).join('')}
   <span class="mapPush"></span><span id="navigation-status"></span>
   ${button('nav-follow','target','跟随终端')}${button('nav-panel','terminal','终端详情')}${button('nav-full','expand','全屏')}</div>
   <div class="relayBody"><div class="mapBody"><canvas id="navigation-curve"></canvas>
   <div class="north">N<span>▲</span></div><div id="map-scale"></div><div id="nav-hint"></div>
   <button id="nav-credit"></button><div class="mapStack">${button('nav-plus','plus','放大')}${button('nav-minus','minus','缩小')}${button('map-fit','aim','适应窗口')}</div></div>
   <aside id="nav-info"><button id="nav-back">‹ 返回终端状态</button><article id="nav-details"></article></aside></div>
   <div class="mapFooter">${['惯导里程','RTK 里程','水平偏差','惯导速度'].map((v,i)=>`<div>${v}<b id="distance-${i}">—</b></div>`).join('')}</div></div>`;
  target=$('nav-target');
  record=sessionControls({page,electronAPI,dialogs,showNotification,request,
   start:()=>show(selected().filter(d=>d.online),true),
   swap:timeline=>{
    if(timeline){liveTarget=target.value;liveMode=mode}
    review=timeline;devices=timeline?.devices||liveDevices;
    target.value='';mode=timeline?'auto':liveMode;space.session(!!timeline);plot.reset();render();
    if(!timeline&&devices.has(liveTarget)){target.value=liveTarget;render()}
   }
  });
  plot=createPlot($('navigation-curve'),request);
  space=createSpaceView(page,request,t=>{
   if(!review)return;
   $('nav-seek').value=t;$('nav-seek').onchange();
  },electronAPI);
  statusPanel=mountRelayStatus(page,id=>{target.value=id;target.onchange()},id=>{
   if(id!==highlighted){highlighted=id;request()}
  });
  target.onchange=()=>{mode='auto';space.reset();plot.reset()};
  $('nav-show').onclick=()=>{
   const list=selected();
   if(list.every(d=>d.visible)){
    for(const d of list)d.visible=false;
    space.reset();plot.reset();render();
   }else show(list);
  };
  $('clear-map').onclick=()=>{
   const list=selected().filter(d=>d.track);
   dialogs.showConfirmation('清空轨迹','将清除 '+list.length+' 台终端的显示轨迹和起点。串口录制继续，设备状态保持不变。','清空',ok=>{
    if(!ok)return;
    space.clear(list.flatMap(d=>sources.map(k=>d.id+'/'+k)));
    for(const d of list){d.track=null;d.visible=false}
    mode='auto';space.reset();plot.reset();render();
   });
  };
  for(const k of sources)$('nav-'+k).onchange=e=>{
   if(e.target.checked)layers.add(k);
   else if(layers.size>1)layers.delete(k);
   else {e.target.checked=true;showNotification('至少保留一个图层','warning')}
   if(review)space.reset();
   request();
  };
  $('geo-mode').onchange=e=>{mode=e.target.checked?'auto':'metric';space.reset();plot.reset()};
  $('nav-back').onclick=space.diagnostics;
  $('nav-panel').onclick=()=>{space.diagnostics();$('nav-options').open=false};
  $('nav-fit-top').onclick=()=>$('map-fit').click();
  const shell=page.querySelector('.mapShell');
  $('nav-full').onclick=()=>{shell.classList.toggle('expanded');request()};
  document.addEventListener('keydown',e=>{if(e.key==='Escape')shell.classList.remove('expanded')});
  $('nav-follow').onclick=()=>space.custom()?space.toggleFollow():plot.follow();
  $('map-fit').onclick=()=>space.custom()?space.fit():plot.fit();
  $('nav-plus').onclick=()=>space.custom()?space.zoom(1.5):plot.zoom(1.5);
  $('nav-minus').onclick=()=>space.custom()?space.zoom(1/1.5):plot.zoom(1/1.5);
  $('nav-credit').onclick=plot.retry;
  new ResizeObserver(request).observe($('navigation-curve'));
  window.addEventListener('relay-snapshot',e=>refresh(e.detail));
  electronAPI.onRelayFrame(({path,frame})=>{receive(path,frame);if(!review)request()});
 }
 return {initialize,resize:render};
}
