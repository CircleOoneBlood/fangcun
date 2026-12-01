import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import {RenderedSlide} from './RenderedSlide';
import {renderMermaidDiagrams} from './editor/mermaid-renderer.js';
import './styles.css';
import './chrome.css';
import './editor/editor.css';
import './block-content.css';

async function render() {
 const token = location.hash.slice(1);
 if (!/^[a-f0-9]{32}$/.test(token)) throw new Error('缺少渲染快照');
 const response = await fetch(`/${token}/snapshot.json`);
 if (!response.ok) throw new Error('无法读取渲染快照');
 const {page, runs, blockIds} = await response.json();
 const root = createRoot(document.getElementById('root'));
 flushSync(() => root.render(
  <div className="app" style={{height:'auto', width:'max-content'}}>
   <div id="render-target" style={{width:'max-content', padding:blockIds.length?16:0}}>
    <RenderedSlide page={page} runs={runs} blockIds={blockIds}/>
   </div>
  </div>
 ));
 const target = document.getElementById('render-target');
 await document.fonts.ready;
 await renderMermaidDiagrams(target);
 const deadline = Date.now()+12000;
 while (target.querySelector('.kernel-plotly [role="status"]') && Date.now()<deadline) {
  await new Promise(resolve=>setTimeout(resolve,50));
 }
 const warnings: string[] = [];
 if (target.querySelector('.kernel-plotly [role="status"], .kernel-plotly [role="alert"]')) warnings.push('plotly_render_failed');
 if (target.querySelector('[data-mermaid-state="error"]')) warnings.push('mermaid_render_failed');
 if (target.querySelector('.katex-error, .katex .merror')) warnings.push('math_render_failed');
 if (target.querySelector('.output-unavailable')) warnings.push('python_output_unavailable');
 const images = await Promise.allSettled([...target.querySelectorAll('img')].map(image=>image.decode()));
 if (images.some(result=>result.status==='rejected')) warnings.push('image_load_failed');
 // An isolated text or code block can grow to show its full content.
 if (blockIds.length === 1) {
  const frame = target.querySelector<HTMLElement>('[data-render-block]');
  if (frame.matches('.block-markdown, .block-code, .block-title')) {
   const content = frame.firstElementChild as HTMLElement;
   frame.style.height = Math.max(frame.offsetHeight, content?.scrollHeight || 0)+'px';
  }
 }
 const horizontal = target.querySelectorAll('.markdown-table-wrap, .katex-display');
 if ([...horizontal].some(node=>node.scrollWidth>node.clientWidth+1)) warnings.push('content_overflows_width');
 const vertical = target.querySelectorAll('.markdown-content, .code-content');
 if ([...vertical].some(node=>node.scrollHeight>node.clientHeight+1)) warnings.push('content_overflows_height');
 const {width,height} = target.getBoundingClientRect();
 return {width:Math.ceil(width), height:Math.ceil(height), warnings};
}

Object.assign(window, {fangcunRender:render().then(
 result=>({result}),
 error=>({error:String(error?.message || error)}),
)});
