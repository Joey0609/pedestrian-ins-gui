import test from 'node:test';
import assert from 'node:assert/strict';
import {sensorState,summary,guidance} from '../renderer/relay-status.js';

const d={id:'COM12/1',path:'COM12',rate:1,pointRate:9.8,count:99,lost:1};
const f={phone:true,batteryMv:3957,imu:{ageMs:42,valid:true,locked:true},
 rtk:{ageMs:60,valid:true,fixName:'FLOAT',fixed:false},gp21:{ageMs:null,valid:false}};
const hint=(rows,ports=['COM12'],hasPoints=false)=>guidance(rows,ports,false,0,false,hasPoints);

test('LoRa 在线、定位解状态、缓存保活与传感器龄期相互独立',()=>{
 assert.equal(summary([{d,f}],['COM12'],false).tone,'ok');
 assert.deepEqual(sensorState(f,'rtk'),['warn','FLOAT','0.1 s']);
 assert.equal(sensorState({...f,hold:true},'imu')[1],'缓存保活');
 assert.equal(sensorState({...f,imu:{ageMs:3001}},'imu')[1],'已过期');
 assert.equal(sensorState(f,'gp21')[1],'未接收');
 assert.equal(sensorState(null,'imu')[1],'断流');
});
test('多终端按在线帧率合计，保留断流终端的累计缺帧数',()=>{
 const result=summary([{d,f},{d:{...d,path:'COM13',rate:2},f},{d,f:null}],['COM12','COM13'],false);
 assert.deepEqual(result.fields,['LoRa 2 个接收机','2/3 在线','合计 3.00 Hz','缺帧 1.00%']);
 assert.equal(result.tone,'warn');
 assert.equal(summary([{d,f:null}],[],false).fields.at(-1),'— V');
});
test('空白提示区分未接入、监听、手机离线、未定位、已隐藏和断流',()=>{
 assert.match(hint([],[]),/扫描串口/);
 assert.match(hint([]),/监听/);
 const empty={imu:{},rtk:{},gp21:{}};
 assert.match(hint([{d,f:empty}]),/手机连接/);
 assert.match(hint([{d,f:{...empty,phone:true}}]),/有效惯导/);
 assert.match(hint([{d,f:{...f,rtk:{}}}]),/局部坐标/);
 assert.match(hint([{d,f}]),/开始绘制/);
 assert.match(hint([{d:{...d,track:{}},f}]),/已有轨迹/);
 assert.match(hint([{d,f:null}],[],true),/保留/);
 assert.equal(hint([{d,f}],[],true),'');
});
import {anchorTransition} from '../renderer/relay-status.js';
test('磁锁锚独立于惯导有效性，角度保留符号，过期或手机离线时清空',()=>{
 const locked={...f,imu:{...f.imu,northDeg:32.6}};
 assert.deepEqual(sensorState(locked,'anchor'),['ok','已锁定','+32.6°']);
 assert.equal(sensorState({...locked,imu:{...locked.imu,northDeg:-45}},'anchor')[2],'-45.0°');
 assert.equal(sensorState({...locked,imu:{...locked.imu,locked:false}},'anchor')[1],'未锁定');
 assert.equal(sensorState(locked,'imu')[1],'数据有效');
 for(const frame of [null,{...locked,phone:false},{...locked,imu:{...locked.imu,ageMs:3001}},f]){
  assert.deepEqual(sensorState(frame,'anchor'),['idle','未知','—']);
 }
});
test('仅连续有效未锁定到已锁定触发一次，排除首帧、重复、回拖、保活、断流',()=>{
 const a={...f,seq:65535,receivedAt:0,imu:{...f.imu,locked:false}};
 const b={...f,seq:0,receivedAt:1000,imu:{...f.imu,northDeg:0}};
 assert.ok(anchorTransition(a,b));
 for(const prev of [undefined,null,b,{...a,receivedAt:2000},{...a,phone:false},{...a,seq:22}])assert.equal(anchorTransition(prev,b),false);
 for(const delta of [{hold:true},{receivedAt:5000},{initial:true},{phone:false}])assert.equal(anchorTransition(a,{...b,...delta}),false);
});
