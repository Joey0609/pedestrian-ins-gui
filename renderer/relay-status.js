import {escapeHtml as esc} from './utils.js';

const hex=n=>n.toString(16).padStart(8,'0').toUpperCase();
const number=n=>Number.isFinite(n)?n.toFixed(2):'—';
const sensors=['imu','anchor','rtk','gp21'];
const labels=['惯导','磁锁锚','RTK','GP21'];
const dot=t=>'<i class="linkDot '+t+'"></i>';
const badge=(tone,text)=>dot(tone)+esc(text);

function angle(deg){
 const n=Number(deg.toFixed(1));
 return (n>0?'+':'')+n.toFixed(1)+'°';
}
// 未锁定并不能区分六轴与尚未锁定的九轴。
export function anchorState(f){
 const p=f?.imu;
 if(!f?.phone||!p?.valid||f.imuError||p.ageMs==null||p.ageMs>3000||typeof p.locked!=='boolean')return null;
 if(p.locked&&(!Number.isFinite(p.northDeg)||Math.abs(p.northDeg)>180))return null;
 return p.locked;
}

export function anchorTransition(previous,current){
 if(anchorState(previous)!==false||anchorState(current)!==true||current.hold||current.initial)return false;
 const dt=current.receivedAt-previous.receivedAt;
 return dt>=0&&dt<=3000&&((current.seq-previous.seq)&65535)===1;
}

export function sensorState(f,key){
 if(key==='anchor'){
  const locked=anchorState(f);
  if(locked==null)return ['idle','未知','—'];
  return locked?['ok','已锁定',angle(f.imu.northDeg)]:['warn','未锁定','—'];
 }
 if(!f)return ['lost','断流','—'];
 const p=f[key];
 const age=p.ageMs==null?'—':(p.ageMs/1000).toFixed(1)+' s';
 if(key==='imu'&&f.imuError)return ['lost','数据异常',age];
 if(p.ageMs==null)return ['idle','未接收',age];
 if(p.ageMs>3000)return ['lost','已过期',age];
 if(!p.valid)return ['idle',key==='imu'?'无效':'无定位',age];
 if(key==='imu'){
  if(f.hold)return ['warn','缓存保活',age];
  return ['ok','数据有效',age];
 }
 if(key==='rtk')return [p.fixed?'ok':'warn',p.fixName,age];
 return ['ok',p.sats+' 星',age];
}

export function guidance(rows,ports,review,local,more,hasPoints){
 if(!rows.length)return review?'等待回放数据':ports.length?'正在监听 LoRa 终端':'请扫描串口并连接 LoRa 接收机';
 const online=rows.filter(r=>r.f);
 if(!online.length)return hasPoints?'终端通信中断，保留最后一次轨迹':'终端通信中断，等待恢复';
 if(local)return local+' 台局部轨迹仅在米制画布显示';
 if(hasPoints)return '';
 if(more)return '平滑显示 · 缓冲中';
 if(review)return '当前时刻暂无所选图层的轨迹点';
 if(online.some(({d})=>!d.visible&&d.track))return '点击「显示轨迹」继续查看已有轨迹';
 if(online.every(({f})=>!f.phone&&!f.imu.valid&&!f.gp21.valid&&!f.rtk.valid))return '已收到终端数据，等待手机连接';
 if(online.every(({f})=>!f.imu.valid&&!f.gp21.valid&&!f.rtk.valid))return '等待有效惯导数据';
 if(online.some(({d})=>!d.visible)){
  if(online.every(({f})=>!f.gp21.valid&&!f.rtk.valid))return '暂无卫星定位，点击「显示轨迹」使用局部坐标';
  return '点击「显示轨迹」开始绘制';
 }
 return '等待所选图层的有效轨迹点';
}

export function summary(rows,ports,review){
 const one=rows.length===1?rows[0]:null;
 const online=rows.filter(r=>r.f);
 const paths=one?[one.d.path]:review?[...new Set(rows.map(r=>r.d.path))]:ports;
 const name=paths.length>1?paths.length+' 个接收机':paths[0]||'';
 const status=one?(one.f?'在线':'断流'):rows.length?online.length+'/'+rows.length+' 在线':ports.length?'监听中':'未连接';
 const tone=online.length?(online.length===rows.length?'ok':'warn'):rows.length?'lost':'idle';
 const sum=k=>online.reduce((v,r)=>v+r.d[k],0);
 const hz=online.length&&online.every(r=>Number.isFinite(r.d.rate))?number(sum('rate')):'—';
 const lost=rows.reduce((v,r)=>v+(r.d.lost??0),0),count=rows.reduce((v,r)=>v+(r.d.count??0),0);
 const loss=count?number(100*lost/(count+lost)):'—';
 const volts=one?.f?.batteryMv;
 const mode=review?'回放':'LoRa';
 const fields=[mode+' '+name,status];
 if(rows.length)fields.push((one?'':'合计 ')+hz+' Hz');
 if(one)fields.push(number(one.f?one.d.pointRate:null)+' 点/s',volts?(volts/1000).toFixed(2)+' V':'— V');
 else if(rows.length)fields.push('缺帧 '+loss+'%');
 return {tone,fields};
}

export function mountRelayStatus(page,choose,highlight){
 const head=page.querySelector('#navigation-status'),side=page.querySelector('.spaceInfo');
 const block=document.createElement('section');
 block.className='relayHealth';
 block.innerHTML='<h3><span></span><button type="button">通信诊断 ›</button></h3><div class="relayReadings"></div>';
 side.prepend(block);
 const content=block.lastElementChild;
 block.querySelector('button').onclick=()=>page.querySelector('#nav-panel').click();
 const row=e=>e.target.closest('[data-rac]');
 content.onclick=e=>{const el=row(e);if(el){highlight('');choose(el.dataset.rac)}};
 content.onpointerover=e=>{const el=row(e);if(el)highlight(el.dataset.rac)};
 content.onpointerleave=()=>highlight('');
 const cache=new WeakMap();
 const set=(el,html)=>{if(cache.get(el)!==html){cache.set(el,html);el.innerHTML=html}};
 const notice=document.createElement('div');
 notice.className='anchorNotice';notice.setAttribute('role','status');
 page.querySelector('.mapBody').append(notice);
 let previous=new Map(),context,signature='';
 const flashes=new Map();
 function feedback(rows,session){
  // 终端筛选、手动跳转或切换数据源时重新建立状态基准。
  if(context!==session){
   previous.clear();context=session;
  }
  const next=new Map();
  for(const {d,f} of rows){
   next.set(d,f);
   if(anchorTransition(previous.get(d),f)){
    const item=document.createElement('div');
    item.textContent=(rows.length>1?d.path+' · '+hex(d.rac)+'　':'')+'磁锁锚完成 · 航向校正 '+angle(f.imu.northDeg);
    notice.append(item);flashes.set(d,item);
    setTimeout(()=>{item.remove();if(flashes.get(d)===item)flashes.delete(d)},2300);
   }
  }
  for(const [d,item] of flashes){
   if(!previous.has(d)||anchorState(next.get(d))!==true){item.remove();flashes.delete(d)}
  }
  previous=next;
 }
 function paintSource(cell,k,f,d,compact){
  const [tone,value,detail]=sensorState(f,k);
  const lock=k==='anchor';
  cell.title=(lock?'磁锁锚 · 北向对齐角':labels[sensors.indexOf(k)])+' · '+value+' · '+detail;
  set(cell,compact?dot(tone):'<span>'+badge(tone,value)+'</span><small>'+detail+'</small>');
  if(lock){
   cell.classList.toggle('anchorWaiting',tone==='warn');
   cell.classList.toggle('anchorAcquired',flashes.has(d));
  }
 }
 return (rows,ports,timeline)=>{
  const review=!!timeline;
  feedback(rows,timeline?.seekToken??timeline);
  const {tone,fields}=summary(rows,ports,review);
  head.title=fields.join(' · ')+(rows.length>1?'（在线终端合计帧率，全部终端累计缺帧率）':'');
  set(head,fields.map((v,i)=>'<span>'+(i===1?dot(tone):'')+esc(v)+'</span>').join(''));
  const multi=rows.length>1;
  block.querySelector('h3 span').textContent=multi?'LoRa 终端 · '+fields[1]:'终端状态';
  if(!multi){
   if(!rows.length){
    signature='';
    set(content,'<div class="racIdentity">'+badge('idle',ports.length?'监听中':'未连接')+'<small>'+esc(ports.join(' / '))+'</small></div>');
    return;
   }
   const {d,f}=rows[0];
   const battery=f?.batteryMv?(f.batteryMv/1000).toFixed(2)+' V':'—';
   const phone=f?badge(f.phone?'ok':'warn',f.phone?'在线':'离线'):'—';
   const start=d.track?({local:'局部',gp21:'GP21',rtk:'RTK'}[d.track.source]):'未建立';
   if(signature!=='single'){
    signature='single';cache.delete(content);
    content.innerHTML='<div class="racSummary"></div>'+labels.map(k=>'<div class="sourceRow">'+k+'<div class="sourceValue"></div></div>').join('');
   }
   set(content.firstChild,'<div class="racIdentity">'+badge(tone,'RAC '+hex(d.rac))+'<small>'+battery+'</small></div>'+
    '<div class="racMeta">'+esc(d.path)+' · '+number(f?d.rate:null)+' Hz<span>起点 · '+start+'</span></div>'+
    '<div class="sourceRow">手机<span>'+phone+'</span></div>');
   sensors.forEach((k,i)=>paintSource(content.children[i+1].lastChild,k,f,d,false));
   return;
  }
  const key=JSON.stringify(rows.map(r=>r.d.id));
  if(key!==signature){
   signature=key;cache.delete(content);
   const paths=new Set(rows.map(r=>r.d.path));
   content.innerHTML='<div class="racGrid"><span>终端</span><span>INS</span><span>磁锁锚</span><span>RTK</span><span>GP21</span></div><div class="racList">'+rows.map(({d})=>
    '<button class="racGrid" data-rac="'+esc(d.id)+'"><span></span><span></span><span></span><span></span><span></span></button>').join('')+'</div><div class="racKey">'+badge('ok','正常')+badge('warn','留意')+badge('lost','中断')+badge('idle','无数据')+'</div>';
   content.querySelectorAll('button').forEach((el,i)=>{
    const {d}=rows[i];
    el.onpointerleave=()=>highlight('');
    el.title=d.path+' · RAC '+hex(d.rac);
    el.firstChild.innerHTML=dot('idle')+hex(d.rac)+(paths.size>1?'<small>'+esc(d.path)+'</small>':'');
   });
  }
  content.querySelectorAll('button').forEach((el,i)=>{
   const {f}=rows[i];
   el.firstChild.firstChild.className='linkDot '+(f?'ok':'lost');
   el.firstChild.title=el.title+' · '+(f?'在线':'断流');
   el.setAttribute('aria-label',el.firstChild.title+'，查看此终端');
   sensors.forEach((k,j)=>paintSource(el.children[j+1],k,f,rows[i].d,true));
  });
 };
}
