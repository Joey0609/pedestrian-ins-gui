// 以米为单位的正交相机，XY / XZ / YZ 和自由视角使用同一个缩放因子。
const {min,max,abs,sin,cos,PI,hypot}=Math;
const rad=PI/180;
const nice=n=>{const u=10**Math.floor(Math.log10(n));return u*([1,2,5,10].find(i=>i*u>=n)||10)};
const clamp=(x,a,b)=>max(a,min(x,b));
export function surface(c){
 const w=c.clientWidth,h=c.clientHeight,d=window.devicePixelRatio||1;
 if(!w||!h)return null;
 if(c.width!==Math.round(w*d)||c.height!==Math.round(h*d)){c.width=Math.round(w*d);c.height=Math.round(h*d)}
 const g=c.getContext('2d');g.setTransform(d,0,0,d,0,0);g.clearRect(0,0,w,h);
 g.font='11px "Segoe UI", "Microsoft Yahei"';g.textBaseline='middle';g.textAlign='center';
 return {g,w,h};
}
export function extent(lines){
 const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
 for(const l of lines)for(const p of l.points){
  const x=p.x+(l.ox||0),y=p.y+(l.oy||0),z=p.z??0;
  if(!Number.isFinite(x+y+z))continue;
  lo[0]=min(lo[0],x);lo[1]=min(lo[1],y);lo[2]=min(lo[2],z);
  hi[0]=max(hi[0],x);hi[1]=max(hi[1],y);hi[2]=max(hi[2],z);
 }
 if(!isFinite(lo[0]))return {lo:[-5,-4,0],hi:[5,4,4]};
 for(let i=0;i<3;i++){
  const pad=max(i===2?.15:1,(hi[i]-lo[i])*.07);lo[i]-=pad;hi[i]+=pad;
 }
 lo[2]=min(0,lo[2]);hi[2]=max(0,hi[2]);
 return {lo,hi};
}
export function metricPlot(canvas,request,seek,manual){
 let az=28,el=24,scale=1,pan=[0,0],lock=null,grab,hover,selected,viewport,cache=[];
 const tip=document.createElement('div');tip.className='spaceTip';tip.hidden=true;canvas.after(tip);
 const views=new Map();
 let range,nav=false;
 function reset(clear=true){
  if(clear)views.clear();
  scale=1;pan=[0,0];lock=null;az=28;el=nav?35:24;tip.hidden=true;hover=null;request();
 }
 // 每个投影按点号分块复用米制路径。平移、缩放只改画布变换。
 const paths=new WeakMap();
 function projectPaths(line,u,v){
  const pts=line.points,parts=[];
  const key=[...u,...v,line.revision].join(',');
  for(let i=0;i<pts.length;){
   const first=pts[i],stop=min(pts.length,i+512-(first.index??i)%512);
   const prior=i?pts[i-1]:null;
   let part=paths.get(first);
   if(!part||part.key!==key||part.prior!==prior||part.count>stop-i||part.tail!==pts[i+part.count-1]){
    part={key,prior,count:0,path:new Path2D(),ground:new Path2D()};
    paths.set(first,part);
   }
   for(let j=i+part.count;j<stop;j++){
    const p=pts[j];
    if(j===i&&prior&&!p.gap){
     const x=prior.x*u[0]+prior.y*u[1],y=prior.x*v[0]+prior.y*v[1];
     part.path.moveTo(x,y+(prior.z??0)*v[2]);part.ground.moveTo(x,y);
    }
    const x=p.x*u[0]+p.y*u[1],y=p.x*v[0]+p.y*v[1];
    const op=!j||p.gap?'moveTo':'lineTo';
    part.path[op](x,y+(p.z??0)*v[2]);part.ground[op](x,y);
   }
   part.count=stop-i;part.tail=pts[stop-1];parts.push(part);i=stop;
  }
  return parts;
 }
 function nearest(e){
  let best=121,hit=null;
  for(const {l,world} of cache){
   for(const p of l.points){
    const [x,y]=world(p),d=(e.offsetX-x)**2+(e.offsetY-y)**2;
    if(d<best){best=d;hit={x,y,p,l}}
   }
  }
  return hit;
 }
 function pointTime(p){return p.rx??p.time??p.t}

 function zoom(k,x=canvas.clientWidth/2,y=canvas.clientHeight/2){
  const next=clamp(scale*k,.12,150);
  pan=pan.map((v,i)=>v*next/scale+((i?y:x)-(i?canvas.clientHeight:canvas.clientWidth)/2)*(1-next/scale));
  scale=next;lock=viewport;manual();request();
 }
 canvas.onwheel=e=>{e.preventDefault();zoom(Math.exp(-e.deltaY*.0015),e.offsetX,e.offsetY)};
 canvas.oncontextmenu=e=>e.preventDefault();
 canvas.ondblclick=()=>reset();
 canvas.onpointerdown=e=>{
  canvas.setPointerCapture(e.pointerId);grab={x:e.clientX,y:e.clientY,pan,az,el,rotate:selected==='3d'&&!e.shiftKey&&e.button===0};
  tip.hidden=true;
 };
 canvas.onpointermove=e=>{
  if(grab){
   const dx=e.clientX-grab.x,dy=e.clientY-grab.y;
   if(grab.rotate){az=grab.az+dx*.4;el=clamp(grab.el-dy*.32,5,88)}
   else {pan=[grab.pan[0]+dx,grab.pan[1]+dy];lock=viewport;manual()}
   request();return;
  }
  const hit=nearest(e);
  if(hover?.p!==hit?.p)request();
  hover=hit;
  tip.hidden=!hover;
  if(hover){
   const {p,l}=hover;
   const ms=pointTime(p)+(l.delay&&p.display!=null?Math.max(0,p.display+l.delay-p.rx):0);
   const sec=Math.max(0,Math.floor((ms-(range?.[0]??ms))/1000));
   const clock=range?[Math.floor(sec/60),sec%60].map(n=>String(n).padStart(2,'0')).join(':'):new Date(ms).toLocaleTimeString();
   tip.textContent=clock+' · '+l.name+'\nX '+(p.x+(l.ox||0)).toFixed(2)+'　Y '+(p.y+(l.oy||0)).toFixed(2)+'　Z '+(p.z?.toFixed(2)??'—')+' m';
   tip.style.left=clamp(e.offsetX+10,4,canvas.clientWidth-tip.offsetWidth-5)+'px';tip.style.top=max(5,e.offsetY-46)+'px';
  }
 };
 canvas.onpointerup=e=>{
  if(grab&&e.button===0&&hypot(e.clientX-grab.x,e.clientY-grab.y)<4){
   const hit=nearest(e);
   if(hit&&range){
    const {p,l}=hit;
    seek(p.display!=null?max(p.rx,p.display+(l.delay||0)):pointTime(p),l.id);
   }
  }
  grab=null;
 };
 canvas.onlostpointercapture=()=>grab=null;
 canvas.onpointerleave=()=>{hover=null;tip.hidden=true;request()};
 function draw(lines,settings){
  const {mode,grid,projection,follow}=settings;
  nav=settings.nav;range=settings.range;
  if(selected!==mode){
   if(selected)views.set(selected,{scale,pan,lock,az,el});
   const saved=views.get(mode);
   if(saved)({scale,pan,lock,az,el}=saved);
   else reset(false);
   selected=mode;hover=null;tip.hidden=true;
  }
  cache=[];
  const ctx=surface(canvas);if(!ctx)return;
  const {w,h,g}=ctx;
  const three=mode==='3d',a=(three?az:mode==='yz'?-90:0)*rad,b=(three?el:mode==='xy'?90:0)*rad;
  const u=[cos(a),sin(a),0],v=[sin(a)*sin(b),-cos(a)*sin(b),-cos(b)];
  const box=lock||settings.bounds||extent(lines.map(l=>l.profile&&!nav?{...l,points:l.profile}:l));viewport=box;
  const {lo,hi}=box,mid=hi.map((n,i)=>(n+lo[i])/2);
  const span=axis=>axis.reduce((s,n,i)=>s+abs(n)*(hi[i]-lo[i]),0);
  const ppm=max(.000001,min(max(40,w-152)/max(.25,span(u)),max(40,h-101)/max(.25,span(v))))*scale;
  if(follow&&lines.length){
   const p=(lines.find(l=>l.primary)||lines[0]).points.at(-1);
   mid[0]=p.x;mid[1]=p.y;mid[2]=p.z??0;
  }
  function proj(x,y,z){
   x-=mid[0];y-=mid[1];z-=mid[2];
   return [w/2+pan[0]+ppm*(x*u[0]+y*u[1]),h/2+pan[1]+ppm*(x*v[0]+y*v[1]+z*v[2])];
  }
  const dark=document.documentElement.dataset.theme==='dark',axis=dark?'#70849b':'#a5b6cc',minor=dark?'#2a3c50':'#e1e9f3',major=dark?'#41546c':'#cbd8e7',sub=dark?'#a5b6cb':'#61758f',paper=dark?'#151d29':'#fff';
  function line(p,q,col,width=1,dash=[]){g.setLineDash(dash);g.beginPath();g.moveTo(...p);g.lineTo(...q);g.lineWidth=width;g.strokeStyle=col;g.stroke();g.setLineDash([])}
  function text(s,p,dx=0,dy=0,c=sub){g.fillStyle=c;g.fillText(s,p[0]+dx,p[1]+dy)}
  function circle(p,r,c,border=paper){g.beginPath();g.arc(...p,r,0,PI*2);g.fillStyle=c;g.fill();g.lineWidth=1.8;g.strokeStyle=border;g.stroke()}
  const label=n=>Number(n.toPrecision(5));
  if(grid&&three&&el>3&&el<87){
   const corners=z=>[[lo[0],lo[1]],[hi[0],lo[1]],[hi[0],hi[1]],[lo[0],hi[1]]].map(([x,y])=>proj(x,y,z));
   const floor=corners(lo[2]),ceil=corners(hi[2]);
   g.beginPath();floor.forEach(p=>g.lineTo(...p));g.closePath();g.fillStyle=dark?'#1a2737':'#f6f9fc';g.fill();
   for(let j=0;j<4;j++){
    line(floor[j],floor[(j+1)%4],axis);line(ceil[j],ceil[(j+1)%4],major,1,[5,4]);line(floor[j],ceil[j],major,1,[4,4]);
   }
   const step=nice(max(64/ppm,(hi[0]-lo[0])/15,(hi[1]-lo[1])/15));
   for(let i=0;i<2;i++){
    const edge=(n,m)=>i?proj(m,n,lo[2]):proj(n,m,lo[2]);
    const d=step/5;
    for(let k=Math.ceil(lo[i]/d);k<=hi[i]/d;k++){
     const x=edge(k*d,lo[1-i]),y=edge(k*d,hi[1-i]);
     line(x,y,k%5?minor:major,k%5?.7:1);
     if(k%5===0)text(label(k*d),x[1]>y[1]?x:y,i?Math.sign(cos(a)*sin(a))*16:0,i?6:16);
    }
   }
   const j=floor.reduce((j,p,i)=>p[0]<floor[j][0]?i:j,0);
   line(floor[j],ceil[j],axis);
   text('Z (m)',ceil[j],-14,-14);
   const stepZ=nice(36/max(.00001,ppm*abs(v[2])));
   for(let z=Math.ceil(lo[2]/stepZ)*stepZ;z<hi[2]-.5*stepZ;z+=stepZ){
    const q=[floor[j][0],floor[j][1]+(z-lo[2])*ppm*v[2]];
    line(q,[q[0]-4,q[1]],axis);text(label(z),q,-19);
   }
   text('X (m)',[(floor[0][0]+floor[1][0])/2,(floor[0][1]+floor[1][1])/2],0,32);
   text('Y (m)',[(floor[2][0]+floor[1][0])/2,(floor[2][1]+floor[1][1])/2],48,22);
  }else if(grid){
   const base=proj(0,0,0),step=nice(50/ppm),px=step*ppm;
   for(let i=0;i<2;i++){
    for(let k=Math.ceil(-base[i]/px);k<((i?h:w)-base[i])/px;k++){
     const pos=base[i]+k*px;
     line(i?[0,pos]:[pos,0],i?[w,pos]:[pos,h],k?minor:axis);
     if(pos>(i?80:48)&&pos<(i?h-55:w-50))text(label(k*step*(i||mode==='yz'?-1:1)),i?[27,pos-7]:[pos,h-40]);
    }
   }
   text((mode==='xy'||el>=87&&three?'Y':'Z')+' (m)',[28,57]);text((mode==='yz'||three&&az===90?'Y':'X')+' (m)',[w-35,h-40]);
  }
  g.lineCap=g.lineJoin='round';
  for(const l of lines){
   const pts=l.points,c=l.color;
   g.globalAlpha=l.primary?1:.74;
   const world=(p,z)=>proj(p.x+(l.ox||0),p.y+(l.oy||0),z??p.z??0);
   const parts=projectPaths(l,u,v),offset=proj(l.ox||0,l.oy||0,0);
   const shadow=projection&&three&&(!nav||l.primary);
   cache.push({l,world});
   g.save();g.translate(...offset);g.scale(ppm,ppm);
   if(shadow){
    g.setLineDash([4/ppm,4/ppm]);g.lineWidth=1/ppm;g.strokeStyle=axis;
    for(const part of parts)g.stroke(part.ground);
    g.setLineDash([]);
   }
   if(l.key==='gp21')g.setLineDash([6/ppm,4/ppm]);
   g.lineWidth=5/ppm;g.strokeStyle=paper;
   for(const part of parts)g.stroke(part.path);
   g.lineWidth=(l.primary?2.9:2.2)/ppm;g.strokeStyle=c;
   for(const part of parts)g.stroke(part.path);
   g.restore();
   if(shadow){
    const foot=world(pts.at(-1),0);
    line(foot,world(pts.at(-1)),c,1,[3,4]);
    if(abs(pts.at(-1).z)>.1)circle(foot,3,paper,c);
   }
   const tip=world(pts.at(-1)),start=world(pts[0]);
   if(l.primary){
    circle(start,5,paper,c);
    if(hypot(start[0]-tip[0],start[1]-tip[1])>32)text('起点',start,-20,-14);
    circle(tip,11,c+'24',c+'00');
   }
   circle(tip,l.primary?6:4,l.stale?axis:c);
   g.globalAlpha=1;
   if(l.tag)text(l.tag,tip,0,-17);
   // 用投影后的行进方向标注长线段，跳过断开的区间。
   let length=0;
   for(let i=1;i<pts.length;i++){
    if(pts[i].gap){length=0;continue}
    const dx=pts[i].x-pts[i-1].x,dy=pts[i].y-pts[i-1].y,dz=(pts[i].z??0)-(pts[i-1].z??0);
    length+=ppm*hypot(dx*u[0]+dy*u[1],dx*v[0]+dy*v[1]+dz*v[2]);
    if(length<104)continue;
    const b=world(pts[i]);
    if(hypot(b[0]-tip[0],b[1]-tip[1])<20)continue;
    let before=i-1,after=i;
    while(before>0&&!pts[before].gap&&i-before<6&&hypot(...world(pts[before]).map((v,j)=>v-b[j]))<12)before--;
    while(after+1<pts.length&&!pts[after+1].gap&&after-i<6&&hypot(...world(pts[after]).map((v,j)=>v-b[j]))<12)after++;
    const left=world(pts[before]),right=world(pts[after]);
    if(hypot(right[1]-left[1],right[0]-left[0])<4)continue;
    length=0;g.save();g.translate(...b);g.rotate(Math.atan2(right[1]-left[1],right[0]-left[0]));
    g.beginPath();g.moveTo(5,0);g.lineTo(-4,4);g.lineTo(-2,0);g.lineTo(-4,-4);g.closePath();g.fillStyle=c;g.fill();g.restore();
   }
  }
  if(hover){
   const hit=cache.find(item=>item.l.points.includes(hover.p));
   if(hit)circle(hit.world(hover.p),5,paper,sub);
   else {hover=null;tip.hidden=true}
  }
  if(three){
   const pivot=[w-61,54];
   ['#3478f6','#12a786','#e89132'].forEach((c,i)=>{
    if(hypot(u[i],v[i])<.1)return;
    line(pivot,[pivot[0]+24*u[i],pivot[1]+24*v[i]],c,2);
    circle([pivot[0]+24*u[i],pivot[1]+24*v[i]],3,c,c);
    text('XYZ'[i],pivot,35*u[i],35*v[i],c);
   });
  }
  const m=nice(50/ppm);
  for(const x of [w-21-m*ppm,w-21])line([x,h-21],[x,h-16],sub);
  line([w-21-m*ppm,h-16],[w-21,h-16],sub,1.5);text(label(m)+' m',[w-21-m*ppm/2,h-29]);
  if(!nav&&!lines.length)text('等待轨迹数据',[w/2,h/2]);
 }
 return {draw,reset,zoom,preset(i){reset(false);[az,el]=[[45,35.264],[0,90],[0,0],[90,0]][i]}};
}
