import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {CaretDown,CaretLeft,CaretRight,Plus,Folders,Folder,FolderPlus,FolderOpen,NotePencil,FileText,SidebarSimple,ArrowCounterClockwise,ArrowClockwise,Check,X,MagnifyingGlass,ArrowUpRight,DotsThree,ArrowsDownUp,GearSix,GridFour,GithubLogo} from '@phosphor-icons/react';

export function MenuItems({items,close}){
 return items.map((item,i)=>item.separator?<div key={i} className="menu-divider" role="separator"/>:<button key={item.label} role="menuitem" disabled={item.disabled} className={item.danger?'danger':''} onClick={()=>{close();item.action();}}><span className="menu-item-icon" aria-hidden="true">{item.icon&&<item.icon size={16}/>}</span><span>{item.label}</span>{item.checked!==undefined?<Check size={14} style={{opacity:item.checked?1:0}}/>:item.shortcut&&<small>{item.shortcut}</small>}</button>);
}
function menuKeys(e,close){
 const items=[...e.currentTarget.querySelectorAll('[role="menuitem"]:not(:disabled)')];const i=items.indexOf(document.activeElement);
 if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();items[e.key==='Home'?0:e.key==='End'?items.length-1:(i+(e.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();}
 if(e.key==='Escape'){e.stopPropagation();close();}if(e.key==='Tab')close();
}
export function FloatingMenu({position,items,onClose,label='操作'}){
 const ref=useRef(null);
 useLayoutEffect(()=>{const el=ref.current,r=el.getBoundingClientRect();el.style.left=Math.max(8,Math.min(position.x,innerWidth-r.width-8))+'px';el.style.top=Math.max(8,Math.min(position.y,innerHeight-r.height-8))+'px';el.querySelector('button:not(:disabled)')?.focus();},[position]);
 useEffect(()=>{const close=e=>{if(!ref.current?.contains(e.target))onClose();};window.addEventListener('pointerdown',close);window.addEventListener('resize',onClose);return()=>{window.removeEventListener('pointerdown',close);window.removeEventListener('resize',onClose);};},[onClose]);
 return <div ref={ref} className="popup chrome-context" role="menu" aria-label={label} data-menu-root style={{left:position.x,top:position.y}} onContextMenu={e=>e.preventDefault()} onKeyDown={e=>menuKeys(e,onClose)}><MenuItems items={items} close={onClose}/></div>;
}
// A compact window borrows the sidebar temporarily without changing desktop visibility.
export function useSidebarState(){
 const [compact,setCompact]=useState(()=>window.matchMedia('(max-width: 980px)').matches);
 const [desktopOpen,setDesktopOpen]=useState(true),[compactOpen,setCompactOpen]=useState(false);
 useEffect(()=>{const media=window.matchMedia('(max-width: 980px)');const change=()=>{setCompact(media.matches);setCompactOpen(false);};media.addEventListener('change',change);return()=>media.removeEventListener('change',change);},[]);
 return {compact,sidebar:compact?compactOpen:desktopOpen,setSidebar:compact?setCompactOpen:setDesktopOpen};
}
export function EditorNavigation({compact,open,mode,onClose,children}){
 const ref=useRef(null);
 useLayoutEffect(()=>{
  const root=ref.current,active=document.activeElement;
  if(compact&&open){const panel=root.querySelector('.editor-sidebar');(panel.querySelector('.file-row.is-selected,.slide-button[aria-current]')||panel.querySelector('button:not(:disabled),input'))?.focus();}
  else if(!open&&root.querySelector('.editor-sidebar')?.contains(active))root.querySelector('[aria-controls="editor-sidebar"]')?.focus();
 },[compact,open,mode]);
 function dismiss(){ref.current.querySelector('[aria-controls="editor-sidebar"]')?.focus();onClose();}
 function keys(e){
  if(!compact||!open||e.defaultPrevented)return;
  if(e.key==='Escape'&&!e.target.closest('input,textarea,[role="menu"],dialog')){e.preventDefault();e.stopPropagation();dismiss();return;}
  if(e.key==='Tab'){
   const items=[...ref.current.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]')].filter(el=>el.tabIndex>=0&&el.getClientRects().length&&!el.closest('[hidden]'));
   const first=items[0],last=items.at(-1);
   if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
   if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
  }
 }
 return <div ref={ref} className={`editor-navigation ${compact?'is-compact':''}`} role={compact&&open?'dialog':undefined} aria-modal={compact&&open?true:undefined} aria-label={compact&&open?'导航':undefined} onKeyDown={keys}>{children}{compact&&open&&<button className="sidebar-backdrop" tabIndex={-1} aria-label="关闭导航并返回阅读" onClick={dismiss}/>}</div>;
}

export function EditorRibbon({sidebar,onSidebar,mode,onMode,onAddNote,onWorkspace,onUndo,onRedo,canUndo,canRedo,onSettings,onCourseSync}){
 return <aside className="app-ribbon" aria-label="快捷导航"><button className="ribbon-button" title={sidebar?'收起左侧栏':'展开左侧栏'} aria-label={sidebar?'收起左侧栏':'展开左侧栏'} aria-expanded={sidebar} aria-controls="editor-sidebar" onClick={onSidebar}><SidebarSimple size={20}/></button>
  <div className="ribbon-inspectors" role="group" aria-label="Python 工具">
   <button className={`ribbon-button ${sidebar&&mode==='variables'?'is-active':''}`} title="查看当前笔记的 Python 变量"
    aria-label="Variables 变量" aria-pressed={sidebar&&mode==='variables'} onClick={()=>onMode('variables')}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="4.5" width="19" height="15" rx="3"/>
     <path d="m6 9 4 6m.5-6-5 6m8.5-4.5h4m-4 3h4"/></svg><span>变量</span>
   </button>
   <button className={`ribbon-button ${sidebar&&mode==='packages'?'is-active':''}`} title="查看 Python 环境中的依赖包"
    aria-label="Packages Python 包" aria-pressed={sidebar&&mode==='packages'} onClick={()=>onMode('packages')}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 7 8-4 8 4-8 4Zm0 0v10l8 4 8-4V7M12 11v10"/>
     <path d="m8 5 8 4v4l-2 1v-4"/></svg><span>依赖包</span>
   </button>
  </div>
  <button className="ribbon-button course-entry" title="GitHub 同步" aria-label="GitHub 同步" onClick={onCourseSync}><GithubLogo size={20}/><span>同步</span></button>
  <div className="ribbon-bottom"><button className="ribbon-button" title="撤销 · Ctrl Z" aria-label="撤销" disabled={!canUndo} onClick={onUndo}><ArrowCounterClockwise size={18}/></button><button className="ribbon-button" title="重做 · Ctrl Shift Z" aria-label="重做" disabled={!canRedo} onClick={onRedo}><ArrowClockwise size={18}/></button><button className="ribbon-button" title="设置" aria-label="设置" onClick={onSettings}><GearSix size={20}/></button>{!sidebar&&<button className="ribbon-button" title="打开工作区" aria-label="打开工作区" onClick={onWorkspace}><FolderOpen size={20}/></button>}</div></aside>;
}
export function EditorHeader({note,openNotes,onSelect,onClose,onAddNote,saveState,actions,layoutMode,onLayoutMode}){
 const [menu,setMenu]=useState(null);
 return <header className="note-tab-bar"><div className="note-tabs" role="tablist" aria-label="打开的笔记">{openNotes.map(n=><div key={n.id} className={`note-tab ${n.id===note.id?'is-active':''}`}><button role="tab" aria-selected={n.id===note.id} onClick={()=>onSelect(n)} title={n.title}><span>{n.title}</span></button>{<button className="tab-close" title="关闭标签页" aria-label={`关闭标签页：${n.title}`} onClick={()=>onClose(n.id)}><X size={13}/></button>}</div>)}</div><button className="chrome-icon new-tab" aria-label="新建笔记标签页" title="新建笔记" onClick={onAddNote}><Plus size={17}/></button><div className="tab-bar-spacer"/>{onLayoutMode&&<button className="layout-mode-toggle" type="button" aria-pressed={layoutMode} title="切换编辑 / 布局模式 · Ctrl + Tab" aria-keyshortcuts="Control+Tab" onClick={onLayoutMode}><GridFour size={15}/><span>布局</span></button>}{!/^(已保存|保存中)/.test(saveState)&&<span className="tab-save-error" role="alert">{saveState}</span>}</header>;
}
function buildTree(notes,folders=[]){const root={folders:Object.create(null),notes:[]};for(const path of folders){let node=root;for(const part of path.split('/').filter(Boolean)){node.folders[part]??={folders:Object.create(null),notes:[]};node=node.folders[part];}}for(const note of notes){const parts=(note.path||note.title+'.fangcun.json').split('/');parts.pop();let node=root;for(const part of parts){node.folders[part]??={folders:Object.create(null),notes:[]};node=node.folders[part];}node.notes.push(note);}return root;}
function FileTree({tree,activeId,onSelect,onContext,onFolder,selectedFolder,dragNote,dropFolder,onDragNote,onDropFolder,onMoveNote,fileSelection,onDeleteNote,onDeleteFolder,onFolderContext,collapsed,setCollapsed,searchActive,prefix='',depth=0}){
 return <>{Object.entries(tree.folders).sort(([a],[b])=>a.localeCompare(b)).map(([name,folder])=><div className="file-folder-group" key={name}><button className={`file-row folder-row ${selectedFolder===prefix+name&&!fileSelection.length?'is-selected':''} ${dragNote&&dropFolder===prefix+name?'is-drop-target':''}`} title={prefix+name} style={{marginLeft:depth*14,width:`calc(100% - ${depth*14}px)`}} aria-expanded={(searchActive||!collapsed[prefix+name])} onDragOver={e=>{if(dragNote){e.preventDefault();e.stopPropagation();onDropFolder(prefix+name);}}} onDrop={e=>{if(dragNote){e.preventDefault();e.stopPropagation();onMoveNote(dragNote,prefix+name);onDragNote(null);onDropFolder(null);setCollapsed(c=>({...c,[prefix+name]:false}));}}} onContextMenu={e=>{e.preventDefault();onFolderContext(e,prefix+name);}} onKeyDown={e=>{if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();e.stopPropagation();onDeleteFolder(prefix+name);return;}if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();e.stopPropagation();onFolder(prefix+name);setCollapsed(c=>({...c,[prefix+name]:e.key==='ArrowLeft'}));}}} onClick={()=>{onFolder(prefix+name);setCollapsed(c=>({...c,[prefix+name]:!c[prefix+name]}));}}>{(!searchActive&&collapsed[prefix+name])?<CaretRight size={12}/>:<CaretDown size={12}/>}{(!searchActive&&collapsed[prefix+name])?<Folder size={16}/>:<FolderOpen size={16}/>}<span>{name}</span></button>{(searchActive||!collapsed[prefix+name])&&<div className="folder-children" style={{'--tree-indent':(15+depth*14)+'px'}}><FileTree tree={folder} activeId={activeId} onSelect={onSelect} onContext={onContext} onFolder={onFolder} selectedFolder={selectedFolder} dragNote={dragNote} dropFolder={dropFolder} onDragNote={onDragNote} onDropFolder={onDropFolder} onMoveNote={onMoveNote} fileSelection={fileSelection} onDeleteNote={onDeleteNote} onDeleteFolder={onDeleteFolder} onFolderContext={onFolderContext} collapsed={collapsed} setCollapsed={setCollapsed} searchActive={searchActive} prefix={prefix+name+'/'} depth={depth+1}/></div>}</div>)}{tree.notes.map(note=><button key={note.id} className={`file-row note-row ${(fileSelection.length?fileSelection.includes(note.id):!selectedFolder&&note.id===activeId)?'is-selected':''} ${dragNote&&(fileSelection.includes(dragNote)?fileSelection.includes(note.id):dragNote===note.id)?'is-moving':''}`} data-note-id={note.id} draggable onDragStart={e=>{e.stopPropagation();e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',note.id);onDragNote(note.id);}} onDragEnd={()=>{onDragNote(null);onDropFolder(null);}} onDragOver={e=>{if(dragNote&&dragNote!==note.id){e.preventDefault();e.stopPropagation();onDropFolder(prefix.replace(/\/$/,''));}}} onDrop={e=>{if(dragNote&&dragNote!==note.id){e.preventDefault();e.stopPropagation();onMoveNote(dragNote,prefix.replace(/\/$/,''),note.id);onDragNote(null);onDropFolder(null);}}} title={note.path||note.title} style={{marginLeft:depth*14,width:`calc(100% - ${depth*14}px)`}} aria-current={note.id===activeId?'true':undefined} onClick={e=>{onSelect(note,e,[...e.currentTarget.closest('.file-tree').querySelectorAll('[data-note-id]')].map(el=>el.dataset.noteId));}} onKeyDown={e=>{if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();e.stopPropagation();onDeleteNote(note);}}} onContextMenu={e=>onContext(e,note)}><span className="tree-disclosure-space" aria-hidden="true"/><FileText size={16}/><span>{note.title}</span></button>)}</>;
}
export function EditorSidebar({open=true,inspector,mode,onSelectView,note,notes,pageId,workspace,Preview,runResults,onSelectPage,onSelectNote,onAddPage,onAddNote,onRenamePage,onCopyPage,onPastePage,onDeletePage,onReorderPage,pageActions,noteActions,onWorkspace,folders,selectedFolder,onFolder,onAddFolder,onMoveNote,fileSelection,onFileContext,onDeleteNote,onDeleteFolder,onRenameFolder,width,onWidth,onWidthCommit}){
 const slideListRef=useRef(null);
 useLayoutEffect(()=>{
  if(!open||mode!=='pages')return;
  const list=slideListRef.current;
  const active=list?.querySelector('.slide-button[aria-current="page"]');
  if(!active)return;
  const box=active.getBoundingClientRect(),bounds=list.getBoundingClientRect();
  if(box.top<bounds.top)list.scrollTop+=box.top-bounds.top;
  else if(box.bottom>bounds.bottom)list.scrollTop+=box.bottom-bounds.bottom;
 },[open,mode,pageId]);
 const [collapsed,setCollapsed]=useState(()=>Object.create(null));
 const [dragNote,setDragNote]=useState(null),[dropFolder,setDropFolder]=useState(null);
 const [searching,setSearching]=useState(false),searchRef=useRef(null),resizeRef=useRef(null);
 const [context,setContext]=useState(null),[dragging,setDragging]=useState(null),[dropAt,setDropAt]=useState(null),[query,setQuery]=useState('');
 const slideDragRef=useRef(null);
 useEffect(()=>{setQuery('');setSearching(false);setCollapsed(Object.create(null));},[workspace.id]);
 useEffect(()=>{if(searching)searchRef.current?.focus();},[searching]);
 const clampWidth=w=>Math.max(178,Math.min(420,window.innerWidth-360,Math.round(w)));
 function resizeStart(e){e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);resizeRef.current={x:e.clientX,width,latest:width,pointer:e.pointerId};}
 function resizeMove(e){const r=resizeRef.current;if(!r||r.pointer!==e.pointerId)return;r.latest=clampWidth(r.width+e.clientX-r.x);onWidth(r.latest);}
 function resizeEnd(e){const r=resizeRef.current;if(!r)return;if(e.currentTarget.hasPointerCapture(r.pointer))e.currentTarget.releasePointerCapture(r.pointer);onWidthCommit(r.latest);resizeRef.current=null;}

 function endSlideDrag(){slideDragRef.current=null;setDragging(null);setDropAt(null);}
 function slideInsertionSlot(e){
  const entries=[...e.currentTarget.querySelectorAll('.slide-entry')];
  const index=entries.findIndex(entry=>{const r=entry.getBoundingClientRect();return e.clientY<r.top+r.height/2;});
  return index<0?entries.length:index;
 }
 function slideDragOver(e){
  const id=slideDragRef.current;if(!id)return;
  e.preventDefault();e.dataTransfer.dropEffect='move';
  const slot=slideInsertionSlot(e),from=note.pages.findIndex(p=>p.id===id);
  setDropAt(slot===from||slot===from+1?null:slot);
 }
 function dropSlide(e){
  const id=slideDragRef.current;if(!id)return;
  e.preventDefault();e.stopPropagation();
  const slot=slideInsertionSlot(e),from=note.pages.findIndex(p=>p.id===id);
  if(from>=0){const index=slot>from?slot-1:slot;if(index!==from)onReorderPage(id,index);}
  endSlideDrag();
 }
 useEffect(()=>{endSlideDrag();},[note.id,mode]);

 const filtered=notes.filter(n=>n.title.toLowerCase().includes(query.toLowerCase()));
 return <aside id="editor-sidebar" hidden={!open} className="editor-sidebar" aria-label="幻灯片与文件导航" style={{width,'--sidebar-width':`${width}px`}} onKeyDown={e=>{if(mode!=='pages'||e.target.closest('input,textarea,[role="menu"]'))return;const p=note.pages.find(p=>p.id===pageId)||note.pages[0];if((e.key==='Delete'||e.key==='Backspace')&&p){e.preventDefault();e.stopPropagation();onDeletePage(p);return;}if(!(e.ctrlKey||e.metaKey))return;if(e.key.toLowerCase()==='c'&&p){e.preventDefault();e.stopPropagation();onCopyPage(p);}if(e.key.toLowerCase()==='v'){e.preventDefault();e.stopPropagation();onPastePage(p);}}}><div className="explorer-heading">
 <div className="explorer-view-switch" role="group" aria-label="导航视图">
  {Object.entries({files:'工作区',pages:'幻灯片'}).map(([view,label])=>(
   <button key={view} className="chrome-icon" aria-label={label+'导航'} aria-pressed={mode===view}
    title={(mode===view?'收起':'打开')+label} onClick={()=>onSelectView(view)}>
    <span aria-hidden="true" className={'explorer-view-icon '+view}/>
   </button>
  ))}
 </div>
 <span>{{pages:'幻灯片',files:'工作区',variables:'Variables',packages:'Packages'}[mode]}</span><div>{mode==='pages'&&<button className="chrome-icon" title="新建幻灯片" aria-label="新建幻灯片" disabled={note.id==='empty'} onClick={onAddPage}><Plus size={17}/></button>}{!inspector&&<button className="chrome-icon" disabled={note.id==='empty'} title={mode==='pages'?'幻灯片操作':'笔记操作'} aria-label={mode==='pages'?'幻灯片操作':'文件区笔记操作'} onClick={e=>{const r=e.currentTarget.getBoundingClientRect();setContext({x:r.left,y:r.bottom+6,type:mode==='pages'?'page':'note',item:mode==='pages'?(note.pages.find(p=>p.id===pageId)||note.pages[0]):note});}}><DotsThree size={20}/></button>}</div></div>
 {inspector|| (mode==='pages'?<div ref={slideListRef} className="slide-list" onDragEnter={slideDragOver} onDragOver={slideDragOver} onDrop={dropSlide} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget))setDropAt(null);}} tabIndex={0} aria-label="幻灯片列表" onPointerDown={e=>{if(e.target===e.currentTarget)e.currentTarget.focus();}} onContextMenu={e=>{if(!e.target.closest('.slide-button')){e.preventDefault();setContext({x:e.clientX,y:e.clientY,type:'page',item:note.pages.find(p=>p.id===pageId)||note.pages[0]});}}}>{note.pages.map((p,i)=><div className={`slide-entry ${p.id===pageId?'is-selected':''} ${dropAt===i?'drop-before':''} ${dropAt===note.pages.length&&i===note.pages.length-1?'drop-after':''} ${dragging===p.id?'is-moving':''}`} key={p.id} data-slide-id={p.id} onDragStart={e=>{slideDragRef.current=p.id;setDragging(p.id);setDropAt(null);e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',p.id);}} onDragEnd={endSlideDrag}><button className="slide-button" draggable aria-label={`第 ${i+1} 张幻灯片：${p.title}`} title={p.title} aria-current={p.id===pageId?'page':undefined} onClick={()=>onSelectPage(p.id)} onDoubleClick={()=>onRenamePage(p)} onContextMenu={e=>{e.preventDefault();setContext({x:e.clientX,y:e.clientY,type:'page',item:p});}}><span className="slide-number" aria-hidden="true">{i+1}</span><div className="slide-thumbnail"><Preview page={p} runs={runResults}/></div></button></div>)}</div>:<><div className="explorer-actions"><button className="chrome-icon" title="新建笔记" aria-label="新建笔记" onClick={onAddNote}><NotePencil size={18}/></button><button className="chrome-icon" title="新建文件夹" aria-label="新建文件夹" onClick={onAddFolder}><FolderPlus size={18}/></button><button className={`chrome-icon ${searching?'is-active':''}`} aria-label={searching?'关闭搜索':'搜索笔记'} title={searching?'关闭搜索':'搜索笔记'} onClick={()=>{setSearching(!searching);setQuery('');}}><MagnifyingGlass size={18}/></button></div>{searching&&<div className="file-search-row"><div className="file-search"><MagnifyingGlass size={14}/><input ref={searchRef} aria-label="查找笔记" placeholder="查找笔记" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();setSearching(false);setQuery('');e.currentTarget.closest('.editor-sidebar').querySelector('.explorer-actions button:last-child')?.focus();}}}/></div></div>}<div onKeyDown={e=>{const rows=[...e.currentTarget.querySelectorAll('.file-row')],index=rows.indexOf(document.activeElement);if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)&&!e.ctrlKey&&!e.metaKey){e.preventDefault();e.stopPropagation();rows[e.key==='Home'?0:e.key==='End'?rows.length-1:Math.max(0,Math.min(rows.length-1,index+(e.key==='ArrowDown'?1:-1)))]?.focus();}if(['ArrowLeft','ArrowRight'].includes(e.key))e.stopPropagation();}} className={`file-tree ${dragNote&&dropFolder===''?'root-drop-target':''}`} onDragOver={e=>{if(dragNote){e.preventDefault();setDropFolder('');}}} onDrop={e=>{if(dragNote){e.preventDefault();onMoveNote(dragNote,'');setDragNote(null);setDropFolder(null);}}}><FileTree collapsed={collapsed} setCollapsed={setCollapsed} searchActive={!!query} tree={buildTree(filtered,query?[]:folders)} onFolder={onFolder} selectedFolder={selectedFolder} dragNote={dragNote} dropFolder={dropFolder} onDragNote={setDragNote} onDropFolder={setDropFolder} onMoveNote={onMoveNote} fileSelection={fileSelection} onDeleteNote={onDeleteNote} onDeleteFolder={onDeleteFolder} onFolderContext={(e,path)=>setContext({x:e.clientX,y:e.clientY,type:'folder',item:path})} activeId={note.id} onSelect={onSelectNote} onContext={(e,n)=>{e.preventDefault();onFileContext(n);setContext({x:e.clientX,y:e.clientY,type:'note',item:n});}}/>{!filtered.length&&<p className="no-files">{notes.length?'没有匹配的笔记':'还没有笔记'}</p>}</div></>)}
 <button className="workspace-switcher" aria-label={`切换工作区：${workspace.name}`} title="打开或切换工作区" onClick={onWorkspace}><span className="workspace-mark"><Folders size={17} weight="regular"/></span><span>{workspace.name}</span><CaretDown size={12}/></button>
 {context&&<FloatingMenu position={context} label={context.type==='page'?'幻灯片操作':'笔记操作'} items={context.type==='page'?pageActions(context.item):context.type==='folder'?[{label:'重命名文件夹',action:()=>onRenameFolder(context.item)},{separator:true},{label:'删除文件夹',danger:true,action:()=>onDeleteFolder(context.item)}]:noteActions(context.item)} onClose={()=>setContext(null)}/>}
 <div className="sidebar-resizer" role="separator" aria-label="调整左栏宽度" aria-orientation="vertical" aria-valuemin={178} aria-valuemax={420} aria-valuenow={width} tabIndex={0} onPointerDown={resizeStart} onPointerMove={resizeMove} onPointerUp={resizeEnd} onPointerCancel={resizeEnd} onKeyDown={e=>{const delta=e.key==='ArrowLeft'?-10:e.key==='ArrowRight'?10:0;if(delta){e.preventDefault();e.stopPropagation();const next=clampWidth(width+delta);onWidth(next);onWidthCommit(next);}}}/>
 </aside>;
}
export function Modal({title,subtitle,onClose,children,className=''}){
 const ref=useRef(null);
 useEffect(()=>{
  const el=ref.current,opener=document.activeElement;
  el.showModal();el.querySelector('input:not([type=hidden]),textarea')?.focus();
  return()=>{el.close();queueMicrotask(()=>{if(opener?.isConnected&&!document.querySelector('dialog[open]'))opener.focus({preventScroll:true});});};
 },[]);
 return <dialog className={`editor-dialog ${className}`} ref={ref} onCancel={e=>{e.preventDefault();onClose?.();}} onClick={e=>{if(e.target===e.currentTarget){const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)onClose?.();}}} aria-label={title}><div className="dialog-heading"><div><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</div>{onClose&&<button className="chrome-icon" onClick={onClose} aria-label="关闭弹窗"><X size={18}/></button>}</div>{children}</dialog>;
}
export function NameDialog({title,value,onClose,onSubmit}){
 const [name,setName]=useState(value);
 return <Modal title={title} onClose={onClose} className="name-dialog"><form onSubmit={e=>{e.preventDefault();if(name.trim())onSubmit(name.trim());}}><input autoFocus aria-label={title} value={name} maxLength={80} onFocus={e=>e.target.select()} onChange={e=>setName(e.target.value)}/><div className="dialog-actions"><button type="button" onClick={onClose}>取消</button><button type="submit" disabled={!name.trim()}>确定</button></div></form></Modal>;
}
