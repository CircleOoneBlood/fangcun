import {useEffect, useRef, useState} from 'react';
import {ArrowsClockwise, ArrowDown, ArrowUp, Check, Copy, FileText, BookOpen, SlidersHorizontal} from '@phosphor-icons/react';
import {Modal} from '../EditorChrome';
import {request} from '../api/client';
import {flushWorkspace, refreshWorkspaces, useWorkspaceStore} from '../model/workspace-store';
import {CourseChanges} from './CourseChanges';
import {GitHubConnection} from './GitHubConnection';
import type {NewBook} from './GitHubConnection';
import {ShareAccounts} from './ShareAccounts';
import {BookAccess} from './BookAccess';
import {bookTitle,joinLink,sharingError} from './repositories';
import type {ConnectionInput, CoursePreview, CourseStatus, GitHubAccount, Side} from './types';
import './course-sync.css';

type Props = {workspaceId:string; workspaceName:string; onClose:()=>void; onApplied:()=>void};
type Action = 'connect' | 'create' | 'disconnect' | 'pull' | 'push';


export function CourseSync({workspaceId, workspaceName, onClose, onApplied}:Props) {
  const [status, setStatus] = useState<CourseStatus|null>(null);
  const [manage, setManage] = useState(false);
  const [access,setAccess]=useState(false);
  const [accountMenu,setAccountMenu]=useState(false);
  const [loginRequest,setLoginRequest]=useState(0);
  const [account,setAccount]=useState<GitHubAccount|null>(null);
  const [confirmIdentity,setConfirmIdentity]=useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<CoursePreview|null>(null);
  const [current, setCurrent] = useState(false);
  const [focused, setFocused] = useState('');
  const [choices, setChoices] = useState<Record<string,Side>>({});
  const [action, setAction] = useState<Action|null>(null);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [retryStatus, setRetryStatus] = useState(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const previousPreview = useRef<CoursePreview|null>(null);
  const checkboxes = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    let active = true;
    setProgress('读取共享笔记本…'); setError('');
    request<CourseStatus>('course.status', {workspaceId}).then(info => {
      if (!active) return;
      setStatus(info); setSelected(info.selected || []);
      if(info.needsReconnect){setManage(true);setConfirmIdentity(true);setNotice('账号已更换，请确认要打开的共享笔记本。');}
    }).catch(e => { if (active) setError(sharingError(e)); })
      .finally(() => { if (active) setProgress(''); });
    return () => { active = false; };
  }, [workspaceId, retryStatus]);

  // The server retains one preview for each workspace. Run previews in order so
  // a slow response for an older selection cannot invalidate a newer preview.
  useEffect(() => {
    if (!status?.repository || manage) return;
    let active = true;
    setCurrent(false); setProgress('正在查看修改…'); setError('');
    const timer = setTimeout(() => {
      queue.current = queue.current.then(async () => {
        if (!active) return;
        try {
          await flushWorkspace(workspaceId);
          if (!active) return;
          const result = await request<CoursePreview>('course.preview', {workspaceId, selected});
          if (!active) return;
          const previous = previousPreview.current;
          const sameVersions = previous?.repository === result.repository && previous.head === result.head && previous.revision === result.revision;
          const keys = new Set(result.notes.flatMap(n=>n.changes.filter(c=>c.status==='conflict').map(c=>c.key)));
          setChoices(old => sameVersions ? Object.fromEntries(Object.entries(old).filter(([key])=>keys.has(key))) : {});
          previousPreview.current = result;
          const trimmed = result.selected.length !== selected.length;
          if (trimmed) setSelected(result.selected);
          setPreview(result); setCurrent(!trimmed);
          setFocused(old => result.notes.some(n=>n.id===old) ? old : result.notes.find(n=>result.selected.includes(n.id))?.id || result.notes[0]?.id || '');
        } catch(e) { if (active) setError(sharingError(e)); }
        finally { if (active) setProgress(''); }
      });
    }, 160);
    return () => { active = false; clearTimeout(timer); };
  }, [workspaceId, status, selected, reload, manage]);

  function editSelection(id:string, checked:boolean) {
    setCurrent(false); setNotice('');
    setSelected(old => checked ? [...new Set([...old, id])] : old.filter(other=>other!==id));
    if (checked) setFocused(id);
  }

  function opened(value:CourseStatus) {
    setPreview(null);setCurrent(false);setSelected(value.selected || []);setStatus(value);
    setManage(false);setAccess(false);setConfirmIdentity(false);setAccountMenu(false);
  }
  async function create(book:NewBook) {
    if(action)return;
    setAction('create');setError('');setNotice('');setProgress('正在创建共享笔记本…');
    try{
      await queue.current;
      const value=await request<CourseStatus & {created?:boolean}>('course.createBook',{workspaceId,...book});
      if(!alive.current)return;
      previousPreview.current=null;setChoices({});opened(value);setNotice(value.created===false?'已打开同名共享笔记本':'共享笔记本已创建。勾选笔记后，点「分享笔记」。');
    }catch(e){if(alive.current)setError(sharingError(e));}
    finally{if(alive.current){setAction(null);setProgress('');}}
  }
  async function connect(input:ConnectionInput) {
    if (action) return;
    setAction('connect'); setError(''); setNotice(''); setProgress('正在打开共享笔记本…');
    try {
      await queue.current;
      const value = await request<CourseStatus>('course.connect', {workspaceId, ...input});
      if (!alive.current) return;
      opened(value);setNotice('共享笔记本已打开');
    } catch(e) {
      const text = sharingError(e);
      if (alive.current) setError(input.token ? text.split(input.token).join('••••') : text);
    } finally { if (alive.current) {setAction(null); setProgress('');} }
  }

  async function disconnect() {
    if (action) return;
    setAction('disconnect'); setProgress('正在移除关联…'); setError(''); setNotice('');
    try {
      await queue.current;
      await request('course.disconnect', {workspaceId});
      if (!alive.current) return;
      setStatus({repository:null, authenticated:false, selected:[]}); setSelected([]); setCurrent(false); setPreview(null);
      previousPreview.current = null;
      setChoices({}); setManage(false);setConfirmIdentity(false);setAccess(false);setNotice('已移除共享笔记本关联');
    } catch(e) { if (alive.current) setError(sharingError(e)); }
    finally { if (alive.current) {setAction(null); setProgress('');} }
  }

  const included = preview?.notes.filter(n => selected.includes(n.id)) || [];
  const conflicts = included.flatMap(n => n.changes.filter(c=>c.status === 'conflict'));
  const remaining = conflicts.filter(c=>!choices[c.key]).length;
  const note = preview?.notes.find(n=>n.id===focused);

  function settings() {
    setError(''); setNotice(''); setProgress(''); setCurrent(false); setManage(true);
  }

  function changingIdentity() {
    if(!status?.repository)return;
    setCurrent(false);setManage(true);setConfirmIdentity(true);setAccess(false);
    previousPreview.current=null;setPreview(null);setChoices({});
    setNotice('请使用当前账号重新打开共享笔记本。');
  }
  async function apply(direction:'push'|'pull') {
    if (!current || !preview || action || remaining || confirmIdentity) return;
    if (!selected.length) {
      setNotice('先勾选要处理的笔记');
      checkboxes.current?.querySelector('input')?.focus();
      return;
    }
    if (direction === 'push' && !status?.authenticated) {
      settings(); setNotice('分享笔记需要编辑权限，请用受邀的账号打开共享笔记本。'); return;
    }
    setAction(direction); setNotice(''); setError(''); setProgress(direction==='push'?'正在分享笔记…':'正在获取更新…');
    let applied = false;
    try {
      await flushWorkspace(workspaceId);
      const priorNotes = useWorkspaceStore.getState().data.workspaces.find(w=>w.id===workspaceId)?.notes;
      const result = await request<{status:CourseStatus; changed:number}>('course.apply', {workspaceId, previewId:preview.previewId, direction, choices});
      applied = true;
      if (!alive.current) return;
      setCurrent(false);
      await refreshWorkspaces(true);
      if (priorNotes !== useWorkspaceStore.getState().data.workspaces.find(w=>w.id===workspaceId)?.notes) onApplied();
      setStatus(result.status); setSelected(result.status.selected || []);
      setNotice(`${direction==='push'?'分享完成':'已获取更新'} · ${result.changed} 篇笔记有更改`);
    } catch(e) {
      if (!alive.current) return;
      // A timeout can happen after GitHub has accepted a commit. Never replay
      // this preview; require a fresh comparison before another apply.
      setError((applied ? '修改已保存，重新读取本机笔记失败。' : '') + sharingError(e) + ' 请重新查看修改后再操作。');
      setCurrent(false); setChoices({});
    } finally { if (alive.current) {setProgress(''); setAction(null);} }
  }

  async function copyJoinLink(){
    const link=joinLink(status?.repository);
    if(!link)return;
    try{await navigator.clipboard.writeText(link);setError('');setNotice('加入链接已复制。对方可在「笔记共享」中打开。');}
    catch{setAccess(true);setNotice('请选择并复制加入链接。');}
  }
  const book=status && preview?.repository===status.repository ? {
    ...status,displayName:preview.displayName??status.displayName,private:preview.private??status.private,canAdmin:preview.canAdmin??status.canAdmin,
  } : status;
  const form = status && (!status.repository || manage);
  return <Modal title="笔记共享" subtitle={workspaceName} className="course-dialog" onClose={action ? undefined : onClose}>
    <div className="course-repo"><BookOpen size={20}/><div><strong>{book?.repository ? bookTitle(book) : '共享笔记本'}</strong></div>
      <span className="course-spacer"/>
      {status?.repository&&!form&&!access&&<button type="button" className="course-button share-copy" title="复制加入链接" aria-label="复制加入链接" disabled={!!action} onClick={copyJoinLink}><Copy size={15}/><span>复制加入链接</span></button>}
      <ShareAccounts workspaceId={workspaceId} loginRequest={loginRequest} account={account} onAccount={setAccount} open={accountMenu} setOpen={setAccountMenu}
        disabled={!!action} onBeforeSwitch={changingIdentity}/>
      {status?.repository && <button type="button" className="course-button" aria-expanded={access} disabled={!!action} onClick={()=>setAccess(!access)}><SlidersHorizontal size={15}/>共享设置</button>}
    </div>
    {access && status?.repository && <BookAccess key={status.repository} status={book} manage={!!form} disabled={!!action}
      onNotice={text=>{setError('');setNotice(text);}} onManage={()=>{setAccess(false);settings();}}/>}
    {form ? <GitHubConnection key={(status.repository || 'new')+'/'+(account?.login||'guest')} workspaceId={workspaceId} status={status} account={account}
      onAccounts={()=>{setAccountMenu(true);if(!account?.login)setLoginRequest(n=>n+1);}} disabled={!!action} onConnect={connect} onCreate={create} onDisconnect={disconnect}
      onBack={status.repository&&!confirmIdentity?()=>{setManage(false);setError('');setNotice('');}:undefined}/> : status?.repository ? <>
      <div className="course-columns">
        <section className="course-notes" aria-label="共享笔记" ref={checkboxes}>
          <h3>选择笔记 <span>{selected.length} 篇已选</span></h3>
          {preview?.notes.map(n => <div className={`course-note ${focused===n.id?'focused':''}`} key={n.id}>
            <input type="checkbox" aria-label={`选择笔记：${n.title}`} checked={selected.includes(n.id)} onChange={e=>editSelection(n.id,e.target.checked)} disabled={!!action}/>
            <button type="button" aria-pressed={n.id===focused} onClick={()=>setFocused(n.id)}><span>{n.title || '未命名笔记'}</span><small>{n.local && n.remote ? '本机和共享本' : n.local ? '仅在本机' : n.remote ? '仅在共享本' : '上次共享'}</small></button>
          </div>)}
          {preview && !preview.notes.length && <p className="course-hint">还没有笔记。在本机新建笔记后即可分享。</p>}
        </section>
        <section className="course-inspect" aria-label="两份笔记的不同">
          {note ? <><header className="course-note-heading"><FileText size={19}/><h3>{note.title || '未命名笔记'}</h3></header>
            {!selected.includes(note.id) ? <p className="course-empty">勾选这篇笔记后，可查看两份笔记的不同。</p> : current ? <CourseChanges key={`${preview.previewId}/${note.id}`} note={note} choices={choices} choose={(key,side)=>setChoices(old=>({...old,[key]:side}))} context={{workspaceId,previewId:preview.previewId,noteId:note.id}}/> : <p className="course-empty">{progress || '点「查看修改」读取最新内容。'}</p>}
          </> : <p className="course-empty">{progress || '在左侧选择笔记查看修改。'}</p>}
        </section>
      </div>
      <div className="course-toolbar"><button type="button" className="course-button" disabled={!!action} onClick={()=>{setCurrent(false);setNotice('');setReload(n=>n+1);}}><ArrowsClockwise size={15}/>查看修改</button>
        <div className="course-spacer"/>{remaining>0 && current && <span className="course-count">还有 {remaining} 处需选择保留的版本</span>}
        <button type="button" className="course-button" disabled={!current || !!action || remaining>0} onClick={()=>apply('pull')}><ArrowDown size={15}/>获取更新</button>
        <button type="button" className="course-button primary" disabled={!current || !!action || remaining>0} onClick={()=>apply('push')}><ArrowUp size={15}/>分享笔记</button>
      </div>
    </> : null}
    {(error || progress || notice) && <div className={`course-feedback ${error?'error':''}`} aria-live="polite">
      {error || progress || <><Check size={15}/>{notice}</>}
      {error && !status && <button type="button" className="course-link" onClick={()=>setRetryStatus(n=>n+1)}>重试</button>}
    </div>}
  </Modal>;
}
