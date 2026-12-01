import {useEffect,useRef,useState} from 'react';
import {ArrowClockwise,MagnifyingGlass} from '@phosphor-icons/react';
import {request,subscribe} from './api/client';
type Variable={name:string;type:string;value:string};
type Package={name:string;version:string};
export function PythonInspector({mode,workspaceId,noteId,noteTitle}:{mode:string;workspaceId:string;noteId:string;noteTitle:string}){
 const [variables,setVariables]=useState<Variable[]>([]);const [packages,setPackages]=useState<Package[]>([]);
 const [status,setStatus]=useState('loading'),[error,setError]=useState(''),[query,setQuery]=useState(''),[python,setPython]=useState('');
 const refresh=useRef(()=>{});
 useEffect(()=>{
  let alive=true,inflight=false;
  setQuery('');setVariables([]);setError('');setStatus('loading');
  const load=async()=>{
   if(inflight)return;if(mode==='variables'&&noteId==='empty'){setStatus('no-note');return;}
   inflight=true;setError('');
   try{if(mode==='packages'){const data=await request<{python:string;packages:Package[]}>('python.packages');if(alive){setPackages(data.packages);setPython(data.python);setStatus('ready');}}
   else{const data=await request<{status:string;variables:Variable[]}>('kernel.variables',{workspaceId,noteId});if(alive){if(data.status!=='busy')setVariables(data.variables);setStatus(data.status);}}}
   catch(e){if(alive){setError((e as Error).message);setStatus('error');}}finally{inflight=false;}
  };
  refresh.current=load;load();
  const timer=mode==='variables'?setInterval(()=>{if(document.visibilityState==='visible')load();},3000):undefined;
  const unsubscribe=subscribe('kernel.output',payload=>{const e=payload as {workspaceId:string;noteId:string;result:{status:string}};if(mode==='variables'&&e.workspaceId===workspaceId&&e.noteId===noteId){if(e.result.status==='running')setStatus('busy');else load();}});
  return()=>{alive=false;clearInterval(timer);unsubscribe();};
 },[mode,workspaceId,noteId]);
 const list=mode==='packages'?packages.filter(p=>p.name.toLowerCase().includes(query.toLowerCase())):variables.filter(v=>v.name.toLowerCase().includes(query.toLowerCase()));
 return <div className="python-inspector"><div className="inspector-context"><span title={mode==='variables'?noteTitle:python}>{mode==='variables'?noteTitle:'Python 环境'}</span><button className="chrome-icon" aria-label={mode==='variables'?'刷新变量':'刷新包列表'} title="刷新" onClick={()=>refresh.current()}><ArrowClockwise size={15}/></button></div>
  <label className="inspector-search"><MagnifyingGlass size={14}/><input aria-label={mode==='variables'?'搜索变量':'搜索 Python 包'} placeholder="筛选" value={query} onChange={e=>setQuery(e.target.value)}/></label>
  {error&&<p className="inspector-message" role="alert">{error}</p>}
  {mode==='variables'&&status==='busy'&&<p className="inspector-message">代码运行中，结束后更新。</p>}
  <div className="inspector-items">{mode==='packages'?list.map(p=><div className="package-row" key={p.name}><span>{p.name}</span><small>{(p as Package).version}</small></div>):list.map(v=><details className="variable-row" key={v.name}><summary><code>{v.name}</code><small>{(v as Variable).type}</small></summary><pre>{(v as Variable).value}</pre></details>)}</div>
  {!list.length&&!error&&<p className="inspector-message">{status==='loading'?'正在读取…':status==='no-note'?'打开笔记后查看变量。':status==='inactive'?'运行 Python 代码后，变量会显示在这里。':query?'没有匹配项。':mode==='variables'?'当前没有变量。':'当前环境没有已安装的包。'}</p>}
  <div className="inspector-footer" title={mode==='packages'?python:undefined}>{mode==='packages'?`${packages.length} 个包`:`${variables.length} 个变量`}</div>
 </div>;
}
