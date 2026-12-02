const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Learning=require('../src/learning.js');
const PracticeOrder=require('../src/practice-order.js');
const records=Array.from({length:44},(_,i)=>({word:'word'+i,vocabulary:{senseId:'literal',definition:'A classroom term.',partOfSpeech:'noun',status:'approved',acceptedSpellings:[],meaningDistractors:[],examples:['We use word'+i+'.'],clozeQuestions:[{id:'q1',sentence:'We use _____.',answer:'word'+i,explanation:''}]}}));
const answer=(s,text)=>{Learning.submit(s,text ?? Learning.current(s).answer);Learning.advance(s);};
function pure(){
 const source=fs.readFileSync('src/app.js','utf8'),coach=fs.readFileSync('src/coach.js','utf8');
 const c=vm.createContext({PracticeOrder,state:{settings:{roundSize:20,retypeOnMiss:false},progress:{},learning:{}},equal:(a,b)=>a===b,dictionary:()=>Object.create(null),wordKey:word=>word,save(){},now:()=>Date.now(),diff:()=>''});
 vm.runInContext(source.slice(source.indexOf('function comparator('),source.indexOf('function retype(')),c);
 vm.runInContext(coach.slice(coach.indexOf('function recordLegacySpelling(')),c);
 c.s={listId:'fixture',words:records.map(r=>r.word),round:1,queue:[],current:'',roundMembers:[],perWord:Object.fromEntries(records.map(r=>[r.word,{streak:0,misses:0,lastSeen:null,initialDone:false,mastered:false}])),log:[],missed:[],firstCorrect:0,initialCount:0};
 c.run=code=>vm.runInContext(code,c);c.run('buildRound(s);next(s)');return c;
}

test('pure spelling retries a miss promptly and spaces the successful confirmation farther apart',()=>{
 const c=pure(),seen=[],target=c.s.current;
 for(let i=0;i<20;i++){const word=c.s.current;seen.push(word);c.run(`submit(s,${JSON.stringify(i===0?'wrong':word)})`);
  if(i>0 && word===target && !c.s.perWord[target].mastered){const pending=c.s.practiceOrder.pending.find(p=>p.id===target);assert(pending.early-c.s.practiceOrder.turn>=3 && pending.early-c.s.practiceOrder.turn<=5);}
  c.run('next(s)');if(c.s.perWord[target].mastered)break;}
 const appearances=seen.flatMap((w,i)=>w===target?[i]:[]);
 assert.equal(appearances.length,3);
 assert(appearances[1]>=2 && appearances[1]<=3,JSON.stringify(seen));
 assert(appearances[2]-appearances[1]>=4,JSON.stringify(seen));
});

for(const mode of ['spelling','mixed','vocabulary'])test(mode+' practice retries misses promptly and requires two unhinted recalls',()=>{
 const s=Learning.createSession(records,{mode,sequentialPractice:true,retypeOnMiss:false}),seen=[],first=Learning.current(s);
 for(let i=0;i<12;i++){const q=Learning.current(s);seen.push(q.word);answer(s,i===0?'wrong':q.answer);if(i>0 && q.word===first.word)break;}
 const retry=seen.lastIndexOf(first.word);assert(retry>=2 && retry<=3,JSON.stringify(seen));
 if(mode!=='vocabulary')assert.equal(s.tasks[first.taskId].streak,1);
 if(mode!=='vocabulary')assert.equal(s.progress[first.word].spelling.mastered,false);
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
 const first=Learning.current(s);answer(s);delete s.settings.retryPolicy;
 const restored=JSON.parse(JSON.stringify(s));restored.progress[first.word].spelling.mastered=true;Learning.upgradePractice(restored);
 assert.equal(restored.progress[first.word].spelling.mastered,false);assert.equal(restored.progress[first.word].spelling.needsReview,true);
 assert.equal(restored.tasks[first.taskId].streak,1);assert(restored.queue.includes(first.taskId));assert.equal(restored.settings.retryPolicy,3);
 const snapshot=JSON.stringify(restored);Learning.upgradePractice(restored);assert.equal(JSON.stringify(restored),snapshot);
 while(Learning.current(restored) && restored.results.length<100)answer(restored);
 assert(Learning.practiceMastered(restored));
});


test('repeated misses remain within the retry bound without duplicate tasks',()=>{
 const s=Learning.createSession(records,{mode:'mixed',sequentialPractice:true,retypeOnMiss:false}),positions=[],target=Learning.current(s).word;
 for(let i=0;i<16 && positions.length<4;i++){const q=Learning.current(s);if(q.word===target)positions.push(i);answer(s,q.word===target?'wrong':q.answer);assert.equal(new Set(s.queue).size,s.queue.length);}
 assert.equal(positions.length,4);for(let i=1;i<positions.length;i++)assert(positions[i]-positions[i-1]>=2 && positions[i]-positions[i-1]<=3);
});

test('pure spelling upgrades an unfinished tail retry while keeping the active prompt',()=>{
 const c=pure(),missed=c.s.current,active=c.s.words.find(w=>w!==missed);c.run(`submit(s,'wrong');s.retryPolicy=2;s.current=${JSON.stringify(active)};s.phase='paused';s.resumePhase='prompt';upgradeSpellingPractice(s)`);
 assert.equal(c.s.current,active);assert(c.s.practiceOrder.pending.some(p=>p.id===missed && p.miss));assert.equal(c.s.retryPolicy,3);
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
 delete s.practiceOrder;
 for(let i=0;i<35;i++){const q=Learning.current(s);Learning.submit(s,q.answer);s.queue=s.queue.filter(id=>id!==q.taskId);Learning.advance(s);}
 const missed=Learning.current(s).word,task=Learning.current(s).taskId;Learning.submit(s,'wrong');s.queue=s.queue.filter(id=>id!==task);s.queue.push(task);delete s.settings.retryPolicy;
 assert(Learning.sessionOK(JSON.parse(JSON.stringify(s))));Learning.upgradePractice(s);Learning.advance(s);
 let intervening=0;while(Learning.current(s).word!==missed && intervening<40){answer(s);intervening++;}
 assert(intervening>=1 && intervening<=2,'intervening='+intervening);
});


test('resuming repeated failed feedback prioritizes its latest miss over other historical misses',()=>{
 const s=Learning.createSession(records,{mode:'mixed',sequentialPractice:true,retypeOnMiss:false});
 delete s.practiceOrder;
 for(let i=0;i<35;i++){const q=Learning.current(s);Learning.submit(s,q.answer);s.queue=s.queue.filter(id=>id!==q.taskId);Learning.advance(s);}
 for(const next of [36,37,35]){Learning.submit(s,'wrong');s.queue=[next,...s.queue.filter(id=>id!==next)];Learning.advance(s);}
 assert.equal(Learning.current(s).word,'word35');Learning.submit(s,'wrong');delete s.settings.retryPolicy;
 assert(Learning.sessionOK(JSON.parse(JSON.stringify(s))));Learning.upgradePractice(s);Learning.advance(s);
 let gap=0;while(Learning.current(s).word!=='word35' && gap<20){answer(s);gap++;}
 assert(gap>=1 && gap<=2,'intervening='+gap);
});

for(const mode of ['spelling','mixed','vocabulary'])test(mode+' saved scheduling keeps the current prompt, feedback and chosen next word',()=>{
 const s=Learning.createSession(records,{mode,sequentialPractice:true,retypeOnMiss:false});
 Learning.submit(s,'wrong');
 const restored=JSON.parse(JSON.stringify(s)),snapshot=JSON.stringify(restored);
 assert(Learning.sessionOK(restored));Learning.upgradePractice(restored);
 assert.equal(JSON.stringify(restored),snapshot);
 Learning.advance(s);Learning.advance(restored);
 assert.equal(Learning.current(restored).word,Learning.current(s).word);
 assert.equal(JSON.stringify(restored.practiceOrder),JSON.stringify(s.practiceOrder));
 restored.practiceOrder.bag.push({bad:true});assert.equal(Learning.sessionOK(restored),false);
});

test('resume reconstructs absent scheduling state without losing a new-policy session',()=>{
 const s=Learning.createSession(records,{mode:'mixed',sequentialPractice:true,retypeOnMiss:false});
 Learning.submit(s,'wrong');const question=JSON.stringify(Learning.current(s)),feedback=JSON.stringify(s.feedback);
 delete s.practiceOrder;assert(Learning.sessionOK(s));Learning.upgradePractice(s);
 assert.equal(s.settings.retryPolicy,3);assert.equal(JSON.stringify(Learning.current(s)),question);assert.equal(JSON.stringify(s.feedback),feedback);
 assert(s.practiceOrder.pending.some(p=>p.id===Learning.current(s).taskId && p.miss));
 const c=pure();c.run("submit(s,'wrong');s.retryPolicy=3;delete s.practiceOrder;upgradeSpellingPractice(s)");
 assert(PracticeOrder.valid(c.s.practiceOrder));assert(c.s.practiceOrder.pending.some(p=>p.id===c.s.current && p.miss));
});

for(const mode of ['mixed','vocabulary'])test(mode+' long practice finishes every stage and keeps failed retries prompt',()=>{
 const full=Array.from({length:200},(_,i)=>({...records[i%records.length],word:'long'+i}));
 const s=Learning.createSession(full,{mode,sequentialPractice:true,retypeOnMiss:false});
 let pending=null,priorStage=-1;
 for(let i=0;Learning.current(s) && i<3000;i++){
  const q=Learning.current(s),stage=Learning.practiceStage(s);
  assert(stage>=priorStage);priorStage=stage;
  if(pending){if(q.taskId===pending.id){assert(i-pending.at>=2 && i-pending.at<=3);pending=null;}}
  const miss=i===0 || i===20;
  if(miss)pending={id:q.taskId,at:i};
  answer(s,miss?'wrong':q.answer);
 }
 assert.equal(Learning.practiceMastered(s),true);
 assert.equal(Learning.practiceWordProgress(s).mastered,200);
 assert(Learning.sessionOK(JSON.parse(JSON.stringify(s))));
});

test('pure spelling completes every round without introducing mastered filler words',()=>{
 const c=pure();let prior='';
 for(let i=0;c.s.phase!=='done' && i<200;i++){
  const word=c.s.current;
  assert(!c.s.perWord[word].mastered);
  if(c.s.queue.some(w=>w!==prior))assert.notEqual(word,prior);
  c.run(`submit(s,${JSON.stringify(word)});next(s)`);prior=word;
 }
 assert.equal(c.s.phase,'done');assert(Object.values(c.s.perWord).every(p=>p.streak===2 && p.mastered));
});

test('a failed mastered word is included before filling the pure spelling round',()=>{
 const c=pure();c.state.settings.roundSize=7;
 c.state.learning.fixture={word43:{spelling:{needsReview:true}}};c.run('buildRound(s)');
 assert.equal(c.s.roundMembers.length,7);assert(c.s.roundMembers.includes('word43'));
});

test('legacy spelling migration ignores correction copies when restoring retry timing',()=>{
 const c=pure(),word=c.s.current;
 c.run(`submit(s,'wrong');s.log.push({type:'retype',word:${JSON.stringify(word)},ok:true});s.phase='feedback';s.retryPolicy=2;delete s.practiceOrder;upgradeSpellingPractice(s)`);
 assert.equal(c.s.practiceOrder.turn,1);
 assert.equal(c.s.practiceOrder.pending.find(p=>p.id===word).miss,true);
 assert.equal(c.s.perWord[word].streak,0);
});
