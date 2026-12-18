import {icon} from './studio-icons.js';
import {escapeHtml} from './utils.js';
import {modalCloseButton} from './dialogs.js';

// 单元仅表示扫描顺序，地址仅出现在识别成功的设备列表。
export function createIpScan({ips,subnet,electronAPI,dialogs,showNotification,listConns,devices}){
 const count=ips.length,limit=Math.min(count,256);
 const state={type:'ips',running:false,disposed:false,completed:0};
 const close=()=>{state.dispose();dialogs.hide()};
 dialogs.show(`<div class="wjDialog ipDialog"><h2>扫描 IP ${modalCloseButton('closeScan')}</h2>
 <div class="scanner"><div><div class="f"><b id="scanState" class="f">${icon('wifi')}正在扫描</b><small>${escapeHtml(subnet)}</small><span class="push" id="scanCount">0%</span></div>
 <div class="meter"><div id="scanProgress"></div></div>
 <div class="field"><div id="beam"></div><div id="ipGrid" aria-hidden="true">${'<i></i>'.repeat(limit)}</div></div>
 <div class="f key">${['扫描中','惯导设备','主机响应','无响应'].map((x,i)=>'<span><i style="background:'+['#4893ff','#09ac84','#e5a342','#949fae'][i]+'"></i>'+x+'</span>').join('')}</div></div>
 <div class="scanSide"><h3>发现设备 <span class="push" id="foundCount">0</span></h3><div id="found" aria-live="polite"></div>
 <p id="scanInfo"></p><div class="action f"><button class="outline" id="dismissScan">关闭</button><button id="scanAgain" class="primary">停止扫描</button></div></div></div></div>`,{onRequestClose:close});
 const root=dialogs.content,$=id=>root.querySelector('#'+id);
 const grid=$('ipGrid'),beam=$('beam'),found=$('found'),control=$('scanAgain');
 const addresses=new Set(ips),results=new Map(),hits=new Set();
 const cells=[...grid.children].map((cell,i)=>({cell,phase:(i%16+.16+.68*((i*37)%101)/101)/16})).sort((a,b)=>a.phase-b.phase);
 let frame=0,progress=0,stop=false;
 function draw(){
  const ratio=count?results.size/count:0;
  progress+=Math.min(.032,(ratio-progress)*.18);
  const w=grid.clientWidth;
  beam.style.transform='translateX('+(15+progress*(w-30)-.192*w)+'px)';
  const values=[...results.values()];
  for(let i=0;i<limit;i++){
   const {cell,phase}=cells[i];
   const first=Math.floor(i*count/limit),end=Math.floor((i+1)*count/limit);
   const batch=values.slice(first,end);
   const kind=batch.includes('hit')?'hit':batch.includes('ping')?'ping':'done';
   cell.className=batch.length&&(!state.running||phase<=progress)?kind:state.running&&phase<progress+.065?'busy':'';
  }
  $('scanProgress').style.width=ratio*100+'%';$('scanCount').textContent=Math.floor(ratio*100)+'%';
  $('scanInfo').textContent='已检查 '+results.size+' / '+count+' 个地址，发现 '+hits.size+' 台设备。';
  if(state.running&&!state.disposed)frame=requestAnimationFrame(draw);
 }
 state.result=({ip,status})=>{
  if(!state.running||state.disposed||stop||!addresses.has(ip)||hits.has(ip))return;
  const hit=status==='green'||status==='matched';
  results.set(ip,hit?'hit':['offline','red'].includes(status)?'done':'ping');
  state.completed=results.size;
  if(!hit)return;
  if(!hits.size)found.replaceChildren();
  hits.add(ip);$('foundCount').textContent=hits.size;
  const row=document.createElement('div');row.className='row';
  const name=devices.getDeviceName(ip);
  row.innerHTML='<div><b>'+escapeHtml(name===ip?'惯导设备':name)+'</b><small>'+escapeHtml(ip)+'</small></div><button>查看</button>';
  row.querySelector('button').onclick=async()=>{
   await listConns();
   if(state.disposed)return;
   if(!devices.getConnections().some(c=>c.ip===ip&&c.state==='open'))return showNotification('设备已离线','warning');
   close();devices.switchToPage(ip);
  };
  found.append(row);
 };
 state.dispose=()=>{
  if(state.disposed)return;
  state.disposed=true;cancelAnimationFrame(frame);
  if(state.running&&!stop)electronAPI.cancelScan().catch(()=>showNotification('未能停止扫描','warning'))
 };
 async function run(){
  if(state.running||state.disposed)return;
  results.clear();hits.clear();progress=0;stop=false;state.running=true;
  found.innerHTML='<small>等待设备响应…</small>';$('foundCount').textContent='0';
  $('scanState').innerHTML=icon('wifi')+'正在扫描';control.textContent='停止扫描';beam.hidden=false;
  draw();
  let failed=false;
  try{
   await electronAPI.scanIPs({ips,timeout:800,concurrency:80});
   await listConns();
  }catch(e){failed=true;if(!state.disposed)showNotification('扫描失败 · '+e.message,'error')}
  finally{
   state.running=false;cancelAnimationFrame(frame);
   if(!state.disposed){
    draw();beam.hidden=true;control.disabled=false;control.textContent='重新扫描';
    $('scanState').textContent=failed?'扫描失败':stop?'扫描已停止':'扫描完成';
    if(!hits.size)found.innerHTML='<small>未发现设备</small>';
   }
  }
 }
 control.onclick=async()=>{
  if(!state.running)return run();
  stop=true;control.disabled=true;control.textContent='正在停止';
  try{await electronAPI.cancelScan()}catch{stop=false;control.disabled=false;control.textContent='停止扫描';showNotification('停止扫描失败','error')}
 };
 $('closeScan').onclick=$('dismissScan').onclick=close;
 state.run=run;return state
}
