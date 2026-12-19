import test from 'node:test';
import assert from 'node:assert/strict';
import {TrajectoryStream,displayScheduler} from '../renderer/trajectory-stream.js';
import {startTrack,appendFrame} from '../renderer/relay-track.js';
import {Timeline} from '../renderer/relay-playback.js';

function frame(seq,locked=false){
 return {seq,receivedAt:seq*1000,rac:42,imu:{valid:true,x:seq,y:0,z:seq/10,locked,northDeg:90},
  rtk:{lat:39,lon:116,fixed:true,valid:true},gp21:{valid:false}};
}
test('惯导增量只发送新点，保活、显隐、主线切换不重传，锁锚只重绘惯导',()=>{
 const stream=new TrajectoryStream(),track=startTrack(frame(0),'rtk');
 const imu=()=>stream.packet({id:'imu',...track.imu});
 const rtk=()=>stream.packet({id:'rtk',...track.rtk});
 assert.equal(imu().points.length,4);rtk();
 appendFrame(track,frame(1));
 assert.equal(imu().points.length,4);rtk();
 appendFrame(track,{...frame(2),hold:true});
 assert.equal(imu().points.length,0);rtk();
 assert.equal(stream.packet({id:'imu',primary:true,...track.imu}).points.length,0);
 appendFrame(track,frame(3,true));
 const packet=imu();
 assert.equal(packet.reset,true);
 assert.equal(packet.points.length,12);
 assert.equal(rtk().points.length,4);
 appendFrame(track,frame(4,true));
 assert.equal(imu().points.length,4);
 assert.equal(track.imu.points[1].z,.1);
});
test('六万点窗口淘汰旧点后仍按点号追加，回拖、重新建轨可替换历史',()=>{
 const stream=new TrajectoryStream(),points=Array.from({length:60000},(_,index)=>({index,geo:{x:index,y:-index}}));
 const send=()=>stream.packet({id:'A',points});
 const initial=send();assert.equal(initial.points.byteLength,1920000);
 points.splice(0,5000);points.push({index:60000,geo:{x:60000,y:0}});
 const next=send();assert.equal(next.reset,false);assert.equal(next.first,5000);
 assert.equal(next.start,60000);assert.equal(next.points.byteLength,32);
 points.length=20;
 assert.equal(send().reset,true);
 points[19]={...points[19]};
 assert.equal(send().reset,true);
 assert.equal(send().points.byteLength,0);
});
test('全程包围盒不影响回放当前时间和位置，无地理起点保持局部坐标',()=>{
 const rows=[0,1,2,3].map(at=>({frame:frame(at),port:'P',at:at*1000,source:'local'}));
 const time=new Timeline(rows);
 const {metric,geo}=time.bounds('P/42',new Set(['imu']),false);
 assert.equal(geo,null);assert.ok(metric.hi[0]>=3);
 assert.equal(time.devices.get('P/42').track.imu.points.length,1);
 assert.equal(time.time,0);
});
test('绘图调度合并高频请求并保留最后一次更新',()=>{
 const queue=[],frames=[];
 const old=globalThis.requestAnimationFrame;
 globalThis.requestAnimationFrame=fn=>queue.push(fn);
 try{
  const request=displayScheduler(()=>frames.push(true),30);
  for(let i=0;i<200;i++)request();
  assert.equal(queue.length,1);queue.shift()(0);
  request();queue.shift()(10);request();queue.shift()(17);
  assert.equal(queue.length,1);queue.shift()(34);
  assert.equal(frames.length,2);assert.equal(queue.length,0);
 }finally{globalThis.requestAnimationFrame=old}
});
