import {useEffect, useRef, useState} from 'react';
import {ArrowsClockwise, GithubLogo, Plugs} from '@phosphor-icons/react';
import {request} from '../api/client';
import {RepositoryPicker} from './RepositoryPicker';
import type {AuthMode, ConnectionInput, CourseStatus, GitHubAccount} from './types';

type Props = {
  workspaceId:string; status:CourseStatus; disabled:boolean;
  onConnect:(data:ConnectionInput)=>Promise<void>; onDisconnect:()=>Promise<void>; onBack:()=>void;
};
type DeviceLogin = {verificationUrl:string;userCode:string;login:string|null};

export function GitHubConnection({workspaceId,status,disabled,onConnect,onDisconnect,onBack}:Props) {
  const [account,setAccount]=useState<GitHubAccount|null>(null);
  const [repository,setRepository]=useState(status.repository || '');
  const [mode,setMode]=useState<AuthMode>('github');
  const [more,setMore]=useState(false);
  const [token,setToken]=useState('');
  const [confirmDisconnect,setConfirmDisconnect]=useState(false);
  const [login,setLogin]=useState<DeviceLogin|null>(null);
  const [starting,setStarting]=useState(false);
  const [checking,setChecking]=useState(false);
  const [timeout,setTimeoutReached]=useState(false);
  const [error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  const alive=useRef(true);
  const busy=disabled||starting;
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);

  useEffect(()=>{
    let active=true;
    setChecking(true);setError('');
    request<GitHubAccount>('course.account',{workspaceId}).then(value=>{
      if (!active) return;
      setAccount(value);
      if (value.login) {setLogin(null);setTimeoutReached(false);}
    }).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setChecking(false);});
    return()=>{active=false;};
  },[workspaceId,refresh]);

  useEffect(()=>{
    if (!login || account?.login || timeout) return;
    let active=true;
    const until=Date.now()+5*60_000;
    let timer:ReturnType<typeof setTimeout>;
    async function poll(){
      try {
        const value=await request<GitHubAccount>('course.account',{workspaceId});
        if (!active) return;
        setAccount(value);
        if (value.login) {setLogin(null);setError('');return;}
      } catch(e) { if(active)setError((e as Error).message); }
      if (!active) return;
      if (Date.now()>=until) { setTimeoutReached(true);return; }
      timer=setTimeout(poll,4000);
    }
    timer=setTimeout(poll,4000);
    return()=>{active=false;clearTimeout(timer);};
  },[workspaceId,login,account?.login,timeout]);

  async function signIn(){
    if(busy)return;
    setStarting(true);setError('');setLogin(null);setTimeoutReached(false);
    try {
      const info=await request<DeviceLogin>('course.login',{workspaceId});
      if(!alive.current)return;
      if(info.login){setAccount({available:true,login:info.login});setRefresh(n=>n+1);return;}
      const link=new URL(info.verificationUrl);
      if (link.origin!=='https://github.com' || link.username || link.password || link.pathname!=='/login/device' || !info.userCode) {
        throw Error('无法取得 GitHub 授权页面，请重新登录。');
      }
      setLogin(info);
    }catch(e){if(alive.current)setError((e as Error).message);}
    finally{if(alive.current)setStarting(false);}
  }
  function closeOther(){
    setMore(false);setMode('github');setToken('');
  }
  async function submit(event:React.FormEvent){
    event.preventDefault();
    if(busy||!repository.trim()||(mode==='github'&&!account?.login)||(mode==='token'&&!token.trim()))return;
    const input:ConnectionInput={repository:repository.trim(),authMode:mode};
    if(mode==='token')input.token=token.trim();
    if(mode==='github')input.accountLogin=account.login;
    setToken('');
    await onConnect(input);
  }

  return <form className="course-form" onSubmit={submit}>
    <div className="gh-account">
      <GithubLogo size={24} aria-hidden="true"/>
      <div><span>GitHub 账号</span><strong>{account?.login?'@'+account.login:checking?'正在读取账号…':account?.available===false?'未检测到 GitHub CLI':'未登录'}</strong></div>
      <button type="button" className="course-link" disabled={busy||checking} title="刷新 GitHub 账号" aria-label="刷新 GitHub 账号" onClick={()=>setRefresh(n=>n+1)}><ArrowsClockwise size={16}/></button>
    </div>
    {!account?.login && <div className="gh-signin">
      {account?.available===false?<p className="course-hint"><a className="course-token-link" href="https://cli.github.com/" target="_blank" rel="noopener noreferrer">安装 GitHub CLI</a> 后刷新账号，或使用下方的其他连接方式。</p>:
        !checking&&!login&&<button className="course-button" type="button" onClick={signIn} disabled={busy}>{starting?'正在启动登录…':'登录 GitHub'}</button>}
      {login&&<div className="gh-authorization"><p>在 <a href={login.verificationUrl} className="course-token-link" target="_blank" rel="noopener noreferrer">GitHub 授权页面</a> 输入一次性代码</p>
        <code aria-label="GitHub 一次性代码">{login.userCode}</code>
        <p role="status">{timeout?'授权等待已结束，可刷新账号或重新登录。':'等待浏览器授权…'}</p>
        {timeout&&<button className="course-link" type="button" onClick={signIn} disabled={busy}>重新登录</button>}
      </div>}
    </div>}
    {error && <p className="gh-error" role="alert">{error}</p>}
    <RepositoryPicker key={mode+'/'+(account?.login||'')} workspaceId={workspaceId} login={mode==='github'?account?.login:null}
      value={repository} onChange={setRepository} disabled={disabled}/>
    <details className="gh-other" open={more} onToggle={e=>{
      const open=e.currentTarget.open;
      if(!open)closeOther();else setMore(true);
    }}>
      <summary>其他连接方式</summary>
      <fieldset className="gh-modes" disabled={disabled}><legend>连接身份</legend>
        <label><input type="radio" name="github-connection-mode" checked={mode==='github'} onChange={()=>{setMode('github');setToken('');}}/>GitHub 账号</label>
        <label><input type="radio" name="github-connection-mode" checked={mode==='anonymous'} onChange={()=>{setMode('anonymous');setToken('');}}/>匿名读取公开仓库</label>
        <label><input type="radio" name="github-connection-mode" checked={mode==='token'} onChange={()=>setMode('token')}/>个人访问令牌</label>
      </fieldset>
      {mode==='token'&&<div className="gh-token">
        <label>GitHub 个人访问令牌<input type="password" value={token} onChange={e=>setToken(e.target.value)} disabled={disabled} placeholder="github_pat_…" autoComplete="off" spellCheck={false}/></label>
        <p className="course-hint">为仓库选择 Contents 读取或读写权限。令牌仅用于本次应用会话。 <a className="course-token-link" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">在 GitHub 创建令牌</a></p>
        <details className="course-token-help"><summary>受邀协作者的令牌</summary><p>个人仓库的受邀协作者和组织仓库的外部协作者，需要在仓库允许使用 classic 令牌时选择该类型。公开仓库选 <code>public_repo</code>，私有仓库选 <code>repo</code>。</p>
          <a className="course-token-link" href="https://github.com/settings/tokens/new" target="_blank" rel="noopener noreferrer">在 GitHub 创建 classic 令牌</a>
        </details>
      </div>}
    </details>
    {confirmDisconnect&&<p className="course-hint">断开会清除这个工作区的共享选择和上次同步记录。已共享的笔记仍保存在 GitHub 仓库。</p>}
    <div className="course-form-actions">
      {status.repository&&<button type="button" className="course-link" disabled={busy} onClick={()=>confirmDisconnect?onDisconnect():setConfirmDisconnect(true)}><Plugs size={15}/>{confirmDisconnect?'确认断开':'断开连接'}</button>}
      <div className="course-spacer"/>
      {status.repository&&<button type="button" className="course-button" disabled={busy} onClick={onBack}>返回对比</button>}
      <button type="submit" className="course-button primary" disabled={busy||!repository.trim()||(mode==='github'&&!account?.login)||(mode==='token'&&!token.trim())}>{status.repository?'保存连接':'连接仓库'}</button>
    </div>
  </form>;
}
