const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Vocabulary=require('../src/vocabulary.js'),WordListImport=require('../src/word-list-import.js');
function harness() {
 assert(fs.existsSync('src/word-list-upload.js'),'Upload word list controller is missing');
 const elements=new Map(),revoked=[];
 const get=id=>{if(!elements.has(id))elements.set(id,{value:'',hidden:false,disabled:false,open:id==='create-list-dialog',textContent:'',files:[],dataset:{},classList:{toggle(){}},listeners:{},
  addEventListener(type,fn){this.listeners[type]=fn;},setCustomValidity(){},removeAttribute(name){delete this[name];},focus(){}});return elements.get(id);};
 const context=vm.createContext({Vocabulary,WordListImport,Blob,Uint8Array,btoa,TextDecoder,
  URL:{createObjectURL:()=> 'blob:screenshot',revokeObjectURL:url=>revoked.push(url)},
  $:get,entryPage:'teacher',ai:{role:'teacher',token:'a',root:'https://example.test'},state:{id:'a'},listDraft:{id:null},
  draftWords:()=>get('create-list-words').value.split('\n').filter(Boolean),
  editorStatus:message=>get('list-editor-status').textContent=message,
  service:async()=>({words:['cat','dog'],uncertain:['dog']}),
  processTermImage:async()=>({image:{type:'image/png'},blob:new Blob(['image'],{type:'image/png'})})});
 vm.runInContext(fs.readFileSync('src/word-list-upload.js','utf8'),context);
 vm.runInContext('initWordListUpload();resetWordListUpload()',context);
 return {get,context,revoked,run:code=>vm.runInContext(code,context)};
}
test('text extraction is reviewed separately, then merges only on Add words to list',async()=>{
 const h=harness();h.get('create-list-words').value='old\ncat';h.get('word-list-source-text').value='1. cat\n2. dog';
 await h.get('word-list-extract').onclick();
 assert.equal(h.get('create-list-words').value,'old\ncat');assert.equal(h.get('word-list-candidates').value,'cat\ndog');
 assert.match(h.get('word-list-uncertain').textContent,/dog/);
 h.get('word-list-candidates').value="cat\ndon't\nwell-known\nice cream";
 h.get('word-list-add').onclick();assert.equal(h.get('create-list-words').value,"old\ncat\ndon't\nwell-known\nice cream");
});
test('provider failures preserve manually entered words and show recovery',async()=>{
 const h=harness();h.get('create-list-words').value='existing';h.get('word-list-source-text').value='cat';
 h.context.service=async()=>{throw Error('Connection interrupted.');};await h.get('word-list-extract').onclick();
 assert.equal(h.get('create-list-words').value,'existing');assert.match(h.get('word-list-status').textContent,/Connection interrupted/);
 assert.equal(h.get('save-list-draft').disabled,false);
});
test('a closed/reopened editor ignores an older extraction without unlocking a newer one',async()=>{
 const h=harness();let release;h.context.service=async()=>{await new Promise(resolve=>release=resolve);return {words:['old'],uncertain:[]};};
 h.get('word-list-source-text').value='old';const first=h.get('word-list-extract').onclick();await Promise.resolve();
 h.run('resetWordListUpload();listDraft={id:null}');h.get('word-list-source-text').value='new';
 h.context.service=async()=>({words:['new'],uncertain:[]});await h.get('word-list-extract').onclick();release();await first;
 assert.equal(h.get('word-list-candidates').value,'new');
});
test('account switches and duplicate clicks cannot apply a stale paid extraction',async()=>{
 const h=harness();let release,calls=0;h.context.service=async()=>{calls++;await new Promise(resolve=>release=resolve);return {words:['private'],uncertain:[]};};
 h.get('word-list-source-text').value='private';const pending=h.get('word-list-extract').onclick();await Promise.resolve();
 await h.get('word-list-extract').onclick();h.context.ai.token='b';release();await pending;
 assert.equal(calls,1);assert.equal(h.get('word-list-candidates').value,'');
});
test('image upload uses bounded processing and releases its transient preview on reset',async()=>{
 const h=harness();let body;h.context.service=async(path,options)=>{body=options.body;return {words:['photo'],uncertain:[]};};
 const input=h.get('word-list-file');input.files=[{name:'workbook.png',size:5}];await input.onchange({target:input});
 assert.equal(h.get('word-list-source-image').src,'blob:screenshot');await h.get('word-list-extract').onclick();
 assert.equal(body.consent,true);assert.equal(body.base64,btoa('image'));assert.equal(body.text,undefined);
 h.run('resetWordListUpload()');assert.deepEqual(h.revoked,['blob:screenshot']);assert.equal(h.get('word-list-candidates').value,'');
});
test('text files load as source and failed overflow does not replace the word draft',async()=>{
 const h=harness(),input=h.get('word-list-file');input.files=[{name:'words.txt',size:12,arrayBuffer:async()=>new TextEncoder().encode('1. cat\n2. dog').buffer}];
 await input.onchange({target:input});assert.equal(h.get('word-list-source-text').value,'1. cat\n2. dog');
 h.get('create-list-words').value=Array.from({length:200},(_,i)=>'term'+i).join('\n');const before=h.get('create-list-words').value;
 await h.get('word-list-extract').onclick();h.get('word-list-add').onclick();assert.equal(h.get('create-list-words').value,before);
 assert.match(h.get('word-list-status').textContent,/200/);
});
test('failed retries preserve edited extraction candidates until a replacement succeeds',async()=>{
 const h=harness();h.get('word-list-source-text').value='cat';await h.get('word-list-extract').onclick();
 h.get('word-list-candidates').value='corrected cat';let reject;
 h.context.service=()=>new Promise((resolve,no)=>reject=no);
 const retry=h.get('word-list-extract').onclick();
 assert.equal(h.get('word-list-review').hidden,false);assert.equal(h.get('word-list-candidates').value,'corrected cat');
 assert.equal(h.get('word-list-candidates').disabled,true);
 reject(Error('offline'));await retry;
 assert.equal(h.get('word-list-candidates').value,'corrected cat');
 assert.equal(h.get('word-list-candidates').disabled,false);
 h.get('word-list-add').onclick();assert.equal(h.get('create-list-words').value,'corrected cat');
});
test('a successful retry unlocks the replacement draft for review',async()=>{
 const h=harness();h.get('word-list-source-text').value='cat';await h.get('word-list-extract').onclick();
 let release;h.context.service=()=>new Promise(resolve=>release=resolve);
 const retry=h.get('word-list-extract').onclick();assert.equal(h.get('word-list-candidates').disabled,true);
 release({words:['replacement'],uncertain:[]});await retry;
 assert.equal(h.get('word-list-candidates').value,'replacement');assert.equal(h.get('word-list-candidates').disabled,false);
});
test('binary pasted text and corrupt UTF-8 files never dispatch extraction or change the main draft',async()=>{
 const h=harness();let calls=0;h.context.service=async()=>{calls++;return {words:['bad'],uncertain:[]};};
 h.get('create-list-words').value='keep';
 for(const text of ['cat\u0000dog','cat\u007fdog','cat\u0085dog','cat\ufffddog','cat\ud800dog']) {
  h.get('word-list-source-text').value=text;await h.get('word-list-extract').onclick();
  assert.equal(calls,0);assert.match(h.get('word-list-status').textContent,/text|UTF-8/i);
 }
 for(const bytes of [[0xc3,0x28],[0xff,0xfe,0x61,0],[0x63,0,0x61,0x74]]) {
  const input=h.get('word-list-file');input.files=[{name:'words.txt',size:bytes.length,arrayBuffer:async()=>new Uint8Array(bytes).buffer}];
  await input.onchange({target:input});await h.get('word-list-extract').onclick();assert.equal(calls,0);
 }
 assert.equal(h.get('create-list-words').value,'keep');
});
test('UTF-8 BOM, tabs and newlines remain valid source text',async()=>{
 const h=harness(),input=h.get('word-list-file');
 input.files=[{name:'words.tsv',size:16,arrayBuffer:async()=>new TextEncoder().encode('\ufeff1.\tcat\r\n2.\tdog').buffer}];
 await input.onchange({target:input});assert.equal(h.get('word-list-source-text').value,'1.\tcat\r\n2.\tdog');
 await h.get('word-list-extract').onclick();assert.equal(h.get('word-list-candidates').value,'cat\ndog');
});
test('upload reset and selection do not unlock a save lock owned by CSV',async()=>{
 const h=harness();h.get('save-list-draft').disabled=true;
 h.get('word-list-clear').onclick();assert.equal(h.get('save-list-draft').disabled,true);
 const input=h.get('word-list-file');input.files=[{name:'words.png',size:5}];await input.onchange({target:input});
 assert.equal(h.get('save-list-draft').disabled,true);assert.equal(h.get('word-list-source-image').src,undefined);
});
test('reviewed candidates cannot be added after a source or account change',async()=>{
 const h=harness();h.get('word-list-source-text').value='cat';await h.get('word-list-extract').onclick();
 h.context.ai.token='other';h.get('word-list-add').onclick();assert.equal(h.get('create-list-words').value,'');
});
