const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

function harness() {
 const operations=[], elements=new Map();
 const context2d={measureText:text=>({width:Array.from(text).length*18}),
  fillRect(...args){operations.push({kind:'rect',color:this.fillStyle,args});},
  fillText(...args){operations.push({kind:'text',args});}};
 const canvas={getContext:()=>context2d,toDataURL:type=>'data:'+type+';base64,fixture'};
 const node=()=>({hidden:false,disabled:false,dataset:{},addEventListener(){},
  replaceChildren(...children){this.children=children;}});
 const context=vm.createContext({GenerationSettings:require('../src/generation-settings.js'),location:{},
  document:{body:{dataset:{}},createElement:tag=>tag==='canvas'?canvas:node()},
  $:id=>{if(!elements.has(id))elements.set(id,node());return elements.get(id);}});
 vm.runInContext(fs.readFileSync('src/vendor/qrcode.js','utf8'),context);
 vm.runInContext(fs.readFileSync('src/teacher.js','utf8'),context);
 const run=code=>vm.runInContext(code,context);
 run('initTeacherViewNavigation=()=>{};initTeacherAccounts=()=>{};initTeacher()');
 return {run,context,canvas,operations,elements};
}

test('QR PNG embeds the full title above an unscaled matrix and white quiet zone',()=>{
 const h=harness(), url='https://wordlab.mtomlinson.ca/practice/#pack=class-set';
 h.context.url=url;
 assert.match(h.run('packQRCode(url,"Stars and the Universe")'),/^data:image\/png/);
 const lines=h.operations.filter(op=>op.kind==='text');
 assert.equal(lines.map(op=>op.args[0]).join(' '),'Stars and the Universe');
 const matrix=h.run('(()=>{const qr=qrcode(0,"M");qr.addData(url);qr.make();return qr;})()');
 const size=matrix.getModuleCount()*8, header=32+lines.length*40;
 assert.deepEqual(h.operations[0],{kind:'rect',color:'#fff',args:[0,0,h.canvas.width,h.canvas.height]});
 const dark=h.operations.filter(op=>op.kind==='rect' && op.color==='#000');
 const expected=[];
 for(let r=0;r<matrix.getModuleCount();r++)for(let c=0;c<matrix.getModuleCount();c++) {
  if(matrix.isDark(r,c))expected.push([Math.floor((h.canvas.width-size)/2)+c*8,header+32+r*8,8,8]);
 }
 assert.deepEqual(dark.map(op=>op.args),expected);
 assert(h.canvas.width>=size+64);
 assert.equal(h.canvas.height,header+size+64);
});

test('long, Unicode and markup names wrap without loss or HTML interpretation',()=>{
 for(const title of ['W'.repeat(120),'Stars\nand\tSpace','<img src=x> & "Stars"','Planets '+String.fromCodePoint(0x1f30d).repeat(30)]) {
  const h=harness();h.context.title=title;
  h.run('packQRCode("https://example.test/#pack=a",title)');
  const lines=h.operations.filter(op=>op.kind==='text').map(op=>op.args[0]);
  assert.equal(lines.join('').replace(/\s/g,''),title.replace(/\s/g,''));
  assert(lines.every(line=>Array.from(line).length*18<=h.canvas.width-64));
  assert(lines.every(line=>!/(?:[\uD800-\uDBFF]$|^[\uDC00-\uDFFF])/.test(line)));
 }
});

test('QR shares the published name after a local rename and downloads the same image',async()=>{
 const h=harness();
 h.run('ai.published="https://example.test/#pack=a";ai.publishedListId="a";ai.publishedName="Published name";sharing.list={id:"a",name:"Unshared rename"}');
 await h.elements.get('ai-qr').onclick();
 const [image,download]=h.elements.get('ai-qr-result').children;
 assert.equal(image.alt,'QR code for Published name');
 assert.equal(download.href,image.src);assert.equal(download.download,'wordlab-qr.png');
 assert.equal(h.operations.filter(op=>op.kind==='text').map(op=>op.args[0]).join(' '),'Published name');
 assert.equal(h.elements.get('ai-qr-result').hidden,false);
});

test('mismatched sets and disabled QR controls cannot expose a stale image',async()=>{
 for(const setup of ['sharing.list={id:"b"}','sharing.list={id:"a"};$("ai-qr").disabled=true']) {
  const h=harness();h.run('ai.published="https://example.test/#pack=a";ai.publishedListId="a";ai.publishedName="Set A";'+setup);
  await h.elements.get('ai-qr').onclick();assert.equal(h.operations.length,0);
 }
});

test('missing or oversized titles fail clearly instead of exporting a mislabeled image',()=>{
 const h=harness();
 for(const title of ['', 'X'.repeat(121)]) {
  h.context.title=title;assert.throws(()=>h.run('packQRCode("https://example.test",title)'),/shared set name is unavailable/);
 }
});
