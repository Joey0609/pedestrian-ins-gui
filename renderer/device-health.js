// 统计以主机实际到达时间和设备采样时间分别计算，不把批量回读消息计作遥测。
export function createHealth(){
 const devices=new Map();
 function state(ip){
  if(!devices.has(ip))devices.set(ip,{history:[],bad:0,gaps:[],rx:0,expected:0,missing:0});
  return devices.get(ip)
 }
 function log(ip,line,reset=false){
  const s=state(ip),msg=new Date().toLocaleTimeString('zh-CN',{hour12:false})+'　'+line;
  if(reset)s.reset=msg;
  s.history.unshift(msg);s.history.length=Math.min(s.history.length,40)
 }
 function observe(ip,data,ts,hz){
  const s=state(ip),t=Number.isFinite(ts)?ts:Date.now();
  if(s.time!=null){
   const dt=t-s.time;
   if(dt>=0){s.gaps.push(dt);if(s.gaps.length>1024)s.gaps.shift()}
  }
  s.time=t;s.start??=t;s.rx++;
  if(t-s.start>=1000){s.rate=(s.rx-1)*1000/(t-s.start);s.rx=1;s.start=t}
  if(!Number.isFinite(data.timestamp)){s.bad++;return}
  if(hz>0&&s.hz===hz&&data.timestamp>s.stamp){
   const frames=Math.max(1,Math.round((data.timestamp-s.stamp)*hz/1e6));
   s.expected+=frames;s.missing+=frames-1
  }
  s.stamp=data.timestamp;s.hz=hz
 }
 function diagnostics(ip){
  const s=state(ip),g=s.gaps.slice().sort((a,b)=>a-b),p=n=>g[Math.ceil(n*g.length)-1];
  return {rate:Date.now()-s.time>2000?0:s.rate,loss:s.expected?100*s.missing/s.expected:null,bad:s.bad,max:p(1),p95:p(.95),p99:p(.99),history:s.history.join('\n'),reset:s.reset}
 }
 function disconnect(ip){
  const s=devices.get(ip);if(!s)return;
  devices.delete(ip);state(ip).history=s.history;log(ip,'连接已断开')
 }
 return {log,observe,diagnostics,disconnect}
}
