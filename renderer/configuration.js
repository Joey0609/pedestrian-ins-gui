import {reviewWrites} from './config-review.js';
import {icon} from './studio-icons.js';
import {escapeHtml as esc} from './utils.js';
import {mountPackets} from './packet-editor.js';

const rates=[100,200,...Array.from({length:15},(_,i)=>300+i*50)];
const channels=['tcp','udp','usb','serial','bluetooth'];
const links=channels.flatMap(k=>[k+'_mode',k+'_freq']);
const params=['refresh_hz','ahrs_mount_mode','accel_range_g','ahrs_fusion_mode','ins_enabled','mag_declination_deg'];
const net=['uuid','pass','pair_uuid','tcp_port','udp_host_ip','udp_host_port','udp_recv_port'];
const modes=['关闭','二进制','ASCII'];
const fields={settingsView:params,connectionView:[...links,...net],packetView:['packets']};
const row=(name,value)=>`<label class="settingRow"><span>${name}</span>${value}</label>`;
const pick=(key,items)=>`<select data-key="${key}">${items.map((item,i)=>`<option value="${typeof item==='number'?item:i}">${item}${key==='accel_range_g'?' g':''}</option>`).join('')}</select>`;
const input=(key,type='text',attrs='')=>`<input data-key="${key}" type="${type}" ${attrs}>`;
const sheet=(name,key,html)=>`<div class="sheet"><h3>${icon(key)}${name}</h3>${html}</div>`;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const copy=(obj,keys)=>Object.fromEntries(keys.map(k=>[k,structuredClone(obj[k])]));
const actions=[['read','undo','读取设备'],['import','folder','导入'],['export','upload','导出'],['undo','','撤销修改'],['batch','','批量应用'],['apply','check','应用配置']];
function parameters(){
 return '<div class="settingCols">'+sheet('采样与安装','chip',row('刷新频率 (Hz)',pick('refresh_hz',rates))+row('安装方式',pick('ahrs_mount_mode',['水平安装','垂直安装']))+row('加速度量程',pick('accel_range_g',[3,6,12,24]))+row('WebSocket 遥测','<span id="wireType"></span>'))+
 sheet('姿态与导航','compass',row('融合模式',pick('ahrs_fusion_mode',['六轴','九轴']))+row('INS 惯导',input('ins_enabled','checkbox'))+row('航向参考','<span id="headingRef"></span>')+row('当前定北状态','<span id="anchorTag"></span>'))+'</div>'+
 sheet('当地地磁偏角','compass',`<div class="declRow">${input('mag_declination_deg','number','step="any" min="-180" max="180"')} ° <button class="mainAction" id="findPlace">${icon('target')}自动获取</button><button id="manualPlace">${icon('map')}离线城市 / 经纬度</button><small>WMM2025　东偏为正，西偏为负</small></div>
 <p id="placeState">自动获取使用公网 IP 粗定位（GeoJS、ipwho.is），结果仅供参考。离线计算无需联网。</p>
 <div id="places" hidden><div id="cityList"></div><div class="geoFields">${[['lat','纬度 (°)',43.8171],['lon','经度 (°)',125.3235],['alt','海拔 (km)',0.22],['day','日期',new Date().toISOString().slice(0,10)]].map(([k,label,v])=>`<label>${label}<input type="${k==='day'?'date':'number'}" id="${k}" value="${v}"></label>`).join('')}<button id="calcPlace">计算偏角</button></div></div>`)+
 '<div class="cfgNote">INS 开启时刷新率固定为 200 Hz。关闭后可选择固件支持的 100、200 或 300–1000 Hz 档位。遥测包类型由设备自动决定。</div>'+
 sheet('当前设备 · 已应用','sliders','<div id="applied"></div>')
}
function network(){
 return '<div class="settingCols networkCols">'+sheet('独立模式','wifi',row('Wi-Fi 名称',input('uuid'))+row('Wi-Fi 密码',input('pass','password','autocomplete="new-password"'))+row('TCP 端口',input('tcp_port','number')))+
 sheet('配对模式','link',row('配对 Wi-Fi',input('pair_uuid'))+row('配对密码','固件固定 · 只读')+row('控制端口','TCP 6666'))+
 sheet('UDP 目标与接收','send',row('UDP 主机',input('udp_host_ip'))+row('UDP 主机端口',input('udp_host_port','number'))+row('UDP 本地接收端口',input('udp_recv_port','number')))+'</div>'+
 sheet('传输通道','sliders',`<table><thead><tr><th>通信通道</th><th>自定义包模式</th><th>目标频率 (Hz)</th><th>当前配置</th></tr></thead><tbody>${channels.map((ch,i)=>`<tr><td>${['TCP','UDP','USB','Serial','Bluetooth'][i]}</td><td>${pick(ch+'_mode',modes)}</td><td>${input(ch+'_freq','number','min="1"')}</td><td id="applied-${ch}"></td></tr>`).join('')}</tbody></table>`)
}
function validate(data,keys){
 for(const k of keys){
  const v=data[k];
  if(k==='packets'){
   if(!Array.isArray(v)||v.length!==5||v.some(a=>!Array.isArray(a)||a.length>10||a.some(n=>!Number.isInteger(n)||n<0||n>17)))throw Error('数据包字段或轨道长度错误');
  }else if(k==='ins_enabled'){if(typeof v!=='boolean')throw Error('INS 状态无效')}
  else if(['uuid','pair_uuid','pass','udp_host_ip'].includes(k)){
   if(typeof v!=='string'||v.includes('\0')||new TextEncoder().encode(v).length>(k==='pass'?63:32))throw Error('Wi-Fi 名称、密码或地址长度无效');
   if(k==='udp_host_ip'&&(!/^\d{1,3}(\.\d{1,3}){3}$/.test(v)||v.split('.').some(n=>+n>255)))throw Error('UDP 地址无效');
  }else if(k==='mag_declination_deg'){if(!Number.isFinite(v)||Math.abs(v)>180)throw Error('地磁偏角超出范围')}
  else{
   const allowed=k==='refresh_hz'?rates:k==='accel_range_g'?[3,6,12,24]:k.startsWith('ahrs_')?[0,1]:k.endsWith('_mode')?[0,1,2]:null;
   if(!Number.isInteger(v)||(allowed?!allowed.includes(v):v<1||v>65535))throw Error('请检查参数 '+k);
  }
 }
 if(keys.includes('refresh_hz')&&data.ins_enabled&&data.refresh_hz!==200)throw Error('INS 开启时需要 200 Hz');
}
export function mountConfiguration(frame,ip,{studio,dialogs,showNotification,electronAPI,devices,recording,ota}){
 const doc=frame.contentDocument,$=id=>doc.getElementById(id);
 const saved={},draft={},pending=new Map(),ready=new Set();
 let pairPassword='',editor;
 const send=(target,cmd)=>electronAPI.sendWSCommand({ip:target,cmd});
 const warn=msg=>showNotification(msg,'warning');
 const read=tab=>{
  if(tab!=='packetView')send(ip,{cmd:'getSettings'});
  if(tab==='connectionView')send(ip,{cmd:'getConnSettings'});
  if(tab==='packetView')send(ip,{cmd:'getPacketList'})
 };
 const dirty=tab=>fields[tab].filter(k=>!same(saved[k],draft[k]));
 
 function sync(tab){
  const panel=$(tab),keys=fields[tab],n=dirty(tab).length;
  const loaded=keys.every(k=>ready.has(k));
  panel.querySelector('.dirty').textContent=!loaded?'等待读取设备':n?'已修改 '+n+' 项':'与设备一致';
  for(const el of panel.querySelectorAll('[data-key]')){
   const k=el.dataset.key;
   if(doc.activeElement!==el){
    if(el.type==='checkbox')el.checked=!!draft[k];else el.value=draft[k]??'';
   }
   el.disabled=!ready.has(k)||(k==='refresh_hz'&&draft.ins_enabled);
   el.classList.toggle('inactive',k.endsWith('_freq')&&draft[k.replace('_freq','_mode')]===0);
   el.classList.toggle('changed',!same(draft[k],saved[k]))
  }
  for(const b of panel.querySelectorAll('.configActions button'))b.disabled=b.dataset.op!=='read'&&(!loaded||(['undo','apply'].includes(b.dataset.op)&&!n));
  if(tab==='settingsView'){
   $('wireType').textContent=draft.refresh_hz==null?'—':draft.refresh_hz<300?'Type 1 · 200 B':draft.ins_enabled?'Type 2 · 136 B':'Type 3 · 128 B';
   $('headingRef').textContent=draft.ahrs_fusion_mode?'磁定北':'相对航向';
   $('applied').innerHTML=[['刷新率',saved.refresh_hz+' Hz'],['安装',saved.ahrs_mount_mode?'垂直安装':'水平安装'],['量程','±'+saved.accel_range_g+' g'],['融合',saved.ahrs_fusion_mode?'九轴':'六轴'],['磁偏角',saved.mag_declination_deg+'°']].map(([label,v])=>'<div><small>'+label+'</small><b>'+(loaded?esc(String(v)):'—')+'</b></div>').join('')
  }else if(tab==='connectionView'){
   for(const ch of channels)$('applied-'+ch).textContent=ready.has(ch+'_mode')?modes[saved[ch+'_mode']]+' · '+saved[ch+'_freq']+' Hz':'—';
  }else editor.set(draft.packets)
 }
 function decode(msg){
  const values={};
  if(msg.ts===0){
   for(const k of [...params,...links])if(msg[k]!=null)values[k]=k==='ins_enabled'?!!Number(msg[k]):Number(msg[k])
  }else if(msg.ts===2){

   for(const k of net)if(msg[k]!=null)values[k]=k.endsWith('_port')?Number(msg[k]):String(msg[k])
  }else if(msg.ts===1&&Array.isArray(msg.packets)){
   values.packets=editor.decode(msg.packets);
   if(!values.packets)return null
  }else return;
  return values
 }
 function receive(msg){
  const values=decode(msg);
  if(!values){if(msg.ts===1)warn('无法识别设备的包字段');return}
  if(msg.ts===2)pairPassword=msg.pair_pass??'';
  const sample=studio.samples.get(ip);
  if(sample&&values.packets)sample.packetRows=values.packets;
  if(sample&&msg.ts===0)sample.mag_declination_deg=values.mag_declination_deg;
  for(const [k,v] of Object.entries(values)){
   if(!ready.has(k)||same(saved[k],draft[k])||k==='mag_declination_deg'&&Math.abs(draft[k]-v)<.00002)draft[k]=structuredClone(v);
   saved[k]=v;ready.add(k)
  }
  for(const tab of Object.keys(fields))if(fields[tab].some(k=>k in values))sync(tab);
 }
 frame.receiveSettings=receive;
 function apply(tab,batch){
  const keys=fields[tab],data=copy(draft,keys),writes=[];
  if(pending.has(tab))return warn('正在等待设备回读');
  const targets=batch?[...studio.online].filter(([,on])=>on).map(([i])=>i):[ip];
  const change=dirty(tab);
  if(tab==='connectionView'){
   if(batch||change.some(k=>links.includes(k)))writes.push({cmd:'set_transmit_settings',settings:copy(data,links)});
   if(!batch&&change.some(k=>net.includes(k)))writes.push({cmd:'setConnSettings',settings:{...copy(data,net),pair_pass:pairPassword}})
  }else if(tab==='packetView')writes.push({cmd:'set_packet_list',packets:editor.encode(data.packets)});
  else writes.push({cmd:'set_transmit_settings',settings:data});
  if(!writes.length)return;
  if(tab==='packetView'&&data.packets.some((a,i)=>!a.length&&data.packets.slice(i+1).some(b=>b.length)))throw Error('请从第一行连续编排，设备回读时会省略空行');
  const subset=tab==='connectionView'?writes.flatMap(w=>w.cmd==='setConnSettings'?net:links):keys;
  validate(data,subset);
  const run=chosen=>{
   if(!frame.isConnected)return warn('设备页面已关闭');
   if(!chosen.length||chosen.some(i=>!studio.online.get(i)))return warn('请选择在线设备');
   if(chosen.some(id=>recording.isRecording(id)))return warn('请先停止目标设备的录制');
   if(ota.busy())return warn('升级期间无法写入配置');
   if(chosen.some(id=>devices.writing.has(id)))return warn('请等待目标设备完成回读');
   pending.set(tab,true);
   const results=new Map(chosen.map(id=>[id,'正在回读']));
   const report=$(tab).querySelector('.review');
   const render=()=>{report.textContent=[...results].map(([id,msg])=>devices.getDeviceName(id)+' · '+msg).join('　')};
   for(const id of chosen){devices.writing.add(id);devices.log(id,'已请求应用'+$(tab).querySelector('h2').textContent)}
   render();
   reviewWrites({targets:chosen,keys:subset,expected:data,writes,send,decode,subscribe:devices.subscribe,done(id,status,left){
    devices.writing.delete(id);results.set(id,status);render();devices.log(id,'配置'+status);
    if(!left){
     pending.delete(tab);
     const failed=[...results.values()].filter(x=>x!=='回读一致').length;
     if(failed)warn(failed+' 台设备未确认，请查看回读结果');
     else showNotification(chosen.length+' 台设备回读一致','success')
    }
   }})
  };
  const label=tab==='connectionView'&&batch?'仅应用传输通道，不改动各设备的网络地址。':writes.some(w=>w.cmd==='setConnSettings')?'网络修改可能中断连接，请确认新的地址和端口。':'请确认应用当前配置。';
  const labels={refresh_hz:'刷新频率',ahrs_mount_mode:'装夹方向',accel_range_g:'量程',ahrs_fusion_mode:'融合模式',ins_enabled:'惯导',mag_declination_deg:'地磁偏角',uuid:'网络名称',pass:'网络密码',pair_uuid:'配对网络',packets:'各包字段数'};
  const display=(k,v)=>k==='pass'?'••••••':k==='packets'?v.map(a=>a.length).join(' / '):k==='ins_enabled'?(v?'开启':'关闭'):k==='ahrs_fusion_mode'?(v?'九轴':'六轴'):esc(String(v));
  const diff=change.filter(k=>subset.includes(k));
  const table=diff.length?'<div class="cfgDiff"><div><b>修改项</b><span>当前值</span>　<span>待应用</span></div>'+diff.map(k=>'<div><b>'+(labels[k]||k)+'</b><span>'+display(k,saved[k])+'</span> → <span>'+display(k,draft[k])+'</span></div>').join('')+'</div>':'';
  dialogs.show(`<div class="wjDialog"><h2>${batch?'批量应用':'应用配置'}</h2><p>${label}</p>${table}${targets.map(id=>`<label class="row">${esc(studio.samples.get(id).name)}<input type="checkbox" value="${esc(id)}" ${id===ip?'checked':''} ${batch?'':'disabled'}></label>`).join('')}<div class="action f"><button class="outline">取消</button><button class="primary">确认应用</button></div></div>`);
  const dialog=dialogs.content;
  dialog.querySelector('.outline').onclick=dialogs.hide;
  dialog.querySelector('.primary').onclick=()=>{const chosen=[...dialog.querySelectorAll('input:checked')].map(el=>el.value);if(!chosen.length)return warn('请选择设备');dialogs.hide();run(chosen)}
 }


 for(const [tab,keys] of Object.entries(fields)){
  const host=$(tab),index=['settingsView','connectionView','packetView'].indexOf(tab);
  const legacy=doc.createElement('div');legacy.hidden=true;
  legacy.append(...host.childNodes);doc.body.append(legacy);
  host.className='cfg hidden';
  host.innerHTML=`<header><h2>${['设备参数','网络与传输','数据包编辑'][index]}</h2><small>ESP32-S3</small><small class="gear"></small><span>设备在线</span></header>
    <div class="configScroll">${[parameters,network,()=>'<div id="packetWorkspace"></div>'][index]()}</div>
    <div class="review" role="status"></div><footer class="configActions">${actions.map(([op,key,title],i)=>(i===3?'<small class="dirty"></small>':'')+`<button data-op="${op}" class="${i>4?'mainAction':''}">${key?icon(key):''}${index===1&&i===4?'批量应用通道':title}</button>`).join('')}<input type="file" accept=".json" hidden></footer>`;
  if(index===2)editor=mountPackets($('packetWorkspace'),v=>{draft.packets=v;sync(tab)},warn);
  host.oninput=e=>{
   const el=e.target,k=el.dataset.key;if(!k)return;
   draft[k]=el.type==='checkbox'?el.checked:el.type==='number'?el.valueAsNumber:el.tagName==='SELECT'?+el.value:el.value;
   if(k==='ins_enabled'&&draft[k])draft.refresh_hz=200;
   sync(tab)
  };
  const file=host.querySelector('input[type=file]');
  file.onchange=async()=>{
   try{
    if(!file.files.length)return;
    const obj=JSON.parse(await file.files[0].text());
    const imported=keys.filter(k=>k!=='pass'&&Object.hasOwn(obj,k));
    if(!imported.length)throw Error('文件不含本页参数');
    const next={...draft,...copy(obj,imported)};validate(next,keys);
    Object.assign(draft,copy(next,keys));sync(tab)
   }catch(e){warn('导入失败 · '+e.message)}finally{file.value=''}
  };
  host.querySelector('.configActions').onclick=e=>{
   const op=e.target.closest('button')?.dataset.op;
   try{
    if(op==='read'||op==='undo'){
     Object.assign(draft,copy(saved,keys));sync(tab);if(op==='read')read(tab)
    }else if(op==='apply'||op==='batch')apply(tab,op==='batch');
    else if(op==='import')file.click();
    else if(op==='export'){
     const data=copy(draft,keys);validate(data,keys);delete data.pass;
     const a=doc.createElement('a');a.download='WalkingJourney-'+tab+'.json';
     a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
     a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
    }
   }catch(error){warn(error.message)}
  };
  sync(tab)
 }
 const {cities,calculate}=frame.contentWindow.localMagneticModel;
 const display=text=>$('placeState').textContent=text;
 function compute(lat,lon,alt){
  const date=$('day').valueAsNumber,year=new Date(date).getUTCFullYear(),start=Date.UTC(year,0);
  if(![lat,lon,alt,date].every(Number.isFinite)||Math.abs(lat)>90||Math.abs(lon)>180||alt< -1||alt>100||year<2025||year>2029)return display('请检查经纬度、海拔及日期（2025–2029 年）');
  const value=calculate(lat,lon,alt,year+(date-start)/(Date.UTC(year+1,0)-start)).decl;
  if(!Number.isFinite(value))return display('当前位置无法计算');
  draft.mag_declination_deg=+value.toFixed(5);sync('settingsView');
  $('lat').value=lat;$('lon').value=lon;$('alt').value=alt;
  display('已计算 '+value.toFixed(5)+'°，点击「应用配置」后写入。')
 }
 for(const c of cities){
  const b=doc.createElement('button');b.textContent=c.name;b.onclick=()=>compute(c.lat,c.lon,c.alt);$('cityList').append(b)
 }
 let lookup=0;
 function cancelLocation(){
  lookup++;$('findPlace').disabled=false
 }
 $('manualPlace').onclick=()=>{cancelLocation();$('places').hidden=!$('places').hidden;display('请选择城市或手动输入经纬度。')};
 for(const id of ['lat','lon','alt','date'])if($(id))$(id).oninput=()=>{cancelLocation();display('参数已修改，点击离线计算更新偏角。')};
 $('settingsView').querySelector('[data-key=mag_declination_deg]').addEventListener('input',cancelLocation);
 $('calcPlace').onclick=()=>compute(...['lat','lon','alt'].map(k=>$(k).valueAsNumber));
 $('findPlace').onclick=async()=>{
  const id=++lookup,button=$('findPlace');button.disabled=true;
  display('正在通过公网 IP 估算城市位置…');
  try{
   for(const url of ['https://get.geojs.io/v1/ip/geo.json','https://ipwho.is/']){
    try{
     const res=await frame.contentWindow.fetch(url,{signal:AbortSignal.timeout(3000),cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});
     if(!res.ok)continue;
     const data=await res.json(),lat=parseFloat(data.latitude),lon=parseFloat(data.longitude);
     if(id!==lookup)return;
     if(frame.isConnected&&Number.isFinite(lat)&&Number.isFinite(lon))return compute(lat,lon,.05)
    }catch{}
   }
   if(id!==lookup)return;
   $('places').hidden=false;display('无法自动定位，请选择城市或填写经纬度。')
  }finally{if(id===lookup)button.disabled=false}
 };
 return s=>{
  for(const b of doc.querySelectorAll('.cfg [data-op="apply"],.cfg [data-op="batch"]')){
   const panel=b.closest('.cfg'),tab=panel.id;
   const disable=pending.has(tab)||!fields[tab].every(k=>ready.has(k))||ota.busy()||(b.dataset.op==='apply'&&(!dirty(tab).length||recording.isRecording(ip)));
   if(b.disabled!==disable)b.disabled=disable
  }
  const tag=$('anchorTag'),text=!s.ins_enabled?'INS 关闭':!s.ahrs_fusion_mode?'相对航向':s.last?.anchor_locked?'已锁锚':'等待锁锚';
  if(tag.textContent!==text)tag.textContent=text;
  for(const tab of Object.keys(fields)){
   const b=doc.querySelector('[data-view="'+tab+'"]');
   b.classList.toggle('hasDraft',dirty(tab).length>0)
  }
  const gear=s.refresh_hz?s.refresh_hz+' Hz':'';
  for(const n of doc.querySelectorAll('.gear'))if(n.textContent!==gear)n.textContent=gear;
 }
}
