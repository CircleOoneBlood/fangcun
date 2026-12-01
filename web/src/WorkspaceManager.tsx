import {useEffect,useState} from 'react';
import {Folder,FolderOpen,Plus,PencilSimple,ArrowLeft,ArrowRight,ArrowsLeftRight} from '@phosphor-icons/react';
import {Modal} from './EditorChrome.jsx';
import {serverInfo} from './api/client';
import {useWorkspaceStore,addWorkspace,openWorkspace,switchWorkspace,relocateWorkspace,refreshWorkspaces} from './model/workspace-store';
import './workspace-manager.css';

export function WorkspaceManager({onClose}:{onClose?:()=>void}) {
 const data=useWorkspaceStore(s=>s.data);
 const [selected,setSelected]=useState(data.activeId||data.workspaces[0]?.id||'');
 const [mode,setMode]=useState(data.workspaces.length?'details':'create');
 const [name,setName]=useState('');const [parent,setParent]=useState(serverInfo?.workspaceParent||'');const [path,setPath]=useState('');
 const [busy,setBusy]=useState(false);const [error,setError]=useState('');
 const workspace=data.workspaces.find(w=>w.id===selected);
 useEffect(()=>{refreshWorkspaces().catch(e=>setError(e.message));},[]);
 async function perform(action:()=>Promise<unknown>,close=false) {
  setBusy(true);setError('');
  try{await action();if(close)onClose?.();else setMode('details');}catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 function show(next:string){setError('');setMode(next);if(next==='create')setName('');if(next==='open')setPath('');if(next==='rename')setName(workspace?.name||'');if(next==='move')setParent(workspace?.root?.split('/').slice(0,-1).join('/')||'');}
 async function choose(kind:'parent'|'open') {
  try{const {open}=await import('@tauri-apps/plugin-dialog');const chosen=await open({directory:true,multiple:false,title:kind==='parent'?'选择保存位置':'打开方寸工作区',defaultPath:(kind==='parent'?parent:path)||serverInfo?.workspaceParent});if(typeof chosen==='string'){if(kind==='parent')setParent(chosen);else setPath(chosen);}}catch(e){setError((e as Error).message);}
 }
 const native=!!window.__TAURI_INTERNALS__;
 const validName=!!name.trim()&&!/[\\/\x00-\x1f<>:"|?*]/.test(name)&&!name.startsWith('.')&&name===name.trim();
 const locationField=(kind:'parent'|'open')=><div className="wm-location"><input aria-label={kind==='parent'?'保存位置':'工作区文件夹'} value={kind==='parent'?parent:path} onChange={e=>kind==='parent'?setParent(e.target.value):setPath(e.target.value)} placeholder="文件夹的完整路径" spellCheck={false}/>{native&&<button type="button" aria-label="选择文件夹" title="选择文件夹" onClick={()=>choose(kind)}><FolderOpen size={18}/></button>}</div>;
 return <Modal title="工作区" subtitle={undefined} className="workspace-manager" onClose={busy?undefined:onClose}>
  <div className="wm-layout">
   <nav className="wm-recents" aria-label="最近打开的工作区"><div className="wm-section-label">最近打开</div><div className="wm-list">
    {data.workspaces.map(w=><button key={w.id} className={`wm-recent ${selected===w.id&&mode==='details'?'selected':''}`} aria-pressed={selected===w.id&&mode==='details'} disabled={busy} onClick={()=>{setSelected(w.id);setMode('details');setError('');}}><Folder size={17}/><span><strong>{w.name}</strong><small>{w.notes.length} 篇笔记{w.id===data.activeId?' · 当前':''}</small></span></button>)}
    {data.missingWorkspaces?.map(w=><button key={w.id} className="wm-recent missing" disabled={busy} onClick={()=>{show('open');setPath(w.root);}}><Folder size={17}/><span><strong>{w.name}</strong><small>需要重新定位</small></span></button>)}
    {!data.workspaces.length&&!data.missingWorkspaces?.length&&<p className="wm-no-recents">尚无工作区</p>}
   </div><div className="wm-nav-actions"><button disabled={busy} onClick={()=>show('create')} className={mode==='create'?'selected':''}><Plus size={17}/>新建工作区</button><button disabled={busy} onClick={()=>show('open')} className={mode==='open'?'selected':''}><FolderOpen size={17}/>打开工作区</button></div></nav>
   <section className="wm-content" aria-label="工作区详情">
    {mode==='details'&&workspace?<><div className="wm-detail-heading"><Folder size={25}/><h3>{workspace.name}</h3></div><dl className="wm-facts"><dt>文件夹位置</dt><dd>{workspace.root}</dd><dt>内容</dt><dd>{workspace.notes.length} 篇笔记</dd></dl><div className="wm-inline-actions"><button disabled={busy} onClick={()=>show('rename')}><PencilSimple size={16}/>重命名</button><button disabled={busy} onClick={()=>show('move')}><ArrowsLeftRight size={16}/>移动位置</button></div><div className="wm-bottom"><button className="wm-primary" disabled={busy} onClick={()=>perform(()=>switchWorkspace(workspace.id),true)}>{workspace.id===data.activeId?'返回笔记':'打开工作区'}<ArrowRight size={15}/></button></div></>:
    <form className="wm-form" onSubmit={e=>{e.preventDefault();if(mode==='create'&&validName&&parent.trim())perform(()=>addWorkspace(name,parent.replace(/\/$/,'')+'/'+name),true);else if(mode==='open'&&path.trim())perform(()=>openWorkspace(path.trim()),true);else if(mode==='rename'&&validName&&workspace)perform(()=>relocateWorkspace(workspace.id,name));else if(mode==='move'&&workspace&&parent.trim())perform(()=>relocateWorkspace(workspace.id,undefined,parent.trim()));}}>
     {(mode==='rename'||mode==='move')&&<button className="wm-back" type="button" disabled={busy} onClick={()=>show('details')}><ArrowLeft size={15}/>返回</button>}
     <h3>{{create:'新建工作区',open:'打开工作区',rename:'重命名工作区',move:'移动工作区'}[mode]||'选择工作区'}</h3>
     {(mode==='create'||mode==='rename')&&<label>名称<input autoFocus aria-label="工作区名称" placeholder="例如：研究笔记" value={name} maxLength={100} onChange={e=>setName(e.target.value)}/></label>}
     {(mode==='create'||mode==='move')&&<label>保存位置{locationField('parent')}</label>}
     {mode==='open'&&<><p className="wm-description">选择已有方寸工作区的文件夹。</p><label>工作区文件夹{locationField('open')}</label></>}
     {mode==='rename'&&<p className="wm-description">同时修改磁盘上的文件夹名称，笔记内容保持不变。</p>}
     {(mode==='create'||mode==='move')&&<p className="wm-path-preview">{parent.replace(/\/$/,'')}/{mode==='create'?name||'工作区名称':workspace?.name}</p>}
     <div className="wm-bottom"><button type="submit" className="wm-primary" disabled={busy||((mode==='create'||mode==='rename')&&!validName)||((mode==='create'||mode==='move')&&!parent.trim())||(mode==='open'&&!path.trim())}>{busy?'正在处理…':({create:'创建并打开',open:'打开',rename:'保存名称',move:'移动'}[mode]||'打开')}</button></div>
    </form>}
    {error&&<p className="wm-error" role="alert">{error}</p>}
   </section>
  </div>
 </Modal>;
}
