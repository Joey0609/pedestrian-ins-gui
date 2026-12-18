'use strict';
const {RelayStream,RATES}=require('./lora-relay');
const {RelayCapture}=require('./lora-capture');
const {performance}=require('node:perf_hooks');
const key=path=>/^com\d+$/i.test(path)?path.toUpperCase():path;

function espStatus(line) {
  try {
    const f=JSON.parse(line);
    return f?.type==='usb_status' && ['log_dropped','telemetry_dropped','response_dropped','tx_timeouts','tx_partial'].every(k=>Number.isSafeInteger(f[k]));
  }catch{return false}
}

// 单口只能有一个所有者。LoRa 端口从不加入 ESP 心跳、命令、升级或录制目标集合。
class SerialRouter {
  constructor(manager,Port,decodeUsb) {
    this.manager=manager;this.Port=Port;this.decodeUsb=decodeUsb;
    this.pending=new Map();this.receivers=new Map();this.flushing=new Set();
  }
  async probe(opts={}) {
    const path=key(String(opts.path||'').trim());
    const mode=opts.mode||'esp-only'; // 内部 OTA 调用只接受经被动识别的 ESP
    const failure=(error,status='open-failed')=>({path,ok:false,error,status});
    if(!path||!['auto','esp-only','esp','lora'].includes(mode))return failure('无效串口参数');
    if(!this.Port)return failure('串口驱动不可用');
    if(this.pending.has(path))return failure('正在识别此串口','busy');
    const relay=this.receivers.get(path);
    if(relay?.port.isOpen)return mode==='esp-only'||mode==='esp'?failure('LoRa 接收端口','busy'):this.result(relay);
    const serial=this.manager.serialConns[path];
    if(serial?.port.isOpen)return mode==='lora'?failure('ESP 已占用此端口','busy'):{
      ok:true,type:'serial',status:'connected',path,baudRate:serial.baudRate,deviceInfo:serial.deviceInfo,reused:true
    };
    const baud=Number(opts.baudRate)||9600;
    if(!RATES.includes(baud))return failure('不支持的 E22 波特率');
    const esp=[921600,460800,230400,115200];
    const rates=mode==='lora'?[baud]:mode==='auto'?
      [...new Set(opts.espHint?[921600,baud,115200]:[baud,921600,115200])]:
      (opts.baudRates||esp).filter(n=>esp.includes(n));
    const timeout=Math.max(250,Math.min(Number(opts.timeoutMs)||1600,12000));
    this.pending.set(path,true);
    try {
      let result=failure('未收到有效数据','unknown');
      for(const rate of rates){
        result=await this.listen(path,rate,mode,timeout,opts.keepOpen!==false);
        if(result.status!=='unknown')break;
      }
      return result;
    } finally {this.pending.delete(path)}
  }
  result(r){
    return {ok:true,type:'lora',status:r.stream.nodes.size?'connected':'listening',path:r.path,baudRate:r.baudRate};
  }
  listen(path,baudRate,mode,timeout,keep) {
    return new Promise(resolve=>{
      let port,timer,done=false,queried=false,ready=false,info=null,text='',initial=[];
      const stream=new RelayStream(),manager=this.manager;
      const stop=(status,error)=>finish({ok:false,path,baudRate,status,error});
      const fail=e=>stop('open-failed',e.message);
      const closed=()=>stop('open-failed','串口已断开');
      const deadline=ms=>{
        clearTimeout(timer);
        timer=setTimeout(()=>stop(queried?'handshake-failed':'unknown',queried?'ESP 协议握手未完成':'未收到可识别数据'),ms)
      };
      const query=()=>{
        if(queried||done)return;
        queried=true;deadline(Math.max(timeout,1200));
        manager._sendSerialHeartbeat(path,port);
        if(!manager._writeSerialCommand(port,{cmd:'getDeviceInfos'}))stop('open-failed','ESP 查询失败');
      };
      const finish=result=>{
        if(done)return;
        done=true;clearTimeout(timer);
        if(port){
          port.off('data',read);port.off('error',fail);port.off('close',closed);
          if(result.ok&&keep){
            if(result.type==='lora')this.attach(path,baudRate,port,stream,initial);
            else manager._adoptEsp(path,baudRate,port,info);
          }else if(port.isOpen){
            port.on('error',()=>{});
            return port.close(()=>resolve(result))
          }
        }
        resolve(result)
      };
      const read=chunk=>{
        if(done)return;
        if(!queried){
          const frames=stream.push(chunk,performance.now(),Date.now());
          if(frames.length){
            initial=frames;
            if(mode==='esp-only'||mode==='esp')return stop('busy','检测到 LoRa 帧');
            return finish({ok:true,type:'lora',status:'connected',path,baudRate});
          }
          if(stream.parser.tail.length){text='';return}
        }
        const lines=(text+chunk.toString('utf8')).split('\n');
        text=lines.pop();if(text.length>65536)text='';
        for(const line of lines){
          const parsed=this.decodeUsb(line.trim());
          if(parsed?.ready)ready=true;
          if(ready||espStatus(line))query();
          if(done)return;
          if(manager._isValidDeviceInfo(parsed?.message))info=parsed.message;
          if(ready&&info)return finish({ok:true,type:'serial',status:'connected',path,baudRate,deviceInfo:info});
        }
      };
      try{
        port=new this.Port({path,baudRate,dataBits:8,stopBits:1,parity:'none',autoOpen:false});
        port.on('error',fail);port.on('close',closed);
        if(mode!=='lora')port.on('data',read);
        deadline(5000);
        port.open(error=>{
          if(done){if(port.isOpen)port.close(()=>{});return}
          if(error)return fail(error);
          if(mode==='lora')return finish({ok:true,status:'listening',type:'lora',path,baudRate});
          deadline(timeout);
          // 仅用户明确指定 ESP 才允许对静默端口发起查询。
          if(mode==='esp')query()
        })
      }catch(e){fail(e)}
    })
  }
  attach(path,baudRate,port,stream,initial) {
    const r={path,baudRate,port,stream};
    this.receivers.set(path,r);
    const publish=frames=>{
      for(const frame of frames)this.manager.emit('relay-frame',{path,frame});
    };
    port.on('data',chunk=>{
      if(this.receivers.get(path)!==r)return;
      const now=performance.now(),wall=Date.now();
      r.capture?.append(chunk,now,wall);
      this.navigation?.append(r,chunk,now,wall);
      publish(stream.push(chunk,now,wall));
    });
    port.on('error',error=>{r.error=error.message;if(port.isOpen)port.close(()=>{})});
    port.on('close',()=>{
      if(this.receivers.get(path)!==r)return;
      this.receivers.delete(path);
      this.navigation?.disconnected(r);
      this.finishRecording(r);
      this.manager.emit('relay-notice',{path,message:r.error||'LoRa 串口已断开',error:!!r.error})
    });
    publish(initial);
  }
  snapshot(){
    const now=performance.now();
    return [...this.receivers.values()].map(r=>({...this.result(r),nodes:r.stream.snapshot(now),
      stats:{...r.stream.parser.stats},navigationRecording:!!this.navigation?.running&&this.navigation.ports.has(r),recording:r.capture?{file:r.capture.file,bytes:r.capture.bytes}:null}))
  }
  async startRecording(path,folder){
    const r=this.receivers.get(path);
    if(!r?.port.isOpen||r.capture||r.starting||r.closing)throw Error('端口已断开或正在录制');
    r.starting=true;
    try {
      const file=await RelayCapture.create(folder,path,r.baudRate,()=>this.finishRecording(r));
      if(!r.port.isOpen||r.closing||this.receivers.get(path)!==r){await file.close();throw Error('串口已断开')}
      r.capture=file;return file.file;
    }finally{r.starting=false}
  }
  finishRecording(r){
    const capture=r?.capture;if(!capture)return;
    r.capture=null;
    const job=capture.close().then(info=>{
      this.manager.emit('relay-notice',{path:r.path,error:!!info.error,message:info.error||'已保存 '+info.file});
      return info
    }).finally(()=>this.flushing.delete(job));
    this.flushing.add(job);return job
  }
  async release(path){
    const r=this.receivers.get(path);
    if(!r)return;
    r.closing=true;
    await this.finishRecording(r);
    if(r.port.isOpen)await new Promise(resolve=>r.port.close(resolve));
  }
  async flush(){
    await this.navigation?.stop();
    for(const r of this.receivers.values())this.finishRecording(r);
    await Promise.all(this.flushing)
  }
}
module.exports={SerialRouter};

