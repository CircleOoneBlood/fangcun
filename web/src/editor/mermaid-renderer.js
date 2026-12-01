// Load only when a Mermaid fence is visible. Cache SVG images, never editor DOM.
import {diagramConfig} from './diagram-theme.js';
let engine, sequence = 0;
const cache = new Map(), jobs = new WeakMap();
function diagram(source) {
  if (cache.has(source)) return cache.get(source);
  const job = (async () => {
    engine ||= Promise.all([import('mermaid'), import('@mermaid-js/layout-elk')]).then(([{default: mermaid},{default: layouts}]) => {
      mermaid.registerLayoutLoaders(layouts);
      const font = getComputedStyle(document.documentElement).getPropertyValue('--ui-font').trim() || 'system-ui, sans-serif';
      mermaid.initialize(diagramConfig(font));
      return mermaid;
    });
    const mermaid = await engine;
    await document.fonts.ready;
    const {svg} = await mermaid.render(`fangcun-diagram-${++sequence}`, source);
    const documentSVG = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const root = documentSVG.documentElement;
    const bounds = root.getAttribute('viewBox')?.split(/[\s,]+/).map(Number);
    if (bounds?.length === 4 && bounds[2] > 0 && bounds[3] > 0) {
      root.setAttribute('width', String(bounds[2]));
      root.setAttribute('height', String(bounds[3]));
    }
    // An isolated SVG image avoids duplicate IDs and click handlers across
    // live preview, thumbnails and export. It stays vector sharp at any zoom.
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(root));
  })();
  cache.set(source, job);
  if (cache.size > 64) cache.delete(cache.keys().next().value);
  job.catch(() => cache.delete(source));
  return job;
}

export function renderMermaidDiagrams(root) {
  return Promise.all([...root.querySelectorAll('[data-mermaid-source]')].map(box => {
    if (jobs.has(box)) return jobs.get(box);
    const source = box.getAttribute('data-mermaid-source');
    box.setAttribute('aria-busy', 'true');
    const job = (async () => {
      try {
        const url = await diagram(source);
        const img = document.createElement('img');
        img.alt = 'Mermaid 图表'; img.draggable = false; img.src = url;
        await img.decode();
        box.replaceChildren(img);
        box.dataset.mermaidState = 'ready';
      } catch (error) {
        const message = document.createElement('p');
        message.className = 'mermaid-error';
        message.textContent = '图表未能渲染，请检查 Mermaid 语法。';
        message.title = String(error?.message || error).slice(0, 800);
        box.prepend(message);
        box.dataset.mermaidState = 'error';
      } finally { box.removeAttribute('aria-busy'); }
    })();
    jobs.set(box, job);
    return job;
  }));
}
