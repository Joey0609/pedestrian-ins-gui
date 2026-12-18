import {escapeHtml as esc} from './utils.js';
import {icon} from './studio-icons.js';
import {modalCloseButton} from './dialogs.js';

const rates=[1200,2400,4800,9600,19200,38400,57600,115200];
const fmt=(n,precision=2)=>Number.isFinite(n)?n.toFixed(precision):'—';
const hex=n=>'0x'+n.toString(16).toUpperCase().padStart(8,'0');
const age=s=>s.ageMs==null?'从未收到':s.ageMs+' ms';
const source=(title,s,label)=>'<div class="relaySource '+(s.valid?'valid':'')+'"><b>'+title+'</b><span>'+(s.valid?label:'无有效数据')+'</span><small>'+age(s)+'</small></div>';
function terminal(n){
 const {imu,rtk,gp21}=n;
 const pos=p=>fmt(p.lat,7)+'°, '+fmt(p.lon,7)+'° · '+p.sats+' 星';
 return `<div class="racBlock"><div class="f"><b>RAC ${hex(n.rac)}</b>
 <span class="${n.online?'liveTag':''}">${n.online?'在线':'已断流'}</span>
 <small>手机 ${!n.online?'—':n.phone?'在线':'离线'}</small>
 <small>${n.batteryMv?fmt(n.batteryMv/1000,3)+' V':'—'}</small><small>${fmt(n.rate)} Hz</small></div>
 ${source('INS',imu,[imu.x,imu.y,imu.z].map(x=>fmt(x)).join(' / ')+' m · '+(imu.locked?'已定北 '+fmt(imu.northDeg)+'°':'相对方向'))}
 ${source('RTK',rtk,rtk.fixName+' · '+pos(rtk))}
 ${source('GP21',gp21,pos(gp21)+' · HDOP '+fmt(gp21.hdop))}
 <small>IMU ${fmt(n.pointRate)} Hz　批次 ${n.points.length}/10　累计 ${n.pointCount} 点　保活 ${n.holds}　IMU 异常 ${n.imuErrors}</small>
 <small>序号 ${n.seq}　有效帧 ${n.count}　估计缺帧 ${n.lost}　重复 ${n.duplicates}　乱序 ${n.late}　序列中断 ${n.breaks}</small></div>`
}
function preferenceKey(p){
 return 'wj.serial.v1.'+[p.vendorId,p.productId,p.serialNumber||p.path].join('/');
}
function preference(p){
 try{return JSON.parse(localStorage.getItem(preferenceKey(p)))||{}}catch{return {}}
}
export function serialDiscovery({devices,electronAPI:api,dialogs,listConns,showNotification}){
 const trigger=document.getElementById('btn-scan-serial');
 let session=null,updating=false;
 api.onRelayNotice?.(n=>showNotification(n.path+' · '+n.message,n.error?'error':'info'));
 async function refresh(){
  if(updating||!api.relayState)return;
  updating=true;
  try{
   const ports=await api.relayState();
   window.dispatchEvent(new CustomEvent('relay-snapshot',{detail:ports}));
   const recording=ports.some(p=>p.recording||p.navigationRecording);
   trigger.classList.toggle('relayRecording',recording);
   const title=recording?'LoRa 录制中':ports.length?'串口 · LoRa '+ports.length:'扫描串口';
   const text=trigger.querySelector('.btn-text');if(text.textContent!==title)text.textContent=title;
   if(!session||!session.footer.isConnected)return;
   for(const el of session.rows){
    const p=ports.find(x=>x.path===el.path);
    if(!p){
     if(el.receiver&&!el.busy)setIdle(el,'已停止监听');
     continue
    }
    if(!el.receiver){
     el.receiver=true;el.options.hidden=true;el.action.hidden=true;
     el.info.textContent='LoRa · E22　'+p.baudRate+' bps · 8N1';
     el.controls.hidden=false
    }
    el.rec.textContent=p.recording?'停止录制':'录制原始流';
    el.rec.classList.toggle('running',!!p.recording);
    el.rec.dataset.action=p.recording?'stop':'record';
    el.release.disabled=!!p.recording||p.navigationRecording;
    el.rec.disabled=p.navigationRecording&&!p.recording;
    if(el.rec.disabled)el.rec.textContent='导航录制中';
    el.release.title=p.navigationRecording?'请在导航地图停止录制':'';
    el.badge.textContent=p.nodes.length?p.nodes.filter(n=>n.online).length+' / '+p.nodes.length+' 个终端在线':'等待远端数据';
    el.stats.textContent='收到 '+p.stats.frames+' 帧　CRC 错误 '+p.stats.crcErrors+'　格式异常 '+p.stats.formatErrors+
     '　跳过 '+p.stats.skipped+' B'+(p.recording?'　已录制 '+p.recording.bytes+' B':'');
    el.stats.title=p.recording?.file||'';
    const signature=JSON.stringify(p.nodes);
    if(el.signature!==signature){
     el.signature=signature;
     el.nodes.innerHTML=p.nodes.map(terminal).join('')
    }
   }
  }catch(e){if(session)session.footer.textContent=e.message}
  finally{updating=false}
 }
 if(api.relayState){setInterval(refresh,1000);refresh()}
 function setIdle(el,message){
  el.receiver=false;el.controls.hidden=true;el.action.hidden=false;el.options.hidden=false;
  el.badge.textContent=message;el.info.textContent=el.description;el.action.textContent='识别';
  el.action.onclick=()=>{
   if(el.mode.value==='esp'&&!window.confirm('仅限已确认的 ESP 设备。连接将发送心跳和设备查询命令。继续吗？'))return;
   probe(el,el.mode.value)
  };
 }
 function build(p){
  const card=document.createElement('div'),pref=preference(p);
  card.className='portCard';
  card.innerHTML=`<div class="portLine">${icon('usb')}<div><b>${esc(p.path)}</b><small class="portInfo"></small></div>
   <span class="portStatus"></span><div class="portOpts"><select aria-label="端口类型"><option value="auto">自动识别</option><option value="lora">LoRa 监听</option><option value="esp">指定 ESP</option></select>
   <select aria-label="LoRa 波特率">${rates.map(r=>'<option>'+r+'</option>').join('')}</select></div>
   <button class="outline doProbe">识别</button></div>
   <div class="portControls" hidden><div class="relayOps"><small></small><button class="outline recRaw">录制原始流</button><button class="outline release">断开</button></div><div class="nodes"></div></div>`;
  const q=s=>card.querySelector(s);
  const el={card,path:p.path,port:p,info:q('.portInfo'),badge:q('.portStatus'),options:q('.portOpts'),mode:q('select'),rate:q('select+select'),
    action:q('.doProbe'),controls:q('.portControls'),stats:q('.relayOps small'),nodes:q('.nodes'),release:q('.release'),rec:q('.recRaw'),
    description:p.friendlyName||p.manufacturer||'串口设备'};
  el.rate.value=String(rates.includes(pref.baudRate)?pref.baudRate:9600);
  el.mode.onchange=()=>{el.rate.hidden=el.mode.value==='esp';el.action.textContent=el.mode.value==='lora'?'开始监听':el.mode.value==='esp'?'连接 ESP':'识别'};
  el.release.dataset.action='release';
  for(const b of [el.rec,el.release])b.onclick=async()=>{
   if(el.busy)return;
   el.busy=true;b.disabled=true;
   try{
    const result=await api.relayControl(p.path,b.dataset.action);
    if(result?.error)showNotification(result.error,'error')
   }catch(e){showNotification(e.message,'error')}
   finally{el.busy=false;b.disabled=false;await refresh()}
  };
  setIdle(el,'待识别');return el
 }
 async function probe(el,mode){
  if(el.busy)return;
  const state=session;
  el.busy=true;el.card.classList.add('probing');el.action.disabled=true;el.mode.disabled=el.rate.disabled=true;
  const p=el.port,pref=preference(p);
  el.badge.textContent=mode==='esp'?'正在握手':'正在监听';
  try{
   const res=await api.probeSerialPort({path:p.path,mode,baudRate:+el.rate.value,espHint:pref.type==='serial'||/^303a$/i.test(p.vendorId||'')});
   if(res.ok){
    try{localStorage.setItem(preferenceKey(p),JSON.stringify({type:res.type,baudRate:res.baudRate}))}catch{}
    if(res.type==='serial'){
     await listConns();el.options.hidden=true;el.badge.textContent='ESP 已连接';
     el.info.textContent='USB JSONL v1 · '+(res.deviceInfo?.deviceid||p.path);
     el.action.textContent='查看';el.action.onclick=()=>{dialogs.hide();devices.switchToPage(p.path)}
    }else await refresh()
   }else setIdle(el,res.error||'未识别')
  }catch(e){setIdle(el,e.message)}
  finally{
   el.card.classList.remove('probing');el.busy=false;el.action.disabled=false;el.mode.disabled=el.rate.disabled=false;
   if(session===state)el.mode.onchange && !el.options.hidden && el.mode.onchange()
  }
 }
 async function open(){
  dialogs.show(`<div class="wjDialog relayDialog"><h2>扫描串口 ${modalCloseButton('closePorts')}</h2>
  <p>自动识别先监听数据。静默的 E22 请选择「LoRa 监听」。只有确认是 ESP 时才手动指定 ESP 发送握手命令。</p>
  <div class="portList"></div><div class="action f"><small id="scanCount">正在枚举串口…</small>
  <button class="outline" id="rescanPorts">重新扫描</button><button class="primary" id="finishPorts">完成</button></div></div>`);
  const q=s=>dialogs.content.querySelector(s),list=q('.portList');
  const state=session={rows:[],footer:q('#scanCount')};
  q('#closePorts').onclick=q('#finishPorts').onclick=dialogs.hide;
  const rescan=q('#rescanPorts');rescan.disabled=true;rescan.onclick=open;
  try{
   const ports=await api.listSerialPorts();if(state!==session)return;
   const active=await api.relayState();if(state!==session)return;
   for(const r of active)if(!ports.some(p=>p.path===r.path))ports.push({path:r.path});
   state.rows=ports.map(build);list.append(...state.rows.map(r=>r.card));await refresh();
   let cursor=0,done=0;
   const progress=()=>state.footer.textContent=ports.length?'已检查 '+done+' / '+ports.length+'　关闭窗口后继续接收与录制':'未发现串口';
   progress();
   async function worker(){
    while(state===session&&cursor<state.rows.length){
     const el=state.rows[cursor++];
     if(!el.receiver){
      const saved=preference(el.port);
      if(saved.type==='lora'&&el.port.serialNumber){el.mode.value='lora';await probe(el,'lora')}
      else await probe(el,'auto')
     }
     done++;progress()
    }
   }
   await Promise.all(Array.from({length:Math.min(6,ports.length)},worker))
  }catch(e){state.footer.textContent=e.message}
  finally{rescan.disabled=false}
 }
 return {open,reset:()=>{session=null}}
}
