const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const load=()=>{assert(fs.existsSync('src/word-list-import.js'),'word-list extraction validator is missing');return require('../src/word-list-import.js');};
const result=words=>({words:words.map(word=>({word,uncertain:false})),tooMany:false});
test('extraction preserves spelling and punctuation while deduplicating in source order',()=>{
 const value=result(["don't",'well-known','ice cream','H2O','colour','COLOUR']);value.words[1].uncertain=true;
 assert.deepEqual(load().validateResult(value),{words:["don't",'well-known','ice cream','H2O','colour'],uncertain:['well-known']});
});
test('extraction rejects empty, malformed, unsafe and incomplete results',()=>{
 const model=load();
 for(const value of [{},result([]),result(['<img>']),result(['a\nb']),result(['x'.repeat(81)]),result(['123']),{...result(['cat']),tooMany:true},{words:[{word:'cat',uncertain:'yes'}],tooMany:false}]) {
  assert.throws(()=>model.validateResult(value));
 }
});
test('extraction rejects overflow rather than dropping distinct words',()=>{
 const model=load();assert.equal(model.validateResult(result(Array.from({length:200},(_,i)=>'term'+i))).words.length,200);
 assert.throws(()=>model.validateResult(result(Array.from({length:201},(_,i)=>'term'+i))),/200/);
 assert.equal(model.validateResult(result(Array(210).fill('same'))).words.length,1);
});
