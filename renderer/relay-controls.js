import {clock,Timeline} from './relay-playback.js';
import {escapeHtml as esc} from './utils.js';
import {icon} from './studio-icons.js';

export function sessionControls({page,electronAPI,dialogs,showNotification,start,swap,request}){
 const $=id=>document.getElementById(id);
 const api=electronAPI.relaySession;
 const tools=page.querySelector('.mapTools');
 tools.querySelector('.mapPush').insertAdjacentHTML('beforebegin',`
  <button id="nav-motion" title="实时优先立即显示整批，平滑显示将真实惯导点缓冲约 1 秒">实时优先</button>
  <button id="nav-record" title="录制选中终端的导航数据，同时保留所在串口原始流"><i></i><span>导航录制</span></button>
  <button id="nav-open">${icon('folder')}打开回放</button>
  <button id="nav-export">导出 CSV</button><button id="nav-exit">返回实时</button>`);
 page.querySelector('.mapFooter').insertAdjacentHTML('beforebegin',`
 <div class="navTimeline"><button id="nav-play" aria-label="播放或暂停"></button>
 <span id="nav-time"></span><input type="range" id="nav-seek" aria-label="回放进度" min="0" step="any">
 <span id="nav-total"></span><select id="nav-speed" aria-label="回放倍速">
 ${[.25,.5,1,2,4,8,16].map(n=>`<option value="${n}" ${n===1?'selected':''}>${n}×</option>`).join('')}</select></div>`);
 const record=$('nav-record'),open=$('nav-open'),play=$('nav-play'),seek=$('nav-seek'),speed=$('nav-speed');
 let state={},busy=false,timeline,interval,last,version=0;
 const motion=$('nav-motion');
 let liveSmooth=false;
 function displayMode(enabled){
  page.classList.toggle('smoothRelay',enabled);
  motion.classList.toggle('active',enabled);
  motion.textContent=enabled?'平滑显示':'实时优先';
  if(timeline){
   timeline.setSmooth(enabled);seek.max=Math.ceil(timeline.duration);
   $('nav-total').textContent=timeline.estimated?timeline.rows.length+' 帧':clock(timeline.duration);
   move(timeline.time);
  }else liveSmooth=enabled;
  request();
 }
 motion.onclick=()=>displayMode(!page.classList.contains('smoothRelay'));
 function update(){
  const running=!!state.running;
  record.disabled=busy||state.closing||!!timeline&&!running;
  open.disabled=busy||state.closing;
  $('nav-exit').disabled=$('nav-export').disabled=busy;
  record.classList.toggle('on',running);
  record.querySelector('span').textContent=state.closing?'正在保存…':running?(timeline?'停止实时录制 ':'停止 ')+clock(state.elapsed):'导航录制';
  record.title=running?state.folder+' · '+state.bytes+' B':'录制选中终端的导航数据，同时保留所在串口原始流';
 }
 async function status(){
  const v=version;
  try{const s=await api('status');if(v===version&&!busy){state=s;update()}}catch{}
 }
 setInterval(status,1000);status();
 async function run(fn){
  if(busy)return;
  busy=true;version++;update();
  try{await fn()}catch(e){showNotification(e.message,'error')}
  finally{busy=false;update();status()}
 }
 async function call(action,data){
  const result=await api(action,data);
  if(result.error)throw Error(result.error);
  return result;
 }
 function summary(r){
  if(!r.file)return;
  dialogs.show(`<div class="wjDialog navSummary"><h2>导航录制已保存</h2>
    <p>${r.count.toLocaleString()} 帧　·　${r.pointCount.toLocaleString()} 个惯导点　·　${r.files.length} 个串口　·　最后一帧 ${clock(r.duration)}</p>
    <p>统一 CSV 与各串口的二进制原始流、时间索引已保存到同一目录。</p>
    <p style="user-select:text;overflow-wrap:anywhere">${esc(r.file)}</p>
    <div class="action f"><button id="nav-done" class="primary">完成</button></div></div>`);
  $('nav-done').onclick=()=>dialogs.hide();
 }
 record.onclick=()=>state.running?run(async()=>{summary(await call('stop'));state={}}):start();
 function pause(){
  clearInterval(interval);interval=null;play.innerHTML=icon('play');
 }
 function move(t,playing=false){
  if(!playing)timeline.seekToken={};
  timeline.seek(t);
  seek.value=timeline.time>=timeline.duration?seek.max:timeline.time;
  $('nav-time').textContent=timeline.estimated?'估算 '+(timeline.index)+' 帧':clock(timeline.time);
  request();
  if(timeline.time>=timeline.duration)pause();
 }
 play.onclick=()=>{
  if(interval)return pause();
  if(timeline.time>=timeline.duration)move(0);
  play.innerHTML=icon('pause');last=performance.now();
  interval=setInterval(()=>{
   const now=performance.now();
   move(timeline.time+(now-last)*Number(speed.value),true);last=now;
  },80);
 };
 const restart=document.createElement('button');
 restart.className='spaceRestart';restart.innerHTML=icon('undo')+'重播';
 restart.onclick=()=>{pause();clearTimeout(pending);move(0);play.click()};
 speed.after(restart);
 let pending;
 seek.oninput=()=>{
  pause();clearTimeout(pending);
  pending=setTimeout(()=>move(Number(seek.value)),60);
 };
 seek.onchange=()=>{pause();clearTimeout(pending);move(Number(seek.value))};
 open.onclick=()=>run(async()=>{
  const result=await call('open');
  if(result.canceled)return;
  const rows=[];
  try{
   while(true){
    const batch=await call('read');
    rows.push(...batch.rows);
    open.textContent='载入 '+rows.length;
    if(rows.length>150000){
     await call('unload');
     dialogs.showConfirmation('录制超过 15 万帧','已达到可视化回放上限。仍可将完整数据导出为 CSV。','导出 CSV',ok=>{
      if(ok)$('nav-export').click();
     });
     return;
    }
    if(batch.done)break;
   }
   if(!rows.some(r=>!r.initial))throw Error('没有可回放的有效帧');
   timeline=new Timeline(rows);
   page.classList.add('reviewing');
   seek.max=Math.ceil(timeline.duration);play.disabled=!timeline.duration;
   seek.title=result.names.join(' · ');
   $('nav-total').textContent=timeline.estimated?rows.length+' 帧':clock(timeline.duration);
   pause();swap(timeline);displayMode(!timeline.estimated&&rows.some(r=>r.frame.points?.length>1));
   if(timeline.estimated)showNotification('缺少时间索引，按每秒一帧浏览，无法还原真实速度。','warning');
  }catch(e){await call('close');throw e}
  finally{open.innerHTML=icon('folder')+'打开回放'}
 });
 $('nav-export').onclick=()=>run(async()=>{
  const r=await call('export');
  if(!r.canceled)showNotification('已导出 '+r.count+' 帧 · '+r.file,'success');
 });
 $('nav-exit').onclick=()=>run(async()=>{
  clearTimeout(pending);pause();timeline=null;
  page.classList.remove('reviewing');swap(null);displayMode(liveSmooth);await call('close');
 });
 return (targets,onStart)=>run(async()=>{
  const r=await call('start',targets);
  if(!r.canceled){state=r;onStart(r.seeds)}
 });
}
