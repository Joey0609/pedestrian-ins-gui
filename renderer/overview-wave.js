import {icon} from './studio-icons.js';

export const channels=[
 ['raw_accel','加速度','g'],['raw_gyro','角速度','°/s'],['magnetic_field','磁场','—'],
 ['eular','欧拉角','°'],['earth_accel','对地加速度','m/s²'],['kf_velocity','惯导速度','m/s'],['displacement','惯导位移','m']
];
export const colors=['#3478F6','#12A786','#E89132'];
export const fmt=(v,n=2,u='')=>Number.isFinite(v)?v.toFixed(n)+u:'—';
export const tool=(key,label,action)=>'<button class="tool" data-do="'+action+'" title="'+label+'" aria-label="'+label+'">'+icon(key)+'</button>';
export function canvas2d(c){
 const w=c.clientWidth,h=c.clientHeight,d=Math.min(devicePixelRatio,2);
 if(!w||!h)return;
 if(c.width!==Math.round(w*d)||c.height!==Math.round(h*d)){c.width=Math.round(w*d);c.height=Math.round(h*d)}
 const g=c.getContext('2d');g.setTransform(d,0,0,d,0,0);g.clearRect(0,0,w,h);
 const dark=c.ownerDocument.documentElement.dataset.theme==='dark';
 g.font='12px Segoe UI';g.lineWidth=1;
 return {g,w,h,line:dark?'#2a3749':'#e5ebf4',ink:dark?'#a2b3ca':'#61738f'}
}
export function expand(card){
 const doc=card.ownerDocument;
 const toggle=()=>card.classList.toggle('maximized');
 card.querySelector('[data-do=full]').onclick=toggle;
 doc.addEventListener('keydown',e=>{if(e.key==='Escape')card.classList.remove('maximized')});
}
export function waveCard(){
 return '<div class="pane wavePane"><div class="bar"><h3>'+icon('wave')+'实时波形</h3><select>'+channels.map(([,name,u])=>'<option>'+name+(u==='—'?'':' ('+u+')')+'</option>').join('')+'</select><i></i>'+
 colors.map((color,i)=>'<button class="axis" style="color:'+color+'">● '+'XYZ'[i]+' <b>—</b></button>').join('')+
 '<div class="ranges">'+[5,10,20].map(s=>'<button data-sec="'+s+'">'+s+' s</button>').join('')+'</div>'+tool('pause','暂停或继续','pause')+tool('expand','全屏','full')+'</div><div class="graph"><canvas></canvas><output></output></div></div>'
}
export function createWave(doc){
 const cards=[...doc.querySelectorAll('.wavePane')],visible=[true,true,true];
 let source=0,range=10,points=[],start=0,frozen=null,cursors=[],hover=null;
 const delta=doc.querySelector('#delta');
 function clear(){cursors=[];hover=null;delta.textContent=''}
 function sync(){
  for(const c of cards){
   c.querySelector('select').selectedIndex=source;
   c.querySelectorAll('[data-sec]').forEach(b=>b.classList.toggle('on',+b.dataset.sec===range));
   c.querySelector('[data-do=pause]').innerHTML=icon(frozen?'play':'pause');
   c.querySelectorAll('.axis').forEach((b,i)=>b.classList.toggle('off',!visible[i]))
  }
  doc.getElementById('timeWindow').textContent=range+' s'
 }
 function select(i){source=i;clear();sync()}
 function push(data){
  const t=data.timestamp;
  if(!Number.isFinite(t)||!data.eular)return;
  if(t<points.at(-1)?.t){points=[];start=0}
  points.push({t,v:channels.map(([k],i)=>i?data[k]?.[0]:data[k]?.[0]?.map(x=>x/9.80665))});
  while(start<points.length&&(t-points[start].t>20000000||points.length-start>20001))start++;
  if(start>1024){points=points.slice(start);start=0}
 }
 function draw(){
  const c=cards.find(card=>card.clientWidth);
  if(!c)return;
  const surface=canvas2d(c.querySelector('canvas'));if(!surface)return;
  const {g,w,h,line,ink}=surface,seq=frozen||points,end=seq.at(-1)?.t||0,from=end-range*1e6;
  let lo=frozen?0:start,peak=.01;
  while(lo<seq.length&&seq[lo].t<from)lo++;
  const x=p=>56+(w-72)*(p.t-from)/(range*1e6);
  let found=false;
  for(let j=lo;j<seq.length;j++){
   const v=seq[j].v[source];if(!v)continue;
   for(let i=0;i<3;i++)if(visible[i]&&Number.isFinite(v[i])){found=true;peak=Math.max(peak,Math.abs(v[i]))}
  }
  const height=h-35,y=v=>12+height*(.5-.45*v/peak);
  const stroke=(a,b,x2,y2,color)=>{g.strokeStyle=color;g.beginPath();g.moveTo(a,b);g.lineTo(x2,y2);g.stroke()};
  g.fillStyle=ink;g.textAlign='right';
  for(let j=-2;j<=2;j++){
   const v=peak*j/2,py=y(v);stroke(55,py,w-15,py,j?line:ink+'88');g.fillText(fmt(v,peak<1?3:2),50,py+4)
  }
  g.textAlign='center';
  for(let j=0;j<=5;j++){const px=56+(w-72)*j/5;stroke(px,10,px,h-23,line);g.fillText((j-5)*range/5+' s',px,h-5)}
  c.querySelectorAll('.axis b').forEach((b,i)=>{
   const v=seq.at(-1)?.v[source]?.[i];b.textContent=fmt(v,3);
   if(!visible[i])return;
   g.beginPath();g.lineWidth=1.65;g.strokeStyle=colors[i];let move=true;
   for(let j=lo;j<seq.length;j++){
    const p=seq[j],value=p.v[source]?.[i];
    if(!Number.isFinite(value)){move=true;continue}
    if(move||p.t-seq[j-1].t>400000)g.moveTo(x(p),y(value));else g.lineTo(x(p),y(value));move=false
   }
   g.stroke();if(Number.isFinite(v)){g.beginPath();g.fillStyle=colors[i];g.arc(w-16,y(v),3,0,7);g.fill()}
  });
  if(!found){g.fillStyle=ink;g.fillText('等待有效数据',w/2,h/2-8)}
  let nearest=null;
  if(hover!=null&&found){
   let a=lo,b=seq.length-1;
   while(a<b){const m=(a+b)>>1;if(x(seq[m])<hover)a=m+1;else b=m}
   nearest=seq[a];if(a>lo&&Math.abs(x(seq[a-1])-hover)<Math.abs(x(nearest)-hover))nearest=seq[a-1]
  }
  c.nearest=nearest;
  for(const p of [...cursors,nearest])if(p)stroke(x(p),8,x(p),h-22,ink);
  const label=c.querySelector('output'),p=nearest||cursors.at(-1);
  label.textContent=p?fmt((p.t-end)/1e6,4,' s')+'  '+colors.map((_,i)=>'XYZ'[i]+' '+fmt(p.v[source]?.[i],4)).join('   '):'';
  if(cursors.length===2){
   const [a,b]=cursors;delta.textContent='Δt '+fmt((b.t-a.t)/1000,2,' ms')+'　'+colors.map((_,i)=>'Δ'+'XYZ'[i]+' '+fmt(b.v[source]?.[i]-a.v[source]?.[i],4)).join('　')
  }
 }
 for(const c of cards){
  expand(c);c.querySelector('select').onchange=e=>select(e.target.selectedIndex);
  c.querySelectorAll('.axis').forEach((b,i)=>b.onclick=()=>{if(!visible[i]||visible.filter(Boolean).length>1)visible[i]=!visible[i];sync()});
  c.querySelectorAll('[data-sec]').forEach(b=>b.onclick=()=>{range=+b.dataset.sec;clear();sync()});
  c.querySelector('[data-do=pause]').onclick=()=>{frozen=frozen?null:points.slice(start);clear();sync()};
  const canvas=c.querySelector('canvas');
  canvas.onpointermove=e=>hover=e.offsetX;canvas.onpointerleave=()=>hover=null;
  canvas.onclick=e=>{if(!frozen)return;hover=e.offsetX;draw();if(c.nearest){if(cursors.length===2)clear();cursors.push(c.nearest);draw()}}
 }
 doc.querySelector('#clearCursors').onclick=clear;sync();
 return {draw,push,select,magUnit(u){for(const c of cards)c.querySelector('select').options[2].textContent='磁场 ('+u+')'}}
}
