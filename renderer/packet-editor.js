import {icon} from './studio-icons.js';
const codes='timestamp raw_accel raw_gyro raw_temp quat rotation_matrix eular linear_accel earth_accel kf_accel kf_velocity displacement stationary battery anchor_locked delta_anchor_deg mag_declination_deg mag_north_align_deg'.split(' ');
const names='时间戳 加速度 角速度 IMU温度 四元数 旋转矩阵 欧拉角 线性加速度 对地加速度 滤波加速度 导航速度 导航位移 静止状态 电池电量 锁锚状态 磁锚定角 地磁偏角 真北合成角'.split(' ');
const sizes=[8,12,12,4,16,36,12,12,12,12,12,12,1,4,1,4,4,4];
const units=['μs','m/s²','°/s','°C','—','—','°','g','m/s²','m/s²','m/s','m','0/1','%','0/1','°','°','°'];
const groups=[['系统与状态',[0,12,13]],['传感器',[1,2,3]],['姿态解算',[4,5,6,7,8]],['惯性导航',[9,10,11]],['磁定北',[14,15,16,17]]];
const type=i=>i===0?'int64':sizes[i]===1?'uint8':'float32'+(sizes[i]>4?'['+sizes[i]/4+']':'');
export const packetSize=rows=>rows.reduce((total,row)=>total+bytes(row),0);
const bytes=row=>row.reduce((n,k)=>n+sizes[k],row.length?2:0);
const blank=()=>Array.from({length:5},()=>[]);
export function mountPackets(root,change,warn){
 let selected=0,rows=null,drag=null;
 root.innerHTML=`<div class="sheet catalog"><h3>${icon('layers')}可用字段</h3>${groups.map(([title,ids])=>'<small>'+title+'</small><div>'+ids.map(i=>`<button draggable="true" data-code="${i}" title="${codes[i]} · ${type(i)}">${names[i]}<small>${sizes[i]}B</small></button>`).join('')+'</div>').join('')}</div>
 <div class="sheet"><h3>${icon('send')}数据包轨道</h3><div class="packetTip">点击或拖入字段 · 每行最多 10 项<button data-clear="yes">${icon('undo')}清空</button></div><div class="laneRows"></div><div class="offsets"></div></div>`;
 function render(){
  if(!rows)return;
  root.querySelector('.laneRows').innerHTML=rows.map((row,i)=>`<div class="packetRow ${selected===i?'chosen':''}" data-lane="${i}"><small>0xC${i}</small>${row.map((k,j)=>`<button draggable="true" data-index="${j}" data-code="${k}" title="${codes[k]}">${names[k]}${icon('close')}</button>`).join('')}<small>${row.length}/10　${bytes(row)} B</small></div>`).join('');
  let offset=1;
  root.querySelector('.offsets').innerHTML=`<div class="packetTip">每周期 ${rows.reduce((n,row)=>n+bytes(row),0)} B · 含各行包头及 0xFE 包尾<span>当前轨道 ${selected+1} · 小端</span></div>`+
   (rows[selected].length?'<table><thead><tr><th>行内偏移</th><th>协议字段</th><th>类型</th><th>单位</th><th>长度</th></tr></thead><tbody>'+rows[selected].map(k=>{
    const start=offset;offset+=sizes[k];return `<tr><td>+${start}</td><td>${codes[k]}</td><td>${type(k)}</td><td>${units[k]}</td><td>${sizes[k]} B</td></tr>`
   }).join('')+'</tbody></table>':'<p>本行为空，不发送包头和包尾。</p>')
 }
 function patch(fn){
  if(!rows)return warn('请先读取设备数据包');
  const next=structuredClone(rows);fn(next);
  if(next.some(r=>r.length>10))return warn('每行最多 10 项');
  change(next)
 }
 root.onclick=e=>{
  if(!rows)return;
  const b=e.target.closest('button'),lane=e.target.closest('[data-lane]');
  if(lane)selected=+lane.dataset.lane;
  if(b?.dataset.clear)change(blank());
  else if(b&&lane)patch(a=>a[selected].splice(+b.dataset.index,1));
  else if(b?.dataset.code)patch(a=>a[selected].push(+b.dataset.code));
  else render()
 };
 root.ondragstart=e=>{
  const b=e.target.closest('[data-code]');if(!b)return;
  drag={code:+b.dataset.code,from:Number(b.closest('[data-lane]')?.dataset.lane),index:+b.dataset.index};
  e.dataTransfer.setData('text/plain',codes[drag.code])
 };
 const resetDrop=()=>root.querySelectorAll('.dropAt,.dropEnd').forEach(el=>el.classList.remove('dropAt','dropEnd'));
 root.ondragend=()=>{drag=null;resetDrop()};
 root.ondragover=e=>{
  resetDrop();const lane=e.target.closest('[data-lane]');if(!drag||!lane)return;
  e.preventDefault();const next=e.target.closest('[data-index]');
  if(next)next.classList.add('dropAt');else lane.classList.add('dropEnd')
 };
 root.ondrop=e=>{
  resetDrop();
  const lane=e.target.closest('[data-lane]');if(!lane||!drag||!rows)return;
  e.preventDefault();selected=+lane.dataset.lane;
  const {code,from,index}=drag;drag=null;
  let at=Number(e.target.closest('[data-index]')?.dataset.index??rows[selected].length);
  patch(a=>{
   if(Number.isInteger(from)){a[from].splice(index,1);if(from===selected&&index<at)at--}
   a[selected].splice(at,0,code)
  })
 };
 return {
  set(value){rows=value;render()},
  decode(packets){
   const result=blank();if(packets.length>5)return null;
   for(const [i,packet] of packets.entries()){
    if(!Array.isArray(packet)||packet.length>10)return null;
    for(const item of packet){
     const k=codes.indexOf(item?.code);
     if(k<0||Number(item.sensor??0)!==0)return null;
     result[i].push(k)
    }
   }
   return result
  },
  encode(values){return values.map(row=>row.map(i=>({code:codes[i],sensor:0})))}
 }
}
