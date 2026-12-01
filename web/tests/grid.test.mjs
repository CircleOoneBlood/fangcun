import test from 'node:test';
import assert from 'node:assert/strict';
import {placeBlock,overlaps,resizeBlock,CELL_WIDTH,ROW_HEIGHT} from '../src/model.js';
const block=(id,col,row,w=12,h=10)=>({id,col,row,w,h,type:'markdown',source:id});
const valid=blocks=>{assert.equal(new Set(blocks.map(b=>b.id)).size,blocks.length);for(const a of blocks){assert.ok(a.col>=0&&a.col+a.w<=24&&a.row>=0);for(const b of blocks){if(a.id!==b.id)assert.equal(overlaps(a,b),false,`${a.id}/${b.id} overlap`);}}};
test('different-size move pushes a collision chain down',()=>{const input=[block('a',0,0,15),block('b',15,0,9),block('c',0,11,24),block('d',0,22,24)];const {blocks}=placeBlock(input,'a',9,0);valid(blocks);assert.ok(blocks.find(b=>b.id==='b').row>=11);assert.ok(blocks.find(b=>b.id==='d').row>=33);});
test('resizing pushes rather than swaps',()=>{const input=[block('a',0,0,24,14),block('b',0,11,24,14)];const {blocks,kind}=placeBlock(input,'a',0,0,{swap:false});assert.notEqual(kind,'交换位置');assert.equal(blocks[0].row,0);assert.equal(blocks[1].row,15);valid(blocks);});
test('placements stay on-page, preserve items, and never overlap',()=>{const initial=[block('a',0,0),block('b',12,0),block('c',0,11,24),block('d',0,22,9),block('e',9,22,15)];for(let col=-6;col<=30;col+=3){for(let row=-8;row<=45;row+=4){for(const b of initial){const result=placeBlock(initial,b.id,col,row).blocks;valid(result);assert.deepEqual(result.map(x=>x.source),initial.map(x=>x.source));}}}});

test('four boundaries keep their opposite edge fixed and clamp to minimum size',()=>{const input=[block('a',6,15,12,20)];for(const edge of ['n','s','e','w','ne','nw','se','sw']){const [resized]=resizeBlock(input,'a',edge,2*CELL_WIDTH,3*ROW_HEIGHT);if(edge.includes('w'))assert.equal(resized.col+resized.w,18);if(edge.includes('n'))assert.equal(resized.row+resized.h,35);if(edge.includes('e'))assert.equal(resized.col,6);if(edge.includes('s'))assert.equal(resized.row,15);valid([resized]);}const [min]=resizeBlock(input,'a','nw',9999,9999);assert.equal(min.w,6);assert.equal(min.h,8);const [max]=resizeBlock(input,'a','ne',9999,-9999);assert.equal(max.col+max.w,24);assert.equal(max.row,0);});
test('edge resizing displaces a lower neighbor without swapping',()=>{const input=[block('a',0,0,24,10),block('b',0,11,24,10)];const result=resizeBlock(input,'a','s',0,5*ROW_HEIGHT);assert.equal(result[0].row,0);assert.equal(result[1].row,16);valid(result);});
test('ordinary placement never exchanges equal-size blocks',()=>{const input=[block('a',0,0),block('b',12,0)];const {blocks,kind}=placeBlock(input,'a',12,0);assert.notEqual(kind,'交换位置');assert.equal(blocks[1].col,12);assert.equal(blocks[1].row,11);valid(blocks);});

test('live resizing tracks sub-grid motion on all eight handles and snaps only on commit',()=>{
 const input=[block('a',6,15,12,20),block('b',0,36,24,10)];
 for(const edge of ['n','s','e','w','ne','nw','se','sw']){
  const live=resizeBlock(input,'a',edge,3,3,{snap:false});const final=resizeBlock(input,'a',edge,3,3);
  if(edge.includes('e')||edge.includes('w'))assert.notEqual(live[0].w,input[0].w);
  if(edge.includes('n')||edge.includes('s'))assert.notEqual(live[0].h,input[0].h);
  assert.deepEqual(final[0],input[0]);valid(live);
 }
});
test('resize frames coalesce events, retain final release coordinates, and cancel pending work',async()=>{
 const {resizeFrame}=await import('../src/resize-frame.js');let scheduled;let calls=[];
 const queue=resizeFrame(v=>calls.push(v),fn=>{scheduled=fn;return 1;},()=>{scheduled=null;});
 for(let i=0;i<100;i++)queue.push({dx:i,dy:i});
 assert.equal(calls.length,0);scheduled();assert.deepEqual(calls,[{dx:99,dy:99}]);
 queue.push({dx:100,dy:100});queue.flush({dx:110,dy:110});assert.equal(calls.at(-1).dx,110);
 queue.push({dx:120,dy:120});queue.cancel();assert.equal(scheduled,null);assert.equal(calls.length,2);
});

test('compact layout shrinks text and gaps while preserving columns and content',async()=>{
 const {compactBlocks}=await import('../src/compact-layout.js');
 const input=[block('a',0,5,12,20),block('b',12,5,12,30),block('c',0,50,24,25)];
 const result=compactBlocks(input,{a:8,b:10,c:9});valid(result);
 assert.deepEqual(result.map(b=>[b.row,b.h]),[[0,8],[0,10],[11,9]]);
 assert.deepEqual(result.map(b=>[b.id,b.source,b.col,b.w]),input.map(b=>[b.id,b.source,b.col,b.w]));
 assert.equal(compactBlocks(result,{a:8,b:10,c:9}),result);
 assert.equal(input[0].h,20);
});
test('compaction retains locked anchors and unmeasured media dimensions',async()=>{
 const {compactBlocks}=await import('../src/compact-layout.js');
 const input=[block('a',0,0,24,8),{...block('locked',0,20,24,10),locked:true},{...block('image',0,50,24,25),type:'image'}];
 const result=compactBlocks(input,{a:4,locked:2});valid(result);
 assert.equal(result[1],input[1]);assert.equal(result[2].row,31);assert.equal(result[2].h,25);
 assert.equal(compactBlocks([input[0]],{a:NaN})[0],input[0]);
});

test('drag fits the largest free rectangle around the pointer and restores full size in open space',async()=>{
 const {moveIntoFreeSpace}=await import('../src/fixed-neighbors.js');
 const base=[block('a',0,0,18,20),block('above',0,24,24,10),block('left',0,35,7,12),block('right',17,35,7,12),block('below',0,48,24,10)];
 const move=(state,x,y)=>moveIntoFreeSpace(state,{x:x*CELL_WIDTH-(18*CELL_WIDTH-10)/2,y:(y-10)*ROW_HEIGHT},['a']);
 const fit=move({base},12,41);
 assert.equal(fit.phase,'fitted');
 assert.deepEqual([fit.drop[0].col,fit.drop[0].row,fit.drop[0].w,fit.drop[0].h],[7,35,10,12]);
 valid(fit.drop);assert.deepEqual(fit.drop.slice(1),base.slice(1));
 assert.equal(move(fit,12,29).drop,base);
 const free=move(fit,12,75);assert.equal(free.phase,'free');assert.equal(free.drop[0].w,18);assert.equal(free.drop[0].h,20);
});

test('resize fills the adjacent gap on each axis while keeping neighboring frames fixed',async()=>{
 const {fitResize}=await import('../src/fixed-neighbors.js');
 const base=[block('a',0,0,8,10),block('side',12,0,12,20),block('below',0,18,12,10)];
 for(const snap of [true,false]){
  const result=resizeBlock(base,'a','se',500,500,{constrain:fitResize,snap});
  assert.equal(result[0].w,12);assert.equal(result[0].h,17);
  assert.deepEqual(result.slice(1),base.slice(1));valid(result);
 }
});

test('vertical exchange previews on dwell, works in both directions, and leaves neighbors fixed',async()=>{
 const {moveIntoFreeSpace}=await import('../src/fixed-neighbors.js');
 const base=[block('top',0,0,12,10),block('bottom',0,12,12,16),block('side',12,0,12,30)];
 for(const [id,y] of [['top',15],['bottom',-3]]){
  const hover=(state,t)=>moveIntoFreeSpace(state,{x:0,y:y*ROW_HEIGHT},[id],{x:.5,y:.5},t);
  const pending=hover({base},0);assert.equal(pending.phase,'swap-pending');assert.equal(pending.drop,base);
  const swap=hover(pending,400);assert.equal(swap.phase,'swap');
  assert.deepEqual(swap.drop.map(b=>b.row),[18,0,0]);assert.equal(swap.drop[2],base[2]);valid(swap.drop);
  const away=moveIntoFreeSpace(swap,{x:0,y:50*ROW_HEIGHT},[id]);assert.equal(away.phase,'free');
  assert.equal(hover(away,600).phase,'swap-pending');
 }
 const locked=[base[0],{...base[1],locked:true},base[2]];
 assert.equal(moveIntoFreeSpace({base:locked},{x:0,y:15*ROW_HEIGHT},['top']).phase,'blocked');
});
