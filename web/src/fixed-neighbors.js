// Resolve only the block being resized. Every obstacle stays in gesture-start coordinates.
import {CELL_WIDTH,COLS,ROW_HEIGHT,GAP,overlaps,rect} from './model.js';

export function fitResize(blocks,block,requested,edge,minRows){
 const obstacles=blocks.filter(other=>other.id!==block.id);
 // At the last few pixels, finish the edge against the nearest boundary.
 if(block.type!=='image'){
  let left=requested.col,right=left+requested.w,top=requested.row,bottom=top+requested.h;
  const sides=obstacles.filter(b=>top<b.row+b.h+1 && bottom+1>b.row);
  if(edge.includes('e') && right>block.col+block.w){
   const limit=Math.min(COLS,...sides.filter(b=>b.col>=right).map(b=>b.col));
   if((limit-right)*CELL_WIDTH<=6)right=limit;
  }
  if(edge.includes('w') && left<block.col){
   const limit=Math.max(0,...sides.filter(b=>b.col+b.w<=left).map(b=>b.col+b.w));
   if((left-limit)*CELL_WIDTH<=6)left=limit;
  }
  const across=obstacles.filter(b=>left<b.col+b.w && right>b.col);
  if(edge.includes('s') && bottom>block.row+block.h){
   const limit=Math.min(Infinity,...across.filter(b=>b.row-1>=bottom).map(b=>b.row-1));
   if((limit-bottom)*ROW_HEIGHT<=6)bottom=limit;
  }
  if(edge.includes('n') && top<block.row){
   const limit=Math.max(0,...across.filter(b=>b.row+b.h+1<=top).map(b=>b.row+b.h+1));
   if((top-limit)*ROW_HEIGHT<=6)top=limit;
  }
  requested={...requested,col:left,row:top,w:right-left,h:bottom-top};
 }
 if(!obstacles.some(other=>overlaps(requested,other)))return replace(requested);

 function replace(candidate){
  if(candidate.col===block.col && candidate.row===block.row && candidate.w===block.w && candidate.h===block.h)return blocks;
  return blocks.map(other=>other.id===block.id?{...candidate,fixedFrame:true}:other);
 }
 const direction=Math.sign(block.w-requested.w);
 const widths=[requested.w];
 if(direction){
  // A narrower text column can require more rows. Try each intervening
  // grid width, stopping at the first one that also fits the content.
  for(let width=direction>0?Math.floor(requested.w)+1:Math.ceil(requested.w)-1;
      (block.w-width)*direction>0;width+=direction)widths.push(width);
  widths.push(block.w);
 }
 for(const width of widths){
  const col=edge.includes('w')?block.col+block.w-width:block.col;
  const across=obstacles.filter(other=>other.col<col+width && col<other.col+other.w);
  const ceiling=Math.max(0,...across.filter(other=>other.row+other.h<=block.row).map(other=>other.row+other.h+1));
  const floor=Math.min(Infinity,...across.filter(other=>other.row>=block.row+block.h).map(other=>other.row-1));
  let row=Math.max(ceiling,requested.row),end=Math.min(floor,requested.row+requested.h);
  if(block.type==='image'){
   end=row+block.h*(width*CELL_WIDTH-GAP)/rect(block).width;
  }else{
   const minimum=Math.max(8,minRows?.(width*CELL_WIDTH-GAP)??0);
   if(edge.includes('n'))row=Math.min(row,end-minimum);
   else end=Math.max(end,row+minimum);
  }
  const candidate={...block,col,row,w:width,h:end-row};
  if(row>=ceiling && end<=floor && candidate.h>0 && !across.some(other=>overlaps(candidate,other)))return replace(candidate);
 }
 return blocks;
}

// Search the horizontal grid intervals containing the pointer. For each,
// its nearest obstacles above and below give the entire free vertical span.
function fittingDrop(block,others,pointer,grab){
 const px=pointer.x/CELL_WIDTH,py=pointer.y/ROW_HEIGHT;
 if(px<0 || px>=COLS || py<0)return null;
 let best=null,bestArea=0,bestDistance=Infinity;
 for(let w=block.w;w>=Math.min(6,block.w);w--){
  for(let col=Math.max(0,Math.floor(px-w)+1);col<=Math.min(COLS-w,Math.floor(px));col++){
   let top=0,bottom=Infinity;
   for(const other of others){
    if(other.col>=col+w || other.col+other.w<=col)continue;
    if(other.row+other.h+1<=py)top=Math.max(top,Math.ceil(other.row+other.h+1));
    else bottom=Math.min(bottom,Math.floor(other.row-1));
   }
   const h=Math.min(block.h,bottom-top);
   if(h<Math.min(8,block.h) || py>=bottom || h<=0)continue;
   const row=Math.min(bottom-h,Math.max(top,Math.round(py-grab.y*h)));
   if(py<row || py>row+h)continue;
   const distance=Math.hypot((col+w*grab.x-px)*CELL_WIDTH,(row+h*grab.y-py)*ROW_HEIGHT);
   if(w*h>bestArea || (w*h===bestArea && distance<bestDistance)){
    bestArea=w*h;bestDistance=distance;
    best={...block,col,row,w,h,...(w<block.w || h<block.h?{fixedFrame:true}:{})};
   }
  }
 }
 return best;
}

export function moveIntoFreeSpace(state,point,ids,grab={x:.5,y:.5},now=performance.now()){
 const members=state.base.filter(block=>ids.includes(block.id));
 const others=state.base.filter(block=>!ids.includes(block.id));
 const left=Math.min(...members.map(b=>b.col)),top=Math.min(...members.map(b=>b.row));
 const span=Math.max(...members.map(b=>b.col+b.w))-left;
 const x=Math.max(0,Math.min((COLS-span)*CELL_WIDTH,point.x)),y=Math.max(0,point.y);
 const dx=Math.round(x/CELL_WIDTH-left),dy=Math.round(y/ROW_HEIGHT-top);
 const moved=members.map(b=>({...b,col:b.col+dx,row:b.row+dy}));
 const blocked=moved.some(b=>others.some(other=>overlaps(b,other)));
 if(blocked && members.length===1){
  const block=members[0],frame=rect(block);
  const pointer={x:point.x+grab.x*frame.width,y:point.y+grab.y*frame.height};
  // An intentional pause over the middle of a vertically aligned block
  // previews a two-block exchange. Use the original frames even after the
  // preview moves the target out from under the pointer.
  const target=others.find(other=>{
   if(other.locked || block.locked || other.col>=block.col+block.w || block.col>=other.col+other.w)return false;
   if(other.row<block.row+block.h && block.row<other.row+other.h)return false;
   const box=rect(other);
   return pointer.x>=box.x && pointer.x<=box.x+box.width &&
    pointer.y>=box.y+.25*box.height && pointer.y<=box.y+.75*box.height &&
    Math.abs(point.y-frame.y)>Math.abs(point.x-frame.x);
  });
  if(target){
   const movingDown=target.row>block.row;
   const upper=movingDown?block:target,lower=movingDown?target:block;
   const gap=lower.row-upper.row-upper.h;
   const newUpper={...lower,row:upper.row};
   const newLower={...upper,row:Math.ceil(upper.row+lower.h+gap)};
   const clear=others.every(other=>other===target || (!overlaps(newUpper,other)&&!overlaps(newLower,other)));
   if(clear){
    const swapSince=state.swapTarget===target.id?state.swapSince:now;
    if(now-swapSince<350)return {...state,x,y,layout:state.base,drop:state.base,
     phase:'swap-pending',swapTarget:target.id,swapSince,animate:false};
    const layout=state.base.map(b=>b===upper?newLower:b===lower?newUpper:b);
    const placed=rect(movingDown?newLower:newUpper);
    return {...state,x:placed.x,y:placed.y,layout,drop:layout,phase:'swap',
     swapTarget:target.id,swapSince,animate:true};
   }
  }
  const fitted=fittingDrop(block,others,pointer,grab);
  if(fitted){
   const layout=state.base.map(b=>b.id===block.id?fitted:b);
   return {...state,x:fitted.col*CELL_WIDTH,y:fitted.row*ROW_HEIGHT,layout,drop:layout,
    swapTarget:null,phase:fitted.w<block.w||fitted.h<block.h?'fitted':'free',animate:false};
  }
 }
 const layout=blocked?state.base:state.base.map(b=>moved.find(candidate=>candidate.id===b.id)??b);
 return {...state,x,y,layout,drop:layout,swapTarget:null,phase:blocked?'blocked':'free',animate:false};
}
