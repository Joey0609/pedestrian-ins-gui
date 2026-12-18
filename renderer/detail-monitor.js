import {icon} from './studio-icons.js';
import {channels,fmt,colors,tool,waveCard,createWave} from './overview-wave.js';
import {trackPane,detailTrack} from './detail-track.js';
import {packetSize} from './packet-editor.js';

const button=(id,text,key)=>'<button class="edge" id="'+id+'">'+icon(key)+text+'</button>';
const item=(name,id)=>'<div class="pair"><span>'+name+'</span><b id="'+id+'">—</b></div>';
const pane=(title,key,body)=>'<div class="pane"><h3>'+icon(key)+title+'</h3>'+body+'</div>';
const metrics=(labels)=>'<div class="pane readings">'+labels.map(([name,id])=>item(name,id)).join('')+'</div>';
const axes=['X','Y','Z'];
export function monitor(frame,ip,{devices,studio,ota,dialogs,showNotification,rename,electronAPI,tracks,recording}){
 const doc=frame.contentDocument,$=id=>doc.getElementById(id);
 const put=(id,v)=>{const el=$(id);if(el&&el.textContent!==String(v))el.textContent=v};
 const nav=id=>doc.querySelector('[data-view="'+id+'"]').click();
 function mount(id,html,legacy=false){
  const section=$(id);
  section.className='monitor'+(id==='overview'?'':' hidden');
  if(legacy){
   const old=doc.createElement('div');old.className='legacy';old.hidden=true;
   old.append(...section.childNodes);section.append(old)
  }else section.replaceChildren();
  section.insertAdjacentHTML('afterbegin',html);
 }
 mount('overview','<div class="twins split">'+trackPane()+'<div class="pane modelPane"><div class="bar"><h3>'+icon('box')+'三维姿态</h3><i></i><span id="lockBadge"></span>'+tool('undo','重置视角','home')+'</div><div class="model"><canvas id="detailModel"></canvas></div><div id="angles"></div></div></div>'+waveCard());
 mount('diagnostic','<div class="twins">'+pane('动态磁锁锚','compass',item('状态','anchorState')+item('磁锚定角','anchorAngle')+item('地磁偏角','declination')+item('真北合成角','alignedAngle'))+pane('导航运行状态','route',item('惯性导航','insState')+item('融合模式','fusionState')+item('静止判定','motionState')+item('当前速度','speed'))+'</div>'+trackPane());
 mount('dataView','<div class="pane liveData"><div class="bar"><h3>传感器观测与导航解算</h3><i></i>'+button('freeze','冻结数值','pause')+'</div><table><thead><tr><th>数据字段</th><th>X</th><th>Y</th><th>Z</th><th>单位</th><th></th></tr></thead><tbody>'+channels.map(([,label,unit],j)=>'<tr><td>'+label+'</td>'+colors.map((color,i)=>'<td><button class="copy" style="color:'+color+'" id="cell'+j+i+'">—</button></td>').join('')+'<td id="u'+j+'">'+unit+'</td><td>'+tool('wave','查看波形','wave'+j)+'</td></tr>').join('')+'</tbody></table></div><div class="twins">'+pane('姿态四元数 · WXYZ','box',item('q','quats')+item('状态','stationaryLabel'))+pane('外部传感器','chip',item('BMP580 气压','pressure')+item('BMP580 温度','temperature'))+'</div><small>单击数字复制 · 传感器观测已应用标定补偿</small>',true);
 mount('plotView','<div class="primaryPlot">'+metrics([['采样频率','plotHz'],['到达频率','plotArrival'],['估计缺帧率','plotLoss'],['时间窗口','timeWindow']])+waveCard()+'<div class="bar"><b id="delta">暂停波形后点击两点测量</b><i></i>'+button('clearCursors','清除游标','undo')+'</div></div>'+button('advanced','高级观察','layers'),true);
 mount('management',metrics([['设备频率','deviceHz'],['到达频率','arrivalHz'],['解码频率','decodeHz'],['估计缺帧','missing']])+
 pane('设备控制','settings','<div class="bar actions"><small>导航</small>'+button('north','重置航向','compass')+button('zero','位置归零','target')+'</div><div class="bar actions"><small>设备</small>'+button('reloadParams','读取设备参数','sliders')+button('reloadInfo','刷新设备信息','undo')+button('disconnectOne','断开连接','link')+'</div><div class="bar summary">上次导航重置 <b id="lastReset">暂无重置记录</b><i></i><span id="targetName"></span></div>')+
 '<div class="twins">'+pane('设备信息','chip','<div class="pair">设备名称<button id="deviceAlias"></button></div>'+item('硬件序列号','serialNo')+'<div class="pair">固件版本<span id="versionLabel"></span>'+button('upgradeNow','升级','upload')+'</div>'+item('传感器','sensors')+item('连接地址','address')+item('Wi-Fi MAC','macAddress'))+
 pane('通信诊断','wave',item('连接通道','linkType')+item('WebSocket 遥测','telemetry')+item('自定义二进制包','payloadSize')+item('最大到达间隔','maxGap')+item('P95 / P99','percentiles')+item('解析失败','invalidFrames'))+'</div>'+pane('操作记录','terminal','<div id="recentActions"></div>'),true);
 mount('firmware','<div id="otaHost"></div>');
 for(const page of doc.querySelectorAll('main .monitor')){
  const title=doc.querySelector('[data-view="'+page.id+'"]').textContent;
  page.insertAdjacentHTML('afterbegin','<div class="viewHead"><h2>'+title+'</h2><small>ESP32-S3</small><small class="gear"></small><span>设备在线</span></div>')
 }
 const wave=createWave(doc),plots=[...doc.querySelectorAll('.trace')].map(detailTrack);
 frame.pushSample=wave.push;
 let frozen=false;
 $('freeze').onclick=()=>{frozen=!frozen;$('freeze').innerHTML=icon(frozen?'play':'pause')+(frozen?'恢复更新':'冻结数值')};
 const legacy=$('plotView').querySelector('.legacy'),primary=doc.querySelector('.primaryPlot');
 function advanced(on){legacy.hidden=!on;primary.hidden=on;$('advanced').innerHTML=icon('layers')+(on?'返回主波形':'高级观察');if(on)frame.contentWindow.dispatchEvent(new frame.contentWindow.Event('resize'))}
 $('advanced').onclick=()=>advanced(legacy.hidden);
 channels.forEach((_,i)=>{doc.querySelector('[data-do=wave'+i+']').onclick=()=>{nav('plotView');advanced(false);wave.select(i)}});
 for(const b of doc.querySelectorAll('.copy'))b.onclick=async()=>{
  if(b.textContent==='—')return;
  try{await navigator.clipboard.writeText(b.textContent);showNotification('数值已复制','success')}catch{showNotification('无法访问剪贴板','warning')}
 };
 const log=text=>devices.log(ip,text);
 $('deviceAlias').onclick=()=>rename(ip);
 $('north').onclick=()=>$('setZeroBtn').click();$('zero').onclick=()=>$('certAccelBtn').click();
 $('disconnectOne').onclick=()=>dialogs.showConfirmation('断开连接',ip,'确认断开',ok=>{if(ok)devices.disconnectDevice(ip)});
 $('upgradeNow').onclick=()=>nav('firmware');
 const send=cmd=>electronAPI.sendWSCommand({ip,cmd:{cmd}});
 $('reloadInfo').onclick=()=>{send('getDeviceInfos');log('已请求刷新设备信息')};
 $('reloadParams').onclick=()=>{['getSettings','getPacketList','getConnSettings'].forEach(send);log('已请求读取设备参数')};
 doc.querySelector('[data-view=firmware]').addEventListener('click',()=>ota.show($('otaHost'),ip));
 doc.querySelector('[data-view=management]').addEventListener('click',()=>{send('getDeviceInfos');send('getPacketList')});
 let prevUnit;
 function update(s){
  const a=s.last||{},st=a.stationary?.[0],motion=st==null?'—':st?'静止':'运动中';
  const mode=s.ahrs_fusion_mode==null?'—':s.ahrs_fusion_mode?'九轴':'六轴';
  const active=s.ins_enabled,locked=!!a.anchor_locked&&!!s.ahrs_fusion_mode;
  const status=!active?'INS 未开启':mode==='六轴'?'相对航向':locked?'已锁锚':a.anchor_locked==null?'等待数据':'等待行走锁锚';
  put('lockBadge',status);$('lockBadge').classList.toggle('ok',locked);
  put('anchorState',status);put('anchorAngle',locked?fmt(a.delta_anchor_deg,2,'°'):'—');put('alignedAngle',locked?fmt(a.mag_north_align_deg,2,'°'):'—');
  put('declination',fmt(a.mag_declination_deg??s.mag_declination_deg,2,'°'));put('motionState',motion);put('fusionState',mode);put('insState',active==null?'—':active?'已开启':'关闭');
  const v=a.kf_velocity?.[0];put('speed',active&&v?fmt(Math.hypot(...v),2,' m/s'):'—');
  const unit=s.magMode==='unit_sphere'?'单位球':s.magMode==='preserve_field_norm'?'µT':'待确认';
  if(prevUnit!==unit){wave.magUnit(unit);prevUnit=unit}
  if(!frozen&&!$('dataView').classList.contains('hidden')){
   put('u2',unit);
   channels.forEach(([key],j)=>axes.forEach((_,i)=>put('cell'+j+i,fmt(a[key]?.[0]?.[i]/(j===0?9.80665:1),4))));
   put('quats',a.quat?.[0]?.map(q=>fmt(q,4)).join('　')||'—');put('stationaryLabel',motion);
   put('pressure',fmt(a.baro_pressure_pa?.[0],1,' Pa'));put('temperature',fmt(a.baro_temperature_c?.[0],2,' °C'))
  }
  const stats=devices.diagnostics(ip);
  for(const id of ['plotHz','deviceHz'])put(id,fmt(s.refresh_hz,0,' Hz'));
  for(const id of ['arrivalHz','plotArrival'])put(id,fmt(stats.rate,2,' Hz'));
  for(const id of ['missing','plotLoss'])put(id,fmt(stats.loss,3,'%'));
  put('decodeHz',fmt(s.arrival,2,' Hz'));
  put('maxGap',fmt(stats.max,1,' ms'));put('percentiles',fmt(stats.p95,1)+' / '+fmt(stats.p99,1)+' ms');put('invalidFrames',stats.bad+' 帧');
  put('address',ip);put('linkType',s.type==='serial'?'USB JSONL v1':'WebSocket /ws');
  put('telemetry',!s.refresh_hz?'—':s.refresh_hz<300?'Type 1 · 200 B':s.ins_enabled?'Type 2 · 136 B':'Type 3 · 128 B');put('payloadSize',s.packetRows?packetSize(s.packetRows)+' B / 周期':'—');
  put('deviceAlias',s.name+' ✎');put('targetName','本页仅操作 '+s.name);
  for(const [to,from] of [['serialNo','imu_mac'],['versionLabel','fw_version'],['macAddress','wifi_mac'],['sensors','sensorCount']])put(to,$(from)?.textContent||'—');
  put('lastReset',stats.reset||'暂无重置记录');put('recentActions',stats.history||'应用配置、执行控制或升级后，操作会记录在这里。');
  $('north').disabled=$('zero').disabled=!active||recording.isRecording();
  const trace=tracks.displayed(ip);
  const current=trace.at(-1);
  plots.forEach(plot=>plot(trace,[fmt(current?.distance-(trace[0]?.distance||0),2,' m'),fmt(current?.x,2,' m'),fmt(current?.y,2,' m'),$('speed').textContent]));
  put('angles',['横滚 Roll','俯仰 Pitch','航向 Yaw'].map((k,i)=>k+' '+fmt(s.angles?.[i],2,'°')).join('　'))
 }
 return {update,draw:wave.draw}
}
