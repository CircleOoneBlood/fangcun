import {useEffect,useRef,useState} from 'react';
import {AiAccess} from './AiAccess.jsx';
import {Modal} from './EditorChrome.jsx';
import {TextAa,Palette,Keyboard,FolderOpen,TerminalWindow,DownloadSimple,UploadSimple,FileCode,FilePdf,FileImage,ClockCounterClockwise} from '@phosphor-icons/react';
const KEY='fangcun.preferences.v1';
const sections=[
 {id:'editor',title:'编辑器',icon:TextAa,description:'调整 Block 的移动手感，查看编辑方式。'},
 {id:'appearance',title:'外观',icon:Palette,description:'调整画布显示与动态效果。'},
 {id:'keys',title:'快捷键',icon:Keyboard,description:'按使用场景查找常用操作。'},
 {id:'files',title:'文件',icon:FolderOpen,description:'导入笔记，或选择合适的格式导出。'},
 {id:'ai',title:'AI 接入',icon:TerminalWindow,description:''},
];
const fileDetails={
 import:{icon:UploadSimple,description:'打开 Markdown 或方寸文件，添加为新笔记。'},
 native:{icon:FileCode,description:'包含文字、代码和图片，可再次导入编辑。'},
 pdf:{icon:FilePdf,description:'将整本笔记的所有幻灯片导出，适合阅读与打印。'},
 image:{icon:FileImage,description:'仅导出当前幻灯片，保存为 PNG 图片。'},
 recovery:{icon:ClockCounterClockwise,description:'保存尚未写入磁盘的内容，供异常时找回笔记。'},
};
export function usePreferences(){
 const [preferences,setPreferences]=useState(()=>{try{return {reduceMotion:false,dragResponse:'standard',...JSON.parse(localStorage.getItem(KEY)||'{}')};}catch{return {reduceMotion:false,dragResponse:'standard'};}});
 useEffect(()=>{try{localStorage.setItem(KEY,JSON.stringify(preferences));}catch{}},[preferences]);
 return [preferences,setPreferences];
}
function KeyCombo({keys}){
 return <span className="key-combo">{keys.map((key,i)=><span key={i}>{i>0&&<span className="key-join" aria-hidden="true">+</span>}<kbd>{key}</kbd></span>)}</span>;
}
function ShortcutGroup({title,items}){
 return <section className="settings-shortcuts"><h4>{title}</h4><dl>{items.map(([label,combos])=><div className="shortcut-row" key={label}><dt>{label}</dt><dd>{combos.map((keys,i)=><span className="key-alternative" key={i}>{i>0&&<span className="key-or">或</span>}<KeyCombo keys={keys}/></span>)}</dd></div>)}</dl></section>;
}
export function SettingsDialog({preferences,onChange,zoom,onZoom,fileActions,onClose}){
 const [section,setSection]=useState('editor');
 const contentRef=useRef(null);
 const current=sections.find(s=>s.id===section);
 const mod=/Mac|iPhone|iPad/.test(navigator.platform)?'⌘':'Ctrl';
 useEffect(()=>{contentRef.current?.scrollTo(0,0);},[section]);
 function navigate(e){
  const index=sections.findIndex(s=>s.id===section);
  const next=e.key==='Home'?0:e.key==='End'?sections.length-1:['ArrowDown','ArrowRight'].includes(e.key)?(index+1)%sections.length:['ArrowUp','ArrowLeft'].includes(e.key)?(index+sections.length-1)%sections.length:null;
  if(next===null)return;e.preventDefault();e.stopPropagation();setSection(sections[next].id);e.currentTarget.querySelectorAll('[role="tab"]')[next]?.focus();
 }
 function fileButton(item){
  const detail=fileDetails[item.id]||{icon:DownloadSimple,description:''};const Icon=detail.icon;
  return <button className="settings-file-action" key={item.id||item.label} aria-label={item.label.replace('…','')} aria-describedby={`settings-file-${item.id}`} disabled={item.disabled} onClick={()=>{onClose();item.action();}}><Icon size={22} aria-hidden="true"/><span><strong>{item.label.replace('…','')}</strong><small id={`settings-file-${item.id}`}>{detail.description}</small></span>{item.id!=='import'&&<DownloadSimple className="file-action-arrow" size={17} aria-hidden="true"/>}</button>;
 }
 return <Modal title="设置" onClose={onClose} className="settings-dialog settings-categorized"><div className="settings-layout"><nav className="settings-nav" aria-label="设置分类"><span>偏好设置</span><div role="tablist" style={{'--settings-tab-count':sections.length}} aria-label="设置分类" onKeyDown={navigate}>{sections.map(s=><button key={s.id} role="tab" id={`settings-tab-${s.id}`} aria-selected={section===s.id} aria-controls="settings-panel" tabIndex={section===s.id?0:-1} className={section===s.id?'is-current':''} onClick={()=>setSection(s.id)}><s.icon size={18} aria-hidden="true"/>{s.title}</button>)}</div><p className="settings-nav-note">更改即时生效</p></nav><div ref={contentRef} id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${section}`} tabIndex={0} className="settings-content"><header><h3>{current.title}</h3>{current.description&&<p>{current.description}</p>}</header>
 {section==='editor'&&<><section className="settings-group"><div className="setting-row"><div><label htmlFor="drag-response">拖拽响应</label><p id="drag-response-help">从容模式减小拖动时的放大幅度。虚线轮廓表示空间不足，松手回到原位。</p></div><select id="drag-response" aria-describedby="drag-response-help" value={preferences.dragResponse} onChange={e=>onChange({...preferences,dragResponse:e.target.value})}><option value="standard">标准</option><option value="calm">从容</option></select></div></section><section className="settings-guide"><h4>编辑方式 <small>操作提示</small></h4><dl><div><dt>单击输入</dt><dd>点击文字或代码，直接在原位编辑。</dd></div><div><dt>长按移动</dt><dd>先按 <kbd>Esc</kbd> 退出编辑，再长按 Block 留白移动。编辑时拖动只选择文字。</dd></div><div><dt>公式预览</dt><dd>点击公式查看 LaTeX 源码，排版结果同步显示。</dd></div></dl></section></>}
 {section==='appearance'&&<><section className="settings-group"><div className="setting-row"><div><label htmlFor="reduce-motion">减少动态效果</label><p id="reduce-motion-help">减少 Block 抬起与落位的动画；也会遵循系统设置。</p></div><input id="reduce-motion" className="settings-switch" type="checkbox" role="switch" aria-describedby="reduce-motion-help" checked={preferences.reduceMotion} onChange={e=>onChange({...preferences,reduceMotion:e.target.checked})}/></div><div className="setting-row"><div><label htmlFor="canvas-zoom">画布缩放</label><p id="canvas-zoom-help">只调整显示大小，保留内容与排版。</p></div><select id="canvas-zoom" aria-describedby="canvas-zoom-help" value={zoom} onChange={e=>onZoom(Number(e.target.value))}>{[.5,.6,.7,.75,.8,.9,1,1.1,1.2,1.25].map(n=><option key={n} value={n}>{Math.round(n*100)}%</option>)}</select></div></section><section className="settings-surface-preview"><h4>画布与焦点 <small>效果预览</small></h4><div className="settings-preview-stage"><div className="settings-preview-block"><strong>阅读</strong><span>白色画布，柔和阴影</span></div><div className="settings-preview-block is-focused"><strong>编辑</strong><span>淡蓝焦点，原位输入</span></div></div></section></>}
 {section==='keys'&&<><p className="settings-context-note">输入文字时，方向键与 Delete 用于编辑；以下导航与选择操作在编辑区外使用。</p><ShortcutGroup title="导航与排版" items={[
 ['回退到上一步',[['Alt','[']]],['切换 Block',[['Ctrl','↑ / ↓']]],['切换幻灯片',[['Ctrl','← / →']]],['切换笔记',[['Alt','↑ ↓ ← →']]],['切换编辑 / 布局模式',[['Ctrl','Tab']]],['紧凑排版',[ [mod,'Shift','L'] ]],
 ]}/><ShortcutGroup title="选择与修改" items={[
 ['拿起并移动 Block',[['长按 Ctrl + Shift']]],['移动时滚动画布',[['滚轮']]],['放下 Block',[['松开任一键'],['单击']]],['多选 Block 或笔记',[[mod,'点击'],['Shift','点击']]],['删除选中项',[['Delete']]],['撤销',[[mod,'Z']]],['重做',[[mod,'Shift','Z']]],
 ]}/><ShortcutGroup title="输入与运行" items={[
 ['运行 Python',[['Shift','Enter']]],['退出 Block 选中 / 编辑',[['Esc']]],['结束编辑',[[mod,'Enter']]],['Markdown 源码 / 预览',[['Ctrl','Q']]],
 ]}/></>}
 {section==='files'&&<><section className="settings-file-group" aria-label="导入">{fileActions.filter(a=>a.id==='import').map(fileButton)}</section><section className="settings-file-group"><h4>导出副本</h4>{fileActions.filter(a=>a.id!=='import'&&a.id!=='recovery').map(fileButton)}</section><section className="settings-file-group settings-recovery" aria-label="恢复草稿">{fileActions.filter(a=>a.id==='recovery').map(fileButton)}</section><p className="settings-hint">笔记会自动保存到当前工作区。导出副本不会改变原笔记。</p></>}
 {section==='ai'&&<AiAccess/>}
 </div></div></Modal>;
}

export function ConfirmDeleteDialog({title,description,onClose,onConfirm}){
 return <Modal title={title} onClose={onClose} className="confirm-dialog"><p className="confirm-description">{description}</p><p className="settings-hint">删除后可以撤销；磁盘副本保留在工作区回收目录。</p><div className="dialog-actions"><button onClick={onClose}>取消</button><button className="confirm-delete" onClick={()=>{onConfirm();onClose();}}>删除</button></div></Modal>;
}
