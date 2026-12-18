import {appendFrame,startTrack,sources} from './relay-track.js';

export function clock(ms){
 const sec=Math.floor(ms/1000);
 return [Math.floor(sec/3600),Math.floor(sec/60)%60,sec%60].map(n=>String(n).padStart(2,'0')).join(':');
}

// 回退时从起点重建，避免将未来才获得的锁锚角或固定解带回早期画面。
export class Timeline{
 constructor(rows,smooth=false){
  this.rows=rows;
  this.end=rows.at(-1).at;
  this.smooth=smooth;
  this.duration=this.end+(smooth?1000:0);
  this.estimated=!!rows[0].estimated;
  this.devices=new Map();
  this.index=0;this.time=0;
  this.seek(0);
 }
 // 仅预取高程概览。平面位置、方向、在线状态仍严格由 seek 逐帧推进。
 profile(id){
  if(!this.profiles){
   this.profiles=new Map();
   const states=new Map(),step=Math.max(1,this.end/1800);
   for(const {frame:f,at,port,initial,source} of this.rows){
    const rac=port+'/'+f.rac;
    if(!states.has(rac))states.set(rac,{local:(source||(f.rtk.fixed?'rtk':f.gp21.valid?'gp21':'local'))==='local'});
    const state=states.get(rac);
    for(const k of sources){
     const key=rac+'/'+k,p=f[k];
     if(!state[k]){state[k]={points:[],gap:true};this.profiles.set(key,state[k].points)}
     const s=state[k];
     if(state.seq!=null&&((f.seq-state.seq)&65535)!==1)s.gap=true;
     if(k==='imu'){
      if(!p.valid){s.gap=true;continue}
      if(f.hold)continue;
      if(!p.locked&&s.locked){s.base=undefined;s.gap=true}
      s.locked=p.locked;
     }else if(state.local||!(k==='rtk'?p.fixed:p.valid)){s.gap=true;continue}
     const batch=k==='imu'&&!initial?(f.points??[p]):[p];
     for(let i=0;i<batch.length;i++){
      const alt=k==='imu'?batch[i].z:p.alt;
      if(!Number.isFinite(alt)){s.gap=true;continue}
      s.base??=alt;
      const sample=k==='imu'?at-(f.version===2?p.ageMs:0)-(batch.length-1-i)*100:at;
      const time=k==='imu'&&this.smooth?Math.max(at,1000+sample):at;
      const gap=s.gap||sample-s.last>3000;
      if(!gap&&s.points.length>1&&Math.floor(time/step)===Math.floor(s.points.at(-1).time/step)&&!s.points.at(-1).gap)
       s.points.pop();
      s.points.push({time,z:alt-s.base,gap});
      s.gap=false;s.last=sample;
     }
    }
    state.seq=f.seq;
   }
  }
  return this.profiles.get(id);
 }
 setSmooth(enabled){
  this.profiles=null;
  this.smooth=enabled;this.duration=this.end+(enabled?1000:0);
  this.seek(this.time);
 }
 seek(time){
  const t=Math.min(this.duration,Math.max(0,time));
  if(t<this.time){this.devices.clear();this.index=0}
  while(this.index<this.rows.length&&this.rows[this.index].at<=t){
   const {port,frame,at,crc,source,initial}=this.rows[this.index++];
   const id=port+'/'+frame.rac;
   let d=this.devices.get(id);
   if(!d){
    d={id,path:port,rac:frame.rac,visible:true,lost:0,times:[],sizes:[],count:0,pointCount:0,holds:0,imuErrors:0};
    this.devices.set(id,d);
   }
   const f={...frame,receivedAt:at,initial:!!initial};
   if(initial)f.points=[];
   if(!d.track){
    d.track=startTrack(f,source||(f.rtk.fixed?'rtk':f.gp21.valid?'gp21':'local'),!initial);
   }else{
    const delta=(f.seq-d.last.seq)&65535;
    if(delta>1&&delta<32768)d.lost+=delta-1;
    appendFrame(d.track,f);
   }
   d.last=f;d.crc=crc;
   if(!initial){
    const n=f.points?.length??(f.imu.valid?1:0);
    d.times.push(at);d.sizes.push(n);d.pointCount+=n;d.count++;
    if(f.hold&&!f.imuError)d.holds++;
    if(f.imuError)d.imuErrors++;
   }
   if(d.times.length>16){d.times.shift();d.sizes.shift()}
   const dt=at-d.times[0];
   d.rate=dt>0&&!this.estimated?1000*(d.times.length-1)/dt:null;
   d.pointRate=d.rate?d.sizes.slice(1).reduce((a,b)=>a+b,0)*1000/dt:null;
   d.utilization=d.sizes.length?d.sizes.reduce((a,b)=>a+b,0)*10/d.sizes.length:null;
  }
  this.time=t;
  for(const d of this.devices.values()){
   const elapsed=Math.min(t,this.end)-d.last.receivedAt;
   d.online=elapsed<=Math.max(3000,d.rate?Math.min(30000,3000/d.rate):11000);
   d.frame={...d.last};
   for(const k of sources){
    const p=d.last[k],ageMs=p.ageMs==null?null:p.ageMs+elapsed;
    const valid=p.valid&&ageMs!=null&&ageMs<=3000;
    d.frame[k]={...p,ageMs,valid,fixed:valid&&p.fixed,locked:valid&&p.locked};
   }
  }
 }
}
