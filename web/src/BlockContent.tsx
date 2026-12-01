import {RunOutput} from './RunOutput';
import type {RunResult} from './api/client';
import type {Block} from '../../protocol/gen/models';
import {ImageBlock} from './ImageBlock.jsx';
import {FormulaMarkdown} from './editor/markdown-renderer.js';
import 'katex/dist/katex.min.css';

function CodeText({source}){return source.split('\n').map((line,i)=><div key={i}>{line.split(/(\bimport\b|\bas\b|\bfrom\b|\bdef\b|\breturn\b|\b\d+(?:\.\d+)?\b|#[^\n]*)/g).map((t,j)=><span key={j} className={/^(import|as|from|def|return)$/.test(t)?'syntax-keyword':/^\d/.test(t)?'syntax-number':t.startsWith('#')?'syntax-comment':''}>{t}</span>)}{!line&&'\u00a0'}</div>);}
export function observationText(block:Block, run?:RunResult):string|undefined {
 const key=block.observationSection;
 if(typeof key!=='string'||run?.status!=='done'||run.error!==undefined)return;
 const data=run.outputs?.find(output=>output.data?.['application/vnd.fangcun.observation+json'])?.data?.['application/vnd.fangcun.observation+json'];
 if(!data||typeof data!=='object'||!Object.hasOwn(data,key))return;
 const value=(data as Record<string,unknown>)[key];
 return typeof value==='string'?value:undefined;
}
export function BlockContent({block,run,figureLabel,staticView=false}:{block:Block;run?:RunResult;figureLabel?:string;staticView?:boolean}){
 if(block.type==='title')return <div className="title-content"><div className="eyebrow">{block.eyebrow||'学习笔记'}</div><h1>{block.source}</h1><p>{(block.subtitle||'').split('\n').map((t,i)=><span key={i}>{t}<br/></span>)}</p></div>;
 if(block.type==='image')return <ImageBlock block={block} figureLabel={figureLabel}/>;
 if(block.type==='code')return <div className={`code-content ${block.outputOnly?'is-output-only':''}`}>
  {!block.outputOnly&&<><div className="language-label">Python</div><pre><code><CodeText source={block.source}/></code></pre></>}
  {run?<RunOutput result={run} quiet={!!block.outputOnly} staticView={staticView}/>:block.outputOnly?<div className="run-output output-unavailable">尚无运行结果</div>:null}
 </div>;
 return <div className="markdown-content"><FormulaMarkdown source={observationText(block,run)??block.source}/></div>;
}
