import {useMemo, useState} from 'react';
import {ArrowsDownUp, Code, FileText, Image as ImageIcon, TextT} from '@phosphor-icons/react';
import {request} from '../api/client';
import {compareLines} from './line-diff';
import {sharingError} from './repositories';
import type {CourseChange, CourseNote, CoursePage, Side} from './types';

const sides = {base:'上次共享', local:'我的笔记', remote:'共享笔记本'};
const sourceStatus = {local:'我的修改', remote:'共享本的修改', both:'双方均有修改', conflict:'两边都改过'};
const blockTypes = {markdown:'文本', code:'Python', image:'图片', title:'标题'};
type Context = {workspaceId: string; previewId: string; noteId: string; pages?:CoursePage[]};

function TextDiff({before, after, from, to}:{before:string|null; after:string|null; from:string; to:string}) {
  const lines = useMemo(() => {
    const all = compareLines(before, after);
    const result: {kind:string; text:string}[] = [];
    for (let i = 0; i < all.length;) {
      if (all[i].kind !== 'same') { result.push(all[i++]); continue; }
      let end = i + 1;
      while (end < all.length && all[end].kind === 'same') end++;
      const count = end - i;
      if (count <= 5) result.push(...all.slice(i, end));
      else {
        result.push(...all.slice(i, i + 2), {kind:'gap', text:`… ${count - 4} 行相同 …`}, ...all.slice(end - 2, end));
      }
      i = end;
    }
    return result;
  }, [before, after]);
  const [limit, setLimit] = useState(100);
  return <div className="course-code">
    <div className="course-code-key"><span>− {from}</span><span>+ {to}</span></div>
    <pre>{lines.slice(0, limit).map((line, i) => <span key={i} className={`course-line ${line.kind}`}><i aria-hidden="true">{line.kind === 'remove' ? '−' : line.kind === 'add' ? '+' : ' '}</i>{line.text || '\u00a0'}</span>)}</pre>
    {lines.length > limit && <button type="button" className="course-link" onClick={() => setLimit(limit + 100)}>更多行（剩余 {lines.length - limit} 行）</button>}
  </div>;
}

function ImageValue({file, context}:{file:string; context:Context}) {
  const [image, setImage] = useState('');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function toggle() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (image) return;
    setLoading(true); setError('');
    try {
      const {dataUrl} = await request<{dataUrl:string}>('course.image', {workspaceId:context.workspaceId,previewId:context.previewId,noteId:context.noteId,filename:file.slice(7)});
      if (!/^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(dataUrl)) throw Error('无法预览此图片格式');
      setImage(dataUrl);
    } catch (e) { setError(sharingError(e)); }
    finally { setLoading(false); }
  }
  return <div className="course-image"><code>{file}</code><button className="course-link" type="button" aria-expanded={open} onClick={toggle}><ImageIcon size={14}/>{open?'收起图片':'查看图片'}</button>
    {open && (image ? <img alt="笔记图片预览" src={image}/> : <span role={error?'alert':'status'}>{error || (loading?'加载图片…':'')}</span>)}
  </div>;
}

function record(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}
function entries(value: unknown): [string, Record<string,unknown>][] {
  if (!Array.isArray(value) && !record(value)) return [];
  return Object.entries(value).filter((row): row is [string, Record<string,unknown>] => record(row[1]));
}
function Value({value, present, context, field}:{value:unknown; present:boolean; context:Context; field?:string}) {
  if (!present) return <span className="course-absent">不存在</span>;
  if (typeof value === 'string' && /^assets\/[a-f0-9]+\.(png|jpe?g|gif|webp)$/i.test(value)) return <ImageValue file={value} context={context}/>;
  if (typeof value === 'number' && (field==='row' || field==='col')) return <span>第 {value+1} {field==='row'?'行':'列'}</span>;
  if (typeof value === 'number' && (field==='w' || field==='h')) return <span>{value} 格</span>;
  if (typeof value === 'string' && field==='pageId') return <span>{context.pages?.find(page=>page.id===value)?.title || value}</span>;
  if (field==='order' && Array.isArray(value)) {
    const names = new Map<string,string>();
    for (const page of context.pages || []) {
      names.set(page.id, page.title);
      page.blocks.forEach((b,i)=>names.set(b.id, b.title || `${blockTypes[b.type] || '内容块'} · ${i+1}`));
    }
    return <span>{value.length ? value.map(id=>names.get(id)||id).join(' → ') : '空'}</span>;
  }
  if (record(value)) {
    if ('pages' in value || 'blocks' in value || 'source' in value) return <div className="course-entity">
      {typeof value.title === 'string' && <strong>{value.title}</strong>}
      {typeof value.source === 'string' && <Value value={value.source} present context={context}/>}
      {entries(value.pages ?? value.blocks).map(([key,item],i) => <details key={key}><summary>{String(item.title || (item.type ? (blockTypes[String(item.type)] || '内容块') : '页'))} · {i+1}</summary>
        <Value value={item} present context={context}/></details>)}
    </div>;
    if (field==='horizontalFrame') return <span>第 {Number(value.col)+1} 列 · 宽 {String(value.w)} 格</span>;
  }
  if (Array.isArray(value) && value.every(v => typeof v === 'string')) return <span>{value.length ? value.join(' → ') : '空'}</span>;
  if (typeof value === 'boolean') return <span>{value?'开启':'关闭'}</span>;
  return <pre>{typeof value === 'string' ? value || '（空文本）' : JSON.stringify(value, null, 2)}</pre>;
}

function Change({item, choice, choose, context}:{item:CourseChange; choice?:Side; choose:(key:string,side:Side)=>void; context:Context}) {
  const compareSides = item.status==='conflict' || (item.status==='both' && JSON.stringify(item.local)!==JSON.stringify(item.remote));
  const from = compareSides ? 'local' : 'base';
  const to = compareSides ? 'remote' : item.status === 'local' || item.status === 'both' ? 'local' : 'remote';
  const before = item[from], after = item[to];
  const presence = {base:item.basePresent,local:item.localPresent,remote:item.remotePresent};
  const asset = [before, after].some(v => typeof v === 'string' && /^assets\/[a-f0-9]+\.(png|jpe?g|gif|webp)$/i.test(v));
  const source = /^(source|markdown|code|text)$/.test(item.field) && !asset &&
    [before, after].every(v => v == null || typeof v === 'string');
  const noun = {note:'笔记',page:'页',block:'内容块'}[item.scope];
  const existence = item.field === 'existence';
  const label = existence && item.status !== 'conflict' ? (presence[to] ? '新增' : '删除') + noun : item.label || item.field;
  return <article className={`course-change ${item.status === 'conflict'?'course-conflict':''}`}>
    <header><strong>{label}</strong><span>{sourceStatus[item.status]}</span></header>
    {source ? <TextDiff before={presence[from] ? before as string : null} after={presence[to] ? after as string : null} from={sides[from]} to={sides[to]}/> :
      <div className="course-values">{([from, to] as const).map(side => <div key={side}><small>{sides[side]}</small><Value value={item[side]} present={presence[side]} context={context} field={item.field}/></div>)}</div>}
    {compareSides && <details className="course-base"><summary>上次共享的版本</summary><Value value={item.base} present={item.basePresent} context={context} field={item.field}/></details>}
    {item.status === 'conflict' && <fieldset className="course-choices"><legend>此次保留</legend>
        {(['local','remote'] as const).map(side => <label key={side}><input type="radio" name={item.key} value={side} checked={choice === side} onChange={() => choose(item.key,side)}/>{sides[side]}{existence && !presence[side] ? '（删除）' : ''}</label>)}
      </fieldset>}
  </article>;
}

export function CourseChanges({note, context, choices, choose}:{note:CourseNote; context:Context; choices:Record<string,Side>; choose:(key:string,side:Side)=>void}) {
  const pageGroups = new Map<string, {fields:CourseChange[]; blocks: Map<string,CourseChange[]>}>();
  const fields:CourseChange[] = [];
  for (const c of note.changes) {
    if (c.scope === 'note') { fields.push(c); continue; }
    const id = c.pageId || '';
    if (!pageGroups.has(id)) pageGroups.set(id, {fields:[], blocks:new Map()});
    const page = pageGroups.get(id)!;
    if (c.scope === 'page') { page.fields.push(c); continue; }
    const block = c.blockId || '';
    if (!page.blocks.has(block)) page.blocks.set(block, []);
    page.blocks.get(block)!.push(c);
  }
  const draw = (c:CourseChange) => <Change key={c.key} item={c} choice={choices[c.key]} choose={choose} context={{...context,pages:note.pages}}/>;
  const pages = note.pages || [];
  const pageInfo = new Map<string,CoursePage>(pages.map(p=>[p.id,p]));
  return <div className="course-changes">
    {fields.map(draw)}
    {[...pageGroups.entries()].map(([id,group]) => {
      const page = pageInfo.get(id);
      return <section className="course-page" key={id}><h4><FileText size={16}/>{page?.title || id || '页'}</h4>
        {group.fields.map(draw)}
        {[...group.blocks.entries()].map(([blockId, changes]) => {
          const index = page?.blocks?.findIndex(b=>b.id===blockId) ?? -1;
          const block = page?.blocks?.[index];
          const Icon = block?.type==='code' ? Code : block?.type==='image' ? ImageIcon : TextT;
          return <section className="course-block" key={blockId}><h5><Icon size={13}/>{block?.title || blockTypes[block?.type || ''] || '内容块'}<span>{index >= 0 ? `第 ${index+1} 块` : blockId}</span></h5>{changes.map(draw)}</section>;
        })}
      </section>;
    })}
    {!note.changes.length && <p className="course-empty"><ArrowsDownUp size={20}/>两份笔记内容一致。</p>}
  </div>;
}
