'use strict';

// LORA_GP21_RELAY_PROTOCOL.md §3；空中协议和串口切块无关。
const SIZE = 123;
const MAGIC = Buffer.from([0xaa, 0x55]);
const RATES = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
const FIX = ['无效', 'SINGLE', 'PSRDIFF', 'FLOAT', 'narrow_int', '其他'];
function crc16(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i=0; i<8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xa001 : 0);
  }
  return crc;
}
function decode(b) {
  const shift=b[2]===2?54:0, flags=b[3], age=at=>b.readUInt16LE(at)===0xffff?null:b.readUInt16LE(at);
  const coords=at=>({
    lat:b.readInt32LE(at)/1e7, lon:b.readInt32LE(at+4)/1e7,
    alt:b.readInt32LE(at+8)/1000, sats:b[at+13]
  });
  const imu={x:b.readFloatLE(14),y:b.readFloatLE(18),z:b.readFloatLE(22),
    northDeg:b.readInt16LE(26)/100, ageMs:age(28)};
  const rtk={...coords(30+shift),fix:b[42+shift],fixName:FIX[b[42+shift]]||'未知',ageMs:age(44+shift)};
  const gp21={...coords(46+shift),quality:b[58+shift],hdop:age(60+shift)==null?null:age(60+shift)/100,ageMs:age(62+shift)};
  const validLocation=p=>Math.abs(p.lat)<=90 && Math.abs(p.lon)<=180;
  const fresh=p=>p.ageMs!=null&&p.ageMs<=3000;
  imu.valid=fresh(imu)&&!!(flags & 1) && [imu.x,imu.y,imu.z].every(Number.isFinite);
  imu.locked=imu.valid && !!(flags & 2) && Math.abs(imu.northDeg)<=180;
  rtk.valid=fresh(rtk)&&!!(flags & 4) && rtk.fix>0 && rtk.fix<=5 && validLocation(rtk);
  rtk.fixed=rtk.valid && !!(flags & 8) && rtk.fix===4;
  gp21.valid=fresh(gp21)&&!!(flags & 16) && gp21.quality>0 && validLocation(gp21);
  const hold=!!shift&&!!(flags&128),points=[];
  let imuError=hold&&(!(flags&1)||b.readInt16LE(30)!==-32768);
  if(imu.valid&&!hold){
    const {x,y,z}=imu;
    points.push({x,y,z});
    // 增量都相对于 P0，零偏移也是真实的静止观测。
    for(let at=30;at<30+shift;at+=6){
      const dx=b.readInt16LE(at);
      if(dx===-32768)break;
      const dy=b.readInt16LE(at+2),dz=b.readInt16LE(at+4);
      if(dy===-32768||dz===-32768){imuError=true;break}
      points.push({x:x+dx/1000,y:y+dy/1000,z:z+dz/1000});
    }
  }
  if(imuError){imu.valid=false;imu.locked=false;points.length=0}
  if(points.length)Object.assign(imu,points.at(-1));
  return {version:b[2],flags,hold,points,imuError,rac:b.readUInt32LE(4),seq:b.readUInt16LE(8),
    utcSec:(flags & 64) ? b.readUInt32LE(10)||null : null,phone:!!(flags & 32),
    batteryMv:b.readUInt16LE(64+shift)||null,imu,rtk,gp21};
}

class RelayParser {
  constructor(offline=false) {
    this.offline=offline;
    this.tail=Buffer.alloc(0);
    this.stats={imuErrors:0,frames:0,crcErrors:0,formatErrors:0,skipped:0};
  }
  push(chunk) {
    const bytes=this.tail.length?Buffer.concat([this.tail,chunk]):chunk;
    const out=[];
    let pos=0,consumed=0;
    while(pos<bytes.length) {
      const at=bytes.indexOf(MAGIC,pos);
      if(at<0) {
        pos=bytes.length-(bytes.at(-1)===0xaa?1:0);
        break;
      }
      pos=at;
      if(bytes.length-at<3)break;
      const version=bytes[at+2];
      const size=version===2?SIZE:this.offline&&version===1?69:0;
      if(!size){this.stats.formatErrors++;pos++;continue}
      if(bytes.length-at<size)break;
      const b=bytes.subarray(at,at+size),end=size-3;
      if(b[size-1]!==10)this.stats.formatErrors++;
      else if(crc16(b.subarray(2,end))!==b.readUInt16LE(end))this.stats.crcErrors++;
      else {
        const f=decode(b);
        if(f.imuError)this.stats.imuErrors++;
        out.push(f);
        this.stats.frames++;
        pos+=size;consumed+=size;
        continue;
      }
      pos++;
    }
    this.stats.skipped+=pos-consumed;
    this.tail=Buffer.from(bytes.subarray(pos));
    return out;
  }
}

// 每个接收口独立持有 RAC 表。接收时间使用单调时钟，UTC 只用于展示与导出。
class RelayStream {
  constructor(offline=false) {
    this.parser=new RelayParser(offline);
    this.nodes=new Map();
  }
  push(chunk,monoMs,wallMs) {
    const accepted=[];
    for(const frame of this.parser.push(chunk)) {
      const id=frame.rac;
      let node=this.nodes.get(id);
      if(!node) {
        if(this.nodes.size>=1024)this.nodes.delete(this.nodes.keys().next().value);
        node={count:0,lost:0,duplicates:0,late:0,breaks:0,times:[],sizes:[],pointCount:0,imuErrors:0,holds:0};
      } else {
        const diff=(frame.seq-node.frame.seq)&65535;
        // v1 没有启动 ID。短时间内倒序不覆盖最新定位，连续新序列可恢复。
        const silence=monoMs-node.at>30000;
        const restart=node.candidate!=null && ((frame.seq-node.candidate)&65535)===1;
        if(!silence && diff===0){node.duplicates++;continue}
        if(!silence && diff>=32768 && !restart){
          node.candidate=frame.seq;node.late++;continue;
        }
        if(silence || diff>=32768 || (frame.seq===0 && diff>256)){
          node.breaks++;node.times=[];node.sizes=[];
        }else node.lost+=diff-1;
      }
      node.candidate=null;node.count++;node.at=monoMs;node.receivedAt=wallMs;node.frame=frame;
      node.times.push(monoMs);
      node.sizes.push(frame.points.length);node.pointCount+=frame.points.length;
      node.imuErrors+=Number(frame.imuError);node.holds+=Number(frame.hold&&!frame.imuError);
      if(node.times.length>16){node.times.shift();node.sizes.shift()}
      this.nodes.delete(id);this.nodes.set(id,node);
      accepted.push({...frame,receivedAt:wallMs});
    }
    return accepted;
  }
  snapshot(now) {
    return [...this.nodes.values()].map(n=>{
      const {frame,times}=n,elapsed=Math.max(0,now-n.at);
      const dt=times.at(-1)-times[0],rate=dt>0?(times.length-1)*1000/dt:null;
      // 广播周期允许 0.5–10 秒。链路超时与各源的 3 秒门限分开。
      const online=elapsed<=Math.max(3000,rate?Math.min(30000,3000/rate):11000);
      const source=p=>{
        const ageMs=p.ageMs==null?null:p.ageMs+Math.floor(elapsed);
        return {...p,ageMs,valid:p.valid && ageMs!=null && ageMs<=3000};
      };
      const imu=source(frame.imu),rtk=source(frame.rtk),gp21=source(frame.gp21);
      imu.locked=imu.valid&&imu.locked;rtk.fixed=rtk.valid&&rtk.fixed;
      const total=n.sizes.reduce((a,b)=>a+b,0);
      return {...frame,imu,rtk,gp21,online,pointCount:n.pointCount,holds:n.holds,imuErrors:n.imuErrors,
        pointRate:!online?0:dt>0?(total-n.sizes[0])*1000/dt:null,utilization:total*10/n.sizes.length,phone:online?frame.phone:null,
        receivedAt:n.receivedAt,elapsed,rate:online?rate:0,count:n.count,lost:n.lost,
        duplicates:n.duplicates,late:n.late,breaks:n.breaks};
    });
  }
}
module.exports={RelayParser,RelayStream,crc16,RATES,SIZE};

