import {useState} from 'react';
import {BookOpen, Notebook, Plus} from '@phosphor-icons/react';
import {RepositoryPicker} from './RepositoryPicker';
import type {AuthMode, ConnectionInput, CourseStatus, GitHubAccount} from './types';

export type NewBook={name:string;visibility:'private'|'public';accountLogin:string};
type Props={
  workspaceId:string; status:CourseStatus; disabled:boolean; account:GitHubAccount|null;
  onAccounts:()=>void; onCreate:(book:NewBook)=>Promise<void>; onConnect:(data:ConnectionInput)=>Promise<void>;
  onDisconnect:()=>Promise<void>; onBack?:()=>void;
};

export function GitHubConnection({workspaceId,status,disabled,account,onAccounts,onCreate,onConnect,onDisconnect,onBack}:Props) {
  const [tab,setTab]=useState<'open'|'create'>('open');
  const [repository,setRepository]=useState(status.repository || '');
  const [name,setName]=useState('');
  const [visibility,setVisibility]=useState<'private'|'public'>('private');
  const [method,setMethod]=useState<'default'|'anonymous'|'token'>('default');
  const [token,setToken]=useState('');
  const [confirmDisconnect,setConfirmDisconnect]=useState(false);
  const mode:AuthMode=method==='default' ? (account?.login?'github':'anonymous') : method;
  const canOpen=repository.trim() && (method!=='default'||Boolean(account)) && (mode!=='token'||token.trim());
  async function submit(event:React.FormEvent){
    event.preventDefault();
    if(disabled) return;
    if(tab==='create') {
      if(name.trim()&&account?.login)await onCreate({name:name.trim(),visibility,accountLogin:account.login});
      return;
    }
    if(!canOpen)return;
    const input:ConnectionInput={repository:repository.trim(),authMode:mode};
    if(mode==='token')input.token=token.trim();
    if(mode==='github')input.accountLogin=account.login;
    setToken('');
    await onConnect(input);
  }
  return <form className="course-form book-form" onSubmit={submit}>
    <div className="book-switch" role="group" aria-label="选择笔记本操作">
      <button type="button" disabled={disabled} aria-pressed={tab==='open'} onClick={()=>setTab('open')}><BookOpen size={17}/>打开已有笔记本</button>
      <button type="button" disabled={disabled} aria-pressed={tab==='create'} onClick={()=>setTab('create')}><Plus size={16}/>新建共享笔记本</button>
    </div>
    {tab==='open'?<>
      <RepositoryPicker key={mode+'/'+(account?.login||'')} workspaceId={workspaceId} login={mode==='github'?account?.login:null}
        connected={status.repository} connectedTitle={status.displayName} value={repository} onChange={setRepository} disabled={disabled}/>
      {!account?.login && account && <p className="course-hint">公开笔记本可直接查看。打开私密笔记本或分享自己的笔记，需要 <button type="button" className="course-link" onClick={onAccounts}>登录账号</button>。</p>}
      <details className="gh-other" onToggle={e=>{if(!e.currentTarget.open){setMethod('default');setToken('');}}}>
        <summary>其他打开方式</summary>
        <fieldset className="gh-modes" disabled={disabled}><legend>访问方式</legend>
          <label><input type="radio" name="share-method" checked={method==='default'} onChange={()=>{setMethod('default');setToken('');}}/>{account?.login?'使用当前账号':'默认方式'}</label>
          <label><input type="radio" name="share-method" checked={method==='anonymous'} onChange={()=>{setMethod('anonymous');setToken('');}}/>只查看公开笔记本</label>
          <label><input type="radio" name="share-method" checked={method==='token'} onChange={()=>setMethod('token')}/>使用 GitHub 访问令牌</label>
        </fieldset>
        {mode==='token'&&<div className="gh-token">
          <label>个人访问令牌<input type="password" value={token} onChange={e=>setToken(e.target.value)} disabled={disabled} autoComplete="off" spellCheck={false}/></label>
          <p className="course-hint">在 GitHub 为目标笔记本选择 Contents 读取或读写权限。令牌仅用于本次会话。 <a className="course-token-link" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">创建令牌</a></p>
          <details className="course-token-help"><summary>受邀协作者的授权</summary><p>个人项目受邀协作者或组织外部协作者，可在允许时使用 classic 令牌。公开项目选 <code>public_repo</code>，私密项目选 <code>repo</code>。</p>
            <a className="course-token-link" href="https://github.com/settings/tokens/new" target="_blank" rel="noopener noreferrer">在 GitHub 创建 classic 令牌</a>
          </details>
        </div>}
      </details>
    </>:<>
      <label>笔记本名称<input type="text" value={name} onChange={e=>setName(e.target.value)} placeholder="例如：读书笔记" disabled={disabled} required/></label>
      <fieldset className="book-visibility" disabled={disabled}><legend>谁可以查看</legend>
        <label><input type="radio" name="book-visibility" checked={visibility==='private'} onChange={()=>setVisibility('private')}/>仅受邀的人</label>
        <label><input type="radio" name="book-visibility" checked={visibility==='public'} onChange={()=>setVisibility('public')}/>所有人</label>
      </fieldset>
      <p className="course-hint">创建后，在本机勾选要分享的笔记。</p>
      {!account?.login && <button type="button" className="course-link" onClick={onAccounts}>登录后创建共享笔记本</button>}
    </>}
    {confirmDisconnect&&<p className="course-hint">移除关联会清除本机的共享选择和上次共享记录。笔记本里的内容会保留。</p>}
    <div className="course-form-actions">
      {status.repository&&<button type="button" className="course-link" disabled={disabled} onClick={()=>confirmDisconnect?onDisconnect():setConfirmDisconnect(true)}>{confirmDisconnect?'确认移除':'移除关联'}</button>}
      <div className="course-spacer"/>
      {onBack&&<button type="button" className="course-button" disabled={disabled} onClick={onBack}>返回</button>}
      <button type="submit" className="course-button primary" disabled={disabled||(tab==='create'?(!name.trim()||!account?.login):!canOpen)}>
        {tab==='create'?<><Notebook size={15}/>创建笔记本</>:'打开笔记本'}
      </button>
    </div>
  </form>;
}
