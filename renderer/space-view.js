import {TrajectoryStream} from './trajectory-stream.js';
import {metricPlot,surface} from './spatial-plot.js';
import {icon} from './studio-icons.js';

const $=id=>document.getElementById(id);
const time=p=>p.time??p.t;
const num=n=>Number.isFinite(n)?n.toFixed(2):'—';
const button=(id,key,name)=>`<button data-act="${id}" title="${name}">${key?icon(key):''}${name}</button>`;

export function spatialStats(points){
 let horizontal=0,space=0,ascent=0,hasZ=false,ref=null;
 for(let i=0;i<points.length;i++){
  const p=points[i],q=points[i-1];
  if(!q||p.gap){ref=p.z;continue}
  const d=Math.hypot(p.x-q.x,p.y-q.y);horizontal+=d;
  if(!Number.isFinite(p.z)||!Number.isFinite(q.z)){ref=p.z;continue}
  hasZ=true;space+=Math.hypot(d,p.z-q.z);
  // 10 cm 回差过滤气压与卫星高程的小幅抖动。
  if(Math.abs(p.z-ref)>=.1){ascent+=Math.max(0,p.z-ref);ref=p.z}
 }
 const p=points.at(-1);
 let i=points.length-1;
 while(i>0&&!points[i].gap&&time(p)-time(points[i-1])<=1000)i--;
 const dt=p&&time(p)-time(points[i]);
 const speed=dt>=100?Math.hypot(p.x-points[i].x,p.y-points[i].y)*1000/dt:null;
 return [p?horizontal:null,hasZ?space:null,hasZ?ascent:null,speed];
}

export function createSpaceView(page,request,seek,api){
 const nav=!!api,shell=page.querySelector('.mapShell'),body=page.querySelector('.mapBody');
 const tools=document.createElement('div');
 tools.className='mapTools spaceTools';
 const actions=shell.querySelector('.mapTools');
 shell.prepend(tools);
 tools.innerHTML=`<div class="mapModes">${button('2d','grid','二维')}${button('3d','box','三维')}</div>
 <div class="spaceViews"></div><span class="mapPush"></span><button class="mapRetry" hidden>底图不可用 · 重试</button>
 <label><input type="checkbox" name="building" checked>建筑</label>
 <label><input type="checkbox" name="grid" checked>坐标网格</label>
 <label><input type="checkbox" name="projection" checked>地面投影</label>
 <button title="显示或隐藏数据面板" data-act="panel">${icon('sliders')}</button>`;
 // 保留真实采集与设备设置入口，图层选择浮在画布内。
 if(nav){
  const legend=document.createElement('div');legend.className='spaceLegend';
  legend.append(...actions.querySelectorAll('label'));body.append(legend);
  $('nav-target').after($('navigation-status'));
  $('nav-show').before($('nav-record'),$('nav-open'),$('nav-export'),$('nav-exit'));
  $('clear-map').insertAdjacentHTML('beforebegin','<button id="nav-fit-top">'+icon('aim')+'适应窗口</button>');
  tools.querySelector('.mapPush').insertAdjacentHTML('afterend','<label><input type="checkbox" id="geo-mode">高德地图</label>');
  body.querySelector('.mapStack').append($('nav-follow'));
  const settings=document.createElement('details');
  settings.id='nav-options';
  settings.innerHTML='<summary title="地图设置">'+icon('settings')+'</summary><div></div>';
  $('nav-panel').append('终端诊断');
  settings.lastChild.append($('nav-motion'),$('nav-panel'));
  document.addEventListener('pointerdown',e=>{if(!settings.contains(e.target))settings.open=false});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')settings.open=false});
  tools.append(settings,$('nav-full'));
  actions.remove();
  $('nav-info').prepend(page.querySelector('.mapFooter'));
 }else{

  tools.append($('track-full'));
  body.append($('track-chips'));
  const foot=shell.querySelector('.mapFooter');
  body.append($('track-panel-toggle'));
  foot.querySelector('svg')?.remove();foot.prepend($('track-replay'));actions.remove();
 }
 const panel=document.createElement('aside');panel.className='spaceInfo';
 panel.innerHTML=`<section><h3><select aria-label="读数来源"></select><span>当前位置</span></h3>
 <div class="spaceAxes">${['X','Y','Z'].map((s,i)=>`<div><i style="background:${['#3478f6','#12a786','#e89132'][i]}"></i>${s} (m)<b>—</b></div>`).join('')}</div></section>
 <section><h3>轨迹统计</h3>${['水平里程','空间里程','累计爬升','行进速度'].map((s,i)=>`<div class="spaceStat">${s}<b>—</b><small>${i===3?'m/s':'m'}</small></div>`).join('')}</section>
 <section><h3>${nav?'相对高度':'高度曲线'}<small>Z (m)</small></h3><canvas class="profile"></canvas><small class="profileHint"></small></section>`;
 if(nav){body.after(panel);$('nav-info').hidden=true}
 else{
  panel.querySelector('h3').append($('track-panel-toggle'));
  const wrap=document.createElement('div');wrap.className='spaceWrap';body.before(wrap);wrap.append(body,panel);
 }
 const canvas=document.createElement('canvas');canvas.className='spaceCanvas';body.prepend(canvas);
 const hint=document.createElement('small');hint.className='spaceHint';body.append(hint);
 const profile=panel.querySelector('.profile'),selector=panel.querySelector('select'),values=panel.querySelectorAll('b');
 const inputs=Object.fromEntries([...tools.querySelectorAll('input')].map(i=>[i.name,i]));
 const views=tools.querySelector('.spaceViews'),retry=tools.querySelector('.mapRetry');
 let three=true,plane=0,geo=false,online=false,follow=nav,fit=true,failed=false,frame,origin,connected=false,loading=false,timer,serial=0;
 let picked='',options='',from=0,to=0,allowSeek=false,activeMode='';
 const manual=()=>{if(follow){follow=false;request()}};
 const plot=metricPlot(canvas,request,(t,id)=>{if(allowSeek){picked=id;seek(t)}},manual);
 const stream=new TrajectoryStream();
 const post=msg=>{if(connected)frame.contentWindow.postMessage({channel:'wj-geo',...msg},origin,msg.lines?.map(l=>l.points.buffer)||[])};
 function release(){
  stream.clear();serial++;clearTimeout(timer);frame?.remove();frame=null;connected=loading=online=false;
 }
 function fail(){release();failed=true;request()}
 async function open(){
  if(loading||frame||failed)return;
  const token=++serial;loading=true;
  try{
   const url=await api.mapEndpoint();
   if(token!==serial)return;
   if(!url)return fail();
   origin=new URL(url).origin;
   frame=document.createElement('iframe');frame.className='geoView';
   frame.title='高德地图与三维轨迹';frame.sandbox='allow-scripts allow-same-origin';
   frame.src=url;body.prepend(frame);timer=setTimeout(fail,20000);
  }catch{if(token===serial)fail()}
 }
 if(nav)window.addEventListener('message',e=>{
  if(!frame||e.source!==frame.contentWindow||e.origin!==origin||e.data?.channel!=='wj-geo')return;
  switch(e.data.type){
   case 'ready':connected=true;request();break;
   case 'loaded':clearTimeout(timer);online=true;frame.classList.add('loaded');request();break;
   case 'failed':fail();break;
   case 'manual':manual();break;
  }
 });
 retry.onclick=()=>{failed=false;request()};
 function reset(){fit=true;plot.reset()}
 function controls(){
  const key=[three,plane,geo,failed].join();
  if(activeMode===key)return;
  activeMode=key;
  for(const b of tools.querySelectorAll('.mapModes button')){
   const active=(b.dataset.act==='3d')===three;
   b.classList.toggle('active',active);b.setAttribute('aria-pressed',active);
  }
  const map=geo&&!failed;
  const list=three?(map?['斜视','俯视','正向','侧向']:['等轴测','俯视','正视','侧视']):map?[]:['XY 平面','XZ 平面','YZ 平面'];
  views.innerHTML=list.map((name,i)=>`<button data-index="${i}" class="${!three&&plane===i?'active':''}">${name}</button>`).join('');
  inputs.grid.parentElement.hidden=map;
  inputs.building.parentElement.hidden=!map||!three;
  inputs.projection.parentElement.hidden=!three;
  retry.hidden=!(geo&&failed);
 }
 tools.onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.act==='panel'){
   panel.hidden=!panel.hidden;
   if(nav)$('nav-info').hidden=true;
   else $('track-panel-close').click();
  }
  if(['2d','3d'].includes(b.dataset.act))three=b.dataset.act==='3d';
  if(b.dataset.index!=null){
   const i=+b.dataset.index;
   if(online&&geo)post({view:i});
   else if(three)plot.preset(i);
   else plane=i;
  }
  request();
 };
 tools.onchange=request;
 selector.onchange=()=>{picked=selector.value;request()};
 function inspect(lines,range){
  const names=JSON.stringify(lines.map(l=>[l.id,l.name]));
  if(names!==options){
   options=names;selector.replaceChildren(...lines.map(l=>new Option(l.name,l.id)));
   selector.hidden=!lines.length||!nav&&lines.length===1;
  }
  const line=lines.find(l=>l.primary)||lines.find(l=>l.id===picked)||(nav?lines[0]:lines.at(-1)),p=line?.points.at(-1);
  if(line)selector.value=line.id;
  const pts=line?.points||[],stats=spatialStats(pts);
  if(line?.stale||line?.hold||line?.estimated)stats[3]=null;
  [p?p.x+(line.ox||0):null,p?p.y+(line.oy||0):null,p?.z,...stats].forEach((v,i)=>{values[i].textContent=num(v)});
  const box=surface(profile);if(!box)return;
  const {g,w,h}=box;
  const series=lines.filter(l=>l.points.length||l.profile?.length);
  allowSeek=!!range;
  let low=Infinity,high=-Infinity;
  from=range?.[0]??Infinity;to=range?.[1]??-Infinity;
  for(const l of series){
   const data=l.profile||l.points;
   if(!range){from=Math.min(from,time(data[0]));to=Math.max(to,time(data.at(-1)))}
   for(const q of data)if(Number.isFinite(q.z)){low=Math.min(low,q.z);high=Math.max(high,q.z)}
  }
  const color=getComputedStyle(panel).color;
  const empty=low===Infinity;
  panel.querySelector('.profileHint').textContent=empty?(nav?'':'暂无有效高度'):allowSeek?'拖动曲线定位时刻':'当前轨迹 · 各源相对起点高度';
  profile.setAttribute('aria-disabled',String(empty||!allowSeek));
  if(empty){
   if(!nav)return;
   // 无观测时仅绘制参考网格，不给出虚假的高度、时间范围和轨迹。
   const left=39,right=w-9,top=10,bottom=h-20;
   g.save();g.strokeStyle='#879ab566';g.fillStyle=color;g.globalAlpha=.8;
   g.setLineDash([3,4]);g.beginPath();
   for(let i=0;i<=4;i++){
    const x=left+(right-left)*i/4;
    g.moveTo(x,top);g.lineTo(x,bottom);
   }
   for(let i=0;i<=2;i++){
    const y=top+(bottom-top)*i/2;
    g.moveTo(left,y);g.lineTo(right,y);g.fillText('—',18,y);
   }
   g.stroke();g.fillText('—',left,h-7);g.fillText('—',right,h-7);
   g.restore();return;
  }
  if(high-low<.2){high+=.1;low-=.1}
  const x=t=>39+Math.max(0,Math.min(1,(t-from)/Math.max(1,to-from)))*(w-49),y=z=>h-21-(z-low)*(h-32)/(high-low);
  for(const z of [low,(low+high)/2,high]){
   g.fillStyle=color;g.fillText(z.toFixed(1),17,y(z));g.strokeStyle='#879ab54a';g.setLineDash([3,4]);
   g.beginPath();g.moveTo(39,y(z));g.lineTo(w-9,y(z));g.stroke();
  }
  g.setLineDash([]);
  for(const l of series){
   const data=l.profile||l.points;
   g.strokeStyle=l.color;g.lineWidth=l===line?2:1.25;g.beginPath();
   let gap=true;
   for(const q of data){
    if(!Number.isFinite(q.z)){gap=true;continue}
    if(gap||q.gap)g.moveTo(x(time(q)),y(q.z));else g.lineTo(x(time(q)),y(q.z));
    gap=false;
   }
   g.stroke();
  }
  if(Number.isFinite(p?.z)){
   g.fillStyle=line.color;g.beginPath();g.arc(x(line.profile&&range&&nav?range[2]:time(p)),y(p.z),4,0,Math.PI*2);g.fill();
  }
  if(range){
   const t=x(range[2]);g.strokeStyle=color;g.lineWidth=1;g.beginPath();g.moveTo(t,4);g.lineTo(t,h-15);g.stroke();
  }
  g.fillStyle=color;g.fillText('0 s',40,h-7);g.textAlign='right';g.fillText(((to-from)/1000).toFixed(1)+' s',w-5,h-7);
 }
 function scrub(e){if(profile.getAttribute('aria-disabled')!=='true'&&allowSeek&&to>from)seek(from+Math.max(0,Math.min(1,(e.offsetX-39)/(profile.clientWidth-49)))*(to-from))}
 profile.onpointerdown=e=>{profile.setPointerCapture(e.pointerId);scrub(e)};
 profile.onpointermove=e=>{if(profile.hasPointerCapture(e.pointerId))scrub(e)};
 function draw(lines,onMap=false,range=null,bounds=null){
  geo=onMap;

  const readings=lines.filter(l=>!l.marker);
  const main=lines.find(l=>l.emphasis&&l.points.length)||(nav?null:readings.find(l=>l.primary))||readings.find(l=>l.id===picked)||(nav?readings[0]:readings.at(-1));
  if(nav&&main?.tag===''){
   const prefix=main.id.slice(0,main.id.lastIndexOf('/')+1);
   const other=lines.find(l=>l.tag&&l.id.startsWith(prefix));
   if(other){main.tag=other.tag;other.tag=''}
  }
  for(const line of lines)line.primary=line===main;
  const valid=lines.filter(l=>l.points.length);
  if(geo&&valid.length){
   open();
   if(connected){
    const payload=valid.map(l=>stream.packet(l));
    post({lines:payload,three,buildings:inputs.building.checked,projection:inputs.projection.checked,
     night:document.documentElement.dataset.theme==='dark',follow,fit,bounds:bounds?.geo});
    fit=false;
   }
  }else if(!valid.length&&connected)post({hide:true});
  controls();
  const mode=three?'3d':geo&&!failed?'xy':['xy','xz','yz'][plane];
  const mapped=online&&geo&&valid.length>0;
  // 隐藏时保留地图视口尺寸，避免 SDK 在零宽高下反投影。
  if(frame)frame.style.visibility=geo&&valid.length?'visible':'hidden';
  const useDefault=!mapped&&mode==='xy'&&geo&&failed;
  const metric=!mapped&&!useDefault;
  canvas.hidden=!metric;
  body.classList.toggle('customSpace',!useDefault);body.classList.toggle('onlineSpace',mapped);
  hint.textContent=mapped?(three?'左键平移　右键旋转与倾斜　滚轮缩放':'拖动平移　滚轮缩放'):geo&&valid.length&&!failed?'高德地图加载中 · 局部米制坐标':geo&&failed&&metric?'底图不可用 · 局部米制坐标':metric?(three?'左键旋转　右键平移　滚轮缩放':'拖动平移　滚轮缩放'):'';
  if(metric)plot.draw(valid.filter(l=>!l.marker).sort((a,b)=>Number(a.primary)-Number(b.primary)),{
   mode,grid:inputs.grid.checked,projection:inputs.projection.checked,follow,range,nav,bounds:bounds?.metric
  });
  allowSeek=!!range;
  if(!panel.hidden)inspect(readings,range);
  return useDefault;
 }
 const resize=new ResizeObserver(request);resize.observe(body);resize.observe(profile);
 new MutationObserver(request).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
 return {draw,reset,
  session(replay){stream.clear();post({clear:true});follow=!replay;reset()},
  clear(ids){for(const id of ids)stream.cursors.delete(id);post({remove:ids});reset()},
  grid:()=>inputs.grid.checked,following:()=>follow,
  toggleFollow(){follow=!follow;if(follow)reset();request()},
  fit(){follow=false;reset()},
  zoom(k){if(online&&geo)post({zoom:k});else plot.zoom(k)},
  diagnostics(){const info=$('nav-info');info.hidden=!info.hidden;panel.hidden=!info.hidden;request()},
  custom:()=>body.classList.contains('customSpace')};
}
