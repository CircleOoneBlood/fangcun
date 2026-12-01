import {normalizeNoteTitles} from './slide-titles.js';
import {uid} from './model.js';
import {useWorkspaceStore,setNotes,setView,switchWorkspace,addWorkspace,openWorkspace} from './model/workspace-store';
import type {Note} from './model/workspace-store';
export const blankNote=(title='未命名笔记'):Note=>({id:uid(),title,pages:[{id:uid(),title:'第一页',blocks:[]}]});
export function validNote(data:unknown):data is Note {
 const value=data as Note;
 return !!value&&typeof value.title==='string'&&Array.isArray(value.pages)&&value.pages.every(p=>Array.isArray(p.blocks)&&p.blocks.every(b=>['title','markdown','code','image'].includes(b.type)&&typeof b.source==='string'&&['col','row','w','h'].every(k=>Number.isFinite(b[k]))&&b.w>=1&&b.w<=24&&b.h>=1&&b.col>=0&&b.col+b.w<=24&&b.row>=0));
}
export function importNoteData(data:unknown,path?:string):Note {
 if(!validNote(data))throw Error('笔记格式无效');
 return normalizeNoteTitles({...data,id:uid(),path,pages:data.pages.map(p=>({...p,id:uid(),blocks:p.blocks.map(b=>({...b,id:uid()}))}))});
}
export function useWorkspaces(){
 const {data,saveState}=useWorkspaceStore();
 const active=data.workspaces.find(w=>w.id===data.activeId)||data.workspaces[0];
 return {active,workspaces:data.workspaces,notes:active.notes,setNotes,setView,saveState,switchWorkspace,createWorkspace:addWorkspace,openWorkspace};
}
