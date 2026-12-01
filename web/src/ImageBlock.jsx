import {useLayoutEffect,useRef} from 'react';
import './image-block.css';
export function figureLabelFor(block,blocks){return block.figureLabel??`Figure ${Math.max(1,blocks.filter(b=>b.type==='image').findIndex(b=>b.id===block.id)+1)}`;}
/** @param {{block:any,figureLabel?:string,editable?:boolean,onPreview?:(e:any)=>void,onFocus?:(e:any)=>void,onChange?:(patch:any)=>void,onBlur?:(e:any)=>void}} props */
export function ImageBlock({block,figureLabel,editable=false,onPreview,onFocus,onChange,onBlur}){
 const caption=useRef(null),labelField=useRef(null);
 useLayoutEffect(()=>{
  const field=caption.current;if(!field)return;
  const ctx=document.createElement('canvas').getContext('2d');
  const fit=()=>{ctx.font=getComputedStyle(field).font;const width=Math.max(16,...(block.title||block.imageName||'添加图片说明').split('\n').map(line=>ctx.measureText(line).width+4));field.style.width=width+'px';if(labelField.current){ctx.font=getComputedStyle(labelField.current).font;labelField.current.style.width=(ctx.measureText(labelField.current.value||'编号').width+2)+'px';}field.style.overflowY='hidden';field.style.height='0px';const height=field.scrollHeight;field.style.height=Math.min(72,height)+'px';field.style.overflowY=height>72?'auto':'hidden';};
  fit();let mounted=true;document.fonts.ready.then(()=>{if(mounted)fit();});return()=>{mounted=false;};
 },[block.title,block.imageName,block.figureLabel,block.w]);
 const label=block.figureLabel??figureLabel??'Figure 1';
 const key=e=>{if(e.key==='Escape'||(e.key==='Enter'&&!e.shiftKey)){e.preventDefault();e.stopPropagation();e.currentTarget.blur();}};
 const image=<img src={block.displaySource||(block.source==='/assets/surface.png'?'/assets/surface-tight.png':block.source)} alt={block.title||block.imageName||'笔记中的图片'} draggable="false"/>;
 return <figure className="image-content academic-figure">{onPreview?<button type="button" className="figure-image image-preview-trigger" aria-label="查看大图" title={block.title||block.imageName||undefined} onClick={onPreview}>{image}</button>:<div className="figure-image">{image}</div>}{block.showCaption!==false&&<figcaption className="figure-caption">{editable?<><input ref={labelField} className="figure-label" aria-label="图片编号" value={label} placeholder="编号" maxLength={40} style={{width:`${Math.max(3,label.length)+.5}ch`}} onFocus={onFocus} onChange={e=>onChange({figureLabel:e.target.value})} onBlur={onBlur} onKeyDown={key}/><textarea ref={caption} className="figure-description" aria-label="图片说明" value={block.title||block.imageName||''} placeholder="添加图片说明" maxLength={400} rows={1} onFocus={onFocus} onChange={e=>onChange({title:e.target.value})} onBlur={onBlur} onKeyDown={key}/></>:<><span className="figure-label">{label}</span><span className="figure-description">{block.title||block.imageName}</span></>}</figcaption>}</figure>;
}
