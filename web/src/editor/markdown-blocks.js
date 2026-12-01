import {attachTableSizes} from './table-sizes.js';
import {unified} from 'unified';
import remarkParse from 'remark-parse';
import {isCellBreak,markdownPlugins} from './markdown-config.js';
const parser=unified().use(remarkParse).use(markdownPlugins);
function cellRange(cell,source){
 const empty=Math.min(cell.position.end.offset,cell.position.start.offset+(source[cell.position.start.offset]==='|'?1:0));
 const breaks=[];
 function collect(node){
  if(isCellBreak(node))breaks.push([node.position.start.offset,node.position.end.offset]);
  for(const child of node.children||[])collect(child);
 }
 collect(cell);
 return {...(breaks.length?{breaks}:{}),from:cell.children[0]?.position.start.offset??empty,to:cell.children.at(-1)?.position.end.offset??empty};
}
// Positions always refer to the original Markdown document, never rendered text.
export function markdownBlocks(source){
 const tree=parser.parse(source);attachTableSizes(tree);const nodes=tree.children;
 const walk=(node,found)=>{if(node.type==='inlineMath')found.push({from:node.position.start.offset,to:node.position.end.offset});for(const child of node.children||[])walk(child,found);};
 return nodes.map(node=>{const inlineMath=[];walk(node,inlineMath);return {from:node.position.start.offset,to:node.position.end.offset,type:node.type==='paragraph'&&/^\$\$[\s\S]*\$\$$/.test(source.slice(node.position.start.offset,node.position.end.offset).trim())?'math':node.type,inlineMath,
  ...(node.type==='table'?{tableSizes:node.tableSizes,tableStart:node.tableStart,tableColumns:node.align.length,tableRows:node.children.map(row=>({from:row.position.start.offset,to:row.position.end.offset})),tableCells:node.children.flatMap((row,rowIndex)=>row.children.map((cell,columnIndex)=>({row:rowIndex,column:columnIndex,...cellRange(cell,source)})))}:{}),
 };});
}
