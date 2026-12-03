const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Learning=require('../src/learning.js');

function harness(){
 const elements=new Map();
 const get=id=>{if(!elements.has(id))elements.set(id,{value:'',textContent:'',hidden:false,disabled:false});return elements.get(id);};
 const context=vm.createContext({document:{body:{dataset:{entry:'teacher'}}},location:{hostname:'localhost',origin:'http://localhost'},GenerationSettings:require('../src/generation-settings.js'),Learning,$:get});
 vm.runInContext(fs.readFileSync('src/teacher.js','utf8'),context);
 return {context,get,run:code=>vm.runInContext(code,context)};
}
test('audio readiness requires the current exact speech, and distinguishes missing sentences from failed recordings',()=>{
 const h=harness();
 h.context.row={word:'solid',spelling:{sentence:'The solid keeps its shape.',pronunciation:''}};
 h.context.list={audioStatus:{recordings:[{key:'0-s',text:'solid',status:'ready'}]}};
 assert.equal(h.run('workspaceSpellingState(list,row,0).label'),'Needs recording');
 h.context.list.audioStatus.recordings[0].text=Learning.spellingText(h.context.row);
 assert.equal(h.run('workspaceSpellingState(list,row,0).label'),'Ready');
 h.context.list.audioStatus.recordings[0].status='failed';
 assert.equal(h.run('workspaceSpellingState(list,row,0).label'),'Failed');
 delete h.context.row.spelling;
 assert.equal(h.run('workspaceSpellingState(list,row,0).label'),'Needs sentence');
});
test('spelling job application fills only missing sentences and preserves vocabulary and existing pronunciation',async()=>{
 const h=harness(), vocabulary={definition:'A fixed shape.',status:'approved'};
 h.context.records=[{word:'solid',vocabulary,image:{id:'keep'}},{word:'liquid',vocabulary:null,spelling:{sentence:'The liquid flows.',pronunciation:'lik-wid'}}];
 h.context.list={id:'set',updatedAt:'before',packVersion:1};
 h.run(`state={lists:[list]};ai={token:'fixture',listId:'set',job:{purpose:'spelling',words:[{word:'solid',vocabulary:null,spelling:{sentence:'The solid stays firm.',pronunciation:''}},{word:'liquid',vocabulary:null,spelling:{sentence:'This liquid is wet.',pronunciation:''}}]}};
 loadVocabulary=async()=>records;saveVocabulary=async(list,next)=>{records=next};refreshTeacher=()=>{};teacherStatus=()=>{};`);
 h.context.wordKey=word=>word.toLowerCase();h.context.Vocabulary=require('../src/vocabulary.js');
 await h.run('applyTeacherDrafts()');
 assert.equal(h.context.records[0].spelling.sentence,'The solid stays firm.');
 assert.equal(h.context.records[0].vocabulary,vocabulary);assert.equal(h.context.records[0].image.id,'keep');
 assert.equal(h.context.records[1].spelling.pronunciation,'lik-wid');
});
