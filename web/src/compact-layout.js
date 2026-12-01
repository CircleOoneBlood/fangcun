// Vertical compaction only: keep column positions, widths, content, IDs and
// reading order. Locked blocks are fixed anchors. Heights are measured in the
// unfocused editor, never from its temporary formula-source expansion.
export function compactBlocks(blocks,heights={},gap=1){
 const placed=[];
 const horizontal=(a,b)=>a.col<b.col+b.w&&b.col<a.col+a.w;
 for(const block of [...blocks].sort((a,b)=>a.row-b.row||a.col-b.col)){
  if(block.locked){placed.push(block);continue;}
  const measured=heights[block.id];
  const h=Number.isFinite(measured)&&measured>0?Math.min(block.h,Math.max(1,Math.ceil(measured))):block.h;
  const row=Math.max(0,...placed.filter(p=>horizontal(block,p)).map(p=>p.row+p.h+gap));
  // A valid starting layout should only move upwards. Leave malformed or
  // locked-obstructed layouts unchanged rather than reorder their contents.
  if(row>block.row)return blocks;
  placed.push(row===block.row&&h===block.h?block:{...block,row,h});
 }
 const byId=new Map(placed.map(b=>[b.id,b]));
 const result=blocks.map(b=>byId.get(b.id));
 return result.every((b,i)=>b===blocks[i])?blocks:result;
}
