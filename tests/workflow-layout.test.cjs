const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const page=fs.readFileSync('src/page.html','utf8');

test('Share precedes word review and Copy sits beside the generated student link',()=>{
 assert(page.indexOf('id="workspace-share-slot"')<page.indexOf('id="workspace-vocabulary"'));
 assert.match(page,/<div class="student-link-row"><input id="ai-student-link"[^>]*><button[^>]*id="ai-share"[^>]*>Copy<\/button><\/div>/);
 assert(!page.includes('More drafting options for this set'));
 assert(!page.includes('Vocabulary reuse'));assert(!page.includes('id="ai-publish-cache"'));
 const teacher=fs.readFileSync('src/teacher.js','utf8');
 for(const id of ['ai-dialect','ai-esl','ai-distractors','ai-explanations','ai-reuse','ai-only-missing','ai-publish-cache']){
  assert(!page.includes('id="'+id+'"'));assert(!teacher.includes("$('"+id+"')"));
 }
});

test('the normal workspace keeps word editing and practice rules in named disclosures',()=>{
 assert(/<details id="workspace-words-editor"/.test(page));
 assert(/<details id="shared-practice-options"/.test(page));
 assert(/<details id="vocab-more-actions"/.test(page));
 assert(!/<form id="teacher-keys-form"[\s\S]*?id="teacher-reload-sets"[\s\S]*?<\/form>/.test(page));
 assert(/id="tools-recovery"/.test(page));
});

test('student example sentences remain part of ordinary vocabulary review',()=>{
 assert(page.indexOf('id="vocab-examples"')<page.indexOf('id="vocab-advanced"'));
 assert(/id="vocab-review-content"/.test(page));
 assert(/id="vocab-word-next"/.test(page));
});

test('the combined generation action stays visible above the vocabulary disclosure',()=>{
 assert(page.indexOf('id="workspace-generation-slot"')<page.indexOf('id="workspace-vocabulary"'));
 assert.equal((page.match(/id="ai-generate"/g)||[]).length,1);
 assert.match(page,/id="ai-generate">Generate sentences and audio<\/button>/);
});
