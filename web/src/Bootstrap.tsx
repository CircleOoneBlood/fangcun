import {useEffect,useState} from 'react';
import {bootstrap,useWorkspaceStore,flushAllWorkspaces,refreshWorkspaces} from './model/workspace-store';
import {App} from './App';
import {WorkspaceManager} from './WorkspaceManager';
import {closeRequestHandler} from './desktop-close.js';
let boot:Promise<void>|undefined;
export function Bootstrap(){
 const hasWorkspace=useWorkspaceStore(s=>s.data.workspaces.length>0);
 const ready=useWorkspaceStore(s=>s.ready);const [error,setError]=useState('');const [desktopReady,setDesktopReady]=useState(false);
 const start=()=>{setError('');boot??=bootstrap().finally(()=>{boot=undefined;});boot.catch(e=>setError(e.message));};
 useEffect(()=>{if(!ready)start();},[ready]);
 useEffect(()=>{
  if(!window.__TAURI_INTERNALS__)return;
  let dispose;let stopped=false;
  Promise.all([import('@tauri-apps/api/event'),import('@tauri-apps/api/core')]).then(async([{listen},{invoke}])=>{
   const unlisten=await listen('fangcun-close-requested',closeRequestHandler({flush:flushAllWorkspaces,invoke,onError:()=>useWorkspaceStore.setState({saveState:'保存尚未完成，恢复草稿已保留'})}));
   if(stopped)unlisten();else {dispose=unlisten;setDesktopReady(true);}
  }).catch(e=>{console.error('Desktop close handler unavailable',e);});
  return()=>{stopped=true;dispose?.();};
 },[]);
 useEffect(()=>{if(ready&&desktopReady)import('@tauri-apps/api/core').then(({invoke})=>invoke('frontend_ready')).catch(e=>console.error('Desktop readiness unavailable',e));},[ready,desktopReady]);
 useEffect(()=>{if(!ready)return;const refresh=()=>{if(document.visibilityState==='visible')refreshWorkspaces().catch(()=>{});};window.addEventListener('focus',refresh);const timer=setInterval(refresh,5000);return()=>{window.removeEventListener('focus',refresh);clearInterval(timer);};},[ready]);
 if(ready)return hasWorkspace?<App/>:<div className="workspace-welcome"><WorkspaceManager/></div>;
 return <div className="startup-screen"><strong>方寸</strong><p>{error||'正在打开本地工作区…'}</p>{error&&<button onClick={start}>重新连接</button>}</div>;
}
