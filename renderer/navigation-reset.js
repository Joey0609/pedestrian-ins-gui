// resetNavigation 只发送一次，后续只查询回执，不能把已投递当作已执行。
export function createNavigationReset({log,electronAPI,attitude,tracks,recording,dialogs,showNotification}){
 const pending=new Map(), floors=new Map();
 let seq=crypto.getRandomValues(new Uint32Array(1))[0]%2147483646;
 const send=(ip,cmd)=>electronAPI.sendWSCommand({ip,cmd});
 function finish(ip){
  const req=pending.get(ip);if(!req)return;
  clearInterval(req.timer);pending.delete(ip)
 }
 function execute(ip,positionOnly){
  const id=seq=seq%2147483647+1;
  const req={id,positionOnly,probes:0};
  pending.set(ip,req);
  req.timer=setInterval(()=>{
   if(++req.probes>12){
    finish(ip);log?.(ip,'重置确认超时');showNotification(ip+' 未确认重置结果，请检查连接','warning');return;
   }
   send(ip,{cmd:'navigationResetStatus'})
  },240);
  send(ip,{cmd:'resetNavigation',id,position_only:positionOnly})
 }
 function request(positionOnly,ip){
  const list=ip?[ip]:attitude.targets().map(c=>c.ip);
  const label=positionOnly?'位置归零':'重置航向';
  if(!list.length)return showNotification('请选择在线设备','warning');
  function allowed(){
   if(recording.isRecording()){showNotification('录制期间不能重置导航','warning');return false}
   for(const id of list){
    const s=attitude.samples.get(id);
    if(!attitude.online.get(id)){showNotification(id+' 设备已离线','warning');return false}
    if(!s||s.ins_enabled==null||s.ahrs_fusion_mode==null){send(id,{cmd:'getSettings'});showNotification(id+' 正在读取设备参数，请稍后重试','warning');return false}
    if(!s.ins_enabled){showNotification(id+' 请先开启 INS','warning');return false}
    if(pending.has(id)){showNotification(id+' 正在等待设备确认','warning');return false}
   }
   return true
  }
  if(!allowed())return;
  const desc=list.map(id=>{
   const s=attitude.samples.get(id);
   return s.name+' · '+(positionOnly?'保留航向':s.ahrs_fusion_mode?'九轴 · 重新定北，等待行走锁锚':'六轴 · 航向置 0°')
  });
  dialogs.showConfirmation(label,'清空目标设备的累计轨迹，将位置及相对高度归零。\n'+desc.join('\n'),'确认执行',ok=>{
   if(ok&&allowed())list.forEach(id=>execute(id,positionOnly))
  })
 }
 function accept(ip,msg){
  const req=pending.get(ip);
  if(msg.ts===6){
   if(!req||req.id!==msg.id||!Number.isFinite(msg.frame_us)||msg.frame_us<=0)return false;
   finish(ip);
   if(!msg.ins){showNotification(ip+' 未开启 INS','warning');return false}
   log?.(ip,(req.positionOnly?'位置归零':msg.nine?'重新定北':'航向归零')+' · #'+msg.id+' · '+msg.frame_us+' μs',true);
   floors.set(ip,msg.frame_us);
   tracks.resetOrigin(ip,req.positionOnly);
   if(!req.positionOnly&&Number.isFinite(msg.yaw_deg))tracks.setToe(ip,90-msg.yaw_deg);
   showNotification(ip+' · '+(req.positionOnly?'位置已归零':msg.nine?'等待行走锁锚':'航向已归零'),'success');
   return false
  }
  if(!Number.isFinite(msg.timestamp))return false;
  return !req && !(msg.timestamp<floors.get(ip))
 }
 return {request,accept,disconnect(ip){finish(ip);floors.delete(ip)}}
}
