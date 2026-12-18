'use strict';
const path=require('node:path');
const {NavigationSession,merged,exportCsv}=require('../src/lora-session');

function register({ipcMain,wsMgr,dialog,getWindow}){
 const router=wsMgr.router;
 const nav=router.navigation=new NavigationSession(router,(message,error)=>wsMgr.emit('relay-notice',{path:'导航录制',message,error}));
 let files=[],reader,busy=false;
 const folder=async title=>(await dialog.showOpenDialog(getWindow(),{title,properties:['openDirectory','createDirectory']})).filePaths[0];
 ipcMain.handle('relay-session',async(_,action,data)=>{
  if(action==='status')return nav.status();
  if(busy)return {error:'请等待当前文件操作完成'};
  busy=true;
  try{
   if(action==='start'){
    const dir=await folder('选择导航录制目录');
    return dir?await nav.start(dir,data):{canceled:true};
   }
   if(action==='stop')return await nav.stop();
   if(action==='open'){
    const result=await dialog.showOpenDialog(getWindow(),{title:'打开同一次录制的一个或多个串口文件',properties:['openFile','multiSelections'],filters:[{name:'LoRa 原始流',extensions:['bin']}]});
    if(!result.filePaths.length)return {canceled:true};
    if(result.filePaths.length>32||result.filePaths.some(f=>!f.toLowerCase().endsWith('.bin')))throw Error('请选择 1 至 32 个 .bin 文件');
    const active=[...nav.ports.values(),...[...router.receivers.values()].map(r=>r.capture).filter(Boolean)];
    if(active.some(c=>result.filePaths.some(f=>path.resolve(f).toLowerCase()===path.resolve(c.file).toLowerCase())))throw Error('文件仍在录制中，请停止后再打开');
    files=result.filePaths;
    reader=merged(files,true);
    return {names:files.map(f=>path.basename(f))};
   }
   if(action==='read'&&reader){
    const rows=[];
    while(rows.length<1000){
     const {value,done}=await reader.next();
     if(done){reader=null;break}
     const {port,frame,at,estimated,initial,seed,crc}=value;
     rows.push({port,frame,at,estimated,initial,source:seed?.source,crc});
    }
    return {rows,done:!reader};
   }
   if(action==='unload'){await reader?.return();reader=null;return {}}
   if(action==='close'){
    await reader?.return();reader=null;files=[];return {};
   }
   if(action==='export'&&files.length){
    const dir=await folder('选择统一 CSV 导出目录');
    return dir?await exportCsv(files,path.join(dir,'LoRa_'+Date.now()+'.csv'),true):{canceled:true};
   }
   throw Error('没有可用的回放文件');
  }catch(e){return {error:e.message}}finally{busy=false}
 });
}
module.exports={register};
