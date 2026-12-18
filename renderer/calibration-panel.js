import {icon} from './studio-icons.js';
const defaults=()=>{
 const identity=()=>[[1,0,0],[0,1,0],[0,0,1]];
 return {units_contract:{accel_unit:'m/s2',gyro_unit:'deg/s',mag_input_unit:'uT',mag_output_mode:'unit_sphere'},accel:{M_a:identity(),b_a0:[0,0,0]},gyro:{b_g0:[0,0,0]},mag:{M_mag:identity(),b_m:[0,0,0]}}
};
export function calibrationProfile(data){
 const u=data?.units_contract;
 const mode=u?.mag_output_mode??u?.mag_output_norm_mode;
 if(!(u?.accel_unit==='m/s2'||u?.accel_input_unit==='m/s2'&&u?.accel_output_unit==='m/s2')||u?.gyro_unit!=='deg/s'||u?.mag_input_unit!=='uT'||!['unit_sphere','preserve_field_norm'].includes(mode))throw Error('标定单位或磁场输出模式不匹配');
 const vector=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
 const matrix=m=>Array.isArray(m)&&m.length===3&&m.every(vector);
 if(!vector(data.accel?.b_a0)||!vector(data.gyro?.b_g0)||!vector(data.mag?.b_m)||!matrix(data.accel.M_a)||!matrix(data.mag.M_mag))throw Error('请检查三轴零偏及 3 × 3 校正矩阵');
 for(const [name,v,max] of [['加速度计',data.accel.b_a0,20],['陀螺仪',data.gyro.b_g0,200],['磁力计',data.mag.b_m,100000]]){
  const bad=v.findIndex(n=>Math.abs(n)>max);
  if(bad>=0)throw Error(name+'零偏 '+'XYZ'[bad]+' 超出范围 ±'+max)
 }
 // 与 sensor_calibration_math.c 一致，限制范数、行列式和条件数。
 for(const [name,m,min] of [['加速度计',data.accel.M_a,1e-6],['磁力计',data.mag.M_mag,1e-9]]){
  const cof=m.map((row,r)=>row.map((_,c)=>m[(r+1)%3][(c+1)%3]*m[(r+2)%3][(c+2)%3]-m[(r+1)%3][(c+2)%3]*m[(r+2)%3][(c+1)%3]));
  const det=m[0].reduce((s,v,i)=>s+v*cof[0][i],0);
  if(m.flat().some(v=>Math.abs(v)>1000)||Math.abs(det)<=min||Math.hypot(...m.flat())*Math.hypot(...cof.flat())>=10*Math.abs(det))throw Error(name+'校正矩阵幅值、行列式或条件数无效');
  if(m===data.accel.M_a&&(det<=0||m.some((row,i)=>row[i]<=0)||Math.abs(m[1][0])+Math.abs(m[2][0])+Math.abs(m[2][1])>1e-6))throw Error('加速度计 M_a 必须为正对角上三角阵')
 }
 const result=defaults();result.units_contract.mag_output_mode=mode;
 for(const key of ['accel','gyro','mag'])for(const k of Object.keys(result[key]))result[key][k]=data[key][k];
 return result
}
function equivalent(a,b){
 if(!a||!b||a.units_contract.mag_output_mode!==b.units_contract.mag_output_mode)return false;
 return ['accel','gyro','mag'].every(key=>Object.keys(a[key]).every(k=>a[key][k].flat().every((x,i)=>Math.abs(x-b[key][k].flat()[i])<=1e-6*Math.max(1,Math.abs(x)))))
}
export function mountCalibration(frame,ip,{dialogs,electronAPI,showNotification,studio,devices,recording,ota}){
 const doc=frame.contentDocument,host=doc.getElementById('calibImportView');
 host.className='cfg hidden';
 host.innerHTML=`<header><h2>传感器标定</h2><small>ESP32-S3</small><small class="gear"></small><span>设备在线</span></header><div class="configScroll">
 <div class="sheet calTools"><b>当前标定</b><span id="calBadge">等待读取</span><span id="calMode"></span><button id="calDefault">${icon('undo')}加载默认参数</button><button class="mainAction" id="calImport">${icon('folder')}导入标定 JSON</button></div>
 <div class="cfgNote" id="calState"></div><div class="settingCols networkCols" id="calPanels"></div>
 <div class="cfgNote">仅支持新版完整九轴标定 JSON。已补偿观测不能用作原始数据重新标定。导出使用设备已应用的参数。</div></div>
 <footer class="configActions"><button id="calRead">${icon('undo')}读取设备</button><button id="calExport">${icon('upload')}导出</button><small class="dirty"></small><button id="calUndo">撤销修改</button><button class="mainAction" id="calApply">${icon('check')}应用配置</button></footer><input type="file" hidden accept=".json">`;
 const $=id=>host.querySelector('#'+id),file=host.querySelector('input');
 let current=null,draft=null,reset=false,busy=false;
 const request=(action,payload)=>electronAPI.imuCalibrationRequest({action,ip,sensor:0,payload});
 const matrix=(title,key,k)=>{
  const prev=current?.[key][k].flat(),values=draft?.[key][k].flat()||Array(k.startsWith('M')?9:3).fill(null);
  return '<p>'+title+'</p><div class="matrix">'+values.map((v,i)=>'<span class="'+(v!=null&&v!==prev?.[i]?'modified':'')+'">'+(v==null?'—':v.toFixed(4))+'</span>').join('')+'</div>'
 };
 function render(message){
  const sheet=(name,key,inside)=>'<div class="sheet"><h3>'+icon(key)+name+'</h3>'+inside+'</div>';
  $('calPanels').innerHTML=sheet('加速度计','chip',matrix('零偏 · m/s²','accel','b_a0')+matrix('校正矩阵 M_a','accel','M_a'))+sheet('陀螺仪','compass',matrix('零偏 · °/s','gyro','b_g0')+'<p>当前标定格式仅包含陀螺仪零偏 b_g0。</p>')+sheet('磁力计','aim',matrix('硬铁偏差 · µT','mag','b_m')+matrix('软铁矩阵 M_mag','mag','M_mag'));
  $('calMode').textContent=draft?(draft.units_contract.mag_output_mode==='unit_sphere'?'单位球':'保留磁场模长'):'';
  const dirty=!!draft&&(reset||!equivalent(current,draft));
  host.querySelector('.dirty').textContent=dirty?'存在待应用修改':current?'与设备一致':'';
  for(const b of host.querySelectorAll('button'))b.disabled=busy;
  $('calExport').disabled=busy||!current;
  $('calApply').disabled=busy||!dirty||!current;
  $('calUndo').disabled=busy||!dirty;
  $('calState').hidden=!message;$('calState').textContent=message||''
 }
 async function load(write=false){
  if(busy||!frame.isConnected)return;
  if(/^COM/i.test(ip))return render('请通过设备 IP 连接后读取和写入标定。');
  if(write&&(recording.isRecording(ip)||ota.busy()||devices.writing.has(ip)))return render('录制、升级或其他配置写入期间不能应用标定。');
  if(write)devices.writing.add(ip);
  busy=true;render(write?'正在写入并回读设备…':'正在读取设备…');
  try{
   if(write){
    const reply=await request(reset?'reset':'upload',reset?undefined:JSON.stringify(draft));
    if(!reply?.ok)throw Error(reply?.error||'设备未确认写入')
   }
   const reply=await request('current');
   if(!reply?.ok)throw Error(reply?.error||'读取失败，请检查设备 HTTP 连接');
   current=calibrationProfile(reply);
   const sample=studio.samples.get(ip);if(sample)sample.magMode=current.units_contract.mag_output_mode;
   $('calBadge').textContent=reply.persisted?'已标定':'默认参数';
   if(write&&(!equivalent(current,draft)||reset&&reply.persisted))throw Error('设备回读与待写入参数不一致，请检查标定文件');
   draft=current;reset=false;busy=false;render('');
   if(write){devices.log(ip,'标定回读一致');showNotification('标定回读一致','success')}
  }catch(e){busy=false;if(write)devices.log(ip,'标定失败 · '+e.message);render(e.message)}finally{if(write)devices.writing.delete(ip)}
 }
 $('calRead').onclick=()=>load();
 $('calImport').onclick=()=>file.click();
 file.onchange=async()=>{
  try{
   if(!file.files.length)return;
   if(file.files[0].size>32768)throw Error('标定文件超过 32 KB');
   draft=calibrationProfile(JSON.parse(await file.files[0].text()));reset=false;
   render('待应用的变化以蓝色显示。')
  }catch(e){render(e.message)}finally{file.value=''}
 };
 $('calDefault').onclick=()=>{reset=true;draft=defaults();render('应用后将恢复设备默认标定。')};
 $('calUndo').onclick=()=>{draft=current;reset=false;render('')};
 const changes=()=>{
  const lines=[];
  for(const key of ['accel','gyro','mag'])for(const k of Object.keys(current[key])){
   const before=current[key][k].flat();
   draft[key][k].flat().forEach((n,i)=>{if(n!==before[i])lines.push(k+'['+(i+1)+']  '+before[i]+' → '+n)})
  }
  if(current.units_contract.mag_output_mode!==draft.units_contract.mag_output_mode)lines.push('磁场输出模式 → '+draft.units_contract.mag_output_mode);
  return lines.join('\n')
 };
 $('calApply').onclick=()=>dialogs.showConfirmation('确认应用 · '+ip,(reset?'恢复设备默认标定？':'将当前标定替换为导入的九轴参数？')+'\n'+changes(),'确认应用',ok=>{if(ok)load(true)});
 $('calExport').onclick=()=>{
  const a=doc.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(current,null,2)],{type:'application/json'}));a.download='calibration-'+ip+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
 };
 render('');
 for(const id of ['dataView','plotView'])doc.querySelector('[data-view="'+id+'"]').addEventListener('click',()=>{if(!current&&!draft&&!/^COM/i.test(ip))load()});
 doc.querySelector('[data-view="calibImportView"]').addEventListener('click',()=>{if(!current&&!draft)load()})
}
