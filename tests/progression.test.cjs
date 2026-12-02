const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Learning=require('../src/learning.js');
const records=Array.from({length:44},(_,i)=>({word:'word'+i,vocabulary:{senseId:'literal',definition:'A classroom term.',partOfSpeech:'noun',status:'approved',acceptedSpellings:[],meaningDistractors:[],examples:['We use word'+i+'.'],clozeQuestions:[{id:'q1',sentence:'We use _____.',answer:'word'+i,explanation:''}]}}));
const answer=(s,text)=>{Learning.submit(s,text ?? Learning.current(s).answer);Learning.advance(s);};
function pure(){
 const source=fs.readFileSync('src/app.js','utf8'),coach=fs.readFileSync('src/coach.js','utf8');
 const c=vm.createContext({state:{settings:{roundSize:20,retypeOnMiss:false},progress:{},learning:{}},equal:(a,b)=>a===b,dictionary:()=>Object.create(null),wordKey:word=>word,save(){},now:()=>Date.now(),diff:()=>''});
 vm.runInContext(source.slice(source.indexOf('function comparator('),source.indexOf('function retype(')),c);
 vm.runInContext(coach.slice(coach.indexOf('function recordLegacySpelling(')),c);
 c.s={listId:'fixture',words:records.map(r=>r.word),round:1,queue:[],current:'',roundMembers:[],perWord:Object.fromEntries(records.map(r=>[r.word,{streak:0,misses:0,lastSeen:null,initialDone:false,mastered:false}])),log:[],missed:[],firstCorrect:0,initialCount:0};
 c.run=code=>vm.runInContext(code,c);c.run('buildRound(s);next(s)');return c;
}

test('pure spelling retries a miss and its first correct recall within two other words',()=>{
 const c=pure(),seen=[];
 for(let i=0;i<12;i++){const word=c.s.current;seen.push(word);c.run(`submit(s,${JSON.stringify(i===0?'wrong':word)});next(s)`);if(c.s.perWord.word0.mastered)break;}
 const appearances=seen.flatMap((w,i)=>w==='word0'?[i]:[]);
 assert.equal(appearances.length,3);
 for(let i=1;i<appearances.length;i++)assert(appearances[i]-appearances[i-1]>=2 && appearances[i]-appearances[i-1]<=3,JSON.stringify(seen));
});

for(const mode of ['spelling','mixed','vocabulary'])test(mode+' practice retries misses promptly and requires two unhinted recalls',()=>{
 const s=Learning.createSession(records,{mode,sequentialPractice:true,retypeOnMiss:false}),seen=[];
 for(let i=0;i<12;i++){const q=Learning.current(s);seen.push(q.word);answer(s,i===0?'wrong':q.answer);if(i>0 && q.word==='word0')break;}
 const retry=seen.lastIndexOf('word0');assert(retry>=2 && retry<=3,JSON.stringify(seen));
 if(mode!=='vocabulary')assert.equal(s.tasks[0].streak,1);
 if(mode!=='vocabulary')assert.equal(s.progress.word0.spelling.mastered,false);
 while(Learning.current(s) && s.results.length<600)answer(s);
 assert.equal(Learning.practiceMastered(s),true);assert(Learning.sessionOK(JSON.parse(JSON.stringify(s))));
});

test('a hint resets consecutive independent recalls and correction copying cannot restore them',()=>{
 const s=Learning.createSession(records.slice(0,1),{mode:'spelling',sequentialPractice:true});
 answer(s);assert(Learning.current(s));assert.equal(s.tasks[0].streak,1);
 Learning.hint(s);answer(s);assert.equal(s.tasks[0].streak,0);
 Learning.submit(s,'wrong');assert.equal(Learning.correct(s,'word0'),true);assert.equal(s.tasks[0].streak,0);Learning.advance(s);
 answer(s);assert(Learning.current(s));answer(s);assert.equal(Learning.practiceMastered(s),true);
});

test('failed mastered words remain due until two independent successes in both engines',()=>{
 const at=Date.now(),prior={attempts:2,correct:2,streak:2,misses:0,mastered:true,lastAt:at-86400000,interval:1,nextReview:at};
 const s=Learning.createSession([{word:'word0'}],{mode:'spelling',sequentialPractice:true,retypeOnMiss:false},{word0:{spelling:prior}});
 answer(s,'wrong');assert.equal(s.progress.word0.spelling.mastered,false);assert.equal(s.progress.word0.spelling.needsReview,true);
 let review=Learning.createSession(s.records,{mode:'spelling',reviewOnly:true},s.progress);assert.equal(review.tasks.length,1);
 assert.equal(Learning.mastery(s.progress,s.records).spelling.percent,0);
 answer(s);assert.equal(s.progress.word0.spelling.needsReview,true);answer(s);assert.equal(s.progress.word0.spelling.mastered,true);assert.equal(s.progress.word0.spelling.needsReview,false);
 const c=pure();c.state.learning.fixture={word0:{spelling:{...prior}}};c.run("recordLegacySpelling('fixture','word0',false)");
 assert.equal(c.state.learning.fixture.word0.spelling.mastered,false);assert.equal(c.state.learning.fixture.word0.spelling.needsReview,true);
 c.run("recordLegacySpelling('fixture','word0',true)");assert.equal(c.state.learning.fixture.word0.spelling.needsReview,true);
 c.run("recordLegacySpelling('fixture','word0',true)");assert.equal(c.state.learning.fixture.word0.spelling.needsReview,false);
});

test('resuming a one-answer policy preserves its first success and requests the second once',()=>{
 const s=Learning.createSession(records.slice(0,2),{mode:'mixed',sequentialPractice:true,retypeOnMiss:false});
 answer(s);delete s.settings.retryPolicy;
 const restored=JSON.parse(JSON.stringify(s));restored.progress.word0.spelling.mastered=true;Learning.upgradePractice(restored);
 assert.equal(restored.progress.word0.spelling.mastered,false);assert.equal(restored.progress.word0.spelling.needsReview,true);
 assert.equal(restored.tasks[0].streak,1);assert(restored.queue.includes(0));assert.equal(restored.settings.retryPolicy,2);
 const snapshot=JSON.stringify(restored);Learning.upgradePractice(restored);assert.equal(JSON.stringify(restored),snapshot);
 while(Learning.current(restored) && restored.results.length<100)answer(restored);
 assert(Learning.practiceMastered(restored));
});


test('repeated misses remain within the retry bound without duplicate tasks',()=>{
 const s=Learning.createSession(records,{mode:'mixed',sequentialPractice:true,retypeOnMiss:false}),positions=[];
 for(let i=0;i<16;i++){const q=Learning.current(s);if(q.word==='word0')positions.push(i);answer(s,q.word==='word0' && positions.length<4?'wrong':q.answer);assert.equal(new Set(s.queue).size,s.queue.length);}
 assert(positions.length>=4);for(let i=1;i<positions.length;i++)assert(positions[i]-positions[i-1]>=2 && positions[i]-positions[i-1]<=3);
});

test('pure spelling upgrades an unfinished tail retry while keeping the active prompt',()=>{
 const c=pure();c.run("submit(s,'wrong');s.queue=s.words.slice(1,20).concat('word0');s.current='word1';s.phase='paused';s.resumePhase='prompt';upgradeSpellingPractice(s)");
 assert.equal(c.s.current,'word1');assert.equal(c.s.queue.indexOf('word0'),1);assert.equal(c.s.retryPolicy,2);
 const snapshot=JSON.stringify(c.s);c.run('upgradeSpellingPractice(s)');assert.equal(JSON.stringify(c.s),snapshot);
});


test('a failed formal vocabulary choice resets the streak before immediate recovery review',()=>{
 const row={...records[0],vocabulary:{...records[0].vocabulary,meaningDistractors:['A wrong idea.','Another wrong idea.','A third wrong idea.']}},now=Date.now();
 const progress={word0:{vocabulary:{senseId:'literal',attempts:2,correct:2,streak:2,mastered:true,lastAt:now,interval:1,nextReview:now}}};
 const formal=Learning.createSession([row],{mode:'vocabulary',type:'test',perWord:3},progress);
 const choiceIndex=formal.questions.findIndex(q=>q.type==='meaning-choice');formal.questions.push(formal.questions.splice(choiceIndex,1)[0]);
 while(Learning.current(formal).type!=='meaning-choice')Learning.submit(formal,Learning.current(formal).answer,now);
 const q=Learning.current(formal),wrong=q.choices.find(choice=>choice!==q.answer);
 Learning.submit(formal,wrong,now);while(Learning.current(formal))Learning.submit(formal,Learning.current(formal).answer,now);
 const failed=formal.progress.word0.vocabulary;assert.equal(failed.streak,0);assert.equal(failed.mastered,false);assert.equal(failed.needsReview,true);
 const review=Learning.createSession([row],{mode:'vocabulary',sequentialPractice:true,reviewOnly:true},formal.progress);
 answer(review);answer(review);assert.equal(review.progress.word0.vocabulary.needsReview,true);answer(review);assert.equal(review.progress.word0.vocabulary.needsReview,false);
});

test('an unhinted vocabulary recall miss immediately revokes mastered status',()=>{
 const row=records[0],now=Date.now();
 const progress={word0:{vocabulary:{senseId:'literal',attempts:2,correct:2,streak:2,mastered:true,lastAt:now,interval:1,nextReview:now}}};
 const s=Learning.createSession([row],{mode:'vocabulary',difficulty:'advanced',masteryPractice:true},progress);
 assert(['missing-word','definition-recall'].includes(Learning.current(s).type));Learning.submit(s,'wrong',now);
 assert.equal(s.progress.word0.vocabulary.needsReview,true);assert.equal(s.progress.word0.vocabulary.mastered,false);assert.equal(s.progress.word0.vocabulary.nextReview,now);
});


test('resuming late-list failed feedback prioritizes that retry over old first-success confirmations',()=>{
 const s=Learning.createSession(records,{mode:'mixed',sequentialPractice:true,retypeOnMiss:false});
 for(let i=0;i<35;i++){const q=Learning.current(s);Learning.submit(s,q.answer);s.queue=s.queue.filter(id=>id!==q.taskId);Learning.advance(s);}
 const missed=Learning.current(s).word,task=Learning.current(s).taskId;Learning.submit(s,'wrong');s.queue=s.queue.filter(id=>id!==task);s.queue.push(task);delete s.settings.retryPolicy;
 assert(Learning.sessionOK(JSON.parse(JSON.stringify(s))));Learning.upgradePractice(s);Learning.advance(s);
 let intervening=0;while(Learning.current(s).word!==missed && intervening<40){answer(s);intervening++;}
 assert(intervening>=1 && intervening<=2,'intervening='+intervening);
});


test('resuming repeated failed feedback prioritizes its latest miss over other historical misses',()=>{
 const s=Learning.createSession(records,{mode:'mixed',sequentialPractice:true,retypeOnMiss:false});
 for(let i=0;i<35;i++){const q=Learning.current(s);Learning.submit(s,q.answer);s.queue=s.queue.filter(id=>id!==q.taskId);Learning.advance(s);}
 for(const next of [36,37,35]){Learning.submit(s,'wrong');s.queue=[next,...s.queue.filter(id=>id!==next)];Learning.advance(s);}
 assert.equal(Learning.current(s).word,'word35');Learning.submit(s,'wrong');delete s.settings.retryPolicy;
 assert(Learning.sessionOK(JSON.parse(JSON.stringify(s))));Learning.upgradePractice(s);Learning.advance(s);
 let gap=0;while(Learning.current(s).word!=='word35' && gap<20){answer(s);gap++;}
 assert(gap>=1 && gap<=2,'intervening='+gap);
});
