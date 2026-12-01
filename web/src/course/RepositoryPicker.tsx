import {useEffect, useId, useRef, useState} from 'react';
import {CaretDown, LockSimple} from '@phosphor-icons/react';
import {request} from '../api/client';
import type {GitHubRepository} from './types';
import {availableBooks,bookTitle,joinLink,matchingRepositories,sharingError,updateRepositoryPage} from './repositories';

type Props = {workspaceId:string; login:string|null; value:string; onChange:(value:string)=>void; disabled:boolean; connected?:string; connectedTitle?:string};

export function RepositoryPicker({workspaceId, login, value, onChange, disabled, connected, connectedTitle}:Props) {
  const id=useId();
  const input=useRef<HTMLInputElement>(null);
  const root=useRef<HTMLDivElement>(null);
  const list=useRef<HTMLDivElement>(null);
  const [items,setItems]=useState<GitHubRepository[]>([]);
  const [hasMore,setHasMore]=useState(false);
  const [page,setPage]=useState(1);
  const [retry,setRetry]=useState(0);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const [open,setOpen]=useState(false);
  const [search,setSearch]=useState('');
  const [picked,setPicked]=useState<{id:string;title:string}|null>(connected&&connected===value?{id:connected,title:connectedTitle || bookTitle({repository:connected})}:null);
  const [index,setIndex]=useState(-1);
  useEffect(()=>{
    if (!login) return;
    let active=true;
    setLoading(true);setError('');
    request<{repositories:GitHubRepository[];hasMore:boolean}>('course.repositories',{workspaceId,page}).then(result=>{
      if (!active) return;
      const books=availableBooks(result.repositories,connected);
      setItems(previous=>updateRepositoryPage(previous,page,books));
      if(page===1&&!books.length&&result.hasMore)setPage(2);
      setHasMore(result.hasMore);
    }).catch(e=>{if(active)setError(sharingError(e));}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[workspaceId,login,page,retry,connected]);
  useEffect(()=>{
    if(!open)return;
    // An inline list changes the position of the submit button. Close it after
    // a pointer click completes, or after keyboard focus leaves the picker.
    function dismiss(event:Event){if(event.target instanceof Node&&!root.current?.contains(event.target))setOpen(false);}
    function keyUp(event:KeyboardEvent){if(event.key==='Tab')dismiss(event);}
    document.addEventListener('click',dismiss);
    document.addEventListener('keyup',keyUp);
    return()=>{document.removeEventListener('click',dismiss);document.removeEventListener('keyup',keyUp);};
  },[open]);
  const filtered:GitHubRepository[]=matchingRepositories(items,search);
  useEffect(()=>{if(open && index>=0)list.current?.querySelector<HTMLElement>(`[data-option-index="${index}"]`)?.scrollIntoView({block:'nearest'});},[open,index]);
  function show() {setOpen(true);setIndex(-1);setSearch('');}
  function pick(book:GitHubRepository) {onChange(book.fullName);setPicked({id:book.fullName,title:bookTitle(book)});setOpen(false);setIndex(-1);input.current?.focus();}
  return <div className="gh-picker" ref={root}>
    <label htmlFor={id}>共享笔记本</label>
    <div className="gh-picker-input">
      <input ref={input} id={id} value={picked?.id===value?picked.title:value} type="text" required disabled={disabled} spellCheck={false} autoCapitalize="none" autoComplete="off"
        placeholder={login?'搜索名称或粘贴加入链接':'粘贴共享笔记本的加入链接'}
        role={login?'combobox':undefined} aria-autocomplete={login?'list':undefined} aria-expanded={login?open:undefined}
        aria-controls={login&&open?id+'-repos':undefined} aria-activedescendant={open&&index>=0?id+'-option-'+index:undefined}
        onFocus={()=>{if(login&&!open)show();}} onClick={()=>{if(login&&!open)show();}}
        onChange={e=>{const text=e.target.value;setPicked(null);onChange(text);setSearch(text);setOpen(!!login&&!(text.startsWith('https://')&&joinLink(text)));setIndex(-1);}}
        onKeyDown={e=>{
          if (!login) return;
          if (e.key==='ArrowDown'||e.key==='ArrowUp'){
            e.preventDefault();setOpen(true);
            setIndex(i=>filtered.length ? Math.max(0,Math.min(filtered.length-1,i+(e.key==='ArrowDown'?1:-1))) : -1);
          } else if(open&&e.key==='Enter'&&filtered[index]) {
            e.preventDefault();pick(filtered[index]);
          } else if(open&&e.key==='Escape') {
            e.preventDefault();e.stopPropagation();setOpen(false);
          }
        }}/>
      {login&&<button type="button" aria-label={open?'收起笔记本列表':'选择共享笔记本'} aria-expanded={open} disabled={disabled}
        onMouseDown={e=>e.preventDefault()} onClick={()=>{if(open)setOpen(false);else {input.current?.focus();show();}}}><CaretDown size={16}/></button>}
    </div>
    {login&&open&&<div className="gh-picker-menu">
      <div ref={list} role="listbox" id={id+'-repos'} aria-label="共享笔记本列表" className="gh-picker-options">
        {filtered.map((repo,i)=><button key={repo.fullName} type="button" role="option" tabIndex={-1}
          id={id+'-option-'+i} data-option-index={i} aria-selected={repo.fullName===value}
          className={index===i?'highlighted':''} onMouseDown={e=>e.preventDefault()} onClick={()=>pick(repo)}>
          <span>{bookTitle(repo)}<em>{repo.fullName.split('/')[0]}</em></span><small>{repo.private&&<LockSimple size={12}/>} {repo.private?'私密':'公开'} · {repo.canPush?'可编辑':'可查看'}</small>
        </button>)}
      </div>
      {loading && <p role="status">正在读取笔记本…</p>}
      {error && <p role="alert">{error} <button type="button" className="course-link" onClick={()=>setRetry(n=>n+1)}>重试</button></p>}
      {!loading&&!error&&!filtered.length && <p>{search.trim()?'当前列表没有匹配的笔记本，可粘贴加入链接。':'列表中暂无共享笔记本，可粘贴加入链接。'}</p>}
      {!error&&hasMore&&<button type="button" className="course-link gh-more" disabled={loading} onMouseDown={e=>e.preventDefault()} onClick={()=>setPage(n=>n+1)}>更多笔记本</button>}
    </div>}
  </div>;
}
