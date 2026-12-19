'use strict';
// 独立的回环源，远程地图脚本不在拥有 Electron 权限的主文档中运行。
const http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID}=require('node:crypto');
let pending;
async function start(){
 const file=process.env.PORTABLE_EXECUTABLE_DIR
   ? path.join(process.resourcesPath,'portable-amap.json')
   : path.join(process.env.LOCALAPPDATA,'WalkingJourneyPreview','amap.json');
 const cfg=JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''));
 if(![cfg.key,cfg.security].every(s=>/^[a-f0-9]{32}$/i.test(s)))return null;
 const prefix='/'+randomUUID()+'/';
 const assets=new Map([['view.js','renderer/map-frame.js'],['three.js','node_modules/three/build/three.module.min.js']]);
 let origin;
 const server=http.createServer(async(req,res)=>{
  const reject=n=>{res.writeHead(n);res.end()};
  if(req.method!=='GET'||'http://'+req.headers.host!==origin||!req.url.startsWith(prefix))return reject(403);
  res.setHeader('Referrer-Policy','same-origin');
  res.setHeader('Cache-Control','no-store');
  try{
   const u=new URL(req.url,origin);
   if(!u.pathname.startsWith(prefix))return reject(403);
   const name=u.pathname.slice(prefix.length);
   if(!name){
    res.setHeader('Content-Type','text/html; charset=utf-8');
    return res.end(`<!doctype html><meta charset="utf-8"><style>html,body,#map{margin:0;width:100%;height:100%;overflow:hidden}</style>
     <div id="map"></div><script>window._AMapSecurityConfig={serviceHost:location.href+'_AMapService'}</script>
     <script src="https://webapi.amap.com/maps?v=2.0&key=${cfg.key}"></script><script type="module" src="view.js"></script>`);
   }
   if(assets.has(name)){
    res.setHeader('Content-Type','text/javascript');
    return res.end(await fs.readFile(path.join(__dirname,'..',assets.get(name))));
   }
   if(!name.startsWith('_AMapService/')||req.headers['sec-fetch-site']!=='same-origin')return reject(403);
   const suffix=name.slice('_AMapService'.length);
   const domain=suffix.startsWith('/v4/map/styles')?'webapi.amap.com':suffix.startsWith('/v3/vectormap')?'fmap01.amap.com':'restapi.amap.com';
   const address=new URL('https://'+domain);
   address.pathname=suffix;address.search=u.search;address.searchParams.set('jscode',cfg.security);
   const result=await fetch(address,{redirect:'error',signal:AbortSignal.timeout(12000)});
   const data=Buffer.from(await result.arrayBuffer());
   if(data.includes(cfg.security))return reject(502);
   res.writeHead(result.status,{'Content-Type':result.headers.get('content-type')||'application/octet-stream'});
   res.end(data);
  }catch{reject(502)}
 });
 await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
 server.unref();
 origin='http://127.0.0.1:'+server.address().port;
 require('electron').app.once('will-quit',()=>server.close());
 return origin+prefix;
}
exports.endpoint=async()=>{
 pending??=start().catch(()=>null);
 const url=await pending;
 if(!url)pending=null;
 return url;
};
