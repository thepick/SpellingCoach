function librarySetId(list){return Dictation.canonicalPackId(list.packId) || list.id;}
function emptyLibraryState(){return {v:1,snapshot:Library.empty(),revision:null,authority:'local',pendingPlacements:[]};}
function cleanLibraryState(value){
 if(value===undefined)return emptyLibraryState();
 try{
  if(!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(k=>!['v','snapshot','revision','authority','pendingPlacements'].includes(k)) || value.v!==1 || !['local','server','restored'].includes(value.authority) || (value.revision!==null && (!Number.isSafeInteger(value.revision) || value.revision<0)) || (value.authority==='server')!==(value.revision!==null) || !Array.isArray(value.pendingPlacements))throw Error();
  const seen=new Set(),pendingPlacements=value.pendingPlacements.map(p=>{
   if(!p || Object.keys(p).length!==2 || typeof p.localId!=='string' || !p.localId || seen.has(p.localId) || !(p.folderId===null || typeof p.folderId==='string'))throw Error();seen.add(p.localId);return {localId:p.localId,folderId:p.folderId};
  });
  return {v:1,snapshot:Library.validate(value.snapshot),revision:value.revision,authority:value.authority,pendingPlacements};
 }catch{const error=Error('Saved folder organization needs recovery.');error.libraryState=true;throw error;}
}

let libraryEpoch=0;
let libraryRuntime={epoch:0,chain:Promise.resolve(),ready:false,busy:0,loading:null,proposal:null,view:'folder',folderId:null,query:'',checkedLocalIds:new Set(),message:'',restoredServer:null};
function libraryEnabled(){return entryPage!=='student' && !sharedReview && (ai.role==='teacher' && !!ai.token || entryPage==='offline' && !ai.token);}
function libraryStandalone(){return entryPage==='offline' && !ai.token;}
function libraryScope(){return {owner:state,token:ai.token,root:ai.root,runtime:libraryRuntime};}
function libraryActive(scope){return state===scope.owner && ai.token===scope.token && ai.root===scope.root && libraryRuntime===scope.runtime;}
function resetLibraryRuntime(){for(const id of ['library-search','library-folder-name','library-restore-current','library-restore-next']){const node=$(id);if(node)node.value='';}for(const id of ['library-items','library-pending','library-breadcrumbs','library-navigation','library-status']){const node=$(id);if(node){node.replaceChildren();node.textContent='';}}if($('library-browser'))$('library-browser').hidden=true;libraryRuntime={epoch:++libraryEpoch,chain:Promise.resolve(),ready:false,busy:0,loading:null,proposal:null,view:'folder',folderId:null,query:'',checkedLocalIds:new Set(),message:'',restoredServer:null};}
function libraryMessage(text){libraryRuntime.message=text;const node=$('library-status');if(node)node.textContent=text;}
function libraryResponse(response){
 if(!response || !Number.isSafeInteger(response.revision) || response.revision<0)throw Error('The service returned invalid folder organization.');
 return {revision:response.revision,library:Library.validate(response.library)};
}
function adoptLibrary(response){
 const parsed=libraryResponse(response);state.library={...state.library,snapshot:parsed.library,revision:parsed.revision,authority:'server'};libraryRuntime.ready=true;
 libraryRuntime.cacheFailed=!save();
 if(libraryRuntime.cacheFailed)libraryMessage('Folders saved on the server. Browser caching failed; reconnect before organizing again after a reload.');
 if(libraryRuntime.folderId && !parsed.library.folders.some(f=>f.id===libraryRuntime.folderId)){libraryRuntime.folderId=null;libraryRuntime.view='folder';}
}
function queueLibrary(work){
 const scope=libraryScope(),runtime=scope.runtime;runtime.busy++;
 const task=runtime.chain.catch(()=>{}).then(async()=>{if(!libraryActive(scope))return null;return work(scope);});
 runtime.chain=task.catch(()=>{});
 return task.finally(()=>{runtime.busy--;if(libraryActive(scope))renderLibrary();});
}
function loadTeacherLibrary(){
 if(!libraryEnabled() || libraryStandalone())return Promise.resolve(null);
 if(libraryRuntime.loading)return libraryRuntime.loading;
 const runtime=libraryRuntime;
 const task=queueLibrary(async scope=>{
  try{
   const response=libraryResponse(await service('/teacher/library',{root:scope.root,token:scope.token}));if(!libraryActive(scope))return null;
   if(state.library.authority==='restored'){runtime.restoredServer=response;libraryMessage('Organization restored on this device. Review it before saving to this account.');return state.library;}
   adoptLibrary(response);if(!runtime.proposal)libraryMessage('Folders are up to date.');return state.library;
  }catch(error){if(libraryActive(scope)){runtime.ready=false;libraryMessage(error.status===404?'Folder organization requires the updated service. Cached folders are still available.':'Folders could not reload. '+error.message);}return null;}
 });
 runtime.loading=task;return task.finally(()=>{if(runtime.loading===task)runtime.loading=null;});
}
async function putLibrarySnapshot(scope,candidate,expectedRevision){
 try{return libraryResponse(await service('/teacher/library',{root:scope.root,token:scope.token,method:'PUT',body:{expectedRevision,library:candidate}}));}
 catch(error){
  if(!libraryActive(scope))return null;
  if(error.status && error.status!==409)throw error;
  let current;
  try{current=libraryResponse(await service('/teacher/library',{root:scope.root,token:scope.token}));}
  catch{scope.runtime.ready=false;const uncertain=Error('Could not confirm the folder change. Reconnect and check before retrying.');uncertain.libraryUncertain=true;throw uncertain;}
  if(!libraryActive(scope))return null;
  if(Library.equal(current.library,candidate))return current;
  if(state.library.authority==='restored')scope.runtime.restoredServer=current;else adoptLibrary(current);
  throw Error('Folders changed in another browser. Review the current folders, then retry your change.');
 }
}
function saveTeacherLibrary(operation){
 return queueLibrary(async scope=>{
  let candidate,baseRevision,attempted=false;
  try{
   if(scope.runtime.proposal && scope.runtime.proposal.operation!==operation)throw Error('Review or dismiss the unfinished folder change before making another change.');
   if(!libraryEnabled())throw Error('Sign in to organize your sets.');
   if(!libraryStandalone() && (!scope.runtime.ready || state.library.authority!=='server' || state.library.revision===null))throw Error('Reload folders, or finish reviewing restored organization, before making changes.');
   if(!libraryStandalone() && typeof navigator!=='undefined' && navigator.onLine===false)throw Error('You are offline. Reconnect before changing folders.');
   candidate=Library.apply(state.library.snapshot,operation);baseRevision=state.library.revision;
   if(libraryStandalone()){
    const previous=state.library;state.library={...previous,snapshot:candidate};if(!save()){state.library=previous;throw Error('Browser storage could not save this folder change.');}
   }else{
    attempted=true;const response=await putLibrarySnapshot(scope,candidate,baseRevision);if(!response || !libraryActive(scope))return false;adoptLibrary(response);
   }
   if(operation.type==='moveSets'){const ids=new Set(operation.setIds);state.library.pendingPlacements=state.library.pendingPlacements.filter(p=>{const list=state.lists.find(l=>l.id===p.localId);return !list || !ids.has(librarySetId(list));});if(!save())scope.runtime.cacheFailed=true;}
   scope.runtime.proposal=null;libraryMessage('Folder organization saved.');return true;
  }catch(error){if(libraryActive(scope)){if(attempted)scope.runtime.proposal={operation,candidate,baseRevision,uncertain:!!error.libraryUncertain};libraryMessage(error.message);}return false;}
 });
}
function libraryDestination(){return libraryRuntime.view==='folder'?libraryRuntime.folderId:null;}
function libraryDestinationText(folderId){try{return ['My sets',...Library.path(state.library.snapshot,folderId).map(f=>f.name)].join(' › ');}catch{return 'Destination no longer available';}}
async function retryLibraryPlacement(list,folderId){
 if(!libraryEnabled() || !libraryStandalone() && (!libraryRuntime.ready || state.library.authority!=='server' || typeof navigator!=='undefined' && navigator.onLine===false)){libraryMessage('Reload folders or finish reviewing restored organization before retrying a private save or placement.');return false;}
 if(libraryRuntime.proposal){const op=libraryRuntime.proposal.operation;if(op.type==='moveSets' && op.setIds.includes(librarySetId(list)) && op.folderId===folderId)return retryLibraryChange();libraryMessage('Review or dismiss the unfinished folder change first.');return false;}
 if(libraryStandalone() || list.remoteVersion && !list.remoteConflict)return placeCreatedSets([list],folderId);
 return (await finishCreatedSet(list,folderId)).placementSaved;
}
function rememberPlacement(list,folderId){
 if(!libraryEnabled())return true;
 const previous=state.library.pendingPlacements;state.library.pendingPlacements=[...previous.filter(p=>p.localId!==list.id),{localId:list.id,folderId}];
 if(!save()){state.library.pendingPlacements=previous;libraryMessage('Browser storage could not preserve the folder destination. Export your set and retry saving.');return false;}return true;
}
async function placeCreatedSets(lists,folderId){
 if(!lists.length || !libraryEnabled())return true;const scope=libraryScope();
 const eligible=libraryStandalone()?lists:lists.filter(l=>Number.isSafeInteger(l.remoteVersion) && l.remoteVersion>0 && !l.remoteConflict);
 if(!eligible.length){libraryMessage('Set saved on this device. Save it privately before retrying folder placement.');return false;}
 const placed=await saveTeacherLibrary({type:'moveSets',setIds:eligible.map(librarySetId),folderId});
 if(!libraryActive(scope))return false;
 if(placed){const ids=new Set(eligible.map(l=>l.id));state.library.pendingPlacements=state.library.pendingPlacements.filter(p=>!ids.has(p.localId));save();renderLibrary();}
 else libraryMessage('Set saved; folder placement needs retry. '+libraryRuntime.message);
 return placed && eligible.length===lists.length;
}
async function finishCreatedSet(list,folderId){
 const scope=libraryScope();if(!rememberPlacement(list,folderId))return {contentSaved:false,placementSaved:false};
 let submitted;
 try{
  submitted=outputPack(list,await loadVocabulary(list));if(!libraryActive(scope))return {contentSaved:false,placementSaved:false};
  if(!libraryStandalone())await autosaveTeacherSet(list);
 }catch(error){
  if(!libraryActive(scope))return {contentSaved:false,placementSaved:false};
  let confirmed=false;
  try{const saved=await service('/teacher/sets/'+encodeURIComponent(submitted.id),{root:scope.root,token:scope.token});if(!libraryActive(scope))return {contentSaved:false,placementSaved:false};confirmed=JSON.stringify(saved.pack)===JSON.stringify(submitted);if(confirmed){list.remoteVersion=saved.pack.version;list.packId=saved.pack.id;save();}}
  catch{}
  if(!confirmed){libraryMessage('Set saved on this device; private save needs retry. '+error.message);return {contentSaved:false,placementSaved:false};}
  libraryMessage('Set saved privately; recordings may need retry. '+error.message);
 }
 if(!libraryActive(scope))return {contentSaved:false,placementSaved:false};
 return {contentSaved:true,placementSaved:await placeCreatedSets([list],folderId)};
}
async function selectLibrarySet(localId){
 const scope=libraryScope();if(typeof leaveTeacherSetWorkspace==='function' && !await leaveTeacherSetWorkspace()){$('list-select').value=listId;return false;}
 if(!libraryActive(scope) || !state.lists.some(l=>l.id===localId))return false;
 listId=localId;renderSetup();status('');return true;
}
function initLibraryUI(){
 if(entryPage==='student')return;
 window.addEventListener('focus',()=>{if(document.visibilityState!=='hidden' && !libraryRuntime.proposal && !libraryRuntime.busy && !libraryRuntime.deleting)void loadTeacherLibrary();});
 $('library-search').oninput=()=>{libraryRuntime.query=$('library-search').value;libraryRuntime.checkedLocalIds.clear();renderLibrary();};
 $('library-new-folder').onclick=()=>openLibraryFolder();
 $('library-reload').onclick=()=>void loadTeacherLibrary();
 $('library-move-selected').onclick=()=>openLibraryMove({type:'sets',localIds:[...libraryRuntime.checkedLocalIds]});
 $('library-delete-selected').onclick=()=>deleteLibrarySelection();
 $('library-retry').onclick=()=>retryLibraryChange();
 $('library-dismiss').onclick=()=>{libraryRuntime.proposal=null;libraryMessage('Unfinished folder change dismissed.');renderLibrary();};
 $('library-folder-cancel').onclick=()=>$('library-folder-dialog').close();
 $('library-folder-dialog').addEventListener('close',()=>{if(libraryRuntime.opener?.isConnected)libraryRuntime.opener.focus();});
 $('library-move-cancel').onclick=()=>$('library-move-dialog').close();
 $('library-move-dialog').addEventListener('close',()=>{if(libraryRuntime.opener?.isConnected)libraryRuntime.opener.focus();});
 $('library-folder-form').onsubmit=async event=>{
  event.preventDefault();const runtime=libraryRuntime,draft=runtime.folderDraft;if(!draft || runtime.busy)return;
  const operation=draft.id?{type:'renameFolder',id:draft.id,name:$('library-folder-name').value}:{type:'createFolder',id:'f_'+newListId(),parentId:draft.parentId,name:$('library-folder-name').value};
  $('library-folder-error').textContent='';
  if(!await saveTeacherLibrary(operation)){if(runtime===libraryRuntime)$('library-folder-error').textContent=runtime.message;return;}
  if(runtime!==libraryRuntime)return;$('library-folder-dialog').close();
  if(draft.fromMove){openLibraryMove(runtime.moveTarget);$('library-move-destination').value=operation.id;}
  else $('library-search').focus();
 };
 $('library-move-new').onclick=()=>{$('library-move-dialog').close();openLibraryFolder(null,null,true);};
 $('library-move-form').onsubmit=async event=>{
  event.preventDefault();const runtime=libraryRuntime,target=runtime.moveTarget;if(!target || runtime.busy)return;const destination=$('library-move-destination').value || null;
  const lists=target.type==='sets'?state.lists.filter(l=>target.localIds.includes(l.id)):[];
  let saved=false;
  if(target.type==='sets'){
   if(!libraryStandalone() && lists.some(l=>!l.remoteVersion || l.remoteConflict)){libraryMessage('Save these sets privately before moving them. Use Retry beside any pending set.');}
   else saved=await saveTeacherLibrary({type:'moveSets',setIds:lists.map(librarySetId),folderId:destination});
  }else saved=await saveTeacherLibrary({type:'moveFolder',id:target.id,parentId:destination});
  if(runtime!==libraryRuntime)return;
  if(saved){const ids=new Set(lists.map(l=>l.id));state.library.pendingPlacements=state.library.pendingPlacements.filter(p=>!ids.has(p.localId));save();runtime.checkedLocalIds.clear();$('library-move-dialog').close();renderLibrary();$('library-search').focus();}
  else $('library-move-error').textContent=runtime.message;
 };
 $('library-save-restored').onclick=()=>void reviewRestoredLibrary();
 $('library-restore-cancel').onclick=()=>$('library-restore-dialog').close();
 $('library-restore-form').onsubmit=async event=>{event.preventDefault();const preview=libraryRuntime.restorePreview;if(!preview)return;preview.confirmed=true;if(await saveRestoredLibrary(preview))$('library-restore-dialog').close();else{$('library-restore-dialog').close();libraryRuntime.restorePreview=null;}};
 $('library-export-recovery').onclick=()=>{download('WordLab device recovery.json',JSON.stringify({kind:'wordlab-device-recovery',v:1,state,folderRecoveryCopies:Object.fromEntries(Object.keys(localStorage).filter(key=>key.startsWith(KEY+'.library.restore-recovery.')).map(key=>[key,localStorage.getItem(key)]))}),'application/json');};
 $('library-use-server').onclick=async()=>{
  const scope=libraryScope();if(!confirm('Use saved server folders instead of this restored organization? A recovery copy will be kept on this device.'))return;
  try{const response=libraryResponse(await service('/teacher/library',{root:scope.root,token:scope.token}));if(!libraryActive(scope))return;localStorage.setItem(KEY+'.library.restore-recovery.'+Date.now(),JSON.stringify(state.library));adoptLibrary(response);libraryMessage('Using saved server folders.');renderLibrary();}catch(error){if(libraryActive(scope))libraryMessage(error.message);}
 };
}
function libraryLabel(list){const folderId=Library.folderOf(state.library.snapshot,librarySetId(list));return [...(folderId?Library.path(state.library.snapshot,folderId).map(f=>f.name):[]),list.name].join(' › ');}
function libraryViewRows(){
 const runtime=libraryRuntime,snapshot=state.library.snapshot,query=runtime.query.normalize('NFC').trim().toLowerCase();
 const matches=name=>!query || name.normalize('NFC').toLowerCase().includes(query);
 const folders=snapshot.folders.filter(f=>matches(f.name) && (query || runtime.view==='folder' && f.parentId===runtime.folderId));
 const lists=state.lists.filter(l=>matches(l.name) && (query || runtime.view==='all' || runtime.view==='unfiled' && !Library.folderOf(snapshot,librarySetId(l)) || runtime.view==='folder' && (Library.folderOf(snapshot,librarySetId(l)) || null)===runtime.folderId));
 const collator=new Intl.Collator('en',{numeric:true,sensitivity:'base'}),compare=(a,b)=>collator.compare(a.name,b.name) || (a.id<b.id?-1:a.id>b.id?1:0);
 return {folders:folders.sort(compare),lists:lists.sort(compare)};
}
function libraryNode(tag,text,className){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;}
function libraryButton(text,action,disabled=false){const button=libraryNode('button',text,'ghost small');button.type='button';button.onclick=action;button.disabled=disabled;return button;}
function navigateLibrary(folderId=null,view='folder'){
 if(libraryRuntime.deleting)return;
 libraryRuntime.folderId=folderId;libraryRuntime.view=view;libraryRuntime.query='';libraryRuntime.checkedLocalIds.clear();$('library-search').value='';renderLibrary();
}
function renderLibrary(){
 const region=$('library-browser');if(!region)return;region.hidden=!libraryEnabled();if(region.hidden)return;
 const runtime=libraryRuntime,snapshot=state.library.snapshot;
 const mutable=!runtime.busy && !runtime.deleting && !runtime.proposal && (libraryStandalone() || runtime.ready && state.library.authority==='server');
 $('library-new-folder').disabled=!mutable;$('library-move-selected').disabled=!mutable || !runtime.checkedLocalIds.size;
 $('library-delete-selected').disabled=!mutable || !runtime.checkedLocalIds.size;
 $('library-delete-selected').textContent='Delete selected'+(runtime.checkedLocalIds.size?' ('+runtime.checkedLocalIds.size+')':'');
 $('library-search').disabled=!!runtime.deleting;
 $('library-move-selected').textContent='Move selected'+(runtime.checkedLocalIds.size?' ('+runtime.checkedLocalIds.size+')':'');
 $('library-reload').hidden=libraryStandalone();$('library-reload').disabled=!!runtime.busy || !!runtime.deleting;
 $('library-retry').hidden=!runtime.proposal;$('library-retry').disabled=!!runtime.busy;$('library-dismiss').hidden=!runtime.proposal;
 $('library-save-restored').hidden=state.library.authority!=='restored' || libraryStandalone();$('library-save-restored').disabled=!!runtime.busy;
 $('library-use-server').hidden=state.library.authority!=='restored' || libraryStandalone();
 const nav=$('library-navigation');nav.replaceChildren();
 for(const [label,view] of [['My sets','folder'],['All sets','all'],['Unfiled','unfiled']]){const button=libraryButton(label,()=>navigateLibrary(null,view));button.setAttribute('aria-current',runtime.view===view && runtime.folderId===null?'page':'false');nav.append(button);}
 const crumbs=$('library-breadcrumbs');crumbs.replaceChildren();crumbs.append(libraryButton('My sets',()=>navigateLibrary()));
 if(runtime.view==='folder' && runtime.folderId){
  try{for(const folder of Library.path(snapshot,runtime.folderId)){crumbs.append(libraryNode('span','›'));crumbs.append(libraryButton(folder.name,()=>navigateLibrary(folder.id)));}}
  catch{runtime.folderId=null;}
 }else if(runtime.view!=='folder')crumbs.append(libraryNode('span','› '+(runtime.view==='all'?'All sets':'Unfiled')));
 const host=$('library-items');host.replaceChildren();const rows=libraryViewRows();
 for(const folder of rows.folders){
  const row=libraryNode('li',undefined,'library-row'),name=libraryButton(folder.name,()=>{navigateLibrary(folder.id);$('library-search').focus();});name.className='library-item-name ghost';row.append(name);
  const summary=libraryNode('details',undefined,'library-actions'),label=libraryNode('summary','Actions');summary.append(label);
  summary.append(libraryButton('Rename',()=>openLibraryFolder(folder.id),!mutable),libraryButton('Move',()=>openLibraryMove({type:'folder',id:folder.id}),!mutable),libraryButton('Delete',async()=>{if(confirm('Delete empty folder “'+folder.name+'”? Sets are never deleted by this action.') && await saveTeacherLibrary({type:'deleteFolder',id:folder.id}))$('library-search').focus();},!mutable));
  if(runtime.query)row.append(libraryNode('span',Library.path(snapshot,folder.id).map(f=>f.name).join(' › '),'hint library-path'));
  row.append(summary);host.append(row);
 }
 for(const list of rows.lists){
  const row=libraryNode('li',undefined,'library-row'),checkbox=libraryNode('input');checkbox.type='checkbox';checkbox.id='library-check-'+list.id;checkbox.checked=runtime.checkedLocalIds.has(list.id);checkbox.disabled=!!runtime.deleting;checkbox.setAttribute('aria-label','Select set '+libraryLabel(list));checkbox.onchange=()=>{checkbox.checked?runtime.checkedLocalIds.add(list.id):runtime.checkedLocalIds.delete(list.id);renderLibrary();$('library-check-'+list.id)?.focus();};
  const button=libraryButton(list.name,async()=>{if(await selectLibrarySet(list.id)){runtime.folderId=Library.folderOf(snapshot,librarySetId(list)) || null;runtime.view='folder';runtime.query='';$('library-search').value='';renderLibrary();}});button.className='library-item-name ghost';
  row.append(checkbox,button);if(runtime.query || runtime.view==='all')row.append(libraryNode('span',libraryLabel(list),'hint library-path'));if(list.id===listId)row.append(libraryNode('span','Open set','hint'));
  row.append(libraryButton('Move',()=>openLibraryMove({type:'sets',localIds:[list.id]}),!mutable));host.append(row);
 }
 if(!rows.folders.length && !rows.lists.length)host.append(libraryNode('li',runtime.query?'No sets or folders match your search.':state.lists.length || snapshot.folders.length?'This folder is empty. Create a set, import one, or move sets here.':'Create a set or import your first lesson.','hint library-empty'));
 const pending=$('library-pending');pending.replaceChildren();
 for(const intent of state.library.pendingPlacements){const list=state.lists.find(l=>l.id===intent.localId);if(!list)continue;const row=libraryNode('div',undefined,'library-pending-row');row.append(libraryNode('span',list.name+': folder placement needs retry.'));
  row.append(libraryButton(list.remoteVersion?'Retry folder placement':'Retry private save',()=>void retryLibraryPlacement(list,intent.folderId),!mutable),libraryButton('Choose folder',()=>openLibraryMove({type:'sets',localIds:[list.id]}),!mutable));pending.append(row);}
 $('library-status').textContent=runtime.busy?'Saving or loading folders…':runtime.message || (libraryStandalone()?'Folders are saved on this device.':!runtime.ready?'Loading saved folders…':'Folders are private to your teacher account.');
 if(runtime.cacheFailed && !runtime.busy)$('library-status').textContent+=' Saved server changes could not be cached on this device. Export a backup before clearing browser data.';
}
function openLibraryFolder(id=null,parentId=libraryDestination(),fromMove=false){
 const folder=id && state.library.snapshot.folders.find(f=>f.id===id);libraryRuntime.folderDraft={id,parentId,fromMove};libraryRuntime.opener=document.activeElement;
 $('library-folder-title').textContent=id?'Rename folder':'New folder';$('library-folder-name').value=folder?.name || '';$('library-folder-error').textContent='';$('library-folder-dialog').showModal();$('library-folder-name').focus();
}
function openLibraryMove(target){
 libraryRuntime.moveTarget=target;libraryRuntime.opener=document.activeElement;const select=$('library-move-destination');select.replaceChildren();
 const root=libraryNode('option','My sets');root.value='';select.append(root);
 for(const folder of state.library.snapshot.folders){const option=libraryNode('option',Library.path(state.library.snapshot,folder.id).map(f=>f.name).join(' › '));option.value=folder.id;option.disabled=target.type==='folder' && Library.path(state.library.snapshot,folder.id).some(f=>f.id===target.id);select.append(option);}
 select.value=libraryDestination() || '';if(select.selectedOptions?.[0]?.disabled)select.value='';$('library-move-error').textContent='';$('library-move-title').textContent=target.type==='folder'?'Move folder':'Move selected sets';$('library-move-dialog').showModal();select.focus();
}

function libraryForBackup(envelope,lists){
 const library=cleanLibraryState(envelope),counts=new Map();
 for(const list of lists){const id=librarySetId(list);counts.set(id,(counts.get(id)||0)+1);}
 if([...counts.values()].some(count=>count!==1))throw Error('Duplicate canonical set IDs make folder organization ambiguous. Export these sets individually.');
 for(const id of Object.keys(library.snapshot.placements)){
  if(!counts.has(id))throw Error('Some folder members are missing from this device. Export unsaved sets individually before recovering saved sets; keep browser data for recovery.');
  if(counts.get(id)!==1)throw Error('Duplicate canonical set IDs make the folder placement ambiguous. Export these sets individually.');
 }
 if(library.pendingPlacements.some(p=>!lists.some(l=>l.id===p.localId)))throw Error('A pending folder placement refers to a missing set.');
 return {...library,revision:null,authority:'restored'};
}
function librarySummary(snapshot,names){
 const lines=snapshot.folders.map(f=>'Folder: '+Library.path(snapshot,f.id).map(row=>row.name).join(' › '));
 for(const [id,name] of names){const folder=Library.folderOf(snapshot,id);lines.push((folder?Library.path(snapshot,folder).map(f=>f.name).join(' › '):'My sets')+' › '+name);}
 return lines.join('\n') || 'No folders or sets.';
}
async function reviewRestoredLibrary(){
 if(!libraryEnabled() || libraryStandalone() || state.library.authority!=='restored')return;
 const scope=libraryScope();
 try{
  const current=libraryResponse(await service('/teacher/library',{root:scope.root,token:scope.token}));if(!libraryActive(scope))return;
  const saved=await service('/teacher/sets',{root:scope.root,token:scope.token});if(!libraryActive(scope))return;
  const owned=new Map(saved.sets.map(row=>[row.pack.id,row.pack])),candidate=libraryForBackup(state.library,state.lists).snapshot;
  for(const id of Object.keys(candidate.placements)){
   const list=state.lists.find(l=>librarySetId(l)===id);if(!owned.has(id))throw Error('This account is missing set “'+(list?.name || id)+'”. Save or recover that set before uploading organization.');
   if(list.remoteConflict)throw Error('Resolve the saved-content conflict in “'+list.name+'” before uploading organization.');
   const pack=outputPack(list,await loadVocabulary(list));if(!libraryActive(scope))return;
   if(JSON.stringify(pack)!==JSON.stringify(owned.get(id)))throw Error('“'+list.name+'” differs from its private saved copy. Save or recover it before uploading organization.');
  }
  const names=new Map([...owned].map(([id,pack])=>[id,pack.name]));
  $('library-restore-current').value=librarySummary(current.library,names);$('library-restore-next').value=librarySummary(candidate,names);
  libraryRuntime.restorePreview={scope,current,revision:current.revision,library:candidate,confirmed:false};$('library-restore-dialog').showModal();$('library-restore-confirm').focus();
 }catch(error){if(libraryActive(scope))libraryMessage(error.message);}
}
function saveRestoredLibrary(preview){
 if(!preview?.confirmed || !libraryActive(preview.scope))return Promise.resolve(false);
 return queueLibrary(async scope=>{
  try{
   if(!libraryActive(preview.scope) || state.library.authority!=='restored' || !Library.equal(state.library.snapshot,preview.library))throw Error('The restored organization changed. Review it again.');
   const recoveryKey=KEY+'.library.restore-recovery.'+Date.now();localStorage.setItem(recoveryKey,JSON.stringify(preview.current));if(!libraryActive(scope))return false;
   const response=await putLibrarySnapshot(scope,preview.library,preview.revision);if(!response || !libraryActive(scope))return false;
   adoptLibrary(response);scope.runtime.restorePreview=null;libraryMessage('Restored organization saved. Previous folders are preserved on this device and included in Tools → Export device recovery data.');return true;
  }catch(error){if(libraryActive(scope))libraryMessage('Organization was not replaced. '+error.message);return false;}
 });
}

async function retryLibraryChange(){
 const scope=libraryScope(),proposal=scope.runtime.proposal;if(!proposal)return false;
 if(proposal.uncertain || !scope.runtime.ready){
  await loadTeacherLibrary();if(!libraryActive(scope) || !scope.runtime.ready || scope.runtime.proposal!==proposal)return false;
  if(Library.equal(state.library.snapshot,proposal.candidate)){
   scope.runtime.proposal=null;
   if(proposal.operation.type==='moveSets'){const ids=new Set(proposal.operation.setIds);state.library.pendingPlacements=state.library.pendingPlacements.filter(p=>{const list=state.lists.find(l=>l.id===p.localId);return !list || !ids.has(librarySetId(list));});save();}
   libraryMessage('The previous folder change is already saved.');renderLibrary();return true;
  }
  proposal.uncertain=false;libraryMessage('Folders reloaded. Review the current tree, then choose Retry again to apply your change.');renderLibrary();return false;
 }
 const saved=await saveTeacherLibrary(proposal.operation);if(!libraryActive(scope))return false;
 if(saved){scope.runtime.checkedLocalIds.clear();renderLibrary();}return saved;
}

async function deleteLibrarySelection(){
 const scope=libraryScope(),runtime=scope.runtime;
 if(!libraryEnabled() || runtime.busy || runtime.deleting || runtime.proposal || !libraryStandalone() && (!runtime.ready || state.library.authority!=='server' || navigator.onLine===false)){libraryMessage('Reload folders or finish the pending organization change before deleting sets.');return false;}
 const lists=state.lists.filter(list=>runtime.checkedLocalIds.has(list.id));if(!lists.length)return false;
 runtime.deleting=true;let deleted=0;renderLibrary();
 try{
  if(!await leaveTeacherSetWorkspace() || !libraryActive(scope))return false;
  const ending=libraryStandalone()?'This deletes their words and learning progress on this device.':'This deletes their private saved copies, stops pending recordings, and clears their learning progress on this device. Published student links remain available.';
  if(!confirm('Delete '+lists.length+' selected set'+(lists.length===1?'':'s')+'?\n\n'+lists.map(list=>'• '+libraryLabel(list)).join('\n')+'\n\n'+ending))return false;
  for(const list of lists){
   if(!libraryActive(scope))return false;
   libraryMessage('Deleting sets… '+deleted+' of '+lists.length+' deleted.');renderLibrary();
   if(!await deleteTeacherSet(list) || !libraryActive(scope))return false;
   if(!libraryStandalone())deleted++;
   if(!removeLocalSet(list))throw Error(libraryStandalone()?'Browser storage could not save deletion. The set and its selection were kept. Reload before continuing.':'Browser storage could not save deletion cleanup. Reload before continuing; server deletions remain applied.');
   if(libraryStandalone())deleted++;
   runtime.checkedLocalIds.delete(list.id);
  }
  libraryMessage(deleted+' selected set'+(deleted===1?'':'s')+' deleted.');return true;
 }catch(error){if(libraryActive(scope))libraryMessage(deleted+' of '+lists.length+' sets deleted. Remaining sets are still selected. '+error.message);return false;}
 finally{runtime.deleting=false;if(libraryActive(scope)){renderSetup();renderLibrary();$('library-search').focus();}}
}
