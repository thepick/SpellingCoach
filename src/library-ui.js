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
