import {world} from './relay-track.js';

const colors={imu:'#3478F6',rtk:'#12A786',gp21:'#E89132'};
const nice=n=>{const unit=10**Math.floor(Math.log10(n));return [1,2,5,10].find(i=>i*unit>=n)*unit};
const label=n=>n>=1000?Number((n/1000).toPrecision(4))+' km':Number(n.toPrecision(4))+' m';

export function createPlot(canvas,request){
 const ctx=canvas.getContext('2d'),tiles=new Map();
 // 图形上下文恢复后，暂停中的回放也需要重画当前帧。
 canvas.addEventListener('contextrestored',request);
 let center={x:0,y:0},scale=4,follow=true,fit=true,geo=false,drag;
 const clamp=n=>Math.min(250,Math.max(0.00002,n));
 function zoom(factor,x=0,y=0){
  const next=clamp(scale*factor);
  center.x+=x*(1/scale-1/next);center.y-=y*(1/scale-1/next);
  scale=next;fit=false;request();
 }
 canvas.onwheel=e=>{
  e.preventDefault();
  if(!e.deltaY)return;
  follow=false;
  zoom(e.deltaY<0?1.35:1/1.35,e.offsetX-canvas.clientWidth/2,e.offsetY-canvas.clientHeight/2);
 };
 canvas.onpointerdown=e=>{
  canvas.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,center:{...center}};
 };
 canvas.onlostpointercapture=()=>drag=null;
 canvas.onpointermove=e=>{
  if(!drag)return;
  follow=false;fit=false;
  center={x:drag.center.x-(e.clientX-drag.x)/scale,y:drag.center.y+(e.clientY-drag.y)/scale};request();
 };
 function tileLayer(w,h){
  const z=Math.max(2,Math.min(18,Math.round(Math.log2(scale*world/256))));
  const count=2**z,size=scale*world/count;
  const left=w/2-(world/2+center.x)*scale,top=h/2-(world/2-center.y)*scale;
  let error=false,loaded=0;
  for(let x=Math.max(0,Math.floor(-left/size));x<Math.min(count,(w-left)/size);x++){
   for(let y=Math.max(0,Math.floor(-top/size));y<Math.min(count,(h-top)/size);y++){
    const key=z+'/'+x+'/'+y;
    let img=tiles.get(key);
    if(!img){
     img=new Image();img.onload=img.onerror=request;
     img.src='https://webrd04.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x='+x+'&y='+y+'&z='+z;
    }
    tiles.delete(key);tiles.set(key,img);
    if(tiles.size>128)tiles.delete(tiles.keys().next().value);
    if(!img.complete)continue;
    if(!img.naturalWidth){error=true;continue}
    ctx.drawImage(img,left+size*x,top+size*y,size+.5,size+.5);loaded++;
   }
  }
  return error?'底图加载失败 · 点击重试':loaded?'高德地图':'底图加载中';
 }
 function draw(lines,onMap){
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h)return;
  const dpr=window.devicePixelRatio;
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
   canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
  }
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,w,h);
  if(geo!==onMap){geo=onMap;fit=true}
  const project=p=>geo?p.geo:p;
  if(fit||follow){
   let l=Infinity,r=-Infinity,b=Infinity,t=-Infinity;
   for(const line of lines){
    const pts=line.points;
    for(let i=fit?0:pts.length-1;i<pts.length;i++){
     const {x,y}=project(pts[i]);
     l=Math.min(l,x);r=Math.max(r,x);b=Math.min(b,y);t=Math.max(t,y);
    }
   }
   if(l!==Infinity){
    center={x:(l+r)/2,y:(b+t)/2};
    const ideal=clamp(Math.min(Math.max(60,w-170)/(r-l),Math.max(60,h-130)/(t-b)));
    scale=fit?Math.min(ideal,geo?1.6:6):Math.min(scale,ideal);
    fit=false;
   }else if(fit){center={x:0,y:0};scale=6}
  }
  const X=x=>w/2+(x-center.x)*scale,Y=y=>h/2-(y-center.y)*scale;
  const ppm=geo?scale*Math.cosh(Math.min(3.15,center.y*2*Math.PI/world)):scale;
  const step=nice(64/ppm),px=step*ppm;
  const ink=getComputedStyle(canvas).getPropertyValue('--ink').trim();
  ctx.lineWidth=1;ctx.font='11px Segoe UI';ctx.fillStyle=ink;
  for(const horizontal of [false,true]){
   const start=horizontal?Y(0):X(0);
   for(let i=Math.ceil(-start/px);i<((horizontal?h:w)-start)/px;i++){
    const v=Math.round(start+i*px)+.5;
    ctx.strokeStyle=i?'#8094ad40':'#8094adab';
    ctx.beginPath();ctx.moveTo(horizontal?0:v,horizontal?v:0);ctx.lineTo(horizontal?w:v,horizontal?v:h);ctx.stroke();
    if(!geo)ctx.fillText((horizontal?'Y ':'X ')+Number(((horizontal?-i:i)*step).toPrecision(6)),horizontal?8:v+4,horizontal?v-5:h-12);
   }
  }
  const credit=geo?tileLayer(w,h):'局部坐标 · 米';
  ctx.lineJoin='round';ctx.lineCap='round';
  for(const {points,key} of lines){
   ctx.beginPath();
   for(const p of points){
    const {x,y}=project(p);
    if(p.gap)ctx.moveTo(X(x),Y(y));else ctx.lineTo(X(x),Y(y));
   }
   ctx.strokeStyle='#ffffffba';ctx.lineWidth=5;ctx.stroke();
   ctx.strokeStyle=colors[key];ctx.lineWidth=2.8;ctx.stroke();
  }
  let n=0;
  for(const {points,key,name,stale} of lines){
   const p=project(points.at(-1)),x=X(p.x),y=Y(p.y);
   ctx.fillStyle=stale?'#8996a6':colors[key];ctx.strokeStyle='white';ctx.lineWidth=2;
   ctx.beginPath();ctx.arc(x,y,6,0,2*Math.PI);ctx.fill();ctx.stroke();
   const heading=points.at(-1).heading;
   if(key==='imu'&&Number.isFinite(heading)){
    ctx.save();ctx.translate(x,y);ctx.rotate(-heading);
    ctx.beginPath();ctx.moveTo(15,0);ctx.lineTo(-8,-8);ctx.lineTo(-4,0);
    ctx.lineTo(-8,8);ctx.closePath();ctx.fill();ctx.stroke();ctx.restore();
   }
   if(name){
    ctx.font='600 12px Segoe UI';ctx.lineWidth=3;
    const v=y-12-16*(n++%3);
    ctx.strokeText(name,x+7,v);ctx.fillStyle='#24344a';ctx.fillText(name,x+7,v);
   }
  }
  return {credit,px,scale:label(step),follow};
 }
 return {draw,zoom,fit:()=>{fit=true;follow=false;request()},follow:()=>{follow=!follow;request()},
  reset:()=>{fit=true;follow=true;request()},retry:()=>{tiles.clear();request()}};
}
