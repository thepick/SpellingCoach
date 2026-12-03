const WordListImport=(()=>{
 function validateSourceText(text) {
  if(typeof text!=='string' || !text.trim() || text.length>20000)
   throw Error('Choose source text with 1 to 20000 characters.');
  if(/[\p{Cc}\p{Cs}\ufffd]/u.test(text.replace(/[\t\r\n]/g,'')))
   throw Error('The source contains non-text or invalid characters. Use plain UTF-8 text.');
  return text;
 }
 function validateResult(value) {
  if(!value || Object.keys(value).some(key=>!['words','tooMany'].includes(key)) || !Array.isArray(value.words) || typeof value.tooMany!=='boolean' || value.words.length>400)
   throw Error('The extraction response was incomplete. Try a clearer screenshot or paste the words.');
  if(value.tooMany)throw Error('More than 200 words were found. Upload a smaller part of the list.');
  const words=new Map(),uncertain=new Set();
  for(const row of value.words) {
   if(!row || Object.keys(row).some(key=>!['word','uncertain'].includes(key)) || typeof row.word!=='string' || typeof row.uncertain!=='boolean')throw Error('The extracted words could not be read. Try again.');
   const word=row.word.normalize('NFC').trim().replace(/\s+/g,' ');
   if(!word || [...word].length>80 || /[<>\p{C}\r\n\t]/u.test(row.word) || !/\p{L}/u.test(word))
    throw Error('An extracted word could not be read safely. Try a clearer screenshot.');
   const key=word.toLowerCase();
   if(!words.has(key))words.set(key,word);
   if(row.uncertain)uncertain.add(key);
  }
  if(!words.size)throw Error('No spelling or vocabulary words were found. Try a clearer screenshot or paste the words.');
  if(words.size>200)throw Error('More than 200 words were found. Upload a smaller part of the list.');
  return {words:[...words.values()],uncertain:[...words].filter(([key])=>uncertain.has(key)).map(([,word])=>word)};
 }
 return {validateSourceText,validateResult};
})();
if(typeof module==='object' && module.exports)module.exports=WordListImport;
