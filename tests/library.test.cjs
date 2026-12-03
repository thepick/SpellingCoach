const test=require('node:test');
const assert=require('node:assert/strict');
let Library;try{Library=require('../src/library.js');}catch{}
const folder=(id,parentId=null,name=id)=>({id:'f_'+id,parentId:parentId&&'f_'+parentId,name});
const tree=()=>({v:1,folders:[folder('class',null,'IP5/9 English'),folder('unit','class','Unit 4'),folder('tj',null,'TJ'),folder('english','tj','English'),folder('five','english','Unit 5')],placements:{}});
test('nested examples, slash label, move sets and root preserve input',()=>{
 assert.ok(Library,'Library model must exist');const source=tree(),before=JSON.stringify(source);
 const moved=Library.apply(source,{type:'moveSets',setIds:['lesson-a','lesson-b','lesson-a'],folderId:'f_unit'});
 assert.equal(moved.placements['lesson-a'],'f_unit');assert.equal(JSON.stringify(source),before);
 assert.deepEqual(Library.path(moved,'f_unit').map(f=>f.name),['IP5/9 English','Unit 4']);
 assert.equal(Object.hasOwn(Library.apply(moved,{type:'moveSets',setIds:['lesson-a'],folderId:null}).placements,'lesson-a'),false);
 assert.throws(()=>Library.apply(moved,{type:'deleteFolder',id:'f_unit'}));
 assert.deepEqual(Library.empty(),{v:1,folders:[],placements:{}});
});
test('names normalize and duplicate siblings reject without banning slashes or safe keys',()=>{
 assert.ok(Library);const t=tree();t.folders.push(folder('accent',null,'  Cafe\u0301 '));
 const clean=Library.validate(t);assert.equal(clean.folders.find(f=>f.id==='f_accent').name,'Café');
 assert.throws(()=>Library.apply(clean,{type:'createFolder',id:'f_other',parentId:null,name:'CAFÉ'}));
 const safe=Library.apply(t,{type:'moveSets',setIds:['constructor'],folderId:'f_unit'});assert.equal(safe.placements.constructor,'f_unit');
 for(const name of ['', 'x'.repeat(81),'bad\u0000','bad\ud800','bad\u202e'])assert.throws(()=>Library.apply(t,{type:'renameFolder',id:'f_unit',name}));
});
test('cycles, missing parents, depth and subtree moves are bounded',()=>{
 assert.ok(Library);assert.throws(()=>Library.apply(tree(),{type:'moveFolder',id:'f_class',parentId:'f_unit'}));
 assert.throws(()=>Library.validate({v:1,folders:[folder('x','missing')],placements:{}}));
 const deep={v:1,folders:Array.from({length:8},(_,i)=>folder(String(i),i?String(i-1):null)),placements:{}};
 assert.equal(Library.path(deep,'f_7').length,8);
 assert.throws(()=>Library.apply(deep,{type:'createFolder',id:'f_8',parentId:'f_7',name:'Nine'}));
 deep.folders.push(folder('other'));assert.throws(()=>Library.apply(deep,{type:'moveFolder',id:'f_0',parentId:'f_other'}));
 const cyclic=tree();cyclic.folders[0].parentId='f_unit';assert.throws(()=>Library.validate(cyclic));
});
test('strict shape, canonical equality, and collection limits',()=>{
 assert.ok(Library);const a=tree(),b=tree();b.folders.reverse();assert(Library.equal(a,b));
 for(const x of [{...a,extra:true},{...a,v:2},{...a,placements:{x:null}},{...a,folders:[...a.folders,a.folders[0]]}])assert.throws(()=>Library.validate(x));
 assert.throws(()=>Library.apply(a,{type:'moveSets',setIds:[],folderId:null}));
 assert.throws(()=>Library.apply(a,{type:'renameFolder',id:'f_unit',name:'X',extra:1}));
 const many={v:1,folders:Array.from({length:500},(_,i)=>folder('n'+i)),placements:{}};assert.equal(Library.validate(many).folders.length,500);many.folders.push(folder('overflow'));assert.throws(()=>Library.validate(many));
 const placements=Object.fromEntries(Array.from({length:10000},(_,i)=>['set'+i,'f_unit']));assert.equal(Object.keys(Library.validate({...a,placements}).placements).length,10000);placements.overflow='f_unit';assert.throws(()=>Library.validate({...a,placements}));
});
