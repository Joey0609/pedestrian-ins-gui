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
 center=ll(x,y);origin=[x,y];
 map=new A.Map(host,{viewMode:'3D',center,zooms:[3,20],zoom:19,pitch:49,rotation:-24,animateEnable:false,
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
   for(const obj of objects.values())placeLabel(obj);
   painted=true;check();
  }catch{notify('failed')}finally{renderer.resetState()}
 }}));
 new ResizeObserver(()=>{if(host.clientWidth){map.resize();map.render()}}).observe(host);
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
 const material=new T.ShaderMaterial({uniforms:{size:{value:new T.Vector2()},color:{value:new T.Color(color)}},
 vertexShader:`attribute vec3 a,b;uniform vec2 size;
 void main(){
  vec4 l=projectionMatrix*modelViewMatrix*vec4(a,1.),r=projectionMatrix*modelViewMatrix*vec4(b,1.);
  vec2 d=(r.xy/r.w-l.xy/l.w)*size;
  vec4 q=mix(l,r,position.x);
  q.xy+=position.y*vec2(-d.y,d.x)/max(length(d),0.001)*3.0/size*q.w;
  gl_Position=q;
 }`,
 fragmentShader:`uniform vec3 color;void main(){gl_FragColor=vec4(color,1.);
 #include <colorspace_fragment>
 }`,side:T.DoubleSide,depthTest:false,depthWrite:false});
 const mesh=new T.Mesh(geometry,material);mesh.frustumCulled=false;
 mesh.onBeforeRender=()=>material.uniforms.size.value.set(host.clientWidth,host.clientHeight);
 return mesh;
}
function create(line){
 const group=new T.Group(),mesh=ribbon(line.color);
 const shadow=new T.LineSegments(new T.BufferGeometry(),new T.LineBasicMaterial({color:0x738095,transparent:true,opacity:.75,depthTest:false}));
 const dot=new T.Points(new T.BufferGeometry(),new T.PointsMaterial({size:10,sizeAttenuation:false,depthTest:false}));
 dot.renderOrder=10;
 group.add(mesh,shadow,dot);scene.add(group);
 const tag=document.createElement('div'),arrow=document.createElement('div');
 const common='position:absolute;left:0;top:0;pointer-events:none;z-index:9;';
 tag.style.cssText=common+'padding:2px 6px;background:#fffffff0;color:#263652;font:12px Segoe UI;border-radius:4px;box-shadow:0 1px 4px #2332';
 arrow.style.cssText=common+'width:13px;height:12px;clip-path:polygon(0 0,100% 50%,0 100%,25% 50%);';
 document.body.append(tag,arrow);
 return {group,mesh,shadow,dot,tag,arrow};
}
function placeLabel({tag,arrow,end,direction}){
 if(!end)return;
 const p=end.clone().project(camera),w=host.clientWidth/2,h=host.clientHeight/2;
 const x=(1+p.x)*w,y=(1-p.y)*h;
 const off=Math.abs(p.z)>1||Math.abs(p.x)>1||Math.abs(p.y)>1;
 tag.hidden=off||!tag.textContent;
 tag.style.transform='translate('+x+'px,'+y+'px) translate(-50%,-36px)';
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
function paint(line,data){
 let obj=objects.get(line.id);
 if(!obj){obj=create(line);objects.set(line.id,obj)}
 const {mesh,shadow,dot}=obj,pts=line.points;
 const n=pts.length/4;
 if(!obj.cap||obj.cap<n){
  obj.cap=Math.max(64,2**Math.ceil(Math.log2(n)));
  mesh.geometry.dispose();shadow.geometry.dispose();
  for(const key of ['a','b'])mesh.geometry.setAttribute(key,new T.InstancedBufferAttribute(new Float32Array(3*obj.cap),3));
  shadow.geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(12*obj.cap),3));
  if(!dot.geometry.attributes.position)dot.geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(3),3));
  dot.frustumCulled=shadow.frustumCulled=false;
 }
 const {a,b}=mesh.geometry.attributes,plane=shadow.geometry.attributes.position;
 let prev,p,j=0,k=0;
 shadow.visible=data.three&&data.projection;
 for(let i=0;i<n;i++){
  p=position(pts[i*4],pts[i*4+1],data.three?pts[i*4+2]:0);
  if(i&&!pts[i*4+3]){
   a.setXYZ(j,...prev);b.setXYZ(j++,...p);
   if(shadow.visible){
    plane.setXYZ(k++,prev[0],prev[1],0);plane.setXYZ(k++,p[0],p[1],0);
   }
  }
  if(shadow.visible&&(i===n-1||i%Math.max(20,Math.floor(n/12))===0)){
   plane.setXYZ(k++,p[0],p[1],0);plane.setXYZ(k++,...p);
  }
  prev=p;
 }
 mesh.geometry.instanceCount=j;shadow.geometry.setDrawRange(0,k);
 dot.geometry.attributes.position.setXYZ(0,...p);
 obj.end=new T.Vector3(...p);
 obj.tag.textContent=line.tag||'';
 obj.arrow.style.background=line.color;
 obj.direction=!line.stale&&Number.isFinite(line.heading)?new T.Vector3(...position(pts.at(-4)+Math.cos(line.heading),pts.at(-3)+Math.sin(line.heading),data.three?pts.at(-2):0)):null;
 dot.material.color.set(line.stale?'#8794a6':line.color);
 dot.geometry.attributes.position.needsUpdate=a.needsUpdate=b.needsUpdate=plane.needsUpdate=true;
}
function fit(){
 if(!last)return;
 let l=Infinity,r=-Infinity,b=Infinity,t=-Infinity,height=0;
 for(const {points:p} of last.lines)for(let i=0;i<p.length;i+=4){
  if(mode)height=Math.max(height,Math.abs(p[i+2])/Math.cos(center[1]/deg));
  l=Math.min(l,p[i]);r=Math.max(r,p[i]);b=Math.min(b,p[i+1]);t=Math.max(t,p[i+1]);
 }
 if(!isFinite(l))return;
 const ppm=Math.min(host.clientWidth/Math.max(1,r-l),host.clientHeight/Math.max(1,t-b+2*height));
 const zoom=Math.max(3,Math.min(20,Math.log2(ppm*2*Math.PI*R/256)-(mode?1.15:.55)));
 map.setZoomAndCenter(zoom,ll((l+r)/2,(t+b)/2),true);
}
function update(data){
 const first=!map;
 if(first)init(...data.lines[0].points.subarray(0,2));
 if(mode!==data.three||building!==data.buildings){
  building=data.buildings;
  if(mode!==data.three){
   mode=data.three;map.setStatus({pitchEnable:mode,rotateEnable:mode});
   map.setPitch(mode?49:0,true);map.setRotation(mode?-24:0,true);
  }
  map.setFeatures(['bg','road','point',...(mode&&building?['building']:[])]);
 }
 if(night!==data.night){night=data.night;if(night||!first)map.setMapStyle('amap://styles/'+(night?'darkblue':'normal'))}
 for(const [id,obj] of objects)if(!data.lines.some(l=>l.id===id)){dispose(obj);objects.delete(id)}
 data.lines.forEach(l=>paint(l,data));
 last=data;
 if(first||data.fit)fit();
 else if(data.follow&&data.lines.length){
  const ends=data.lines.map(l=>l.points.slice(-4));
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
   if(d.fit)fit();
   if(d.zoom)map.setZoom(map.getZoom()+Math.log2(d.zoom),true);
   if(d.view!=null){map.setPitch([49,0,65,65][d.view],true);map.setRotation([-24,0,0,-90][d.view],true)}
  }
 }catch{notify('failed')}
});
notify(A?.Map?'ready':'failed');
