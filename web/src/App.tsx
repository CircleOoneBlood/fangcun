import {RunOutput} from './RunOutput';
import {request,subscribe,uploadImage} from './api/client';
import type {KernelEvent,RunResult} from './api/client';
import type {Block,Page,Note} from '../../protocol/gen/models';
import {flushWorkspace,useWorkspaceStore,exportRecovery} from './model/workspace-store';
import {ImageInsertDialog} from './ImageInsertDialog.jsx';
import {clipboardImageFile,prepareImageFile,readNativeClipboardImage,usesNativeImageClipboard} from './image-clipboard.js';
import {ImageBlock,figureLabelFor} from './ImageBlock.jsx';
import {compactBlocks} from './compact-layout.js';
import {createReadingMemory} from './reading-position.js';
import {resizeFrame} from './resize-frame.js';
import {editorPreviewLayout} from './editor-layout.js';
import {useState,useRef,useEffect,useLayoutEffect,memo} from 'react';
import {tableDeletionAt} from './editor/markdown-table.js';
import {BlockEditor} from './editor/BlockEditor.jsx';
import {motion,AnimatePresence,useReducedMotion} from 'motion/react';
import {Plus, CaretDown, Play, Stop, DotsThree, PencilSimple, Copy, Trash, TextT, Code, Image as ImageIcon, SidebarSimple, ArrowCounterClockwise, ArrowClockwise, ArrowBendUpLeft, DownloadSimple, UploadSimple, Check, FileText, CaretLeft, CaretRight, FolderOpen, LockSimple, LockSimpleOpen, Scissors, Clipboard, Function as FunctionIcon} from '@phosphor-icons/react';
import {renderMarkdown,FormulaMarkdown} from './editor/markdown-renderer.js';
import {BlockContent,observationText} from './BlockContent';
import {RenderedSlide, SHADOW, SlideHeading} from './RenderedSlide';
import {sampleNotes,newBlock,uid,rect,placeBlock,resizeBlock,noteHeight,CELL_WIDTH,ROW_HEIGHT} from './model';
import {createSelectionDrag} from './selection-drag.js';
import {shouldShowSlidesForClick,isSameCanvasPress} from './canvas-navigation.js';
import {slideHeaderHeight,normalizeNoteTitles} from './slide-titles.js';
import {createDrag} from './drag.js';
import {fitResize,moveIntoFreeSpace} from './fixed-neighbors.js';
import {PythonInspector} from './PythonInspector';
import {WorkspaceManager} from './WorkspaceManager';
import {CourseSync} from './course/CourseSync';
import {installLinkNavigation,openDesktopLink,imageReference,noteAssetPath} from './links.js';
import {useWorkspaces,blankNote,validNote,importNoteData} from './workspaces';
import {EditorHeader,EditorRibbon,EditorSidebar,EditorNavigation,useSidebarState,NameDialog,FloatingMenu} from './EditorChrome.jsx';
import {usePreferences,SettingsDialog,ConfirmDeleteDialog} from './Preferences.jsx';
import './chrome.css';
import './slide-navigation.css';
import './sidebar.css';
import './block-content.css';
import './settings.css';
import {uniqueImportTitle} from './import-title.js';

const EMPTY_NOTE:Note={id:'empty',title:'未打开笔记',pages:[]};
const EMPTY_PAGE={id:'empty-page',title:'',blocks:[]};
const SPRING={type:'spring',stiffness:440,damping:32,mass:.8} as const;
const LIFT_SHADOW='0 0 15px rgba(25,32,40,0.035), 0 12px 30px rgba(25,32,40,0.085), 0 28px 58px rgba(25,32,40,0.045)';
const PagePreview=memo(function PagePreview({page,runs={}}:{page:Page;runs?:Record<string,RunResult>}){
 const previewRef=useRef(null);
 const [width,setWidth]=useState(154);
 useLayoutEffect(()=>{
  const element=previewRef.current;
  const observer=new ResizeObserver(([entry])=>setWidth(entry.contentRect.width));
  observer.observe(element);
  return()=>observer.disconnect();
 },[]);
 const scale=Math.max(1,width-8)/800;
 const height=noteHeight(page.blocks);
 // The title stays readable; the block preview keeps the page's original geometry.
 return <div ref={previewRef} className="page-mini" aria-hidden="true"><div className="mini-heading">{page.title||'未命名幻灯片'}</div><div className="mini-body"><div className="mini-stage" style={{transform:`scale(${scale})`,height,left:4}}>{page.blocks.filter(b=>b.row*ROW_HEIGHT<(width*5/8-38)/scale).map(b=><div key={b.id} data-fixed-frame={b.fixedFrame?"true":undefined} className={`mini-block block-${b.type}`} style={{...rect(b),height:b.type==="image"&&!b.fixedFrame?undefined:rect(b).height,left:rect(b).x,top:rect(b).y}}><BlockContent block={b} run={runs[typeof b.observationRun==='string'?b.observationRun:b.id]} staticView figureLabel={figureLabelFor(b,page.blocks)}/></div>)}</div></div>{height*scale>width*5/8-38&&<span className="thumbnail-continuation" title="长幻灯片，显示顶部预览"><DotsThree size={14}/></span>}</div>;

},(a,b)=>a.page===b.page&&a.page.blocks.every(block=>a.runs?.[block.id]===b.runs?.[block.id]));
function IconButton({label,children,...props}){return <button className="icon-button" title={label} aria-label={label} {...props}>{children}</button>;}

export function App(){
 const [preferences,setPreferences]=usePreferences();
 const [settingsOpen,setSettingsOpen]=useState(false),[deleteDialog,setDeleteDialog]=useState(null);
 const workspaceState=useWorkspaces();
 const {notes,setNotes,active:workspace,saveState}=workspaceState;
 const [navMode,setNavMode]=useState(workspace.notes.length&&workspace.activeNoteId!==null?'pages':'files');
 const navPress=useRef<{pointerId:number;clientX:number;clientY:number}|null>(null);
 const [sidebarWidth,setSidebarWidth]=useState(workspace.sidebarWidth||214);
 const [selectedFolder,setSelectedFolder]=useState('');
 const [fileSelection,setFileSelection]=useState([]),fileAnchor=useRef(null);
 const [workspaceOpen,setWorkspaceOpen]=useState(false);
 const [courseOpen,setCourseOpen]=useState(false);
 const [imageDialog,setImageDialog]=useState(null);
 const captionHistory=useRef(null);
 const [nameDialog,setNameDialog]=useState(null);
 const [clipboard,setClipboard]=useState([]);
 const [slideClipboard,setSlideClipboard]=useState(null);
 const [selection,setSelection]=useState([]);
 const [marquee,setMarquee]=useState(null),marqueeRef=useRef(null);
 const [exportPages,setExportPages]=useState([]);
 const [exporting,setExporting]=useState(false);
 const note=workspace.activeNoteId===null?EMPTY_NOTE:notes.find(n=>n.id===workspace.activeNoteId)||notes[0]||EMPTY_NOTE;
 const openNotes=[...new Set([...(workspace.openNoteIds||[]),note.id])].map(id=>notes.find(n=>n.id===id)).filter(Boolean);
 function setNoteId(id){workspaceState.setView({activeNoteId:id,openNoteIds:[...new Set([...(workspace.openNoteIds||[]),...(note===EMPTY_NOTE?[]:[note.id]),id])]});}
 function closeNoteTab(id){if(note.id===id)captureNavigationOrigin()();setLastClosed({workspaceId:workspace.id,id});const remaining=openNotes.filter(n=>n.id!==id);if(!remaining.length){setSidebar(true);setNavMode('files');}workspaceState.setView({openNoteIds:remaining.map(n=>n.id),activeNoteId:note.id===id?(remaining[Math.min(openNotes.findIndex(n=>n.id===id),remaining.length-1)]?.id||null):note.id});cancelGesture();setSelected(null);setEditing(null);}
 const reading=useRef(null);
 if(!reading.current){let storage;try{storage=window.localStorage;}catch{}reading.current=createReadingMemory(storage);}
 const [imageJump,setImageJump]=useState(null);
 const [jumpHistory,setJumpHistory]=useState([]);
 const navigatingReference=useRef(false);
 const pendingReading=useRef(null);
 const pendingBlockFocus=useRef<string|null>(null);
 const [lastClosed,setLastClosed]=useState(null);
 const [pageId,setPageId]=useState(()=>reading.current.get(workspace.id,note).pageId);
 const page=note.pages.find(p=>p.id===pageId)||note.pages[0]||EMPTY_PAGE;
 const {sidebar,setSidebar,compact:compactNavigation}=useSidebarState();
 const [menu,setMenu]=useState(null);
 const [contextMenu,setContextMenu]=useState(null);
 const [runs,setRuns]=useState<Record<string,RunResult>>({});
 const [selected,setSelectedId]=useState(null);
 function setSelected(id){setSelectedId(id);setSelection(id?[id]:[]);}
 const [editing,setEditing]=useState(null);
 const suppressImageClick=useRef(false);
 const [previewImage,setPreviewImage]=useState(null);
 const imageViewer=useRef<HTMLDialogElement>(null);
 useLayoutEffect(()=>{
  if(previewImage)imageViewer.current?.showModal();
 },[previewImage]);
 const [layoutMode,setLayoutMode]=useState(false);
 const [editorSize,setEditorSize]=useState(null);
 const [outputSize,setOutputSize]=useState(null);
 useEffect(()=>setOutputSize(null),[workspace.id,note.id,page.id]);
 const [editValue,setEditValue]=useState('');
 const [pressing,setPressing]=useState(null);
 const [drag,setDrag]=useState(null);
 const [resizing,setResizing]=useState(null);
 const [compactRequest,setCompactRequest]=useState(null);
 const [zoom,setZoom]=useState(1);
 const [viewportWidth,setViewportWidth]=useState(1200);
 const [viewportHeight,setViewportHeight]=useState(0);
 const [toast,setToast]=useState('');
 const [history,setHistory]=useState([]);
 const [future,setFuture]=useState([]);
 const [pageMenu,setPageMenu]=useState(null);
 const editorHistory=useRef(null), titleHistory=useRef(null), downloadRef=useRef(null), folderRef=useRef(null), exportRef=useRef(null), editSession=useRef(null), runBusy=useRef(new Set()), canvasRef=useRef(null), scrollRef=useRef(null), session=useRef(null), holdTimer=useRef(null), toastTimer=useRef(null), importRef=useRef(null);
 const systemReduced=useReducedMotion();
 const reduced=systemReduced||preferences.reduceMotion;
 // ResizeObserver reports the content box after CSS padding and scrollbar gutters.
 // Reserve only a small halo for the existing ambient block shadows.
 const scale=Math.min(1.2,(viewportWidth-32)/800)*zoom;
 const showToast=(t,duration=2300)=>{setToast(t);clearTimeout(toastTimer.current);toastTimer.current=setTimeout(()=>setToast(''),duration);};
 useEffect(()=>installLinkNavigation({baseDir:workspace.root?`${workspace.root}/${note.path||''}`:undefined,onError:message=>showToast(message,5000),openImage:openImageReference,openAsset:openAssetReference,captureOrigin:captureNavigationOrigin,openFile:openDesktopLink,openExternal:target=>window.__TAURI_INTERNALS__?openDesktopLink(target):window.open(target,'_blank','noopener,noreferrer')}),[workspace.id,workspace.root,note.id,note.path,page.id]);
 const snapshot=()=>({notes,folders:workspace.folders||[]});
 const record=(next:Note[],extra:{folders?:string[]}={})=>{setHistory(h=>[...h.slice(-39),snapshot()]);setFuture([]);setNotes(next);if(extra.folders)workspaceState.setView({folders:extra.folders});};
 function changeSlideTitle(title){setNotes(ns=>ns.map(n=>n.id===note.id?{...n,pages:n.pages.map(p=>p.id===page.id?{...p,title}:p)}:n));}
 function commitSlideTitle(){const before=titleHistory.current;titleHistory.current=null;if(!before)return;const original=before.notes.find(n=>n.id===note.id)?.pages.find(p=>p.id===page.id)?.title;if(original!==page.title){setHistory(h=>[...h.slice(-39),before]);setFuture([]);}if(!page.title?.trim())changeSlideTitle('未命名幻灯片');}
 function updateBlocks(blocks){record(notes.map(n=>n.id===note.id?{...n,pages:n.pages.map(p=>p.id===page.id?{...p,blocks}:p)}:n));}
 const editorBlocks=editorSize?.pageId===page.id&&editorSize.id===editing&&!page.blocks.find(b=>b.id===editing)?.fixedFrame?editorPreviewLayout(page.blocks,editing,editorSize.h):page.blocks;
 const outputBlocks=outputSize?.pageId===page.id&&!page.blocks.find(b=>b.id===outputSize.id)?.fixedFrame?editorPreviewLayout(editorBlocks,outputSize.id,outputSize.h):editorBlocks;
 const visibleBlocks=drag?.preview||resizing?.preview||outputBlocks;
 const headerHeight=page===EMPTY_PAGE?0:slideHeaderHeight();
 const activeIndex=note.pages.findIndex(p=>p.id===page.id);
 useLayoutEffect(()=>{const ob=new ResizeObserver(([entry])=>{setViewportWidth(entry.contentRect.width);setViewportHeight(entry.target.clientHeight);});if(scrollRef.current)ob.observe(scrollRef.current);return()=>ob.disconnect();},[]);

 useEffect(()=>()=>{clearTimeout(holdTimer.current);clearTimeout(toastTimer.current);cancelAnimationFrame(session.current?.frame);session.current?.resizeFrame?.cancel();if(downloadRef.current?.startsWith('blob:'))URL.revokeObjectURL(downloadRef.current);},[]);
 useEffect(()=>{cancelGesture();setSidebarWidth(workspace.sidebarWidth||214);if(!workspace.notes.length||workspace.activeNoteId===null)setNavMode('files');setSelectedFolder('');setFileSelection([]);setSelected(null);setHistory([]);setFuture([]);setEditing(null);setContextMenu(null);},[workspace.id]);
 useLayoutEffect(()=>{
  if(navigatingReference.current){pendingReading.current=null;return;}
  const position=reading.current.get(workspace.id,note);
  pendingReading.current={...position,noteId:note.id,workspaceId:workspace.id};
  setPageId(position.pageId);
 },[workspace.id,note.id]);
 useLayoutEffect(()=>{
  const pending=pendingReading.current;
  if(!pending||pending.noteId!==note.id||pending.workspaceId!==workspace.id||!scrollRef.current)return;
  if(pending.pageId!==page.id&&page!==EMPTY_PAGE)return;
  scrollRef.current.scrollTo({top:pending.scrollTop,behavior:'instant'});
  pendingReading.current=null;
 },[workspace.id,note.id,page.id]);
 useLayoutEffect(()=>{
  if(!pendingBlockFocus.current||pendingBlockFocus.current!==selected)return;
  pendingBlockFocus.current=null;
  const stage=canvasRef.current as HTMLElement|null;
  const viewport=scrollRef.current as HTMLElement|null;
  const target=stage?.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(selected)}"]`);
  if(!target||!viewport)return;
  target.focus({preventScroll:true});
  const box=target.getBoundingClientRect(),bounds=viewport.getBoundingClientRect();
  const blockCenter=box.top+box.height/2;
  const viewportCenter=bounds.top+viewport.clientTop+viewport.clientHeight/2;
  const offset=blockCenter-viewportCenter;
  if(Math.abs(offset)>1)viewport.scrollBy({top:offset,behavior:'instant'});
 },[selected,sidebar,page.id]);
 useEffect(()=>{const flush=()=>reading.current.flush();window.addEventListener('pagehide',flush);const hidden=()=>{if(document.hidden)flush();};document.addEventListener('visibilitychange',hidden);return()=>{window.removeEventListener('pagehide',flush);document.removeEventListener('visibilitychange',hidden);flush();};},[]);
 const recentClosed=lastClosed?.workspaceId===workspace.id?notes.find(n=>n.id===lastClosed.id):null;
 useLayoutEffect(()=>{
  if(drag||resizing)return;
  const frame=requestAnimationFrame(()=>{for(const b of page.blocks)if(b.type==='markdown'||b.type==='code')measureEditor(b.id);});
  return()=>cancelAnimationFrame(frame);
 },[page,editing,drag,resizing,note.id,runs,layoutMode]);

 // Older notes can have image frames resized independently along each axis.
 // Use the decoded asset to fit the saved frame, including its optional caption.
 useLayoutEffect(()=>{
  const stage=canvasRef.current;
  if(!stage||drag||resizing)return;
  let frame=0;
  const fit=()=>{
   cancelAnimationFrame(frame);
   frame=requestAnimationFrame(()=>{
    if(session.current)return;
    let blocks=page.blocks;
    for(const block of page.blocks){
     if(block.type!=='image'||block.fixedFrame)continue;
     const figure=stage.querySelector(`[data-block-id="${CSS.escape(block.id)}"] .academic-figure`);
     const img=figure?.querySelector('img');
     if(!img?.naturalWidth||!img.naturalHeight)continue;
     const captionHeight=figure.querySelector('figcaption')?.offsetHeight||0;
     const h=(rect(block).width*img.naturalHeight/img.naturalWidth+captionHeight)/ROW_HEIGHT;
     if(Math.abs(h-block.h)*ROW_HEIGHT<0.1)continue;
     const current=blocks.find(item=>item.id===block.id);
     const next=placeBlock(blocks.map(item=>item.id===block.id?{...item,h}:item),block.id,current.col,current.row);
     if(next.kind!=='位置已锁定')blocks=next.blocks;
    }
    if(blocks!==page.blocks)setNotes(ns=>ns.map(n=>n.id===note.id?{...n,pages:n.pages.map(p=>p.id===page.id?{...p,blocks}:p)}:n));
   });
  };
  const observer=new ResizeObserver(fit);
  stage.querySelectorAll('.academic-figure figcaption').forEach(el=>observer.observe(el));
  stage.addEventListener('load',fit,true);
  fit();
  return()=>{cancelAnimationFrame(frame);observer.disconnect();stage.removeEventListener('load',fit,true);};
 },[page,note.id,layoutMode,drag,resizing]);

 function imageName(b){
  return b.title||b.imageName||figureLabelFor(b,page.blocks);
 }
 function renameImage(b){
  askName('重命名图片',imageName(b),title=>updateBlocks(page.blocks.map(x=>x.id===b.id?{...x,title,imageName:undefined}:x)));
 }
 async function copyImageReference(b){
  // Identical bytes can appear in several cells. Keep exact jumps unambiguous.
  const asset=noteAssetPath(b.source);
  const matches=asset?imageLocations(asset):[];
  const text=imageReference(imageName(b),[workspace.id,note.id,page.id,b.id],b.source,matches.length>1);
  // WebKitGTK can disable the async clipboard API. Copy the selected text
  // within this menu action while its native user gesture is still active.
  const field=document.createElement('textarea');
  field.value=text;
  field.style.cssText='position:fixed;left:-10000px;top:0';
  const previous=document.activeElement as HTMLElement;
  document.body.append(field);
  let copied=false;
  try{field.select();copied=document.execCommand('copy');}
  finally{field.remove();if(previous?.isConnected)previous.focus({preventScroll:true});}
  try{
   if(!copied)await navigator.clipboard.writeText(text);
   showToast('已复制图片的 Markdown 引用');
  }catch{showToast('系统剪贴板写入失败，请重试');}
 }
 function captureNavigationOrigin(){
  if(note===EMPTY_NOTE||page===EMPTY_PAGE)return ()=>{};
  const origin={workspaceId:workspace.id,noteId:note.id,pageId:page.id,scrollTop:scrollRef.current?.scrollTop||0};
  return ()=>setJumpHistory(previous=>[...previous.slice(-9),origin]);
 }
 function imageLocations(asset){
  const locations=[];
  for(const ws of useWorkspaceStore.getState().data.workspaces){
   for(const n of ws.notes)for(const p of n.pages)for(const b of p.blocks){
    if(b.type==='image'&&noteAssetPath(b.source)===asset)
     locations.push({workspaceId:ws.id,noteId:n.id,pageId:p.id,blockId:b.id});
   }
  }
  return locations;
 }
 async function openAssetReference(href){
  const [asset,fragment]=href.split('#');
  const matches=imageLocations(asset);
  const exact=fragment&&matches.filter(loc=>loc.blockId===decodeURIComponent(fragment));
  const locations=exact?.length?exact:matches;
  const local=locations.filter(loc=>loc.workspaceId===workspace.id&&loc.noteId===note.id);
  const candidates=local.length?local:locations;
  if(candidates.length===1){
   if(navigatingReference.current)return false;
   await navigateReference(candidates[0]);
   return;
  }
  // A relative file link can also refer to an attachment without a figure cell.
  const path='/api/assets/'+workspace.id+'/'+note.id+'/'+asset.slice('assets/'.length);
  const response=await fetch(path,{method:'HEAD'});
  if(!response.ok)throw new Error('当前笔记中找不到这张图片');
  setPreviewImage({source:path});
  return false;
 }
 async function openImageReference(workspaceId,noteId,pageId,blockId){
  const data=useWorkspaceStore.getState().data;
  const target=data.workspaces.find(w=>w.id===workspaceId);
  if(!target)throw new Error('图片所在的工作区尚未连接');
  const destination=target.notes.find(n=>n.id===noteId)?.pages.find(p=>p.id===pageId);
  if(!destination?.blocks.some(b=>b.id===blockId&&b.type==='image'))throw new Error('找不到引用的图片，可能已删除');
  if(navigatingReference.current)return false;
  await navigateReference({workspaceId,noteId,pageId,blockId});
 }
 async function navigateReference(location){
  navigatingReference.current=true;
  try{
   const {workspaceId,noteId}=location;
   if(useWorkspaceStore.getState().data.activeId!==workspaceId)await workspaceState.switchWorkspace(workspaceId);
   const current=useWorkspaceStore.getState().data.workspaces.find(w=>w.id===workspaceId);
   workspaceState.setView({activeNoteId:noteId,openNoteIds:[...new Set([...(current.openNoteIds||[]),noteId])]});
   cancelGesture();setEditing(null);setContextMenu(null);setPageMenu(null);
   setImageJump(location);
  }catch(error){navigatingReference.current=false;throw error;}
 }
 async function returnFromReference(){
  if(navigatingReference.current)return;
  const {workspaces}=useWorkspaceStore.getState().data;
  let index=jumpHistory.length-1;
  for(;index>=0;index--){
   const {workspaceId,noteId,pageId}=jumpHistory[index];
   if(workspaces.find(w=>w.id===workspaceId)?.notes.find(n=>n.id===noteId)?.pages.some(p=>p.id===pageId))break;
  }
  if(index<0){setJumpHistory([]);showToast('之前的位置已不可用');return;}
  try{
   await navigateReference(jumpHistory[index]);
   setJumpHistory(previous=>previous.slice(0,index));
  }catch(error){showToast(error.message);}
 }
 useEffect(()=>{
  if(!imageJump||imageJump.workspaceId!==workspace.id||imageJump.noteId!==note.id)return;
  if(pageId!==imageJump.pageId){setPageId(imageJump.pageId);return;}
  if(imageJump.blockId){
   const el=canvasRef.current?.querySelector(`[data-block-id="${CSS.escape(imageJump.blockId)}"]`);
   if(el){
    setSelected(imageJump.blockId);
    el.focus({preventScroll:true});
    el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
   }
  }else{
   setSelected(null);
   scrollRef.current?.focus({preventScroll:true});
   scrollRef.current?.scrollTo({top:imageJump.scrollTop,behavior:'instant'});
  }
  navigatingReference.current=false;
  setImageJump(null);
 },[imageJump,workspace.id,note.id,pageId]);

 function openCourseSync(){
  const active=document.activeElement;
  if(active instanceof HTMLElement && active.closest('.block,.slide-heading'))active.blur();
  cancelGesture();setEditing(null);setContextMenu(null);setMenu(null);setPageMenu(null);
  setCourseOpen(true);
 }
 function courseApplied(){
  setHistory([]);setFuture([]);setSelection([]);setSelectedId(null);setFileSelection([]);
  editorHistory.current=null;titleHistory.current=null;captionHistory.current=null;
  const current=useWorkspaceStore.getState().data.workspaces.find(w=>w.id===workspace.id);
  if(!current?.notes.length || current.activeNoteId===null)setNavMode('files');
  const currentNote=current?.notes.find(n=>n.id===current.activeNoteId);
  if(currentNote && !currentNote.pages.some(p=>p.id===pageId))setPageId(currentNote.pages[0]?.id || EMPTY_PAGE.id);
 }
 function toggleLayoutMode(){
  cancelGesture();
  if(document.activeElement instanceof HTMLElement && document.activeElement.closest('.block,.slide-heading'))document.activeElement.blur();
  setEditing(null);setEditorSize(null);setOutputSize(null);setContextMenu(null);setMenu(null);setPageMenu(null);
  setLayoutMode(value=>!value);
 }
 function requestCompact(p=page){
  if(!p?.blocks.length)return;
  cancelGesture();setMenu(null);setPageMenu(null);setContextMenu(null);
  if(document.activeElement instanceof HTMLElement)document.activeElement.blur();
  setEditing(null);setEditorSize(null);
  if(p.id!==page.id)choosePage(p.id);
  setCompactRequest({noteId:note.id,pageId:p.id});
 }
 useEffect(()=>{
  if(!compactRequest)return;
  if(compactRequest.noteId!==note.id||compactRequest.pageId!==page.id){setCompactRequest(null);return;}
  if(editing||drag||resizing)return;
  let second=0;
  const first=requestAnimationFrame(()=>{second=requestAnimationFrame(()=>{
   const heights=Object.fromEntries(page.blocks.filter(b=>!b.locked&&(b.type==='markdown'||b.type==='code')).map(b=>[b.id,contentRows(b.id)]));
   const next=compactBlocks(page.blocks,heights);
   setCompactRequest(null);
   if(next===page.blocks){showToast('当前排版已紧凑');return;}
   updateBlocks(next);showToast('已收紧当前幻灯片 · Ctrl Z 撤销');
  });});
  return()=>{cancelAnimationFrame(first);cancelAnimationFrame(second);};
 },[compactRequest,page,note.id,editing,drag,resizing]);
 useEffect(()=>{
  const key=e=>{if(e.isComposing||e.repeat||!(e.ctrlKey||e.metaKey)||!e.shiftKey||e.altKey||e.key.toLowerCase()!=='l'||e.target.closest('dialog,[role="dialog"]'))return;e.preventDefault();e.stopPropagation();requestCompact();};
  window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true);
 });
 function undo(){cancelGesture();if(!history.length)return;setFuture(f=>[snapshot(),...f]);const previous=history.at(-1);setNotes(Array.isArray(previous)?previous:previous.notes);if(!Array.isArray(previous))workspaceState.setView({folders:previous.folders});setHistory(h=>h.slice(0,-1));setSelectedFolder('');setSelected(null);showToast('已撤销');}
 function redo(){cancelGesture();if(!future.length)return;setHistory(h=>[...h,snapshot()]);const next=future[0];setNotes(Array.isArray(next)?next:next.notes);if(!Array.isArray(next))workspaceState.setView({folders:next.folders});setFuture(f=>f.slice(1));setSelectedFolder('');showToast('已重做');}
 function cancelGesture(){if(marqueeRef.current){const m=marqueeRef.current;if(m.element.hasPointerCapture?.(m.pointer))m.element.releasePointerCapture(m.pointer);marqueeRef.current=null;setMarquee(null);}clearTimeout(holdTimer.current);clearTimeout(session.current?.pressTimer);cancelAnimationFrame(session.current?.frame);session.current?.resizeFrame?.cancel();if(session.current?.element?.hasPointerCapture?.(session.current.pointer))session.current.element.releasePointerCapture(session.current.pointer);session.current=null;setDrag(null);setResizing(null);setPressing(null);}
 useEffect(()=>{const onKey=e=>{if(e.defaultPrevented)return;const input=e.target.closest('input,textarea,[contenteditable="true"],.run-output');if(e.key==='Escape'){if(session.current||marqueeRef.current){cancelGesture();showToast('已取消移动');}editSession.current=null;setEditing(null);setMenu(null);setPageMenu(null);setContextMenu(null);setSelected(null);return;}if(input||e.target.closest('dialog,[role="menu"]'))return;if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='c'&&!window.getSelection()?.toString()){e.preventDefault();copySelection();}if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='x'&&!window.getSelection()?.toString()){e.preventDefault();copySelection(true);}if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='a'){e.preventDefault();setSelection(page.blocks.map(b=>b.id));setSelectedId(page.blocks[0]?.id);}if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redo():undo();}if((e.key==='Delete'||e.key==='Backspace')&&selected){e.preventDefault();deleteSelection();}if((e.metaKey||e.ctrlKey)&&e.key==='s'){e.preventDefault();flushWorkspace().then(()=>showToast('已保存到磁盘')).catch(error=>showToast(error.message));}};window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey);});
 useEffect(()=>{const cancel=()=>cancelGesture(),up=()=>{if(session.current&&!session.current.active)cancelGesture();};window.addEventListener('blur',cancel);window.addEventListener('pointerup',up);return()=>{window.removeEventListener('blur',cancel);window.removeEventListener('pointerup',up);};},[]);
 useEffect(()=>{if(!menu&&!pageMenu&&!contextMenu)return;const click=e=>{if(!e.target.closest('[data-menu-root]')){setMenu(null);setPageMenu(null);setContextMenu(null);}};const close=()=>setContextMenu(null);window.addEventListener('pointerdown',click);window.addEventListener('resize',close);scrollRef.current?.addEventListener('scroll',close);return()=>{window.removeEventListener('pointerdown',click);window.removeEventListener('resize',close);scrollRef.current?.removeEventListener('scroll',close);};},[menu,pageMenu,contextMenu]);
 function openContext(e,b){e.preventDefault();cancelGesture();if(!selection.includes(b.id))setSelected(b.id);setMenu(null);setPageMenu(null);setContextMenu({id:b.id,x:e.clientX,y:e.clientY,deleteTable:tableDeletionAt(e.target)});}
 useEffect(()=>subscribe('kernel.output',(payload:KernelEvent)=>{if(payload.workspaceId===workspace.id)setRuns(r=>({...r,[payload.blockId]:payload.result}));}),[workspace.id]);
 useEffect(()=>{if(note===EMPTY_NOTE)return;request<Record<string,RunResult>>('kernel.outputs',{workspaceId:workspace.id,noteId:note.id}).then(outputs=>setRuns(r=>({...r,...outputs}))).catch(()=>{});},[workspace.id,note.id]);
 function stepSourceIds(block:Block):string[]{
  return Array.isArray(block.stepSources)?block.stepSources.filter((id):id is string=>typeof id==='string'):[];
 }
 function stepTarget(block:Block){
  return page.blocks.find(target=>target.type==='code'&&stepSourceIds(target).includes(block.id));
 }
 async function runBlock(block:Block,reset=false,steps=1){
  const b=stepTarget(block)??block;
  if(!b.source.trim()||runBusy.current.has(b.id))return;
  setContextMenu(null);setOutputSize(old=>old?.id===b.id?null:old);runBusy.current.add(b.id);
  const linked=stepSourceIds(b);
  setRuns(r=>({...r,[b.id]:{status:'running'}}));
  try{
   const parts=reset?[]:linked.map(id=>{
    const source=page.blocks.find(part=>part.id===id&&part.type==='code');
    if(!source)throw new Error('找不到关联的 Python 块：'+id);
    return 'exec(compile('+JSON.stringify(source.source)+', '+JSON.stringify(source.title||id)+', "exec"))';
   });
   const code=Array.isArray(b.stepSources)?['fangcun_reset = '+(reset?'True':'False'),'fangcun_steps = '+steps,...parts,b.source].join('\n'):b.source;
   await flushWorkspace();
   const result=await request<RunResult>('kernel.run',{workspaceId:workspace.id,noteId:note.id,blockId:b.id,code});
   setRuns(r=>({...r,[b.id]:result}));
  }catch(error){setRuns(r=>({...r,[b.id]:{status:'done',error:error.message}}));}
  finally{runBusy.current.delete(b.id);}
 }
 async function interruptKernel(){try{await request('kernel.interrupt',{workspaceId:workspace.id,noteId:note.id});showToast('已发送中断');}catch(error){showToast(error.message);}}
 async function restartKernel(){try{await request('kernel.restart',{workspaceId:workspace.id,noteId:note.id});showToast('Python 内核已重启，变量已清空');}catch(error){showToast(error.message);}}

 function revealSlides(){
  setNavMode('pages');
  setSidebar(true);
 }
 function navigateSlide(id){
  revealSlides();
  if(id&&id!==page.id)choosePage(id);
 }
 function stepSlide(step){
  navigateSlide(note.pages[activeIndex+step]?.id);
 }
 function selectVerticalBlock(step){
  const stage=canvasRef.current,viewport=scrollRef.current;
  if(!stage||!viewport||!page.blocks.length)return;
  const current=page.blocks.find(block=>block.id===selected);
  const ordered=[...page.blocks].sort((a,b)=>a.row-b.row||a.col-b.col);
  const element=id=>(stage as HTMLElement).querySelector<HTMLElement>(`[data-block-id="${CSS.escape(id)}"]`);
  let next:Block|undefined;
  if(!current){
   const bounds=viewport.getBoundingClientRect();
   next=ordered.find(block=>{
    const box=element(block.id)?.getBoundingClientRect();
    return box&&box.bottom>bounds.top&&box.top<bounds.bottom&&box.right>bounds.left&&box.left<bounds.right;
   })||ordered[0];
  }else{
   const origin=rect(current);
   let best=Infinity;
   for(const candidate of ordered){
    if(candidate.id===current.id)continue;
    const box=rect(candidate);
    const dx=box.x+box.width/2-origin.x-origin.width/2;
    const dy=box.y+box.height/2-origin.y-origin.height/2;
    const forward=dy*step;
    if(forward<=0)continue;
    const lateral=Math.abs(dx);
    const halfSpan=(box.width+origin.width)/2;
    const score=Math.hypot(forward,lateral)+2*Math.max(0,lateral-halfSpan);
    if(score<best){best=score;next=candidate;}
   }
  }
  if(!next)return;
  cancelGesture();
  setSelected(next.id);
  if(compactNavigation&&sidebar)setSidebar(false);
  pendingBlockFocus.current=next.id;
 }

 function leaveBlock(){
    cancelGesture();
    scrollRef.current?.focus({preventScroll:true});
    editSession.current=null;
    setEditing(null);
    setEditorSize(null);
    setOutputSize(null);
    setSelected(null);
    setContextMenu(null);
 }
 const keyboardDrag=useRef(null);
 keyboardDrag.current={start:startHoverDrag,finish:endGesture};
 useEffect(()=>{
  let cursor=null, timer, consumeClick=false;
  const clear=()=>{clearTimeout(timer);timer=undefined;};
  function move(e){
   if(e.pointerType!=='mouse')return;
   cursor={x:e.clientX,y:e.clientY,buttons:e.buttons};
   const gesture=session.current;
   if(gesture?.keyboard){gesture.clientX=e.clientX;gesture.clientY=e.clientY;}
  }
  function down(e){
   clear();consumeClick=false;
   if(!session.current?.keyboard)return;
   if(e.button!==0){cancelGesture();return;}
   e.preventDefault();e.stopPropagation();
   consumeClick=true;keyboardDrag.current.finish(e);
  }
  function click(e){
   if(!consumeClick)return;
   consumeClick=false;e.preventDefault();e.stopPropagation();
  }
  function keyDown(e){
   if(e.repeat)return;
   clear();
   if((e.key!=='Shift'&&e.key!=='Control')||!e.ctrlKey||!e.shiftKey||e.metaKey||e.altKey||e.isComposing)return;
   timer=setTimeout(()=>{if(cursor&&!cursor.buttons)keyboardDrag.current.start(cursor);},360);
  }
  function keyUp(e){
   if(e.key!=='Shift'&&e.key!=='Control')return;
   clear();
   if(session.current?.keyboard)keyboardDrag.current.finish(null);
  }
  function scrollDuringDrag(e:WheelEvent){
   const viewport=scrollRef.current;
   if(!session.current?.keyboard||!viewport)return;
   // With Ctrl + Shift, WebViews may report a vertical wheel as horizontal or use it for zoom.
   const delta=e.deltaY||e.deltaX;
   if(!delta)return;
   const unit=e.deltaMode===1?16:e.deltaMode===2?viewport.clientHeight:1;
   e.preventDefault();e.stopPropagation();
   viewport.scrollTop+=delta*unit;
  }
  function reset(){clear();cursor=null;consumeClick=false;}
  function leave(e){if(!e.relatedTarget){cursor=null;clear();}}
  window.addEventListener('wheel',scrollDuringDrag,{capture:true,passive:false});
  window.addEventListener('pointermove',move,true);
  window.addEventListener('pointerout',leave,true);
  window.addEventListener('pointerdown',down,true);
  window.addEventListener('click',click,true);
  window.addEventListener('keydown',keyDown,true);
  window.addEventListener('keyup',keyUp,true);
  window.addEventListener('blur',reset);
  return ()=>{
   reset();if(session.current?.keyboard)cancelGesture();
   window.removeEventListener('wheel',scrollDuringDrag,true);
   window.removeEventListener('pointermove',move,true);
   window.removeEventListener('pointerout',leave,true);
   window.removeEventListener('pointerdown',down,true);
   window.removeEventListener('click',click,true);
   window.removeEventListener('keydown',keyDown,true);
   window.removeEventListener('keyup',keyUp,true);
   window.removeEventListener('blur',reset);
  };
 },[workspace.id,note.id,page.id]);
 function startHoverDrag({x,y}){
  const viewport=scrollRef.current,stage=canvasRef.current;
  if(!viewport||!stage||session.current||marqueeRef.current||editing||menu||contextMenu||pageMenu)return;
  if(document.querySelector('dialog[open],[aria-modal="true"]')||
     document.activeElement?.closest('input,textarea,select,[contenteditable="true"]'))return;
  const hit=document.elementFromPoint(x,y);
  if(!viewport.contains(hit))return;
  const hovered=hit?.closest('[data-block-id]')?.getAttribute('data-block-id');
  let id=hovered||selected;
  if(!id){
   let nearest=Infinity;
   const bounds=viewport.getBoundingClientRect();
   for(const el of stage.querySelectorAll('[data-block-id]')){
    const r=el.getBoundingClientRect();
    if(r.bottom<=bounds.top||r.top>=bounds.bottom||r.right<=bounds.left||r.left>=bounds.right)continue;
    const distance=Math.hypot(Math.max(r.left-x,0,x-r.right),Math.max(r.top-y,0,y-r.bottom));
    if(distance<nearest){nearest=distance;id=el.dataset.blockId;}
   }
  }
  const block=page.blocks.find(item=>item.id===id);
  if(!block||block.locked)return;
  setSelected(id);
  const gesture={keyboard:true,id,ids:[id],offsets:{[id]:{x:0,y:0}},active:true,
   startX:x,startY:y,clientX:x,clientY:y,startScroll:viewport.scrollTop,scale,
   origin:rect(block),blocks:page.blocks,preview:page.blocks,motion:createDrag(page.blocks,id),
   behavior:preferences.dragResponse==='calm'?{dwell:700,depth:.65}:{dwell:520,depth:.55}};
  session.current=gesture;startDragLoop(gesture);
 }
 useEffect(()=>{
  function navigateByKey(e:KeyboardEvent){
   if(e.defaultPrevented||e.isComposing||!(e.target instanceof HTMLElement))return;
   const target=e.target;
   const dialog=target.closest('dialog,[role="dialog"]');
   if((dialog&&!dialog.classList.contains('editor-navigation'))||target.closest('[role="menu"]'))return;
   if(e.key==='Tab'&&e.ctrlKey&&!e.shiftKey&&!e.metaKey&&!e.altKey&&page!==EMPTY_PAGE&&
      !dialog&&!target.closest('input,textarea,select,.editor-sidebar,.app-ribbon,[role="tablist"]')){
    e.preventDefault();e.stopPropagation();if(!e.repeat)toggleLayoutMode();return;
   }
   if(e.altKey&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey&&(e.key==='['||e.code==='BracketLeft')){
    e.preventDefault();e.stopPropagation();
    if(!e.repeat&&jumpHistory.length)void returnFromReference();
    return;
   }
   if(e.key==='Escape'&&(target.closest('.block-stage .block')||selected||selection.length||editing)){
    e.preventDefault();
    e.stopPropagation();
    leaveBlock();
    return;
   }
   if(target.closest('input,textarea,select,[contenteditable="true"],.live-block-editor,.run-output'))return;
   const horizontal=e.key==='ArrowLeft'||e.key==='ArrowRight';
   if(!horizontal&&e.key!=='ArrowUp'&&e.key!=='ArrowDown')return;
   if(e.shiftKey||e.metaKey||e.ctrlKey===e.altKey)return;
   e.preventDefault();
   e.stopPropagation();
   const step=e.key==='ArrowLeft'||e.key==='ArrowUp'?-1:1;
   if(e.ctrlKey){
    if(horizontal)stepSlide(step);
    else selectVerticalBlock(step);
   }
   if(e.altKey){
    const index=openNotes.findIndex(n=>n.id===note.id);
    const next=openNotes[index+step];
    if(next)chooseNote(next);
   }
  }
  window.addEventListener('keydown',navigateByKey,true);
  return()=>window.removeEventListener('keydown',navigateByKey,true);
 });
 function choosePage(id){
  if(id&&id!==page.id)captureNavigationOrigin()();
  pendingReading.current={pageId:id,scrollTop:0,noteId:note.id,workspaceId:workspace.id};
  reading.current.remember(workspace.id,note.id,id,0);
  cancelGesture();setContextMenu(null);setPageId(id);setSelected(null);setEditing(null);setPageMenu(null);
 }
 function startMarquee(e){if(!canvasRef.current||page===EMPTY_PAGE)return;if(e.button!==0||session.current||e.target.closest('.block,.slide-heading,button,input,textarea,select,a'))return;e.preventDefault();e.currentTarget.focus();const r=canvasRef.current.getBoundingClientRect(),point={x:(e.clientX-r.left)/scale,y:(e.clientY-r.top)/scale};const base=e.ctrlKey||e.metaKey||e.shiftKey?selection:[];marqueeRef.current={pointer:e.pointerId,element:e.currentTarget,start:point,base,scale};e.currentTarget.setPointerCapture(e.pointerId);setSelectedId(null);setSelection(base);}
 function moveMarquee(e){const m=marqueeRef.current;if(!m||m.pointer!==e.pointerId)return;const r=canvasRef.current.getBoundingClientRect(),point={x:(e.clientX-r.left)/m.scale,y:(e.clientY-r.top)/m.scale};const box={x:Math.min(m.start.x,point.x),y:Math.min(m.start.y,point.y),width:Math.abs(point.x-m.start.x),height:Math.abs(point.y-m.start.y)};if(box.width+box.height<5)return;const ids=page.blocks.filter(b=>{const q=rect(b);return q.x<box.x+box.width&&q.x+q.width>box.x&&q.y<box.y+box.height&&q.y+q.height>box.y;}).map(b=>b.id);const next=[...new Set([...m.base,...ids])];setSelection(next);setSelectedId(next[0]||null);setMarquee(box);}
 function endMarquee(e){const m=marqueeRef.current;if(!m)return;moveMarquee(e);if(m.element.hasPointerCapture(m.pointer))m.element.releasePointerCapture(m.pointer);marqueeRef.current=null;setMarquee(null);}
 function duplicateSelection(){const chosen=page.blocks.filter(b=>selection.includes(b.id));if(!chosen.length)return;const top=Math.min(...chosen.map(b=>b.row)),end=Math.max(0,...page.blocks.map(b=>b.row+b.h+1));const copies=chosen.map(b=>({...b,id:uid(),row:b.row-top+end,locked:false}));updateBlocks([...page.blocks,...copies]);setSelection(copies.map(b=>b.id));setSelectedId(copies[0].id);}
 function startDragLoop(s){
  const stage=canvasRef.current.getBoundingClientRect();
  const clampFraction=value=>Math.max(0,Math.min(1,value));
  s.grab={x:clampFraction(((s.startX-stage.left)/s.scale-s.origin.x)/s.origin.width),
          y:clampFraction(((s.startY-stage.top)/s.scale-s.origin.y)/s.origin.height)};
  const frame=()=>{
   if(session.current!==s||!s.active||s.resize)return;
   const raw={x:s.origin.x+(s.clientX-s.startX)/s.scale,y:s.origin.y+(s.clientY-s.startY+scrollRef.current.scrollTop-s.startScroll)/s.scale};
   s.motion=moveIntoFreeSpace(s.motion,raw,s.ids,s.grab);s.preview=s.motion.drop;
   const {x,y,phase,layout,animate}=s.motion;
   setDrag({id:s.id,ids:s.ids,offsets:s.offsets,x,y,preview:layout,phase,animate,kind:phase==='swap'?'松手交换上下位置':phase==='swap-pending'?'停留片刻交换上下位置':phase==='blocked'?'空间不足 · 松手回到原位':phase==='fitted'?'松手按当前尺寸放置':'松手放置'});
   const bounds=scrollRef.current.getBoundingClientRect();
   if(s.clientY>bounds.bottom-42)scrollRef.current.scrollTop+=7;
   if(s.clientY<bounds.top+42)scrollRef.current.scrollTop-=7;
   s.frame=requestAnimationFrame(frame);
  };s.frame=requestAnimationFrame(frame);
 }
 function startGesture(e,b){
  suppressImageClick.current=false;
  if(e.button!==0||session.current||editing===b.id||e.target.closest('.live-block-editor,.run-output,button:not(.image-preview-trigger),textarea,input,a,[data-resize-edge]'))return;
  if(e.shiftKey||e.metaKey||e.ctrlKey){e.preventDefault();if(document.activeElement?.closest('.cm-editor'))(document.activeElement as HTMLElement).blur();setSelectedId(b.id);setSelection(ids=>ids.includes(b.id)?ids.filter(id=>id!==b.id):[...ids,b.id]);return;}
  const previewOnTap=!!e.target.closest('.image-preview-trigger');
  if(previewOnTap&&b.locked)return;
  setMenu(null);setContextMenu(null);const ids=selection.includes(b.id)?selection:[b.id];if(!selection.includes(b.id))setSelected(b.id);if(page.blocks.some(x=>ids.includes(x.id)&&x.locked)){showToast('选中项包含锁定的模块');return;}const fromEditor=!!e.target.closest('.live-block-editor');const group=ids.length>1;const motion=group?createSelectionDrag(page.blocks,ids):createDrag(page.blocks,b.id);const origin=group?motion.origin:rect(b);const offsets=Object.fromEntries(page.blocks.filter(x=>ids.includes(x.id)).map(x=>[x.id,{x:rect(x).x-origin.x,y:rect(x).y-origin.y}]));
  const s={previewOnTap,pressTimer:undefined as ReturnType<typeof setTimeout>|undefined,id:b.id,fromEditor,startX:e.clientX,startY:e.clientY,clientX:e.clientX,clientY:e.clientY,origin,ids,offsets,group,block:b,blocks:page.blocks,pointer:e.pointerId,startScroll:scrollRef.current.scrollTop,element:e.currentTarget,active:false,pointerType:e.pointerType,preview:page.blocks,scale,behavior:preferences.dragResponse==='calm'?{dwell:700,depth:.65}:{dwell:520,depth:.55},motion};
  session.current=s;if(!fromEditor&&!previewOnTap)e.currentTarget.setPointerCapture(e.pointerId);
  s.pressTimer=setTimeout(()=>{if(session.current===s)setPressing(b.id);},220);
  holdTimer.current=setTimeout(()=>{if(session.current!==s)return;s.active=true;if(s.element.isConnected)s.element.setPointerCapture(s.pointer);document.activeElement?.closest('.cm-editor')&&(document.activeElement as HTMLElement).blur();setPressing(null);window.getSelection()?.removeAllRanges();startDragLoop(s);},360);
 }
 function moveGesture(e){
  const s=session.current;if(!s||e.pointerId!==s.pointer)return;
  s.clientX=e.clientX;s.clientY=e.clientY;
  const dx=(e.clientX-s.startX)/s.scale,dy=(e.clientY-s.startY+scrollRef.current.scrollTop-s.startScroll)/s.scale;
  if(!s.active){if(Math.hypot(dx,dy)<=5)return;if(layoutMode||s.fromEditor){if(s.previewOnTap)suppressImageClick.current=true;cancelGesture();return;}clearTimeout(s.pressTimer);clearTimeout(holdTimer.current);setPressing(null);if(s.pointerType!=='mouse'){cancelGesture();return;}s.active=true;if(s.element.isConnected)s.element.setPointerCapture(s.pointer);window.getSelection()?.removeAllRanges();startDragLoop(s);}
  e.preventDefault();
  if(s.resize)s.resizeFrame.push({dx,dy});
 }
 // A layout update can release native capture during the lift. Continue the
 // same gesture across empty canvas and outside the stage until pointerup.
 useEffect(()=>{
  const outsideBlock=e=>session.current?.pointer===e.pointerId &&
   !e.composedPath().some(node=>node instanceof HTMLElement && node.hasAttribute('data-block-id'));
  const move=e=>{if(outsideBlock(e))moveGesture(e);};
  const end=e=>{if(outsideBlock(e))endGesture(e);};
  const cancel=e=>{if(outsideBlock(e))cancelGesture();};
  window.addEventListener('pointermove',move,true);
  window.addEventListener('pointerup',end,true);
  window.addEventListener('pointercancel',cancel,true);
  return ()=>{
   window.removeEventListener('pointermove',move,true);
   window.removeEventListener('pointerup',end,true);
   window.removeEventListener('pointercancel',cancel,true);
  };
 });
 function endGesture(e){
  const s=session.current;clearTimeout(holdTimer.current);clearTimeout(s?.pressTimer);setPressing(null);if(!s)return;cancelAnimationFrame(s.frame);
  if(s.previewOnTap)suppressImageClick.current=s.active||Math.hypot(e.clientX-s.startX,e.clientY-s.startY)>5;
  if(s.resize){s.resizeFrame.cancel();const dx=((e?.clientX??s.clientX??s.startX)-s.startX)/s.scale,dy=((e?.clientY??s.clientY??s.startY)-s.startY+scrollRef.current.scrollTop-s.startScroll)/s.scale;s.preview=resizeBlock(s.blocks,s.id,s.edge,dx,dy,{minRows:s.minRows,constrain:fitResize});
  }
  if(s.active&&!s.resize){
   const raw={x:s.origin.x+((e?.clientX??s.clientX)-s.startX)/s.scale,y:s.origin.y+((e?.clientY??s.clientY)-s.startY+scrollRef.current.scrollTop-s.startScroll)/s.scale};
   s.motion=moveIntoFreeSpace(s.motion,raw,s.ids,s.grab);s.preview=s.motion.drop;
  }
  if(s.element?.hasPointerCapture?.(s.pointer))s.element.releasePointerCapture(s.pointer);
  if(s.active&&JSON.stringify(s.preview)!==JSON.stringify(s.blocks))updateBlocks(s.preview);
  session.current=null;setDrag(null);setResizing(null);
 }
 function beginResize(e,b,edge){if(e.button!==0||editing||b.locked)return;e.stopPropagation();e.preventDefault();setContextMenu(null);cancelGesture();e.currentTarget.setPointerCapture(e.pointerId);session.current={id:b.id,startX:e.clientX,startY:e.clientY,block:b,blocks:page.blocks,pointer:e.pointerId,startScroll:scrollRef.current.scrollTop,element:e.currentTarget,active:true,resize:true,edge,minRows:!b.fixedFrame&&(b.type==='markdown'||b.type==='code')?(width=>contentRows(b.id,width)):undefined,preview:page.blocks,scale};const s=session.current;s.resizeFrame=resizeFrame(({dx,dy})=>{if(session.current!==s)return;const next=resizeBlock(s.blocks,s.id,s.edge,dx,dy,{snap:false,minRows:s.minRows,constrain:fitResize});if(next.every((b,i)=>['col','row','w','h'].every(k=>b[k]===s.preview[i][k])))return;s.preview=next;setResizing({id:s.id,preview:next});});setResizing({id:b.id,preview:page.blocks});setSelected(b.id);}
 function setCodeView(b,outputOnly){
  cancelGesture();setContextMenu(null);
  if(editing===b.id){(document.activeElement as HTMLElement)?.blur?.();saveEdit();}
  setEditorSize(null);setOutputSize(null);
  updateBlocks(page.blocks.map(x=>x.id===b.id?{...x,outputOnly}:x));
 }
 function startEdit(b){if(layoutMode)return;if(b.type==='code'&&b.outputOnly)setCodeView(b,false);setContextMenu(null);editSession.current=b.id;if(b.type==='image'){setSelected(b.id);setImageDialog({replaceId:b.id});return;}setEditing(b.id);setEditValue(b.source);setMenu(null);}
 function contentRows(id,width?:number){
  const block=canvasRef.current?.querySelector(`[data-block-id="${CSS.escape(id)}"]`);
  const node=block?.querySelector(':scope > .code-content,:scope > .markdown-content');
  if(!node)return undefined;
  // Measure wrapping at the proposed width before resolving grid collisions.
  const previousWidth=node.style.width;
  if(width!==undefined)node.style.width=width+'px';
  const style=getComputedStyle(node);
  let height=parseFloat(style.paddingTop)+parseFloat(style.paddingBottom);
  for(const child of node.children){const css=getComputedStyle(child);if(css.display==='none')continue;height+=child.offsetHeight+parseFloat(css.marginTop||'0')+parseFloat(css.marginBottom||'0');}
  if(width!==undefined)node.style.width=previousWidth;
  return Math.ceil((height+2)/ROW_HEIGHT);
 }
 function expandOutput(id,open){
  if(!open){setOutputSize(old=>old?.id===id?null:old);return;}
  const h=contentRows(id);if(h)setOutputSize({id,pageId:page.id,h});
 }
 function measureEditor(id){
  if(page.blocks.find(b=>b.id===id)?.fixedFrame || session.current?.active||(outputSize?.id===id&&outputSize.pageId===page.id))return;
  const editor=canvasRef.current?.querySelector(`[data-block-id="${CSS.escape(id)}"] .live-block-editor`);
  const h=contentRows(id);if(h===undefined)return;
  if(editing===id||editor?.contains(document.activeElement)){
   setEditorSize(old=>old?.id===id&&old.pageId===page.id&&old.h===h?old:{id,pageId:page.id,h});return;
  }
  const block=page.blocks.find(b=>b.id===id);if(!block||h<=block.h)return;
  // Only normal, unfocused content growth is persisted. Live source/preview
  // height never enters the saved grid, so all displaced neighbors return.
  setNotes(ns=>ns.map(n=>n.id===note.id?{...n,pages:n.pages.map(p=>{if(p.id!==page.id)return p;const blocks=editorPreviewLayout(p.blocks,id,h);return blocks===p.blocks?p:{...p,blocks};})}:n));
 }

 function focusEditor(b){if(editing!==b.id)setEditorSize(null);if(editSession.current!==b.id||!editorHistory.current){editorHistory.current={id:b.id,before:snapshot(),source:b.source};editSession.current=b.id;}setEditing(b.id);setEditValue(b.source);setSelected(b.id);}
 function changeEditor(b,source){if(!editorHistory.current)focusEditor(b);setEditValue(source);setNotes(ns=>ns.map(n=>n.id===note.id?{...n,pages:n.pages.map(p=>p.id===page.id?{...p,blocks:p.blocks.map(x=>x.id===b.id?{...x,source}:x)}:p)}:n));}
 function saveEdit(){setEditorSize(null);const item=editorHistory.current;editorHistory.current=null;editSession.current=null;if(item){const current=page.blocks.find(b=>b.id===item.id);if(current&&current.source!==item.source){setHistory(h=>[...h.slice(-39),item.before]);setFuture([]);}}setEditing(null);}

 function addBlock(type){setMenu(null);setContextMenu(null);if(type==='image'){setImageDialog({replaceId:null});return;}const row=Math.max(0,...page.blocks.map(b=>b.row+b.h+1));const b=newBlock(type,0,row);updateBlocks([...page.blocks,b]);setSelected(b.id);if(!layoutMode){editSession.current=b.id;setEditing(b.id);setEditValue(b.source);}setTimeout(()=>scrollRef.current?.scrollTo({top:scrollRef.current.scrollHeight,behavior:reduced?'instant':'smooth'}),70);}
 function duplicateBlock(id){setContextMenu(null);const b=page.blocks.find(b=>b.id===id);const copy={...b,id:uid(),row:Math.max(0,...page.blocks.map(b=>b.row+b.h+1))};updateBlocks([...page.blocks,copy]);setSelected(copy.id);setMenu(null);showToast('已复制块');}
 function deleteBlock(id){setContextMenu(null);updateBlocks(page.blocks.filter(b=>b.id!==id));setSelected(null);setEditing(null);setMenu(null);showToast('已删除，可撤销');}
 function addPage(){const p={id:uid(),title:'未命名幻灯片',blocks:[]};record(notes.map(n=>n.id===note.id?{...n,pages:[...n.pages,p]}:n));choosePage(p.id);showToast('已新建幻灯片');}
 function duplicatePage(p){const clone={...p,id:uid(),title:p.title+' 副本',blocks:p.blocks.map(b=>({...b,id:uid()}))};const pages=[...note.pages];pages.splice(pages.findIndex(x=>x.id===p.id)+1,0,clone);record(notes.map(n=>n.id===note.id?{...n,pages}:n));choosePage(clone.id);}
 function deletePage(p){record(notes.map(n=>n.id===note.id?{...n,pages:n.pages.filter(x=>x.id!==p.id)}:n));if(p.id===page.id)choosePage(note.pages.find(x=>x.id!==p.id)?.id);setPageMenu(null);showToast('已删除幻灯片，可撤销');}
 function movePage(p,delta){const pages=[...note.pages];const i=pages.findIndex(x=>x.id===p.id),j=i+delta;if(j<0||j>=pages.length)return;[pages[i],pages[j]]=[pages[j],pages[i]];record(notes.map(n=>n.id===note.id?{...n,pages}:n));setPageMenu(null);}
 async function exportNote(){
  try{
   const portable=structuredClone(note);
   const embedded=new Map<string,Promise<string>>();
   function embedImage(source:string){
    if(source.startsWith('data:'))return Promise.resolve(source);
    if(!embedded.has(source))embedded.set(source,(async()=>{
     const response=await fetch(source);
     if(!response.ok)throw new Error('图片读取失败');
     const blob=await response.blob();
     return new Promise<string>((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(String(reader.result));
      reader.onerror=reject;
      reader.readAsDataURL(blob);
     });
    })());
    return embedded.get(source)!;
   }
   const inlineImage=/(!\[(?:\\.|[^\]\\\r\n])*\]\()(\/api\/assets\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[a-f0-9]{24}\.(?:png|jpe?g|gif|webp))(?=\))/g;
   for(const page of portable.pages)for(const block of page.blocks){
    if(block.type==='image'){
     block.source=await embedImage(block.source);
     if(typeof block.displaySource==='string')block.displaySource=await embedImage(block.displaySource);
    }else if(block.type==='markdown'){
     const urls=new Map(await Promise.all(Array.from(block.source.matchAll(inlineImage),async match=>
      [match[2],await embedImage(match[2])] as const)));
     block.source=block.source.replace(inlineImage,(_match,prefix,url)=>prefix+urls.get(url));
    }
   }
   const blob=new Blob([JSON.stringify({version:1,...portable},null,2)],{type:'application/json'});
   const url=URL.createObjectURL(blob);
   const a=document.createElement('a');a.href=url;a.download=note.title+'.fangcun.json';a.click();
   setTimeout(()=>URL.revokeObjectURL(url),1000);setMenu(null);showToast('已导出笔记与图片');
  }catch{showToast('导出失败，请检查图片是否可读取');}
 }
 async function importNote(e){
  const file=e.target.files?.[0];if(!file)return;
  let imported:Note;
  try{const text=await file.text();imported=/\.md$/i.test(file.name)?{...blankNote(file.name.replace(/\.md$/i,'')),pages:[{id:uid(),title:'第一页',blocks:[{...newBlock('markdown'),source:text}]}]}:importNoteData(JSON.parse(text));}
  catch{showToast('无法导入，请选择 Markdown 或方寸文件');e.target.value='';return;}
  e.target.value='';const originalTitle=imported.title;imported.title=uniqueImportTitle(originalTitle,notes);
  record([...notes,imported]);setNoteId(imported.id);choosePage(imported.pages[0]?.id);setMenu(null);
  try{await flushWorkspace();showToast(imported.title===originalTitle?'已导入笔记':`已导入为「${imported.title}」`);}
  catch{showToast('导入尚未保存到磁盘，内容已保留为恢复草稿。请检查本地服务后重试保存。',8000);}
 }
 const imageContext = useRef({workspace, note, page, updateBlocks, pasteBlocks, hasBlockClipboard: clipboard.length > 0});
 useLayoutEffect(() => {
  imageContext.current = {workspace, note, page, updateBlocks, pasteBlocks, hasBlockClipboard: clipboard.length > 0};
 });
 const readingClipboardImage = useRef(false);

 async function saveImageBlock(target, data, replaceId?: string) {
  const isCurrentPage = () => {
   const current = imageContext.current;
   return current.workspace.id === target.workspace.id && current.note.id === target.note.id &&
    current.page.id === target.page.id;
  };
  if (!isCurrentPage()) return false;
  await flushWorkspace();
  if (!isCurrentPage()) return false;
  const source = await uploadImage(target.workspace.id, target.note.id, data.source);
  if (!isCurrentPage()) return false;
  const current = imageContext.current;
  const {width, height, ...fields} = data;
  const image = {...fields, source, displaySource: undefined};
  if (replaceId) {
   if (!current.page.blocks.some(block => block.id === replaceId)) return false;
   current.updateBlocks(current.page.blocks.map(block => block.id === replaceId ? {...block, ...image} : block));
  } else {
   const row = Math.ceil(Math.max(0, ...current.page.blocks.map(block => block.row + block.h + 1)));
   const w = 15;
   const h = Math.max(1, rect({col:0,row:0,w,h:1}).width * height / width / ROW_HEIGHT);
   const block = {id:uid(), type:'image' as const, ...image, col:0, row, w, h};
   current.updateBlocks([...current.page.blocks, block]);
   setSelected(block.id);
   pendingBlockFocus.current = block.id;
  }
  showToast(replaceId ? '已替换图片' : '已插入图片');
  return true;
 }

 async function saveMarkdownImage(file) {
  const target=imageContext.current;
  const stillEditingPage=()=> {
   const current=imageContext.current;
   return current.workspace.id===target.workspace.id && current.note.id===target.note.id && current.page.id===target.page.id;
  };
  const picture=await prepareImageFile(file);
  try{
   if(!stillEditingPage())return;
   await flushWorkspace();
   if(!stillEditingPage())return;
   return await uploadImage(target.workspace.id,target.note.id,picture.url);
  }finally{URL.revokeObjectURL(picture.url);}
 }

 async function insertImage(data) {
  if (await saveImageBlock(imageContext.current, data, imageDialog?.replaceId)) setImageDialog(null);
 }

 useEffect(() => {
  let blockPasteFallback;
  function canPaste(target) {
   return page !== EMPTY_PAGE && !imageDialog && !document.querySelector('dialog[open]') &&
    !(target instanceof Element && target.closest('input,textarea,select,[contenteditable="true"],.run-output,[role="menu"],.editor-sidebar,.app-ribbon'));
  }
  async function pasteImage(loadFile) {
   if (readingClipboardImage.current) return;
   readingClipboardImage.current = true;
   const target = imageContext.current;
   let picture;
   try {
    const file = await loadFile();
    const current = imageContext.current;
    if (current.workspace.id !== target.workspace.id || current.note.id !== target.note.id || current.page.id !== target.page.id) return;
    if (!file) {
     current.pasteBlocks();
     return;
    }
    picture = await prepareImageFile(file);
    await saveImageBlock(target, {source:picture.url,width:picture.width,height:picture.height,title:picture.name,showCaption:false});
   } catch (error) {
    showToast(typeof error === 'string' ? error : error?.message || '无法粘贴图片');
   } finally {
    if (picture) URL.revokeObjectURL(picture.url);
    readingClipboardImage.current = false;
   }
  }
  function onPaste(event) {
   clearTimeout(blockPasteFallback);
   if (event.defaultPrevented || !canPaste(event.target)) return;
   const file = clipboardImageFile(event.clipboardData);
   event.preventDefault();
   void pasteImage(() => file);
  }
  function onKeyDown(event) {
   if (event.defaultPrevented || event.key.toLowerCase() !== 'v' ||
       !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || !canPaste(event.target)) return;
   if (usesNativeImageClipboard()) {
    event.preventDefault();
    if (!event.repeat) void pasteImage(readNativeClipboardImage);
    return;
   }
   if (event.repeat || !imageContext.current.hasBlockClipboard) return;
   // Give the system paste event first chance to supply an image.
   clearTimeout(blockPasteFallback);
   blockPasteFallback = setTimeout(() => {
    if (canPaste(document.activeElement)) imageContext.current.pasteBlocks();
   }, 100);
  }
  window.addEventListener('paste', onPaste);
  window.addEventListener('keydown', onKeyDown);
  return () => {
   clearTimeout(blockPasteFallback);
   window.removeEventListener('paste', onPaste);
   window.removeEventListener('keydown', onKeyDown);
  };
 }, [workspace.id, note.id, page.id, imageDialog]);
 function focusCaption(b){captionHistory.current={before:snapshot(),block:{...b}};setEditing(b.id);setSelected(b.id);}
 function changeCaption(id,patch){setNotes(ns=>ns.map(n=>n.id===note.id?{...n,pages:n.pages.map(p=>p.id===page.id?{...p,blocks:p.blocks.map(b=>b.id===id?{...b,...patch,...('title' in patch?{imageName:undefined}:{})}:b)}:p)}:n));}
 function saveCaption(){const item=captionHistory.current;captionHistory.current=null;if(item&&JSON.stringify(page.blocks.find(b=>b.id===item.block.id))!==JSON.stringify(item.block)){setHistory(h=>[...h.slice(-39),item.before]);setFuture([]);}setEditing(null);}
 function editCaption(b){if(b.showCaption===false)updateBlocks(page.blocks.map(x=>x.id===b.id?{...x,showCaption:true}:x));setTimeout(()=>canvasRef.current?.querySelector(`[data-block-id="${CSS.escape(b.id)}"] .figure-description`)?.focus(),0);}

 function onBlockKey(e,b){
  if(b.type==='image'&&e.key==='F2'&&!e.target.closest('input,textarea')){e.preventDefault();renameImage(b);return;}
  if(e.target!==e.currentTarget)return;
  if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){
   const r=e.currentTarget.getBoundingClientRect();
   openContext({preventDefault:()=>e.preventDefault(),clientX:r.x+r.width/2,clientY:r.y+24},b);
  }
  if(e.key==='Enter'){e.preventDefault();if(b.type==='image'&&!layoutMode)setPreviewImage(b);else startEdit(b);}
 }
 function chooseNote(n){if(n.id!==note.id)captureNavigationOrigin()();setPageId(reading.current.get(workspace.id,n).pageId);cancelGesture();setContextMenu(null);setSelected(null);setEditing(null);setPageMenu(null);setNoteId(n.id);}
 function askName(title,value,apply){setNameDialog({title,value,onSubmit:name=>{apply(name);setNameDialog(null);}});}
 function addNote(){askName('新建笔记','',title=>{const n={...blankNote(title),path:(selectedFolder?selectedFolder+'/':'')+title.replace(/[\\/]/g,'_')+'.fangcun.json'};record([...notes,n]);chooseNote(n);setNavMode('files');});}
 function selectFile(n,e,visibleOrder){setSelected(null);const order=visibleOrder||notes.map(x=>x.id),base=fileSelection.length?fileSelection:(note!==EMPTY_NOTE?[note.id]:[]);if(e?.shiftKey&&fileAnchor.current&&order.includes(fileAnchor.current)){const a=order.indexOf(fileAnchor.current),b=order.indexOf(n.id);setFileSelection(order.slice(Math.min(a,b),Math.max(a,b)+1));}else if(e?.ctrlKey||e?.metaKey){setFileSelection(base.includes(n.id)?base.filter(id=>id!==n.id):[...base,n.id]);fileAnchor.current=n.id;}else{setFileSelection([n.id]);fileAnchor.current=n.id;setSelectedFolder(n.path?.split('/').slice(0,-1).join('/')||'');chooseNote(n);}}
 function selectFolder(path){setSelectedFolder(path);setFileSelection([]);setSelected(null);}
 function deleteNotes(ids,folder?:string){const next=notes.filter(n=>!ids.includes(n.id)),folders=folder?(workspace.folders||[]).filter(p=>p!==folder&&!p.startsWith(folder+'/')):(workspace.folders||[]);record(next,{folders});setFileSelection([]);setSelectedFolder('');if(ids.includes(note.id)){if(next.length)chooseNote(next[0]);else{cancelGesture();setSelected(null);setEditing(null);workspaceState.setView({activeNoteId:null,openNoteIds:[]});}}showToast('已删除，可撤销');}
 function requestDeleteNotes(n){const ids=fileSelection.includes(n.id)?fileSelection:[n.id];setDeleteDialog({title:ids.length>1?'删除这些笔记？':'删除笔记？',description:ids.length>1?`将从工作区移除选中的 ${ids.length} 篇笔记。`:`将从工作区移除“${n.title}”。`,onConfirm:()=>deleteNotes(ids)});}
 function renameFolder(path){askName('重命名文件夹',path.split('/').at(-1),name=>{
  if(/[\\/]/.test(name)||name.startsWith('.')){showToast('文件夹名称不能包含斜线或以点开头');return;}
  const parent=path.split('/').slice(0,-1).join('/'),next=(parent?parent+'/':'')+name;
  if(next===path)return;
  const folders=workspace.folders||[];
  if(folders.includes(next)||notes.some(n=>n.path?.startsWith(next+'/'))){showToast('这个文件夹已存在');return;}
  const replace=value=>value===path?next:value?.startsWith(path+'/')?next+value.slice(path.length):value;
  record(notes.map(n=>({...n,path:replace(n.path)})),{folders:folders.map(replace)});
  setSelectedFolder(replace(selectedFolder));showToast('文件夹已重命名，可撤销');
 });}
 function requestDeleteFolder(path){const ids=notes.filter(n=>n.path?.startsWith(path+'/')).map(n=>n.id);setDeleteDialog({title:'删除文件夹？',description:`将移除“${path}”以及其中的 ${ids.length} 篇笔记。`,onConfirm:()=>deleteNotes(ids,path)});}
 function moveNote(id,folder,beforeId){const ids=fileSelection.includes(id)?fileSelection:[id],moving=notes.filter(n=>ids.includes(n.id));const paths=moving.map(n=>(folder?folder+'/':'')+(n.path||n.title+'.fangcun.json').split('/').at(-1));if(new Set(paths).size!==paths.length||notes.some(n=>!ids.includes(n.id)&&paths.includes(n.path))){showToast('目标文件夹中已有同名笔记');return;}let next=notes.map(n=>ids.includes(n.id)?{...n,path:paths[moving.findIndex(x=>x.id===n.id)]}:n);if(beforeId&&!ids.includes(beforeId)){const items=next.filter(n=>ids.includes(n.id));next=next.filter(n=>!ids.includes(n.id));next.splice(Math.max(0,next.findIndex(n=>n.id===beforeId)),0,...items);}if(JSON.stringify(next)===JSON.stringify(notes))return;record(next);setFileSelection(ids);setSelectedFolder(folder);showToast(folder?'已移入 '+folder:'已移到工作区根目录');}
 function addFolder(){askName('新建文件夹','',name=>{if(/[\\/]/.test(name)||name==='.'||name==='..'){showToast('文件夹名称不能包含斜线');return;}const path=(selectedFolder?selectedFolder+'/':'')+name;const folders=workspace.folders||[];if(folders.includes(path)||notes.some(n=>n.path?.startsWith(path+'/'))){showToast('这个文件夹已存在');return;}record(notes,{folders:[...folders,path]});setSelectedFolder(path);showToast('已新建文件夹，可撤销');});}
 function renameNote(){askName('重命名笔记',note.title,title=>record(notes.map(n=>n.id===note.id?{...n,title}:n)));}
 function renamePage(p){askName('重命名幻灯片',p.title,title=>record(notes.map(n=>n.id===note.id?{...n,pages:n.pages.map(x=>x.id===p.id?{...x,title}:x)}:n)));}
 function reorderPage(id,index){const pages=[...note.pages],from=pages.findIndex(p=>p.id===id);if(from<0||from===index)return;const [p]=pages.splice(from,1);pages.splice(index,0,p);record(notes.map(n=>n.id===note.id?{...n,pages}:n));}
 function copySelection(cut=false){const items=page.blocks.filter(b=>selection.includes(b.id)||(!selection.length&&b.id===selected));if(!items.length)return;setClipboard(items.map(b=>({...b})));if(cut){updateBlocks(page.blocks.filter(b=>!items.some(x=>x.id===b.id)));setSelected(null);}showToast(cut?'已剪切模块':'已复制模块，可粘贴到其他页面');}
 function pasteBlocks(){if(!clipboard.length)return;const start=Math.max(0,...page.blocks.map(b=>b.row+b.h+1)),offset=Math.min(...clipboard.map(b=>b.row));const copies=clipboard.map(b=>({...b,id:uid(),row:b.row-offset+start,locked:false}));updateBlocks([...page.blocks,...copies]);setSelection(copies.map(b=>b.id));setSelectedId(copies[0].id);showToast('已粘贴模块');}
 function deleteSelection(){const ids=selection.length?selection:[selected];updateBlocks(page.blocks.filter(b=>!ids.includes(b.id)));setSelected(null);showToast('已删除，可撤销');}
 function lockBlock(b){updateBlocks(page.blocks.map(x=>x.id===b.id?{...x,locked:!x.locked}:x));showToast(b.locked?'已解锁位置':'已锁定位置');}
 function arrange(kind){
  const chosen=page.blocks.filter(b=>selection.includes(b.id));if(chosen.length<2)return;
  if(chosen.some(b=>b.locked)){showToast('请先解锁选中的模块');return;}
  const left=Math.min(...chosen.map(b=>b.col)),right=Math.max(...chosen.map(b=>b.col+b.w)),width=Math.max(...chosen.map(b=>b.w));
  let blocks=page.blocks;
  for(const b of [...chosen].sort((a,b)=>a.row-b.row)){
   const col=kind==='left'?left:kind==='right'?right-b.w:b.col;
   const w=kind==='width'?Math.min(width,24-col):b.w;
   const result=placeBlock(blocks.map(x=>x.id===b.id?{...x,w}:x),b.id,col,b.row);
   if(result.kind==='位置已锁定'){showToast('附近有锁定的模块，无法排列');return;}blocks=result.blocks;
  }
  if(kind==='space'){
   const sorted=blocks.filter(b=>selection.includes(b.id)).sort((a,b)=>a.row-b.row);let row=sorted[0].row;
   for(const b of sorted){const result=placeBlock(blocks,b.id,b.col,row);if(result.kind==='位置已锁定'){showToast('附近有锁定的模块，无法排列');return;}blocks=result.blocks;row+=b.h+1;}
  }
  updateBlocks(blocks);showToast('已整理选中的模块');
 }
 async function exportDocument(type,p=page){
  if(exporting)return;setExporting(true);setExportPages(type==='pdf'?note.pages:[p]);setMenu(null);showToast('正在准备导出…');
  try{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));await document.fonts.ready;const {exportRendered}=await import('./export.js');const result=await exportRendered([...exportRef.current.children],type,type==='pdf'?note.title:p.title);if(downloadRef.current?.startsWith('blob:'))URL.revokeObjectURL(downloadRef.current);downloadRef.current=result.url;showToast(<span>{type==='pdf'?'已导出 PDF':'已导出页面图片'}<a className="download-again" href={result.url} download={result.filename}>再次下载</a></span>,12000);}catch(error){showToast('导出失败，请稍后重试');console.error('Export failed',error);}finally{setExporting(false);setExportPages([]);}
 }
 function copySlide(p=page){setSlideClipboard(structuredClone(p));showToast('已复制幻灯片');}
 function pasteSlide(after=page){if(!slideClipboard||note===EMPTY_NOTE)return;const clone={...slideClipboard,id:uid(),title:slideClipboard.title+' 副本',blocks:slideClipboard.blocks.map(b=>({...b,id:uid()}))};const pages=[...note.pages];pages.splice(Math.max(0,pages.findIndex(x=>x.id===after?.id)+1),0,clone);record(notes.map(n=>n.id===note.id?{...n,pages}:n));choosePage(clone.id);showToast('已粘贴幻灯片');}
 const pageActions=p=>[
  {label:'新建幻灯片',icon:Plus,disabled:note===EMPTY_NOTE,action:()=>{const np={id:uid(),title:'未命名幻灯片',blocks:[]};const pages=[...note.pages];pages.splice(Math.max(0,pages.findIndex(x=>x.id===p?.id)+1),0,np);record(notes.map(n=>n.id===note.id?{...n,pages}:n));choosePage(np.id);}},
  {label:'复制幻灯片',icon:Copy,disabled:!p,shortcut:'Ctrl C',action:()=>copySlide(p)},
  {label:'粘贴幻灯片',icon:Clipboard,disabled:!slideClipboard||note===EMPTY_NOTE,shortcut:'Ctrl V',action:()=>pasteSlide(p)},
  {label:'创建副本',disabled:!p,action:()=>duplicatePage(p)},
  {label:'紧凑排版',shortcut:'Ctrl Shift L',disabled:!p?.blocks.length,action:()=>requestCompact(p)},
  {label:'重命名幻灯片',icon:PencilSimple,disabled:!p||layoutMode,action:()=>renamePage(p)},
  {separator:true},{label:'上移',disabled:!p||note.pages[0]?.id===p.id,action:()=>movePage(p,-1)},{label:'下移',disabled:!p||note.pages.at(-1)?.id===p.id,action:()=>movePage(p,1)},
  {separator:true},{label:'导出幻灯片图片',icon:DownloadSimple,disabled:exporting||!p,action:()=>exportDocument('png',p)},{label:'删除幻灯片',icon:Trash,danger:true,disabled:!p,action:()=>deletePage(p)}];
 const noteActions=n=>{const ids=fileSelection.includes(n.id)?fileSelection:[n.id];return [{label:'打开笔记',icon:FileText,disabled:ids.length>1,action:()=>chooseNote(n)},{label:'重命名笔记',icon:PencilSimple,disabled:ids.length>1,action:()=>askName('重命名笔记',n.title,title=>record(notes.map(x=>x.id===n.id?{...x,title}:x)))},{label:'创建副本',icon:Copy,action:()=>{const copies=notes.filter(x=>ids.includes(x.id)).map(x=>{const copy=importNoteData(x);copy.title+=' 副本';copy.path=(x.path?.split('/').slice(0,-1).join('/')||'')+(x.path?.includes('/')?'/':'')+copy.title+'.fangcun.json';return copy;});record([...notes,...copies]);setFileSelection(copies.map(x=>x.id));if(copies.length)chooseNote(copies[0]);}},{separator:true},{label:ids.length>1?`删除 ${ids.length} 篇笔记`:'删除笔记',icon:Trash,danger:true,shortcut:'Delete',action:()=>requestDeleteNotes(n)}];};
 const insertActions=[{label:'文本',icon:TextT,action:()=>addBlock('markdown')},{label:'代码',icon:Code,action:()=>addBlock('code')},{label:'图片',icon:ImageIcon,action:()=>addBlock('image')}];
 const blankActions=[...insertActions,{separator:true},{label:'紧凑排版',shortcut:'Ctrl Shift L',disabled:!page.blocks.length,action:()=>requestCompact()},{label:'粘贴模块',icon:Clipboard,disabled:!clipboard.length,action:pasteBlocks},{label:'全选模块',shortcut:'Ctrl A',action:()=>{setSelection(page.blocks.map(b=>b.id));setSelectedId(page.blocks[0]?.id);}}];
 const blockActions=b=>b&&selection.length>1&&selection.includes(b.id)?[{label:`复制 ${selection.length} 个模块`,icon:Copy,action:()=>copySelection()},{label:'剪切模块',icon:Scissors,action:()=>copySelection(true)},{label:'创建副本',icon:Copy,action:duplicateSelection},{separator:true},{label:'左对齐',action:()=>arrange('left')},{label:'右对齐',action:()=>arrange('right')},{label:'统一宽度',action:()=>arrange('width')},{label:'收紧纵向间距',action:()=>arrange('space')},{separator:true},{label:`删除 ${selection.length} 个模块`,icon:Trash,danger:true,shortcut:'Delete',action:deleteSelection}]:b?[
  ...(!layoutMode&&b.type==='code'?[{label:'运行代码',icon:Play,disabled:runs[b.id]?.status==='running',action:()=>runBlock(b)},{label:'运行并只看结果',icon:Play,disabled:!b.source.trim()||runs[b.id]?.status==='running',action:()=>{setCodeView(b,true);runBlock(b);}},{label:b.outputOnly?'显示代码':'只看运行结果',icon:Code,disabled:!b.outputOnly&&!runs[b.id],action:()=>setCodeView(b,!b.outputOnly)},{label:'中断运行',icon:Stop,action:interruptKernel},{label:'重启 Python（清空变量）',action:restartKernel}]:[]),
  ...(!layoutMode?[{label:b.type==='image'?'替换图片':'编辑内容',icon:PencilSimple,shortcut:'Enter',action:()=>startEdit(b)}]:[]),
  ...(b.type==='image'?[{label:'复制引用链接',icon:Copy,action:()=>copyImageReference(b)},{label:'重命名图片',icon:PencilSimple,shortcut:'F2',action:()=>renameImage(b)}]:[]),
  ...(!layoutMode&&b.type==='image'?[{label:'编辑图片说明',icon:PencilSimple,action:()=>editCaption(b)},{label:b.showCaption===false?'显示图片说明':'隐藏图片说明',action:()=>updateBlocks(page.blocks.map(x=>x.id===b.id?{...x,showCaption:x.showCaption===false}:x))}]:[]),
  {label:'剪切模块',icon:Scissors,action:()=>{setClipboard([{...b}]);deleteBlock(b.id);showToast('已剪切模块');}},
  {label:'复制模块',icon:Copy,action:()=>{setClipboard([{...b}]);showToast('已复制模块');}},{label:'创建副本',action:()=>duplicateBlock(b.id)},
  {label:b.locked?'解锁位置':'锁定位置',icon:b.locked?LockSimpleOpen:LockSimple,action:()=>lockBlock(b)},
  {separator:true},{label:'删除模块',icon:Trash,danger:true,shortcut:'Delete',action:()=>deleteBlock(b.id)}]:[];
 const noteMenuActions=note!==EMPTY_NOTE?[{label:'重命名笔记',icon:PencilSimple,action:renameNote},{label:'新建笔记',icon:Plus,action:addNote},{id:'import',label:'导入笔记…',icon:UploadSimple,action:()=>importRef.current.click()},{separator:true},{id:'native',label:'导出方寸文件',icon:DownloadSimple,action:exportNote},{id:'pdf',label:'导出整本 PDF',disabled:exporting||!note.pages.length,action:()=>exportDocument('pdf')},{id:'image',label:'导出当前幻灯片图片',disabled:exporting||!note.pages.length,action:()=>exportDocument('png')}]:[{label:'新建笔记',icon:Plus,action:addNote},{id:'import',label:'导入笔记…',icon:UploadSimple,action:()=>importRef.current.click()}];
 const renderMenu=()=> <motion.div className="popup add-menu" initial={{opacity:0,y:-5,scale:.97}} animate={{opacity:1,y:0,scale:1}} transition={{duration:.13}} role="menu"><button role="menuitem" onClick={()=>addBlock('markdown')}><TextT size={19}/><span>文本</span><small>Markdown · 公式</small></button><button role="menuitem" onClick={()=>addBlock('code')}><Code size={19}/><span>代码</span><small>Python</small></button><button role="menuitem" onClick={()=>addBlock('image')}><ImageIcon size={19}/><span>图片</span><small>粘贴 / 拖入</small></button></motion.div>;
 return <div className={`app ${drag?'is-dragging':''} ${layoutMode?'is-layout-mode':''}`}>
  {previewImage&&<dialog className="image-viewer" ref={imageViewer} aria-label="图片大图" onClose={()=>setPreviewImage(null)} onKeyDown={e=>e.stopPropagation()} onClick={e=>{if(e.target===e.currentTarget)imageViewer.current.close();}}>
   <button type="button" aria-label="关闭大图" autoFocus onClick={()=>imageViewer.current.close()}>×</button>
   <img src={previewImage.displaySource||previewImage.source} alt={previewImage.title||previewImage.imageName||'笔记中的图片'}/>
  </dialog>}
  <div className="app-shell"><EditorNavigation compact={compactNavigation} open={sidebar} mode={navMode} onClose={()=>setSidebar(false)}><EditorRibbon sidebar={sidebar} onSidebar={()=>setSidebar(v=>!v)} mode={navMode} onMode={mode=>{setSidebar(true);setNavMode(mode);}} onAddNote={addNote} onWorkspace={()=>setWorkspaceOpen(true)} onUndo={undo} onRedo={redo} canUndo={history.length>0} canRedo={future.length>0} onSettings={()=>setSettingsOpen(true)} onCourseSync={openCourseSync}/>
   <EditorSidebar open={sidebar} inspector={sidebar&&['variables','packages'].includes(navMode)?<PythonInspector mode={navMode} workspaceId={workspace.id} noteId={note.id} noteTitle={note.title}/>:null} mode={navMode} onSelectView={view=>{if(view===navMode){setSidebar(false);}else{setNavMode(view);}}} note={note} notes={notes} pageId={page.id} workspace={workspace} Preview={PagePreview} runResults={runs} onSelectPage={navigateSlide} onSelectNote={(n,e,order)=>{selectFile(n,e,order);if(compactNavigation&&!e?.ctrlKey&&!e?.metaKey&&!e?.shiftKey)setSidebar(false);}} onAddPage={notes.length?addPage:addNote} onAddNote={addNote} onRenamePage={renamePage} onCopyPage={copySlide} onPastePage={pasteSlide} onDeletePage={deletePage} onReorderPage={reorderPage} pageActions={pageActions} noteActions={noteActions} onWorkspace={()=>setWorkspaceOpen(true)} folders={workspace.folders||[]} selectedFolder={selectedFolder} onFolder={selectFolder} fileSelection={fileSelection} onFileContext={n=>{if(!fileSelection.includes(n.id))setFileSelection([n.id]);}} onDeleteNote={requestDeleteNotes} onDeleteFolder={requestDeleteFolder} onRenameFolder={renameFolder} onAddFolder={addFolder} onMoveNote={moveNote} width={sidebarWidth} onWidth={setSidebarWidth} onWidthCommit={width=>workspaceState.setView({sidebarWidth:width})}/></EditorNavigation>
   <div className="editor-main" inert={compactNavigation&&sidebar}><EditorHeader note={note} openNotes={openNotes} onSelect={chooseNote} onClose={closeNoteTab} onAddNote={addNote} saveState={saveState} actions={noteMenuActions} layoutMode={layoutMode} onLayoutMode={page!==EMPTY_PAGE?toggleLayoutMode:null}/><div className="workspace">
    <button type="button" className="jump-back-button" aria-label="返回跳转前的位置" aria-keyshortcuts="Alt+["
     title={jumpHistory.length?`回退 · Alt + [（剩余 ${jumpHistory.length} 步）`:'回退 · Alt + [（暂无跳转记录）'}
     disabled={!jumpHistory.length} onClick={returnFromReference}><ArrowBendUpLeft size={18}/></button>
   <main className="main-panel"><div className={`scroll-area ${note===EMPTY_NOTE||!note.pages.length?'is-empty-document':''}`} ref={scrollRef} onScroll={e=>{if(!pendingReading.current)reading.current.remember(workspace.id,note.id,page.id,e.currentTarget.scrollTop);}} style={{paddingBottom:note===EMPTY_NOTE||!note.pages.length?0:viewportHeight/2}} onContextMenu={e=>{if(note!==EMPTY_NOTE&&!(e.target as HTMLElement).closest('.block')){e.preventDefault();setContextMenu({id:null,x:e.clientX,y:e.clientY});}}} tabIndex={-1} onPointerDown={startMarquee} onPointerMove={moveMarquee} onPointerUp={endMarquee} onPointerCancel={()=>{marqueeRef.current=null;setMarquee(null);}}>

    {(note===EMPTY_NOTE||!note.pages.length)&&<div className="document-empty-state"><h1>{note!==EMPTY_NOTE?'暂无幻灯片':notes.length?'未打开笔记':'工作区为空'}</h1><p>{note!==EMPTY_NOTE?'创建第一张幻灯片。':notes.length?'从左侧工作区选择一篇笔记。':'新建一篇笔记，或导入已有笔记。'}</p><div>{note!==EMPTY_NOTE?<button onClick={addPage}><Plus size={16}/>新建幻灯片</button>:<><button onClick={()=>recentClosed?chooseNote(recentClosed):notes.length?(setSidebar(true),setNavMode('files')):addNote()}>{recentClosed?`继续：${recentClosed.title}`:notes.length?'浏览工作区':'新建笔记'}</button><button onClick={()=>notes.length?addNote():importRef.current.click()}>{notes.length?'新建笔记':'导入笔记'}</button></>}</div></div>}
    <div className="page-wrap" style={{width:800*scale,height:(noteHeight(visibleBlocks)+headerHeight)*scale}}><div className="canvas" style={{width:800,height:noteHeight(visibleBlocks)+headerHeight,zoom:scale}} aria-label={page.title}
      onPointerDownCapture={event=>{
       // CodeMirror can replace a formula widget before a click reaches the canvas.
       navPress.current=shouldShowSlidesForClick(navMode,sidebar,event)?{pointerId:event.pointerId,clientX:event.clientX,clientY:event.clientY}:null;
      }}
      onPointerMoveCapture={event=>{if(navPress.current&&!isSameCanvasPress(navPress.current,event))navPress.current=null;}}
      onPointerCancelCapture={()=>{navPress.current=null;}}
      onPointerUpCapture={event=>{
       if(navMode==='files'&&sidebar&&!session.current?.active&&isSameCanvasPress(navPress.current,event))setNavMode('pages');
       navPress.current=null;
      }}
      onClickCapture={event=>{if(event.detail===0&&shouldShowSlidesForClick(navMode,sidebar,event))setNavMode('pages');}}>
     {page!==EMPTY_PAGE&&<SlideHeading page={page} editing={!layoutMode} onChange={e=>changeSlideTitle(e.target.value)} onFocus={()=>{titleHistory.current=snapshot();setSelected(null);}} onBlur={commitSlideTitle} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur();}if(e.key==='Escape'){e.stopPropagation();const before=titleHistory.current;titleHistory.current=null;const old=before?.notes.find(n=>n.id===note.id)?.pages.find(p=>p.id===page.id)?.title;if(old!==undefined)changeSlideTitle(old);e.currentTarget.blur();}}}/>}<div className="block-stage" ref={canvasRef} style={{position:'relative',width:800,height:noteHeight(visibleBlocks)}}>
     {marquee&&<div className="selection-marquee" style={{left:marquee.x,top:marquee.y,width:marquee.width,height:marquee.height}}/>}
     {visibleBlocks.map(b=>{const r=rect(b),isLifted=drag?.ids?.includes(b.id),isEditing=editing===b.id,isSelected=selection.includes(b.id),stepView=b.type==='code'&&Array.isArray(b.stepSources),observation=typeof b.observationRun==='string'?observationText(b,runs[b.observationRun]):undefined;return <motion.article key={b.id} data-block-id={b.id} data-block-type={b.type} data-fixed-frame={b.fixedFrame?'true':undefined} data-drag-phase={isLifted?drag.phase:undefined} tabIndex={0} aria-label={`${b.type==='image'?'图片块':b.type==='code'?'代码块':'文本块'}：${b.title||b.source.replace(/[#\n]/g,'').slice(0,25)}`} className={`block block-${b.type} ${isSelected?'selected':''} ${isSelected&&selection.length>1?'multi-selected':''} ${isLifted?'lifted':''} ${isEditing?'editing':''}`} initial={false} animate={{x:isLifted?drag.x+(drag.offsets?.[b.id]?.x||0):r.x,y:isLifted?drag.y+(drag.offsets?.[b.id]?.y||0):r.y,top:isLifted&&drag.phase!=='fitted'?-6:0,width:r.width,...(b.type==='image'&&!b.fixedFrame?{}:{height:r.height}),scale:isLifted?(drag.phase==='fitted'?1:preferences.dragResponse==='calm'?1.01:1.025):(pressing===b.id ? 0.987 : 1),boxShadow:isLifted?LIFT_SHADOW:SHADOW}} transition={reduced||resizing?{duration:0}:{...SPRING,x:isLifted&&!drag.animate?{duration:0}:isLifted?{type:'spring',stiffness:190,damping:25,mass:1}:SPRING,y:isLifted&&!drag.animate?{duration:0}:isLifted?{type:'spring',stiffness:190,damping:25,mass:1}:SPRING,scale:{type:'spring',stiffness:470,damping:22,mass:.65},boxShadow:{duration:.22}}} style={{zIndex:isLifted?50:isEditing?30:isSelected?5:1}} onPointerDown={e=>startGesture(e,b)} onPointerMove={moveGesture} onPointerUp={endGesture} onPointerCancel={cancelGesture} onContextMenu={e=>openContext(e,b)} onFocus={()=>setSelectedId(b.id)} onKeyDown={e=>onBlockKey(e,b)}>
      {layoutMode&&b.type==='title'?<div className="layout-block-content" inert>
       <BlockContent block={b} run={runs[typeof b.observationRun==='string'?b.observationRun:b.id]} staticView figureLabel={figureLabelFor(b,page.blocks)}/>
      </div>:b.type==='markdown'||b.type==='code'?<div inert={layoutMode} className={b.type==='code'?`code-content ${b.outputOnly?'is-output-only':''} ${stepView?'step-view':''}`:'markdown-content'} onLoadCapture={()=>measureEditor(b.id)}>
       <div className="block-source" hidden={b.type==='code'&&!!b.outputOnly}>
        {b.type==='code'&&<div className="language-label">Python</div>}
        {observation&&!isEditing?<FormulaMarkdown source={observation}/>:<BlockEditor block={b} active={isEditing&&!(b.type==='code'&&b.outputOnly)} onFocus={()=>focusEditor(b)} onChange={source=>changeEditor(b,source)} onBlur={saveEdit} onRun={()=>runBlock(b)} onMeasure={()=>measureEditor(b.id)} onPasteImage={saveMarkdownImage} onPasteError={showToast} renderMarkdown={renderMarkdown}/>}
       </div>
       {stepView&&<div className="step-controls" role="group" aria-label="步进控制">
        <button type="button" onPointerDown={e=>e.stopPropagation()} onClick={()=>runBlock(b,true)} disabled={runs[b.id]?.status==='running'}>重置</button>
        <button type="button" onPointerDown={e=>e.stopPropagation()} onClick={()=>runBlock(b,false,5)} disabled={runs[b.id]?.status==='running'}>走 5 拍</button>
        <button type="button" className="step-primary" onPointerDown={e=>e.stopPropagation()} onClick={()=>runs[b.id]?.status==='running'?interruptKernel():runBlock(b)}>
         {runs[b.id]?.status==='running'?<><Stop size={13}/>中断</>:<><Play size={13} weight="fill"/>步进</>}
        </button>
       </div>}
       {b.type==='code'&&(runs[b.id]?<RunOutput result={runs[b.id]} quiet={!!b.outputOnly} expanded={outputSize?.pageId===page.id&&outputSize.id===b.id} onExpansionChange={open=>expandOutput(b.id,open)}/>:b.outputOnly?<div className="run-output output-unavailable">{stepView?'点击「步进」查看路径与本拍数据。':'尚无运行结果 · 点击右上角运行，或右键显示代码'}</div>:null)}
      </div>:b.type==='image'?<ImageBlock block={b} figureLabel={figureLabelFor(b,page.blocks)} editable={!layoutMode} onPreview={e=>{if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&(!e.detail||!suppressImageClick.current))setPreviewImage(b);}} onFocus={()=>focusCaption(b)} onChange={patch=>changeCaption(b.id,patch)} onBlur={saveCaption}/>:<BlockContent block={b} run={runs[b.id]}/>}

      {!layoutMode&&b.type==='code'&&!stepView&&!stepTarget(b)&&<button className={`run-button ${runs[b.id]?.status==='running'?'is-running':''}`} disabled={!b.source.trim()&&runs[b.id]?.status!=='running'} aria-label={runs[b.id]?.status==='running'?'中断运行':'运行代码'} title={runs[b.id]?.status==='running'?'中断运行':b.source.trim()?'运行代码 · Shift Enter':'输入 Python 代码后运行'} onPointerDown={e=>{e.stopPropagation();e.preventDefault();}} onClick={()=>runs[b.id]?.status==='running'?interruptKernel():runBlock(b)}>{runs[b.id]?.status==='running'?<Stop size={13} weight="fill"/>:<Play size={14} weight="fill"/>}</button>}
      <button type="button" className="block-more" aria-label="块操作" aria-haspopup="menu"
       aria-expanded={contextMenu?.id===b.id} title="块操作"
       onPointerDown={event=>event.stopPropagation()}
       onClick={event=>{
        const bounds=event.currentTarget.getBoundingClientRect();
        openContext({preventDefault:()=>event.preventDefault(),clientX:bounds.right,clientY:bounds.bottom+4},b);
       }}><DotsThree size={16} weight="bold"/></button>
      {!isEditing&&outputSize?.id!==b.id&&!b.locked&&(b.type==='image'?['se']:['n','e','s','w','ne','nw','se','sw']).map(edge=><span key={edge} className={`resize-edge resize-${edge}`} data-resize-edge={edge} aria-hidden="true" onPointerDown={e=>beginResize(e,b,edge)}/>)}
     </motion.article>;})}
     {note!==EMPTY_NOTE&&note.pages.length>0&&!page.blocks.length&&<div className="slide-empty-insert"><span>添加内容</span><div><button onClick={()=>addBlock('markdown')}><TextT size={17}/>文本</button><button onClick={()=>addBlock('code')}><Code size={17}/>代码</button><button onClick={()=>addBlock('image')}><ImageIcon size={17}/>图片</button></div></div>}

    </div></div></div>
    {page.blocks.length>0&&<div className="page-end" style={{width:800*scale}}><div data-menu-root><button className="end-add" title="添加内容" aria-label="在页面末尾添加块" onClick={()=>setMenu(menu==='end-add'?null:'end-add')}><Plus size={18}/></button>{menu==='end-add'&&renderMenu()}</div></div>}
   </div>
   <footer className="statusbar"><div className="page-status"><span>{note===EMPTY_NOTE?'':`${activeIndex+1} / ${note.pages.length}`}</span><div className="page-arrows"><IconButton label="上一张幻灯片" disabled={activeIndex<=0} onClick={()=>stepSlide(-1)}><CaretLeft size={14}/></IconButton><IconButton label="下一张幻灯片" disabled={activeIndex===note.pages.length-1} onClick={()=>stepSlide(1)}><CaretRight size={14}/></IconButton></div></div><div className="gesture-status" role="status">{drag?drag.kind:resizing?'调整大小':layoutMode&&page!==EMPTY_PAGE?'长按移动 · 拖动边缘缩放':''}</div><div className="footer-right"><span className="selection-count">{selection.length>1?`${selection.length} 个模块`:''}</span><select className="zoom-select" aria-label="页面缩放" value={zoom} onChange={e=>{cancelGesture();setZoom(Number(e.target.value));}}>{[.5,.6,.7,.75,.8,.9,1,1.1,1.2,1.25].map(value=><option key={value} value={value}>{Math.round(value*100)}%</option>)}</select></div></footer>
   </main>
  </div></div></div>
  {contextMenu&&<FloatingMenu position={contextMenu} label={contextMenu.id?'块操作':'画布操作'} items={contextMenu.deleteTable?[{label:'删除表格',icon:Trash,danger:true,action:()=>{
   if(!contextMenu.deleteTable())showToast('表格内容已变化，请重新打开菜单');
  }},{separator:true},...blockActions(page.blocks.find(b=>b.id===contextMenu.id))]:contextMenu.id?blockActions(page.blocks.find(b=>b.id===contextMenu.id)):blankActions} onClose={()=>setContextMenu(null)}/>}
  {imageDialog&&<ImageInsertDialog initial={page.blocks.find(b=>b.id===imageDialog.replaceId)} figureLabel={`Figure ${page.blocks.filter(b=>b.type==='image').length+1}`} onClose={()=>setImageDialog(null)} onInsert={insertImage}/>}
  {courseOpen&&<CourseSync key={workspace.id} workspaceId={workspace.id} workspaceName={workspace.name} onApplied={courseApplied} onClose={()=>setCourseOpen(false)}/>}
  {workspaceOpen&&<WorkspaceManager onClose={()=>setWorkspaceOpen(false)}/>}
  {settingsOpen&&<SettingsDialog preferences={preferences} onChange={setPreferences} zoom={zoom} onZoom={setZoom} fileActions={[...noteMenuActions.filter(a=>/^(导入|导出)/.test(a.label)),{id:'recovery',label:'导出未保存的恢复草稿',icon:DownloadSimple,action:exportRecovery}]} onClose={()=>setSettingsOpen(false)}/>}
  {deleteDialog&&<ConfirmDeleteDialog {...deleteDialog} onClose={()=>setDeleteDialog(null)}/>}
  {nameDialog&&<NameDialog {...nameDialog} onClose={()=>setNameDialog(null)}/>}
  <div className="export-stage" ref={exportRef} aria-hidden="true">{exportPages.map(p=><RenderedSlide key={p.id} page={p} runs={runs}/>)}</div>
  <AnimatePresence>{toast&&<motion.div className="toast" role="status" initial={{opacity:0,y:12}} animate={{opacity:1,y:0}} exit={{opacity:0,y:6}}>{toast}</motion.div>}</AnimatePresence>
  
  <input hidden type="file" accept="application/json,.json,.md" ref={importRef} onChange={importNote}/>
 </div>;
}
