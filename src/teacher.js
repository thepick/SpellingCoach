const CLASS_RECOVERY = 'class-generation-recovery';
const GENERATION_KEY = 'spell.generation.v1';
const ONLINE_CONFIG = document.body.dataset.entry !== 'offline' && ['localhost','127.0.0.1'].includes(location.hostname)
 ? location.origin : 'https://wordlab.mtomlinson.ca';
let ai = {root: '', token: '', role: '', config: {}, job: null, listId: '', published: '', generation: 0};
let sharing = {list:null, records:null};
let publishing = false;
let pendingGeneration = null;
let workspaceEdit = null;
let workspaceSaveTimer;
const workspaceHomes = new Map();
let workspaceVocabularySnapshot = '';
let workspaceVocabularyOwner = null;
let workspaceVocabularyList = null;
let workspaceApproval = null;
let workspaceAudioSnapshot = '';
let audioStatusTimer;
let privateAudioTimer;
let restoringTeacherSets = false;
let teacherLoginRequest = 0;
const teacherSaves = new Map();
let teacherPresets = GenerationSettings.presets();
let preferencesIdentity = null;
let preferencesRequest = null;
let preferencesMutation = 0;
let pendingPresetSave = null;
let presetEditVersion = 0;
let hydratedGenerationList = null;
let hydratedGenerationText = '';
function needsSentences(row) {
 const vocabulary = row.vocabulary;
 return !vocabulary || Array.isArray(vocabulary.examples) && !vocabulary.examples.length ||
  Array.isArray(vocabulary.clozeQuestions) && !vocabulary.clozeQuestions.length;
}
function sentenceDefinitions(records) {
 return records.filter(row => needsSentences(row) && row.vocabulary).map(row => ({word:row.word,definition:row.vocabulary.definition}));
}
function completeSentenceDraft(row, generated) {
 if (!row.vocabulary) return generated;
 const previous = row.vocabulary;
 const vocabulary = {...generated,definition:previous.definition,
  examples:previous.examples.length ? previous.examples : generated.examples,
  clozeQuestions:previous.clozeQuestions.length ? previous.clozeQuestions : generated.clozeQuestions,
  acceptedSpellings:previous.acceptedSpellings,status:'draft'};
 return Vocabulary.validateRecord(row.word,vocabulary);
}
const generationFields = {readingLevel:'grade',practiceSentences:'sentences',exampleSentences:'examples',
 reuseApproved:'reuse',esl:'esl',distractors:'distractors',explanations:'explanations',dialect:'dialect',context:'context',sense:'sense'};
const normalDraftingOptions={dialect:'original',esl:true,distractors:false,explanations:false,reuseApproved:true};

function writeGenerationForm(prefix,settings) {
 for (const [key,suffix] of Object.entries(generationFields)) {
  const input = $(prefix+'-'+(prefix==='ai'?suffix:key));
  if (!input) continue;
  if (typeof settings[key] === 'boolean') input.checked=settings[key]; else input.value=settings[key];
 }
}
function readGenerationForm(prefix,preset=false) {
 const value=prefix==='ai'?{...normalDraftingOptions}:{};
 for (const [key,suffix] of Object.entries(generationFields)) {
  if(Object.hasOwn(value,key))continue;
  const input=$(prefix+'-'+(prefix==='ai'?suffix:key));
  value[key]=['reuseApproved','esl','distractors','explanations'].includes(key)?!!input?.checked:
   ['readingLevel','practiceSentences','exampleSentences'].includes(key)?Number(input?.value):input?.value || '';
 }
 if (preset) { value.context='';value.sense=''; }
 return GenerationSettings.validate(value,preset);
}
function presetForGrade(grade) {
 return GenerationSettings.validate(teacherPresets[grade],true) || GenerationSettings.defaults(grade);
}
function hydrateGenerationSettings(list) {
 const settings=GenerationSettings.validate(list?.generationSettings) || GenerationSettings.defaults();
 const text=JSON.stringify(settings);
 if (hydratedGenerationList===list && hydratedGenerationText===text) return;
 hydratedGenerationList=list; hydratedGenerationText=text;
 writeGenerationForm('ai',settings);
 validateGenerationForm();
}
function persistSetGenerationSettings(sync=false) {
 const list=selectedList();
 if (!validateGenerationForm()) return;
 const settings=readGenerationForm('ai');
 if (!list || !settings) return;
 if (JSON.stringify(list.generationSettings)!==JSON.stringify(settings)) {
  list.generationSettings=settings; list.packVersion=(list.packVersion || 1)+1; list.updatedAt=now();
  hydratedGenerationList=list; hydratedGenerationText=JSON.stringify(settings); save();
 }
 if (sync && ai.role==='teacher' && ai.token) autosaveTeacherSet(list).catch(error=>teacherStatus(error.message));
 renderSharing();
}
function validateGenerationForm(report=false) {
 for (const suffix of Object.values(generationFields)) $('ai-'+suffix)?.setCustomValidity?.('');
 let problem;
 for (const [suffix,min,max,label] of [['grade',1,12,'Reading grade'],['sentences',1,5,'Practice sentences'],['examples',1,2,'Examples']]) {
  const input=$('ai-'+suffix), value=Number(input?.value);
  if (!Number.isInteger(value) || value<min || value>max) { problem={input,message:label+' must be a whole number from '+min+' through '+max+'.'};break; }
 }
 if (!problem) for (const [suffix,max,label] of [['context',1000,'Textbook context'],['sense',160,'Intended meaning']]) {
  const input=$('ai-'+suffix), value=input?.value || '';
  if ([...value].length>max || /[<>\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/u.test(value)) {
   problem={input,message:label+' must be plain text without angle brackets or control characters, up to '+max+' characters.'};break;
  }
 }
 if (!problem && !readGenerationForm('ai')) problem={input:$('ai-grade'),message:'Check the reading grade and sentence settings.'};
 $('teacher-settings-status').textContent=problem?.message || '';
 if (problem) { problem.input?.setCustomValidity?.(problem.message);if(report)problem.input?.reportValidity?.(); }
 return !problem;
}
function preferenceOwner() { return {root:ai.root,token:ai.token,id:ai.teacher?.id,state}; }
function samePreferenceOwner(owner) { return owner.token===ai.token && owner.root===ai.root && owner.id===ai.teacher?.id && owner.state===state; }
async function loadTeacherPreferences() {
 const owner=preferenceOwner(), edit=presetEditVersion, mutation=preferencesMutation;
 if (!owner.token || !owner.id) return;
 if (preferencesIdentity && samePreferenceOwner(preferencesIdentity)) return;
 if (preferencesRequest && samePreferenceOwner(preferencesRequest.owner)) return preferencesRequest.promise;
 const request={owner};
 request.promise=(async()=>{
  const response=await service('/teacher/preferences',{root:owner.root,token:owner.token});
  if (!samePreferenceOwner(owner) || mutation!==preferencesMutation) return;
  const presets=GenerationSettings.presets();
  for (let grade=3;grade<=12;grade++) presets[grade]=GenerationSettings.validate(response.presets?.[grade],true) || presets[grade];
  teacherPresets=presets; preferencesIdentity=owner;
  if (edit===presetEditVersion) writeGenerationForm('preset',presetForGrade(Number($('preset-grade').value)||5));
 })();
 preferencesRequest=request;
 try { await request.promise; } finally { if (preferencesRequest===request) preferencesRequest=null; }
}
async function saveTeacherPreset() {
 if(pendingPresetSave && samePreferenceOwner(pendingPresetSave))return;
 const owner=preferenceOwner(), grade=Number($('preset-grade').value), edit=presetEditVersion;
 const settings=readGenerationForm('preset',true);
 if (!Number.isInteger(grade) || grade<3 || grade>12 || !settings) throw Error('Choose a grade from 3 through 12 and valid sentence counts.');
 pendingPresetSave=owner;
 ++preferencesMutation;
 $('preset-save').disabled=true;
 try {
  const response=await service('/teacher/preferences',{root:owner.root,token:owner.token,method:'PUT',body:{grade,settings}});
  if (!samePreferenceOwner(owner)) return;
  const saved=GenerationSettings.validate(response.presets?.[grade],true);
  if (!saved) throw Error('The saved grade defaults could not be read. Try loading them again.');
  ++preferencesMutation;
  teacherPresets[grade]=saved;
  if (edit===presetEditVersion && Number($('preset-grade').value)===grade) writeGenerationForm('preset',saved);
  $('preset-status').textContent='Grade '+grade+' defaults saved. Existing sets are unchanged.';
 } finally {
  if(pendingPresetSave===owner)pendingPresetSave=null;
  if(samePreferenceOwner(owner))$('preset-save').disabled=false;
 }
}

function renderTeacherView(view) {
 if(view==='tools' && ai.role==='teacher' && ai.token)view='setup';
 const workspace = view === 'workspace';
 if(!workspace && $('teacher-job-actions').parentElement!==$('teacher-job'))$('teacher-job').append($('teacher-job-actions'));
 const titles={settings:'Teacher settings',workspace:'Prepare & share',setup:'API keys',presets:'Grade defaults',prepare:'Prepare vocabulary',share:'Student link',administration:'Administration',tools:'Online teacher tools'};
 const list=selectedList();
 $('teacher-view-nav').hidden=entryPage!=='offline' || ai.role!=='teacher' || !ai.token;
 for (const name of ['setup','presets','prepare','share','administration']) {
  const button=$('teacher-nav-'+name);button.setAttribute?.('aria-pressed',String(name===view));
  button.disabled=['prepare','share'].includes(name) && !list;
  if(name==='administration')button.hidden=!ai.teacher?.isAdmin;
 }
 $('teacher-dialog').dataset.view=view;
 $('teacher-settings-menu').hidden=view!=='settings';
 $('teacher-settings-back').hidden=entryPage!=='teacher' || !ai.token || !['setup','presets','administration'].includes(view);
 $('settings-administration').hidden=!ai.teacher?.isAdmin;
 $('teacher-title').textContent=(titles[view] || titles.tools)+(['prepare','share'].includes(view)&&list?' · '+list.name:'');
 $('teacher-connect').hidden=!!ai.token;
 $('teacher-account').hidden=view!=='setup' || !ai.token;
 $('teacher-grade-defaults').hidden=view!=='presets' || !ai.token;
 $('teacher-private-audio').hidden=!(workspace || ['prepare','share'].includes(view)) || !ai.token || !list;
 $('teacher-job').hidden=!(workspace || ['prepare','tools'].includes(view)) || !ai.token;
 $('teacher-drafting-info').hidden=!(workspace || view==='prepare') || !ai.token || !!ai.config.generationEnabled;
 $('teacher-admin').hidden=!(workspace || view==='share') || ai.role!=='teacher';
 $('teacher-operations').hidden=view!=='administration' || ai.role!=='teacher' || !ai.teacher?.isAdmin;
 if(workspace)renderSetWorkspace();
}

function workspaceSavePending() {
 return !!workspaceApproval || hasSpellingDrafts(sharing.list) || !!workspaceEdit && workspaceEdit.list===sharing.list && (workspaceEdit.pending || !!workspaceEdit.error);
}
function currentStudentLink() {
 return !workspaceSavePending() && !!ai.published && ai.publishedListId===sharing.list?.id &&
  linkOptionsMatch({mode:ai.publishedMode,allowHints:ai.publishedHints,retypeOnMiss:ai.publishedRetype,allowVariants:ai.publishedVariants}) &&
  ai.publishedUpdatedAt===sharing.list?.updatedAt;
}
function mountSetWorkspace() {
 for(const [slot,section] of [['workspace-generation-slot','teacher-job'],['workspace-share-slot','teacher-admin'],
  ['workspace-audio-slot','teacher-private-audio'],['workspace-mode-slot','shared-mode-field']]) {
  if(!workspaceHomes.has(section))workspaceHomes.set(section,$(section).parentElement);
  $(slot).append($(section));
 }
}
function renderSetWorkspace() {
 if($('prepare-share-screen').hidden || !sharing.list) return;
 const list=sharing.list, rows=sharing.records || [], vocabulary=rows.filter(row=>row.vocabulary);
 const approved=vocabulary.filter(row=>row.vocabulary.status==='approved').length;
 const allApproved=rows.length===list.words.length && approved===rows.length;
 $('workspace-title').textContent='Prepare & share';
 $('workspace-set-name').textContent=list.name;
 $('images-display').value=list.media?.display || 'practice';$('images-tests').checked=!!list.media?.tests;
 $('workspace-words-summary').textContent='· '+list.words.length+' words';
 $('workspace-vocabulary-summary').textContent=!vocabulary.length ? 'Optional' : allApproved ? 'All '+approved+' words approved' :
  approved+' approved · '+(vocabulary.length-approved)+' to review · '+(list.words.length-vocabulary.length)+' missing';
 const sentenceGaps=rows.filter(row=>!row.spelling).length;
 const settings=GenerationSettings.validate(list.generationSettings) || GenerationSettings.defaults();
 $('workspace-settings-summary').textContent='Grade '+settings.readingLevel+' · '+settings.practiceSentences+
  ' practice '+(settings.practiceSentences===1?'sentence':'sentences')+' · '+settings.exampleSentences+
  (settings.exampleSentences===1?' example':' examples');
 $('teacher-draft-form').hidden=false;
 $('workspace-vocabulary-settings').hidden=false;
 $('ai-context-wrap').hidden=allApproved || rows.length > 0 && vocabulary.length===rows.length;
 $('workspace-edit-vocabulary').textContent=allApproved?'Edit vocabulary':vocabulary.length?'Review vocabulary':'Add vocabulary by hand';
 $('workspace-edit-vocabulary').disabled=workspaceSavePending() || !sharing.records;
 $('ai-generate').hidden=false;
 const missingSentences=rows.some(needsSentences);
 $('ai-generate').disabled=!!pendingGeneration || missingSentences && !ai.config.generationEnabled || !list.words.length || workspaceSavePending() || ['ready','processing'].includes(ai.job?.status) && !jobNeedsContinue() || (['ready','processing','paused'].includes(ai.job?.status) || jobNeedsContinue()) && ai.listId!==list.id;
 $('teacher-draft-intro').hidden=true;
 $('teacher-selection').hidden=true;
 $('ai-publish-review').hidden=true;
 $('ai-review-saved').hidden=true;
 const ownJob=ai.listId===list.id;
 const settled=ai.job?.status==='complete' && !ai.job.failedWords?.length && !jobNeedsContinue();
 $('ai-progress').hidden=!ownJob || allApproved || settled;
 $('teacher-job-actions').hidden=!ownJob || !ai.job || allApproved && ai.job.purpose!=='spelling' || settled;
 const jobActionsHost=ownJob && ai.job?.purpose==='spelling'?$('workspace-audio-job-actions'):$('teacher-job');
 if($('teacher-job-actions').parentElement!==jobActionsHost)jobActionsHost.append($('teacher-job-actions'));
 $('ai-retry-words').disabled=!!pendingGeneration;
 const audio=list.audioStatus, audioRows=list.words.map((word,index)=>workspaceSpellingState(list,rows.find(row=>row.word===word) || {word},index));
 const ready=audioRows.filter(row=>row.label==='Ready').length;
 $('workspace-fix-keys').hidden=ready===list.words.length || !!ai.keys?.openrouter;
 $('audio-word-summary').textContent=ready+' of '+list.words.length+' recordings ready · Paul';
 const ownSpellingJob=ownJob && ai.job?.purpose==='spelling';
 const activeJob=['ready','processing','paused'].includes(ai.job?.status);
 $('workspace-prepare-spelling').hidden=!sentenceGaps && !(ownSpellingJob && activeJob);
 $('workspace-prepare-spelling').textContent=ownSpellingJob && (ai.job?.status==='paused' || jobNeedsContinue()) ? 'Continue preparing sentences' : 'Prepare missing sentences and audio';
 $('workspace-prepare-spelling').disabled=!sharing.records || workspaceSavePending() || !!pendingGeneration || activeJob && !(ownSpellingJob && (ai.job.status==='paused' || jobNeedsContinue()));
 $('workspace-retry-audio').hidden=!!audio?.pending || !audioRows.some(row=>row.label==='Failed' || row.label==='Needs recording');
 $('workspace-retry-audio').disabled=workspaceSavePending() || !!pendingGeneration;
 $('workspace-audio-progress').textContent=ownSpellingJob && activeJob ? $('ai-progress').textContent :
  sentenceGaps ? 'Prepare missing spelling sentences, or enter a sentence through Edit audio. Recordings use paid OpenRouter audio.' :
  audio?.pending ? 'Recordings are preparing. You can keep reviewing ready terms.' : ready===list.words.length ? 'Audio ready. Preview the set, then share when you are ready.' : 'Use Edit audio or retry the recordings that need attention.';
 $('workspace-save-retry').hidden=!workspaceEdit?.error;
 if(workspaceEdit?.error)$('workspace-words-editor').open=true;
 $('workspace-refresh-link').hidden=sharing.linkLookup!=='error';
 $('ai-generate').textContent=jobNeedsContinue() && ai.listId!==list.id ? 'Finish preparation in '+(state.lists.find(row=>row.id===ai.listId)?.name || 'the other set') :
  ai.listId===list.id && (ai.job?.status==='paused' || jobNeedsContinue()) ? 'Continue sentences and audio' : 'Generate sentences and audio';
 $('teacher-retry-audio').hidden=!Array.isArray(list.archiveAudio) || !audio || audio.pending || audio.ready>=audio.total;
 $('ai-prepare-audio').hidden=true;
 $('ai-retry-words').hidden=true;
 $('ai-resume').hidden=!(ownSpellingJob && ai.config.generationEnabled && (jobNeedsContinue() || ai.job?.status==='paused' && !jobCanContinue(ai.job)));
 $('ai-share-audio').hidden=!ai.audioStatus || ai.audioStatus.ready===ai.audioStatus.total;
 renderWorkspaceVocabulary();
 renderWorkspaceAudio();
}

function workspaceSpellingState(list,row,index) {
 if(!row.spelling)return {label:'Needs sentence',clip:null};
 const spoken=Learning.spellingText(row);
 const clip=list.audioStatus?.recordings?.find(item=>item.key===index+'-s' && item.text===spoken);
 return {label:clip?.status==='ready'?'Ready':clip?.status==='failed'?'Failed':clip || list.audioStatus?.pending?'Preparing':'Needs recording',clip};
}

function filterWorkspaceAudio() {
 const attention=$('workspace-audio-filter').value==='attention';
 for(const row of $('workspace-audio-list').children)row.hidden=attention && row.dataset.ready==='true';
}

function canLeaveSpellingAudio() {
 if(!hasSpellingDrafts(sharing.list))return true;
 if(!confirm('Discard unfinished audio edits? Choose Cancel to return and save them.'))return false;
 for(const key of spellingDrafts.keys())if(JSON.parse(key)[0]===sharing.list.id)spellingDrafts.delete(key);
 workspaceAudioSnapshot='';
 return true;
}

function renderWorkspaceAudio() {
 const list=sharing.list,host=$('workspace-audio-list');
 if(!list || !sharing.records || !ai.teacher)return;
 const same=host.dataset.list===list.id && host.dataset.owner===teacherStorageKey();
 if(same && (hasSpellingDrafts(list) || ['TEXTAREA','INPUT'].includes(document.activeElement?.tagName) && host.contains?.(document.activeElement)))return;
 const snapshot=JSON.stringify([teacherStorageKey(),list.id,list.updatedAt,sharing.records,list.audioStatus]);
 if(snapshot===workspaceAudioSnapshot)return;
 workspaceAudioSnapshot=snapshot;
 const focusedWord=host.contains?.(document.activeElement)?document.activeElement.closest('.audio-term')?.dataset.word:null;
 const expanded=new Set(same?Array.from(host.children).filter(row=>row.querySelector('details')?.open).map(row=>row.dataset.word):[]);
 host.dataset.list=list.id;host.dataset.owner=teacherStorageKey();host.replaceChildren();
 list.words.forEach((word,index)=>{
  const row=sharing.records.find(row=>row.word===word) || {word,vocabulary:null};
  const audio=workspaceSpellingState(list,row,index),item=document.createElement('div'),line=document.createElement('div');
  item.className='audio-term';item.dataset.word=word;item.dataset.ready=String(audio.label==='Ready');item.id='workspace-audio-word-'+index;line.className='audio-term-line';
  const name=document.createElement('strong'),status=document.createElement('span'),listen=document.createElement('button'),edit=document.createElement('button');
  name.textContent=word;status.textContent=audio.label;status.className='audio-term-status';
  for(const button of [listen,edit]){button.type='button';button.className='ghost small';}
  listen.textContent='Listen';listen.disabled=audio.label!=='Ready';listen.setAttribute('aria-label','Listen to '+word);
  listen.onclick=teacherAction(async()=>{
   const owner=state,token=ai.token;stopRecording();const request=dictationRequest;
   const bytes=await service('/teacher/sets/'+encodeURIComponent(list.packId || list.id)+'/audio/'+index+'-s',{root:ai.root,token,audio:true});
   if(state!==owner || ai.token!==token || selectedList()!==list || request!==dictationRequest)return;
   await playRecording(new Blob([bytes],{type:'audio/wav'}),1,request);
  });
  const editor=spellingAudioControls(row,list);editor.className='audio-term-editor';editor.id='audio-editor-'+index;editor.open=expanded.has(word);
  edit.className='ghost small audio-edit';edit.textContent='Edit audio';edit.setAttribute('aria-label','Edit audio for '+word);edit.setAttribute('aria-expanded',String(editor.open));
  edit.setAttribute('aria-controls',editor.id);
  const updateToggle=()=>{edit.textContent=editor.open?'Close audio':'Edit audio';edit.setAttribute('aria-label',edit.textContent+' for '+word);edit.setAttribute('aria-expanded',String(editor.open));};
  editor.ontoggle=updateToggle;updateToggle();
  edit.onclick=()=>{
   if(editor.open){
    const key=JSON.stringify([list.id,word]),draft=spellingDrafts.has(key);
    if(draft && !confirm('Discard unfinished audio edits for '+word+'? Choose Cancel to keep editing.'))return;
    spellingDrafts.delete(key);editor.open=false;updateToggle();edit.focus();
    if(draft){workspaceAudioSnapshot='';renderWorkspaceAudio();renderSharing();}
   }else {editor.open=true;updateToggle();editor.querySelector('textarea').focus();}
  };
  line.append(name,status,listen,edit);item.append(line,editor);
  if(audio.clip?.error){const error=document.createElement('p');error.className='hint';error.textContent=audio.clip.error;item.append(error);}
  const picture=document.createElement('details'),pictureTitle=document.createElement('summary');pictureTitle.textContent=row.image?'Picture attached':'Add picture (optional)';picture.append(pictureTitle,imageEditControls(row,list));picture.className='audio-term-picture';editor.append(picture);
  host.append(item);
 });
 filterWorkspaceAudio();
 if(focusedWord){const item=Array.from(host.children).find(row=>row.dataset.word===focusedWord);(item && !item.hidden?item.querySelector('.audio-edit'):$('workspace-audio-filter')).focus();}
}

const spellingDrafts = new Map();
let spellingDraftOwner = null;
function hasSpellingDrafts(list){return !!list && spellingDrafts.size>0 && spellingDraftOwner===state && [...spellingDrafts.keys()].some(key=>JSON.parse(key)[0]===list.id);}
async function prepareSpellingSentences() {
 const list=selectedList(),owner=state,token=ai.token;
 if(!list || workspaceSavePending() || pendingGeneration || ['ready','processing'].includes(ai.job?.status) && !jobNeedsContinue())return;
 const request={list};pendingGeneration=request;
 try {
 renderSetWorkspace();
 if(ai.job?.status==='paused' || jobNeedsContinue()) {
  if(ai.listId!==list.id || ai.job.purpose!=='spelling')throw Error('Finish the active vocabulary job before preparing spelling sentences.');
  await jobAction('resume');return;
 }
 const revision=vocabularyRevision(list),records=await loadVocabulary(list);
 if(state!==owner || ai.token!==token || selectedList()!==list || !sameVocabularyRevision(list,revision))throw Error('The set changed while spelling sentences were loading. Reopen it before preparing audio.');
 const updated=records.map(row=>row.spelling || !Vocabulary.spelling.suggestion(row) ? row :
  {...row,spelling:Vocabulary.spelling.validate({sentence:Vocabulary.spelling.suggestion(row),pronunciation:''},row.word)});
 if(state!==owner || ai.token!==token || selectedList()!==list)return;
 if(JSON.stringify(records)!==JSON.stringify(updated))await saveVocabulary(list,updated,{packVersion:(list.packVersion || 1)+1});
 if(state!==owner || ai.token!==token || selectedList()!==list)return;
 await refreshSetWorkspace();
 if(updated.some(row=>!row.spelling)) {
  if(workspaceSavePending())throw Error('Finish saving your term and pronunciation edits before preparing sentences.');
  if(!ai.config.generationEnabled)throw Error('Some terms need a spelling sentence. Use Edit audio to enter one, or connect text generation in API keys.');
  ai.listId=list.id;ai.autoApply=true;ai.recoveringJob=false;
  const words=updated.filter(row=>!row.spelling).map(row=>row.word);
  const definitions=updated.filter(row=>words.includes(row.word) && row.vocabulary).map(row=>({word:row.word,definition:row.vocabulary.definition}));
  const job=await service('/generate',{root:ai.root,token,method:'POST',body:{words,purpose:'spelling',settings:GenerationSettings.validate(list.generationSettings) || GenerationSettings.defaults(),...(definitions.length?{definitions}:{})},requestId:newListId()});
  if(state!==owner || ai.token!==token || selectedList()!==list)return;
  applyJob(job);await runJob();
 }else teacherStatus('Spelling sentences saved privately. Listen to the prepared recordings, then update the student link.');
 } finally {if(pendingGeneration===request)pendingGeneration=null;if(state===owner && ai.token===token)renderSetWorkspace();}
}

function spellingAudioControls(row,list) {
 const form=document.createElement('form');form.className='stack spelling-audio-editor';
 const sentence=document.createElement('textarea'), pronunciation=document.createElement('input');
 const key=JSON.stringify([list.id,row.word]);
 const draft=spellingDrafts.get(key);
 sentence.value=draft?.sentence ?? Vocabulary.spelling.suggestion(row);sentence.maxLength=300;sentence.rows=2;sentence.required=true;
 pronunciation.value=draft?.pronunciation ?? row.spelling?.pronunciation ?? '';pronunciation.maxLength=80;
 for(const [labelText,input] of [['Spelling sentence (spoken, hidden from students)',sentence],['Pronunciation wording (optional; audio only)',pronunciation]]) {
  const label=document.createElement('label');label.textContent=labelText;label.append(input);form.append(label);
 }
 pronunciation.placeholder='For example: dee-moat or demote,';
 const help=document.createElement('p');help.className='hint';help.textContent='Keep the correct spelling in the sentence. Pronunciation wording changes speech only. Use ordinary spelling or punctuation, not IPA. Saving prepares a replacement using paid Paul audio. Unchanged recordings are reused.';
 const result=document.createElement('p');result.setAttribute('role','status');
 const saveAudio=document.createElement('button');saveAudio.type='submit';saveAudio.className='secondary';saveAudio.textContent='Save and rebuild recording';
 const discard=document.createElement('button');discard.type='button';discard.className='ghost';discard.textContent='Discard changes';
 discard.onclick=()=>{sentence.value=Vocabulary.spelling.suggestion(row);pronunciation.value=row.spelling?.pronunciation || '';showPrompt();spellingDrafts.delete(key);form.closest?.('.audio-term')?.querySelector('.audio-edit').focus();workspaceAudioSnapshot='';renderWorkspaceAudio();renderSharing();};
 const preview=document.createElement('p');preview.className='hint';
 function showPrompt(){
  try{const spelling=Vocabulary.spelling.validate({sentence:sentence.value,pronunciation:pronunciation.value},row.word);preview.textContent='Will say: '+Learning.spellingText({...row,spelling});}
  catch(error){preview.textContent=error.message;}
 }
 for(const input of [sentence,pronunciation])input.oninput=()=>{spellingDrafts.set(key,{sentence:sentence.value,pronunciation:pronunciation.value});showPrompt();renderSharing();};
 form.onsubmit=async event=>{
  event.preventDefault();const owner=state,token=ai.token,submitted={sentence:sentence.value,pronunciation:pronunciation.value};saveAudio.disabled=true;
  try{
   const spelling=Vocabulary.spelling.validate({sentence:sentence.value,pronunciation:pronunciation.value},row.word);
   const revision=vocabularyRevision(list),records=await loadVocabulary(list);
   if(state!==owner || ai.token!==token || selectedList()!==list || !sameVocabularyRevision(list,revision))throw Error('The set changed. Reopen it before saving spelling audio.');
   const updated=records.map(record=>record.word===row.word?{...record,spelling}:record);
   await saveVocabulary(list,updated,{packVersion:(list.packVersion || 1)+1});
   if(state!==owner || ai.token!==token)return;
   if(sentence.value===submitted.sentence && pronunciation.value===submitted.pronunciation)spellingDrafts.delete(key);
   result.textContent='Saved privately. Recordings are preparing. Update the student link when ready.';
   if(!spellingDrafts.has(key))form.closest?.('.audio-term')?.querySelector('.audio-edit').focus();
   workspaceAudioSnapshot='';
   await refreshSetWorkspace();
  }catch(error){result.textContent=error.message;}finally{saveAudio.disabled=false;}
 };
 form.append(help,preview,saveAudio,discard,result);showPrompt();
 const details=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Spelling audio & pronunciation';details.append(summary,form);return details;
}

function renderWorkspaceApprovals() {
 const drafts=(sharing.records || []).filter(isVocabularyDraft);
 $('workspace-approve-all').textContent=drafts.length ? 'Approve all ('+drafts.length+')' : 'Approve all';
 $('workspace-approve-all').disabled=!drafts.length || workspaceSavePending() || editorInline;
 $('workspace-review-count').textContent=drafts.length ? drafts.length+(drafts.length===1?' word needs':' words need')+' approval' :
  sharing.records?.some(row=>row.vocabulary) ? 'All vocabulary approved' : '';
}

async function approveWorkspaceVocabulary(words) {
 const list=sharing.list, owner=state, token=ai.token;
 if(workspaceApproval)throw Error('Approval is already in progress. Please wait.');
 if(!list || selectedList()!==list)throw Error('This workspace changed. Reopen the set.');
 if(workspaceSavePending() || editorInline)throw Error('Save or discard unfinished edits before approving vocabulary.');
 const revision=vocabularyRevision(list), request={list,owner,token};
 const current=()=>state===owner && ai.token===token && selectedList()===list && sharing.list===list && workspaceApproval===request;
 workspaceApproval=request;renderWorkspaceVocabulary();renderSharing();
 try {
  const records=await loadVocabulary(list);
  if(!current() || !sameVocabularyRevision(list,revision) || hasSpellingDrafts(list) || editorInline ||
    workspaceEdit?.list===list && (workspaceEdit.pending || workspaceEdit.error))throw Error('This workspace changed. Finish your edits, then try approval again.');
  let count=0;
  const next=records.map(row=>{
   if(!isVocabularyDraft(row) || words && !words.includes(row.word))return row;
   try { const vocabulary=Vocabulary.validateRecord(row.word,{...row.vocabulary,status:'approved'});count++;return {...row,vocabulary}; }
   catch(error){throw Error(row.word+': '+error.message);}
  });
  if(!count)return;
  const written=await saveVocabulary(list,next,{packVersion:(list.packVersion || 1)+1},()=>{
   if(!current())throw Error('This workspace changed. Reopen the set.');
  });
  if(!current())return;
  if(!sameVocabularyRevision(list,written))throw Error('The set changed while approving. Reopen it to check the latest wording.');
  if(current())teacherStatus('Approved '+count+(count===1?' word.':' words.')+' Changes stay private until you update the student link.');
 } finally {
  if(workspaceApproval===request){
   // A failed remote sync can follow a successful browser save; show the stored state.
   if(current())await refreshSetWorkspace().catch(()=>{});
   workspaceApproval=null;renderWorkspaceVocabulary();renderSharing();
  }
 }
}

async function revealWorkspaceWord(word,audio=false) {
 const list=sharing.list;
 if(!$('prepare-share-screen').hidden) {
  if(editorInline && !await closeVocabularyEditor())return;
  if(sharing.list!==list)return;
  const card=Array.from($(audio?'workspace-audio-list':'workspace-generated-list').children).find(item=>item.dataset.word===word);
  if(!card){teacherStatus('This word is no longer in the current set. Reopen the set to refresh it.');return;}
  if(audio){card.querySelector('details').open=true;card.scrollIntoView({block:'center'});card.querySelector('textarea').focus();}
  else {$('workspace-vocabulary').open=true;card.open=true;card.scrollIntoView({block:'center'});card.querySelector('summary').focus();}
 } else await $('ai-publish-review').onclick(word);
}

function renderWorkspaceVocabulary() {
 renderWorkspaceApprovals();
 if (editorInline) return; // Keep unsaved fields and focus intact while audio or generation updates arrive.
 const list = sharing.list, rows = sharing.records || [], host = $('workspace-generated-list');
 const snapshot = JSON.stringify([list?.id, list?.updatedAt, rows, list?.audioStatus,!!workspaceApproval]);
 const sameWorkspace = workspaceVocabularyOwner === state && workspaceVocabularyList === list;
 if(spellingDraftOwner!==state){spellingDrafts.clear();spellingDraftOwner=state;}
 if(sameWorkspace && [...spellingDrafts.keys()].some(key=>JSON.parse(key)[0]===list?.id))return;
 if (sameWorkspace && snapshot === workspaceVocabularySnapshot) return;
 workspaceVocabularySnapshot = snapshot;
 workspaceVocabularyOwner = state; workspaceVocabularyList = list;
 const focusedCard=document.activeElement?.closest?.('.generated-word');
 const focusedWord=Array.from(host.children).includes(focusedCard)?focusedCard.dataset.word:null;
 const expanded = new Map(sameWorkspace ? Array.from(host.children, item => [item.dataset.word,
  {open:item.open,details:Array.from(item.querySelectorAll('details'),detail=>detail.open)}]) : []);
 // The shared editor is kept outside cards whenever the list is rebuilt.
 $('workspace-vocabulary').querySelector('.workspace-vocabulary-body').append($('workspace-review'));
 host.replaceChildren();
 rows.forEach((row, index) => {
  const card = document.createElement('details'), summary = document.createElement('summary');
  card.className = 'generated-word'; card.dataset.word = row.word;
  card.id='workspace-word-'+index;
  card.open = expanded.has(row.word) ? expanded.get(row.word).open : false;
  const name=document.createElement('strong');name.className='generated-word-name';name.textContent=row.word;summary.append(name);
  const status = document.createElement('span');
  status.textContent = row.vocabulary?.status === 'approved' ? 'Approved' : row.vocabulary ? 'Needs review' : row.spelling ? 'Spelling sentence saved' : 'Needs spelling sentence';
  status.className='generated-word-status';
  if(!row.vocabulary)name.append(status);
  card.append(summary);
  const body = document.createElement('div'); body.className = 'generated-word-body stack';
  const definition = document.createElement('p'); definition.textContent = row.vocabulary?.definition || row.spelling?.sentence || 'Add a spelling sentence below, or prepare suggestions for the set.';
  body.append(definitionCard(row,definition,{list,context:'teacher'}));
  const settings=document.createElement('details'),settingsTitle=document.createElement('summary');
  settings.className='generated-word-settings';settingsTitle.textContent='Picture settings (optional)';
  settings.append(settingsTitle,imageEditControls(row,list));
  const extras=document.createElement('details'),extrasTitle=document.createElement('summary');
  extras.className='generated-extra-audio';extrasTitle.textContent='Practice sentences & examples';extras.append(extrasTitle);
  for (const prompt of Learning.practiceAudioPrompts(row, index)) {
   const clipRow = document.createElement('div'), text = document.createElement('p'), listen = document.createElement('button');
   clipRow.className = 'generated-clip';
   const kind = prompt.skill === 'spelling' ? 'Word' : prompt.skill === 'study' ? 'Example' : 'Practice';
   text.textContent = kind + ': ' + prompt.text;
   const clip = list?.audioStatus?.recordings?.find(item => item.key === prompt.key && item.text === prompt.text);
   listen.type = 'button'; listen.className = 'ghost small';
   listen.textContent = clip?.status === 'ready' ? 'Listen' : clip?.status === 'failed' ? 'Audio failed' : 'Preparing audio';
   listen.disabled = clip?.status !== 'ready';
   listen.setAttribute('aria-label', 'Listen to ' + row.word + ' - ' + kind.toLowerCase());
   listen.onclick = teacherAction(async () => {
    const {root,token} = ai, owner = state;
    stopRecording(); const request = dictationRequest;
    const bytes = await service('/teacher/sets/' + encodeURIComponent(list.packId || list.id) + '/audio/' + encodeURIComponent(prompt.key), {root,token,audio:true});
    if (state !== owner || ai.token !== token || selectedList() !== list || request !== dictationRequest) return;
    await playRecording(new Blob([bytes], {type:'audio/wav'}), 1, request);
   });
   clipRow.append(text,listen); if(prompt.skill!=='spelling')extras.append(clipRow);
  }
  const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'ghost small';
  edit.textContent = row.vocabulary ? 'Edit' : 'Add wording';
  edit.setAttribute('aria-label', 'Edit vocabulary for ' + row.word);
  edit.onclick = teacherAction(async event => {
   event?.stopPropagation();
   if (workspaceSavePending()) return;
   if (!await openVocabularyEditor('', true, row.word)) return;
   body.append($('workspace-review')); card.open = true;
   displayVocabularyEditor(true);
   $('vocab-definition').focus();
  });
  const approve=document.createElement('button');approve.type='button';approve.className='small';
  approve.textContent=row.vocabulary?.status==='approved'?'Approved':'Approve';
  approve.dataset.approved=String(row.vocabulary?.status==='approved');
  approve.disabled=!isVocabularyDraft(row) || workspaceSavePending() || editorInline;
  approve.setAttribute('aria-label',approve.textContent+' '+row.word);
  approve.onclick=teacherAction(async event=>{
   event?.stopPropagation();const owner=state;
   try {await approveWorkspaceVocabulary([row.word]);}
   finally {if(state===owner && sharing.list===list)Array.from(host.children).find(item=>item.dataset.word===row.word)?.querySelector('summary').focus();}
  });
  summary.append(edit,approve);
  if(extras.children.length>1)body.append(extras);
  body.append(settings);card.append(body);
  Array.from(card.querySelectorAll('details')).forEach((detail,i)=>{detail.open=expanded.get(row.word)?.details[i] || false;});
  host.append(card);
 });
 if(focusedWord)Array.from(host.children).find(card=>card.dataset.word===focusedWord)?.querySelector('summary').focus();
}
async function refreshSetWorkspace() {
 const list=sharing.list, owner=state, token=ai.token, stamp=list?.updatedAt;
 if(!list || $('prepare-share-screen').hidden) return;
 const records=await loadVocabulary(list);
 if(sharing.list!==list || state!==owner || ai.token!==token || list.updatedAt!==stamp) return;
 sharing.records=records;
 renderSharing();renderSetWorkspace();
}
function validateWorkspaceWords() {
 const name=$('workspace-name').value.trim();
 let words;
 try {
  if(!name || name.length>80)throw Error('Enter a set name of up to 80 characters.');
  words=Vocabulary.normalizeWords($('workspace-words').value.split(/\r?\n/).filter(word=>word.trim()));
  if(!words.length)throw Error('Add at least one word. Your last saved words are kept until this is valid.');
 } catch(error) {
  $('workspace-word-status').textContent=error.message;
  return null;
 }
 return {name,words};
}
async function flushWorkspaceWords() {
 clearTimeout(workspaceSaveTimer);
 const edit=workspaceEdit;
 if(!edit || state!==edit.owner || ai.token!==edit.token || sharing.list!==edit.list) return false;
 const values=validateWorkspaceWords();
 if(!values) {edit.pending=true;renderSharing();return false;}
 const list=edit.list, revision=edit.revision;
 edit.error='';edit.pending=true;
 const changed=list.name!==values.name || JSON.stringify(list.words)!==JSON.stringify(values.words);
 if(changed) {
  const before={...list}, selection=state.settings.selected[list.id];
  const selected=new Set(selection || list.words), oldWords=list.words;
  Object.assign(list,{...values,packVersion:(list.packVersion || 1)+1,updatedAt:now(),audioStatus:null});
  state.settings.selected[list.id]=values.words.filter(word=>selected.has(word)||!oldWords.includes(word));
  if(!save()) {
   Object.assign(list,before);state.settings.selected[list.id]=selection;
   edit.error='Browser storage could not save your changes. Export a backup or free storage, then retry.';
   edit.pending=false;$('workspace-word-status').textContent=edit.error;renderSharing();return false;
  }
 }
 $('workspace-word-status').textContent='Saving privately…';renderSharing();
 try {
  await autosaveTeacherSet(list);
  if(workspaceEdit!==edit || state!==edit.owner || ai.token!==edit.token || edit.revision!==revision) return false;
  edit.pending=false;
  $('workspace-word-status').textContent='Saved automatically. Changes stay private until you update the student link.';
  renderSetup();await refreshSetWorkspace();
 } catch(error) {
  if(workspaceEdit!==edit || state!==edit.owner || ai.token!==edit.token || edit.revision!==revision) return false;
  edit.pending=false;edit.error=error.message;
  $('workspace-word-status').textContent='Saved in this browser. '+error.message;
 }
 renderSharing();renderSetWorkspace();
 return !edit.error;
}
function initTeacherViewNavigation() {
 for (const view of ['setup','presets','prepare','share','administration']) $('teacher-nav-'+view).onclick=()=>showTeacherTools(view);
}
function teacherStorageKey() {
 return 'spell.teacher:' + encodeURIComponent(ai.root) + ':' + encodeURIComponent(ai.teacher.id);
}
function generationStorageKey() { return ai.teacher ? GENERATION_KEY + ':' + teacherStorageKey() : GENERATION_KEY; }

async function loadTeacherWorkspace() {
 const {token} = ai;
 const existing = localStorage.getItem(KEY);
 state = loadState();
 if (!existing && ai.teacher?.isAdmin) {
  const original = localStorage.getItem('spell.state');
  if (original) {
   const migrated = clean(JSON.parse(original));
   for (const list of migrated.lists) {
    if (ai.token !== token) return;
    const targetStore = await getStore(list.vocabBackend), targetRecordings = await getStore('indexedDB').catch(()=>null);
    const oldStore = await Vocabulary.openStore(globalThis,list.vocabBackend);
    const records = list.vocabKey ? await oldStore.get(recordKey(list)) : Vocabulary.legacyRecords(list);
    if (ai.token !== token) return;
    if (list.vocabKey && records) await targetStore.put(recordKey(list),records);
    const recordings = await Vocabulary.openStore(globalThis,'indexedDB').catch(()=>null);
    if (recordings) for (const word of list.words) {
     const vocabulary = (records || []).find(row=>row.word===word)?.vocabulary;
     const key = Dictation.recordingKey(list.id,word,vocabulary), clip = await recordings.get(key);
     if (ai.token !== token) return;
     if (clip && targetRecordings) await targetRecordings.put(key,clip);
    }
   }
   if (ai.token !== token) return;
   if (migrated.learningCheckpoint && !migrated.learningSession) {
    const marker = migrated.learningCheckpoint, targetStore = await getStore(marker.backend);
    const oldStore = await Vocabulary.openStore(globalThis,marker.backend);
    const entry = await oldStore.get(marker.key);
    if (ai.token !== token) return;
    if (!entry || !Learning.sessionOK(entry.session)) throw Error('The legacy checkpoint could not be restored. Its original browser copy is unchanged.');
    migrated.learningSession = entry;
    await targetStore.put(marker.key,entry);
   }
   if (ai.token !== token) return;
   state = migrated;
   save();
  }
 }
 if (ai.token === token) listId = state.lists[0]?.id || '';
}

function teacherKeyChanges() {
 const body = {allowPaidText:$('teacher-paid-text').checked};
 for (const provider of ['groq','openrouter']) {
  const value = $('teacher-' + provider + '-key').value.trim();
  if ($('teacher-delete-' + provider).checked) body[provider] = null;
  else if (value) body[provider] = value;
 }
 return body;
}

function renderTeacherProfile(profile) {
 ai.teacher = profile.teacher;
 ai.config = profile.config;
 ai.keys = {...profile.keys};
 $('teacher-account-name').textContent = profile.teacher.name + ' · ' + profile.teacher.username;
 for (const provider of ['groq','openrouter']) {
  $('teacher-' + provider + '-status').textContent = profile.keys[provider] ? '— key saved' : '— no key saved';
  $('teacher-' + provider + '-key').value = '';
  $('teacher-delete-' + provider).checked = false;
 }
 $('teacher-paid-text').checked = profile.settings.allowPaidText;
 if (profile.message || profile.reconnect?.length) $('teacher-account-status').textContent = profile.message || 'Reenter your '+profile.reconnect.join(' and ')+' key to reconnect.';
 refreshTeacher();
}

function resetTeacherWorkspace() {
 if(typeof resetLibraryRuntime==='function')resetLibraryRuntime();
 if(typeof resetWordListUpload==='function')resetWordListUpload();
 resetMediaUI();
 clearTimeout(workspaceSaveTimer);workspaceEdit=null;pendingGeneration=null;
 teacherPresets=GenerationSettings.presets(); preferencesIdentity=null; preferencesRequest=null; preferencesMutation=0; pendingPresetSave=null;
 ++presetEditVersion; hydratedGenerationList=null; hydratedGenerationText='';
 stopRecording(); clearTimeout(privateAudioTimer); clearTimeout(audioStatusTimer); clearTimeout(timer);
 clearTimeout(learningAdvanceTimer);
 if (speech) speechSynthesis.cancel();
 state = blank(); listId = ''; vocabCache = {key:'',records:null};
 editorList = null; editorRecords = []; undoVocabulary = null; pendingPack = null; studyState = null;
 listDraft = null; ++importRequest;
 sharing = {list:null,records:null}; sharedReview = null; previewRecords.clear();
 teacherSaves.clear();
 for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
 for (const form of document.querySelectorAll('form')) form.reset();
 for (const id of ['teacher-recordings','teacher-invitations','teacher-accounts','ai-class-status','word-chips','study-back']) $(id).replaceChildren();
 $('teacher-invite-link').value = ''; $('teacher-invite-result').hidden = true;
 localStorage.removeItem(LOCAL_PREVIEW_KEY);
 renderSetup();
}

async function restoreTeacherSets() {
 const {token,root} = ai, owner = state;
 const response = await service('/teacher/sets', {token,root});
 if (ai.token !== token || state !== owner) return;
 restoringTeacherSets = true;
 try {
  for (const saved of response.sets) {
   if (ai.token !== token || state !== owner) return;
   const pack = Vocabulary.validatePack(saved.pack || saved), local = findPackList(pack.id);
   if (local && (local.remoteConflict || local.remoteVersion !== undefined && local.packVersion > local.remoteVersion)) {
    if (pack.version !== local.remoteVersion) local.remoteConflict = true;
    save(); continue;
   }
   if (local && local.remoteVersion === undefined && JSON.stringify(outputPack(local,await loadVocabulary(local))) !== JSON.stringify(pack)) {
    if (ai.token !== token || state !== owner) return;
    local.remoteConflict = true; save(); continue;
   }
   try { await importPack(pack); }
   catch (error) {
    if (ai.token !== token || state !== owner) return;
    if (local) { local.remoteConflict = true; save(); }
    teacherStatus('A saved set conflicts with this browser. Local edits were kept. Export them before reloading saved sets.');
    continue;
   }
   const list = findPackList(pack.id);
   if (list && list.packVersion === pack.version) {
    const settings=GenerationSettings.validate(saved.generationSettings);
    if(settings)list.generationSettings=settings;else delete list.generationSettings;
    list.remoteVersion = pack.version; list.audioStatus = saved.audioStatus; save();
   }
  }
 } finally { restoringTeacherSets = false; }
 if (ai.token !== token || state !== owner) return;
 renderSetup(); renderPrivateAudio(); watchPrivateAudio();
}

async function autosaveTeacherSet(list) {
 if (!list || !ai.token || ai.role !== 'teacher' || restoringTeacherSets) return;
 const {root,token} = ai, owner = state;
 const previous = teacherSaves.get(list.id) || Promise.resolve();
 const task = previous.catch(()=>{}).then(async () => {
  if (ai.token !== token || state !== owner || !owner.lists.includes(list)) return;
  if (list.remoteConflict) throw Error('This set has a version conflict. Export your local changes, then reload saved sets before saving or sharing.');
  const rows = await loadVocabulary(list);
  if (ai.token !== token || state !== owner) return;
  const pack = outputPack(list, rows), stamp = list.updatedAt;
  await ensureTeacherImages(pack,{root,token,owner});
  if (state !== owner || ai.token !== token) return;
  $('teacher-private-audio-status').textContent = 'Saving privately and queuing recordings…';
  let saved;
  try { saved = await service('/teacher/sets', {root,token,method:'POST',body:{pack,expectedVersion:list.remoteVersion || 0,
   ...(GenerationSettings.validate(list.generationSettings)?{generationSettings:GenerationSettings.validate(list.generationSettings)}:{}),
   ...(Array.isArray(list.archiveAudio)?{deferAudio:true}:{})}}); }
  catch (error) {
   if (ai.token !== token || state !== owner) return;
   if (error.status === 409) { list.remoteConflict = true; save(); throw Error('This set changed in another tab or browser. Export your local changes, then reload saved sets before editing again.'); }
   throw error;
  }
  if (ai.token !== token || state !== owner) return;
  list.lastSaveCreated=saved.created===true;
  list.packId = saved.pack.id; list.remoteVersion = saved.pack.version; save();
  if (list.updatedAt !== stamp || (list.packVersion || 1)!==pack.version) return;
  list.packVersion = saved.pack.version;
  if(Array.isArray(list.archiveAudio)){
   saved=await uploadImportedAudio(list,pack,{root,token,owner}) || saved;
   if(ai.token!==token || state!==owner || list.updatedAt!==stamp || (list.packVersion || 1)!==pack.version)return;
  }
  list.audioStatus = saved.audioStatus; save(); renderPrivateAudio(); watchPrivateAudio();
  status('Set saved privately. Recordings prepare automatically.');
 });
 teacherSaves.set(list.id,task);
 try { await task; }
 catch (error) { if (ai.token === token && state === owner) { $('teacher-private-audio-status').textContent = error.message; teacherStatus(error.message); } throw error; }
 finally { if (teacherSaves.get(list.id) === task) teacherSaves.delete(list.id); }
}

async function deleteTeacherSet(list) {
 if (!ai.token || ai.role !== 'teacher') return true;
 const {root,token} = ai, owner = state;
 await (teacherSaves.get(list.id) || Promise.resolve()).catch(()=>{});
 if (ai.token !== token || state !== owner) return false;
 const remove=async()=>{
  try {
   const response=await service('/teacher/sets/'+encodeURIComponent(list.packId || list.id),{root,token,method:'DELETE'});
   if(ai.token!==token || state!==owner)return false;
   if(response.library && typeof adoptLibrary==='function' && state.library.authority!=='restored')adoptLibrary(response.library);
  }catch(error){if(error.status!==404)throw error;}
  if(ai.token!==token || state!==owner)return false;
  if(state.library){delete state.library.snapshot.placements[librarySetId(list)];state.library.pendingPlacements=state.library.pendingPlacements.filter(p=>p.localId!==list.id);}
  return true;
 };
 return typeof queueLibrary==='function' ? queueLibrary(remove) : remove();
}

async function restoreTeacherGeneration(reference) {
 const {root,token,role} = ai, owner = state;
 if (reference?.root !== root || reference.role !== role || !/^[a-z0-9_-]+$/i.test(reference.id) || !owner.lists.some(row=>row.id===reference.listId)) return;
 const job = await service('/jobs/'+encodeURIComponent(reference.id),{root,token});
 if (ai.token !== token || state !== owner) return;
 ai.listId = reference.listId; ai.autoApply = role === 'teacher'; ai.recoveringJob = true; applyJob(job);
 if (jobCanContinue(job)) runJob().catch(error=>{if(ai.token===token)teacherStatus(error.message);});
 else if (role === 'teacher') await runJob();
}

function renderPrivateAudio() {
 const list = selectedList(), audio = list?.audioStatus;
 $('teacher-private-audio').hidden = !ai.token || ai.role !== 'teacher' || !list;
 $('teacher-recordings').replaceChildren();
 $('teacher-retry-audio').disabled = !!list?.remoteConflict || !audio || !!audio.pending || audio.ready === audio.total;
 $('teacher-retry-audio').hidden = !audio || !!audio.pending || audio.ready === audio.total;
 $('teacher-private-audio-status').textContent = list?.remoteConflict ? 'This set has a version conflict. Export your local changes, then reload saved sets before saving or sharing.' : !audio ? 'Save this set to prepare word recordings.' :
  audio.ready + ' of ' + audio.total + ' recordings ready.' + (audio.pending ? ' Preparing the remaining recordings…' : '') +
  (audio.message ? ' ' + audio.message : '') + (audio.retryAt > Date.now() ? ' Retry after ' + new Date(audio.retryAt).toLocaleTimeString() + '.' : '');
 for (const clip of audio?.recordings || []) {
  const row = document.createElement('li'), description = document.createElement('span');
  description.textContent = clip.word + ' · ' + clip.text + ' · ' + clip.status +
   (clip.voice ? ' · '+clip.voice : '') + (clip.error ? ' · ' + clip.error : '');
  row.append(description);
  if (clip.status === 'ready') {
   const button = document.createElement('button'); button.type = 'button'; button.className = 'ghost small';
   button.textContent = 'Listen'; button.setAttribute('aria-label','Listen to ' + clip.text);
   button.onclick = teacherAction(async () => {
    const {root,token} = ai; stopRecording(); const request = dictationRequest;
    const bytes = await service('/teacher/sets/' + encodeURIComponent(list.packId || list.id) + '/audio/' + encodeURIComponent(clip.key), {root,token,audio:true});
    if (ai.token !== token || selectedList() !== list || request !== dictationRequest) return;
    await playRecording(new Blob([bytes],{type:'audio/wav'}),1,request);
   });
   row.append(button);
  }
  $('teacher-recordings').append(row);
 }
 if (sharing.list === list) renderSharing();
 renderTeacherView($('teacher-dialog').dataset.view || 'setup');
}

async function retrySetAudio(list,{root,token,owner}) {
 if(ai.token!==token || state!==owner || selectedList()!==list)return;
 const audio=list.audioStatus;
 if(audio && !audio.pending && audio.ready<audio.total) {
  const response=await service('/teacher/sets/'+encodeURIComponent(list.packId || list.id)+'/retry',{root,token,method:'POST'});
  if(ai.token!==token || state!==owner || selectedList()!==list)return;
  list.audioStatus=response.audioStatus;
 }
 renderPrivateAudio();watchPrivateAudio();renderSetWorkspace();
}

function watchPrivateAudio() {
 clearTimeout(privateAudioTimer);
 const list = selectedList(), {root,token} = ai;
 if (!token || !list?.audioStatus?.pending) return;
 const stamp = list.updatedAt, version = list.packVersion || 1;
 privateAudioTimer = setTimeout(async () => {
  if (ai.token !== token || selectedList() !== list) return;
  try {
   const response = await service('/teacher/sets/' + encodeURIComponent(list.packId || list.id),{root,token});
   if (ai.token !== token || selectedList() !== list || list.updatedAt !== stamp || (list.packVersion || 1) !== version || response.pack.version !== version) return;
   list.audioStatus = response.audioStatus; renderPrivateAudio();
  } catch (error) { if (ai.token === token) $('teacher-private-audio-status').textContent = 'Could not refresh recordings. ' + error.message; }
  if (ai.token === token && selectedList() === list) watchPrivateAudio();
 },3500);
}

function invitationToken() { return new URLSearchParams(location.hash.slice(1)).get('invite') || ''; }
function refreshTeacherLogin() {
 const invite = invitationToken();
 if (invite) $('teacher-login-kind').value = 'teacher';
 const owner = $('teacher-login-kind').value === 'owner' && !invite;
 $('teacher-login-kind').disabled = !!ai.token || !!invite;
 $('teacher-username-field').hidden = owner;
 $('teacher-username').required = !owner;
 $('teacher-username').disabled = owner || !!ai.token;
 $('teacher-name-field').hidden = !invite;
 $('teacher-name').required = !!invite;
 $('teacher-secret').autocomplete = invite ? 'new-password' : 'current-password';
 $('teacher-secret-label').textContent = owner ? 'Site owner password' : invite ? 'Choose a password (at least 12 characters)' : 'Password';
 $('teacher-secret').minLength = invite ? 12 : 0;
 $('teacher-secret').maxLength = 200;
 $('teacher-login').textContent = invite ? 'Create teacher account' : 'Sign in';
 $('teacher-signin-title').textContent = invite ? 'Create your teacher account' : 'Teacher sign-in';
}

async function applyTeacherDrafts() {
 const {token,job} = ai, list = state.lists.find(row=>row.id===ai.listId);
 if (!job?.words.length || !list || ai.reviewDrafts === job.words.length) return;
 const spellingOnly=job.purpose==='spelling';
 const lookup = new Map(job.words.map(row=>[wordKey(row.word),spellingOnly?Vocabulary.spelling.validate(row.spelling,row.word):Vocabulary.validateRecord(row.word,row.vocabulary)]));
 const revision=list.updatedAt, vocabKey=list.vocabKey, version=list.packVersion;
 const previous = await loadVocabulary(list);
 if (ai.token !== token || ai.job !== job || !state.lists.includes(list)) return;
 if(list.updatedAt!==revision || list.vocabKey!==vocabKey || list.packVersion!==version)throw Error('Vocabulary changed while drafts were loading. Reopen this set to recover the completed drafts.');
 const records = spellingOnly ? previous.map(row=>!row.spelling && lookup.has(wordKey(row.word)) ? {...row,spelling:lookup.get(wordKey(row.word))}:row) : previous.map(row=>lookup.has(wordKey(row.word)) && needsSentences(row) &&
  (!row.vocabulary || job.definitions?.some(entry=>entry.word===row.word && entry.definition===row.vocabulary.definition)) ?
  {...row,vocabulary:completeSentenceDraft(row,lookup.get(wordKey(row.word))),
   ...(row.vocabulary?.contentType==='definition'?{promptType:'sentence'}:{})} : row);
 for(const [index,row] of records.entries())if(!row.spelling && Vocabulary.spelling.suggestion(row))records[index]={...row,spelling:Vocabulary.spelling.validate({sentence:Vocabulary.spelling.suggestion(row),pronunciation:''},row.word)};
 if (JSON.stringify(records) === JSON.stringify(previous)) {
  if(list.remoteVersion!==undefined && list.packVersion>list.remoteVersion)await autosaveTeacherSet(list);
  if(ai.token!==token || ai.job!==job)return;
  ai.reviewDrafts = job.words.length; refreshTeacher(); return;
 }
 await saveVocabulary(list,records,{packVersion:(list.packVersion || 0)+1});
 if (ai.token !== token || ai.job !== job) return;
 ai.reviewDrafts = job.words.length;
 if (sharing.list === list) sharing.records = records;
 refreshTeacher(); teacherStatus($('prepare-share-screen').hidden ? 'Drafts saved. Full examples and blank-question recordings prepare automatically. Review and approve the vocabulary before sharing.' : '');
}

async function refreshTeacherAccounts() {
 const {root,token} = ai;
 const [invitations,teachers] = await Promise.all([service('/admin/invitations',{root,token}),service('/admin/teachers',{root,token})]);
 if (ai.token !== token || !ai.teacher?.isAdmin) return;
 for (const [id,rows,kind] of [['teacher-invitations',invitations.invitations,'invite'],['teacher-accounts',teachers.teachers,'teacher']]) {
  const host = $(id); host.replaceChildren();
  for (const item of rows) {
   const li = document.createElement('li'), text = document.createElement('span');
   const ended = item.revoked || item.used || item.usedAt || item.acceptedAt || kind === 'invite' && item.expiresAt <= Date.now();
   text.textContent = (item.label || item.name || item.username || item.id) +
    (item.revoked ? ' · Revoked' : item.used || item.usedAt || item.acceptedAt ? ' · Accepted' : kind === 'invite' ? ' · Expires ' + new Date(item.expiresAt).toLocaleString() : ' · ' + item.username);
   li.append(text);
   if (!ended && !item.isAdmin) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'ghost small'; button.textContent = 'Revoke';
    button.setAttribute('aria-label','Revoke '+(item.label || item.name || item.username || 'invitation'));
    button.onclick = teacherAction(async ()=>{
     button.disabled = true;
     try { await service(kind === 'invite' ? '/admin/revokeinvite' : '/admin/revoketeacher',{method:'POST',body:{id:item.id}}); await refreshTeacherAccounts(); }
     finally { button.disabled = false; }
    }); li.append(button);
   }
   host.append(li);
  }
  if (!rows.length) { const li = document.createElement('li'); li.textContent = kind === 'invite' ? 'No invitations yet.' : 'No invited teachers yet.'; host.append(li); }
 }
}

function initTeacherAccounts() {
 $('teacher-test-keys').onclick = teacherAction(async ()=>{
  const {root,token} = ai; $('teacher-test-keys').disabled = true;
  $('teacher-account-status').textContent = 'Testing saved keys without generating speech or text…';
  try {
   const result = await service('/teacher/testkeys',{root,token,method:'POST'});
   if (ai.token !== token) return;
   const labels = {connected:'connected',missing:'no key saved',invalid:'key rejected — reenter it',unavailable:'could not verify — retry later'};
   $('teacher-account-status').textContent = ['groq','openrouter'].map(provider=>(provider==='groq'?'Groq':'OpenRouter')+': '+(labels[result[provider]] || 'could not verify')).join('. ')+'.';
  } finally { $('teacher-test-keys').disabled = !ai.token; }
 });
 $('teacher-keys-form').onsubmit = async event => {
  event.preventDefault(); const {root,token} = ai; const body = teacherKeyChanges();
  $('teacher-keys-save').disabled = true;
  $('teacher-account-status').textContent = 'Saving AI connections…';
  try {
   const profile = await service('/teacher/keys',{root,token,method:'PUT',body});
   if (ai.token !== token) return;
   renderTeacherProfile(profile); $('teacher-account-status').textContent = 'Connections saved. Your key values are never returned to this browser.';
  } catch (error) { if (ai.token === token) $('teacher-account-status').textContent = error.message; }
  finally {
   if (ai.token === token) {
    $('teacher-keys-save').disabled = !ai.token;
   }
  }
 };
 $('teacher-reload-sets').onclick = async ()=>{
  try {
  if (!confirm('Reload server copies? Export a backup first if this browser has unsaved edits.')) return;
  $('tools-recovery-status').textContent='Loading saved server copies…';
  // Reload explicitly replaces local revisions, including a locally newer conflicting copy.
  const {token,root} = ai, response = await service('/teacher/sets',{root,token});
  if (ai.token !== token) return;
  restoringTeacherSets = true;
  try {
   for (const saved of response.sets) {
    if (ai.token !== token) return;
    const pack = Vocabulary.validatePack(saved.pack || saved), list = findPackList(pack.id);
    if (list) {
     await saveVocabulary(list,pack.words,{name:pack.name,words:pack.words.map(row=>row.word),packId:pack.id,packVersion:pack.version,media:pack.media});
     state.settings.selected[list.id] = list.words.slice(); save();
    } else await importPack(pack);
    const restored = findPackList(pack.id); if (restored) {
     const settings=GenerationSettings.validate(saved.generationSettings);
     if(settings)restored.generationSettings=settings;else delete restored.generationSettings;
     restored.remoteVersion = pack.version; restored.remoteConflict = false; restored.audioStatus = saved.audioStatus; save();
    }
   }
  } finally { restoringTeacherSets = false; }
  renderSetup(); renderPrivateAudio(); watchPrivateAudio();
  if(typeof loadTeacherLibrary==='function')await loadTeacherLibrary();
  $('tools-recovery-status').textContent = 'Saved server copies reloaded.';
  } catch(error) { $('tools-recovery-status').textContent=error.message; }
 };
 $('teacher-retry-audio').onclick = teacherAction(async ()=>{
  const list = selectedList(), {root,token} = ai; if (!list) return;
  $('teacher-retry-audio').disabled = true;
  try {
   await autosaveTeacherSet(list);
   const response = await service('/teacher/sets/'+encodeURIComponent(list.packId || list.id)+'/retry',{root,token,method:'POST'});
   if (ai.token !== token || selectedList() !== list) return;
   list.audioStatus = response.audioStatus; renderPrivateAudio(); watchPrivateAudio();
  } finally { if (ai.token === token) renderPrivateAudio(); }
 });
 $('teacher-create-invite').onclick = teacherAction(async ()=>{
  const {root,token} = ai; $('teacher-create-invite').disabled = true;
  try {
   const invite = await service('/admin/invitations',{root,token,method:'POST',body:{label:$('teacher-invite-label').value.trim()}});
   if (ai.token !== token) return;
   const link = new URL('./',location.href); link.hash = new URLSearchParams({invite:invite.invite}).toString();
   $('teacher-invite-link').value = link.href; $('teacher-invite-result').hidden = false;
   $('teacher-invite-status').textContent = 'Invitation created. Expires '+new Date(invite.expiresAt).toLocaleString()+'.';
   await refreshTeacherAccounts();
  } finally { $('teacher-create-invite').disabled = false; }
 });
 $('teacher-refresh-accounts').onclick = teacherAction(refreshTeacherAccounts);
 $('teacher-copy-invite').onclick = teacherAction(async ()=>{
  $('teacher-invite-status').textContent = await copy($('teacher-invite-link').value) ? 'Invitation link copied.' : 'Select and copy the invitation link above.';
 });
}
function teacherStatus(message) {
 $('teacher-status').textContent = message;
 if(!$('prepare-share-screen').hidden)$('workspace-status').textContent=message;
 $('teacher-signin-status').textContent = message;
}

function serviceOrigin(value) {
 const url = new URL(value);
 if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) ||
     url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
  throw Error('Enter an HTTPS service origin with no path.');
 }
 return url.origin;
}

async function service(path, {root = ai.root, token = ai.token, method = 'GET', body, requestId, audio = false} = {}) {
 const headers = {Accept: audio ? 'audio/wav' : 'application/json'};
 if (token) headers.Authorization = 'Bearer ' + token;
 if (body) headers['Content-Type'] = 'application/json';
 if (requestId) headers['Idempotency-Key'] = requestId;
 const response = await fetch(root + '/api' + path, {
  method, headers, body: body ? JSON.stringify(body) : undefined, credentials: 'omit',
  cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(45000)
 });
 if (audio && response.ok && response.headers.get('Content-Type') === 'audio/wav') return response.arrayBuffer();
 let payload;
 try { payload = await response.json(); } catch (error) { throw Error('The service returned an invalid response.'); }
 if (!response.ok) {
  const error = Error(payload?.error?.message || 'The service could not complete the request.');
  error.status = response.status;
  throw error;
 }
 return payload;
}

function saveJob() {
 if (!ai.job || !ai.listId) return;
 try {
  localStorage.setItem(generationStorageKey(), JSON.stringify({root: ai.root, id: ai.job.id, listId: ai.listId, role: ai.role}));
 } catch (error) {
  teacherStatus('The browser could not save the job reference. Keep this tab open.');
 }
}

function refreshTeacher() {
 const teacher = ai.role === 'teacher', signedIn = !!ai.token;
 const canDraft = !!(teacher ? ai.config.generationEnabled : ai.config.studentGenerationEnabled);
 const administrator = teacher && !!ai.teacher?.isAdmin;
 $('teacher-operations').hidden = !administrator;
 $('teacher-open-invitations').hidden = !administrator;
 $('teacher-open-drafting').disabled = !teacher || !canDraft || !selectedList();
 $('teacher-account').hidden = !teacher || !signedIn;
 refreshTeacherLogin();
 if (entryPage === 'teacher') {
  const toolsTitle = 'API keys';
  $('setup-word-selection-title').closest('.stack').hidden = true;
  $('open-teacher').textContent = toolsTitle;
 }
 $('teacher-logout').hidden = !signedIn;
 $('teacher-workspace-logout').hidden = !signedIn;
 $('teacher-url').disabled = signedIn;
 $('teacher-secret').disabled = signedIn;
 $('teacher-login').disabled = signedIn;
 $('teacher-keys-save').disabled = !signedIn;
 $('teacher-test-keys').disabled = !signedIn;
 $('preset-save').disabled = !signedIn || !!(pendingPresetSave && samePreferenceOwner(pendingPresetSave));
 $('class-login').disabled = signedIn;
 $('teacher-job').hidden = !signedIn || !canDraft && !ai.job;
 $('teacher-draft-form').hidden = !canDraft;
 $('teacher-admin').hidden = !teacher;
 $('ai-context-wrap').hidden = !teacher;
 $('vocab-regenerate').hidden = !teacher || !canDraft;
 $('vocab-regenerate').disabled = !editorRecords.find(row => row.word === $('vocab-word').value)?.vocabulary;
 updateTroyControls();
 const list = selectedList(), selected = teacher ? list?.words.length || 0 : selectedWords().length;
 $('teacher-drafting-info').hidden = !signedIn || canDraft;
 $('teacher-drafting-status').textContent = teacher && ai.config.draftingAvailable
  ? 'AI drafting is paused. You can edit vocabulary by hand and still create student links.'
  : 'AI drafting is off. You can edit vocabulary by hand and still create student links.';
 $('teacher-write-vocabulary').disabled = !list;
 $('teacher-selection').textContent = !list ? 'Create a set to draft vocabulary.' : !selected
  ? 'Add words to the set to draft vocabulary.' : selected + (selected === 1 ? ' word in ' : ' words in ') + list.name + '. Drafts save automatically; review them before sharing.';
 const active = ai.job && ['ready', 'processing', 'paused'].includes(ai.job.status);
 const interrupted=jobNeedsContinue(),waiting=ai.job?.status==='paused' && jobCanContinue(ai.job) && !interrupted;
 $('ai-generate').disabled = !!pendingGeneration || !canDraft || !selected || active && !interrupted || (active || interrupted) && ai.listId!==list?.id;
 $('teacher-job-actions').hidden = !ai.job;
 $('ai-pause').hidden = !active || interrupted || ai.job?.status === 'paused' && !waiting;
 $('ai-resume').hidden = !canDraft || ai.job?.status !== 'paused' && !interrupted || waiting;
 $('ai-cancel').hidden = !active;
 $('ai-apply').hidden = teacher || !ai.job?.words.length || ai.reviewDrafts === ai.job.words.length;
 $('ai-retry-words').hidden = !canDraft || active || !ai.job?.failedWords.length;
 $('ai-review-saved').hidden = !ai.reviewDrafts;
 renderSharing();
 $('ai-drafting-controls').hidden = !ai.config.draftingAvailable;
 $('ai-stop').textContent = ai.config.generationEnabled ? 'Pause AI drafting' : 'Resume AI drafting';
 if (ai.job) {
  const {counts, status: current, message, retryAt, failedWords, manualPause} = ai.job;
  const waiting=current==='paused' && retryAt && !manualPause && !interrupted;
  $('ai-progress').textContent = counts.cached + counts.generated + ' of ' + counts.total + ' ready · ' +
   counts.cached + ' cached · ' + counts.generated + ' generated · ' + counts.failed + ' failed · ' + (interrupted?'stopped':waiting?'waiting to continue':current) +
   (message ? ' · ' + message : '') + (interrupted?' Completed words are saved. Choose Continue sentences and audio to finish.':waiting?' Completed words are saved. Continues automatically at '+new Date(retryAt).toLocaleTimeString()+'.':
    retryAt && retryAt > Date.now() ? ' Retry after ' + new Date(retryAt).toLocaleTimeString() + '.' : '') +
   (failedWords?.length ? ' Failed: ' + failedWords.join(', ') + '.' : '');
 } else $('ai-progress').textContent = '';
 renderTeacherView($('teacher-dialog').dataset.view || 'setup');
}

function applyJob(job) {
 if (ai.job?.id !== job.id) {ai.reviewDrafts = 0;delete ai.interruptedJob;}
 if(job.status==='cancelled')delete ai.interruptedJob;
 ai.job = job;
 saveJob();
 refreshTeacher();
}

function jobCanContinue(job) {
 return ['ready','processing'].includes(job?.status) || job?.status==='paused' && Number.isFinite(job.retryAt) && job.retryAt>0 && !job.manualPause;
}
function jobNeedsContinue() {
 return !!ai.job && (jobCanContinue(ai.job) || ai.interruptedJob===ai.job.id) && (!Number.isFinite(ai.runningGeneration) || ai.runningGeneration!==ai.generation);
}
async function runJob() {
 const version = ++ai.generation, id = ai.job.id, token = ai.token, root = ai.root, owner=state;
 const current=()=>version===ai.generation && ai.token===token && ai.root===root && state===owner && ai.job?.id===id;
 ai.runningGeneration=version;delete ai.interruptedJob;
 try {
 refreshTeacher();
 while (current() && jobCanContinue(ai.job)) {
  if(ai.role==='teacher' && ai.autoApply)await applyTeacherDrafts();
  if(!current())return;
  const delay = Number.isFinite(ai.job.retryAfterMs) ? ai.job.retryAfterMs : ai.job.retryAt ? ai.job.retryAt - Date.now() : 0;
  if (delay > 0 || ai.job.status === 'processing') {
   await new Promise(resolve => setTimeout(resolve, Math.max(500, Math.min(delay, 5000))));
   if (!current()) return;
   const snapshot = await service('/jobs/' + encodeURIComponent(id), {root, token});
   if (!current()) return;
   applyJob(snapshot);
   continue;
  }
  const job = await service('/jobs/' + encodeURIComponent(id) + '/step', {root, token, method: 'POST'});
  if (!current()) return;
  applyJob(job);
 }
 if (current() && ai.role === 'teacher' && ai.autoApply) await applyTeacherDrafts();
 } catch(error) {
  if(current())ai.interruptedJob=id;
  throw error;
 } finally {
  if(ai.runningGeneration===version){delete ai.runningGeneration;refreshTeacher();}
 }
}

const teacherAction = task => async event => {
 const token = ai.token;
 if (event) event.preventDefault();
 try { await task(event); } catch (error) { if (ai.token === token) teacherStatus(error.message); }
};

async function jobAction(action) {
 const {root,token} = ai;
 const id = ai.job?.id;
 if (!id) return;
 const generation=++ai.generation,owner=state;
 const readFirst=action==='resume' && ai.job.status!=='paused';
 const job = await service('/jobs/' + encodeURIComponent(id) + (readFirst?'':'/'+action), {root,token,method:readFirst?'GET':'POST'});
 if (ai.token !== token || ai.root!==root || state!==owner || ai.generation!==generation || ai.job?.id!==id) return;
 applyJob(job);
 if (action === 'resume') await runJob();
}

function aiSettings() {
 if (!validateGenerationForm(true)) throw Error($('teacher-settings-status').textContent);
 const settings = {...(GenerationSettings.validate(selectedList()?.generationSettings) || readGenerationForm('ai')),...normalDraftingOptions};
 if (ai.role !== 'teacher') {settings.context='';settings.sense='';}
 return settings;
}

function publicPackLink(id, root) {
 const site = new URL('practice/', entryPage === 'offline' ? 'https://wordlab.mtomlinson.ca/' : location.href);
 const args = new URLSearchParams({pack: id});
 if (root !== ONLINE_CONFIG) args.set('service', root);
 site.hash = args.toString();
 return site.href;
}

function updateTeacherSelection(list, records) {
 hydrateGenerationSettings(list);
 if (sharing.list===list && records) {sharing.records=records;renderSharing();}
 if (entryPage !== 'teacher') return;
 $('teacher-open-publishing').disabled = !list;
 $('teacher-open-drafting').disabled = !list || ai.role !== 'teacher' || !ai.config.generationEnabled;
 renderPrivateAudio(); watchPrivateAudio();
 const summary = records && SharedReview.sharingContent(records, 'mixed');
 $('setup-set-summary').textContent = !list ? '' : list.words.length + (list.words.length === 1 ? ' word' : ' words') +
  (summary ? ' · ' + summary.approved.length + ' with approved vocabulary · ' + summary.drafts.length + ' to review' : '');
}

function linkPracticeOptions() {
 return {mode:$('shared-mode').value,allowHints:$('shared-hints').checked,
  retypeOnMiss:$('shared-retype').checked,allowVariants:$('shared-variants').checked};
}
function linkOptionsMatch(options) {
 const current=linkPracticeOptions();
 return Object.keys(current).every(key=>current[key]===options[key]);
}
function linkLookupProblem() {
 return sharing.linkLookup==='loading'?'Loading existing link settings…':sharing.linkLookup==='error'?
  'Could not load existing link settings. Retry loading the link before sharing.':'';
}

function renderSharingBlockers(info,mode) {
 const host=$('ai-publish-blockers'),list=sharing.list,owner=state;
 host.replaceChildren();host.hidden=true;
 if(!info || !list)return;
 const groups=[
  ['Needs approval',row=>mode!=='spelling' && isVocabularyDraft(row)],
  ['Needs spelling sentence',row=>mode!=='vocabulary' && !row.spelling],
  ['Needs recording',row=>mode!=='vocabulary' && row.spelling && workspaceSpellingState(list,row,sharing.records.indexOf(row)).label!=='Ready'],
  ['Needs vocabulary',row=>mode!=='spelling' && !info.approved.length && !info.drafts.length && !row.vocabulary]
 ];
 for(const [label,needed] of groups) {
  const words=sharing.records.filter(needed);
  if(!words.length)continue;
  const line=document.createElement('p'),title=document.createElement('strong');title.textContent=label+':';line.append(title);
  for(const row of words) {
   const link=document.createElement('a');link.textContent=row.word;
   const audio=label==='Needs spelling sentence' || label==='Needs recording';
   link.href=(audio?'#workspace-audio-word-':'#workspace-word-')+sharing.records.indexOf(row);
   link.onclick=teacherAction(async()=>{
    if(state!==owner || sharing.list!==list || $('shared-mode').value!==mode)throw Error('The set changed. Check the current sharing requirements.');
    if(!sharing.records?.some(current=>current.word===row.word && needed(current))) {renderSharing();return;}
    await revealWorkspaceWord(row.word,audio);
   });
   line.append(link);
  }
  host.append(line);host.hidden=false;
 }
}

function renderSharing() {
 const mode = $('shared-mode').value;
 $('shared-practice-summary').textContent='· '+($('shared-hints').checked?'Hints on':'Hints off')+' · '+($('shared-retype').checked?'Corrections on':'Corrections off');
 const info = sharing.records && SharedReview.sharingContent(sharing.records, mode);
 const {approved, drafts, missing} = info || {approved:[], drafts:[], missing:[]};
 const clips = sharing.list?.audioStatus?.recordings || [];
 const required = clips.filter(clip=>mode !== 'spelling' || /-s$/.test(clip.key));
 const lookupProblem=linkLookupProblem();
 const audioReady = !ai.teacher ||
  required.length >= (sharing.list?.words.length || 0) && required.every(clip=>clip.status === 'ready');
 const sentenceReady=mode==='vocabulary' || !!sharing.records?.every(row=>row.spelling);
 const shareReady = !!info?.ready && sentenceReady && !publishing && !lookupProblem && audioReady && !sharing.list?.remoteConflict && !workspaceSavePending();
 const needsReview = !!info && mode !== 'spelling' && !info.ready;
 const existingLink=!!ai.published && ai.publishedListId===sharing.list?.id;
 if(!existingLink) { $('ai-qr-result').replaceChildren(); $('ai-qr-result').hidden=true; }
 const hasLink = !lookupProblem && currentStudentLink();
 const legacyRules=existingLink && (typeof ai.publishedRetype!=='boolean' || typeof ai.publishedVariants!=='boolean');
 $('ai-publish-readiness').textContent = sharing.list?.remoteConflict ? 'This set has a version conflict. Export a backup, then use Tools → Recover saved sets. Your published link is unchanged.' : workspaceApproval ? 'Approving vocabulary…' : workspaceSavePending() ? 'Save or discard unfinished word and pronunciation edits before sharing this set.' : lookupProblem || (!sharing.list ? 'Create or select a set first.' :
  !info ? 'Checking which words are ready…' : !sentenceReady ? 'Prepare a spelling sentence for every word before creating or updating this link. Use Prepare spelling sentences, or enter sentences under each word.' : info.ready && !audioReady ?
    (!ai.config.dictationEnabled ? ai.keys?.openrouter ? 'Paul audio is unavailable. Check API keys and retry before creating this student link.' : 'Connect OpenRouter in API keys to prepare paid Paul recordings before creating this student link.' : 'Waiting for recordings. Check Audio above, or open Recording details to retry.') : mode === 'spelling' ?
   'Ready to share. Students will spell all ' + info.words.length + ' words.' : drafts.length ?
    'Review and approve the remaining vocabulary drafts before sharing.' : !approved.length ?
     'Add and approve vocabulary, or choose Spelling to share this word list.' : mode === 'mixed' ?
      'Ready to share. All ' + info.words.length + (info.words.length === 1 ? ' word is' : ' words are') +
       ' included for spelling. ' + approved.length + (approved.length === 1 ? ' also has' : ' also have') + ' vocabulary.' +
       (missing.length ? ' Remaining words are spelling only.' : '') :
      'Ready to share. Students will practice ' + approved.length + (approved.length === 1 ? ' word' : ' words') + ' with approved vocabulary.');
 if(legacyRules && !lookupProblem)$('ai-publish-readiness').textContent+=' This older link still works. Update the student link to save the explicit student rules shown here.';
 $('ai-publish-readiness').className = needsReview ? 'notice' : 'hint';
 renderSharingBlockers(info,mode);renderWorkspaceApprovals();
 $('ai-vocabulary-details').hidden = !info || mode === 'spelling';
 $('ai-vocabulary-words').textContent = [['Approved', approved], ['Needs review', drafts], ['No vocabulary', missing]]
  .filter(([, words]) => words.length).map(([label, words]) => label + ': ' + words.join(', ')).join('\n');
 $('ai-publish-review').hidden = !needsReview;
 $('ai-publish-review').textContent = drafts.length ? 'Review drafts' : 'Add vocabulary';
 $('ai-publish-readiness').hidden = false;
 $('ai-share-help').hidden = hasLink;
 $('ai-publish').hidden = hasLink;
 $('ai-publish').textContent=hasLink?'Copy student link':existingLink?'Update student link':'Create student link';
 $('ai-publish').disabled = hasLink ? publishing : !shareReady;
 $('ai-share').hidden=false;
 $('workspace-unshared').hidden=!existingLink || hasLink;
 $('workspace-unshared').textContent='Changes not shared yet. Students still use the last published version.';
 const audioStatus = existingLink && ai.audioStatus;
 const pending = audioStatus?.pending;
 const incomplete = audioStatus && audioStatus.ready < audioStatus.total;
 const waitingForAudio = !!pending || !!incomplete && !!ai.config.dictationEnabled;
 if(hasLink)$('ai-publish').disabled=publishing || waitingForAudio;
 $('ai-preview').textContent=hasLink?'Preview shared set':'Preview draft (device voice)';
 $('ai-preview').disabled = workspaceSavePending() || !!lookupProblem || (entryPage === 'teacher' ? !info?.ready || publishing : !hasLink || !!pending);
 $('ai-link-actions').hidden = !existingLink;
 $('ai-student-link').value = existingLink ? ai.published : '';
 $('ai-share').disabled = !existingLink || waitingForAudio;
 $('ai-qr').disabled = !existingLink || waitingForAudio;
 $('ai-share-audio').hidden = !ai.config.dictationEnabled;
 $('ai-prepare-audio').hidden = !incomplete || !!pending;
 $('ai-audio-status').textContent = !audioStatus ? '' : pending
  ? 'Preparing practice audio. ' + audioStatus.ready + ' of ' + audioStatus.total + ' recordings ready. You can close this tab.'
  : incomplete ? audioStatus.ready + ' of ' + audioStatus.total + ' recordings are ready. Retry to prepare the remaining recordings.'
  : 'Practice audio is ready.';
 $('shared-mode').disabled = publishing || !!lookupProblem;
 $('shared-hints').disabled = publishing || !!lookupProblem || mode === 'spelling';
 $('shared-retype').disabled=publishing || !!lookupProblem || mode==='vocabulary';
 if($('shared-retype-row'))$('shared-retype-row').hidden=mode==='vocabulary';
 $('shared-variants').disabled=publishing || !!lookupProblem || mode==='spelling';
 if($('shared-variants-row'))$('shared-variants-row').hidden=mode==='spelling';
 $('shared-hints-row').hidden = mode === 'spelling';
 renderSetWorkspace();
}

function watchPracticeAudio() {
 clearTimeout(audioStatusTimer);
 if (!ai.audioStatus?.pending) return;
 const {published, root, token} = ai;
 const id = new URLSearchParams(new URL(published).hash.slice(1)).get('pack');
 audioStatusTimer = setTimeout(async () => {
  if (ai.published !== published || ai.token !== token) return;
  try {
   const {audioStatus} = await service('/packs/' + encodeURIComponent(id), {root, token});
   if (ai.published === published && ai.token === token) {
    ai.audioStatus = audioStatus;
    renderSharing();
   }
  } catch {}
  if (ai.published === published && ai.token === token) watchPracticeAudio();
 }, 3500);
}

async function showTeacherTools(view = 'tools') {
 if(!$('prepare-share-screen').hidden && view!=='workspace' && !canLeaveSpellingAudio())return;
 if(view==='admin')view='prepare';
 if(view==='workspace' && (!selectedList() || ai.role!=='teacher' || !ai.token))return;
 if(ai.role!=='teacher')for(const [section,home] of workspaceHomes)home?.append($(section));
 if(view==='tools' && ai.role==='teacher')view='setup';
 $('tools-dialog').close();
 if (!$('teacher-url').value) $('teacher-url').value = ONLINE_CONFIG;
 const list = selectedList(), changedSet = sharing.list !== list;
 const current = {list, records:null,linkOptionsInitialized:!changedSet && sharing.linkOptionsInitialized,
  linkLoaded:!changedSet && sharing.linkLoaded,linkOptionsTouched:!changedSet && sharing.linkOptionsTouched,
  linkLookup:!changedSet && sharing.linkLookup};
 if(['share','workspace'].includes(view) && !current.linkLoaded && list && ai.token)current.linkLookup='loading';
 sharing = current;
 if (changedSet) {
  $('ai-publish-status').textContent = '';
  $('ai-qr-result').replaceChildren(); $('ai-qr-result').hidden = true;
 }
 if(['share','workspace'].includes(view) && !current.linkOptionsInitialized) {
  $('shared-hints').checked=true;
  $('shared-retype').checked=state.settings.retypeOnMiss!==false;
  $('shared-variants').checked=state.settings.allowVariants===true;
  current.linkOptionsInitialized=true;
 }
 const dialog = $('teacher-dialog');
 dialog.dataset.view = view;
 dialog.querySelector('#teacher-operations').open = view==='administration';
 if (!['share','workspace'].includes(view)) teacherStatus('');
 refreshTeacher();
 if(view==='workspace') {
  dialog.close();mountSetWorkspace();show('prepare-share-screen');
  if(!workspaceEdit || workspaceEdit.list!==list || workspaceEdit.owner!==state || workspaceEdit.token!==ai.token) {
   workspaceEdit={list,owner:state,token:ai.token,revision:0,pending:false,error:''};
   $('workspace-name').value=list.name;$('workspace-words').value=list.words.join('\n');
   $('workspace-word-status').textContent='Settings and words save automatically.';
   $('workspace-review').hidden=true;
  }
  $('workspace-title').focus();
 } else dialog.showModal();
 if(view==='presets') {
  writeGenerationForm('preset',presetForGrade(Number($('preset-grade').value)||5));
  try { await loadTeacherPreferences(); } catch(error) { if(sharing===current)$('preset-status').textContent='Could not load saved defaults. Built-in defaults are available. '+error.message; }
 }
 try {
  if(view==='workspace' && ai.listId===list?.id && ai.job?.status==='complete' && ai.reviewDrafts!==ai.job.words.length)
   await applyTeacherDrafts();
  const rows = list ? await loadVocabulary(list) : null;
  if (sharing !== current) return;
  current.records = rows;
  if (changedSet && rows) $('shared-mode').value = rows.some(row => row.vocabulary) ? 'mixed' : 'spelling';
  renderSharing();
  if(view==='workspace') {renderTeacherView('workspace');$('workspace-vocabulary').open=false;}
  if (['share','workspace'].includes(view) && !current.linkLoaded && rows && ai.token) {
   const {token, root} = ai;
   const options=linkPracticeOptions(), generation=ai.linkGeneration || 0;
   const id = Dictation.canonicalPackId(list.packId) || list.id;
   let saved;
   try { saved=await service('/packs/' + encodeURIComponent(id), {root, token}); }
   catch(error) {
    if(sharing!==current || ai.token!==token || !(dialog.open || !$('prepare-share-screen').hidden))return;
    current.linkLookup=error.status===404?'missing':'error';
    current.linkLoaded=error.status===404;renderSharing();return;
   }
   if (sharing !== current || ai.token !== token || !(dialog.open || !$('prepare-share-screen').hidden)) return;
   if((ai.linkGeneration || 0)!==generation || publishing) {current.linkLookup='error';renderSharing();return;}
   if(saved?.visibility!=='public') {current.linkLookup='missing';current.linkLoaded=true;renderSharing();return;}
   const {pack, practice, audioStatus} = saved;
   const remote=Vocabulary.validatePack(pack);
   if(remote.id!==id)throw Error('The service returned another set’s student link.');
   const local = outputPack(list, SharedReview.sharingContent(rows, practice.mode).words);
   if(!current.linkOptionsTouched && linkOptionsMatch(options)) {
    $('shared-mode').value = practice.mode;
    $('shared-hints').checked = practice.allowHints;
    if(typeof practice.retypeOnMiss==='boolean')$('shared-retype').checked=practice.retypeOnMiss;
    if(typeof practice.allowVariants==='boolean')$('shared-variants').checked=practice.allowVariants;
   }
   current.linkLoaded=true;current.linkLookup='ready';
   Object.assign(ai, {published:publicPackLink(id, root), publishedName:remote.name, publishedListId:list.id, publishedMode:practice.mode,
    publishedHints:practice.allowHints,publishedRetype:practice.retypeOnMiss,publishedVariants:practice.allowVariants,
    publishedUpdatedAt:JSON.stringify(local)===JSON.stringify(remote)?list.updatedAt:null, audioStatus});
   renderSharing();
   if(view==='workspace')$('workspace-vocabulary').open=false;
   watchPracticeAudio();
  }
 } catch (error) { if(sharing===current){current.linkLookup='error';renderSharing();} }
}

function showTeacherEntry() {
 if (ai.role === 'teacher' && ai.token) {
  $('setup-title').textContent = 'Teacher workspace';
  $('setup-practice-settings').hidden = true;
  $('reset-progress').hidden = true;
  $('open-report').hidden = true;
  $('teacher-workspace-actions').hidden = false;
  $('teacher-workspace-logout').hidden = false;
  $('setup-word-selection-title').textContent = 'Words for AI drafting';
  $('setup-word-selection-help').textContent = 'Prepare vocabulary for the set, review its drafts, then create a student link. Spelling links include every word.';
  renderSetup();
  show('setup-screen');
  $('setup-list-label').textContent = 'Practice set';
  $('new-list').textContent = 'Create a set';
  $('edit-list').textContent = 'Edit words';
  $('delete-list').textContent = 'Delete private set';
  $('open-vocabulary').textContent = 'Edit vocabulary';
  $('open-vocabulary').hidden = true;
  $(selectedList() ? 'list-select' : 'new-list').focus();
  return;
 }
 const form = $('teacher-connect');
 $('teacher-signin-slot').append(form);
 $('teacher-url').value = ONLINE_CONFIG;
 $('teacher-url-field').hidden = true;
 $('teacher-secret-label').textContent = 'Teacher password';
 $('teacher-secret').autocomplete = 'current-password';
 $('class-login').hidden = true;
 $('teacher-login').textContent = 'Sign in';
 refreshTeacher();
 show('teacher-signin-screen');
 refreshTeacherLogin();
 $(invitationToken() || $('teacher-login-kind').value === 'teacher' ? 'teacher-username' : 'teacher-secret').focus();
}

function initTeacher() {
 globalThis.addEventListener?.('beforeunload',event=>{if(hasSpellingDrafts(sharing.list)){event.preventDefault();event.returnValue='';}});
 initTeacherViewNavigation();
 $('workspace-teacher-settings').onclick=()=>showTeacherTools('settings');
 $('tools-open-presets').onclick=()=>showTeacherTools('presets');
 $('workspace-fix-keys').onclick=()=>showTeacherTools('setup');
 $('teacher-settings-back').onclick=()=>showTeacherTools('settings');
 for(const [id,view] of [['settings-connections','setup'],['settings-presets','presets'],['settings-administration','administration']])
  $(id).onclick=teacherAction(async()=>{await showTeacherTools(view);if(view==='administration')await refreshTeacherAccounts();});
 $('teacher-dialog').addEventListener('close',()=>{
  if(!$('prepare-share-screen').hidden && ai.token && $('teacher-dialog').dataset.view!=='workspace') {
   if(sharing.linkLookup==='loading' && !sharing.linkLoaded)showTeacherTools('workspace');
   else renderTeacherView('workspace');
  }
 });
 for(const id of ['workspace-name','workspace-words']) $(id).oninput=()=>{
  if(!workspaceEdit)return;
  workspaceEdit.revision++;workspaceEdit.pending=true;workspaceEdit.error='';
  $('ai-publish-status').textContent='';$('ai-qr-result').hidden=true;
  clearTimeout(workspaceSaveTimer);
  const valid=validateWorkspaceWords();
  if(valid){$('workspace-word-status').textContent='Saving changes…';workspaceSaveTimer=setTimeout(flushWorkspaceWords,500);}
  renderSharing();
 };
 $('workspace-save-retry').onclick=flushWorkspaceWords;
 $('workspace-refresh-link').onclick=()=>showTeacherTools('workspace');
 $('workspace-back').onclick=async()=>{if(!await leaveTeacherSetWorkspace())return;renderSetup();show('setup-screen');$('teacher-open-publishing').focus();};
 $('workspace-edit-vocabulary').onclick=teacherAction(async()=>{
  if(workspaceSavePending())return;
  $('workspace-vocabulary').open=true;
  const filter=sharing.records?.some(row=>row.vocabulary && row.vocabulary.status!=='approved')?'draft':'';
  await openVocabularyEditor(filter,true);
 });
 $('workspace-approve-all').onclick=teacherAction(async()=>{
  const owner=state,list=sharing.list;
  try {await approveWorkspaceVocabulary();}
  finally {if(state===owner && sharing.list===list)($('workspace-approve-all').disabled?$('workspace-review-count'):$('workspace-approve-all')).focus();}
 });
 $('teacher-open-drafting').onclick = ()=>showTeacherTools('workspace');
 $('teacher-open-connections').onclick = ()=>showTeacherTools('setup');
 $('teacher-open-presets').onclick = ()=>showTeacherTools('presets');
 $('teacher-open-invitations').onclick = teacherAction(async ()=>{await showTeacherTools('administration');await refreshTeacherAccounts();});
 $('open-teacher').onclick = () => showTeacherTools(ai.role==='teacher'?'setup':'tools');
 $('preset-grade').onchange=()=>{++presetEditVersion;writeGenerationForm('preset',presetForGrade(Number($('preset-grade').value)));$('preset-status').textContent='';};
 $('preset-form').oninput=()=>{++presetEditVersion;};
 $('preset-form').onsubmit=teacherAction(saveTeacherPreset);
 for(const suffix of Object.values(generationFields)) {
  const input=$('ai-'+suffix); if(!input)continue;
  input.addEventListener('input',()=>persistSetGenerationSettings(false));
  input.addEventListener('change',()=>persistSetGenerationSettings(true));
 }
 $('teacher-open-publishing').onclick = () => showTeacherTools('workspace');
 $('teacher-write-vocabulary').onclick = () => {
  if(!$('prepare-share-screen').hidden){$('workspace-edit-vocabulary').click();return;}
  $('teacher-dialog').close();
  openVocabularyEditor();
 };
 $('ai-review-saved').onclick = async () => {
  const list = state.lists.find(row => row.id === ai.listId);
  if (!list) { teacherStatus('This set was deleted.'); return; }
  if(!$('prepare-share-screen').hidden && sharing.list===list){await openVocabularyEditor('draft',true);return;}
  $('teacher-dialog').close();
  listId = list.id;
  renderSetup();
  await openVocabularyEditor('draft');
 };
 for (const id of ['shared-mode', 'shared-hints','shared-retype','shared-variants']) $(id).onchange = () => {
  sharing.linkOptionsTouched=true;
  if(id==='shared-mode')$('workspace-vocabulary').open=$('shared-mode').value!=='spelling';
  $('ai-publish-status').textContent = '';
  $('ai-qr-result').hidden = true;
  renderSharing();
 };
 let returnToSharing = '';
 $('ai-publish-review').onclick = async event => {
  const preferred=typeof event==='string'?event:'';
  const dialog = $('teacher-dialog');
  const info = SharedReview.sharingContent(sharing.records, $('shared-mode').value);
  const filter=preferred?'':info.drafts.length?'draft':'missing';
  if(!$('prepare-share-screen').hidden){$('workspace-vocabulary').open=true;await openVocabularyEditor(filter,true,preferred);return;}
  const view = dialog.dataset.view;
  dialog.close();
  if (await openVocabularyEditor(filter,false,preferred)) {
   returnToSharing = view;
   $('vocab-close').textContent = 'Back to sharing';
  } else showTeacherTools(view);
 };
 $('vocab-dialog').addEventListener('close', () => {
  if (!returnToSharing || $('vocab-dialog').open) return;
  const view = returnToSharing; returnToSharing = '';
  $('vocab-close').textContent = 'Close';
  $('ai-publish-status').textContent = '';
  showTeacherTools(view);
 });
 $('teacher-workspace-logout').onclick = () => $('teacher-logout').click();
 $('teacher-close').onclick = () => $('teacher-dialog').close();
 $('teacher-login-kind').onchange = refreshTeacherLogin;
 initTeacherAccounts();
 $('teacher-connect').onsubmit = teacherAction(async event => {
  if (ai.token) return;
  const request = ++teacherLoginRequest, previousState = state, previousKey = KEY;
  const root = serviceOrigin($('teacher-url').value);
  const role = event.submitter?.id === 'class-login' ? 'class' : 'teacher';
  const owner = $('teacher-login-kind').value === 'owner', invite = invitationToken();
  const password = $('teacher-secret').value;
  $('teacher-secret').value = '';
  if (!password) throw Error('Enter your password or class access code.');
  const username = $('teacher-username').value.trim(), name = $('teacher-name').value.trim();
  $('teacher-login').disabled = true;
  let response;
  try {
   const path = role === 'class' ? '/access' : invite ? '/teacher/accept' : owner ? '/admin/access' : '/teacher/login';
   const recovery = role === 'class' ? await getStore().then(store=>store.get(CLASS_RECOVERY)).catch(()=>null) : null;
   if (request !== teacherLoginRequest) return;
   const body = role === 'class' ? {code:password.trim(),...(recovery?.root===root?{previousToken:recovery.token}:{})} : invite ? {invite,username,name,password} : owner ? {secret:password} : {username,password};
   response = await service(path,{root,token:'',method:'POST',body});
  } finally { if (request === teacherLoginRequest) $('teacher-login').disabled = false; }
  if (request !== teacherLoginRequest) return;
  if (role === 'teacher' && !response.teacher?.id) throw Error('The service did not identify this teacher. Update the service before signing in.');
  resetTeacherWorkspace();
  ai = {...ai,root,role,token:response.token,teacher:response.teacher,config:response.config || {},job:null,listId:'',published:''};
  KEY = role === 'teacher' ? teacherStorageKey() : previousKey;
  if (role === 'teacher') await loadTeacherWorkspace();
  else { state = previousState; listId = state.lists[0]?.id || ''; }
  if (request !== teacherLoginRequest || ai.token !== response.token) return;
  if (invite) { const hash = new URLSearchParams(location.hash.slice(1)); hash.delete('invite'); history.replaceState(null,'',location.pathname+location.search+(hash.size?'#'+hash:'')); }
  if (role === 'teacher') {
   try {
    const profile = await service('/teacher/profile');
    if (request !== teacherLoginRequest || ai.token !== response.token) return;
    renderTeacherProfile(profile); await restoreTeacherSets();
    try { await loadTeacherPreferences(); } catch(error) { if(ai.token===response.token)teacherStatus('Saved grade defaults could not load. Built-in defaults are available.'); }
   }
   catch (error) { teacherStatus('Signed in. Saved sets could not reload. ' + error.message); }
  } else {
   const classStore = await getStore();
   const config = await service('/config',{root,token:response.token});
   if (request !== teacherLoginRequest || ai.token !== response.token) return;
   ai.config = config; await classStore.put(CLASS_RECOVERY,{root,token:response.token}).catch(()=>{});
  }
  if (request !== teacherLoginRequest || ai.token !== response.token) return;
  if(role==='teacher' && typeof loadTeacherLibrary==='function')await loadTeacherLibrary();
  if(request!==teacherLoginRequest || ai.token!==response.token)return;
  const reference = JSON.parse(localStorage.getItem(generationStorageKey()) || 'null');
  try { await restoreTeacherGeneration(reference); }
  catch (error) { if (ai.token === response.token) teacherStatus('Previous job could not be reopened. '+error.message); }
  if (request !== teacherLoginRequest || ai.token !== response.token) return;
  refreshTeacher();
  const shared = new URLSearchParams(location.hash.slice(1));
  if (entryPage === 'teacher' && !shared.has('pack')) showTeacherEntry();
  else if (shared.has('pack') && serviceOrigin(shared.get('service') || ONLINE_CONFIG) === root) { $('teacher-dialog').close(); await openSharedReview(); }
  if (invite) { await showTeacherTools('setup'); teacherStatus('Account created. Add Groq for vocabulary text and OpenRouter for paid Paul recordings.'); $('teacher-groq-key').focus(); }
 });
 $('teacher-logout').onclick = () => {
  ++teacherLoginRequest;
  if (ai.role === 'class') getStore().then(store=>store.remove(CLASS_RECOVERY)).catch(()=>{});
  const root = ai.root, generation = ai.generation + 1;
  ai = {root,token:'',role:'',config:{},job:null,listId:'',published:'',generation};
  resetTeacherWorkspace(); KEY = entryPage === 'teacher' ? 'spell.teacher.signed-out' : 'spell.state';
  $('ai-context').value = ''; $('ai-qr-result').replaceChildren(); $('ai-qr-result').hidden = true;
  $('ai-usage-result').textContent = '';
  for (const id of ['teacher-groq-status','teacher-openrouter-status','teacher-account-name','teacher-account-status','teacher-invite-status','ai-progress','teacher-private-audio-status']) $(id).textContent = '';
  $('teacher-login-kind').value = invitationToken() ? 'teacher' : 'owner';
  teacherStatus('Signed out.'); refreshTeacher();
  if (entryPage === 'teacher') showTeacherEntry();
  else { state = loadState(); listId = state.lists[0]?.id || ''; renderSetup(); }
 };
 $('workspace-prepare-spelling').onclick = teacherAction(prepareSpellingSentences);
 $('workspace-audio-filter').onchange=filterWorkspaceAudio;
 $('workspace-retry-audio').onclick=teacherAction(async()=>{
  const list=sharing.list,owner=state,token=ai.token;
  if(!list || workspaceSavePending() || pendingGeneration || list.audioStatus?.pending)return;
  const request={list};pendingGeneration=request;renderSetWorkspace();
  try {await retrySetAudio(list,{root:ai.root,token,owner});}
  finally {if(pendingGeneration===request)pendingGeneration=null;if(state===owner && ai.token===token)renderSetWorkspace();}
 });
 $('ai-generate').onclick = teacherAction(async () => {
  if(pendingGeneration || ['ready','processing'].includes(ai.job?.status) && !jobNeedsContinue())return;
  if(workspaceSavePending())throw Error('Finish saving valid words before generating vocabulary.');
  const {root,token} = ai, owner = state;
  const list = selectedList();
  if(!list)return;
  if (!canLeaveVocabularyEditor()) return;
  if(ai.job?.status==='paused' || jobNeedsContinue()) {
   if(ai.listId!==list.id)return;
   const request={list};pendingGeneration=request;
   try {
    await closeVocabularyEditor(true);
    if(ai.token!==token || state!==owner || selectedList()!==list)return;
    await jobAction('resume');
    if(ai.token===token && state===owner && selectedList()===list)await retrySetAudio(list,{root,token,owner});
   } finally {if(pendingGeneration===request)pendingGeneration=null;if(ai.token===token && state===owner)refreshTeacher();}
   return;
  }
  const request={list,stamp:list.updatedAt,version:list.packVersion,settings:aiSettings()};
  pendingGeneration=request;$('ai-generate').disabled=true;
  try {
   await closeVocabularyEditor(true);
   $('workspace-vocabulary').open = true;
   renderWorkspaceVocabulary();
   const records = ai.role === 'teacher' ? await loadVocabulary(list) : selectedRecords();
   if(ai.token!==token || state!==owner || selectedList()!==list || list.updatedAt!==request.stamp || list.packVersion!==request.version || workspaceSavePending())return;
   const words=records.filter(needsSentences).map(row=>row.word);
   if(ai.role==='teacher') {
    await autosaveTeacherSet(list);
    if(ai.token!==token || state!==owner || selectedList()!==list || list.updatedAt!==request.stamp || list.packVersion!==request.version || workspaceSavePending())return;
   }
   if(!words.length) {
    if(ai.role==='teacher')await retrySetAudio(list,{root,token,owner});
    return;
   }
   ai.listId = list.id;
   ai.autoApply = true; ai.recoveringJob = false;
   const definitions=ai.role==='teacher'?sentenceDefinitions(records):[];
   const job = await service('/generate', {root,token,method: 'POST', body: {words, settings: request.settings,...(definitions.length?{definitions}:{})}, requestId: newListId()});
   if (ai.token !== token || state !== owner || !owner.lists.includes(list)) return;
   ai.listId=list.id;
   applyJob(job);
   await runJob();
   if(ai.role==='teacher' && ai.token===token && state===owner && selectedList()===list) {
    await autosaveTeacherSet(list);
    if(ai.token===token && state===owner && selectedList()===list)await retrySetAudio(list,{root,token,owner});
   }
  } finally { if(pendingGeneration===request)pendingGeneration=null;if(ai.token===token && state===owner)refreshTeacher(); }
 });
 for (const action of ['pause', 'resume', 'cancel']) $('ai-' + action).onclick = teacherAction(() => jobAction(action));
 $('ai-apply').onclick = teacherAction(applyTeacherDrafts);
 $('vocab-regenerate').onclick = teacherAction(async () => {
  if (ai.role !== 'teacher') { editorStatusText('Sign in to the generation service through Tools.'); return; }
  $('regenerate-dialog').showModal();
 });
 $('regenerate-close').onclick = () => $('regenerate-dialog').close();
 $('regenerate-submit').onclick = async () => {
  const {root,token} = ai, owner = state;
  const previous = editorRecords.find(row => row.word === $('vocab-word').value);
  const item = $('regenerate-item').value, index = Number($('regenerate-sentence').value) - 1;
  const questionId = item === 'cloze' ? previous.vocabulary.clozeQuestions[index]?.id : undefined;
  if (item === 'cloze' && !questionId) { $('regenerate-status').textContent = 'Choose the position of an existing sentence.'; return; }
  if (ai.job && ['ready', 'processing', 'paused'].includes(ai.job.status)) {
   $('regenerate-status').textContent = 'Finish the active generation job first.'; return;
  }
  $('regenerate-submit').disabled = true;
  try {
   ai.listId = editorList.id;
   ai.autoApply = false; ai.recoveringJob = false;
   const job = await service('/regenerate', {root,token,method: 'POST', body: {word: previous.word, previous, item, questionId, settings: aiSettings()}, requestId: newListId()});
   if (ai.token !== token || state !== owner) return;
   applyJob(job); await runJob();
   if (ai.token !== token || state !== owner) return;
   const replacement = ai.job.words[0];
   if (!replacement) throw Error(ai.job.message || 'No replacement was generated. Existing content was kept.');
   await changeVocabulary(editorRecords.map(row => row.word === previous.word ? {...row,...replacement,promptType:row.promptType,image:row.image,id:row.id,vocabulary:{...replacement.vocabulary,...(row.vocabulary?.contentType==='definition'?{definition:row.vocabulary.definition,contentType:'definition'}:{})}} : row), previous.word);
   $('regenerate-dialog').close(); editorStatusText('Replacement saved for review.');
  } catch (error) { $('regenerate-status').textContent = error.message; }
  finally { $('regenerate-submit').disabled = false; }
 };
 $('ai-publish').onclick = async () => {
  const status = $('ai-publish-status');
  const lookupProblem=linkLookupProblem();
  if(currentStudentLink()) {await $('ai-share').onclick();return;}
  if(workspaceSavePending()) {status.textContent='Save or discard unfinished word and pronunciation edits before sharing.';return;}
  if(publishing || lookupProblem) {if(lookupProblem)status.textContent=lookupProblem;return;}
  const generation=(ai.linkGeneration || 0)+1;ai.linkGeneration=generation;
  const options=linkPracticeOptions(), {mode,allowHints,retypeOnMiss,allowVariants}=options;
  const {root, token} = ai, owner=state;
  publishing = true; renderSharing();
  status.textContent = 'Creating student link…';
  try {
   const list = selectedList();
   if (!list) throw Error('Create or select a set before creating a student link.');
   const stamp = list.updatedAt;
   const records = await loadVocabulary(list);
   await autosaveTeacherSet(list);
   if (list.updatedAt !== stamp || ai.token !== token || state!==owner || selectedList()!==list) throw Error('The set changed while preparing the link. Try again with the current version.');
   if(!linkOptionsMatch(options))throw Error('Student rules changed while preparing the link. Try again with the current choices.');
   const info = SharedReview.sharingContent(records, mode);
   if(mode!=='vocabulary' && records.some(row=>!row.spelling))throw Error('Prepare a spelling sentence for every word before sharing.');
   if (!info.ready) throw Error('Review the vocabulary before creating a student link, or choose Spelling.');
   const pack = outputPack(list, info.words);
   const {pack: published, audioStatus} = await service('/admin/publish', {root, token, method: 'POST',
    body: {pack, mode, allowHints,retypeOnMiss,allowVariants, visibility: 'public'}, requestId: newListId()});
   if (ai.token !== token || ai.linkGeneration!==generation || state!==owner || selectedList()!==list) return;
   if (list.updatedAt !== stamp) throw Error('The set changed while creating the link. Create it again for the current version.');
   if(!linkOptionsMatch(options))throw Error('Student rules changed while creating the link. Update the link again with the current choices.');
   if ((list.packVersion || 0) < published.version) { list.packVersion = published.version; save(); }
   ai.published = publicPackLink(published.id, root);
   ai.publishedName = pack.name;
   ai.publishedListId = list.id;
   ai.publishedMode = mode;
   ai.publishedHints = allowHints;
   ai.publishedRetype=retypeOnMiss;
   ai.publishedVariants=allowVariants;
   ai.publishedUpdatedAt = list.updatedAt;
   ai.audioStatus = audioStatus;
   $('ai-qr-result').replaceChildren(); $('ai-qr-result').hidden = true;
   refreshTeacher();
   const copied=await copy(ai.published).catch(()=>false);
   if(ai.token===token && state===owner && selectedList()===list)status.textContent=copied?'Student link created and copied.':'Student link ready. Use Copy student link below.';
   watchPracticeAudio();
  } catch (error) {
   if (ai.token === token) status.textContent = error.status === 401 ? 'Your sign-in expired. Sign out, sign back in, and try again.' : error.message;
  } finally { publishing = false; renderSharing(); }
 };
 $('ai-share').onclick = teacherAction(async () => {
  const link=ai.published,token=ai.token,owner=state,list=sharing.list;
  if(!link || ai.publishedListId!==list?.id || $('ai-share').disabled)return;
  let copied=false;
  try {copied=await copy(link);} catch(error) {}
  if(state!==owner || ai.token!==token || sharing.list!==list || ai.published!==link)return;
  $('ai-publish-status').textContent=copied?'Student link copied.':'Copy did not work. The student link is selected; copy it manually.';
  if(!copied){$('ai-student-link').focus();$('ai-student-link').select();}
 });
 $('ai-prepare-audio').onclick = async () => {
  const {published, token, root} = ai;
  const button = $('ai-prepare-audio');
  button.disabled = true;
  try {
   const id = new URLSearchParams(new URL(published).hash.slice(1)).get('pack');
   const {audioStatus} = await service('/admin/packaudioqueue', {root, token, method:'POST', body:{id}});
   if (ai.published !== published || ai.token !== token) return;
   ai.audioStatus = audioStatus;
   renderSharing();
   watchPracticeAudio();
  } catch (error) { $('ai-publish-status').textContent = error.message; }
  finally { button.disabled = false; }
 };
 $('ai-preview').onclick = () => {
  if(workspaceSavePending() || linkLookupProblem())return;
  try {
   let url;
   if (entryPage === 'teacher' && !currentStudentLink()) {
    const mode = $('shared-mode').value;
    const {ready, words} = SharedReview.sharingContent(sharing.records, mode);
    if (!ready) return;
    const pack = outputPack(sharing.list, words), ticket = newListId();
    url = new URL(publicPackLink(pack.id, ai.root));
    const args = new URLSearchParams(url.hash.slice(1));
    args.set('draft', ticket); url.hash = args.toString();
    const practice = linkPracticeOptions();
    localStorage.setItem(LOCAL_PREVIEW_KEY, JSON.stringify({ticket, pack, practice, imageScope:typeof mediaScope==='function'?mediaScope():null, expiresAt: Date.now() + 60000}));
    setTimeout(() => {
     try {
      const pending = JSON.parse(localStorage.getItem(LOCAL_PREVIEW_KEY) || 'null');
      if (pending?.ticket === ticket) localStorage.removeItem(LOCAL_PREVIEW_KEY);
     } catch {}
    }, 60000);
   } else {
    if (!ai.published) return;
    url = new URL(ai.published);
   }
   url.searchParams.set('preview', '1');
   window.open(url.href, '_blank', 'noopener');
  } catch (error) { $('ai-publish-status').textContent = error.message; }
 };
 $('ai-qr').onclick = teacherAction(async () => {
  if(!ai.published || ai.publishedListId!==sharing.list?.id || $('ai-qr').disabled)return;
  const box = $('ai-qr-result');
  const image = document.createElement('img');
  image.alt = 'QR code for ' + ai.publishedName;
  image.src = packQRCode(ai.published, ai.publishedName);
  const download = document.createElement('a');
  download.href = image.src;
  download.download = 'wordlab-qr.png';
  download.textContent = 'Download QR image';
  box.replaceChildren(image, download);
  box.hidden = false;
 });
 $('ai-usage').onclick = teacherAction(async () => {
  const result = await service('/admin/usage');
  $('ai-usage-result').textContent = result.calls + ' calls · ' + result.tokens + ' tokens · ' + result.cacheRecords +
   ' cached records · ' + Math.round(result.cacheHitRate * 100) + '% cache hits · ' + result.active + ' active';
  const list = $('ai-job-history'); list.replaceChildren();
  for (const job of result.jobs || []) {
   const li = document.createElement('li'); li.textContent = new Date(job.createdAt).toLocaleString() + ' · ' + job.status;
   list.append(li);
  }
 });
 $('ai-stop').onclick = teacherAction(async () => {
  const button = $('ai-stop');
  button.disabled = true;
  try {
   ai.config = await service('/admin/settings', {method: 'PUT', body: {generationEnabled: !ai.config.generationEnabled}});
   refreshTeacher();
  } finally { button.disabled = false; }
 });
 $('ai-classes').onclick = teacherAction(async () => {
  const {classes} = await service('/admin/classes');
  const list = $('ai-class-status'); list.replaceChildren();
  for (const entry of classes) {
   const li = document.createElement('li');
   li.textContent = entry.name + ' (' + entry.classId + ')' + ' · ' + entry.dailyWords + ' words/day' + (entry.revoked ? ' · Revoked' : ' · Expires ' + new Date(entry.expiresAt).toLocaleDateString());
   list.append(li);
  }
 });
 for (const [id, action] of [['ai-class-save', 'save'], ['ai-class-revoke', 'revoke'], ['ai-class-rotate', 'rotate']]) {
  $(id).onclick = teacherAction(async () => {
   const body = {classId: $('ai-class-id').value.trim()};
   if (action === 'revoke') body.revoked = true;
   else if (action === 'rotate') body.rotateCode = true;
   else {
    const expiresAt = new Date($('ai-class-expiry').value + 'T23:59:59').getTime();
    if (!Number.isFinite(expiresAt)) throw Error('Choose a class expiration date.');
    Object.assign(body, {name: $('ai-class-name').value.trim(), expiresAt, dailyWords: Number($('ai-class-limit').value), revoked: false});
   }
   const result = await service('/admin/classes', {method: 'POST', body});
   teacherStatus(result.code ? 'Class code: ' + result.code + '. Copy it now. It is shown once.' : 'Class updated.');
   $('ai-classes').click();
  });
 }
 $('ai-retry-words').onclick = teacherAction(async () => {
  if(pendingGeneration)return;
  const {root,token} = ai, owner = state;
  const list=selectedList();
  if(!list || ai.listId!==list.id || workspaceSavePending())return;
  const request={list,stamp:list.updatedAt,version:list.packVersion,settings:aiSettings()};pendingGeneration=request;
  try {
   const rows=await loadVocabulary(list);
   if(ai.token!==token || state!==owner || selectedList()!==list || list.updatedAt!==request.stamp || list.packVersion!==request.version || workspaceSavePending())return;
   const failed=new Set(ai.job?.failedWords || []);
   const words=rows.filter(row=>failed.has(row.word) && needsSentences(row)).map(row=>row.word);
   if (!words.length) return;
   ai.autoApply = true; ai.recoveringJob = false;
   const definitions=sentenceDefinitions(rows).filter(row=>words.includes(row.word));
   const job = await service('/generate', {root,token,method: 'POST', body: {words, settings: request.settings,...(definitions.length?{definitions}:{})}, requestId: newListId()});
   if (ai.token !== token || state !== owner || !owner.lists.includes(list)) return;
   ai.listId=list.id;applyJob(job);await runJob();
  } finally {if(pendingGeneration===request)pendingGeneration=null;if(ai.token===token && state===owner)refreshTeacher();}
 });

}
function packQRCode(value, name) {
 const title = String(name || '').replace(/\s+/g, ' ').trim();
 if(!title || title.length>120)throw Error('The shared set name is unavailable. Reopen Prepare & share and try again.');
 const qr = qrcode(0, 'M');
 qr.addData(value);
 qr.make();
 const moduleSize=8, quiet=4*moduleSize, size=qr.getModuleCount()*moduleSize;
 const canvas=document.createElement('canvas'), context=canvas.getContext('2d');
 if(!context)throw Error('Your browser could not create the QR image. Copy the student link instead.');
 const width=Math.max(480,size+2*quiet), padding=32, lineHeight=40;
 const font='600 32px Arial, sans-serif';
 context.font=font;
 const lines=[];
 let line='';
 for(const word of title.split(' ')) {
  if(line && context.measureText(line+' '+word).width<=width-2*padding) {line+=' '+word;continue;}
  if(line) {lines.push(line);line='';}
  for(const character of word) {
   if(line && context.measureText(line+character).width>width-2*padding) {lines.push(line);line='';}
   line+=character;
  }
 }
 if(line)lines.push(line);
 const header=padding+lines.length*lineHeight;
 canvas.width=width;canvas.height=header+size+2*quiet;
 context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);
 context.fillStyle='#111';context.font=font;context.textAlign='center';context.textBaseline='top';
 lines.forEach((text,index)=>context.fillText(text,width/2,padding+index*lineHeight));
 const left=Math.floor((width-size)/2), top=header+quiet;
 context.fillStyle='#000';
 for(let row=0;row<qr.getModuleCount();row++)for(let column=0;column<qr.getModuleCount();column++) {
  if(qr.isDark(row,column))context.fillRect(left+column*moduleSize,top+row*moduleSize,moduleSize,moduleSize);
 }
 return canvas.toDataURL('image/png');
}

async function leaveTeacherSetWorkspace(){
 if(!canLeaveSpellingAudio())return false;
 if(workspaceEdit?.pending && !await flushWorkspaceWords())return false;
 if(typeof canLeaveVocabularyEditor==='function' && !canLeaveVocabularyEditor())return false;
 if(typeof closeVocabularyEditor==='function')await closeVocabularyEditor(true);
 clearTimeout(workspaceSaveTimer);workspaceEdit=null;return true;
}
