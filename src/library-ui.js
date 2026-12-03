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
function resetLibraryRuntime(){libraryRuntime={epoch:++libraryEpoch,chain:Promise.resolve(),ready:false,busy:0,loading:null,proposal:null,view:'folder',folderId:null,query:'',checkedLocalIds:new Set(),message:'',restoredServer:null};}
function libraryMessage(text){libraryRuntime.message=text;const node=$('library-status');if(node)node.textContent=text;}
function libraryResponse(response){
 if(!response || !Number.isSafeInteger(response.revision) || response.revision<0)throw Error('The service returned invalid folder organization.');
 return {revision:response.revision,library:Library.validate(response.library)};
}
function adoptLibrary(response){
 const parsed=libraryResponse(response);state.library={...state.library,snapshot:parsed.library,revision:parsed.revision,authority:'server'};libraryRuntime.ready=true;
 if(!save())libraryMessage('Folders saved on the server. Browser caching failed; reconnect before organizing again after a reload.');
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
  catch{throw Error('Could not confirm the folder change. Reconnect and check before retrying.');}
  if(!libraryActive(scope))return null;
  if(Library.equal(current.library,candidate))return current;
  if(state.library.authority==='restored')scope.runtime.restoredServer=current;else adoptLibrary(current);
  throw Error('Folders changed in another browser. Review the current folders, then retry your change.');
 }
}
function saveTeacherLibrary(operation){
 return queueLibrary(async scope=>{
  try{
   if(!libraryEnabled())throw Error('Sign in to organize your sets.');
   if(!libraryStandalone() && (!scope.runtime.ready || state.library.authority!=='server' || state.library.revision===null))throw Error('Reload folders, or finish reviewing restored organization, before making changes.');
   if(!libraryStandalone() && typeof navigator!=='undefined' && navigator.onLine===false)throw Error('You are offline. Reconnect before changing folders.');
   const candidate=Library.apply(state.library.snapshot,operation);
   if(libraryStandalone()){
    const previous=state.library;state.library={...previous,snapshot:candidate};if(!save()){state.library=previous;throw Error('Browser storage could not save this folder change.');}
   }else{
    const response=await putLibrarySnapshot(scope,candidate,state.library.revision);if(!response || !libraryActive(scope))return false;adoptLibrary(response);
   }
   scope.runtime.proposal=null;libraryMessage('Folder organization saved.');return true;
  }catch(error){if(libraryActive(scope)){scope.runtime.proposal=operation;libraryMessage(error.message);}return false;}
 });
}
function libraryDestination(){return libraryRuntime.view==='folder'?libraryRuntime.folderId:null;}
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
 window.addEventListener('focus',()=>{if(document.visibilityState!=='hidden' && !libraryRuntime.proposal && !libraryRuntime.busy)void loadTeacherLibrary();});
}
function renderLibrary(){}
