// 每个轨迹使用单调点号。缓存裁剪不改变保留点的编号，切换图层也不丢弃游标。
export class TrajectoryStream {
 constructor(){this.cursors=new Map()}
 clear(){this.cursors.clear()}
 packet(line){
  const {id,points,color,stale,primary,revision=0}=line;
  const first=points[0].index??0,end=first+points.length,prev=this.cursors.get(id);
  const tail=points.at(-1);
  const append=prev&&prev.revision===revision&&prev.end>first&&prev.end<=end&&points[prev.end-first-1]===prev.tail;
  const start=append?prev.end:first;
  const data=new Float64Array((end-start)*4);
  for(let i=start;i<end;i++){
   const p=points[i-first],j=4*(i-start);
   data[j]=p.geo.x;data[j+1]=p.geo.y;data[j+2]=p.z??0;data[j+3]=Number(!!p.gap);
  }
  this.cursors.set(id,{end,tail,revision});
  return {id,color,stale,primary,first,start,end,reset:!append,points:data,
   tag:line.tag??line.name,heading:tail.heading};
 }
}

// 合并一次刷新周期内的所有绘图请求。采集与录制不经过限帧器。
export function displayScheduler(draw,hz=30){
 let queued=false,last=-Infinity;
 function tick(t){
  if(t-last<1000/hz-.75){requestAnimationFrame(tick);return}
  queued=false;last=t;draw();
 }
 return ()=>{if(!queued){queued=true;requestAnimationFrame(tick)}};
}
