// 复用原生表单节点，避免在页面间复制未提交的设置。
(()=>{
 const $=id=>document.getElementById(id);
 const nav=document.querySelector('aside .nav'),main=document.querySelector('main');
 const sections=[
  ['overview','设备总览','grid'],['dataView','实时数据','table'],['plotView','实时曲线','wave'],
  ['diagnostic','导航诊断','compass'],['settingsView','设备参数','sliders'],['connectionView','网络与传输','send'],
  ['packetView','数据包编辑','layers'],['calibImportView','传感器标定','aim'],['management','设备管理','settings'],['firmware','固件升级','upload']
 ];
 nav.innerHTML=sections.map(([id,name,key],i)=>'<button data-view="'+id+'" data-symbol="'+key+'" class="'+(!i?'active':'')+'">'+name+'</button>').join('');
 nav.insertAdjacentHTML('beforebegin','<div class="deviceID"><button id="editName" title="重命名设备"><strong id="detailName">设备</strong> ✎</button><small id="detailAddress"></small></div>');
 for(const [id,label] of sections){
  if(!$(id))main.insertAdjacentHTML('beforeend','<section class="card hidden" id="'+id+'"><h4>'+label+'</h4></section>');
  $(id).classList.toggle('hidden',id!=='overview')
 }
 const rows=items=>'<div class="infoList">'+items.map(([name,key])=>'<div><span>'+name+'</span><b id="'+key+'">—</b></div>').join('')+'</div>';
 $('overview').innerHTML='<div class="overviewPanels"><div class="card"><h4>导航轨迹</h4><canvas id="overviewTrack"></canvas></div><div class="card"><h4>三维姿态 <button class="btn" id="homeView">重置视角</button></h4><div class="model"><canvas id="detailModel"></canvas></div><div id="angles">—</div></div></div>'+rows([['设备刷新率','detailRefresh'],['到达率','detailRate'],['融合模式','detailMode'],['INS','detailIns']]);
 $('overview').insertAdjacentHTML('beforeend',`<div class="scopePlot card"><h4>实时曲线 <span class="legend"><span id="axis0" style="color:#3478F6">X</span><span id="axis1" style="color:#12A786">Y</span><span id="axis2" style="color:#E89132">Z</span><select id="waveSource"><option value="raw_accel">加速度</option><option value="raw_gyro">角速度</option><option value="eular">欧拉角</option><option value="magnetic_field">磁场</option><option value="displacement">位移</option></select></span></h4><canvas id="overviewWave"></canvas></div>`);
 $('diagnostic').insertAdjacentHTML('beforeend',rows([['设备时间 / μs','detailTime'],['局部位置 X / Y / Z','detailPos'],['磁锚状态','detailAnchor'],['真北旋转角','detailNorth'],['地磁偏角','detailDecl']]));
 $('firmware').insertAdjacentHTML('beforeend','<button id="openUpgrade" class="btn">在线升级</button>');
 const info=document.querySelector('aside > .card');
 info.querySelector('h4').textContent='设备信息与通信诊断';$('management').append(info);
 const [settings,net,packets]=$('settingsView').firstElementChild.children;
 $('packetView').append(packets);$('connectionView').append(net);
 const transmission=document.createElement('div');transmission.className='card';
 transmission.innerHTML='<h4>数据传输</h4><div class="linkFields"></div><button class="btn" id="sendLinks">应用传输设置</button>';
 $('connectionView').prepend(transmission);
 for(const node of [...settings.querySelectorAll('.custom-select')])if(/^(tcp|udp|usb|serial|bluetooth)_/.test(node.id))transmission.querySelector('.linkFields').append(node);
 $('sendLinks').onclick=()=>$('sendModeBtn').click();
 settings.querySelector('h4').textContent='设备参数';net.querySelector('h4').textContent='网络连接';
 $('sendModeBtn').textContent='应用设备参数';$('resetModeBtn').textContent='重新读取';
 $('plotView').querySelector('h4').textContent='实时曲线';
 $('resetModeBtn').insertAdjacentHTML('beforebegin',`<div class="decl">
 <label>地磁偏角（°）<input id="magDecl" type="number" step="0.00001" min="-180" max="180" placeholder="等待读取"></label>
 <details><summary>根据位置计算 · WMM2025</summary>
 <div class="coordinates"><label>纬度<input type="number" id="latitude"></label><label>经度<input type="number" id="longitude"></label>
 <label>海拔（km）<input type="number" id="altitude" value="0.05"></label><label>日期<input type="date" id="date"></label></div>
 <button class="btn" id="locate">获取当前位置</button> <button class="btn" id="calculate">计算偏角</button><p id="declStatus"></p></details></div>`);
 $('date').valueAsDate=new Date();
 const status=text=>$('declStatus').textContent=text;
 function calculate(){
  const [lat,lon,h,d]=['latitude','longitude','altitude','date'].map(id=>$(id).valueAsNumber);
  if(![lat,lon,h,d].every(Number.isFinite)||Math.abs(lat)>90||Math.abs(lon)>180||h< -1||h>100)return status('请检查经纬度、海拔和日期');
  const year=new Date(d).getUTCFullYear(),start=Date.UTC(year,0);
  if(year<2025||year>2029)return status('请选择 2025–2029 年的日期');
  const result=calcWmm2025Declination(lat,lon,h,year+(d-start)/(Date.UTC(year+1,0)-start));
  if(!Number.isFinite(result.decl))return status('无法计算该位置的偏角');
  $('magDecl').value=result.decl.toFixed(5);status('已填入偏角，点击「应用设备参数」写入设备。')
 }
 $('calculate').onclick=calculate;
 $('locate').onclick=()=>{
  status('正在定位…');
  navigator.geolocation.getCurrentPosition(({coords})=>{
   $('latitude').value=coords.latitude;$('longitude').value=coords.longitude;
   if(coords.altitude!=null)$('altitude').value=coords.altitude/1000;
   calculate()
  },()=>status('无法定位，请手动填写经纬度。'),{timeout:8000})
 }
})();
