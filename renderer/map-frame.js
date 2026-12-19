import * as T from './three.js';

// 独立沙箱只接收绘图需要的坐标和样式，不接收串口、文件路径或设备控制接口。
const host=document.querySelector('#map'),A=window.AMap;
const notify=type=>parent.postMessage({channel:'wj-geo',type},'*');
const R=6378137,deg=180/Math.PI;
const ll=(x,y)=>[x/R*deg,Math.atan(Math.sinh(y/R))*deg];
let map,cc,scene,renderer,camera,origin,center,basis,unit,last,mode,building,night,complete=false,painted=false,ready=false;
const objects=new Map();
function check(){
 if(complete&&painted&&!ready){ready=true;notify('loaded')}
}
function init(x,y){
 // 切换到其他页面时父容器可能折叠为零，保持地图相机的投影矩阵有效。
 function syncSize(){
  if(innerWidth<64||innerHeight<64)return;
  host.style.width=innerWidth+'px';host.style.height=innerHeight+'px';
  if(map){map.resize();map.render()}
 }
 syncSize();
 center=ll(x,y);origin=[x,y];
 map=new A.Map(host,{viewMode:'3D',resizeEnable:false,center,zooms:[3,20],zoom:19,pitch:49,rotation:-24,animateEnable:false,
  pitchEnable:true,rotateEnable:true,showBuildingBlock:true,features:['bg','road','point','building']});
 cc=map.customCoords;
 if(!cc||!A.GLCustomLayer)throw Error('WebGL');
 cc.setCenter(center);
 // 输入已是 GCJ-02 的墨卡托坐标，使用地图自身坐标系的基向量，避免再次偏移。
 basis=cc.lngLatsToCoords([center,ll(x+1,y),ll(x,y+1)]);
 const [o,e]=basis;
 unit=Math.hypot(e[0]-o[0],e[1]-o[1])/Math.cos(center[1]/deg);
 scene=new T.Scene();camera=new T.PerspectiveCamera();
 map.on('complete',()=>{complete=true;check()});
 for(const ev of ['pointerdown','wheel'])host.addEventListener(ev,()=>notify('manual'),{passive:true});
 map.add(new A.GLCustomLayer({zIndex:150,init(gl){
  renderer=new T.WebGLRenderer({canvas:gl.canvas,context:gl,alpha:true});
  renderer.autoClear=false;
  gl.canvas.addEventListener('webglcontextlost',()=>notify('failed'));
 },render(){
  if(!renderer||!host.clientWidth)return;
  try{
   renderer.resetState();cc.setCenter(center);
   const p=cc.getCameraParams();
   camera.near=p.near;camera.far=p.far;camera.fov=p.fov;camera.aspect=host.clientWidth/host.clientHeight;
   camera.position.fromArray(p.position);camera.up.fromArray(p.up);camera.lookAt(...p.lookAt);camera.updateProjectionMatrix();
   renderer.render(scene,camera);
   const placed=[];
   for(const obj of objects.values())placeLabel(obj,placed);
   painted=true;check();
  }catch{notify('failed')}finally{renderer.resetState()}
 }}));
 window.addEventListener('resize',syncSize);
}
function position(x,y,z){
 const [o,e,n]=basis,dx=x-origin[0],dy=y-origin[1];
 return [o[0]+dx*(e[0]-o[0])+dy*(n[0]-o[0]),o[1]+dx*(e[1]-o[1])+dy*(n[1]-o[1]),z*unit];
}
// 每个线段单独实例化，断流处不连线。线宽按屏幕像素而非地面米数计算。
function ribbon(color){
 const geometry=new T.InstancedBufferGeometry();
 geometry.setAttribute('position',new T.Float32BufferAttribute([0,-1,0,1,-1,0,1,1,0,0,1,0],3));
 geometry.setIndex([0,1,2,0,2,3]);
 const material=new T.ShaderMaterial({uniforms:{size:{value:new T.Vector2()},color:{value:new T.Color(color)},widthPx:{value:3},opacity:{value:1}},
 vertexShader:`attribute vec3 a,b;uniform vec2 size;uniform float widthPx;
 void main(){
  vec4 l=projectionMatrix*modelViewMatrix*vec4(a,1.),r=projectionMatrix*modelViewMatrix*vec4(b,1.);
  vec2 d=(r.xy/r.w-l.xy/l.w)*size;
  vec4 q=mix(l,r,position.x);
  q.xy+=position.y*vec2(-d.y,d.x)/max(length(d),0.001)*widthPx/size*q.w;
  gl_Position=q;
 }`,
 fragmentShader:`uniform vec3 color;uniform float opacity;void main(){gl_FragColor=vec4(color,opacity);
 #include <colorspace_fragment>
 }`,side:T.DoubleSide,transparent:true,forceSinglePass:true,depthTest:false,depthWrite:false});
 const mesh=new T.Mesh(geometry,material);mesh.frustumCulled=false;
 mesh.onBeforeRender=()=>material.uniforms.size.value.set(host.clientWidth,host.clientHeight);
 return mesh;
}
const BLOCK=1024;
function block(color){
 const mesh=ribbon(color);
 const shadow=new T.LineSegments(new T.BufferGeometry(),new T.LineBasicMaterial({color:0x758598,transparent:true,opacity:.58,depthTest:false,depthWrite:false}));
 for(const key of ['a','b'])mesh.geometry.setAttribute(key,new T.InstancedBufferAttribute(new Float32Array(BLOCK*3),3).setUsage(T.DynamicDrawUsage));
 shadow.geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(BLOCK*12),3).setUsage(T.DynamicDrawUsage));
 shadow.frustumCulled=false;
 return {mesh,shadow};
}
function create(line){
 const group=new T.Group();
 const dot=new T.Points(new T.BufferGeometry(),new T.ShaderMaterial({
  uniforms:{diameter:{value:12},color:{value:new T.Color(line.color)}},
  vertexShader:'uniform float diameter;void main(){gl_PointSize=diameter;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:`uniform vec3 color;void main(){
   float d=length(gl_PointCoord-.5);if(d>.5)discard;
   gl_FragColor=vec4(mix(color,vec3(1.),smoothstep(.31,.4,d)),1.);
   #include <colorspace_fragment>
  }`,depthTest:false,depthWrite:false,transparent:true}));
 const stem=new T.LineSegments(new T.BufferGeometry(),new T.LineBasicMaterial({color:line.color,depthTest:false,depthWrite:false,transparent:true}));
 for(const item of [dot,stem]){
  item.geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(item===dot?3:6),3));
  item.frustumCulled=false;group.add(item);
 }
 scene.add(group);
 const tag=document.createElement('div'),arrow=document.createElement('div');
 const common='position:absolute;left:0;top:0;pointer-events:none;z-index:9;';
 tag.style.cssText=common+'padding:2px 6px;background:#fffffff0;color:#263652;font:12px Segoe UI;border-radius:4px;box-shadow:0 1px 4px #2332';
 arrow.style.cssText=common+'width:13px;height:12px;clip-path:polygon(0 0,100% 50%,0 100%,25% 50%);';
 document.body.append(tag,arrow);
 return {group,dot,stem,tag,arrow,blocks:new Map(),pool:[]};
}
function placeLabel({group,tag,arrow,end,direction},placed){
 if(!group.visible){tag.hidden=arrow.hidden=true;return}
 if(!end)return;
 const p=end.clone().project(camera),w=host.clientWidth/2,h=host.clientHeight/2;
 const x=(1+p.x)*w,y=(1-p.y)*h;
 const off=Math.abs(p.z)>1||Math.abs(p.x)>1||Math.abs(p.y)>1;
 tag.hidden=off||!tag.textContent;
 if(!tag.hidden){
  const left=Math.min(Math.max(50,x),2*w-50);
  let top=y<42?y+22:y-26;
  for(let i=0;i<6&&placed.some(([tx,ty])=>Math.abs(left-tx)<95&&Math.abs(top-ty)<21);i++)top+=y<h?22:-22;
  tag.hidden=top<10||top>2*h-10;
  if(!tag.hidden)placed.push([left,top]);
  tag.style.transform='translate('+left+'px,'+top+'px) translate(-50%,-50%)';
 }
 arrow.hidden=off||!direction;
 if(!arrow.hidden){
  const q=direction.clone().project(camera);
  const a=Math.atan2((p.y-q.y)*h,(q.x-p.x)*w);
  arrow.style.transform='translate('+x+'px,'+y+'px) translate(-50%,-50%) rotate('+a+'rad) translateX(12px)';
 }
}
function dispose(obj){
 obj.tag.remove();obj.arrow.remove();scene.remove(obj.group);
 obj.group.children.forEach(child=>{child.geometry.dispose();child.material.dispose()});
}
// 按绝对点号分块，滚动窗口淘汰的块进入本轨迹的复用池。每个槽表示终点为 i 的一段。
function paint(line,data){
 let obj=objects.get(line.id);
 if(!obj){obj=create(line);objects.set(line.id,obj)}
 const {group,dot,stem,blocks,pool}=obj,{points:pts,first,start,end,primary}=line;
 group.visible=true;group.renderOrder=primary?2:1;
 group.scale.z=data.three?1:.000001;
 for(const [id,item] of blocks){
  if(line.reset||(id+1)*BLOCK<=first){
   item.mesh.visible=item.shadow.visible=false;
   blocks.delete(id);pool.push(item);
  }
 }
 let prev=line.reset?null:obj.tail;
 for(let i=start;i<end;i++){
  const id=Math.floor(i/BLOCK),k=i%BLOCK,j=(i-start)*4;
  let item=blocks.get(id);
  if(!item){
   item=pool.pop()||block(line.color);
   if(!item.mesh.parent)group.add(item.mesh,item.shadow);
   item.bounds=[Infinity,Infinity,-Infinity,-Infinity,0];
   blocks.set(id,item);
  }
  const bounds=item.bounds;
  bounds[0]=Math.min(bounds[0],pts[j]);bounds[1]=Math.min(bounds[1],pts[j+1]);
  bounds[2]=Math.max(bounds[2],pts[j]);bounds[3]=Math.max(bounds[3],pts[j+1]);
  bounds[4]=Math.max(bounds[4],Math.abs(pts[j+2]));
  const p=position(pts[j],pts[j+1],pts[j+2]);
  const q=prev&&!pts[j+3]?prev:p;
  const {a,b}=item.mesh.geometry.attributes,plane=item.shadow.geometry.attributes.position;
  a.setXYZ(k,...q);b.setXYZ(k,...p);
  plane.setXYZ(k*4,q[0],q[1],0);plane.setXYZ(k*4+1,p[0],p[1],0);
  plane.setXYZ(k*4+2,p[0],p[1],0);plane.setXYZ(k*4+3,p[0],p[1],i%50?0:p[2]);
  item.dirty??=k;
  prev=p;
 }
 obj.tail=prev;
 if(pts.length)obj.xy=[pts.at(-4),pts.at(-3)];
 for(const [id,item] of blocks){
  const {mesh,shadow}=item,offset=id*BLOCK,n=Math.min(BLOCK,end-offset);
  const {a,b}=mesh.geometry.attributes,plane=shadow.geometry.attributes.position;
  if(first>=offset&&first<offset+n&&obj.first!==first){
   const k=first-offset;
   for(let j=0;j<=k;j++)a.setXYZ(j,b.getX(j),b.getY(j),b.getZ(j));
   a.addUpdateRange(0,(k+1)*3);a.needsUpdate=true;
  }
  if(item.dirty!=null){
   for(const [attr,stride] of [[a,3],[b,3],[plane,12]]){
    attr.addUpdateRange(item.dirty*stride,(n-item.dirty)*stride);
    attr.needsUpdate=true;
   }
   item.dirty=null;
  }
  mesh.visible=true;mesh.geometry.instanceCount=n;
  mesh.renderOrder=2;
  mesh.material.uniforms.widthPx.value=primary?3.3:2.3;
  mesh.material.uniforms.opacity.value=primary?1:.75;
  shadow.visible=primary&&data.three&&data.projection;
  const skip=Math.max(0,first+1-offset);
  shadow.geometry.setDrawRange(skip*4,Math.max(0,n-skip)*4);
 }
 obj.first=first;
 const p=prev;
 stem.visible=primary&&data.three&&data.projection;
 stem.geometry.attributes.position.setXYZ(0,p[0],p[1],0).setXYZ(1,...p);
 dot.geometry.attributes.position.setXYZ(0,...p);
 dot.geometry.attributes.position.needsUpdate=stem.geometry.attributes.position.needsUpdate=true;
 dot.renderOrder=10;
 // 首批轨迹可能早于地图 WebGL 初始化到达，在绘制回调内读取实际像素比。
 dot.onBeforeRender=renderer=>{
  dot.material.uniforms.diameter.value=(primary?15:11)*renderer.domElement.width/Math.max(1,host.clientWidth);
 };
 dot.material.uniforms.color.value.set(line.stale?'#8794a6':line.color);
 obj.end=new T.Vector3(p[0],p[1],data.three?p[2]:0);
 obj.tag.textContent=line.tag||'';
 obj.arrow.style.background=line.color;
 obj.direction=!line.stale&&Number.isFinite(line.heading)?new T.Vector3(...position(obj.xy[0]+Math.cos(line.heading),obj.xy[1]+Math.sin(line.heading),0)):null;
 if(obj.direction)obj.direction.z=obj.end.z;
}
function fit(){
 if(!last)return;
 let l=Infinity,r=-Infinity,b=Infinity,t=-Infinity,height=0;
 const bounds=last.bounds?[last.bounds]:last.lines.flatMap(line=>Array.from(objects.get(line.id).blocks.values(),item=>item.bounds));
 for(const box of bounds){
  l=Math.min(l,box[0]);b=Math.min(b,box[1]);r=Math.max(r,box[2]);t=Math.max(t,box[3]);
  if(mode)height=Math.max(height,box[4]/Math.cos(center[1]/deg));
 }
 map.setPitch(mode?49:0,true);map.setRotation(mode?-24:0,true);
 if(![l,b,r,t,height].every(Number.isFinite))return;
 const ppm=Math.min(host.clientWidth/Math.max(1,r-l),host.clientHeight/Math.max(1,t-b+2*height));
 const zoom=Math.max(3,Math.min(20,Math.log2(ppm*2*Math.PI*R/256)-(mode?1.15:.55)));
 map.setZoomAndCenter(zoom,ll((l+r)/2,(t+b)/2),true);
}
let camera3D;
function update(data){
 const first=!map;
 if(first)init(...data.lines[0].points.subarray(0,2));
 if(mode!==data.three||building!==data.buildings){
  building=data.buildings;
  if(mode!==data.three){
   if(mode)camera3D=[map.getPitch(),map.getRotation()];
   mode=data.three;map.setStatus({pitchEnable:mode,rotateEnable:mode});
   map.setPitch(mode?camera3D?.[0]??49:0,true);map.setRotation(mode?camera3D?.[1]??-24:0,true);
  }
  map.setFeatures(['bg','road','point',...(mode&&building?['building']:[])]);
 }
 if(night!==data.night){night=data.night;if(night||!first)map.setMapStyle('amap://styles/'+(night?'darkblue':'normal'))}
 for(const obj of objects.values())obj.group.visible=false;
 data.lines.forEach(l=>paint(l,data));
 last=data;
 if(first||data.fit)fit();
 else if(data.follow&&data.lines.length){
  const main=data.lines.find(l=>l.primary);
  const ends=(main?[main]:data.lines).map(l=>objects.get(l.id).xy).filter(p=>p?.every(Number.isFinite));
  if(!ends.length)return;
  map.setCenter(ll(...[0,1].map(i=>ends.reduce((v,p)=>v+p[i],0)/ends.length)),true);
 }
 map.render();
}
window.addEventListener('message',e=>{
 if(e.source!==parent||e.data?.channel!=='wj-geo')return;
 const d=e.data;
 try{
  if(d.lines)update(d);
  else if(map){
   if(d.clear||d.remove){
    for(const [id,obj] of objects)if(d.clear||d.remove.includes(id)){dispose(obj);objects.delete(id)}
    last=null;map.render();
   }
   if(d.hide){for(const obj of objects.values())obj.group.visible=false;map.render()}
   if(d.fit)fit();
   if(d.zoom)map.setZoom(map.getZoom()+Math.log2(d.zoom),true);
   if(d.view!=null){map.setPitch([49,0,65,65][d.view],true);map.setRotation([-24,0,0,-90][d.view],true)}
  }
 }catch{notify('failed')}
});
notify(A?.Map?'ready':'failed');
