import {placeBlock} from './model.js';
export function editorPreviewLayout(blocks,id,height){
 const block=blocks.find(b=>b.id===id);
 if(!block||!Number.isFinite(height)||height<=block.h)return blocks;
 const result=placeBlock(blocks.map(b=>b.id===id?{...b,h:height}:b),id,block.col,block.row);
 return result.kind==='位置已锁定'?blocks:result.blocks;
}
