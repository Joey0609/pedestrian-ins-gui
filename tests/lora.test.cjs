const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {EventEmitter}=require('node:events');
const {RelayParser,RelayStream,crc16}=require('../src/lora-relay');
const {RelayCapture,replayRelay}=require('../src/lora-capture');
const {WSManager,decodeUsbJsonlLine}=require('../src/wsManager');
const {SerialRouter}=require('../src/serial-router');

// Python struct.pack('<2sBBIHIfffhHiiiBBHiiiBBHHH', ...) 独立生成，载荷自带 AA 55 和 0A。
const oldVector=Buffer.from('aa55017f01aa550affff803bb16a0000a03f000020c000000000e3f4780052cf930e206a754650fbffff04182602ff53e1ed218255a4508b0100010a6000f000780f05930a','hex');
const vector=Buffer.from('aa55027f01aa550affff803bb16a0000a03f000020c000000000e3f4780000800000000000800000000000800000000000800000000000800000000000800000000000800000000000800000000000800000000052cf930e206a754650fbffff04182602ff53e1ed218255a4508b0100010a6000f000780f79d40a','hex');
function packet(seq,rac=1,edit=()=>{}){
 const b=Buffer.from(vector);
 b.writeUInt32LE(rac,4);b.writeUInt16LE(seq,8);edit(b);
 b.writeUInt16LE(crc16(b.subarray(2,120)),120);return b
}
test('v2 reference vector, every split position, signed little-endian fields',()=>{
 assert.equal(crc16(Buffer.from('123456789')),0x4b37);
 for(let split=0;split<=123;split++){
  const p=new RelayParser();
  const all=[...p.push(vector.subarray(0,split)),...p.push(vector.subarray(split))];
  assert.equal(all.length,1);const n=all[0];
  assert.equal(n.rac,0x0a55aa01);assert.equal(n.seq,65535);assert.equal(n.utcSec,1790000000);
  assert.deepEqual(n.imu,{x:1.25,y:-2.5,z:0,ageMs:120,northDeg:-28.45,locked:true,valid:true});
  assert.deepEqual(n.rtk,{lat:24.456789,lon:118.21,alt:-1.2,sats:24,ageMs:550,fix:4,fixName:'narrow_int',valid:true,fixed:true});
  assert.deepEqual(n.gp21,{lat:-30.4000001,lon:-153.7899999,alt:101.2,sats:10,ageMs:240,quality:1,hdop:.96,valid:true});
  assert.equal(n.batteryMv,3960);assert.equal(n.phone,true)
 }
});
test('rejects corrupt bytes across header, body, CRC and footer then resynchronizes',()=>{
 for(let at=0;at<123;at++){
  const p=new RelayParser(),bad=Buffer.from(vector);bad[at]^=8;
  const noisy=Buffer.concat([Buffer.from([10,170]),bad,vector.subarray(0,40),vector,packet(5)]);
  const frames=[];
  for(const byte of noisy){frames.push(...p.push(Buffer.from([byte])));assert.ok(p.tail.length<123)}
  assert.deepEqual(frames.map(f=>f.seq),[65535,5]);assert.equal(p.stats.skipped,noisy.length-246)
 }
});
test('independent age gates include 3000 ms, legitimate origin, GP21 fallback and unknowns',()=>{
 const s=new RelayStream();
 s.push(packet(0,7,b=>{b.fill(0,14,26);b[3]=31;b.writeUInt16LE(3000,28)}),0,500);
 let n=s.snapshot(0)[0];assert.ok(n.imu.valid);assert.equal(n.phone,false);assert.equal(n.utcSec,null);
 n=s.snapshot(1)[0];assert.ok(!n.imu.valid&&!n.imu.locked&&n.rtk.fixed&&n.gp21.valid);
 n=s.snapshot(2451)[0];assert.ok(!n.rtk.valid&&n.gp21.valid);
 s.push(packet(1,7,b=>{b[3]=16;b.writeUInt16LE(65535,28);b.writeUInt16LE(65535,114);b.writeUInt16LE(0,118)}),3000,3500);
 n=s.snapshot(3001)[0];assert.equal(n.imu.ageMs,null);assert.equal(n.gp21.hdop,null);
 assert.equal(n.batteryMv,null);assert.ok(!n.rtk.valid&&n.gp21.valid);
 assert.equal(s.snapshot(6001)[0].gp21.valid,false);
 s.push(packet(2,7,b=>{b.writeFloatLE(NaN,14);b[96]=3}),7000,7500);
 n=s.snapshot(7000)[0];assert.ok(!n.imu.valid&&n.rtk.valid&&!n.rtk.fixed)
});
test('RAC isolation, wrap, duplicates, gaps, delayed frames and restart',()=>{
 const s=new RelayStream();
 const frames=[packet(65535),packet(0),packet(3,2),packet(0),packet(2),packet(1)];
 s.push(Buffer.concat(frames),0,0);
 const a=s.snapshot(0).find(n=>n.rac===1);assert.equal(a.lost,1);assert.equal(a.count,3);
 assert.equal(a.late,1);assert.equal(a.duplicates,1);
 assert.equal(s.snapshot(3001).find(n=>n.rac===2).imu.valid,false);
 s.push(packet(0),4000,4000);s.push(packet(1),5000,5000);
 assert.equal(s.snapshot(5000).find(n=>n.rac===1).breaks,1)
});
function mock(onOpen){
 const ports=[];
 class FakePort extends EventEmitter{
  constructor(options){super();this.options=options;this.writes=[];ports.push(this)}
  open(cb){this.isOpen=true;queueMicrotask(()=>{cb();onOpen?.(this)})}
  write(data){this.writes.push(data)}
  close(cb){this.isOpen=false;this.emit('close');cb?.()}
 }
 const m=Object.create(WSManager.prototype);
 Object.assign(m,{serialConns:{},conns:{},router:new SerialRouter(m,FakePort,decodeUsbJsonlLine)});
 return {m,ports}
}
test('auto LoRa recognition, command isolation, collision, close and re-open',async()=>{
 const {m,ports}=mock(p=>{p.emit('data',vector.subarray(0,3));p.emit('data',vector.subarray(3))});
 const first=m.probeSerialPort({mode:'auto',path:'COM5'});
 assert.equal((await m.probeSerialPort({mode:'esp',path:'com5'})).status,'busy');
 assert.equal((await first).type,'lora');
 assert.equal((await m.probeSerialPort({path:'COM5'})).ok,false);
 m._sendSerialHeartbeats();m.broadcast({cmd:'getSettings'});
 assert.deepEqual(m.listConnections(),[]);assert.equal(m.router.snapshot()[0].nodes.length,1);
 assert.equal(ports[0].options.baudRate,9600);assert.deepEqual(ports[0].writes,[]);
 await m.router.release('COM5');assert.equal(m.router.snapshot().length,0);
 assert.equal((await m.probeSerialPort({path:'COM5',mode:'lora',baudRate:19200})).status,'listening');
 assert.equal(ports[1].options.baudRate,19200);assert.deepEqual(ports[1].writes,[])
});
test('silent automatic and OTA probes never transmit; explicit ESP still requires handshake',async()=>{
 const {m,ports}=mock();
 const [unknown,ota,esp]=await Promise.all(['auto','esp-only','esp'].map((mode,i)=>m.probeSerialPort({path:'COM'+(i+1),mode,baudRates:[921600],timeoutMs:250})));
 assert.equal(unknown.status,'unknown');assert.equal(ota.ok,false);assert.equal(esp.ok,false);
 assert.ok(ports.filter(p=>p.options.path!=='COM3').every(p=>!p.writes.length));
 assert.equal(m.listConnections().length,0)
});
test('ESP JSONL v1 is identified before the first automatic write',async()=>{
 const {m,ports}=mock(p=>{
  assert.equal(p.writes.length,0);
  p.emit('data',Buffer.from('{"type":"ready","protocol":"esp-usb-jsonl","version":1}\r\n'));
  p.emit('data',Buffer.from('{"type":"response","payload":{"ts":3,"deviceid":"A","wifi_mac":"B","ip_addr":"C"}}\r\n'))
 });
 const res=await m.probeSerialPort({path:'COM2',mode:'auto',espHint:true});
 assert.equal(res.type,'serial');assert.equal(res.ok,true);assert.equal(ports[0].writes.length,2);
 assert.equal(m.listConnections()[0].ip,'COM2');assert.equal(m.router.snapshot().length,0)
});
test('raw UART capture preserves noise, partial frames, timings and CRC failures for replay',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'wj-lora-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const capture=await RelayCapture.create(dir,'COM7',9600);
 const bad=Buffer.from(vector);bad[15]^=2;
 const chunks=[Buffer.from([0,1,10]),vector.subarray(0,14),Buffer.concat([vector.subarray(14),bad,packet(1)])];
 chunks.forEach((b,i)=>capture.append(b,100+i*550,900+i*550));
 const out=await capture.close();assert.equal(out.error,undefined);
 assert.deepEqual(await fs.readFile(out.file),Buffer.concat(chunks));
 const rows=[];for await(const row of replayRelay(out.file))rows.push(row);
 assert.deepEqual(rows.map(r=>r.offsetMs),[0,550,1100]);assert.equal(rows[2].receivedAt,2000);
 assert.equal(rows[2].nodes.length,2);assert.equal(rows[2].stats.crcErrors,1);
 await fs.truncate(out.file,10);
 await assert.rejects(async()=>{for await(const _ of replayRelay(out.file)){}},/不完整/)
});


test('10000 interleaved frames with random cuts and trailing E22 RSSI maintain per-RAC sequence',()=>{
 const s=new RelayStream(),chunks=[];
 for(let j=0;j<10000;j++){
  chunks.push(packet((65500+Math.floor(j/10))&65535, j%10),Buffer.from([0xaa]))
 }
 const buf=Buffer.concat(chunks);let seed=13,total=0;
 for(let i=0;i<buf.length;){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  const length=1+seed%277;
  total+=s.push(buf.subarray(i,i+length),i,i).length;i+=length
 }
 assert.equal(total,10000);assert.equal(s.parser.stats.crcErrors,0);
 const rows=s.snapshot(buf.length);assert.equal(rows.length,10);
 assert.ok(rows.every(n=>n.lost===0&&n.count===1000))
});
test('idle status permits ESP query but requires a protocol response, data and close stay isolated',async()=>{
 const {m,ports}=mock(p=>{
  p.emit('data',Buffer.from('{"type":"usb_status","log_dropped":0,"telemetry_dropped":0,"response_dropped":0,"tx_timeouts":0,"tx_partial":0}\n'));
  p.emit('data',Buffer.from('{"type":"response","payload":{"deviceid":"A","ip_addr":"B","wifi_mac":"C"}}\n'));
  assert.equal(m.listConnections().length,0);
  p.emit('data',Buffer.from('{"type":"response","payload":{"protocol":"esp-usb-jsonl","version":1}}\n'))
 });
 const res=await m.probeSerialPort({path:'COM7',mode:'auto'});
 assert.equal(res.status,'connected');assert.equal(ports[0].writes.length,2);
 ports[0].close();assert.equal(m.listConnections().length,0)
});
test('unplug flushes valid and damaged bytes and reopens with clean state',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'wj-lora-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const {m,ports}=mock();
 const opts={path:'COM7',mode:'lora'};
 await m.probeSerialPort(opts);
 const file=await m.router.startRecording(opts.path,dir);
 ports[0].emit('data',vector);
 ports[0].emit('data',Buffer.from([0xaa,0x55]));
 ports[0].close();await m.router.flush();
 assert.equal(m.router.snapshot().length,0);
 assert.deepEqual(await fs.readFile(file),Buffer.concat([vector,Buffer.from([0xaa,0x55])]));
 await m.probeSerialPort(opts);
 assert.equal(m.router.snapshot()[0].nodes.length,0);
 assert.equal(m.router.snapshot()[0].recording,null)
});


const {NavigationSession,merged,exportCsv}=require('../src/lora-session');
test('两个接收机同一 RAC，合并排序、跨块、重复帧与选定终端过滤',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'wj-nav-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const router={receivers:new Map()};
 const nav=new NavigationSession(router,()=>{});
 const targets=['COM8','COM9'].map(port=>{
  const stream=new RelayStream();
  stream.push(packet(0,7),performance.now(),Date.now());
  router.receivers.set(port,{path:port,port:{isOpen:true},stream,baudRate:9600});
  return {port,rac:7,source:port==='COM8'?'local':'rtk'};
 });
 const result=await nav.start(folder,targets);
 assert.equal(result.seeds.length,2);
 const [a,b]=router.receivers.values(),stamp=nav.clock;
 const bytes=Buffer.concat([packet(1,7),packet(1,7),packet(2,88)]);
 nav.append(a,bytes.subarray(0,15),stamp+50,1000);
 nav.append(b,packet(1,7),stamp+100,1100);
 nav.append(a,bytes.subarray(15),stamp+200,1200);
 nav.append(b,packet(2,7),stamp+500,1500);
 const end=await nav.stop();
 assert.equal(end.count,3);assert.equal(end.duration,500);
 const rows=(await fs.readFile(end.file,'utf8')).trim().split('\n');
 assert.deepEqual(rows.slice(1).map(r=>r.split(',')[2]),['COM9','COM8','COM9']);
 assert.deepEqual(await fs.readFile(end.files[0]),bytes);
 const out=path.join(folder,'again.csv');
 await exportCsv(end.files.reverse(),out);
 assert.equal(await fs.readFile(out,'utf8'),await fs.readFile(end.file,'utf8'));
 const events=[];
 for await(const e of merged(end.files))events.push(e);
 assert.deepEqual(events.map(e=>e.at),[0,0,100,200,500]);
 assert.equal(nav.busy,false);
});
test('无时间索引的文件只能单独按顺序浏览，不能参与跨串口同步',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'wj-raw-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 const f=path.join(folder,'raw.bin');
 await fs.writeFile(f,Buffer.concat([packet(1),packet(2)]));
 const rows=[];
 for await(const row of merged([f],true))rows.push(row);
 assert.ok(rows.every(r=>r.estimated));
 assert.equal(rows.length,2);
 await assert.rejects(merged([f,f],true).next(),/同步/);
});

test('断开最后一个接收机和退出清理均等待录制、索引、CSV 落盘',async t=>{
 const folder=await fs.mkdtemp(path.join(os.tmpdir(),'wj-end-'));
 t.after(()=>fs.rm(folder,{recursive:true,force:true}));
 for(const disconnect of [true,false]){
  const router=new SerialRouter(new EventEmitter(),null,null);
  const nav=router.navigation=new NavigationSession(router,()=>{});
  const stream=new RelayStream();
  stream.push(packet(0),performance.now(),Date.now());
  const port=new EventEmitter();port.isOpen=true;
  router.attach('COM1',9600,port,stream,[]);
  const r=await nav.start(folder,[{port:'COM1',rac:1,source:'rtk'}]);
  port.emit('data',packet(1));
  if(disconnect)port.emit('close');
  await router.flush();
  assert.equal(nav.busy,false);
  const list=await fs.readdir(r.folder);
  assert.equal(list.length,3);
  const raw=path.join(r.folder,list.find(f=>f.endsWith('.bin')));
  assert.deepEqual(await fs.readFile(raw),packet(1));
  assert.equal((await fs.readFile(path.join(r.folder,'navigation.csv'),'utf8')).trim().split('\n').length,2);
  await fs.truncate(raw,50);
  await assert.rejects(exportCsv([raw],path.join(r.folder,'bad.csv')),/不完整/);
  await assert.rejects(fs.stat(path.join(r.folder,'bad.csv')),/ENOENT/);
 }
});

function batch(seq,n,flags=127){
 return packet(seq,42,b=>{
  b[3]=flags;b.writeUInt16LE(60,28);
  for(let k=1;k<n;k++){
   const at=30+(k-1)*6;
   b.writeInt16LE(k*100,at);b.writeInt16LE(-k*50,at+2);b.writeInt16LE(k*5,at+4);
  }
 });
}
test('v2 批内增量相对 P0，9 个槽及首个空槽，最新点状态',()=>{
 for(let n=1;n<=10;n++){
  const [f]=new RelayParser().push(batch(33,n));
  assert.equal(f.points.length,n);
  for(let j=0;j<n;j++)assert.deepEqual(f.points[j],{x:1.25+j/10,y:-2.5-j/20,z:j/200});
  assert.equal(f.imu.x,f.points.at(-1).x);
 }
 const [zero]=new RelayParser().push(packet(6,1,b=>b.fill(0,30,84)));
 assert.equal(zero.points.length,10);
});
test('保活不计点，非法组合单独计数，其他源仍有效',()=>{
 const stream=new RelayStream();
 for(const [i,b] of [batch(0,10),batch(1,3),batch(2,1,255),batch(3,1,252),batch(4,1,124)].entries()){
  const [f]=stream.push(b,i*1000,10000+i*1000);
  assert.ok(f.rtk.fixed&&f.gp21.valid);
  if(i>1)assert.equal(f.points.length,0);
  if(i===2)assert.ok(f.hold&&f.imu.valid);
  if(i===3)assert.ok(f.imuError&&!f.imu.valid);
 }
 const [d]=stream.snapshot(4000);
 assert.equal(d.pointCount,13);assert.equal(d.holds,1);assert.equal(d.imuErrors,1);
 assert.equal(d.pointRate,.75);assert.equal(d.utilization,26);
});
test('v1 仅离线解析，混合录制正确识别长度',()=>{
 assert.equal(new RelayParser().push(oldVector).length,0);
 const p=new RelayParser(true);
 assert.deepEqual(p.push(Buffer.concat([oldVector,vector,oldVector])).map(f=>f.version),[1,2,1]);
 assert.equal(p.stats.skipped,0);
});
test('CSV 分离真实时间与子点估算，保活、无效帧留存，RTK 只在末行出现',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'wj-v2-'));
 t.after(()=>fs.rm(dir,{force:true,recursive:true}));
 const c=await RelayCapture.create(dir,'COM5',9600);
 c.append(batch(0,10),100,1500);c.append(batch(1,1,255),1100,2500);c.append(batch(2,1,124),2100,3500);
 await c.close();
 const out=await exportCsv([c.file],path.join(dir,'test.csv'));
 const [head,...data]=(await fs.readFile(out.file,'utf8')).trim().split(/\r?\n/).map(r=>r.split(','));
 assert.ok(data.every(r=>r.length===head.length));assert.equal(data.length,12);
 const col=name=>data.map(row=>row[head.indexOf(name)]);
 assert.deepEqual(col('imu_time_est_ms'),['540','640','740','840','940','1040','1140','1240','1340','1440','','']);
 assert.equal(col('host_received_ms')[0],'1500');assert.equal(col('host_monotonic_ms')[10],'1000.000');
 assert.equal(col('rtk_sats').filter(Boolean).length,3);
 assert.equal(col('imu_hold')[10],'1');assert.equal(col('imu_batch_count')[10],'0');
 assert.equal(col('imu_new_sample')[10],'0');assert.equal(out.pointCount,10);
});
