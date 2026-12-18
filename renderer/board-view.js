import {PCB_MODEL,HOUSING_MODEL} from './board-mesh.js';
let geometry;
export const models=[], online=new Map(), samples=new Map();
export {attitude,startMotion,replayMotion,transitions};
function getGeometry(){
 if(geometry)return geometry;
 const convert=(mesh)=>{const p=new Float32Array(mesh.faces.length*9),n=new Float32Array(p.length),c=new Float32Array(p.length);let offset=0;
  for(let i=0;i<mesh.faces.length;i++){const f=mesh.faces[i],a=mesh.vertices[f[0]],b=mesh.vertices[f[1]],d=mesh.vertices[f[2]],u=b.map((v,j)=>v-a[j]),v=d.map((x,j)=>x-a[j]);let norm=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];const len=Math.hypot(...norm)||1;norm=norm.map(x=>x/len);const rgb=mesh.color||mesh.materials[mesh.materialIds[i]];for(const index of f){p.set(mesh.vertices[index],offset);n.set(norm,offset);c.set(rgb,offset);offset+=3;}}
  return {p,n,c,count:mesh.faces.length*3};};
 return geometry={pcb:convert(PCB_MODEL),shell:HOUSING_MODEL.map(convert)};
}
// C3b：转正、立起、开盖，再沿原路回到首页姿态。时间单位为毫秒。
function connectionPose(ms){
 const ease=(a,b)=>{const f=Math.min(1,Math.max(0,(ms-a)/(b-a)));return f*f*(3-2*f)};
 const turn=ease(0,310)-ease(1060,1550);
 const stand=ease(230,665)-ease(1010,1440);
 const opening=ease(520,800)-ease(1010,1510);
 return {
   yaw:-.48*(1-turn),tilt:.72+(Math.PI/12-.72)*stand,
   lift:.76*opening, frost:1-ease(360,810), opening,
   scale:.782-.045*stand-.14*opening,shift:.072*opening-.036*stand
 };
}
function hardwareRenderer(canvas,phone){
 const gl=canvas.getContext('webgl',{alpha:true,antialias:true,preserveDrawingBuffer:true});if(!gl)return null;
 const vertex=`attribute vec3 a_pos,a_normal,a_color;
 uniform float u_lift,u_shift;uniform mat3 u_rot;uniform vec2 u_scale;
 varying vec3 normal,base,pos,obj;
 void main(){
   obj=a_pos;pos=u_rot*(a_pos+vec3(0.,0.,u_lift)); normal=u_rot*a_normal; base=a_color;
   float k=4./(4.-pos.z);
   gl_Position=vec4(pos.xy*u_scale*k-vec2(0.,u_shift),-pos.z*.15,1.);
 }`;
 const fragment=`precision highp float;uniform sampler2D board;uniform vec2 res;
 varying vec3 normal,base,pos,obj;
 uniform float u_alpha,u_tint,u_frost,u_open;
 void main(){
   vec3 view=normalize(vec3(0.,0.,4.)-pos);
   vec3 n=normalize(normal);
   if(dot(n,view)<0.) n=-n;
   vec3 key=normalize(vec3(-.48,.72,.65));
   vec3 r=reflect(-view,n);
   float edge=pow(1.-clamp(dot(n,view),0.,1.),3.);
   float soft=max(0.,dot(key,n));
   float strip=exp(-18.*pow(abs(r.x+.36+.25*r.y),2.));
   float rim=exp(-45.*pow(abs(r.x-.68),2.));
   float high=pow(max(0.,dot(r,key)),14.);
   if(u_alpha>.99){
     float metal=smoothstep(.32,.8,max(base.r,base.g));
     vec3 col=base*(.43+.60*soft+.09*n.y)+vec3(.012,.019,.029);
     col+=vec3(.87,.94,1.)*(.08+.32*metal)*(.42*strip+.5*rim+.9*high+.4*edge);
     // ESP 屏蔽罩和 Type-C 外壳使用平滑金属，保留环境反射。
     bool smoothMetal=(obj.x>-.09 && obj.y>-.06 && obj.y<.65) ||
                      (obj.x>-.59 && obj.x<-.11 && obj.y<-.42);
     float grain=smoothMetal ? 0. : fract(sin(dot(floor(obj.xy*vec2(42.,840.)),vec2(4.32,38.11)))*7382.31)-.5;
     float satin=exp(-12.*pow(abs(r.x+.19+.36*r.y),2.));
     col+=metal*(vec3(.89,.95,1.)*(.19*satin+.34*pow(high,3.)+.095*rim+.14*edge)+grain*.104-.058);
     gl_FragColor=vec4(col,1.);
   }else{
     float gloss=.17*strip+.33*rim+.42*high;
     vec3 smoke=mix(vec3(.095,.14,.19),vec3(.32,.42,.54),u_tint);
     vec3 glass=smoke*(.49+.62*soft)+vec3(.86,.94,1.)*(gloss+.45*edge);
     vec3 matte=mix(vec3(.35,.42,.50),vec3(.22,.275,.36),u_tint)*(.60+.55*soft)+vec3(.15,.16,.17)*(edge+gloss);
     vec3 rgb=mix(glass,matte,u_frost);
     float opacity=mix(u_alpha*(.78+.65*edge+gloss),.86,u_frost);
     if(u_alpha>.25){
       float side=1.-smoothstep(.25,.67,soft);
       rgb+=u_open*(vec3(.12,.21,.32)*(.3+side)+vec3(.18,.21,.25)*edge);
       opacity=mix(opacity,.12+.42*side+.27*edge,u_open);
     }
     vec2 uv=gl_FragCoord.xy/res;
     vec4 behind=texture2D(board,uv+refract(-view,n,.68).xy*(.008+.019*edge));
     float border=smoothstep(.06,.82,edge);
     rgb=mix(rgb,behind.rgb,.38*behind.a*(1.-u_frost)*(1.-u_open));
     rgb+=vec3(.68,.86,1.)*(.22*border+.09*rim+.055*strip);
     gl_FragColor=vec4(rgb,min(.94,opacity+.09*border));
   }
 }`;
 function shader(type,source){const sh=gl.createShader(type);gl.shaderSource(sh,source);gl.compileShader(sh);if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));return sh;}
 const program=gl.createProgram();gl.attachShader(program,shader(gl.VERTEX_SHADER,vertex));gl.attachShader(program,shader(gl.FRAGMENT_SHADER,fragment));gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));gl.useProgram(program);
 const upload=g=>({...g,buffers:[g.p,g.n,g.c].map(values=>{const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,values,gl.STATIC_DRAW);return b;})});
 const geometry=getGeometry(),pcb=upload(geometry.pcb),shell=geometry.shell.map(upload),locations=['a_pos','a_normal','a_color'].map(n=>gl.getAttribLocation(program,n));
 const bind=g=>g.buffers.forEach((b,i)=>{gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.enableVertexAttribArray(locations[i]);gl.vertexAttribPointer(locations[i],3,gl.FLOAT,false,0,0);});
 const u=Object.fromEntries(['lift','shift','frost','open','scale','rot','alpha','tint'].map(n=>[n,gl.getUniformLocation(program,'u_'+n)]));

 const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
 for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);
 gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
 return {gl,render(ms,pose){
   const {yaw,tilt,lift,opening,frost,scale,shift}=pose||connectionPose(ms);
   const dpr=Math.min(devicePixelRatio||1,2.5),w=Math.round(canvas.clientWidth*dpr),h=Math.round(canvas.clientHeight*dpr);
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
   gl.uniform1f(u.lift,0);gl.uniform1f(u.shift,shift);
   gl.uniform1f(u.frost,frost);gl.uniform1f(u.open,opening);
   gl.viewport(0,0,canvas.width,canvas.height);gl.clearColor(0,0,0,0);gl.depthMask(true);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  const cy=Math.cos(yaw),sy=Math.sin(yaw),ct=Math.cos(tilt),st=Math.sin(tilt);gl.uniformMatrix3fv(u.rot,false,pose?.matrix||new Float32Array([cy,ct*sy,-st*sy,-sy,ct*cy,-st*cy,0,st,ct]));gl.uniform2f(u.scale,scale*canvas.height/canvas.width,scale);
  bind(pcb);gl.uniform1f(u.alpha,1);gl.uniform1f(u.tint,1);gl.drawArrays(gl.TRIANGLES,0,pcb.count);
  gl.copyTexImage2D(gl.TEXTURE_2D,0,gl.RGBA,0,0,w,h,0);
  gl.uniform2f(gl.getUniformLocation(program,'res'),w,h);
  gl.enable(gl.BLEND);gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);gl.enable(gl.CULL_FACE);
  // 背面先绘制，再绘制正面，避免透明壳体把内部 PCB 深度写掉。
  const dark=document.documentElement.dataset.theme==='dark';gl.uniform1f(u.tint,dark?1:0);
  for(const side of[gl.FRONT,gl.BACK]){gl.cullFace(side);shell.forEach((g,i)=>{bind(g);gl.uniform1f(u.lift,i===1?lift:0);gl.uniform1f(u.alpha,i===0?.22:.29);gl.drawArrays(gl.TRIANGLES,0,g.count);});}
  gl.depthMask(true);gl.disable(gl.CULL_FACE);
 }};
}

const transitions=new Map(),reduceMotion=matchMedia('(prefers-reduced-motion: reduce)');
let motionFrame=0;
function startMotion(i,kind){
 if(reduceMotion.matches&&kind!=='cycle'){transitions.delete(i);return}
 const previous=transitions.get(i);
 transitions.set(i,{kind,time:0,from:previous?.current||connectionPose(kind==='connect'?0:1550)});
 if(!motionFrame)motionFrame=requestAnimationFrame(stepMotion)
}
function stepMotion(now){
 motionFrame=0;
 for(const [i,m] of transitions){
   const target=models.find(v=>v.i===i);
   if(!target){transitions.delete(i);continue}
   m.time+=Math.max(0,Math.min(80,now-(m.last??now)));m.last=now;
   const end=m.kind==='cycle'?2370:m.kind==='connect'?2070:520;
   if(m.time>=end)transitions.delete(i);
   target.draw(samples.get(i)?.angles || [0,0,0])
 }
 if(transitions.size)motionFrame=requestAnimationFrame(stepMotion)
}
function replayMotion(){
 for(const {i} of models)if(online.get(i))startMotion(i,'cycle')
}
function linkPose(i){
 const m=transitions.get(i);
 if(!m)return {pose:connectionPose(online.get(i)?1550:0),phase:online.get(i)?'online':'offline',fade:online.get(i)?0:1};
 const out=m.kind==='disconnect'||m.kind==='cycle'&&m.time<520;
 const delay=m.kind==='cycle'?820:520;
 const pose=connectionPose(out?0:Math.max(0,m.time-delay));
 if(m.kind==='connect'&&m.time<delay){
  const f=m.time/delay,ease=f*f*(3-2*f);
  for(const key in pose)pose[key]=m.from[key]+(pose[key]-m.from[key])*ease
 }
 let fade=0;
 if(out){
  const f=Math.min(1,m.time/520);fade=f*f*(3-2*f);
  for(const key in pose)pose[key]=m.from[key]+(pose[key]-m.from[key])*fade
 }
 m.current=pose;
 return {pose,phase:out?'offline':'waiting',fade}
}
function attitude(c,p){
 const led=document.createElement('span');led.className='pcb-led';c.after(led);

 let renderer,drag,x=0,y=0,angles=[0,0,0],fallback;
 function draw(a){
  angles=a;if(c.offscreen||!c.clientWidth)return;
  if(!renderer&&!fallback){try{renderer=hardwareRenderer(c,p)}catch{}if(!renderer)fallback=c.getContext('2d')}
  const {pose,phase,fade}=linkPose(c.dataset.model);
  const live=pose.yaw/-.48, size=pose.scale*(c.id==='detailModel' ? .56 : .68)/.782;
  c.style.filter=fade?'saturate('+(1-.47*fade)+')':'';
  const [r,t,z]=a.map(v=>v*Math.PI/180*live),C=Math.cos,S=Math.sin;
  const rot=(a,i,j,k)=>[i,C(a)*j+S(a)*k,-S(a)*j+C(a)*k];
  const Z=([i,j,k],a)=>[C(a)*i-S(a)*j,S(a)*i+C(a)*j,k];
  const transform=([i,j,k])=>{const [u,v,w]=rot(-r,i,j,k);return rot(pose.tilt+(.03+y)*live,...Z([u*C(t)+w*S(t),v,-u*S(t)+w*C(t)],z+(x-1.22)*live))};
  let matrix=[[1,0,0],[0,1,0],[0,0,1]].flatMap(transform);
  if(renderer){
   renderer.render(1550,{...pose,matrix,scale:size});
   const [u,v,w]=transform([-.555,.6987,-.03674]),k=size*4/(4-w);
   led.style.left=(50+50*k*u*c.clientHeight/c.clientWidth)+'%';
   led.style.top=(50+50*(pose.shift-k*v))+'%';
   led.style.visibility=matrix[8]>0?'visible':'hidden';
   if(led.dataset.phase!==phase)led.dataset.phase=phase;
  }
  else if(fallback){
    let g=fallback;c.width=c.clientWidth*2;c.height=c.clientHeight*2;g.translate(c.width/2,c.height/2);g.scale(c.height*.34,-c.height*.34);
    let pts=[-1,1].flatMap(h=>[[-.73,-.84],[.73,-.84],[.73,.84],[-.73,.84]].map(([i,j])=>transform([i,j,h*.19])));
    [[0,1,2,3],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]].map(ids=>ids.map(i=>pts[i])).sort((a,b)=>a[0][2]+a[2][2]-b[0][2]-b[2][2]).forEach(f=>{g.beginPath();f.forEach(v=>g.lineTo(v[0],v[1]));g.closePath();g.fillStyle='#557396bb';g.fill();g.strokeStyle='#91b6dc';g.lineWidth=.009;g.stroke()})
  }
 }
 c.onpointerdown=e=>{c.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,x,y]};
 c.onpointermove=e=>{if(c.hasPointerCapture(e.pointerId)){x=drag[2]+.01*(e.clientX-drag[0]);y=drag[3]+.01*(e.clientY-drag[1]);draw(angles)}};
 c._dispose=()=>renderer?.gl.getExtension('WEBGL_lose_context')?.loseContext();
 draw.reset=()=>{x=y=0;draw(angles)};draw.set=v=>{[x,y]=v;draw(angles)};draw.get=()=>[x,y];return draw
}


