const test=require('node:test');
const assert=require('node:assert/strict');
const Order=require('../src/practice-order.js');
const candidates=Array.from({length:12},(_,id)=>({id,word:'word'+id}));
const low=()=>0, high=n=>n-1;

test('misses return after either one or two other questions and confirmations wait longer',()=>{
 for(const [draw,gap] of [[low,1],[high,2]]){
  const o=Order.create();Order.answer(o,0,true,true,draw);
  let seen=[];
  while(seen.length<5){const id=Order.pick(o,candidates,'word'+(seen.at(-1)??0),draw);seen.push(id);if(id===0)break;Order.answer(o,id,false,false,draw);}
  assert.equal(seen.indexOf(0),gap);
  Order.answer(o,0,true,false,draw);
  const start=o.turn;seen=[];
  while(seen.length<8){const id=Order.pick(o,candidates,'word'+(seen.at(-1)??0),draw);seen.push(id);if(id===0)break;Order.answer(o,id,false,false,draw);}
  assert.equal(o.turn-start,draw===low?3:5,JSON.stringify(seen));
 }
});

test('free slots rotate through waiting words without fixed pairs',()=>{
 const o=Order.create(),seen=[];
 for(let i=0;i<candidates.length;i++){const id=Order.pick(o,candidates,'word'+seen.at(-1),high);seen.push(id);Order.answer(o,id,false,false,high);}
 assert.equal(new Set(seen).size,candidates.length);
 assert.notDeepEqual(Order.shuffle(candidates,low),Order.shuffle(candidates,high));
});

test('saved order is stable and malformed scheduling state is rejected',()=>{
 const o=Order.create();Order.pick(o,candidates,null,high);Order.answer(o,0,true,true,low);
 const resumed=JSON.parse(JSON.stringify(o));assert(Order.valid(resumed));
 assert.equal(Order.pick(o,candidates,'word0',high),Order.pick(resumed,candidates,'word0',high));
 resumed.pending[0].early=-1;assert.equal(Order.valid(resumed),false);
});

test('one/two-word endings shorten confirmation spacing without fillers',()=>{
 for(const count of [1,2]){const o=Order.create();Order.answer(o,0,true,false,high);const eligible=candidates.slice(0,count);
  const next=Order.pick(o,eligible,'word0',high);assert.equal(next,count===1?0:1);
 }
});

test('urgent retries beat confirmations; a new failure replaces the old confirmation',()=>{
 const o=Order.create();Order.answer(o,0,true,false,high);Order.answer(o,1,true,true,low);
 Order.answer(o,2,false,false,low);
 assert.equal(Order.pick(o,candidates,'word2',high),1);
 Order.answer(o,1,true,false,high);
 assert.equal(o.pending.filter(p=>p.id===1).length,1);
 Order.answer(o,1,true,true,low);
 assert.equal(o.pending.filter(p=>p.id===1).length,1);
 assert.equal(o.pending.find(p=>p.id===1).early,o.turn+1);
 assert.equal(o.pending.find(p=>p.id===1).miss,true);
});

test('resume migration keeps only the latest result and prioritizes recent failures',()=>{
 const o=Order.restore([{id:0,word:'word0',miss:true},{id:1,word:'word1',miss:true},{id:0,word:'word0',miss:true}], [0,1,2]);
 assert(Order.valid(o));assert.equal(o.pending.length,2);
 assert.equal(Order.pick(o,candidates,'word0',high),2);
 Order.answer(o,2,false,false,low);
 assert.equal(Order.pick(o,candidates,'word2',high),0);
});

test('failures on several words keep every retry inside its deadline',()=>{
 for(let seed=1;seed<=30;seed++){
  let value=seed;
  const random=n=>{value=(Math.imul(value,1664525)+1013904223)>>>0;return value%n;};
  const o=Order.create(),last=new Map();let previous=null;
  for(let i=0;i<180;i++){
   const id=Order.pick(o,candidates,previous,random);
   if(last.has(id))assert(i-last.get(id)>=2 && i-last.get(id)<=3,`seed ${seed}, id ${id}, gap ${i-last.get(id)}`);
   assert.notEqual(previous,'word'+id);last.set(id,i);previous='word'+id;
   Order.answer(o,id,true,true,random);
  }
 }
});
