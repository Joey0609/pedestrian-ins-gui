import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewWrites} from '../renderer/config-review.js';
import {createHealth} from '../renderer/device-health.js';
import {calibrationProfile} from '../renderer/calibration-panel.js';
import {packetSize} from '../renderer/packet-editor.js';

test('fresh replies are checked per target and writes never retry on a mismatch',async()=>{
 const sent=[],results={},calls=[];
 let listener;
 const finished=new Promise(resolve=>{
  reviewWrites({targets:['a','b','c'],keys:['tcp_freq','uuid'],expected:{tcp_freq:100,uuid:'lab'},
   writes:[{cmd:'set_transmit_settings'},{cmd:'setConnSettings'}],
   readDelays:[1,10],timeout:50,
   send(id,{cmd}){
    sent.push(cmd);
    if(cmd==='getSettings')listener(id,{tcp_freq:id==='b'?50:100});
    if(cmd==='getConnSettings'&&id!=='c')listener(id,{uuid:'lab'})
   },
   decode:msg=>msg,
   subscribe(fn){listener=fn;return ()=>{listener=null}},
   done(id,status,left){results[id]=status;calls.push(left);if(!left)resolve()}
  });
  listener('b',{tcp_freq:100,uuid:'lab'})
 });
 await finished;
 assert.deepEqual(results,{a:'回读一致',b:'回读不一致',c:'回读超时'});
 assert.deepEqual(calls,[2,1,0]);
 assert.equal(sent.filter(c=>c.startsWith('set')).length,6);assert.equal(listener,null)
});
test('device statistics separate decode errors, gaps and restart',()=>{
 const h=createHealth();
 h.observe('A',{timestamp:1000},0,200);h.observe('A',{timestamp:11000},10,200);
 h.observe('A',{},16,200);h.observe('B',{timestamp:1000},0,100);
 assert.equal(h.diagnostics('A').loss,50);assert.equal(h.diagnostics('A').max,10);
 assert.equal(h.diagnostics('A').bad,1);assert.equal(h.diagnostics('B').bad,0);
 h.disconnect('A');assert.equal(h.diagnostics('A').loss,null)
});
test('calibration validates per-axis bias, upper triangular matrix and conditioning',()=>{
 const m=()=>[[1,0,0],[0,1,0],[0,0,1]];
 const data={units_contract:{accel_unit:'m/s2',gyro_unit:'deg/s',mag_input_unit:'uT',mag_output_mode:'unit_sphere'},accel:{M_a:m(),b_a0:[0,0,0]},gyro:{b_g0:[0,0,0]},mag:{M_mag:m(),b_m:[0,0,0]}};
 assert.deepEqual(calibrationProfile(data),data);
 for(const [field,value] of [[data.accel.M_a[2],.01],[data.gyro.b_g0,201],[data.mag.b_m,-1e6]]){
  field[0]=value;assert.throws(()=>calibrationProfile(data));field[0]=0
 }
 data.mag.M_mag[2][2]=.001;assert.throws(()=>calibrationProfile(data))
});
test('packet total counts framing bytes once for each occupied row',()=>{
 assert.equal(packetSize([[0,1,2],[],[12],[],[]]),8+12+12+1+2*2)
})
