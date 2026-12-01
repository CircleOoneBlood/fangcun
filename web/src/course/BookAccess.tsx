import {useEffect,useRef,useState} from 'react';
import {Copy, Users} from '@phosphor-icons/react';
import {joinLink} from './repositories';
import type {CourseStatus} from './types';

type Props={status:CourseStatus; manage:boolean; onManage:()=>void; disabled:boolean; onNotice:(text:string)=>void};
export function BookAccess({status,manage,onManage,disabled,onNotice}:Props) {
  const [manual,setManual]=useState(false);
  const link=joinLink(status.repository);
  const field=useRef<HTMLInputElement>(null);
  const isPrivate=status.private ?? (status.visibility ? status.visibility==='private' : undefined);
  useEffect(()=>{if(manual){field.current?.focus();field.current?.select();}},[manual]);
  async function copy(){
    try{
      await navigator.clipboard.writeText(link);
      onNotice('加入链接已复制。对方可在「笔记共享」中打开。');
    }catch{setManual(true);onNotice('请选择并复制加入链接。');}
  }
  return <section className="book-access" aria-label="共享设置">
    <div><strong>加入链接</strong><p className="course-hint">在另一台电脑的「笔记共享」中粘贴此链接即可打开。</p></div>
    <div className="book-join"><input ref={field} readOnly value={link} aria-label="共享笔记本加入链接" onFocus={e=>e.target.select()}/>
      <button type="button" className="course-button" onClick={copy} disabled={disabled||!link}><Copy size={14}/>复制加入链接</button></div>
    <p className="course-hint">{isPrivate===false?'所有人都可查看。新增或修改共享笔记需要编辑权限。':isPrivate===true?'这是私密笔记本。收到链接的人还需要先被邀请。':'私密笔记本需要先受邀；公开笔记本可凭链接查看。'}
      {status.canAdmin===false?' 请联系笔记本管理员邀请成员或授予编辑权限。':link&&<> <a className="course-token-link" href={link+'/settings/access'} target="_blank" rel="noopener noreferrer"><Users size={13}/> 邀请他人（在 GitHub 管理权限）</a>{status.canAdmin==null&&'，需要管理员权限。'}</>}
    </p>
    {!manage&&<button type="button" className="course-link" disabled={disabled} onClick={onManage}>打开或新建另一本</button>}
  </section>;
}
