'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {performance}=require('node:perf_hooks');
const {RelayCapture,replayRelay}=require('./lora-capture');
const {RelayStream}=require('./lora-relay');

const fields='host_monotonic_ms,host_received_ms,port,rac,seq,flags,utc_sec,phone_online,battery_mv,origin,origin_lat,origin_lon,origin_imu_x_m,origin_imu_y_m,origin_imu_locked,origin_imu_north_deg,imu_valid,imu_age_ms,imu_x_m,imu_y_m,imu_z_m,anchor_locked,north_deg,rtk_valid,rtk_age_ms,rtk_fix,rtk_fixed,rtk_lat,rtk_lon,rtk_alt_m,rtk_sats,gp21_valid,gp21_age_ms,gp21_quality,gp21_lat,gp21_lon,gp21_alt_m,gp21_sats,gp21_hdop,protocol_version,imu_hold,imu_batch_count,imu_new_sample,point_index,imu_time_est_ms';
function csv({at,port,frame:f,seed,estimated}){
 const {imu:i,rtk:r,gp21:g}=f;
 const o=seed?.frame[seed.source],base=seed?.frame.imu.valid?seed.frame.imu:null;
 const rows=[],n=f.points.length;
 for(let k=0;k<Math.max(1,n);k++){
  const p=f.points[k]||i;
  const time=n&&!estimated?f.receivedAt-i.ageMs-(n-1-k)*100:null;
  // 每帧的卫星定位只记录一次。无 IMU 或保活仍保留独立行。
  const fix=k+1>=n?[+r.valid,r.ageMs,r.fix,+r.fixed,r.lat,r.lon,r.alt,r.sats,
   +g.valid,g.ageMs,g.quality,g.lat,g.lon,g.alt,g.sats,g.hdop]:Array(16).fill(null);
  rows.push([estimated?null:at.toFixed(3),estimated?null:f.receivedAt,port,f.rac,f.seq,f.flags,f.utcSec,+f.phone,f.batteryMv,
   seed?.source,o?.lat,o?.lon,base?.x,base?.y,base?+base.locked:null,base?.northDeg,+i.valid,i.ageMs,p.x,p.y,p.z,+i.locked,i.northDeg,
   ...fix,f.version,+f.hold,n,Number(n>0),n?k:null,time].join(',')+'\r\n');
 }
 return rows.join('');
}

// 无索引时只恢复顺序，不冒充真实到达时间。
async function* bare(file){
 const stream=new RelayStream(true);
 let t=0;
 for await(const chunk of fs.createReadStream(file)){
  for(const frame of stream.push(chunk,t,t)){
   yield {header:{port:'RAW'},frames:[{...frame,receivedAt:t}],receivedAt:t,offsetMs:t,estimated:true,stats:stream.parser.stats};
   t+=1000;
  }
 }
}
function validSeed(s){
 const f=s?.frame;
 if(!Number.isSafeInteger(f?.rac)||!Number.isSafeInteger(f?.seq)||!['local','rtk','gp21'].includes(s.source))return false;
 for(const p of [f.imu,f.rtk,f.gp21])if(!p||typeof p.valid!=='boolean'||(p.ageMs!=null&&!Number.isFinite(p.ageMs)))return false;
 return [f.imu.x,f.imu.y,f.imu.northDeg,f.rtk.lat,f.rtk.lon,f.gp21.lat,f.gp21.lon].every(Number.isFinite)
  &&typeof f.imu.locked==='boolean'&&[f.rtk,f.gp21].every(p=>!p.valid||(Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180))
  &&(s.source==='local'||(s.source==='rtk'?f.rtk.fixed===true:f.gp21.valid));
}
async function* readPort(file,allowBare){
 const indexed=await fs.promises.stat(file+'.jsonl').catch(e=>{if(e.code!=='ENOENT')throw e});
 if(!indexed&&!allowBare)throw Error('多串口同步需要每个 .bin 对应的 .bin.jsonl');
 let port,seeds,base;
 for await(const row of indexed?replayRelay(file,false):bare(file)){
  if(!port){
   port=row.header.port;
   if(typeof port!=='string'||!/^[a-z0-9_][a-z0-9_.:/\\-]{0,127}$/i.test(port))throw Error('串口名无效');
   const nav=row.header.navigation;
   if(nav&&(!Number.isSafeInteger(nav.start)||!Array.isArray(nav.seeds)||!nav.seeds.every(validSeed)))throw Error('导航起点索引损坏');
   seeds=new Map(nav?.seeds.map(s=>[s.frame.rac,s]));
   base=nav?.start??(row.receivedAt-row.offsetMs);
   if(nav)for(const seed of seeds.values())yield {time:base,port,seed,initial:true,frame:seed.frame};
  }
  for(const frame of row.frames){
   const seed=seeds.get(frame.rac);
   if(seeds.size&&!seed)continue;
   yield {time:base+row.offsetMs,port,frame,seed,estimated:row.estimated,crc:row.stats.crcErrors};
  }
 }
}

// 每个串口保留一条前瞻记录，按共同起始时刻归并，导出内存与时长无关。
async function* merged(files,allowBare=false){
 const readers=files.map(f=>readPort(f,allowBare&&files.length===1));
 try{
  const heads=[];
  for(const r of readers)heads.push((await r.next()).value);
  const ports=heads.filter(Boolean).map(h=>h.port);
  if(new Set(ports).size!==ports.length)throw Error('同一串口请一次打开一个录制文件');
  let start;
  while(true){
   let i=-1;
   for(let k=0;k<heads.length;k++)if(heads[k]&&(i<0||heads[k].time<heads[i].time))i=k;
   if(i<0)return;
   const row=heads[i];
   start??=row.time;
   yield {...row,at:row.time-start};
   heads[i]=(await readers[i].next()).value;
  }
 }finally{await Promise.all(readers.map(r=>r.return()))}
}
async function exportCsv(files,output,allowBare=false){
 const handle=await fs.promises.open(output,'wx');
 let count=0,pointCount=0,text='\ufeff'+fields+'\r\n',duration=0;
 try{
  for await(const row of merged(files,allowBare)){
   if(row.initial)continue;
   text+=csv(row);count++;pointCount+=row.frame.points.length;duration=row.at;
   if(text.length>=65536){await handle.writeFile(text);text=''}
  }
  await handle.writeFile(text);await handle.sync();
 }catch(e){
  await handle.close();await fs.promises.unlink(output).catch(()=>{});throw e;
 }
 await handle.close();
 return {file:output,count,pointCount,duration};
}

class NavigationSession{
 constructor(router,notify){
  this.router=router;this.notify=notify;this.ports=new Map();
 }
 get busy(){return !!(this.starting||this.running||this.closing)}
 status(){
  return {running:this.running,closing:!!this.closing,folder:this.folder,
   elapsed:this.running?performance.now()-this.clock:0,bytes:[...this.ports.values()].reduce((n,c)=>n+c.bytes,0)};
 }
 async start(folder,targets){
  if(this.busy)throw Error('已有导航录制任务');
  if(!Array.isArray(targets)||!targets.length)throw Error('请选择在线终端');
  const groups=new Map(),seeds=[];
  for(const {port,rac,source} of targets){
   const r=this.router.receivers.get(port);
   const frame=r?.stream.snapshot(performance.now()).find(n=>n.rac===rac&&n.online);
   if(frame&&!frame.imu.valid)frame.imu={valid:false,locked:false,x:0,y:0,z:0,northDeg:0,ageMs:frame.imu.ageMs};
   if(!r?.port.isOpen||!frame||!validSeed({source,frame}))throw Error('终端已断开或起点已失效，请重新选择');
   if(!groups.has(r))groups.set(r,[]);
   groups.get(r).push({source,frame});seeds.push({port,source,frame});
  }
  this.clock=performance.now();const start=Date.now();
  this.starting=(async()=>{
   this.folder=await fs.promises.mkdtemp(path.join(folder,'LoRa_NAV_'+start+'_'));
   try{
    for(const [r,list] of groups){
     const capture=await RelayCapture.create(this.folder,r.path,r.baudRate,()=>this.stop(),{start,seeds:list});
     capture.start=this.clock;
     this.ports.set(r,capture);
    }
    for(const r of groups.keys())if(!r.port.isOpen||this.router.receivers.get(r.path)!==r)throw Error('录制启动时串口已断开');
    this.running=true;
    return {seeds,...this.status()};
   }catch(e){
    await Promise.all([...this.ports.values()].map(c=>c.close()));this.ports.clear();throw e;
   }
  })();
  try{return await this.starting}finally{this.starting=null}
 }
 append(r,chunk,now,wall){if(this.running)this.ports.get(r)?.append(chunk,now,wall)}
 disconnected(r){
  if(!this.running||!this.ports.has(r))return;
  this.notify(r.path+' 已断开，该端口已停止采集',true);
  if([...this.ports.keys()].every(p=>this.router.receivers.get(p.path)!==p))this.stop();
 }
 async stop(){
  if(this.starting)await this.starting.catch(()=>{});
  if(this.closing)return this.closing;
  if(!this.running)return {};
  this.running=false;
  this.closing=(async()=>{
   const info=await Promise.all([...this.ports.values()].map(c=>c.close()));
   const failed=info.find(c=>c.error);
   if(failed)throw Error(failed.error);
   const files=info.map(c=>c.file);
   const result=await exportCsv(files,path.join(this.folder,'navigation.csv'));
   this.notify('已保存 '+result.count+' 帧 · '+result.file,false);
   return {...result,files};
  })().catch(e=>{
   const error=e.message+' · '+this.folder;
   this.notify(error,true);return {error};
  }).finally(()=>{this.ports.clear();this.closing=null});
  return this.closing;
 }
}
module.exports={NavigationSession,merged,exportCsv};
