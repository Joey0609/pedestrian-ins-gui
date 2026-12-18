import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
async function load(name){
 const file=await readFile(new URL('../renderer/'+name+'.js',import.meta.url),'utf8');
 return import('data:text/javascript;base64,'+Buffer.from(file).toString('base64'));
}
test('automatic layout scales from one to sixteen and adapts to aspect ratio',async()=>{
 const {autoColumns}=await load('card-layout');
 assert.deepEqual(Array.from({length:16},(_,i)=>autoColumns(i+1,1880,886,15)),[1,2,3,2,3,3,4,4,3,4,4,4,4,4,4,4]);
 assert.equal(autoColumns(4,2520,706,15),4);
 assert.equal(autoColumns(3,796,830,15),2);
});
test('reset waits for matching frame, isolates targets, and blocks during recording',async()=>{
 const {createNavigationReset}=await load('navigation-reset');
 const commands=[],changes=[];
 const attitude={targets:()=>[{ip:'A'},{ip:'B'}],online:new Map([['A',true],['B',true]]),samples:new Map(['A','B'].map((name,i)=>[name,{name,ins_enabled:true,ahrs_fusion_mode:i}]))};
 let recording=false;
 const reset=createNavigationReset({attitude,showNotification:()=>{},dialogs:{showConfirmation:(title,msg,action,done)=>done(true)},recording:{isRecording:()=>recording},tracks:{resetOrigin:(...v)=>changes.push(v),setToe:()=>{}},electronAPI:{sendWSCommand:p=>commands.push(p)}});
 reset.request(false);
 try{
  const [a,b]=commands.map(x=>x.cmd);
  assert.notEqual(a.id,b.id);
  assert.equal(a.cmd,'resetNavigation');
  reset.accept('A',{ts:6,id:a.id,frame_us:0,ins:true});
  reset.accept('A',{ts:6,id:b.id,frame_us:20,ins:true});
  assert.deepEqual(changes,[]);
  reset.accept('A',{ts:6,id:a.id,frame_us:20,ins:true});
  assert.deepEqual(changes,[['A',false]]);
  assert.equal(reset.accept('A',{timestamp:19}),false);
  assert.equal(reset.accept('A',{timestamp:21}),true);
  assert.equal(reset.accept('B',{timestamp:21}),false);
  recording=true;reset.request(true,'A');assert.equal(commands.length,2);
  recording=false;reset.request(true,'A');assert.equal(commands.at(-1).cmd.position_only,true);
 }finally{reset.disconnect('A');reset.disconnect('B')}
});
