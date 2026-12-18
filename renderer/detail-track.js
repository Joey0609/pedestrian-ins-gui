import {tool,canvas2d,expand} from './overview-wave.js';
import {icon} from './studio-icons.js';
export function trackPane(){
 return '<div class="pane trace"><div class="bar"><h3>'+icon('route')+'导航轨迹</h3><button class="axis">● INS</button><i></i>'+tool('settings','轨迹设置','options')+tool('expand','全屏','full')+'</div><div class="graph"><canvas></canvas><div class="stack">'+tool('plus','放大','plus')+tool('minus','缩小','minus')+tool('target','适应窗口','fit')+'</div><div class="options" hidden>局部米制坐标　<button data-do="reset">恢复默认视野</button></div></div><div class="trackMetrics">'+['惯导里程','X 位移','Y 位移','行进速度'].map(k=>'<div>'+k+'<b></b></div>').join('')+'</div></div>'
}
export function detailTrack(card){
 const c=card.querySelector('canvas'),find=k=>card.querySelector('[data-do='+k+']');
 let auto=true,cx=0,cy=0,k=10,drag,show=true;
 expand(card);
 function zoom(f,x=0,y=0){
  auto=false;const prev=k;k=Math.max(.005,Math.min(2000,k*f));
  cx+=x*(1/prev-1/k);cy-=y*(1/prev-1/k)
 }
 c.onwheel=e=>{e.preventDefault();zoom(Math.exp(-e.deltaY*.0015),e.offsetX-c.clientWidth/2,e.offsetY-c.clientHeight/2)};
 c.onpointerdown=e=>{c.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,cx,cy]};
 c.onpointermove=e=>{if(drag){auto=false;cx=drag[2]-(e.clientX-drag[0])/k;cy=drag[3]+(e.clientY-drag[1])/k}};
 c.onlostpointercapture=()=>drag=null;
 find('plus').onclick=()=>zoom(1.3);find('minus').onclick=()=>zoom(1/1.3);
 find('fit').onclick=find('reset').onclick=c.ondblclick=()=>{auto=true;card.querySelector('.options').hidden=true};
 find('options').onclick=()=>{const el=card.querySelector('.options');el.hidden=!el.hidden};
 card.querySelector('.axis').onclick=e=>{show=!show;e.target.classList.toggle('off',!show)};
 return (list=[],stats)=>{
  const s=canvas2d(c);if(!s)return;
  card.querySelectorAll('.trackMetrics b').forEach((el,i)=>el.textContent=stats[i]);
  const {w,h,g,line,ink}=s;
  if(auto){
   let l=0,r=0,b=0,t=0;
   for(const p of list){l=Math.min(l,p.x);r=Math.max(r,p.x);b=Math.min(b,p.y);t=Math.max(t,p.y)}
   k=Math.max(.005,Math.min((w-114)/Math.max(4,r-l),(h-70)/Math.max(4,t-b)));
   cx=(l+r)/2;cy=(b+t)/2
  }
  const x=v=>w/2+(v-cx)*k,y=v=>h/2-(v-cy)*k;
  const base=10**Math.floor(Math.log10(60/k)),step=[1,2,5,10].find(v=>base*v*k>=59.99)*base;
  g.fillStyle=ink;g.textAlign='center';
  for(const horiz of [true,false]){
   const origin=horiz?y(0):x(0),limit=horiz?h:w;
   for(let n=Math.ceil(-origin/(step*k));n*step*k+origin<=limit;n++){
    const v=origin+n*step*k;
    g.strokeStyle=n?line:ink+'99';g.beginPath();
    if(horiz){g.moveTo(0,v);g.lineTo(w,v);g.fillText(+(-n*step).toFixed(3),18,v-4)}
    else{g.moveTo(v,0);g.lineTo(v,h);g.fillText(+(n*step).toFixed(3),v,h-6)}
    g.stroke()
   }
  }
  g.fillRect(w-22-step*k,h-30,step*k,2);g.fillText(+step.toFixed(3)+' m',w-22-step*k/2,h-36);
  if(!list.length){g.fillText('等待惯导数据',w/2,h/2-10);return}
  g.fillText('Y (m)',24,14);g.fillText('X (m)',w-32,h-8);
  if(!show)return;
  g.fillStyle='#12a786';g.beginPath();g.arc(x(list[0].x),y(list[0].y),4,0,7);g.fill();
  g.fillStyle=ink;g.fillText('起点',x(list[0].x)-18,y(list[0].y)-6);
  g.strokeStyle=g.fillStyle='#3478f6';g.lineWidth=2.5;g.lineJoin='round';g.beginPath();
  for(const p of list)g.lineTo(x(p.x),y(p.y));g.stroke();
  const a=list.at(-1);g.translate(x(a.x),y(a.y));g.beginPath();
  const b=list.findLast(p=>Math.hypot(a.x-p.x,a.y-p.y)>.15);
  if(b){g.rotate(Math.atan2(b.y-a.y,a.x-b.x));g.moveTo(10,0);g.lineTo(-7,-6);g.lineTo(-4,0);g.lineTo(-7,6)}
  else g.arc(0,0,5,0,7);g.fill()
 }
}
