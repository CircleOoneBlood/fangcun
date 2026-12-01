import test from 'node:test';
import assert from 'node:assert/strict';
import {createSelectionDrag,advanceSelectionDrag} from '../src/selection-drag.js';
import {normalizeNoteTitles} from '../src/slide-titles.js';
import {overlaps} from '../src/model.js';
const b=(id,col,row,w=6,h=10)=>({id,col,row,w,h});
const valid=blocks=>{for(const a of blocks)for(const c of blocks)if(a.id!==c.id)assert.ok(!overlaps(a,c),a.id+'/'+c.id);};
test('group movement preserves relative offsets and leaves a gap occupant untouched',()=>{
 const base=[b('a',0,0),b('gap',0,11),b('c',0,22)];
 let s=advanceSelectionDrag(createSelectionDrag(base,['a','c']),{x:300,y:0},0);
 assert.equal(s.phase,'free');assert.equal(s.drop[0].col,9);assert.equal(s.drop[2].col,9);assert.equal(s.drop[2].row-s.drop[0].row,22);assert.deepEqual(s.drop[1],base[1]);valid(s.drop);
});
test('group resists then displaces a neighbor only after the gate; reverse restores it',()=>{
 const base=[b('a',0,0),b('c',8,0),b('target',0,20,24)];
 let s=advanceSelectionDrag(createSelectionDrag(base,['a','c']),{x:0,y:118},0);
 s=advanceSelectionDrag(s,{x:0,y:118},5000);assert.equal(s.phase,'resisted');assert.equal(s.layout[2].row,20);
 s=advanceSelectionDrag(s,{x:0,y:240},5100);assert.equal(s.phase,'yielding');assert.equal(s.drop[0].row,20);assert.equal(s.drop[1].row,20);assert.equal(s.drop[2].row,31);valid(s.drop);
 s=advanceSelectionDrag(s,{x:0,y:225},5200);assert.equal(s.phase,'returning');assert.deepEqual(s.layout,base);valid(s.drop);
});
test('group never displaces a locked neighbor',()=>{
 const base=[b('a',0,0),b('c',8,0),{...b('target',0,20,24),locked:true}];
 let s=advanceSelectionDrag(createSelectionDrag(base,['a','c']),{x:0,y:240},0);s=advanceSelectionDrag(s,{x:0,y:240},1000);
 assert.equal(s.phase,'locked');assert.deepEqual(s.layout,base);valid(s.drop);
});
test('group is clamped as a whole at the horizontal page edge',()=>{
 const base=[b('a',0,0),b('c',8,0)];const s=advanceSelectionDrag(createSelectionDrag(base,['a','c']),{x:1000,y:120},0);
 assert.equal(s.drop[1].col+s.drop[1].w,24);assert.equal(s.drop[1].col-s.drop[0].col,8);valid(s.drop);
});
test('a group can reverse a top insertion even after the pointer overshoots the page',()=>{
 const base=[b('target',0,0,24,14),b('a',0,15,12,14),b('c',12,15,12,14)];
 let s=advanceSelectionDrag(createSelectionDrag(base,['a','c']),{x:0,y:-200},0);s=advanceSelectionDrag(s,{x:0,y:-200},520);
 assert.equal(s.phase,'yielding');assert.equal(s.drop[1].row,0);assert.equal(s.drop[2].row,0);valid(s.drop);
 s=advanceSelectionDrag(s,{x:0,y:-180},600);assert.equal(s.phase,'returning');assert.deepEqual(s.layout,base);
});
test('legacy title becomes slide metadata without losing text; migration is idempotent',()=>{
 const original={id:'n',pages:[{id:'p',title:'第一页',blocks:[{...b('title',0,0,24,12),type:'title',source:'二元函数',eyebrow:'数学',subtitle:'第一行\n第二行'},{...b('body',0,13),source:'保留正文'}]}]};
 const next=normalizeNoteTitles(original),p=next.pages[0];assert.equal(p.title,'二元函数');assert.equal(p.subtitle,'第一行\n第二行');assert.equal(p.eyebrow,'数学');assert.equal(p.blocks.length,1);assert.equal(p.blocks[0].row,0);assert.equal(p.blocks[0].source,'保留正文');assert.equal(original.pages[0].blocks.length,2);assert.equal(normalizeNoteTitles(next),next);
});
test('custom slide names and side-by-side layouts survive title migration',()=>{
 const note={pages:[{title:'自定名称',blocks:[{...b('title',0,0),type:'title',source:'旧标题'},b('body',8,0)]}]};
 const p=normalizeNoteTitles(note).pages[0];assert.equal(p.title,'自定名称');assert.equal(p.blocks[0].row,0);
});
