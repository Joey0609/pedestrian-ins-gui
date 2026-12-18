import test from 'node:test';
import assert from 'node:assert/strict';
import {gcj,startTrack,appendFrame,locationOf} from '../renderer/relay-track.js';
function frame(seq,x,y,locked=false){
 return {seq,receivedAt:seq*1000,imu:{x,y,locked,valid:true,northDeg:locked?90:0},
 rtk:{lat:39,lon:116,valid:true,fixed:true},gp21:{lat:40,lon:117,valid:true}};
}
test('定位可显示浮点解，初始化只接受固定解，恢复后保留原起点',()=>{
 const f=frame(1,1,2);
 f.rtk.fixed=false;
 assert.equal(locationOf(f),f.rtk);
 assert.equal(startTrack(f,'rtk'),null);
 f.rtk.valid=false;
 assert.equal(locationOf(f),f.gp21);
 const t=startTrack(f,'gp21');
 appendFrame(t,frame(2,1,3));
 assert.equal(t.origin,f.gp21);
 assert.equal(t.rtk.points.length,1);
 f.gp21.valid=false;
 assert.equal(locationOf(f),null);
 assert.equal(startTrack(f,'gp21'),null);
});
test('非零起点锁锚旋转一次，后续中继 ENU 不重复旋转',()=>{
 const t=startTrack(frame(0,10,5),'rtk');
 appendFrame(t,frame(1,12,5));
 appendFrame(t,frame(2,-5,13,true));
 appendFrame(t,frame(3,-5,14,true));
 for(const [i,p] of t.imu.points.entries()){
  assert.ok(Math.abs(p.x)<1e-8);
  assert.ok(Math.abs(p.y-[0,2,3,4][i])<1e-8);
 }
 assert.ok(Math.abs(t.imu.meters-4)<1e-8);
 assert.ok(t.imu.points[1].geo.y>t.imu.points[0].geo.y);
});
test('无地理起点不生成经纬度，丢帧不跨段累计里程',()=>{
 const t=startTrack(frame(1,5,6),'local');
 appendFrame(t,frame(3,20,30));
 assert.equal(t.imu.points[1].geo,null);
 assert.equal(t.imu.meters,0);
 assert.equal(t.rtk.points.length+t.gp21.points.length,0);
});
test('固定解恢复不连接失锁前的点',()=>{
 const t=startTrack(frame(1,1,2),'rtk'),f=frame(2,2,3);
 f.rtk.fixed=false;appendFrame(t,f);appendFrame(t,frame(3,3,4));
 assert.equal(t.rtk.points.length,2);
 assert.equal(t.rtk.points[1].gap,true);
});
test('境外保持 WGS84，国内应用偏移',()=>{
 const p={lat:37,lon:-120};assert.deepEqual(gcj(p),p);
 const q=gcj({lat:39.9084,lon:116.3974});
 assert.ok(Math.abs(q.lat-39.9098)<.0001&&Math.abs(q.lon-116.40364)<.0001);
});

import {Timeline} from '../renderer/relay-playback.js';
test('多终端回放与回拖不会提前应用锁锚方向或保留未来帧',()=>{
 const rows=[frame(0,10,5),frame(1,12,5),frame(2,-5,13,true)].map((f,i)=>({
  at:i*1000,port:'COM1',frame:{...f,rac:2,imu:{...f.imu,ageMs:0}}
 }));
 rows.push({...rows[2],port:'COM2',at:6000});
 const t=new Timeline(rows);
 t.seek(6000);
 assert.equal(t.devices.size,2);
 const d=t.devices.get('COM1/2');
 assert.equal(d.frame.imu.valid,false);
 assert.ok(Math.abs(d.track.imu.points[1].y-2)<1e-8);
 t.seek(1100);assert.equal(t.devices.size,1);
 assert.equal(t.devices.get('COM1/2').track.imu.points[1].x,2);
});

import {visiblePoints} from '../renderer/relay-track.js';
test('批内弯曲里程、平滑显示、锁锚与保活',()=>{
 const f={...frame(1,1,1),version:2,points:[{x:0,y:0},{x:1,y:0},{x:1,y:1}]};
 f.imu.ageMs=60;
 const t=startTrack(f,'rtk',true);
 assert.equal(t.imu.meters,2);
 assert.equal(t.imu.points.at(-1).time,940);
 assert.equal(visiblePoints(t.imu.points,840).length,2);
 assert.equal(startTrack(f,'rtk').imu.points.length,1);
 appendFrame(t,{...f,seq:2,receivedAt:2000,hold:true,points:[]});
 assert.equal(t.imu.points.length,3);assert.equal(t.rtk.points.length,2);
 appendFrame(t,{...frame(3,-1,2,true),version:2,imu:{...frame(3,-1,2,true).imu,ageMs:60},points:[{x:-1,y:2},{x:-1,y:3}]});
 assert.equal(t.imu.points.length,5);assert.ok(Math.abs(t.imu.meters-4)<1e-8);
 assert.equal(t.imu.points.at(-1).y,3);
});
