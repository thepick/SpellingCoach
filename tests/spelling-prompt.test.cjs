const test = require('node:test');
const assert = require('node:assert/strict');
const Learning = require('../src/learning.js');
const Vocabulary = require('../src/vocabulary.js');
const row = () => ({word:'demote',vocabulary:null,spelling:{sentence:'The boss had to demote the worker for arriving late too often.',pronunciation:''}});

test('spelling audio reads word, sentence, word while assessing only the canonical word', () => {
 const record=row(), session=Learning.createSession([record],{mode:'spelling',type:'test'});
 const question=Learning.current(session);
 assert.equal(Learning.audio(question),'demote. The boss had to demote the worker for arriving late too often. demote.');
 assert.equal(Learning.practiceAudioPrompts(record,0)[0].text,Learning.audio(question));
 assert.equal(question.answer,'demote');
 assert.equal(question.prompt,'Listen and type the word.');
 assert.equal(Learning.evaluate(question,'demote').correct,true);
 assert.equal(Learning.evaluate(question,'demote,').correct,false);
 assert.equal(Learning.evaluate(question,record.spelling.sentence).correct,false);
});

test('pronunciation wording changes audio only, with Unicode whole-word matching',()=>{
 const record=row(); record.spelling.pronunciation='dee-moat';
 assert.equal(Learning.spellingText(record),'dee-moat. The boss had to dee-moat the worker for arriving late too often. dee-moat.');
 const q=Learning.current(Learning.createSession([record],{mode:'spelling',type:'test'}));
 assert.equal(Learning.evaluate(q,'dee-moat').correct,false);
 assert.equal(Learning.spellingText({word:'mobile',spelling:{sentence:'The bookmobile is a mobile library.',pronunciation:'mo-bile'}}),'mo-bile. The bookmobile is a mo-bile library. mo-bile.');
 assert.equal(Learning.spellingText({word:'demote',spelling:{sentence:'Demote the worker.',pronunciation:'demote,'}}),'demote, demote, the worker. demote,');
});

test('legacy packs keep the exact word-only prompt and spelling metadata survives pack export',()=>{
 assert.equal(Learning.spellingText({word:'demote'}),'demote');
 const pack={kind:'spellingcoach-pack',v:2,id:'spelling-test',version:1,name:'Spelling',words:[row()]};
 assert.deepEqual(Vocabulary.validatePack(JSON.stringify(pack)).words[0],row());
 assert.throws(()=>Vocabulary.validatePack({...pack,words:[{...row(),spelling:{sentence:'No target here.',pronunciation:''}}]}),/sentence/i);
 assert.throws(()=>Vocabulary.validatePack({...pack,words:[{...row(),spelling:{sentence:row().spelling.sentence,pronunciation:'/dɪˈmoʊt/'}}]}),/IPA|pronunciation/i);
});


test('the exact composed speech limit agrees with server synthesis limits',()=>{
 const Spelling=require('../src/spelling.js');
 const record={word:'a',spelling:{sentence:'a a a a '+'b'.repeat(111)+'.',pronunciation:'x'.repeat(80)}};
 assert.equal(Spelling.text(record).length,600);
 assert.deepEqual(Spelling.validate(record.spelling,record.word),record.spelling);
 assert.throws(()=>Spelling.validate({...record.spelling,sentence:record.spelling.sentence+'b'},record.word),/600/);
});
