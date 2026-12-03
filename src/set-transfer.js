const archiveImports=new Map();
const audioBlobId=clip=>'audio:'+clip.hash;
const audioIdentity=clip=>JSON.stringify([wordKey(clip.word),clip.skill,clip.text]);
function localAudioMetadata(list){
 const clips=list.archiveAudio;
 if(!Array.isArray(clips) || clips.length>4000)return undefined;
 const words=new Set(list.words.map(wordKey)),seen=new Set();
 for(const clip of clips){
  if(!clip || !words.has(wordKey(clip.word)) || !['spelling','vocabulary','study'].includes(clip.skill) ||
    typeof clip.word!=='string' || typeof clip.text!=='string' || !clip.text.length || clip.text.length>600 || !/^[a-f0-9]{64}$/.test(clip.hash) ||
    !Number.isSafeInteger(clip.size) || clip.size<1 || clip.size>Dictation.MAX_WAV_BYTES || seen.has(audioIdentity(clip)))return undefined;
  seen.add(audioIdentity(clip));
 }
 return clips.map(({word,skill,text,hash,size})=>({word,skill,text,hash,size}));
}
async function readSetAudio(listId,word,skill,text){
 const list=state.lists.find(l=>l.id===listId),owner=state,scope=mediaScope();
 const clip=localAudioMetadata(list || {words:[]})?.find(c=>wordKey(c.word)===wordKey(word) && c.skill===skill && c.text===text);
 if(!clip)return null;
 const blob=(await mediaRecord('get',audioBlobId(clip),undefined,scope))?.blob;
 if(state!==owner || scope!==mediaScope())return null;
 if(!blob || blob.size!==clip.size || await digestBlob(blob)!==clip.hash)throw Error('Saved audio is unavailable for '+word+'. Import its audio again.');
 return blob;
}
function transferChoices(prefix){return {terms:$(prefix+'-terms').checked,audio:$(prefix+'-audio').checked,images:$(prefix+'-images').checked};}
function requireTransferChoice(options){if(!options.terms && !options.audio && !options.images)throw Error('Select terms & definitions, audio, or images.');}
async function collectArchive(packs,options,backup){
 requireTransferChoice(options);
 const owner=state,token=ai.token,root=ai.root,scope=mediaScope(),epoch=mediaEpoch,files={},assets={},audio=[],missingAudio=[],images=[];
 const active=()=>state===owner && ai.token===token && ai.root===root && mediaScope()===scope && mediaEpoch===epoch;
 let total=0;
 const add=async(path,blob)=>{if(!active())throw Error('Account changed. Export cancelled.');total+=blob.size;if(total>MediaModel.limits.expanded)throw Error('The selected media exceeds 100 MB. Export fewer components or individual sets.');files[path]=new Uint8Array(await blob.arrayBuffer());};
 for(const [setIndex,{list,pack}] of packs.entries()){
  if(options.images)for(const row of pack.words)if(row.image){
   images.push({listId:list.id,word:row.word,image:row.image});
   if(!assets[row.image.id]){const path='images/'+row.image.id+(row.image.type==='image/png'?'.png':'.jpg');await add(path,await imageBlob(row.image,list,scope));assets[row.image.id]=path;}
  }
  if(options.audio){
   let recordings=list.audioStatus?.recordings || [];
   if(ai.role==='teacher' && token){if(!active())throw Error('Account changed. Export cancelled.');const saved=await service('/teacher/sets/'+encodeURIComponent(list.packId || list.id),{root,token});if(!active())throw Error('Account changed. Export cancelled.');recordings=saved.audioStatus?.recordings || [];}
   const prompts=pack.words.flatMap((row,i)=>Learning.practiceAudioPrompts(row,i).map(p=>({...p,word:row.word})));
   for(let offset=0;offset<prompts.length;offset+=4)await Promise.all(prompts.slice(offset,offset+4).map(async prompt=>{
    let blob=await readSetAudio(list.id,prompt.word,prompt.skill,prompt.text);
    if(!blob && prompt.skill==='spelling' && prompt.text===prompt.word)blob=await readRecording(list.id,prompt.word,pack.words.find(r=>r.word===prompt.word)?.vocabulary);
    if(!active())throw Error('Account changed. Export cancelled.');
    const ready=recordings.find(r=>r.key===prompt.key && r.text===prompt.text && r.status==='ready');
    if(!blob && ready && ai.role==='teacher' && token)blob=new Blob([await service('/teacher/sets/'+encodeURIComponent(list.packId || list.id)+'/audio/'+encodeURIComponent(prompt.key),{root,token,audio:true})],{type:'audio/wav'});
    if(!active())throw Error('Account changed. Export cancelled.');
    const entry={listId:list.id,word:prompt.word,skill:prompt.skill,text:prompt.text};
    if(!blob){missingAudio.push(entry);return;}
    Dictation.validateRecording(await blob.arrayBuffer());const hash=await digestBlob(blob),path='audio/'+setIndex+'-'+prompt.key+'-'+hash+'.wav';
    if(!files[path])await add(path,blob);
    audio.push({...entry,path,hash,size:blob.size});
   }));
  }
 }
 const manifest=SetArchive.validate({kind:'wordlab-media',v:2,sets:packs.map(({list,pack})=>({listId:list.id,packId:pack.id,name:pack.name,terms:options.terms,words:pack.words.map(r=>r.word)})),assets,images,audio,missingAudio});
 const metadata=async(name,value,limit)=>{const blob=new Blob([JSON.stringify(value)]);if(blob.size>limit)throw Error('Archive metadata is too large. Export individual sets.');await add(name,blob);};
 await metadata('manifest.json',manifest,4*1024*1024);
 if(backup)await metadata('backup.json',backup,64*1024*1024);
 else await metadata('vocabulary.json',SetArchive.project(packs[0].pack,options),4*1024*1024);
 const blob=await zipBlob(files);if(blob.size>MediaModel.limits.zip)throw Error('The ZIP exceeds 50 MB. Export fewer components.');
 if(!active())throw Error('Account changed. Export cancelled.');
 return {blob,manifest};
}
async function validateArchiveMedia(files,manifest,options={audio:true,images:true}){
 const staged=[];
 if(options.images)for(const entry of manifest.images){
  const image=MediaModel.validate(entry.image),bytes=files.get(manifest.assets[image.id]);if(!bytes)throw Error('The archive is missing an image for '+entry.word+'.');
  const blob=new Blob([bytes],{type:image.type});if(blob.size!==image.size || await digestBlob(blob)!==image.hash)throw Error('Image checksum mismatch for '+entry.word+'.');
  const bitmap=await createImageBitmap(blob);try{if(bitmap.width!==image.width || bitmap.height!==image.height)throw Error('Image dimensions do not match.');}finally{bitmap.close();}
  staged.push({kind:'images',id:image.id,blob});
 }
 if(options.audio)for(const entry of manifest.audio){
  const bytes=files.get(entry.path);if(!bytes || bytes.length!==entry.size)throw Error('The archive is missing audio for '+entry.word+'.');
  Dictation.validateRecording(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  const blob=new Blob([bytes],{type:'audio/wav'});if(await digestBlob(blob)!==entry.hash)throw Error('Audio checksum mismatch for '+entry.word+'.');
  staged.push({kind:'audio',id:audioBlobId(entry),blob});
 }
 return staged;
}
async function readSetMediaArchive(files,backup){
 const parse=name=>{const bytes=files.get(name);if(!bytes || bytes.length>(name==='backup.json'?64:4)*1024*1024)throw Error('Archive metadata is missing or too large.');return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));};
 const manifest=SetArchive.validate(parse('manifest.json'));
 const value=files.has('backup.json')?parse('backup.json'):Vocabulary.validatePack(parse('vocabulary.json'));
 if(value.kind==='spellingcoach-backup'){
  if(!backup)throw Error('Use Import backup to restore a full backup.');
  if(!Array.isArray(value.packs) || !Array.isArray(value.state?.lists))throw Error('Invalid full backup.');
  if(manifest.sets.length!==value.state.lists.length || manifest.sets.some(set=>{const list=value.state.lists.find(l=>l.id===set.listId),rows=value.packs.find(p=>p.listId===set.listId)?.records;return !list || !rows || set.packId!==(list.packId || list.id) || rows.length!==set.words.length || rows.some((r,i)=>r.word!==set.words[i]);}))throw Error('Backup sets do not match their media manifest.');
 }else if(manifest.sets.length!==1 || value.words.length!==manifest.sets[0].words.length || value.words.some((row,i)=>row.word!==manifest.sets[0].words[i]))throw Error('Set metadata does not match its manifest.');
 const bundle={manifest,files};
 if(backup){Object.defineProperty(value,'mediaArchive',{value:bundle});return value;}
 return {pack:value,files,mediaArchive:bundle};
}
async function stageArchiveMedia(bundle,options){
 const scope=mediaScope(),epoch=mediaEpoch,added=[];
 const rollback=async()=>{for(const id of added)await mediaRecord('delete',id,undefined,scope).catch(()=>{});};
 try{const staged=bundle?.files?await validateArchiveMedia(bundle.files,bundle.manifest,options):bundle?.staged || [];
 for(const entry of staged)if(options[entry.kind]){
  if(scope!==mediaScope() || epoch!==mediaEpoch)throw Error('Account changed. Import cancelled.');
  const existing=await mediaRecord('get',entry.id,undefined,scope);
  if(scope!==mediaScope() || epoch!==mediaEpoch)throw Error('Account changed. Import cancelled.');
  if(!existing){await mediaRecord('put',entry.id,{blob:entry.blob},scope);added.push(entry.id);}
  if(scope!==mediaScope() || epoch!==mediaEpoch)throw Error('Account changed. Import cancelled.');
 }}catch(error){await rollback();throw error;}
 return {rollback};
}
function hasSetAudio(listId,word,skill,text){return !!state.lists.find(l=>l.id===listId)?.archiveAudio?.some(c=>wordKey(c.word)===wordKey(word) && c.skill===skill && c.text===text);}
async function uploadImportedAudio(list,pack,{root,token,owner}){
 const revision=vocabularyRevision(list);
 const active=()=>state===owner && ai.token===token && owner.lists.includes(list) && sameVocabularyRevision(list,revision);
 for(const clip of localAudioMetadata(list) || []){
  const index=pack.words.findIndex(r=>wordKey(r.word)===wordKey(clip.word));
  const prompt=index>=0 && Learning.practiceAudioPrompts(pack.words[index],index).find(p=>p.skill===clip.skill && p.text===clip.text);
  if(!prompt)continue;
  const blob=await readSetAudio(list.id,clip.word,clip.skill,clip.text);if(!active())throw Error('Account changed. Audio import stopped.');
  const promptHash=await digestBlob(new Blob([JSON.stringify([clip.skill,clip.text])]));
  const response=await fetch(root+'/api/teacher/sets/'+encodeURIComponent(pack.id)+'/audio/'+encodeURIComponent(prompt.key)+'?version='+pack.version+'&promptHash='+promptHash+'&hash='+clip.hash,
   {method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'audio/wav'},body:blob,credentials:'omit',redirect:'error',signal:AbortSignal.timeout(45000)});
  if(!active())throw Error('Account changed. Audio import stopped.');
  if(!response.ok){const error=await response.json().catch(()=>null);throw Error(error?.error?.message || 'Audio upload failed. Saved audio remains in this browser; retry saving this set.');}
 }
 if(!active())return;
 if(archiveImports.get(list.id)!==owner)await service('/teacher/sets/'+encodeURIComponent(pack.id)+'/retry',{root,token,method:'POST'});
 return service('/teacher/sets/'+encodeURIComponent(pack.id),{root,token});
}

function mountArchivePreview(draft,data){
 draft.archive=data;draft.rows=data.pack.words.map((row,i)=>({row:i+1,term:row.word,definition:row.vocabulary?.definition || '',include:true,manualImage:true,image:row.image}));
 $('terms-name').value=data.pack.name;$('terms-mapping').hidden=true;
 $('terms-preview').replaceChildren();$('terms-preview').hidden=true;
 const set=data.mediaArchive?.manifest.sets[0];
 $('terms-include-terms').checked=set?.terms!==false;$('terms-include-terms').disabled=set?.terms===false;
 $('terms-include-audio').disabled=!data.mediaArchive?.manifest.audio.length && !data.mediaArchive?.manifest.missingAudio.length;
 $('terms-include-audio').checked=!$('terms-include-audio').disabled;
 $('terms-include-images').disabled=!data.mediaArchive?.manifest.images.length && !data.pack.words.some(row=>row.image);
 $('terms-include-images').checked=!$('terms-include-images').disabled;
 updateImportCounts();
}
function selectedImportOptions(){return {terms:$('terms-include-terms').checked,audio:$('terms-include-audio').checked,images:$('terms-include-images').checked};}
function archiveImportCounts(){
 const draft=termImport;if(!draft)return;
 const options=selectedImportOptions();if(!draft.archive && options.terms)return false;
 const hasChoice=options.terms || options.audio || options.images;
 $('terms-counts').textContent=draft.rows.filter(r=>r.include).length+' terms in this file.'+(!options.terms?' Select the existing set whose words and spoken prompts match.':' Full wording and spelling sentences will be preserved.');
 $('terms-save').disabled=!draft.rows.length || !hasChoice || !options.terms && $('terms-target').value==='new';
 return true;
}
async function savePortableSetImport(){
 const draft=termImport;if(!draft)return;
 const options=selectedImportOptions();requireTransferChoice(options);
 if(!draft.archive && options.terms){
  const original=draft.rows;
  if(!options.images)draft.rows=original.map(row=>{const next={...row};delete next.image;return next;});
  try{return await saveLegacyTermImport();}finally{if(importActive(draft))draft.rows=original;}
 }
 const owner=state,token=ai.token,target=$('terms-target').value;
 let list=target==='new'?null:state.lists.find(l=>l.id===target);
 if(!options.terms && !list)throw Error('Select an existing set for an audio-only or image-only import.');
 if(target!=='new' && !list)throw Error('The target set is unavailable.');
 if(list && draft.targetRevision && !sameVocabularyRevision(list,draft.targetRevision))throw Error('The target set changed. Select it again before importing.');
 const revision=list && vocabularyRevision(list),old=list?await loadVocabulary(list):[],lookup=new Map(old.map(r=>[wordKey(r.word),r]));
 if(!importActive(draft) || list && !sameVocabularyRevision(list,revision))throw Error('The workspace changed. Preview the import again.');
 const selected=new Set(draft.rows.filter(r=>r.include).map(r=>wordKey(r.term))),pack=draft.archive?.pack;
 if(options.terms)for(const row of pack.words)if(selected.has(wordKey(row.word))){
  const previous=lookup.get(wordKey(row.word));if(previous && $('terms-merge').value!=='replace')continue;
  const next={...row};if(!options.images){delete next.image;if(previous?.image)next.image=previous.image;}
  lookup.set(wordKey(row.word),next);
 }
 const bundle=draft.archive?.mediaArchive;
 const imageEntries=bundle?.manifest.images || draft.rows.filter(r=>r.image).map(r=>({word:r.term,image:r.image}));
 if(options.images)for(const entry of imageEntries)if(selected.has(wordKey(entry.word))){
  const row=lookup.get(wordKey(entry.word));if(!row)throw Error('No matching word for image: '+entry.word);
  lookup.set(wordKey(entry.word),{...row,image:MediaModel.validate(entry.image)});
 }
 if(!lookup.size || lookup.size>200)throw Error('An imported set must contain between 1 and 200 words.');
 const next=[...lookup.values()],audio=options.audio?(bundle?.manifest.audio || []).filter(c=>selected.has(wordKey(c.word))):[];
 for(const clip of audio){
  const index=next.findIndex(row=>wordKey(row.word)===wordKey(clip.word));
  if(index<0 || !Learning.practiceAudioPrompts(next[index],index).some(p=>p.skill===clip.skill && p.text===clip.text))throw Error('The recording does not match the current wording for '+clip.word+'. Replace its terms or deselect audio.');
 }
 const name=$('terms-name').value.trim();if(!name || name.length>80)throw Error('Enter a set name of up to 80 characters.');
 const fresh=!list,stage=await stageArchiveMedia(bundle,options);
 if(!importActive(draft) || list && !sameVocabularyRevision(list,revision)){await stage.rollback();throw Error('The workspace changed. Preview the import again.');}
 if(fresh){list={id:newListId(),name,words:next.map(r=>r.word),defs:dictionary(),updatedAt:now()};state.lists.push(list);state.settings.selected[list.id]=list.words.slice();}
 const beforeKey=list.vocabKey,previousListId=listId;
 listId=list.id;
 const imported=audio.map(({word,skill,text,hash,size})=>({word,skill,text,hash,size}));
 const existing=(localAudioMetadata(list) || []).filter(c=>!imported.some(n=>audioIdentity(n)===audioIdentity(c)));
 try {
  if(fresh && typeof rememberPlacement==='function' && !rememberPlacement(list,draft.folderId))throw Error('The folder destination could not be saved.');
  await saveVocabulary(list,next,{name:fresh?name:list.name,words:next.map(r=>r.word),packId:list.packId || list.id,packVersion:(list.packVersion || 0)+1,
   archiveAudio:[...existing,...imported],media:list.media || pack?.media || {display:'practice',tests:false}},()=>{
    const before=owner.learning[list.id],prior=before && structuredClone(before),familiar=owner.familiar[list.id],changed=new Set();
    for(const row of next)if(old.find(r=>wordKey(r.word)===wordKey(row.word))?.vocabulary?.definition!==row.vocabulary?.definition){changed.add(wordKey(row.word));if(owner.learning[list.id]?.[wordKey(row.word)])delete owner.learning[list.id][wordKey(row.word)].vocabulary;}
    if(familiar)owner.familiar[list.id]=familiar.filter(key=>!changed.has(key));
    return ()=>{if(prior)owner.learning[list.id]=prior;if(familiar)owner.familiar[list.id]=familiar;};
   },true);
 }catch(error){
  if(list.vocabKey===beforeKey){await stage.rollback();if(fresh){owner.lists=owner.lists.filter(l=>l!==list);delete owner.settings.selected[list.id];if(owner.library)owner.library.pendingPlacements=owner.library.pendingPlacements.filter(p=>p.localId!==list.id);}listId=previousListId;}
  throw error;
 }
 if(state!==owner || ai.token!==token)return;
 state.settings.selected[list.id]=list.words.slice();save();termImport=null;$('terms-import-panel').hidden=true;renderSetup();show('setup-screen');
 let message='Set imported. '+imported.length+' recordings restored.';
 if(options.audio && bundle?.manifest.missingAudio.length)message+=' '+bundle.manifest.missingAudio.length+' recordings were not ready when exported; none were regenerated.';
 archiveImports.set(list.id,owner);
 try{await autosaveTeacherSet(list);if(fresh && state===owner && ai.token===token && typeof placeCreatedSets==='function')await placeCreatedSets([list],draft.folderId);}catch(error){message+=' Saved in this browser; server sync needs retry: '+error.message;}
 finally{if(archiveImports.get(list.id)===owner)archiveImports.delete(list.id);}
 if(state===owner && ai.token===token){const placementPending=state.library?.pendingPlacements.some(p=>p.localId===list.id);if(placementPending)message+=' Folder placement needs retry.';status(message);if(ai.role==='teacher' && !placementPending)await showTeacherTools('workspace');teacherStatus(message);}
}

async function exportBackupMedia(backup){
 const options={terms:true,audio:$('backup-audio').checked,images:$('backup-images').checked};
 for(const item of backup.packs)if(!options.images)item.records=item.records.map(row=>{const next={...row};delete next.image;return next;});
 for(const list of backup.state.lists)delete list.archiveAudio;
 if(!options.audio && !options.images)return false;
 const packs=backup.state.lists.map(list=>({list,pack:outputPack(list,backup.packs.find(p=>p.listId===list.id)?.records || [])}));
 // Look up recordings using the live descriptors; exported state never carries dangling blob references.
 for(const item of packs)item.list={...item.list,archiveAudio:state.lists.find(l=>l.id===item.list.id)?.archiveAudio};
 const result=await collectArchive(packs,options,backup);
 downloadBlob('WordLab full backup.zip',result.blob);
 $('backup-status').textContent='Backup exported with '+result.manifest.audio.length+' recordings.'+(result.manifest.missingAudio.length?' '+result.manifest.missingAudio.length+' recordings were not ready and are not included.':'');
 return true;
}
function selectBackupMedia(backup){
 const audio=$('backup-audio').checked,images=$('backup-images').checked;
 for(const list of backup.state?.lists || [])delete list.archiveAudio;
 if(!images)for(const item of backup.packs || [])item.records=item.records.map(row=>{const next={...row};delete next.image;return next;});
 return {audio,images};
}
async function prepareBackupMedia(backup,restored){
 const options=selectBackupMedia(backup),bundle=backup.mediaArchive;
 if(bundle && options.audio)for(const clip of bundle.manifest.audio){
  const list=restored.lists.find(l=>l.id===clip.listId),rows=backup.packs.find(p=>p.listId===clip.listId)?.records;
  const index=rows?.findIndex(row=>wordKey(row.word)===wordKey(clip.word));
  if(!list || !(index>=0) || !Learning.practiceAudioPrompts(rows[index],index).some(p=>p.skill===clip.skill && p.text===clip.text))throw Error('Backup recording does not match its word: '+clip.word);
 }
 const stage=await stageArchiveMedia(bundle,options);
 for(const list of restored.lists){
  delete list.archiveAudio;
  if(bundle && options.audio)list.archiveAudio=bundle.manifest.audio.filter(c=>c.listId===list.id).map(({word,skill,text,hash,size})=>({word,skill,text,hash,size}));
 }
 return {...stage,message:bundle && options.audio?' '+bundle.manifest.audio.length+' audio recordings restored.':''};
}
function openSetExport(){
 if(!selectedList())throw Error('Select a set first.');
 for(const name of ['terms','audio','images'])$('set-export-'+name).checked=true;
 $('set-export-status').textContent='';$('set-export-dialog').showModal();
}
function initSetTransfers(){
 for(const id of ['export-images','workspace-export-images','export-set'])$(id).onclick=()=>{try{openSetExport();}catch(error){$('backup-status').textContent=error.message;}};
 $('set-export-close').onclick=()=>$('set-export-dialog').close();
 $('set-export-form').onsubmit=async event=>{
  event.preventDefault();const button=$('set-export-save');button.disabled=true;
  try{const list=selectedList(),owner=state,token=ai.token,revision=vocabularyRevision(list),options=transferChoices('set-export');requireTransferChoice(options);
   const active=()=>state===owner && ai.token===token && owner.lists.includes(list) && sameVocabularyRevision(list,revision) && $('set-export-dialog').open;
   const rows=await loadVocabulary(list);if(!active())throw Error('The workspace changed or export was closed. Export cancelled.');
   const result=await collectArchive([{list,pack:outputPack(list,rows)}],options);
   if(!active())throw Error('The workspace changed or export was closed. Export cancelled.');
   downloadBlob('WordLab set.zip',result.blob);$('set-export-status').textContent='Exported '+result.manifest.audio.length+' recordings.'+(result.manifest.missingAudio.length?' '+result.manifest.missingAudio.length+' recordings are not ready and are not included.':'');
  }catch(error){$('set-export-status').textContent=error.message;}finally{button.disabled=false;}
 };
 for(const component of ['terms','audio','images'])$('terms-include-'+component).onchange=updateImportCounts;
}
