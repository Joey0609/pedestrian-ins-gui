import {mountCalibration} from './calibration-panel.js';
import {mountConfiguration} from './configuration.js';
import {monitor} from './detail-monitor.js';
import {attitude} from './board-view.js';
import {icon} from './studio-icons.js';

// 详情页保留设备原有的读写与校验逻辑，概览直接读取主进程转发后的同一批数据。
export function mountDetail(frame,ip,options){
 const {studio,rename}=options;
 const doc=frame.contentDocument;
 if(!doc?.querySelector('#overview'))return;
 const $=id=>doc.getElementById(id);
 const set=(id,val)=>{const e=$(id);if(e&&e.textContent!==String(val))e.textContent=val};
 const wave=monitor(frame,ip,options);
 const refresh=mountConfiguration(frame,ip,options);
 mountCalibration(frame,ip,options);
 for(const [id,text] of [['overview','监测'],['settingsView','配置'],['management','管理']]){
  doc.querySelector('[data-view="'+id+'"]').insertAdjacentHTML('beforebegin','<small class="navGroup">'+text+'</small>')
 }
 const canvas=$('detailModel');canvas.dataset.model=ip;
 const draw=attitude(canvas,doc.body);

 $('editName').onclick=()=>rename(ip);
 doc.querySelector('[data-do=home]').onclick=draw.reset;
 for(const b of doc.querySelectorAll('.nav button'))b.insertAdjacentHTML('afterbegin',icon(b.dataset.symbol));
 let last=0,lastDraw=0;
 function update(now){
  if(!frame.isConnected||frame.contentDocument!==doc){canvas._dispose();return}
  const s=studio.samples.get(ip);
  if(s&&doc.body.clientWidth&&now-lastDraw>=30){if(canvas.clientWidth)draw(s.angles);wave.draw();lastDraw=now}
  if(s&&now-last>150){
   last=now;refresh(s);
   const online=studio.online.get(ip);
   for(const label of doc.querySelectorAll('.viewHead>span,.cfg>header>span')){
    const text=online?'设备在线':'设备离线';
    if(label.textContent!==text)label.textContent=text;
    label.classList.toggle('inactive',!online)
   }
   set('detailName',s.name);set('detailAddress',s.name===ip?(s.type==='serial'?'USB JSONL':'WebSocket'):ip);
   wave.update(s)
  }
  requestAnimationFrame(update)
 }
 requestAnimationFrame(update)
}
