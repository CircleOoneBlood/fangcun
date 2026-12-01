// Formula source positions remain UTF-16 offsets in the original Markdown.
// Adapted from Interactive Notes' renderer and pinned MathJax source tracing.
import {unified} from 'unified';
import remarkParse from 'remark-parse';
import remarkMath from 'remark-math';
import {render} from './markdown-math-src.js';
const parser=unified().use(remarkParse).use(remarkMath);
export function formulaSourceMap(source,node) {
  if(!node.position)return null;
  const start=node.position.start.offset,raw=source.slice(start,node.position.end.offset);
  const opening=/^\$+/.exec(raw),closing=/\$+\s*$/.exec(raw);
  if(!opening||!closing)return null;
  let at=opening[0].length;const starts=[],ends=[];
  for(const character of node.value.split('')) {
    if(/\s/.test(character)){starts.push(start+at);while(at<closing.index&&/\s/.test(raw[at]))at++;ends.push(start+at);continue;}
    while(at<closing.index&&/\s/.test(raw[at]))at++;
    if(at>=closing.index||raw[at]!==character)return null;
    starts.push(start+at);ends.push(start+ ++at);
  }
  if(raw.slice(at,closing.index).trim())return null;
  return {starts,ends};
}
export function renderMappedMath(source,display=false){
  let formula;
  const find=node=>{if(node.type==='math'||node.type==='inlineMath'){formula ||= node;return;}for(const child of node.children||[])find(child);};
  find(parser.parse(source));
  if(!formula)return null;
  // User-defined macro expansion can duplicate argument provenance. Render it
  // normally, but do not pretend its glyph positions are exact.
  const map=/\\(?:newcommand|renewcommand|providecommand|def|gdef|let)\b/.test(formula.value)?null:formulaSourceMap(source,formula);
  let html=render(formula.value,display,{sourceMap:!!map});
  if(map)html=html.replace(/data-tex-from="(\d+)" data-tex-to="(\d+)"/g,(_all,from,to)=>{
    const a=map.starts[Number(from)],b=map.ends[Number(to)-1];
    return a!==undefined&&b!==undefined?`data-math-from="${a}" data-math-to="${b}"`:'';
  });
  return html;
}
