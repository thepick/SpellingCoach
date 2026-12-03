const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Learning = require('../src/learning.js');
const records = JSON.parse(fs.readFileSync('examples/weekly-vocabulary-sample.json','utf8')).words.slice(0,3);
const options = {mode:'mixed', sequentialPractice:true, retypeOnMiss:false};
function answer(s, text = Learning.current(s).answer) {
 Learning.submit(s,text); Learning.advance(s);
 assert(Learning.sessionOK(JSON.parse(JSON.stringify(s))));
}

test('a correct mixed session confirms spelling and recall twice within each set-wide stage',()=>{
 const s=Learning.createSession(records,options), types=[];
 while(Learning.current(s)) {
  types.push(Learning.current(s).type);answer(s);
 }
 assert.deepEqual(types,['dictation','dictation','dictation','dictation','dictation','dictation','word-bank','word-bank','word-bank','missing-word','missing-word','missing-word','missing-word','missing-word','missing-word']);
 assert.equal(s.results.length,15);assert(Learning.practiceMastered(s));
 assert.equal(Learning.practiceWordProgress(s).progress,1);
 for(const skill of ['spelling','vocabulary']) assert.equal(Learning.mastery(s.progress,records)[skill].percent,100);
});

test('misses and hints retry only the unfinished stage without restarting spelling',()=>{
 const s=Learning.createSession(records,options);
 answer(s,'wrong');
 while(Learning.current(s).type==='dictation') answer(s);
 assert.equal(s.results.filter(r=>r.question.type==='dictation').length,7);
 Learning.hint(s);answer(s);
 assert.equal(s.tasks.find(t=>t.skill==='vocabulary').bankPassed,false);
 while(Learning.current(s).type==='word-bank') answer(s);
 answer(s,'wrong');
 while(Learning.current(s)) answer(s);
 assert.equal(s.results.filter(r=>r.question.type==='dictation').length,7);
 assert.equal(s.results.filter(r=>r.question.type==='word-bank').length,4);
 assert.equal(s.results.filter(r=>r.question.type==='missing-word').length,7);
 assert(Learning.practiceMastered(s));
});

test('resuming an older session keeps its first success and requests the second spelling confirmation',()=>{
 let s=Learning.createSession(records.slice(0,1),{mode:'mixed',phasedVocabulary:true});
 answer(s);assert.equal(s.results[0].question.type,'dictation');
 s=JSON.parse(JSON.stringify(s));Learning.upgradePractice(s);
 assert.equal(Learning.current(s).type,'dictation');
 assert.equal(s.tasks[0].streak,1);
 assert(Learning.sessionOK(s));
 while(Learning.current(s))answer(s);
 assert.equal(s.results.filter(r=>r.question.type==='dictation').length,2);
 assert(Learning.practiceMastered(s));
});

test('tests keep their fixed question counts and do not use practice stages',()=>{
 const approved=records.map(row=>({...row,vocabulary:{...row.vocabulary,status:'approved'}}));
 const s=Learning.createSession(approved,{...options,type:'test',perWord:3});
 assert.equal(s.questions.length,12);assert.equal(Learning.practiceStage(s),null);
});

function cards() {
 const nodes=new Map(), calls=[];
 function element(tag='div') {return {tag,tagName:tag.toUpperCase(),children:[],dataset:{},hidden:false,open:false,disabled:false,textContent:'',parentElement:null,
  append(...items){for(const item of items){if(item.parentElement)item.parentElement.children=item.parentElement.children.filter(x=>x!==item);this.children.push(item);item.parentElement=this;}},
  contains(node){return this===node || this.children.some(child=>child.contains?.(node));},replaceChildren(){this.children=[];},setAttribute(name,value){this[name]=value;},focus(){calls.push('focus');context.document.activeElement=this;},scrollIntoView(){calls.push('scroll');},
  closest(selector){let node=this;while(node){if(selector==='.'+node.className)return node;node=node.parentElement;}return null;},
  querySelectorAll(selector){return this.children.flatMap(child=>[...((selector.startsWith('.')?child.className?.split(' ').includes(selector.slice(1)):child.tag===selector)?[child]:[]),...(child.querySelectorAll?.(selector)||[])]);},
  querySelector(selector){return this.querySelectorAll(selector)[0] || get('body');}};}
 const get=id=>{if(!nodes.has(id))nodes.set(id,element());return nodes.get(id);};
 const row=structuredClone(records[0]);row.spelling={sentence:row.vocabulary.examples[0],pronunciation:''};const list={id:'local',packId:'pack',words:[row.word],packVersion:1,updatedAt:'one',audioStatus:{recordings:Learning.practiceAudioPrompts(row,0).map(p=>({...p,status:'ready'}))}};
 const context=vm.createContext({definitionCard:(row,text)=>text,imageEditControls:()=>element(),Vocabulary:require('../src/vocabulary.js'),SharedReview:require('../src/shared-review.js'),Learning,GenerationSettings:require('../src/generation-settings.js'),URL,Blob,Uint8Array,console,$:get,
  document:{body:{dataset:{entry:'teacher'}},createElement:element,createTextNode:text=>({...element('text'),textContent:text})},
  location:{origin:'https://site.test'},entryPage:'teacher',dictationRequest:0,
  stopRecording(){context.dictationRequest++;},selectedList:()=>list,
  recordedService:async(path)=>{calls.push(path);return new Uint8Array([1]);},playRecording:async()=>calls.push('play'),
  state:{lists:[list]},editorInline:false,isVocabularyDraft:row=>row.vocabulary && row.vocabulary.status!=='approved',openVocabularyEditor:async(...args)=>{calls.push(args);context.editorInline=true;return true;},
  displayVocabularyEditor:()=>calls.push('edit'),workspaceSavePending:()=>false,
 });
 vm.runInContext(fs.readFileSync('src/teacher.js','utf8'),context);
 context.list=list;context.rows=[row];
 vm.runInContext("renderSharing=()=>{};service=recordedService;ai.token='teacher';ai.role='teacher';ai.teacher={id:'fixture'};sharing={list,records:rows};teacherStatus=()=>{};renderWorkspaceVocabulary();renderWorkspaceAudio()",context);
 return {context,get,calls,list,run:code=>vm.runInContext(code,context)};
}

test('generated rows show sentences, play prepared audio, and edit the requested word in place',async()=>{
 const h=cards(),card=h.get('workspace-generated-list').children[0],body=card.children[1];
 assert.equal(card.open,false);assert.equal(body.children[0].textContent,records[0].vocabulary.definition);
 const clip=body.children.find(x=>x.className==='generated-extra-audio').children[1];
 assert.equal(clip.children[1].textContent,'Listen');await clip.children[1].onclick();
 assert(h.calls.some(x=>typeof x==='string'&&x.startsWith('/teacher/sets/pack/audio/')));assert(h.calls.includes('play'));
 await card.children[0].children.find(node=>node.textContent==='Edit').onclick();
 assert.deepEqual(h.calls.find(Array.isArray),['',true,records[0].word]);
 assert.equal(body.children.at(-1),h.get('workspace-review'));assert(h.calls.includes('edit'));
});

function approvalHarness(){
 const h=cards();h.context.approvalWrites=[];
 h.context.vocabularyRevision=list=>JSON.stringify([list.packVersion,list.updatedAt]);
 h.context.sameVocabularyRevision=(list,revision)=>h.context.vocabularyRevision(list)===revision;
 h.context.loadVocabulary=async()=>h.context.rows;
 h.context.saveVocabulary=async(list,rows,metadata,commit)=>{
  commit?.();h.context.approvalWrites.push(structuredClone(rows));h.context.rows=rows;
  Object.assign(list,metadata);return h.context.vocabularyRevision(list);
 };
 h.run('refreshSetWorkspace=async()=>{sharing.records=rows;renderWorkspaceVocabulary()};');
 return h;
}

test('direct and bulk approval validate saved wording and preserve audio, images and progress',async()=>{
 const h=approvalHarness();
 h.run("rows[0].spelling={sentence:'This word is useful.',pronunciation:'say it'};rows[0].image={id:'existing-image'};rows.push({...rows[0],word:'second',vocabulary:{...rows[0].vocabulary,clozeQuestions:[]}});state.learning={local:{keep:true}};");
 const before=JSON.stringify(h.context.rows[0]);
 await h.run('approveWorkspaceVocabulary([rows[0].word])');
 assert.equal(h.context.rows[0].vocabulary.status,'approved');assert.equal(h.context.rows[1].vocabulary.status,'draft');
 assert.equal(JSON.stringify({...h.context.rows[0],vocabulary:{...h.context.rows[0].vocabulary,status:'draft'}}),before);
 assert.equal(h.run('state.learning.local.keep'),true);assert.equal(h.context.approvalWrites.length,1);
 await h.run('approveWorkspaceVocabulary()');
 assert(h.context.rows.every(row=>row.vocabulary.status==='approved'));assert.equal(h.context.approvalWrites.length,2);
 await h.run('approveWorkspaceVocabulary()');assert.equal(h.context.approvalWrites.length,2);
});

test('bulk validation failure names the word and saves none of the approvals',async()=>{
 const h=approvalHarness();h.run("rows.push({...rows[0],word:'invalid',vocabulary:{...rows[0].vocabulary,partOfSpeech:'unknown'}})");
 await assert.rejects(h.run('approveWorkspaceVocabulary()'),/invalid.*part of speech/i);
 assert.equal(h.context.approvalWrites.length,0);assert(h.context.rows.every(row=>row.vocabulary.status==='draft'));
});

test('the card Approve action saves without opening Edit and restores keyboard focus',async()=>{
 const h=approvalHarness(),card=h.get('workspace-generated-list').children[0];
 await card.children[0].children.find(node=>node.textContent==='Approve').onclick();
 assert.equal(h.context.rows[0].vocabulary.status,'approved');assert(h.calls.includes('focus'));
 assert(!h.calls.some(Array.isArray));
});

test('approval preserves unsaved pronunciation and blocks a competing approval',async()=>{
 const h=approvalHarness();h.run("spellingDraftOwner=state;spellingDrafts.set(JSON.stringify([list.id,rows[0].word]),{pronunciation:'new'})");
 await assert.rejects(h.run('approveWorkspaceVocabulary()'),/save|finish|discard/i);assert.equal(h.context.approvalWrites.length,0);
 h.run('spellingDrafts.clear()');
 let resolve;h.context.loadVocabulary=()=>new Promise(done=>{resolve=done;});
 const pending=h.run('approveWorkspaceVocabulary()');
 await assert.rejects(h.run('approveWorkspaceVocabulary()'),/progress|wait|approv/i);
 resolve(h.context.rows);await pending;assert.equal(h.context.approvalWrites.length,1);
});

test('approval loading in a different workspace cannot write into the old set',async()=>{
 const h=approvalHarness();let resolve;h.context.loadVocabulary=()=>new Promise(done=>{resolve=done;});
 const pending=h.run('approveWorkspaceVocabulary()');h.run("ai.token='other-owner'");resolve(h.context.rows);
 await assert.rejects(pending,/changed|reopen|workspace/i);assert.equal(h.context.approvalWrites.length,0);
});

test('a remote save failure still reflects approval already saved in this browser',async()=>{
 const h=approvalHarness(),save=h.context.saveVocabulary;
 h.context.saveVocabulary=async(...args)=>{await save(...args);throw Error('Network save failed.');};
 await assert.rejects(h.run('approveWorkspaceVocabulary()'),/Network save failed/);
 assert.equal(h.run('sharing.records[0].vocabulary.status'),'approved');
 h.context.saveVocabulary=save;await h.run('approveWorkspaceVocabulary()');
 assert.equal(h.context.approvalWrites.length,1);
});

test('sharing blockers link directly to a skipped word and disappear after approval',async()=>{
 const h=approvalHarness();h.get('shared-mode').value='mixed';
 h.run("rows.push(...Array.from({length:199},(_,i)=>({...rows[0],word:'word '+i,vocabulary:{...rows[0].vocabulary,status:'approved',clozeQuestions:[]}})));rows[199].vocabulary.status='draft';renderWorkspaceVocabulary();renderSharingBlockers(SharedReview.sharingContent(rows,'mixed'),'mixed')");
 const host=h.get('workspace-generated-list'),target=host.children[199];target.open=false;
 const links=h.get('ai-publish-blockers').children[0].children.filter(node=>node.tag==='a');
 assert.equal(links.length,2);assert.equal(links[1].textContent,'word 198');
 await links[1].onclick();assert.equal(target.open,true);assert(h.calls.includes('scroll'));assert(h.calls.includes('focus'));
 await h.run("approveWorkspaceVocabulary(['word 198'])");h.run("renderSharingBlockers(SharedReview.sharingContent(rows,'mixed'),'mixed')");
 assert.equal(h.context.rows[199].vocabulary.status,'approved');
 assert(!h.get('ai-publish-blockers').children.some(line=>line.children[0].textContent==='Needs approval:' && line.children.some(node=>node.textContent==='word 198')));
});

test('a stale sharing link never jumps into a different set',async()=>{
 const h=approvalHarness();h.get('shared-mode').value='mixed';
 h.run("renderSharingBlockers(SharedReview.sharingContent(rows,'mixed'),'mixed')");
 const link=h.get('ai-publish-blockers').children[0].children.find(node=>node.tag==='a');
 h.run('sharing.list={id:"other"}');await link.onclick();assert(!h.calls.includes('scroll'));
});

test('a cached blocker link is harmless while the same set is reloading',async()=>{
 const h=approvalHarness(),messages=[];h.context.recordMessage=message=>messages.push(message);h.get('shared-mode').value='mixed';
 h.run("renderSharingBlockers(SharedReview.sharingContent(rows,'mixed'),'mixed');teacherStatus=recordMessage");
 const link=h.get('ai-publish-blockers').children[0].children.find(node=>node.tag==='a');
 h.run('sharing.records=null');await link.onclick();assert.equal(messages.length,0);assert(!h.calls.includes('scroll'));
});

test('word cards offer direct approval and keep extra recordings collapsed',()=>{
 const h=cards(),card=h.get('workspace-generated-list').children[0];
 assert(card.children[0].children.some(node=>node.textContent==='Approve'));
 assert(card.children[0].children.some(node=>node.textContent==='Edit'));
 const extras=card.children[1].children.find(node=>node.className==='generated-extra-audio');
 assert(extras);assert.equal(extras.open,false);
 assert.equal(card.children[1].children.filter(node=>node.className==='generated-clip').length,0);
});

test('missing spelling sentence links open the direct audio editor rather than vocabulary',async()=>{
 const h=cards();delete h.context.rows[0].spelling;
 h.run("$('shared-mode').value='spelling';renderWorkspaceAudio();renderSharingBlockers(SharedReview.sharingContent(rows,'spelling'),'spelling')");
 const group=h.get('ai-publish-blockers').children.find(node=>node.children[0].textContent==='Needs spelling sentence:');
 const link=group.children.find(node=>node.tag==='a');
 assert.equal(link.href,'#workspace-audio-word-0');await link.onclick();
 const editor=h.get('workspace-audio-list').children[0].children[1];
 assert.equal(editor.open,true);assert.equal(h.context.document.activeElement,editor.querySelector('textarea'));
});

test('audio refresh preserves collapsed rows and never rebuilds an active editor',()=>{
 const h=cards(),host=h.get('workspace-generated-list'),card=host.children[0];card.open=false;
 h.list.audioStatus.recordings[1].status='pending';h.run('renderWorkspaceVocabulary()');
 assert.equal(host.children[0].open,false);assert.equal(host.children[0].children[1].children.find(x=>x.className==='generated-extra-audio').children[1].children[1].disabled,true);
 const stable=host.children[0];h.context.editorInline=true;h.list.updatedAt='two';h.run('renderWorkspaceVocabulary()');
 assert.equal(host.children[0],stable);
});

test('audio polling preserves the focused word and expanded sentence controls',()=>{
 const h=cards(),host=h.get('workspace-generated-list'),first=host.children[0];
 first.children[0].focus();first.children[1].children.find(node=>node.className==='generated-extra-audio').open=true;
 h.list.audioStatus.recordings[0].status='pending';h.run('renderWorkspaceVocabulary()');
 assert.equal(h.context.document.activeElement,host.children[0].children[0]);
 assert.equal(host.children[0].children[1].children.find(node=>node.className==='generated-extra-audio').open,true);
});


test('spelling pronunciation edits survive audio polling and can be discarded',()=>{
 const h=cards(),host=h.get('workspace-audio-list'),card=host.children[0];
 const form=card.children[1].children[1],sentence=form.children[0].children[0];
 sentence.value='A changed spelling sentence.';sentence.oninput();
 h.list.audioStatus.recordings[0].status='pending';h.run('renderWorkspaceAudio()');
 assert.equal(host.children[0],card);assert.equal(sentence.value,'A changed spelling sentence.');
 form.children.find(item=>item.textContent==='Discard changes').onclick();
 assert.notEqual(host.children[0],card);
 assert.equal(host.children[0].children[0].children[2].disabled,true);
});

test('polling keeps the audio editor focused before its first keystroke',()=>{
 const h=cards(),host=h.get('workspace-audio-list'),card=host.children[0],input=card.querySelector('textarea');
 input.focus();h.list.audioStatus.recordings[0].status='pending';h.run('renderWorkspaceAudio()');
 assert.equal(host.children[0],card);assert.equal(h.context.document.activeElement,input);
});

test('the direct audio control closes its editor and canceling discard keeps unfinished text',()=>{
 const h=cards(),card=h.get('workspace-audio-list').children[0],button=card.children[0].children[3],editor=card.children[1];
 button.onclick();assert.equal(editor.open,true);button.onclick();assert.equal(editor.open,false);
 button.onclick();const input=editor.querySelector('textarea');input.value='Unfinished correction';input.oninput();
 h.context.confirm=()=>false;button.onclick();assert.equal(editor.open,true);assert.equal(input.value,'Unfinished correction');
 h.context.confirm=()=>true;button.onclick();assert.equal(h.run('spellingDrafts.size'),0);
 assert.equal(h.get('workspace-audio-list').children[0].children[1].open,false);
});


test('discard resets its form even while another row has unsaved spelling changes',()=>{
 const h=cards(),host=h.get('workspace-audio-list');
 h.run("rows.push({word:'liquid',vocabulary:null});list.words.push('liquid');workspaceAudioSnapshot='';renderWorkspaceAudio()");
 const forms=host.children.map(card=>card.children[1].children[1]);
 const first=forms[0].children[0].children[0],second=forms[1].children[0].children[0];
 const original=first.value;first.value='Unsaved first sentence.';first.oninput();second.value='Unsaved second sentence.';second.oninput();
 forms[0].children.find(item=>item.textContent==='Discard changes').onclick();
 assert.equal(first.value,original);assert.equal(second.value,'Unsaved second sentence.');
 assert.equal(h.run('spellingDrafts.size'),1);
});
