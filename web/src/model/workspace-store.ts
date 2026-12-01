import {create} from 'zustand';
import {produce} from 'immer';
import {structuralShare} from './structural-share.js';
import {equivalentWorkspace} from './recovery.js';
import {request,subscribe,ApiError} from '../api/client';
import type {FangcunProtocol,Workspace,Note} from '../../../protocol/gen/models';

export type {Workspace,Note};
interface State { data: FangcunProtocol; saveState: string; ready: boolean; migration?: {backup:string;workspaces:number;notes:number;pages:number;images:number} }
export const useWorkspaceStore = create<State>(() => ({data:{activeId:null,workspaces:[]},saveState:'连接中…',ready:false}));
const revisions = new Map<string,string>();
const generations = new Map<string,number>();
const saving = new Map<string,Promise<void>>();
const timers = new Map<string,ReturnType<typeof setTimeout>>();
const dirty = new Set<string>();
const RECOVERY = 'fangcun.disk-recovery.v1';
let unresolvedDrafts:Workspace[]=[];
const active = () => useWorkspaceStore.getState().data.activeId!;

function recovery() {
  const data=useWorkspaceStore.getState().data;
  try {localStorage.setItem(RECOVERY,JSON.stringify([...unresolvedDrafts,...data.workspaces.filter(w=>dirty.has(w.id)).map(w=>({...w,revision:revisions.get(w.id)}))]));}
  catch {useWorkspaceStore.setState({saveState:'恢复草稿空间不足，正在保存到磁盘…'});}
}
function replaceSaved(saved:Workspace,generation:number) {
  saved=structuralShare(useWorkspaceStore.getState().data.workspaces.find(w=>w.id===saved.id),saved);
  revisions.set(saved.id,saved.revision!);
  useWorkspaceStore.setState(state=>produce(state,draft=>{
    const index=draft.data.workspaces.findIndex(w=>w.id===saved.id);
    if(generations.get(saved.id)===generation)draft.data.workspaces[index]=saved;
    else draft.data.workspaces[index].revision=saved.revision;
  }));
}
export async function flushWorkspace(id=active()):Promise<void> {
  clearTimeout(timers.get(id));timers.delete(id);
  if(saving.has(id)) {await saving.get(id);if(dirty.has(id))return flushWorkspace(id);return;}
  if(!dirty.has(id))return;
  const task=(async()=>{
    while(dirty.has(id)) {
      const workspace=useWorkspaceStore.getState().data.workspaces.find(w=>w.id===id)!;
      const generation=generations.get(id)!;
      useWorkspaceStore.setState({saveState:'保存中…'});
      try {
        const saved=await request<Workspace>('workspace.save',{id,revision:revisions.get(id),workspace});
        replaceSaved(saved,generation);
        if(generations.get(id)===generation)dirty.delete(id);
        recovery();
        useWorkspaceStore.setState({saveState:dirty.size?'保存中…':'已保存到磁盘'});
      } catch(error) {
        recovery();
        useWorkspaceStore.setState({saveState:error instanceof ApiError&&error.code==='conflict'?'保存冲突：磁盘已更新，当前草稿已保留':'保存失败：当前草稿已保留'});
        throw error;
      }
    }
  })().finally(()=>{saving.delete(id);});
  saving.set(id,task);return task;
}
function changed(id:string) {
  useWorkspaceStore.setState(state=>produce(state,draft=>{draft.data.workspaces.find(w=>w.id===id)!.clientMutationId=crypto.randomUUID();}));
  dirty.add(id);generations.set(id,(generations.get(id)||0)+1);recovery();
  useWorkspaceStore.setState({saveState:'保存中…'});
  clearTimeout(timers.get(id));timers.set(id,setTimeout(()=>{flushWorkspace(id).catch(()=>{});},400));
}
export function setNotes(update:Note[]|((notes:Note[])=>Note[])) {
  const id=active();
  useWorkspaceStore.setState(state=>produce(state,draft=>{const workspace=draft.data.workspaces.find(w=>w.id===id)!;workspace.notes=typeof update==='function'?update(workspace.notes):update;}));
  changed(id);
}
export function setView(update:Partial<Workspace>) {
  const id=active();useWorkspaceStore.setState(state=>produce(state,draft=>{Object.assign(draft.data.workspaces.find(w=>w.id===id)!,update);}));changed(id);
}
function acceptWorkspace(workspace:Workspace, activate=true) {
  const local=useWorkspaceStore.getState().data.workspaces.find(w=>w.id===workspace.id);
  const keepDraft=dirty.has(workspace.id)&&local;
  if(!keepDraft)revisions.set(workspace.id,workspace.revision!);
  useWorkspaceStore.setState(state=>produce(state,draft=>{
    const value=keepDraft?{...local,name:workspace.name,root:workspace.root}:workspace;
    const i=draft.data.workspaces.findIndex(w=>w.id===workspace.id);
    if(i>=0)draft.data.workspaces[i]=value;else draft.data.workspaces.push(value);
    draft.data.missingWorkspaces=draft.data.missingWorkspaces?.filter(w=>w.id!==workspace.id);
    if(activate)draft.data.activeId=workspace.id;
  }));
}
export async function switchWorkspace(id:string) {
  await flushAllWorkspaces();acceptWorkspace(await request<Workspace>('workspace.activate',{id}));
}
export async function addWorkspace(name:string,root:string) {
  await flushAllWorkspaces();
  const workspace=await request<Workspace>('workspace.create',{name,root});acceptWorkspace(workspace);return workspace;
}
export async function openWorkspace(root:string) {
  // Reconnecting a moved folder must work even if an unsaved draft refers to its old path.
  const workspace=await request<Workspace>('workspace.open',{root});acceptWorkspace(workspace);
  await flushWorkspace(workspace.id);return workspace;
}
export async function relocateWorkspace(id:string,name?:string,parent?:string) {
  await flushAllWorkspaces();
  const workspace=await request<Workspace>('workspace.relocate',{id,name,parent});acceptWorkspace(workspace,false);return workspace;
}
let refreshing:Promise<void>|undefined;
export function refreshWorkspaces():Promise<void> {
  return refreshing??=(async()=>{
    const data=await request<FangcunProtocol>('workspace.list');
    const current=useWorkspaceStore.getState().data;
    data.workspaces=data.workspaces.map(w=>{
      const old=current.workspaces.find(x=>x.id===w.id);
      if(old&&(dirty.has(w.id)||saving.has(w.id)))return {...old,name:w.name,root:w.root};
      revisions.set(w.id,w.revision!);
      return old?.revision===w.revision?{...old,name:w.name,root:w.root}:w;
    });
    for(const old of current.workspaces)if(dirty.has(old.id)&&!data.workspaces.some(w=>w.id===old.id))data.workspaces.push(old);
    if(data.workspaces.some(w=>w.id===current.activeId))data.activeId=current.activeId;
    useWorkspaceStore.setState({data:structuralShare(current,data)});
  })().finally(()=>{refreshing=undefined;});
}
export async function bootstrap() {
  let data=await request<FangcunProtocol>('workspace.list');
  let migration: State['migration'];
  if(!data.workspaces.length&&!data.missingWorkspaces?.length) {
    const legacy=localStorage.getItem('fangcun.workspaces.v1');
    if(legacy) {
      const result=await request<FangcunProtocol&{backup:string;migration:Omit<NonNullable<State['migration']>,'backup'>}>('workspace.importLegacy',{store:JSON.parse(legacy)});
      data=result;migration={backup:result.backup,...result.migration};
    }
  }
  data.workspaces.forEach(w=>revisions.set(w.id,w.revision!));
  useWorkspaceStore.setState({data,ready:true,saveState:'已保存到磁盘',migration});
  try {
    const drafts=JSON.parse(localStorage.getItem(RECOVERY)||'[]') as Workspace[];
    for(const draft of drafts) {
      const disk=data.workspaces.find(w=>w.id===draft.id);
      if(!disk){unresolvedDrafts.push(draft);continue;}
      if((draft.clientMutationId&&disk.clientMutationId===draft.clientMutationId)||equivalentWorkspace(disk,draft))continue;
      if(disk.revision!==draft.revision) {unresolvedDrafts.push(draft);useWorkspaceStore.setState({saveState:'有未恢复草稿：磁盘版本不同，请先导出恢复副本'});continue;}
      useWorkspaceStore.setState(state=>produce(state,next=>{next.data.workspaces[next.data.workspaces.findIndex(w=>w.id===draft.id)]=draft;}));changed(draft.id);
    }
    recovery();
  } catch {useWorkspaceStore.setState({saveState:'恢复草稿无法读取，磁盘笔记已打开'});}
}
subscribe('workspace.changed',payload=>{
  const event=payload as {id:string;revision:string};
  if(event.revision===revisions.get(event.id)||saving.has(event.id)||dirty.has(event.id))return;
  request<FangcunProtocol>('workspace.list').then(data=>{
    let updated=data.workspaces.find(w=>w.id===event.id);if(!updated||dirty.has(event.id))return;
    updated=structuralShare(useWorkspaceStore.getState().data.workspaces.find(w=>w.id===event.id),updated);
    revisions.set(updated.id,updated.revision!);
    useWorkspaceStore.setState(state=>produce(state,draft=>{const i=draft.data.workspaces.findIndex(w=>w.id===updated.id);if(i>=0)draft.data.workspaces[i]=updated;}));
  }).catch(()=>{});
});
window.addEventListener('pagehide',recovery);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden') {recovery();for(const id of dirty)flushWorkspace(id).catch(()=>{});}});

export function exportRecovery(){
 const content=localStorage.getItem(RECOVERY)||'[]';
 const url=URL.createObjectURL(new Blob([content],{type:'application/json'}));
 const link=document.createElement('a');link.href=url;link.download='方寸-恢复草稿.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export async function flushAllWorkspaces(){for(const id of [...dirty])await flushWorkspace(id);}
