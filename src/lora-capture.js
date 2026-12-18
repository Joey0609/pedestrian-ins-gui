'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {createInterface}=require('node:readline');
const {RelayStream}=require('./lora-relay');

// .bin 原样保留串口每一字节（包括坏帧和噪声）。索引只在对应数据完整写入后追加。
class RelayCapture {
  static async create(folder,port,baudRate,onError,navigation) {
    const name='LoRa_'+port.replace(/[^0-9a-z_-]/gi,'_')+'_'+Date.now()+'_'+randomUUID().slice(0,8);
    const file=path.join(folder,name+'.bin');
    const raw=await fs.promises.open(file,'wx');
    let index;
    try {
      index=await fs.promises.open(file+'.jsonl','wx');
      await index.writeFile(JSON.stringify({format:'wj-lora-uart',version:1,port,baudRate,navigation})+'\n');
      return new RelayCapture(file,raw,index,onError);
    }catch(error){
      await Promise.allSettled([raw.close(),index?.close()]);
      throw error;
    }
  }
  constructor(file,raw,index,onError) {
    Object.assign(this,{file,raw,index,onError,bytes:0,queued:0,chain:Promise.resolve()});
  }
  fail(e) {
    if(this.error)return;
    this.error=e.message;
    this.onError?.(this.error);
  }
  append(chunk,monoMs,receivedAt) {
    if(this.closing||this.error)return;
    if(this.queued+chunk.length+128>2**22)return this.fail(Error('磁盘写入积压，已停止原始录制'));
    const data=Buffer.from(chunk);
    this.start??=monoMs;
    const offsetMs=monoMs-this.start;
    this.queued+=data.length+128;
    this.chain=this.chain.then(async()=>{
      if(this.error)return;
      await this.raw.writeFile(data);
      await this.index.writeFile(JSON.stringify({offset:this.bytes,length:data.length,offsetMs,receivedAt})+'\n');
      this.bytes+=data.length;
    }).catch(e=>this.fail(e)).finally(()=>{this.queued-=data.length+128});
  }
  close() {
    if(!this.closing)this.closing=this.chain.then(async()=>{
      const files=[this.raw,this.index];
      for(const result of [...await Promise.allSettled(files.map(f=>f.sync())),...await Promise.allSettled(files.map(f=>f.close()))]){
        if(result.status==='rejected')this.fail(result.reason);
      }
      return {file:this.file,bytes:this.bytes,error:this.error};
    });
    return this.closing;
  }
}

// 离线、实时共用同一解析器，时间轴由上层消费，绝不把录制内容写回串口。
async function* replayRelay(file,details=true) {
  const stream=new RelayStream(true),raw=await fs.promises.open(file,'r');
  const input=fs.createReadStream(file+'.jsonl');
  const lines=createInterface({input,crlfDelay:Infinity});
  let header,offset=0,last=0;
  try {
    for await(const line of lines) {
      const r=JSON.parse(line);
      if(!header){
        if(r.format!=='wj-lora-uart'||r.version!==1)throw Error('不支持的 LoRa 录制格式');
        header=r;continue;
      }
      const {length,offsetMs,receivedAt}=r;
      if(r.offset!==offset||!Number.isSafeInteger(length)||length<1||length>2**22||
        !Number.isFinite(offsetMs)||offsetMs<last||!Number.isFinite(receivedAt))throw Error('LoRa 时间索引损坏');
      const chunk=Buffer.alloc(length);
      for(let n=0;n<length;){
        const {bytesRead}=await raw.read(chunk,n,length-n,offset+n);
        if(!bytesRead)throw Error('LoRa 录制数据不完整');
        n+=bytesRead;
      }
      last=offsetMs;offset+=length;
      const frames=stream.push(chunk,offsetMs,receivedAt);
      yield {header,offsetMs,receivedAt,chunk,frames,nodes:details?stream.snapshot(offsetMs):undefined,stats:{...stream.parser.stats}};
    }
    if(!header||offset!==(await raw.stat()).size)throw Error('LoRa 时间索引不完整');
  }finally{lines.close();input.destroy();await raw.close()}
}
module.exports={RelayCapture,replayRelay};

