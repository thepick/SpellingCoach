const Spelling = (() => {
 const normalize = value => String(value ?? '').normalize('NFC').trim().replace(/[’‘]/g,"'");
 const targetPattern = word => new RegExp('(^|[^\\p{L}\\p{M}\\p{N}])(' + normalize(word).replace(/[.*+?^${}()|[\]\\]/g,'\\$&') + ')(?=$|[^\\p{L}\\p{M}\\p{N}])','giu');
 const contains = (sentence,word) => targetPattern(word).test(normalize(sentence));
 const stop = text => /[.!?,;:]$/.test(text) ? text : text + '.';

 function text(record) {
  if (!record.spelling) return record.word;
  const {sentence,pronunciation} = record.spelling;
  const spoken = pronunciation || record.word;
  const context = pronunciation ? normalize(sentence).replace(targetPattern(record.word),(_,before)=>before+pronunciation) : sentence;
  return [stop(spoken),stop(context),stop(spoken)].join(' ');
 }

 function validate(value,word) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key=>!['sentence','pronunciation'].includes(key))) throw Error('Invalid spelling audio settings.');
  const plain = (input,max,label,empty=false) => {
   if(typeof input!=='string' || (!empty && !input.trim()) || input.length>max || /[<>\x00-\x1F\x7F\u202A-\u202E\u2066-\u2069]/u.test(input)) throw Error(label+' must be plain text, up to '+max+' characters.');
   return normalize(input);
  };
  const sentence=plain(value.sentence,300,'Spelling sentence');
  const pronunciation=plain(value.pronunciation ?? '',80,'Pronunciation wording',true);
  if(!contains(sentence,word))throw Error('The spelling sentence must include the exact target word.');
  if(/^\/.*\/$/u.test(pronunciation))throw Error('Use pronunciation wording, such as dee-moat, rather than IPA between slashes.');
  const result={sentence,pronunciation};
  if(text({word,spelling:result}).length>600)throw Error('Shorten the spelling sentence or pronunciation wording to fit 600 spoken characters.');
  return result;
 }

 function suggestion(record) {
  return record.spelling?.sentence || record.vocabulary?.examples?.find(sentence=>contains(sentence,record.word)) ||
   record.vocabulary?.clozeQuestions?.map(q=>q.sentence.replace('_____',record.word)).find(sentence=>contains(sentence,record.word)) || '';
 }
 return {text,validate,suggestion};
})();
if(typeof module==='object' && module.exports)module.exports=Spelling;
