// 中继保留 WGS84，只有底图绘制使用 GCJ-02。
const {PI,sin,cos,sqrt}=Math, rad=PI/180, R=6378137;
export const world=2*PI*R;

export function gcj({lat,lon}){
 if(lon<73.66||lon>135.05||lat<3.86||lat>53.55)return {lat,lon};
 const x=lon-105,y=lat-35,q=sqrt(Math.abs(x));
 const wave=(t,a,b,c,d)=>(a*sin(t*PI/b)+c*sin(t*PI/d))*2/3;
 const common=wave(x,20,1/6,20,1/2);
 const dy=-100+2*x+3*y+.2*y*y+.1*x*y+.2*q+common+wave(y,20,1,40,3)+wave(y,160,12,320,30);
 const dx=300+x+2*y+.1*x*x+.1*x*y+.1*q+common+wave(x,20,1,40,3)+wave(x,150,12,300,30);
 const e=.00669342162296594323,m=1-e*sin(lat*rad)**2;
 return {lat:lat+dy*m*sqrt(m)/(R*(1-e)*rad),lon:lon+dx*sqrt(m)/(R*cos(lat*rad)*rad)};
}

export function mercator(p){
 const {lat,lon}=gcj(p);
 return {x:R*rad*lon,y:R*Math.asinh(Math.tan(rad*Math.max(-85.05112878,Math.min(85.05112878,lat))))};
}
export function offset(p,origin){
 return {x:(p.lon-origin.lon)*R*rad*cos(origin.lat*rad),y:(p.lat-origin.lat)*R*rad};
}
export function geographic(p,o){
 return {lat:o.lat+p.y/(R*rad),lon:o.lon+p.x/(R*rad*Math.max(1e-6,cos(o.lat*rad)))};
}
export function rotate({x,y},degrees){
 const c=cos(rad*degrees),s=sin(rad*degrees);
 return {x:x*c-y*s,y:x*s+y*c};
}
export const sources=['imu','rtk','gp21'];
export const locationOf=f=>f.rtk.valid?f.rtk:f.gp21.valid?f.gp21:null;
export const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);

function line(){
 return {points:[],meters:0,gap:true,speed:null,nextIndex:0,revision:0};
}
export function startTrack(frame,source,includeBatch=false){
 if(!['rtk','gp21','local'].includes(source))throw Error('未知起点类型');
 if(source==='rtk'&&!frame.rtk.fixed||source==='gp21'&&!frame.gp21.valid)return null;
 const t={source,origin:source==='local'?null:frame[source],imu:line(),rtk:line(),gp21:line(),angle:0};
 // 开始显示时采用当前最新位置，不把点击前整批历史当作新轨迹。
 appendFrame(t,includeBatch?frame:{...frame,points:undefined});
 return t;
}
export function breakTrack(t){
 for(const k of sources)t[k].gap=true;
}
function add(l,p,time,origin){
 if(Number.isFinite(p.altitude))l.baseZ??=p.altitude;
 const z=Number.isFinite(p.altitude)?p.altitude-l.baseZ:null;
 const last=l.points.at(-1);
 const gap=l.gap||!last||time-last.time>3000;
 const d=gap?0:distance(last,p);
 l.meters+=d;
 l.speed=!gap&&time>last.time?d*1000/(time-last.time):null;
 l.points.push({...p,index:l.nextIndex++,z,time,gap,meters:l.meters,speed:l.speed,geo:origin?mercator(geographic(p,origin)):null});
 l.gap=false;
 // 仅限制实时绘制缓存，里程累计和串口原始录制独立。
 if(l.points.length>60000){l.points.splice(0,5000);l.points[0].gap=true}
}
export function appendFrame(t,f){
 const {imu,receivedAt:time}=f;
 if(t.seq!=null&&((f.seq-t.seq)&65535)!==1)breakTrack(t);
 t.seq=f.seq;
 if(imu.valid&&!f.hold){
  const batch=f.points??[imu];
  const end=time-(f.version===2?imu.ageMs:0);
  for(let k=0;k<batch.length;k++){
   const point=batch[k],sample=end-(batch.length-1-k)*100;
   // 手机已旋转锁锚后的坐标。还原到局部系扣除起点，再对整段应用一次方向。
   const angle=imu.locked?imu.northDeg:0;
   const raw=rotate(point,-angle);
   if(!t.base||(!imu.locked&&t.locked)){
    t.base=raw;t.imu.baseZ=undefined;t.segment=(t.segment||0)+1;t.imu.gap=true;
   }
   if(angle!==t.angle&&imu.locked){
    t.imu.revision++;
    for(let i=t.imu.points.length-1;i>=0;i--){
     const p=t.imu.points[i];
     if(p.segment!==t.segment)break;
     Object.assign(p,rotate(p,angle-t.angle));
     if(p.heading!=null)p.heading+=(angle-t.angle)*rad;
     if(t.origin)p.geo=mercator(geographic(p,t.origin));
    }
   }
   t.angle=angle;t.locked=imu.locked;
   const pts=t.imu.points;
   add(t.imu,{...rotate({x:raw.x-t.base.x,y:raw.y-t.base.y},angle),altitude:point.z},sample,t.origin);
   const current=pts.at(-1);
   current.segment=t.segment;
   current.rx=time;
   // 无线抖动可能使相邻批次的估算时刻交错，绘制顺序始终按序号、槽序。
   current.display=Math.max(sample,pts.at(-2)?.display??-Infinity);
   if(!current.gap){
    current.heading=pts.at(-2).heading;
    let from=pts.length-1;
    while(from>0&&!pts[from].gap&&pts.length-from<=5&&sample-pts[from-1].time<=550)from--;
    const prior=pts[from];
    if(distance(current,prior)>.06)current.heading=Math.atan2(current.y-prior.y,current.x-prior.x);
   }
  }
 }else if(!imu.valid)t.imu.gap=true;
 else t.imu.speed=null;
 for(const k of ['rtk','gp21']){
  if(t.origin&&(k==='rtk'?f.rtk.fixed:f.gp21.valid))add(t[k],{...offset(f[k],t.origin),altitude:f[k].alt},time,t.origin);
  else t[k].gap=true;
 }
}

// 只截取绘制视图；切换显示方式不改变解码、里程或录制。
export function visiblePoints(points,cutoff){
 let n=points.length;
 while(n&&points[n-1].display>cutoff)n--;
 return n===points.length?points:points.slice(0,n);
}
