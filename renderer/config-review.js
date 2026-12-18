// 每个目标只接受主动读取之后的回复；失败仅重读，不重复下发写命令。
export function reviewWrites({targets,keys,expected,writes,send,decode,subscribe,done,readDelays=[350,1400,3000],timeout=5200}){
 const waiting=new Map(targets.map(id=>[id,{values:{},reading:false}]));
 const timers=[];
 function finish(id,status){
  if(!waiting.delete(id))return;
  if(!waiting.size){stop();timers.forEach(clearTimeout)}
  done(id,status,waiting.size)
 }
 const stop=subscribe((id,msg)=>{
  const job=waiting.get(id);if(!job?.reading)return;
  const reply=decode(msg);if(!reply)return;
  Object.assign(job.values,reply);
  if(!keys.every(k=>Object.hasOwn(job.values,k)))return;
  const equal=keys.every(k=>k==='mag_declination_deg'?Math.abs(job.values[k]-expected[k])<.00002:JSON.stringify(job.values[k])===JSON.stringify(expected[k]));
  if(equal)finish(id,'回读一致')
 });
 const reads=[...new Set(writes.map(w=>({setConnSettings:'getConnSettings',set_packet_list:'getPacketList',set_transmit_settings:'getSettings'})[w.cmd]))];
 for(const delay of readDelays)timers.push(setTimeout(()=>{
  for(const [id,job] of waiting){
   job.reading=true;
   for(const cmd of reads)send(id,{cmd})
  }
 },delay));
 timers.push(setTimeout(()=>{
  for(const [id,job] of waiting)finish(id,keys.every(k=>Object.hasOwn(job.values,k))?'回读不一致':'回读超时')
 },timeout));
 for(const id of targets){
  try{for(const cmd of writes)send(id,cmd)}
  catch{finish(id,'发送失败')}
 }
}
