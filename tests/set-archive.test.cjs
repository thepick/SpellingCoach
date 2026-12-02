const test = require('node:test');
const assert = require('node:assert/strict');
const SetArchive = require('../src/set-archive.js');

const hash='a'.repeat(64);
const image={id:hash,hash,type:'image/png',width:32,height:32,size:128};
const audio={listId:'local-1',word:'moon',skill:'spelling',text:'Moon. The moon is bright. Moon.',path:'audio/moon.wav',hash,size:100};
const manifest=()=>({kind:'wordlab-media',v:2,sets:[{listId:'local-1',packId:'pack-1',name:'Week 1',terms:true,words:['moon','star']}],assets:{[hash]:'images/moon.png'},images:[{listId:'local-1',word:'moon',image}],audio:[audio],missingAudio:[]});

test('validate returns a canonical detached manifest and accepts shared image assets',()=>{
 const input=manifest();input.sets[0].words[0]='  Moon  ';input.audio[0].word=' MOON ';
 input.images.push({listId:'local-1',word:'star',image:{...image}});
 const result=SetArchive.validate(input);
 assert.equal(result.sets[0].words[0],'Moon');assert.equal(result.audio[0].word,'MOON');
 assert.notEqual(result.sets,input.sets);assert.notEqual(result.assets,input.assets);
 assert.equal(result.images.length,2);assert.deepEqual(result,JSON.parse(JSON.stringify(result)));
});

test('identity normalizes the word with NFC, trim, lowercase, and collapsed whitespace',()=>{
 assert.equal(SetArchive.identity({listId:'x',word:'  CA\u0301T   nap ',skill:'study',text:'same'}),JSON.stringify(['x','cát nap','study','same']));
});

test('rejects unknown keys, duplicate set IDs, words, image and audio associations',()=>{
 for (const mutate of [
  m=>m.extra=true,
  m=>m.sets[0].extra=true,
  m=>m.audio[0].extra=true,
  m=>m.missingAudio.push({listId:'local-1',word:'absent',skill:'study',text:'Prompt'}),
  m=>m.sets[0].words.push(' MOON '),
  m=>m.sets.push({...m.sets[0],packId:'pack-2'}),
  m=>m.images.push({...m.images[0]}),
  m=>m.audio.push({...m.audio[0],path:'audio/other.wav'}),
  m=>m.missingAudio.push({listId:'local-1',word:'moon',skill:'spelling',text:audio.text})
 ]) {const m=manifest();mutate(m);assert.throws(()=>SetArchive.validate(m));}
});

test('rejects malformed media paths and collisions',()=>{
 for (const path of ['/images/a.png','images/../a.png','images//a.png','images\\a.png','images/C:/a.png','images/a?.png','images/CON.png','images/a.']) {
  const m=manifest();m.assets[hash]=path;assert.throws(()=>SetArchive.validate(m),/path/);
 }
 const m=manifest();m.audio[0].path='images/moon.png';assert.throws(()=>SetArchive.validate(m));
 const duplicate=manifest();duplicate.assets.b='images/MOON.png';assert.throws(()=>SetArchive.validate(duplicate),/Duplicate/);
});

test('validates image metadata and requires matching assets and declared words',()=>{
 for (const mutate of [
  m=>m.images[0].image={...image,size:0},
  m=>m.images[0].image={...image,id:'b'.repeat(64)},
  m=>m.images[0].word='missing',
  m=>m.images[0].listId='missing',
  m=>delete m.assets[hash]
 ]) {const m=manifest();mutate(m);assert.throws(()=>SetArchive.validate(m));}
});

test('enforces descriptor bounds and audio byte limits',()=>{
 for (const mutate of [
  m=>m.sets[0].words=[],m=>m.sets[0].words=Array(201).fill('word'),
  m=>m.sets=Array(2001).fill(m.sets[0]),m=>m.assets=Object.fromEntries(Array.from({length:2001},(_,i)=>['id'+i,'images/'+i+'.png'])),
  m=>m.images=Array(2001).fill(m.images[0]),
  m=>m.audio=Array(4001).fill(m.audio[0]),m=>m.missingAudio=Array(4001).fill({listId:'local-1',word:'moon',skill:'study',text:'x'}),
  m=>m.audio[0].size=2*1024*1024+1,
  m=>m.audio=Array.from({length:51},(_,i)=>({...m.audio[0],skill:['spelling','vocabulary','study'][i%3],text:'Prompt '+i,path:'audio/'+i+'.wav',size:2*1024*1024}))
 ]) {const m=manifest();mutate(m);assert.throws(()=>SetArchive.validate(m));}
});

test('projects terms and images without changing the pack',()=>{
 const row={word:'moon',vocabulary:{definition:'A natural satellite.'},spelling:{sentence:'The moon is bright.'},image:{...image},promptType:'definition',id:'row1'};
 const audioOnly={kind:'spellingcoach-pack',v:2,id:'pack',version:1,name:'Pack',words:[row]};
 const original=JSON.stringify(audioOnly);
 assert.deepEqual(SetArchive.project(audioOnly,{terms:false,images:true}).words,[{word:'moon',vocabulary:null}]);
 const full=SetArchive.project(audioOnly,{terms:true,images:true});assert.equal(full.words[0],row);
 const noImage=SetArchive.project(audioOnly,{terms:true,images:false});assert.deepEqual(noImage.words[0],{word:'moon',vocabulary:row.vocabulary,spelling:row.spelling,promptType:'definition',id:'row1'});
 assert.equal(JSON.stringify(audioOnly),original);
});
