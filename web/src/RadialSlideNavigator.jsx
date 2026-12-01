import {memo,useEffect,useRef,useState} from 'react';
import {motion,useMotionValue,useSpring,useTransform,useReducedMotion} from 'motion/react';
import {CaretDown,ArrowBendUpLeft} from '@phosphor-icons/react';
import {numberArcPose,clampPage,dragPage,snapPage} from './radial-model.js';
import './radial-navigation.css';

const ArcNumber=memo(function ArcNumber({page,index,position,active}){
 const x=useTransform(position,v=>numberArcPose(index,v).x);
 const y=useTransform(position,v=>numberArcPose(index,v).y);
 const rotate=useTransform(position,v=>numberArcPose(index,v).rotate);
 const scale=useTransform(position,v=>numberArcPose(index,v).scale);
 const opacity=useTransform(position,v=>numberArcPose(index,v).opacity);
 return <motion.span className={`arc-number${active?' is-current':''}`} data-arc-index={index} aria-hidden="true"
   title={`第 ${index+1} 张 · ${page.title||'未命名幻灯片'}`}
   style={{x,y,rotate,scale,opacity}}>{String(index+1).padStart(2,'0')}</motion.span>;
});

export function RadialSlideNavigator({pages,pageId,onSelect,onJumpBack,jumpBackCount}){
 const active=Math.max(0,pages.findIndex(p=>p.id===pageId));
 const [preview,setPreview]=useState(active),[dragging,setDragging]=useState(false);
 const root=useRef(null),stage=useRef(null),gesture=useRef(null),timer=useRef(null);
 const current=useRef(active),select=useRef(onSelect),list=useRef(pages);
 current.current=active;select.current=onSelect;list.current=pages;
 const target=useMotionValue(active),spring=useSpring(target,{stiffness:290,damping:31,mass:.7});
 const position=useMotionValue(active),reduced=useReducedMotion();
 const interacting=useRef(false);
 useEffect(()=>spring.on('change',v=>{if(!interacting.current&&!reduced)position.set(v);}),[spring,position,reduced]);
 useEffect(()=>position.on('change',v=>setPreview(snapPage(v,list.current.length))),[position]);
 function settle(value){interacting.current=false;target.set(value);if(reduced)position.set(value);}
 function cancel(){clearTimeout(timer.current);gesture.current=null;setDragging(false);settle(current.current);}
 function commit(value){clearTimeout(timer.current);const index=snapPage(value,list.current.length);gesture.current=null;setDragging(false);settle(index);if(index!==current.current&&list.current[index])select.current(list.current[index].id);}
 function close(){cancel();stage.current?.blur();}
 useEffect(()=>{cancel();settle(active);setPreview(active);},[active,pages.length]);
 useEffect(()=>()=>clearTimeout(timer.current),[]);
 useEffect(()=>{
  const el=stage.current;if(!el)return;
  const wheel=e=>{e.preventDefault();e.stopPropagation();if(gesture.current)return;
   const delta=(Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY)*(e.deltaMode===1?16:e.deltaMode===2?120:1);
   if(!delta)return;interacting.current=true;
   const next=clampPage(position.get()+Math.max(-.7,Math.min(.7,delta/150)),list.current.length);
   position.set(next);target.jump(next);spring.jump(next);
   clearTimeout(timer.current);timer.current=setTimeout(()=>commit(position.get()),190);
  };
  const choose=e=>commit(e.detail);
  el.addEventListener('wheel',wheel,{passive:false});el.addEventListener('arc-select',choose);
  return()=>{el.removeEventListener('wheel',wheel);el.removeEventListener('arc-select',choose);};
 },[pages.length>0]);
 function down(e){if(e.button!==0||!e.isPrimary)return;e.preventDefault();clearTimeout(timer.current);
  const start=position.get();target.jump(start);spring.jump(start);interacting.current=true;
  gesture.current={pointer:e.pointerId,x:e.clientX,start,moved:false,index:e.target.closest('[data-arc-index]')?.dataset.arcIndex};
  stage.current.dataset.pointerFocus='true';stage.current.setPointerCapture(e.pointerId);stage.current.focus({preventScroll:true});
 }
 function move(e){const g=gesture.current;if(!g||g.pointer!==e.pointerId)return;const dx=e.clientX-g.x;
  if(Math.abs(dx)>4){g.moved=true;setDragging(true);}if(g.moved){const v=dragPage(g.start,dx,pages.length,40);position.set(v);target.jump(v);spring.jump(v);}}
 function up(e){const g=gesture.current;if(!g||g.pointer!==e.pointerId)return;
  const next=g.moved?position.get():g.index!==undefined?Number(g.index):current.current;
  commit(next);if(stage.current.hasPointerCapture(e.pointerId))stage.current.releasePointerCapture(e.pointerId);
 }
 function keys(e){
  if(stage.current)delete stage.current.dataset.pointerFocus;
  if(e.altKey||e.metaKey||e.ctrlKey)return;
  const step={ArrowUp:-1,ArrowDown:1}[e.key];
  if(step||['Home','End','Escape','Enter'].includes(e.key)){e.preventDefault();e.stopPropagation();
   if(e.key==='Escape'){close();return;}
   commit(e.key==='Home'?0:e.key==='End'?pages.length-1:step?snapPage(target.get(),pages.length)+step:preview);
  }
 }
 const back=<button className="arc-back jump-back" type="button" aria-label="返回跳转前的位置" aria-keyshortcuts="Alt+[" disabled={!jumpBackCount} onClick={onJumpBack}
   title={jumpBackCount?`回退 · Alt + [（剩余 ${jumpBackCount} 步）`:'回退 · Alt + [（暂无跳转记录）'}><ArrowBendUpLeft size={18}/></button>;
 if(!pages.length)return jumpBackCount?<div className="radial-nav">{back}</div>:null;
 const page=pages[preview]||pages[active];
 return <div ref={root} className="radial-nav" data-radial-nav>{back}
  <div className="arc-dial-shell">
   <CaretDown className="arc-pointer" size={9} weight="fill" aria-hidden="true"/>
   <div ref={stage} className={`arc-number-stage ${dragging?'is-dragging':''}`} tabIndex={0} role="slider"
     onKeyDown={keys} aria-label="幻灯片圆弧导航" aria-valuemin={1} aria-valuemax={pages.length} aria-valuenow={active+1}
     aria-valuetext={`第 ${active+1} 张，共 ${pages.length} 张：${pages[active]?.title||'未命名幻灯片'}`}
     title={`${preview+1} / ${pages.length} · ${page.title||'未命名幻灯片'}\n左右拖动或滚轮切页`}
     onBlur={()=>{if(stage.current)delete stage.current.dataset.pointerFocus;cancel();}} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}
     onLostPointerCapture={()=>{if(gesture.current)cancel();}}>
    <div className="arc-dial-face" aria-hidden="true"/>
    {pages.map((p,i)=>Math.abs(i-preview)<=2&&<ArcNumber key={p.id} page={p} index={i} position={position} active={i===active}/>)}
   </div>
  </div>
  <span className="arc-total" title={`共 ${pages.length} 张幻灯片`}><span>/</span> {String(pages.length).padStart(2,'0')}</span>
 </div>;
}
