import type {Page} from '../../protocol/gen/models';
import type {RunResult} from './api/client';
import {BlockContent} from './BlockContent';
import {figureLabelFor} from './ImageBlock.jsx';
import {noteHeight, rect} from './model';
import {slideHeaderHeight} from './slide-titles.js';

export const SHADOW='0 0 12px rgba(25,32,40,0.035), 0 4px 24px rgba(25,32,40,0.035)';

export function SlideHeading({page,editing=false,onChange,onFocus,onBlur,onKeyDown}:{page:Page;editing?:boolean;onChange?:React.ChangeEventHandler<HTMLInputElement>;onFocus?:React.FocusEventHandler<HTMLInputElement>;onBlur?:React.FocusEventHandler<HTMLInputElement>;onKeyDown?:React.KeyboardEventHandler<HTMLInputElement>}){
 return <div className="slide-heading" style={{height:slideHeaderHeight()}}>{editing?<input className="slide-title-input" aria-label="幻灯片标题" value={page.title||''} placeholder="未命名幻灯片" maxLength={120} onChange={onChange} onFocus={onFocus} onBlur={onBlur} onKeyDown={onKeyDown}/>:<h1>{page.title||'未命名幻灯片'}</h1>}</div>;
}

export function RenderedSlide({page, runs, blockIds = []}: {
 page: Page;
 runs: Record<string, RunResult>;
 blockIds?: string[];
}) {
 const renderBlock = (block: Page['blocks'][number], origin = {x:0,y:0}, isolated = false) => {
  const frame = rect(block);
  return <div key={block.id} data-render-block={block.id} data-fixed-frame={block.fixedFrame?'true':undefined} className={`block block-${block.type}`}
    style={{position:isolated?'relative':'absolute', left:frame.x-origin.x, top:frame.y-origin.y,
      width:frame.width, height:block.type==='image'&&!block.fixedFrame?undefined:frame.height, boxShadow:SHADOW}}>
   <BlockContent block={block} run={runs[typeof block.observationRun==='string'?block.observationRun:block.id]} figureLabel={figureLabelFor(block,page.blocks)}/>
  </div>;
 };
 if (blockIds.length) {
  const blocks = page.blocks.filter(block=>blockIds.includes(block.id));
  const frames = blocks.map(rect);
  const x = Math.min(...frames.map(frame=>frame.x));
  const y = Math.min(...frames.map(frame=>frame.y));
  if (blocks.length===1) return renderBlock(blocks[0], {x,y}, true);
  const width = Math.max(...frames.map(frame=>frame.x+frame.width))-x;
  const height = Math.max(...frames.map(frame=>frame.y+frame.height))-y;
  return <div style={{position:'relative', width, height}}>
   {blocks.map(block=>renderBlock(block,{x,y}))}
  </div>;
 }
 const height = noteHeight(page.blocks);
 return <div className="export-page" style={{width:840,height:height+slideHeaderHeight()+40}}>
  <div style={{position:'relative',margin:20,width:800,height:height+slideHeaderHeight()}}>
   <SlideHeading page={page}/>
   <div style={{position:'relative',height}}>{page.blocks.map(block=>renderBlock(block))}</div>
  </div>
 </div>;
}
