import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createRequire} from 'node:module';
import {pathToFileURL,fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const output=process.env.WORDLAB_CHECK_OUTPUT||fs.mkdtempSync(path.join(os.tmpdir(),'wordlab-upload-'));
fs.mkdirSync(output,{recursive:true});
const boundariesOnly=process.argv.includes('--boundaries-only');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const {VocabularyService}=await import(pathToFileURL(path.join(root,'worker/service.mjs')));
const real=process.argv.includes('--real-provider')&&!boundariesOnly;
const key=real?process.env.OPENROUTER_API_KEY:null;
if(real&&!key)throw Error('Set OPENROUTER_API_KEY locally for the explicit paid provider check.');
const db=new DatabaseSync(':memory:');
const storage={async setAlarm(){},sql:{exec(query,...args){
 const statement=db.prepare(query);args=args.map(value=>value instanceof ArrayBuffer?new Uint8Array(value):value);
 const rows=statement.columns().length?statement.all(...args):[];
 if(!statement.columns().length)statement.run(...args);return{toArray:()=>rows};
}},transactionSync(work){db.exec('BEGIN');try{const result=work();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}};
const secret='synthetic-local-browser-test-owner-secret';
const service=new VocabularyService(storage,{ADMIN_AUTH_SECRET:secret,SESSION_SIGNING_SECRET:'synthetic-local-browser-test-signing-secret',OPENROUTER_API_KEY:key||'fixture',AI_ENABLED:'true',AUDIO_ENABLED:'false',ALLOWED_ORIGINS:''});
let providerCalls=0;
service.connectionFetcher=async(url,init)=>{
 providerCalls++;
 if(real)return fetch(url,init);
 const text=JSON.parse(init.body).input[0].content[0].text;
 const terms=text.includes('colour')?['colour','well-known',"don't"]:['automobile','bookmobile','commotion','demote','emotional','well-known',"don't",'ice cream'];
 return Response.json({status:'completed',output:[{type:'message',status:'completed',content:[{type:'output_text',text:JSON.stringify({words:terms.map(word=>({word,uncertain:false})),tooMany:false})}]}]});
};
let origin;
const server=http.createServer(async(req,res)=>{
 try {
  if(req.url.startsWith('/api/')) {
   const chunks=[];for await(const c of req)chunks.push(c);const body=Buffer.concat(chunks);
   const response=await service.fetch(new Request(origin+req.url,{method:req.method,headers:req.headers,...(body.length?{body,duplex:'half'}:{})}));
   res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));return;
  }
  const url=new URL(req.url,origin);
  if(!['/','/index.html','/release.json','/favicon.ico','/site.webmanifest'].includes(url.pathname)){res.writeHead(404);res.end();return;}
  const file=path.join(root,url.pathname==='/'?'index.html':url.pathname);
  if(!file.startsWith(root))throw Error('Invalid test path');
  res.setHeader('Content-Type',file.endsWith('.html')?'text/html':file.endsWith('.json')?'application/json':'application/octet-stream');
  res.end(fs.readFileSync(file));
 }catch(e){res.writeHead(500);res.end('Local browser test error');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;service.origins.add(origin);
let browser;
try {
 browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:1280,height:960}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 if(boundariesOnly) {
  await page.goto(origin);await page.locator('#teacher-secret').fill(secret);await page.locator('#teacher-login').click();
  await page.locator('#new-list').click();await page.locator('#word-list-upload summary').click();
  const source=page.locator('#word-list-source-text'),oversize='a'.repeat(20000)+' trailing-word';
  await page.context().grantPermissions(['clipboard-read','clipboard-write']);
  await page.evaluate(value=>navigator.clipboard.writeText(value),oversize);await source.click();await page.keyboard.press('Control+V');
  assert.equal((await source.inputValue()).length,oversize.length,'Paste must retain the complete source for visible rejection');
  await page.locator('#word-list-extract').click();assert.match(await page.locator('#word-list-status').textContent(),/20000/);assert.equal(providerCalls,0);
  await source.fill('1. cat');await page.locator('#word-list-extract').click();await page.locator('#word-list-review').waitFor({state:'visible'});
  await page.locator('#word-list-candidates').fill('corrected word');
  await page.route('**/api/teacher/wordlist',route=>route.fulfill({status:502,contentType:'application/json',body:JSON.stringify({error:{code:'offline',message:'Connection interrupted'}})}));
  await page.locator('#word-list-extract').click();await page.getByText('Could not extract words:',{exact:false}).waitFor();
  assert.equal(await page.locator('#word-list-candidates').inputValue(),'corrected word');
  await page.unroute('**/api/teacher/wordlist');
  await page.locator('#word-list-file').setInputFiles({name:'words.txt',mimeType:'text/plain',buffer:Buffer.from('cat')});
  await page.getByText('Source ready.',{exact:false}).waitFor();
  await page.locator('#create-list-name').fill('Delayed CSV');await page.locator('#create-list-words').fill('keep');
  await page.evaluate(()=>{const original=File.prototype.text;File.prototype.text=function(){if(this.name==='delayed.csv')return new Promise(resolve=>window.releaseCSV=()=>resolve('late-word'));return original.call(this);};});
  await page.locator('#csv-file').setInputFiles({name:'delayed.csv',mimeType:'text/csv',buffer:Buffer.from('late-word')});
  assert(await page.locator('#save-list-draft').isDisabled());
  await page.locator('#word-list-clear').click();assert(await page.locator('#save-list-draft').isDisabled());
  await page.locator('#word-list-file').setInputFiles({name:'words.txt',mimeType:'text/plain',buffer:Buffer.from('cat')});assert(await page.locator('#save-list-draft').isDisabled());
  await page.locator('#create-list-form').evaluate(form=>form.requestSubmit());assert(await page.locator('#create-list-dialog').evaluate(dialog=>dialog.open));
  await page.evaluate(()=>window.releaseCSV());await page.getByText('CSV loaded.',{exact:false}).waitFor();
  assert.equal(await page.locator('#create-list-words').inputValue(),'keep\nlate-word');assert(await page.locator('#save-list-draft').isEnabled());
  assert.equal(providerCalls,1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM teacher_sets').get().n,0);assert.deepEqual(errors,[]);
  console.log(JSON.stringify({passed:true,realPaste:true,oversizeNoRequest:true,failedRetryPreserved:true,delayedCSVLock:true}));
 } else {

 const sample=await browser.newPage({viewport:{width:1000,height:680},deviceScaleFactor:1});
 await sample.setContent(`<style>body{font:30px Arial;padding:36px;color:#111;background:white}h1{font-size:36px}.columns{display:grid;grid-template-columns:1fr 1fr;gap:80px}li{padding:10px}p{font-size:22px}</style><h1>Unit 3 - Practice words</h1><p>Directions: Read each word. Write it in your notebook.</p><div class="columns"><ol><li>automobile</li><li>bookmobile</li><li>commotion</li><li>demote</li></ol><ol start="5"><li>emotional</li><li>well-known</li><li>don't</li><li>ice cream</li></ol></div><p>Page 42</p>`);
 assert.equal((await fetch(origin+'/worker/.wrangler/auth-config/.wrangler/config/default.toml')).status,404);
 const source=path.join(output,'synthetic-workbook.png');await sample.screenshot({path:source});await sample.close();
 await page.goto(origin);await page.locator('#teacher-secret').fill(secret);await page.locator('#teacher-login').click();
 await page.locator('#new-list').waitFor({state:'visible'});await page.locator('#new-list').click();
 await page.locator('#create-list-name').fill('Synthetic workbook extraction');await page.locator('#word-list-upload summary').click();
 await page.locator('#word-list-file').setInputFiles(source);
 await page.getByText('Source ready.',{exact:false}).waitFor();assert.equal(providerCalls,0);
 await page.locator('#word-list-extract').click();await page.locator('#word-list-review').waitFor({state:'visible',timeout:50000});
 const words=(await page.locator('#word-list-candidates').inputValue()).split('\n');
 assert.deepEqual(words,['automobile','bookmobile','commotion','demote','emotional','well-known',"don't",'ice cream']);
 assert.equal(await page.locator('#create-list-words').inputValue(),'');
 assert(await page.locator('#word-list-review').evaluate(e=>e.scrollWidth<=e.clientWidth&&e.closest('dialog').scrollWidth<=e.closest('dialog').clientWidth),'Extraction review must fit the desktop dialog');
 await page.locator('#word-list-preview').screenshot({path:path.join(output,'word-list-desktop.png')});
 await page.setViewportSize({width:390,height:844});
 await page.locator('#word-list-preview').screenshot({path:path.join(output,'word-list-mobile.png')});
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.locator('#word-list-add').click();assert.equal(await page.locator('#create-list-words').inputValue(),words.join('\n'));
 await page.locator('#save-list-draft').click();await page.locator('#workspace-name').waitFor({state:'visible'});
 assert.equal(await page.locator('#workspace-words').inputValue(),words.join('\n'));
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM teacher_sets').get().n,1);
 await page.locator('#workspace-back').click();await page.locator('#new-list').click();await page.locator('#word-list-upload summary').click();
 await page.locator('#word-list-source-text').fill("Practice words\n1. colour\n2. well-known\n3. don't\nDirections: Copy each word.\nPage 12");
 await page.locator('#word-list-extract').click();await page.locator('#word-list-review').waitFor({state:'visible',timeout:50000});
 const textWords=(await page.locator('#word-list-candidates').inputValue()).split('\n');
 assert.deepEqual(textWords,['colour','well-known',"don't"]);
 assert.equal(await page.locator('#create-list-words').inputValue(),'');assert.equal(providerCalls,2);assert.deepEqual(errors,[]);
 console.log(JSON.stringify({passed:true,output,realProvider:real,providerCalls,imageWords:words,textWords,desktopAndMobile:true,existingDraftProtected:true,localSetCreated:true}));
}
}catch(e){console.error(e.message);if(browser){for(const p of browser.contexts().flatMap(c=>c.pages()))console.error(JSON.stringify({providerCalls,realProvider:real,status:await p.locator('#word-list-status').textContent().catch(()=>null)}));}process.exitCode=1;}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));db.close();}
