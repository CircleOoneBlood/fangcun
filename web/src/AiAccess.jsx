import {useEffect, useRef, useState} from 'react';
import {CaretRight, Check, Copy} from '@phosphor-icons/react';
import {request} from './api/client';
import './ai-access.css';

function PathRow({path, label}) {
 const [status, setStatus] = useState('');
 const field = useRef(null);
 const timer = useRef(null);
 useEffect(() => () => clearTimeout(timer.current), []);

 async function copy() {
  clearTimeout(timer.current);
  try {
   await navigator.clipboard.writeText(path);
   setStatus('路径已复制');
   timer.current = setTimeout(() => setStatus(''), 2000);
  } catch {
   field.current.focus();
   field.current.select();
   setStatus('可按 Ctrl+C 或 ⌘C 复制路径');
  }
 }

 return <div className="ai-path">
  <input ref={field} aria-label={label} title={path} value={path} readOnly spellCheck={false}/>
  <button type="button" className="ai-path-copy" aria-label={`复制 ${label}`} title="复制路径" onClick={copy}>
   {status === '路径已复制' ? <Check size={15} aria-hidden="true"/> : <Copy size={15} aria-hidden="true"/>}
  </button>
  <span className="ai-copy-status" role="status">{status}</span>
 </div>;
}

const commandRules = {
 read: '省略 --page 时读取整本笔记。指定 --block 时也要指定 --page。',
 apply: '先用 check --diff 检查同一份计划。若笔记版本已变化，重新读取再生成计划。',
 write: '用 --block 更新已有块，用 --after 在指定块后插入。指定页和内容文件即可追加到页末。用 --title 时只改标题。',
 layout: '先用 --dry-run 检查排版。可用 render --layout 预览同一份布局，再用 read 返回的 baseSha256 提交。',
 render: '省略 --block 时渲染整页。重复传入 --block 可保留多个块的相对位置。临时图片看完可用 release-preview 清理。',
};

function Arguments({items}) {
 return <dl className="ai-command-arguments">
  {items.map(arg => {
   const flags = arg.flags.join(' / ');
   const required = arg.required || (arg.nargs === undefined && !arg.flags[0].startsWith('-'));
   return <div key={flags}>
    <dt><code>{flags}{arg.metavar ? ` ${arg.metavar}` : ''}</code></dt>
    <dd>{required && <small>必填</small>}
     {arg.help}{arg.choices && <> 可选 <code>{arg.choices.join(' / ')}</code>。</>}
    </dd>
   </div>;
  })}
 </dl>;
}

function CommandReference({reference}) {
 return <details className="ai-command-list">
  <summary><CaretRight size={13} aria-hidden="true"/>可用命令</summary>
  <div className="ai-command-guide">
   <p>先用 <code>index</code> 找笔记和页码，再用 <code>read</code> 获取内容、ID 和版本。下方示例中的 <code>NOTE_ID</code> 等值需要换成实际值。</p>
   {reference.commands.map(command => <details className="ai-command" key={command.name}>
    <summary>
     <CaretRight size={13} aria-hidden="true"/>
     <code>{command.name}</code><span>{command.title}</span>
    </summary>
    <div className="ai-command-body">
     <p>{command.description}</p>
     <pre tabIndex={0} aria-label={`${command.name} 用法示例`}><code>{command.example}</code></pre>
     {commandRules[command.name] && <p>{commandRules[command.name]}</p>}
     <Arguments items={command.arguments}/>
     {command.name === 'layout' && <>
      <p>布局文件是 JSON 数组。以下两条操作把两个 Block 放在同一行，各占 12 列。</p>
      <pre tabIndex={0} aria-label="双栏布局示例"><code>{JSON.stringify([
       {action:'place', blockId:'LEFT_ID', frame:{col:0, row:0, w:12}},
       {action:'place', blockId:'RIGHT_ID', frame:{col:12, row:0, w:12}},
      ], null, 2)}</code></pre>
     </>}
     <p><strong>返回结果</strong> {command.output}</p>
    </div>
   </details>)}
   <details className="ai-command">
    <summary><CaretRight size={13} aria-hidden="true"/>通用参数</summary>
    <div className="ai-command-body">
     <p>通用参数放在子命令前，例如 <code>fangcun --port 8767 index</code>。</p>
     <Arguments items={reference.globalArguments}/>
    </div>
   </details>
  </div>
 </details>;
}

export function AiAccess() {
 const [data, setData] = useState(null);
 const [error, setError] = useState('');
 const [installing, setInstalling] = useState(false);

 useEffect(() => {
  let active = true;
  request('ai.info').then(info => {
   if (active) setData(info);
  }).catch(cause => {
   if (active) setError(cause.message);
  });
  return () => {active = false;};
 }, []);

 async function install() {
  setInstalling(true);
  setError('');
  try {
   setData(await request('ai.install-cli'));
  } catch (cause) {
   setError(cause.message || 'CLI 安装失败');
  } finally {
   setInstalling(false);
  }
 }

 if (!data) return <p role="status">{error || '正在读取接入信息…'}</p>;

 const {cli, reference, skills} = data;
 return <div className="ai-access">
  <section aria-labelledby="ai-cli-heading">
   <div className="ai-section-heading">
    <h4 id="ai-cli-heading">方寸 CLI</h4>
    {cli.installed && <span className="ai-installed">已安装</span>}
   </div>
   {cli.installed ? <PathRow path={cli.path} label="CLI 路径"/> : cli.canInstall ?
    <button type="button" className="ai-install" onClick={install} disabled={installing}>
     {installing ? '正在安装…' : '安装 CLI'}
    </button> : cli.available ?
    <PathRow path={cli.path} label="CLI 路径"/> : <p>找不到 CLI 入口，请检查方寸安装。</p>}
   {error && <p role="alert" className="ai-error">{error}</p>}
   <CommandReference reference={reference}/>
  </section>

  <section aria-labelledby="ai-skills-heading">
   <div className="ai-section-heading"><h4 id="ai-skills-heading">内置 Skills</h4></div>
   <p>把 Skill 路径发给能访问这台电脑的 Agent，请它部署。</p>
   <ul className="ai-skills">
    {skills.map(skill => <li key={skill.name}>
     <div className="ai-skill-heading">
      <strong>{skill.title}</strong><code>{skill.name}</code>
     </div>
     <p>{skill.description}</p>
     {skill.available && skill.path ?
      <PathRow key={skill.path} path={skill.path} label={`${skill.name} 路径`}/> :
      <p className="ai-error">Skill 文件不完整，请检查方寸安装。</p>}
    </li>)}
   </ul>
  </section>
 </div>;
}
