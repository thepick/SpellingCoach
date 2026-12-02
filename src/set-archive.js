const SetArchiveMedia = typeof module === 'object' && module.exports ? require('./media-model.js') : MediaModel;
const SetArchive = (() => {
 const MAX_AUDIO_SIZE = 2 * 1024 * 1024;
 const MAX_TOTAL_AUDIO_SIZE = 100 * 1024 * 1024;
 const SKILLS = new Set(['spelling','vocabulary','study']);
 const ownKeys = (value, allowed, label) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key=>!allowed.includes(key))) throw Error('Invalid '+label+'.');
 };
 const plain = (value, max, label) => {
  if (typeof value !== 'string' || !value.trim()) throw Error('Invalid '+label+'.');
  const result=value.normalize('NFC').trim();
  if ([...result].length>max || /[<>\x00-\x1F\x7F\u202A-\u202E\u2066-\u2069]/u.test(result)) throw Error('Invalid '+label+'.');
  return result;
 };
 const wordKey = word => word.normalize('NFC').trim().replace(/\s+/gu,' ').toLowerCase();
 function zipPath(value, prefix, extensions, label) {
  if (typeof value!=='string' || !value || value.includes('\\') || value.startsWith('/') || /[\x00-\x1F\x7F]/u.test(value)) throw Error('Invalid '+label+' path.');
  const path=value.normalize('NFC'), parts=path.split('/');
  if (parts.some(part=>!part || part==='.' || part==='..' || /[<>:"|?*]/u.test(part) || /[. ]$/u.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part)) || !path.startsWith(prefix) || !extensions.some(ext=>path.toLowerCase().endsWith(ext))) throw Error('Invalid '+label+' path.');
  return path;
 }
 function validate(manifest) {
  ownKeys(manifest,['kind','v','sets','assets','images','audio','missingAudio'],'archive manifest');
  if (manifest.kind!=='wordlab-media' || manifest.v!==2 || !Array.isArray(manifest.sets) || manifest.sets.length>2000 ||
      !Array.isArray(manifest.images) || manifest.images.length>2000 || !Array.isArray(manifest.audio) || manifest.audio.length>4000 || !Array.isArray(manifest.missingAudio) || manifest.missingAudio.length>4000 ||
      !manifest.assets || typeof manifest.assets!=='object' || Array.isArray(manifest.assets) || Object.keys(manifest.assets).length>2000) throw Error('Invalid archive manifest.');
  const sets=[], listIds=new Set(), associations=new Set();
  for (const source of manifest.sets) {
   ownKeys(source,['listId','packId','name','terms','words'],'archive set');
   const listId=plain(source.listId,288,'list ID'), packId=plain(source.packId,288,'pack ID'), name=plain(source.name,80,'set name');
   if (typeof source.terms!=='boolean' || !Array.isArray(source.words) || source.words.length<1 || source.words.length>200 || listIds.has(listId)) throw Error('Invalid archive set.');
   const seen=new Set(), words=source.words.map(value=>plain(value,80,'word'));
   for (const word of words) {
    const key=wordKey(word);
    if (!/[\p{L}\p{N}]/u.test(word) || /[\r\n\t_]/u.test(word) || seen.has(key)) throw Error('Invalid or duplicate archive word.');
    seen.add(key); associations.add(JSON.stringify([listId,key]));
   }
   listIds.add(listId); sets.push({listId,packId,name,terms:source.terms,words});
  }
  const assets={}, paths=new Set();
  for (const [imageId,value] of Object.entries(manifest.assets)) {
   if (typeof imageId!=='string' || typeof value!=='string') throw Error('Invalid archive assets.');
   const path=zipPath(value,'images/',['.png','.jpg','.jpeg','.webp'],'image'), key=path.toLowerCase();
   if (paths.has(key)) throw Error('Duplicate archive path.');
   paths.add(key); Object.defineProperty(assets,imageId,{value:path,enumerable:true,writable:true,configurable:true});
  }
  const images=[], imageWords=new Set(), imageMetadata=new Map();
  for (const source of manifest.images) {
   ownKeys(source,['listId','word','image'],'archive image entry');
   const listId=plain(source.listId,288,'list ID'), word=plain(source.word,80,'word'), wordKeyValue=wordKey(word), association=JSON.stringify([listId,wordKeyValue]);
   if (!associations.has(association) || imageWords.has(association)) throw Error('Invalid or duplicate archive image association.');
   const image=SetArchiveMedia.validate(source.image), path=assets[image.id];
   if (!path) throw Error('Archive image metadata has no matching asset.');
   const {alt,source:origin,credit,license,...physical}=image;const serialized=JSON.stringify(physical);
   if (imageMetadata.has(image.id) && imageMetadata.get(image.id)!==serialized) throw Error('Conflicting archive image metadata.');
   imageMetadata.set(image.id,serialized); imageWords.add(association); images.push({listId,word,image});
  }
  let totalSize=0;
  const audio=[], audioIds=new Set();
  for (const source of manifest.audio) {
   ownKeys(source,['listId','word','skill','text','path','hash','size'],'archive audio entry');
   const entry={listId:plain(source.listId,288,'list ID'),word:plain(source.word,80,'word'),skill:source.skill,text:plain(source.text,600,'audio text'),path:zipPath(source.path,'audio/',['.wav'],'audio'),hash:source.hash,size:source.size};
   if (!SKILLS.has(entry.skill) || !/^[a-f0-9]{64}$/u.test(entry.hash) || !Number.isSafeInteger(entry.size) || entry.size<1 || entry.size>MAX_AUDIO_SIZE || !associations.has(JSON.stringify([entry.listId,wordKey(entry.word)]))) throw Error('Invalid archive audio entry.');
   const id=JSON.stringify([entry.listId,wordKey(entry.word),entry.skill,entry.text]), pathKey=entry.path.toLowerCase();
   if (audioIds.has(id) || paths.has(pathKey)) throw Error('Duplicate archive audio entry or path.');
   audioIds.add(id); paths.add(pathKey); totalSize+=entry.size; audio.push(entry);
  }
  if (totalSize>MAX_TOTAL_AUDIO_SIZE) throw Error('Archive audio exceeds 100 MB.');
  const missingAudio=[], missingIds=new Set();
  for (const source of manifest.missingAudio) {
   ownKeys(source,['listId','word','skill','text'],'missing archive audio entry');
   const entry={listId:plain(source.listId,288,'list ID'),word:plain(source.word,80,'word'),skill:source.skill,text:plain(source.text,600,'audio text')};
   if (!SKILLS.has(entry.skill) || !associations.has(JSON.stringify([entry.listId,wordKey(entry.word)]))) throw Error('Invalid missing archive audio entry.');
   const id=JSON.stringify([entry.listId,wordKey(entry.word),entry.skill,entry.text]);
   if (missingIds.has(id) || audioIds.has(id)) throw Error('Duplicate or conflicting missing audio entry.');
   missingIds.add(id); missingAudio.push(entry);
  }
  return {kind:'wordlab-media',v:2,sets,assets,images,audio,missingAudio};
 }
 function identity(entry) {
  return JSON.stringify([entry.listId,wordKey(entry.word),entry.skill,entry.text]);
 }
 function project(pack, options={}) {
  const words=pack.words.map(row=>{
   if (!options.terms) return {word:row.word,vocabulary:null};
   if (options.images) return row;
   const {image,...projected}=row;
   return projected;
  });
  return {...pack,words};
 }
 return {validate,identity,project};
})();
if (typeof module === 'object' && module.exports) module.exports = SetArchive;
