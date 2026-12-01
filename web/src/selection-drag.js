import {createDrag,advanceDrag} from './drag.js';
import {rect,overlaps,CELL_WIDTH,ROW_HEIGHT,COLS} from './model.js';
export function createSelectionDrag(blocks,ids){
 const members=blocks.filter(b=>ids.includes(b.id)),col=Math.min(...members.map(b=>b.col)),row=Math.min(...members.map(b=>b.row));
 const bounds={col,row,w:Math.max(...members.map(b=>b.col+b.w))-col,h:Math.max(...members.map(b=>b.row+b.h))-row};
 return {base:blocks,ids,bounds,origin:rect(bounds),engines:Object.fromEntries(members.map(b=>[b.id,createDrag(blocks.filter(x=>x.id===b.id||!ids.includes(x.id)),b.id)])),leader:null,layout:blocks,drop:blocks,x:col*CELL_WIDTH,y:row*ROW_HEIGHT,phase:'free'};
}
function resolve(state,dx,dy,axis,dir,push){
 const {ids}=state,next=state.base.map(b=>ids.includes(b.id)?{...b,col:b.col+dx,row:b.row+dy}:{...b});
 if(next.some(b=>b.col<0||b.col+b.w>COLS||b.row<0))return null;
 const queue=next.filter(b=>ids.includes(b.id));let steps=0;
 while(queue.length){
  if(++steps>next.length*next.length*8)return null;
  const moving=queue.shift();
  for(const target of next){
   if(target.id===moving.id||!overlaps(moving,target))continue;
   if(!push)return null;
   const moveTarget=!ids.includes(target.id),item=moveTarget?target:moving,wall=moveTarget?moving:target;
   if(ids.includes(item.id)||item.locked)return null;
   if(axis==='x')item.col=dir>0?wall.col+wall.w:wall.col-item.w;
   else item.row=dir>0?wall.row+wall.h+1:wall.row-item.h-1;
   if(item.col<0||item.col+item.w>COLS||item.row<0)return null;
   queue.push(item);if(!moveTarget)break;
  }
 }
 return next;
}
export function advanceSelectionDrag(previous,point,now,scale=1,behavior={}){
 const state={...previous,engines:{...previous.engines}},dx=point.x-state.origin.x,dy=point.y-state.origin.y;
 for(const id of state.ids){const b=state.base.find(b=>b.id===id),r=rect(b);state.engines[id]=advanceDrag(state.engines[id],{x:r.x+dx,y:r.y+dy},now,scale,{...behavior,bounds:{minX:r.x-state.origin.x,maxX:(COLS-state.bounds.w)*CELL_WIDTH+r.x-state.origin.x,minY:r.y-state.origin.y}});}
 const candidates=state.ids.filter(id=>state.engines[id].phase!=='free');
 const leader=candidates.includes(state.leader)?state.leader:candidates[0]||state.ids[0],motion=state.engines[leader],original=state.base.find(b=>b.id===leader),r=rect(original),placed=motion.drop.find(b=>b.id===leader);
 const shiftCol=placed.col-original.col,shiftRow=placed.row-original.row,contact=motion.contact;
 let axis=contact?.axis||'y',dir=contact?.dir||1;
 if(contact){const before=state.base.find(b=>b.id===contact.target),after=motion.drop.find(b=>b.id===contact.target);if(before&&after){const difference=axis==='x'?after.col-before.col:after.row-before.row;if(difference)dir=Math.sign(difference);}}
 const committed=resolve(state,shiftCol,shiftRow,axis,dir,motion.phase==='yielding');
 return {...state,leader,layout:motion.phase==='yielding'?(committed||state.base):motion.phase==='free'?(committed||state.base):state.base,drop:committed||state.base,x:state.origin.x+motion.x-r.x,y:state.origin.y+motion.y-r.y,phase:motion.phase,animate:motion.animate};
}
