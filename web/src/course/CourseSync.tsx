import {useEffect, useRef, useState} from 'react';
import {ArrowsClockwise, ArrowDown, ArrowUp, Check, FileText, GitBranch, GithubLogo, SlidersHorizontal} from '@phosphor-icons/react';
import {Modal} from '../EditorChrome';
import {request} from '../api/client';
import {flushWorkspace, refreshWorkspaces, useWorkspaceStore} from '../model/workspace-store';
import {CourseChanges} from './CourseChanges';
import {GitHubConnection} from './GitHubConnection';
import type {ConnectionInput, CoursePreview, CourseStatus, Side} from './types';
import './course-sync.css';

type Props = {workspaceId:string; workspaceName:string; onClose:()=>void; onApplied:()=>void};
type Action = 'connect' | 'disconnect' | 'pull' | 'push';

function message(error:unknown) {
  return error instanceof Error ? error.message : '操作失败，请重试';
}

export function CourseSync({workspaceId, workspaceName, onClose, onApplied}:Props) {
  const [status, setStatus] = useState<CourseStatus|null>(null);
  const [manage, setManage] = useState(false);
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
    setProgress('读取仓库…'); setError('');
    request<CourseStatus>('course.status', {workspaceId}).then(info => {
      if (!active) return;
      setStatus(info); setSelected(info.selected || []);
    }).catch(e => { if (active) setError(message(e)); })
      .finally(() => { if (active) setProgress(''); });
    return () => { active = false; };
  }, [workspaceId, retryStatus]);

  // The server retains one preview for each workspace. Run previews in order so
  // a slow response for an older selection cannot invalidate a newer preview.
  useEffect(() => {
    if (!status?.repository || manage) return;
    let active = true;
    setCurrent(false); setProgress('正在比较共享笔记…'); setError('');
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
        } catch(e) { if (active) setError(message(e)); }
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

  async function connect(input:ConnectionInput) {
    if (action) return;
    setAction('connect'); setError(''); setNotice(''); setProgress('正在连接 GitHub…');
    try {
      await queue.current;
      const value = await request<CourseStatus>('course.connect', {workspaceId, ...input});
      if (!alive.current) return;
      setPreview(null); setCurrent(false); setSelected(value.selected || []); setStatus(value); setManage(false);
      setNotice('仓库已连接');
    } catch(e) {
      const text = message(e);
      if (alive.current) setError(input.token ? text.split(input.token).join('••••') : text);
    } finally { if (alive.current) {setAction(null); setProgress('');} }
  }

  async function disconnect() {
    if (action) return;
    setAction('disconnect'); setProgress('断开连接…'); setError(''); setNotice('');
    try {
      await queue.current;
      await request('course.disconnect', {workspaceId});
      if (!alive.current) return;
      setStatus({repository:null, authenticated:false, selected:[]}); setSelected([]); setCurrent(false); setPreview(null);
      previousPreview.current = null;
      setChoices({}); setManage(false); setNotice('仓库已断开');
    } catch(e) { if (alive.current) setError(message(e)); }
    finally { if (alive.current) {setAction(null); setProgress('');} }
  }

  const included = preview?.notes.filter(n => selected.includes(n.id)) || [];
  const conflicts = included.flatMap(n => n.changes.filter(c=>c.status === 'conflict'));
  const remaining = conflicts.filter(c=>!choices[c.key]).length;
  const note = preview?.notes.find(n=>n.id===focused);

  function settings() {
    setError(''); setNotice(''); setProgress(''); setCurrent(false); setManage(true);
  }

  async function apply(direction:'push'|'pull') {
    if (!current || !preview || action || remaining) return;
    if (!selected.length) {
      setNotice('先勾选要同步的笔记');
      checkboxes.current?.querySelector('input')?.focus();
      return;
    }
    if (direction === 'push' && !status?.authenticated) {
      settings(); setNotice('上传前请连接有仓库写入权限的 GitHub 账号'); return;
    }
    setAction(direction); setNotice(''); setError(''); setProgress(direction==='push'?'上传并合并笔记…':'拉取并合并笔记…');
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
      setNotice(`${direction==='push'?'上传完成':'拉取完成'} · ${result.changed} 篇笔记有更改`);
    } catch(e) {
      if (!alive.current) return;
      // A timeout can happen after GitHub has accepted a commit. Never replay
      // this preview; require a fresh comparison before another apply.
      setError((applied ? '同步已完成，重新读取工作区失败。' : '') + message(e) + '。请刷新对比后再操作。');
      setCurrent(false); setChoices({});
    } finally { if (alive.current) {setProgress(''); setAction(null);} }
  }

  const connectedLogin = status?.login || status?.accountLogin;
  const form = status && (!status.repository || manage);
  return <Modal title="GitHub 同步" subtitle={workspaceName} className="course-dialog" onClose={action ? undefined : onClose}>
    {form ? <GitHubConnection key={status.repository || 'new'} workspaceId={workspaceId} status={status} disabled={!!action} onConnect={connect} onDisconnect={disconnect}
      onBack={()=>{setManage(false);setError('');setNotice('');}}/> : status?.repository ? <>
      <div className="course-repo"><GithubLogo size={21}/><div><strong>{status.repository.replace(/^https:\/\/github\.com\//i,'')}</strong>
        {preview?.branch && <small><GitBranch size={13}/>{preview.branch}</small>}</div>
        <span className="course-spacer"/><small className="course-readonly">{status.needsReconnect ? '登录已变更' : connectedLogin ? '@'+connectedLogin : status.authenticated ? '已授权' : '匿名读取'}</small><button type="button" className="course-button" disabled={!!action} onClick={settings}><SlidersHorizontal size={15}/>连接设置</button>
      </div>
      <div className="course-columns">
        <section className="course-notes" aria-label="共享笔记" ref={checkboxes}>
          <h3>共享笔记 <span>{selected.length} 篇已选</span></h3>
          {preview?.notes.map(n => <div className={`course-note ${focused===n.id?'focused':''}`} key={n.id}>
            <input type="checkbox" aria-label={`共享笔记：${n.title}`} checked={selected.includes(n.id)} onChange={e=>editSelection(n.id,e.target.checked)} disabled={!!action}/>
            <button type="button" aria-pressed={n.id===focused} onClick={()=>setFocused(n.id)}><span>{n.title || '未命名笔记'}</span><small>{n.local && n.remote ? '本机和仓库' : n.local ? '仅本机' : n.remote ? '仅仓库' : '上次同步'}</small></button>
          </div>)}
          {preview && !preview.notes.length && <p className="course-hint">本机和仓库中还没有可共享的笔记。</p>}
        </section>
        <section className="course-inspect" aria-label="笔记差异">
          {note ? <><header className="course-note-heading"><FileText size={19}/><h3>{note.title || '未命名笔记'}</h3></header>
            {!selected.includes(note.id) ? <p className="course-empty">勾选这篇笔记后查看差异。</p> : current ? <CourseChanges key={`${preview.previewId}/${note.id}`} note={note} choices={choices} choose={(key,side)=>setChoices(old=>({...old,[key]:side}))} context={{workspaceId,previewId:preview.previewId,noteId:note.id}}/> : <p className="course-empty">{progress || '刷新对比以查看最新更改。'}</p>}
          </> : <p className="course-empty">{progress || '在左侧选择笔记查看差异。'}</p>}
        </section>
      </div>
      <div className="course-toolbar"><button type="button" className="course-button" disabled={!!action} onClick={()=>{setCurrent(false);setNotice('');setReload(n=>n+1);}}><ArrowsClockwise size={15}/>刷新对比</button>
        <div className="course-spacer"/>{remaining>0 && current && <span className="course-count">还有 {remaining} 处冲突待选择</span>}
        <button type="button" className="course-button" disabled={!current || !!action || remaining>0} onClick={()=>apply('pull')}><ArrowDown size={15}/>拉取更新</button>
        <button type="button" className="course-button primary" disabled={!current || !!action || remaining>0} onClick={()=>apply('push')}><ArrowUp size={15}/>上传更改</button>
      </div>
    </> : null}
    {(error || progress || notice) && <div className={`course-feedback ${error?'error':''}`} aria-live="polite">
      {error || progress || <><Check size={15}/>{notice}</>}
      {error && !status && <button type="button" className="course-link" onClick={()=>setRetryStatus(n=>n+1)}>重试</button>}
    </div>}
  </Modal>;
}
