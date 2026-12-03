const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const crypto=require('node:crypto');
const fflate=require('../src/vendor/fflate.js');
const Vocabulary=require('../src/vocabulary.js'),Learning=require('../src/learning.js'),Dictation=require('../src/dictation.js'),MediaModel=require('../src/media-model.js'),SetArchive=require('../src/set-archive.js');
const bytes=fs.readFileSync('demo-audio/matter-mixed/words/solid.wav');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const imageBytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==','base64');
const image={id:sha(imageBytes),hash:sha(imageBytes),type:'image/png',width:1,height:1,size:imageBytes.length,alt:'A shape'};
const row={word:'demote',spelling:{sentence:'The boss had to demote the worker.',pronunciation:'demote,'},image,vocabulary:{senseId:'job',partOfSpeech:'verb',definition:'To move someone to a lower position.',examples:['The boss had to demote the worker.'],clozeQuestions:[{id:'job-1',sentence:'The boss had to _____ the worker.',answer:'demote',explanation:''}],meaningDistractors:[],acceptedSpellings:[],readingLevel:5,status:'approved'}};
function harness(seed=true){
 const nodes=new Map(),media=new Map(),writes=[];let counter=0;
 const get=id=>{if(!nodes.has(id))nodes.set(id,{checked:true,disabled:false,hidden:false,value:'',textContent:'',replaceChildren(){},focus(){},showModal(){this.open=true;},close(){this.open=false;},append(){}});return nodes.get(id);};
 const list={id:'fixture',packId:'fixture',name:'Jobs',packVersion:1,updatedAt:'one',words:['demote'],defs:{}};
 const rows=[structuredClone(row)],clips=Learning.practiceAudioPrompts(row,0).map(p=>({word:row.word,skill:p.skill,text:p.text,hash:sha(bytes),size:bytes.length}));
 if(seed)list.archiveAudio=clips;
 if(seed){media.set('audio:'+sha(bytes),{blob:new Blob([bytes],{type:'audio/wav'})});media.set(image.id,{blob:new Blob([imageBytes],{type:'image/png'})});}
 const c=vm.createContext({Blob,File,Uint8Array,DataView,TextDecoder,TextEncoder,Map,Set,URL,crypto:globalThis.crypto,structuredClone,fflate,Vocabulary,Learning,Dictation,MediaModel,SetArchive,
  $:get,KEY:'fixture',mediaScope:()=> 'fixture',state:{lists:[list],settings:{selected:{fixture:['demote']}},learning:{},familiar:{}},ai:{role:'offline',token:''},listId:list.id,
  wordKey:word=>String(word).normalize('NFC').trim().toLowerCase(),dictionary:()=>Object.create(null),now:()=> 'now'+(++counter),newListId:()=> 'new'+(++counter),
  show(){},renderSetup(){},status(){},teacherStatus(){},autosaveTeacherSet:async()=>{},showTeacherTools:async()=>{},save:()=>true,
  createImageBitmap:async()=>({width:1,height:1,close(){}}),document:{createElement(){return get('element');}},
 });
 vm.runInContext(fs.readFileSync('src/imports.js','utf8'),c);
 vm.runInContext(fs.readFileSync('src/media.js','utf8'),c);
 vm.runInContext(fs.readFileSync('src/set-transfer.js','utf8'),c);
 c.mediaScope=()=> 'fixture';c.mediaRecord=async(action,id,value)=>{if(action==='get')return media.get(id);writes.push([action,id]);if(action==='put')media.set(id,value);else media.delete(id);};
 c.imageBlob=async metadata=>media.get(metadata.id)?.blob;
 c.readRecording=async()=>null;
 c.rows=rows;c.list=list;
 c.vocabularyRevision=value=>JSON.stringify([value.packVersion,value.updatedAt]);c.sameVocabularyRevision=(value,revision)=>c.vocabularyRevision(value)===revision;
 c.loadVocabulary=async()=>c.rows;
 c.outputPack=(value,records)=>Vocabulary.validatePack({kind:'spellingcoach-pack',v:2,id:value.packId || value.id,version:value.packVersion || 1,name:value.name,words:records});
 c.saveVocabulary=async(value,records,metadata,commit)=>{Object.assign(value,metadata,{vocabKey:'saved'+(++counter),updatedAt:'new'+counter});commit?.();c.rows=records;};
 const run=(code)=>vm.runInContext(code,c);
 run('selectedList=()=>state.lists.find(l=>l.id===listId)');
 return {c,get,media,writes,run,list,rows};
}
async function exported(options){const h=harness();h.c.options=options;h.c.pack=h.c.outputPack(h.list,h.rows);const archive=await h.run('collectArchive([{list,pack}],options)');return {h,archive};}

for(const options of [{terms:true,audio:true,images:true},{terms:true,audio:true,images:false},{terms:true,audio:false,images:true},{terms:true,audio:false,images:false},{terms:false,audio:true,images:true},{terms:false,audio:true,images:false},{terms:false,audio:false,images:true}])
 test('portable ZIP round trip '+JSON.stringify(options),async()=>{
  const {h,archive}=await exported(options),target=harness(false);
  h.c.archiveBytes=new Uint8Array(await archive.blob.arrayBuffer());
  target.c.files=new Map(await h.run('TermImports.unpack(archiveBytes)'));
  const parsed=await target.run('readSetMediaArchive(files,false)');target.c.archive=parsed;
  assert.equal(target.writes.length,0,'preview must not commit media');
  target.get('terms-target').value=options.terms?'new':'fixture';target.get('terms-name').value='Imported jobs';target.get('terms-merge').value='replace';
  target.run("termImport={owner:state,token:ai.token,scope:'fixture',rows:[],existing:rows};mountArchivePreview(termImport,archive)");
  target.get('terms-include-terms').checked=options.terms;target.get('terms-include-audio').checked=options.audio;target.get('terms-include-images').checked=options.images;
  await target.run('savePortableSetImport()');
  assert.equal(target.c.rows[0].vocabulary.definition,row.vocabulary.definition);
  assert.equal(target.c.rows[0].spelling.pronunciation,row.spelling.pronunciation);
  const list=target.c.state.lists.find(l=>l.id===target.c.listId);
  assert.equal(list.archiveAudio.length,options.audio?3:0);
  assert.equal(target.media.has('audio:'+sha(bytes)),options.audio);
  assert.equal(target.media.has(image.id),options.images);
  if(options.audio){const clip=await target.run("readSetAudio(listId,'demote','spelling',Learning.spellingText(rows[0]))");assert.equal(sha(Buffer.from(await clip.arrayBuffer())),sha(bytes));}
 });

test('media-only files do not carry definitions and require an explicit matching target',async()=>{
 const {archive}=await exported({terms:false,audio:true,images:false}),h=harness(false);
 const files=new Map(Object.entries(fflate.unzipSync(new Uint8Array(await archive.blob.arrayBuffer()))));
 const pack=JSON.parse(new TextDecoder().decode(files.get('vocabulary.json')));assert.equal(pack.words[0].vocabulary,null);assert.equal(pack.words[0].spelling,undefined);
 h.c.files=files;h.c.archive=await h.run('readSetMediaArchive(files,false)');h.get('terms-target').value='new';h.get('terms-name').value='Audio';
 h.run("termImport={owner:state,token:ai.token,scope:'fixture',rows:[]};mountArchivePreview(termImport,archive)");
 await assert.rejects(h.run('savePortableSetImport()'),/existing set/);assert.equal(h.writes.length,0);
 h.get('terms-target').value='fixture';h.run("rows[0].spelling.sentence='A teacher may demote a worker.'");
 await assert.rejects(h.run('savePortableSetImport()'),/does not match/);assert.equal(h.writes.length,0);
});

test('a corrupt selected recording fails before any media commit, while unselected audio is ignored',async()=>{
 const {archive}=await exported({terms:true,audio:true,images:true}),h=harness(false),files=new Map(Object.entries(fflate.unzipSync(new Uint8Array(await archive.blob.arrayBuffer()))));
 const manifest=JSON.parse(new TextDecoder().decode(files.get('manifest.json')));files.set(manifest.audio[1].path,new Uint8Array([0]));
 h.c.files=files;const parsed=await h.run('readSetMediaArchive(files,false)');h.c.bundle=parsed.mediaArchive;
 await assert.rejects(h.run('stageArchiveMedia(bundle,{audio:true,images:true})'),/missing audio/);assert.equal(h.writes.length,0);
 const stage=await h.run('stageArchiveMedia(bundle,{audio:false,images:true})');assert(h.media.has(image.id));await stage.rollback();assert.equal(h.media.size,0);
});

test('an empty component selection cannot export',async()=>{
 const h=harness();await assert.rejects(h.run('collectArchive([],{terms:false,audio:false,images:false})'),/Select terms/);
});


test('full backup carries recordings, images, progress and history and honors restore checkboxes',async()=>{
 const source=harness();source.c.backup={kind:'spellingcoach-backup',v:1,state:{v:2,lists:[structuredClone(source.list)],learning:{fixture:{demote:{spelling:{correct:2}}}}},packs:[{listId:'fixture',records:source.rows}],questionHistory:[{id:9}]};
 source.c.pack=source.c.outputPack(source.list,source.rows);
 const result=await source.run('collectArchive([{list,pack}],{terms:true,audio:true,images:true},backup)');
 const files=new Map(Object.entries(fflate.unzipSync(new Uint8Array(await result.blob.arrayBuffer()))));
 for(const include of [true,false]){
  const target=harness(false);target.c.files=files;target.c.backup=await target.run('readSetMediaArchive(files,true)');target.c.restored=structuredClone(target.c.backup.state);
  target.get('backup-audio').checked=include;target.get('backup-images').checked=include;
  const stage=await target.run('prepareBackupMedia(backup,restored)');
  assert.equal(target.c.restored.learning.fixture.demote.spelling.correct,2);assert.equal(target.c.backup.questionHistory[0].id,9);
  assert.equal(target.c.restored.lists[0].archiveAudio?.length || 0,include?3:0);assert.equal(target.media.has('audio:'+sha(bytes)),include);assert.equal(target.media.has(image.id),include);
  assert.equal(!!target.c.backup.packs[0].records[0].image,include);await stage.rollback();assert.equal(target.media.size,0);
 }
});

test('a failed local vocabulary save rolls back newly staged media and a new set',async()=>{
 const {archive}=await exported({terms:true,audio:true,images:true}),h=harness(false);
 h.c.files=new Map(Object.entries(fflate.unzipSync(new Uint8Array(await archive.blob.arrayBuffer()))));h.c.archive=await h.run('readSetMediaArchive(files,false)');
 h.get('terms-target').value='new';h.get('terms-name').value='Jobs';h.run("termImport={owner:state,token:ai.token,scope:'fixture',rows:[]};mountArchivePreview(termImport,archive)");
 h.c.saveVocabulary=async()=>{throw Error('Storage unavailable');};
 await assert.rejects(h.run('savePortableSetImport()'),/Storage unavailable/);assert.equal(h.media.size,0);assert.equal(h.c.state.lists.length,1);assert.equal(h.c.listId,'fixture');
});

test('an account change during the last staged write rolls back the original scope',async()=>{
 const {archive}=await exported({terms:true,audio:true,images:false}),h=harness(false);
 h.c.files=new Map(Object.entries(fflate.unzipSync(new Uint8Array(await archive.blob.arrayBuffer()))));h.c.bundle=(await h.run('readSetMediaArchive(files,false)')).mediaArchive;
 const original=h.c.mediaRecord;h.c.mediaRecord=async(...args)=>{const result=await original(...args);if(args[0]==='put')h.run('mediaEpoch++');return result;};
 await assert.rejects(h.run('stageArchiveMedia(bundle,{audio:true,images:false})'),/Account changed/);assert.equal(h.media.size,0);
});

test('export reports absent audio without synthesizing it',async()=>{
 const h=harness(false);h.c.pack=h.c.outputPack(h.list,h.rows);
 const result=await h.run('collectArchive([{list,pack}],{terms:true,audio:true,images:false})');assert.equal(result.manifest.audio.length,0);assert.equal(result.manifest.missingAudio.length,3);
});

test('JSON-only backups strip unchecked images and dangling audio descriptors without changing live data',async()=>{
 const h=harness();h.get('backup-audio').checked=false;h.get('backup-images').checked=false;h.c.backup={state:{lists:[structuredClone(h.list)]},packs:[{listId:'fixture',records:structuredClone(h.rows)}]};
 assert.equal(await h.run('exportBackupMedia(backup)'),false);assert.equal(h.c.backup.state.lists[0].archiveAudio,undefined);assert.equal(h.c.backup.packs[0].records[0].image,undefined);assert(h.list.archiveAudio);assert(h.rows[0].image);
});


test('large backup history round-trips through bounded ZIP unpacking',async()=>{
 const h=harness();h.c.zipBlob=async files=>new Blob([fflate.zipSync(files)]);h.c.backup={kind:'spellingcoach-backup',v:1,state:{lists:[structuredClone(h.list)]},packs:[{listId:'fixture',records:h.rows}],questionHistory:[{questions:['x'.repeat(11*1024*1024)]}]};h.c.pack=h.c.outputPack(h.list,h.rows);
 const result=await h.run('collectArchive([{list,pack}],{terms:true,audio:true,images:false},backup)');h.c.zipBytes=new Uint8Array(await result.blob.arrayBuffer());h.c.files=new Map(await h.run('TermImports.unpack(zipBytes)'));
 const restored=await h.run('readSetMediaArchive(files,true)');assert.equal(restored.questionHistory[0].questions[0].length,11*1024*1024);
});


test('account changes during local audio reads cancel before another authenticated request',async()=>{
 const h=harness(false),requests=[];h.c.ai={role:'teacher',token:'source-fixture-token',root:'https://source.test'};h.c.pack=h.c.outputPack(h.list,h.rows);
 h.c.service=async(path,options)=>{requests.push({path,root:options.root});return {audioStatus:{recordings:[{key:'0-s',text:Learning.spellingText(row),status:'ready'}]}};};
 h.c.readSetAudio=async()=>{h.c.ai.root='https://other.test';return null;};
 await assert.rejects(h.run('collectArchive([{list,pack}],{terms:true,audio:true,images:false})'),/Account changed/);
 assert.equal(requests.length,1);assert.equal(requests[0].root,'https://source.test');
});
