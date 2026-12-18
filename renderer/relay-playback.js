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
 setSmooth(enabled){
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
