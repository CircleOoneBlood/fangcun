import {HtmlOutput} from './HtmlOutput';
import {PlotlyOutput} from './PlotlyOutput';
import {plotlyPayload} from './plotly-output.js';
import {CaretRight,WarningCircle} from '@phosphor-icons/react';
import type {RunResult} from './api/client';
import {runPresentation} from './run-output.js';
export function RunOutput({result,expanded=false,onExpansionChange,quiet=false,staticView=false}:{result:RunResult;quiet?:boolean;staticView?:boolean;expanded?:boolean;onExpansionChange?:(open:boolean)=>void}){
 const view=runPresentation(result);
 function beginSelection(e:React.PointerEvent<HTMLDivElement>){
  if(e.button!==0||(e.target as HTMLElement).closest('summary,button,a,[data-interactive-output]'))return;
  const selection=window.getSelection();
  // A new drag inside highlighted output starts a new text range, rather than
  // entering the browser's HTML drag-and-drop path for the old selection.
  if(!e.shiftKey&&!e.ctrlKey&&!e.metaKey&&selection&&!selection.isCollapsed&&e.currentTarget.contains(selection.anchorNode)&&e.currentTarget.contains(selection.focusNode))selection.removeAllRanges();
  e.currentTarget.focus({preventScroll:true});
 }

 return <div className={`run-output ${view.failed&&!view.interrupted?'has-error':''} ${view.interrupted?'was-interrupted':''} ${view.running?'is-running':''}`} role="group" aria-label="运行结果" aria-busy={view.running} tabIndex={-1} onPointerDown={beginSelection} onDragStart={e=>e.preventDefault()} onKeyDown={e=>{if(e.key==='Escape'&&expanded){e.preventDefault();e.stopPropagation();e.currentTarget.querySelector('summary')?.focus();onExpansionChange?.(false);}}}>
  {(!quiet||view.failed||view.running||!view.hasOutput)&&<div className="run-output-label" role="status">{view.failed&&!view.interrupted&&<WarningCircle size={13} aria-hidden="true"/>}<span>{view.label}</span></div>}
  {view.stdout&&<pre className="run-stdout">{view.stdout}</pre>}
  {!view.failed&&view.stderr&&<pre className="run-diagnostic">{view.stderr}</pre>}
  {result.outputs?.map((output,index)=>{const figure=plotlyPayload(output);return typeof output.data?.['text/html']==='string'?<HtmlOutput key={index} html={output.data['text/html']} staticView={staticView}/>:figure&&!staticView?<PlotlyOutput key={index} value={figure}/>:output.resources?.['image/png']?<img className="kernel-image" key={index} src={output.resources['image/png']} alt="Python 绘图结果"/>:figure&&staticView?<pre key={index}>Python 交互图表</pre>:typeof output.data?.['text/plain']==='string'?<pre key={index}>{output.data['text/plain']}</pre>:null;})}
  {view.failed&&<pre className="run-error-summary">{view.summary}</pre>}
  {view.traceback&&<details className="run-error-details" open={expanded} onToggle={e=>{if(e.currentTarget.open!==expanded)onExpansionChange?.(e.currentTarget.open);}} key={result.executionCount??view.summary}><summary><CaretRight size={13} aria-hidden="true"/>错误详情</summary><pre className="run-traceback" tabIndex={0} aria-label="完整错误回溯">{view.traceback}</pre></details>}
 </div>;
}
