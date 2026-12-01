import {Children,createElement,isValidElement,memo,useEffect,useRef} from 'react';
import {cachedRenderer} from './render-cache.js';
import {renderToStaticMarkup} from 'react-dom/server';
import Markdown,{defaultUrlTransform} from 'react-markdown';
import {pythonLanguage} from '@codemirror/lang-python';
import {highlightCode,tagHighlighter,tags} from '@lezer/highlight';
import rehypeKatex from 'rehype-katex';
import {markdownPlugins} from './markdown-config.js';
import {renderMermaidDiagrams} from './mermaid-renderer.js';

const pythonTokens=tagHighlighter([
 {tag:tags.keyword,class:'py-keyword'},
 {tag:[tags.string,tags.docString],class:'py-string'},
 {tag:[tags.function(tags.variableName),tags.function(tags.propertyName),tags.className],class:'py-name'},
 {tag:[tags.bool,tags.null,tags.number],class:'py-literal'},
 {tag:tags.comment,class:'py-comment'},
]);

function PythonCode({source,className}){
 const parts=[];
 highlightCode(source,pythonLanguage.parser.parse(source),pythonTokens,(text,tokenClass)=>{
  parts.push(tokenClass?createElement('span',{key:parts.length,className:tokenClass},text):text);
 },()=>parts.push('\n'));
 return createElement('pre',{className:'markdown-code-block'},createElement('code',{className},parts));
}

function MermaidDiagram({source}){
 const root=useRef(null);
 useEffect(()=>{if(root.current)void renderMermaidDiagrams(root.current);},[source]);
 return createElement('div',{ref:root},createElement('div',{key:source,className:'mermaid-diagram','data-mermaid-source':source},createElement('pre',null,createElement('code',null,source))));
}

// Share syntax between the source parser, live widgets, thumbnails and export.
const components={
 pre({children}){
  const child=Children.toArray(children)[0];
  if(isValidElement(child)&&/(?:^|\s)language-mermaid(?:\s|$)/i.test(child.props.className||''))return createElement(MermaidDiagram,{source:String(child.props.children).replace(/\n$/,'')});
  if(isValidElement(child)&&/(?:^|\s)language-(?:python|py)(?:\s|$)/i.test(child.props.className||''))return createElement(PythonCode,{source:String(child.props.children),className:child.props.className});
  return createElement('pre',{className:'markdown-code-block'},children);
 },
 p({children}){
  const parts=Children.toArray(children);
  const math=parts.length===1&&isValidElement(parts[0])&&parts[0].props.className?.includes('katex');
  return createElement('p',{className:math?'math-paragraph':undefined},children);
 },
 table({children,style}){
  return createElement('div',{className:'markdown-table-wrap'},createElement('table',{style},children));
 },
};
export const FormulaMarkdown=memo(/** @param {{source: string}} props */ function FormulaMarkdown({source}){
 return createElement(Markdown,{remarkPlugins:markdownPlugins,rehypePlugins:[rehypeKatex],components,urlTransform:(url,key,node)=>/^file:/i.test(url)||(node.tagName==='img'&&key==='src'&&/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(url))?url:defaultUrlTransform(url)},source);
});
export const renderMarkdown=cachedRenderer(source=>renderToStaticMarkup(createElement(FormulaMarkdown,{source})));
