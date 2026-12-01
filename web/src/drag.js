import {CELL_WIDTH,ROW_HEIGHT,COLS,GAP,rect,overlaps} from './model.js';

export const PUSH_DISTANCE=64;
export const PUSH_DWELL=520;
const RESISTANCE=.25;
const RETURN_DISTANCE=10;
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));

export function pushBlocks(blocks,id,col,row,axis,dir){
  const next=blocks.map(b=>({...b})),moving=next.find(b=>b.id===id);
  moving.col=col;moving.row=row;const queue=[moving];
  while(queue.length){
    const pushed=queue.shift();
    for(const target of next){
      if(target.id===pushed.id||!overlaps(pushed,target))continue;
      if(target.id===id||target.locked)return {blocks,blocked:true};
      if(axis==='y')target.row=dir>0?pushed.row+pushed.h+1:pushed.row-target.h-1;
      else target.col=dir>0?pushed.col+pushed.w:pushed.col-target.w;
      if(target.row<0||target.col<0||target.col+target.w>COLS)return {blocks,blocked:true};
      queue.push(target);
    }
  }
  return {blocks:next,blocked:false};
}
export function createDrag(blocks,id){
  const r=rect(blocks.find(b=>b.id===id));
  return {id,base:blocks,layout:blocks,drop:blocks,contact:null,lastRaw:{x:r.x,y:r.y},x:r.x,y:r.y,phase:'free',smoothUntil:0};
}
function boundsFor(b,moving){
  const r=rect(b);
  return {left:r.x-moving.width-GAP,right:r.x+r.width+GAP,top:r.y-moving.height-ROW_HEIGHT,bottom:r.y+r.height+ROW_HEIGHT};
}
function inBounds(p,b){return p.x>b.left+.01&&p.x<b.right-.01&&p.y>b.top+.01&&p.y<b.bottom-.01;}
function firstContact(state,raw,moving){
  const previous=state.lastRaw,hits=[];
  for(const b of state.base){
    if(b.id===state.id)continue;
    const box=boundsFor(b,moving),dx=raw.x-previous.x,dy=raw.y-previous.y;
    let near=-Infinity,far=Infinity,axis=null,dir=0;
    for(const [a,delta,lo,hi] of [['x',dx,box.left,box.right],['y',dy,box.top,box.bottom]]){
      if(Math.abs(delta)<.0001){if(previous[a]<=lo||previous[a]>=hi){far=-Infinity;break;}continue;}
      const t1=(lo-previous[a])/delta,t2=(hi-previous[a])/delta;
      if(Math.min(t1,t2)>near){near=Math.min(t1,t2);axis=a;dir=delta>0?1:-1;}
      far=Math.min(far,Math.max(t1,t2));
    }
    if(near>=0&&near<=1&&far>near&&axis)hits.push({target:b.id,axis,dir,boundary:axis==='x'?(dir>0?box.left:box.right):(dir>0?box.top:box.bottom),at:near});
    else if(inBounds(raw,box)){
      const faces=[{axis:'x',dir:1,boundary:box.left,d:raw.x-box.left},{axis:'x',dir:-1,boundary:box.right,d:box.right-raw.x},{axis:'y',dir:1,boundary:box.top,d:raw.y-box.top},{axis:'y',dir:-1,boundary:box.bottom,d:box.bottom-raw.y}];
      hits.push({target:b.id,...faces.sort((a,b)=>a.d-b.d)[0],at:0});
    }
  }
  return hits.sort((a,b)=>a.at-b.at)[0]||null;
}
function stationaryDrop(state,position,contact){
  const b=state.base.find(b=>b.id===state.id);
  let col=clamp(Math.round(position.x/CELL_WIDTH),0,COLS-b.w),row=Math.max(0,Math.round(position.y/ROW_HEIGHT));
  if(contact){
    if(contact.axis==='x')col=contact.dir>0?Math.floor(contact.boundary/CELL_WIDTH+.001):Math.ceil(contact.boundary/CELL_WIDTH-.001);
    else row=contact.dir>0?Math.floor(contact.boundary/ROW_HEIGHT+.001):Math.ceil(contact.boundary/ROW_HEIGHT-.001);
  }
  const candidate={...b,col,row};
  if(col<0||col+b.w>COLS||row<0||state.base.some(x=>x.id!==b.id&&overlaps(candidate,x)))return state.base;
  return state.base.map(x=>x.id===b.id?candidate:x);
}
function placement(state,raw,contact){
  const block=state.base.find(b=>b.id===state.id),target=state.base.find(b=>b.id===contact.target);
  let col=clamp(Math.round(raw.x/CELL_WIDTH),0,COLS-block.w),row=Math.max(0,Math.round(raw.y/ROW_HEIGHT));
  if(contact.axis==='y')row=Math.max(0,contact.dir>0?Math.max(row,Math.floor(contact.boundary/ROW_HEIGHT)+1):Math.min(row,Math.ceil(contact.boundary/ROW_HEIGHT)-1));
  else col=clamp(contact.dir>0?Math.max(col,Math.floor(contact.boundary/CELL_WIDTH)+1):Math.min(col,Math.ceil(contact.boundary/CELL_WIDTH)-1),0,COLS-block.w);
  let result=pushBlocks(state.base,state.id,col,row,contact.axis,contact.dir),inserted=false;
  if(result.blocked&&!state.base.some(b=>b.id!==state.id&&b.locked&&overlaps({...block,col,row},b))){
    if(contact.axis==='x'){
      const insertCol=contact.dir>0?target.col+target.w-block.w:target.col;
      if(insertCol>=0&&insertCol+block.w<=COLS)result=pushBlocks(state.base,state.id,insertCol,target.row,'x',-contact.dir);
    }
    if(result.blocked)result=pushBlocks(state.base,state.id,col,target.row,'y',1);
    inserted=!result.blocked;
  }
  return {...result,inserted};
}
export function advanceDrag(previous,point,now,scale=1,behavior={}){
  const state={...previous},block=state.base.find(b=>b.id===state.id),moving=rect(block);
  // Pointer coordinates always stay relative to the gesture's original layout.
  // Preview displacement never becomes the collision model for the next frame.
  const minX=behavior.bounds?.minX??0,maxX=behavior.bounds?.maxX??(COLS-block.w)*CELL_WIDTH,minY=behavior.bounds?.minY??0;
  const raw={x:clamp(point.x,minX,maxX),y:Math.max(minY,point.y)};
  let contact=state.contact?{...state.contact}:null;
  if(contact){
    const target=state.base.find(b=>b.id===contact.target),box=boundsFor(target,moving);
    const tangent=contact.axis==='x'?'y':'x',lo=tangent==='x'?box.left:box.top,hi=tangent==='x'?box.right:box.bottom;
    if(raw[tangent]<=lo||raw[tangent]>=hi||(raw[contact.axis]-contact.boundary)*contact.dir < -8/scale){
      if(contact.confirmed||contact.returning)state.smoothUntil=now+420;
      contact=null;
    }
  }
  if(!contact){const found=firstContact(state,raw,moving);if(found)contact={...found,since:now,confirmed:false,peak:0,returning:false,returnPressure:0};}
  if(contact){
    const target=state.base.find(b=>b.id===contact.target),signedPressure=(point[contact.axis]-contact.boundary)*contact.dir*scale;
    const pressure=Math.max(0,signedPressure);
    // Resist only the first part of contact, then progressively let the lifted
    // block slide inward. The gate uses its visible penetration, not the hidden
    // pointer position, so the block cannot jump from the edge into the slot.
    const penetration=pressure<=24?pressure*RESISTANCE:6+(pressure-24)*.85;
    const display={...raw,[contact.axis]:contact.boundary+contact.dir*penetration/scale};
    display.x=clamp(display.x,minX,maxX);display.y=Math.max(minY,display.y);
    const visiblePenetration=(display[contact.axis]-contact.boundary)*contact.dir*scale;
    const targetRect=rect(target),targetSize=contact.axis==='x'?targetRect.width:targetRect.height;
    const entryGate=Math.max(PUSH_DISTANCE,(targetSize*(behavior.depth??.55)+(contact.axis==='x'?GAP:ROW_HEIGHT))*scale);
    if(contact.confirmed){
      contact.peak=Math.max(contact.peak,pressure);
      if(contact.peak-pressure>=RETURN_DISTANCE||signedPressure<-.5){
        contact.confirmed=false;contact.returning=true;contact.returnPressure=pressure;contact.since=now;state.smoothUntil=now+420;
      }
    }else if(contact.returning){
      if(pressure>contact.returnPressure+6){contact.returning=false;contact.since=now;contact.peak=pressure;}
      else contact.returnPressure=Math.min(contact.returnPressure,pressure);
    }
    const age=now-contact.since;
    if(!contact.confirmed&&!contact.returning&&!target.locked&&age>=(behavior.dwell??PUSH_DWELL)&&visiblePenetration>=entryGate){
      contact.confirmed=true;contact.peak=pressure;state.smoothUntil=now+420;
    }
    if(contact.confirmed){
      const result=placement(state,raw,contact);
      if(!result.blocked){
        const aim=result.inserted?rect(result.blocks.find(b=>b.id===state.id)):raw;
        return {...state,layout:result.blocks,drop:result.blocks,contact,lastRaw:raw,x:aim.x,y:aim.y,phase:'yielding',animate:true};
      }
    }
    const safe={...raw,[contact.axis]:contact.boundary};
    return {...state,layout:state.base,drop:stationaryDrop(state,safe,contact),contact,lastRaw:raw,x:display.x,y:display.y,phase:target.locked?'locked':contact.returning?'returning':'resisted',animate:now<state.smoothUntil};
  }
  const drop=stationaryDrop(state,raw,null);
  return {...state,layout:drop,drop,contact:null,lastRaw:raw,x:raw.x,y:raw.y,phase:'free',animate:now<state.smoothUntil};
}
