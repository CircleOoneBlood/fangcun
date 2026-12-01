import {useEffect, useId, useRef, useState} from 'react';
import {CaretDown, Check, Plus, UserCircle} from '@phosphor-icons/react';
import {request} from '../api/client';
import type {GitHubAccount} from './types';
import {sharingError} from './repositories';

type KnownAccount={login:string; active:boolean};
type DeviceLogin={verificationUrl:string;userCode:string;login:string|null;loginAttempt?:string};
type Props={
  workspaceId:string; loginRequest:number; account:GitHubAccount|null; onAccount:(account:GitHubAccount)=>void;
  open:boolean; setOpen:(value:boolean)=>void; disabled:boolean; onBeforeSwitch:()=>void;
};

export function ShareAccounts({workspaceId,loginRequest,account,onAccount,open,setOpen,disabled,onBeforeSwitch}:Props) {
  const id=useId();
  const area=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const mounted=useRef(true);
  const lastRequest=useRef(loginRequest);
  const [known,setKnown]=useState<KnownAccount[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [pending,setPending]=useState<DeviceLogin|null>(null);
  const [expired,setExpired]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const lastLogin=useRef<string|null|undefined>(undefined);
  const changed=useRef(onBeforeSwitch);
  changed.current=onBeforeSwitch;
  function accept(info:GitHubAccount) {
    if(lastLogin.current!==undefined && lastLogin.current!==info.login)changed.current();
    lastLogin.current=info.login;onAccount(info);
  }
  function close() {setOpen(false);trigger.current?.focus();}
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{
    let active=true;
    async function load(){
      try{
        const info=await request<GitHubAccount>('course.account',{workspaceId});
        if(!active)return;
        accept(info);
        if(open && info.available) {
          const list=await request<{accounts:KnownAccount[]}>('course.accounts',{workspaceId});
          if(active)setKnown(list.accounts);
        }
      }catch(e){if(active)setError(sharingError(e,true));}
    }
    load();
    return()=>{active=false;};
  },[workspaceId,open,refresh]);
  useEffect(()=>{
    if(!open)return;
    const dismiss=(event:PointerEvent)=>{if(event.target instanceof Node&&!area.current?.contains(event.target))setOpen(false);};
    document.addEventListener('pointerdown',dismiss);
    return()=>document.removeEventListener('pointerdown',dismiss);
  },[open,setOpen]);
  useEffect(()=>{
    if(!pending||expired)return;
    let active=true;
    let timer:ReturnType<typeof setTimeout>;
    const until=Date.now()+5*60_000;
    async function poll(){
      try{
        const info=await request<GitHubAccount>('course.account',{workspaceId});
        if(!active)return;
        const sameAttempt=pending.loginAttempt ? info.loginAttempt===pending.loginAttempt : true;
        if(sameAttempt && info.loginError) {setError(info.loginError);setPending(null);return;}
        if(sameAttempt && (info.authorizedLogin || (!pending.loginAttempt && info.login))) {
          const selected=info.authorizedLogin && info.authorizedLogin!==info.login ?
            await request<GitHubAccount>('course.switchAccount',{workspaceId,login:info.authorizedLogin}) : info;
          if(!active)return;
          accept(selected);setPending(null);setError('');setRefresh(n=>n+1);setOpen(false);return;
        }
      }catch(e){if(active)setError(sharingError(e,true));}
      if(!active)return;
      if(Date.now()>=until)setExpired(true);else timer=setTimeout(poll,3500);
    }
    timer=setTimeout(poll,3500);
    return()=>{active=false;clearTimeout(timer);};
  },[pending,workspaceId,expired,refresh]);

  async function switchAccount(login:string) {
    if(disabled||busy)return;
    if(login===account?.login){close();return;}
    onBeforeSwitch();setBusy(true);setError('');setPending(null);
    try{
      const info=await request<GitHubAccount>('course.switchAccount',{workspaceId,login});
      if(!mounted.current)return;
      accept(info);setRefresh(n=>n+1);close();
    }catch(e){if(mounted.current)setError(sharingError(e,true));}
    finally{if(mounted.current)setBusy(false);}
  }
  async function startLogin(){
    if(disabled||busy)return;
    onBeforeSwitch();setBusy(true);setError('');setPending(null);setExpired(false);
    try{
      const addAccount=Boolean(account?.login);
      const flow=await request<DeviceLogin>('course.login',{workspaceId,addAccount});
      if(!mounted.current)return;
      if(flow.login&&!flow.userCode && (!addAccount || flow.login!==account?.login)) {
        accept({available:true,login:flow.login});setRefresh(n=>n+1);close();return;
      }
      if(flow.verificationUrl!=='https://github.com/login/device' || !flow.userCode || (addAccount&&!flow.loginAttempt)) {
        throw Error('无法取得 GitHub 授权页面，请重试。');
      }
      setPending(flow);
    }catch(e){if(mounted.current)setError(sharingError(e,true));}
    finally{if(mounted.current)setBusy(false);}
  }
  useEffect(()=>{
    if(loginRequest===lastRequest.current)return;
    lastRequest.current=loginRequest;
    if(!account?.login&&account?.available!==false&&!pending)startLogin();
  },[loginRequest]);
  const user=account?.login;
  const accounts=known.length?known:user?[{login:user,active:true}]:[];
  return <div className="share-accounts" ref={area} onKeyDown={e=>{if(open&&e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}}}>
    <button type="button" className="share-account-trigger" ref={trigger} aria-label={user?'共享账号：'+user:'登录共享账号'} aria-expanded={open}
      aria-controls={open?id:undefined} disabled={disabled} onClick={()=>{setError('');setOpen(!open);if(!open&&!user&&account?.available&&!pending)startLogin();}}>
      {user?<span className="share-avatar" aria-hidden="true">{user[0].toUpperCase()}</span>:<UserCircle size={21}/>}
      <span>{user?'@'+user:'登录'}</span><CaretDown size={12}/>
    </button>
    {open&&<section id={id} className="share-account-menu" aria-label="共享账号管理">
      <h3>我的账号</h3>
      {accounts.map(item=><button className="share-account-item" type="button" key={item.login} aria-pressed={item.login===user}
        disabled={disabled||busy||!!pending} onClick={()=>switchAccount(item.login)}>
        <span className="share-avatar" aria-hidden="true">{item.login[0].toUpperCase()}</span><span>{item.login}</span>{item.login===user&&<Check size={16}/>}
      </button>)}
      {!pending&&account?.available!==false&&<button type="button" className="share-account-item" disabled={disabled||busy} onClick={startLogin}>
        <Plus size={17}/>{busy?'正在处理…':user?'登录其他账号':'使用 GitHub 登录'}</button>}
      {!pending && <p className="course-hint">{account?.available===false?<><a className="course-token-link" href="https://cli.github.com/" target="_blank" rel="noopener noreferrer">安装 GitHub 登录工具</a> 后刷新账号。</>:'共享使用 GitHub 授权。'}</p>}
      {pending&&<div className="gh-authorization"><p>在 <a href={pending.verificationUrl} className="course-token-link" target="_blank" rel="noopener noreferrer">GitHub 授权页面</a> 输入一次性代码</p>
        <code aria-label="一次性授权码">{pending.userCode}</code><p role="status">{expired?'等待已结束，请刷新账号或重新登录。':'等待浏览器授权…'}</p>
        {!!user&&<p>新账号登录后，也会成为本机 GitHub CLI 的默认账号。方寸内切换已登录账号仅影响方寸。</p>}
        {expired&&<button type="button" className="course-link" onClick={startLogin}>重新登录</button>}
      </div>}
      {error&&<p className="gh-error" role="alert">{error}</p>}
      <button type="button" className="course-link" disabled={busy||disabled} onClick={()=>{setError('');setExpired(false);setRefresh(n=>n+1);}}>刷新账号</button>
    </section>}
  </div>;
}
