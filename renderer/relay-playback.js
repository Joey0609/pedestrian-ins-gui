import {appendFrame,startTrack,sources,offset,rotate,geographic,mercator} from './relay-track.js';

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
 // 概览仅保留包围盒和抽稀后的高度，不提前向实时轨迹添加点或应用未来锚定。
 bounds(target,layers,onMap){
  this.profile('');
  const metric={lo:[Infinity,Infinity,Infinity],hi:[-Infinity,-Infinity,-Infinity]};
  const geo=[Infinity,Infinity,-Infinity,-Infinity,0];
  for(const box of this.boxes.values()){
   if(target&&box.rac!==target||!layers.has(box.key)||onMap&&!box.origin||!isFinite(box.lo[0]))continue;
   for(let i=0;i<3;i++){
    metric.lo[i]=Math.min(metric.lo[i],box.lo[i]);
    metric.hi[i]=Math.max(metric.hi[i],box.hi[i]);
   }
   if(!box.origin)continue;
   for(const [x,y] of [box.lo,box.hi]){
    const p=mercator(geographic({x,y},box.origin));
    geo[0]=Math.min(geo[0],p.x);geo[1]=Math.min(geo[1],p.y);
    geo[2]=Math.max(geo[2],p.x);geo[3]=Math.max(geo[3],p.y);
   }
   geo[4]=Math.max(geo[4],-box.lo[2],box.hi[2]);
  }
  for(let i=0;i<3;i++){
   const pad=Math.max(i===2?.15:1,(metric.hi[i]-metric.lo[i])*.07);
   metric.lo[i]-=pad;metric.hi[i]+=pad;
  }
  return {metric:isFinite(metric.lo[0])?metric:null,geo:isFinite(geo[0])?geo:null};
 }
 profile(id){
  if(!this.profiles){
   this.profiles=new Map();this.boxes=new Map();
   const states=new Map(),step=Math.max(1,this.end/1800);
   for(const {frame:f,at,port,initial,source} of this.rows){
    const rac=port+'/'+f.rac;
    if(!states.has(rac)){
     const src=source||(f.rtk.fixed?'rtk':f.gp21.valid?'gp21':'local');
     states.set(rac,{local:src==='local',origin:f[src]});
    }
    const state=states.get(rac);
    for(const k of sources){
     const key=rac+'/'+k,p=f[k];
     if(!state[k]){
      state[k]={points:[],gap:true,rac,key:k,origin:state.origin,lo:[Infinity,Infinity,0],hi:[-Infinity,-Infinity,0]};
      this.profiles.set(key,state[k].points);this.boxes.set(key,state[k]);
     }
     const s=state[k];
     if(state.seq!=null&&((f.seq-state.seq)&65535)!==1)s.gap=true;
     if(k==='imu'){
      if(!p.valid){s.gap=true;continue}
      if(f.hold)continue;
      if(!p.locked&&s.locked){s.zero=null;s.base=undefined;s.gap=true}
      s.locked=p.locked;
     }else if(state.local||!(k==='rtk'?p.fixed:p.valid)){s.gap=true;continue}
     const batch=k==='imu'&&!initial?(f.points??[p]):[p];
     for(let i=0;i<batch.length;i++){
      let xy;
      if(k==='imu'){
       const angle=p.locked?p.northDeg:0;
       s.zero??=rotate(batch[i],-angle);
       const base=rotate(s.zero,angle);
       xy={x:batch[i].x-base.x,y:batch[i].y-base.y};
      }else xy=offset(p,state.origin);
      s.lo[0]=Math.min(s.lo[0],xy.x);s.lo[1]=Math.min(s.lo[1],xy.y);
      s.hi[0]=Math.max(s.hi[0],xy.x);s.hi[1]=Math.max(s.hi[1],xy.y);
      const alt=k==='imu'?batch[i].z:p.alt;
      if(!Number.isFinite(alt)){s.gap=true;continue}
      s.base??=alt;
      s.lo[2]=Math.min(s.lo[2],alt-s.base);s.hi[2]=Math.max(s.hi[2],alt-s.base);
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
