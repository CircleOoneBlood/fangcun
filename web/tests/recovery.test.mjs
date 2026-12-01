import test from 'node:test';
import assert from 'node:assert/strict';
import {equivalentWorkspace} from '../src/model/recovery.js';
const draft={id:'ws',name:'Workspace',notes:[{id:'n',title:'Note',pages:[]}],folders:[],revision:'old'};
test('commit acknowledgement race preserves content without a false conflict',()=>{
 assert.ok(equivalentWorkspace(draft,{...draft,revision:'new',updatedAt:123,kind:'disk',root:'/tmp/ws',noteOrder:['n'],notes:[{...draft.notes[0],path:'Note.note'}]}));
});
test('different edits and folder moves remain conflicts',()=>{
 assert.equal(equivalentWorkspace(draft,{...draft,notes:[{...draft.notes[0],title:'Edited'}]}),false);
 assert.equal(equivalentWorkspace(draft,{...draft,notes:[{...draft.notes[0],path:'Folder/Note.note'}]}),false);
 assert.equal(equivalentWorkspace(draft,{...draft,openNoteIds:['n']}),false);
});

test('server refresh retains unchanged cells through insertion and reordering',async()=>{
 const {structuralShare}=await import('../src/model/structural-share.js');
 const old={revision:'a',notes:[{id:'n',pages:[{id:'p',blocks:[{id:'a',source:'原文'},{id:'b',source:'公式'}]}]}]};
 assert.equal(structuralShare(old,JSON.parse(JSON.stringify(old))),old);
 const next=JSON.parse(JSON.stringify(old));next.revision='b';next.notes[0].pages[0].blocks.unshift({id:'new',source:'整理版'});
 const shared=structuralShare(old,next);
 assert.equal(shared.notes[0].pages[0].blocks[1],old.notes[0].pages[0].blocks[0]);
 assert.equal(shared.notes[0].pages[0].blocks[2],old.notes[0].pages[0].blocks[1]);
 assert.deepEqual(shared,next);
 const meta=structuralShare(old,{...old,revision:'c'});assert.equal(meta.notes,old.notes);
});

import {uniqueImportTitle} from '../src/import-title.js';
test('reimport keeps the original and chooses an available filename',()=>{
 const notes=[{title:'课堂笔记'},{title:'课堂笔记（导入）'}];
 assert.equal(uniqueImportTitle('课堂笔记',notes),'课堂笔记（导入 2）');
 assert.equal(uniqueImportTitle('另一份笔记',notes),'另一份笔记');
 assert.deepEqual(notes,[{title:'课堂笔记'},{title:'课堂笔记（导入）'}]);
});
test('import naming handles sanitized and truncated filename collisions',()=>{
 assert.equal(uniqueImportTitle('a/b',[{title:'a_b'}]),'a_b（导入）');
 assert.equal(uniqueImportTitle(' .. ',[]),'未命名笔记');
 const title='笔'.repeat(100),first=uniqueImportTitle(title,[{title}]);
 assert.equal(Array.from(first).length,100);
 assert.equal(first.endsWith('（导入）'),true);
 assert.notEqual(uniqueImportTitle(title,[{title},{title:first}]),first);
});
