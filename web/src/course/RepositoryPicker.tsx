import {useEffect, useId, useRef, useState} from 'react';
import {CaretDown, LockSimple} from '@phosphor-icons/react';
import {request} from '../api/client';
import type {GitHubRepository} from './types';
import {matchingRepositories,updateRepositoryPage} from './repositories';

type Props = {workspaceId:string; login:string|null; value:string; onChange:(value:string)=>void; disabled:boolean};

export function RepositoryPicker({workspaceId, login, value, onChange, disabled}:Props) {
  const id=useId();
  const input=useRef<HTMLInputElement>(null);
  const list=useRef<HTMLDivElement>(null);
  const [items,setItems]=useState<GitHubRepository[]>([]);
  const [hasMore,setHasMore]=useState(false);
  const [page,setPage]=useState(1);
  const [retry,setRetry]=useState(0);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const [open,setOpen]=useState(false);
  const [search,setSearch]=useState('');
  const [index,setIndex]=useState(-1);
  useEffect(()=>{
    if (!login) return;
    let active=true;
    setLoading(true);setError('');
    request<{repositories:GitHubRepository[];hasMore:boolean}>('course.repositories',{workspaceId,page}).then(result=>{
      if (!active) return;
      setItems(previous=>updateRepositoryPage(previous,page,result.repositories));
      setHasMore(result.hasMore);
    }).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[workspaceId,login,page,retry]);
  const filtered:GitHubRepository[]=matchingRepositories(items,search);
  useEffect(()=>{if(open && index>=0)list.current?.querySelector<HTMLElement>(`[data-option-index="${index}"]`)?.scrollIntoView({block:'nearest'});},[open,index]);
  function show() {setOpen(true);setIndex(-1);setSearch('');}
  function pick(name:string) {onChange(name);setOpen(false);setIndex(-1);input.current?.focus();}
  return <div className="gh-picker" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false);}}>
    <label htmlFor={id}>GitHub 仓库</label>
    <div className="gh-picker-input">
      <input ref={input} id={id} value={value} type="text" required disabled={disabled} spellCheck={false} autoCapitalize="none" autoComplete="off"
        placeholder={login?'搜索仓库或粘贴 GitHub 链接':'owner/repository 或 GitHub 仓库链接'}
        role={login?'combobox':undefined} aria-autocomplete={login?'list':undefined} aria-expanded={login?open:undefined}
        aria-controls={login&&open?id+'-repos':undefined} aria-activedescendant={open&&index>=0?id+'-option-'+index:undefined}
        onFocus={()=>{if(login&&!open)show();}} onClick={()=>{if(login&&!open)show();}}
        onChange={e=>{const text=e.target.value;onChange(text);setSearch(text);setOpen(!!login);setIndex(-1);}}
        onKeyDown={e=>{
          if (!login) return;
          if (e.key==='ArrowDown'||e.key==='ArrowUp'){
            e.preventDefault();setOpen(true);
            setIndex(i=>filtered.length ? Math.max(0,Math.min(filtered.length-1,i+(e.key==='ArrowDown'?1:-1))) : -1);
          } else if(open&&e.key==='Enter'&&filtered[index]) {
            e.preventDefault();pick(filtered[index].fullName);
          } else if(open&&e.key==='Escape') {
            e.preventDefault();e.stopPropagation();setOpen(false);
          }
        }}/>
      {login&&<button type="button" aria-label={open?'收起仓库列表':'选择仓库'} aria-expanded={open} disabled={disabled}
        onMouseDown={e=>e.preventDefault()} onClick={()=>{if(open)setOpen(false);else {input.current?.focus();show();}}}><CaretDown size={16}/></button>}
    </div>
    {login&&open&&<div className="gh-picker-menu">
      <div ref={list} role="listbox" id={id+'-repos'} aria-label="GitHub 仓库列表" className="gh-picker-options">
        {filtered.map((repo,i)=><button key={repo.fullName} type="button" role="option" tabIndex={-1}
          id={id+'-option-'+i} data-option-index={i} aria-selected={repo.fullName===value}
          className={index===i?'highlighted':''} onMouseDown={e=>e.preventDefault()} onClick={()=>pick(repo.fullName)}>
          <span>{repo.fullName}</span><small>{repo.private&&<LockSimple size={12}/>} {repo.private?'私有':'公开'} · {repo.canPush?'可上传':'只读'}</small>
        </button>)}
      </div>
      {loading && <p role="status">正在读取仓库…</p>}
      {error && <p role="alert">{error} <button type="button" className="course-link" onClick={()=>setRetry(n=>n+1)}>重试</button></p>}
      {!loading&&!error&&!filtered.length && <p>{search.trim()?'当前列表没有匹配的仓库，可直接填写完整仓库名或链接。':'没有可列出的仓库，可直接粘贴链接。'}</p>}
      {!error&&hasMore&&<button type="button" className="course-link gh-more" disabled={loading} onMouseDown={e=>e.preventDefault()} onClick={()=>setPage(n=>n+1)}>加载更多仓库</button>}
    </div>}
  </div>;
}
