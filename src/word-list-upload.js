let wordListUpload={version:0,source:null,url:'',busy:false,review:null};
function resetWordListUpload() {
 wordListUpload.version++;
 if(wordListUpload.url)URL.revokeObjectURL(wordListUpload.url);
 wordListUpload.source=null;wordListUpload.url='';wordListUpload.review=null;
 $('word-list-file').value='';$('word-list-source-text').value='';$('word-list-candidates').value='';
 $('word-list-source-image').removeAttribute('src');$('word-list-source-figure').hidden=true;
 $('word-list-text-input').hidden=false;$('word-list-review').hidden=true;$('word-list-clear').hidden=true;
 $('word-list-status').textContent='';$('word-list-uncertain').textContent='';
 $('word-list-preview').classList.toggle('has-image',false);
 $('word-list-upload').hidden=entryPage!=='teacher' || ai.role!=='teacher' || !ai.token;
 setWordListUploadBusy(false);
}
function setWordListUploadBusy(busy) {
 if(busy===wordListUpload.busy)return;
 wordListUpload.busy=busy;
 for(const id of ['word-list-file','word-list-source-text','word-list-candidates','word-list-extract','word-list-add','save-list-draft','import-csv','create-import-terms','split-list'])$(id).disabled=busy;
}
function wordListUploadCurrent(snapshot) {
 return wordListUpload.version===snapshot.version && listDraft===snapshot.draft && state===snapshot.owner
  && ai.token===snapshot.token && ai.root===snapshot.root && $('create-list-dialog').open;
}
function wordListUploadSnapshot() {
 return {version:wordListUpload.version,draft:listDraft,owner:state,token:ai.token,root:ai.root};
}
async function wordListUploadBase64(blob) {
 const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';
 for(let offset=0;offset<bytes.length;offset+=32768)binary+=String.fromCharCode(...bytes.subarray(offset,offset+32768));
 return btoa(binary);
}
function initWordListUpload() {
 $('word-list-clear').onclick=()=>{if(!$('save-list-draft').disabled || wordListUpload.busy)resetWordListUpload();};
 $('create-list-dialog').addEventListener('close',resetWordListUpload);
 $('word-list-source-text').oninput=()=>{
  wordListUpload.version++;wordListUpload.review=null;$('word-list-review').hidden=true;$('word-list-candidates').value='';$('word-list-status').textContent='';
  try {WordListImport.validateSourceText($('word-list-source-text').value);}
  catch(error){$('word-list-status').textContent=error.message;}
 };
 $('word-list-file').onchange=async event=>{
  const file=event.target.files[0];event.target.value='';
  if(!file || !listDraft || wordListUpload.busy || $('save-list-draft').disabled)return;
  resetWordListUpload();const snapshot=wordListUploadSnapshot();
  setWordListUploadBusy(true);$('word-list-status').textContent='Reading source...';
  try {
   if(/\.(txt|csv|tsv)$/i.test(file.name)) {
    if(file.size>80000)throw Error('Choose a text file with up to 20000 characters.');
    let text;
    try {text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());}
    catch(error){throw Error('This file is not valid UTF-8 text. Save it as UTF-8 and upload it again.');}
    WordListImport.validateSourceText(text);
    if(!wordListUploadCurrent(snapshot))return;
    $('word-list-source-text').value=text;
   } else {
    const {image,blob}=await processTermImage(file),base64=await wordListUploadBase64(blob);
    if(!wordListUploadCurrent(snapshot))return;
    wordListUpload.source={image,base64};wordListUpload.url=URL.createObjectURL(blob);
    $('word-list-source-image').src=wordListUpload.url;$('word-list-source-figure').hidden=false;
    $('word-list-text-input').hidden=true;$('word-list-preview').classList.toggle('has-image',true);
   }
   $('word-list-clear').hidden=false;$('word-list-status').textContent='Source ready. Choose Extract words, then check the results.';
  }catch(error){if(wordListUploadCurrent(snapshot))$('word-list-status').textContent=error.message;}
  finally{if(wordListUploadCurrent(snapshot))setWordListUploadBusy(false);}
 };
 $('word-list-extract').onclick=async()=>{
  if(!listDraft || wordListUpload.busy || $('save-list-draft').disabled || ai.role!=='teacher' || !ai.token)return;
  const text=$('word-list-source-text').value;
  if(!wordListUpload.source)try {WordListImport.validateSourceText(text);}
  catch(error){$('word-list-status').textContent=error.message;return;}
  const snapshot=wordListUploadSnapshot(),body={consent:true,...(wordListUpload.source || {text})};
  setWordListUploadBusy(true);
  $('word-list-status').textContent='Extracting words... This can take a moment.';
  try {
   const result=await service('/teacher/wordlist',{root:snapshot.root,token:snapshot.token,method:'POST',body});
   if(!wordListUploadCurrent(snapshot))return;
   if(!Array.isArray(result.words) || !Array.isArray(result.uncertain) || result.uncertain.some(word=>!result.words.includes(word)))throw Error('The word list response was incomplete. Try again.');
   const checked=WordListImport.validateResult({tooMany:false,words:result.words.map(word=>({word,uncertain:result.uncertain.includes(word)}))});
   $('word-list-candidates').value=checked.words.join('\n');$('word-list-review').hidden=false;
   wordListUpload.review=snapshot;
   $('word-list-uncertain').textContent=checked.uncertain.length?'Check these readings carefully: '+checked.uncertain.join(', '):'Check every word against the source before adding it.';
   $('word-list-status').textContent=checked.words.length+' words found. Edit the draft below, then choose Add words to list.';
   setWordListUploadBusy(false);$('word-list-candidates').focus();
  }catch(error){if(wordListUploadCurrent(snapshot))$('word-list-status').textContent='Could not extract words: '+error.message;}
  finally{if(wordListUploadCurrent(snapshot))setWordListUploadBusy(false);}
 };
 $('word-list-add').onclick=()=>{
  if(!listDraft || wordListUpload.busy || $('save-list-draft').disabled || $('word-list-review').hidden || !wordListUpload.review || !wordListUploadCurrent(wordListUpload.review))return;
  try {
   const candidates=Vocabulary.normalizeWords($('word-list-candidates').value.split(/\r?\n/).map(word=>word.trim()).filter(Boolean));
   if(!candidates.length)throw Error('Keep at least one word in the extraction draft.');
   const words=Vocabulary.normalizeWords([...draftWords(),...candidates]);
   $('create-list-words').value=words.join('\n');$('create-list-words').setCustomValidity('');$('split-list').hidden=true;
   $('word-list-status').textContent='Words added to the list above. Review it, then save when ready.';
   editorStatus('Extracted words added to your draft. Nothing has been saved yet.');
  }catch(error){$('word-list-status').textContent=error.message;}
 };
}
