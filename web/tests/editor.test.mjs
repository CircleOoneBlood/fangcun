import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {markdownBlocks} from '../src/editor/markdown-blocks.js';
import {renderMarkdown} from '../src/editor/markdown-renderer.js';
import {tableCellChange,tableCellText} from '../src/editor/table-cells.js';

test('static math renderer and loaded stylesheet use the same KaTeX version',()=>{
 const require=createRequire(import.meta.url);
 const rendererRequire=createRequire(require.resolve('rehype-katex'));
 assert.equal(require('katex').version,rendererRequire('katex').version);
 const html=renderMarkdown('$$\n\\boxed{\\begin{aligned}x&=1\\\\y&=2\\end{aligned}}\n$$');
 const css=readFileSync(require.resolve('katex/dist/katex.css'),'utf8');
 const stretchy=html.match(/class="([^"]*\bstretchy\b[^"]*)"/);
 assert.ok(stretchy,'boxed math includes a stretchable border');
 const className=stretchy[1].split(' ').find(name=>name.endsWith('stretchy'));
 assert.ok(css.includes(`.${className} {`),'border layout has a matching stylesheet rule');
});

test('local file links survive rendering without enabling script links',()=>{
 const html=renderMarkdown('[源码](file:///home/user/code.py:3) [危险](javascript:alert)');
 assert.match(html,/href="file:\/\/\/home\/user\/code.py:3"/);
 assert.doesNotMatch(html,/href="javascript:/);
});

test('editing one repeated cell preserves other cells, alignment and surrounding prose',()=>{
 const source='前文\n\n| 名称 | 数值 |\n|:---|---:|\n| 相同 | 1 |\n| 相同 | 2 |\n\n后文';
 const block=markdownBlocks(source).find(b=>b.type==='table');
 const change=tableCellChange(source,block,2,0,'更新后的中文');
 const next=source.slice(0,change.from)+change.insert+source.slice(change.to);
 assert.equal(next,source.replace('| 相同 | 2 |','| 更新后的中文 | 2 |'));
 assert.match(renderMarkdown(next),/<td style="text-align:left">更新后的中文<\/td>/);
 assert.doesNotMatch(renderMarkdown(next),/<strong>|<h[1-6]/);
 assert.equal(tableCellChange(source,block,1,0,'相同'),null);
});
test('cell edits preserve Markdown formatting and escape pasted separators without splitting rows',()=>{
 const source='| 列一 | 列二 |\n|---|---|\n| 值 | $x^2$ |',block=markdownBlocks(source)[0];
 const change=tableCellChange(source,block,1,0,'a|b\n**保留格式**');
 const next=source.slice(0,change.from)+change.insert+source.slice(change.to);
 assert.equal(markdownBlocks(next)[0].tableCells.length,4);
 assert.match(renderMarkdown(next),/a\|b<br\s*\/?>\s*<strong>保留格式<\/strong>/);
 assert.equal(tableCellText('a\\|b'),'a\\|b');
 assert.equal(tableCellText('a\\\\|b'),'a\\\\\\|b');
});
test('empty and omitted trailing table cells can be edited without touching the separator',()=>{
 for(const source of ['| A | B | C |\n|---|:---:|---:|\n| | 值 | |','| A | B | C |\n|---|:---:|---:|\n| 值 |']) {
  const block=markdownBlocks(source)[0],change=tableCellChange(source,block,1,2,'新增');
  const next=source.slice(0,change.from)+change.insert+source.slice(change.to);
  assert.ok(next.includes('|---|:---:|---:|'));
  const parsed=markdownBlocks(next)[0],cell=parsed.tableCells.find(c=>c.row===1&&c.column===2);
  assert.equal(next.slice(cell.from,cell.to),'新增');
  assert.equal(parsed.tableRows.length,2);
 }
});

test('pipe tables render Chinese cells, alignment, formatting and inline math',()=>{
 const source='| 环节 | 数值 | 备注 |\n| :--- | ---: | :---: |\n| 相机 | $60$ | **每帧** |\n| 电机 | 150 | `Hz` |';
 const [table]=markdownBlocks(source);
 assert.equal(table.type,'table');assert.equal(source.slice(table.from,table.to),source);
 assert.equal(source.slice(table.inlineMath[0].from,table.inlineMath[0].to),'$60$');
 const html=renderMarkdown(source);
 assert.match(html,/<table>/);assert.match(html,/<thead>/);assert.match(html,/<tbody>/);
 assert.match(html,/style="text-align:right"/);assert.match(html,/style="text-align:center"/);
 assert.match(html,/<strong>每帧<\/strong>/);assert.match(html,/<code>Hz<\/code>/);assert.match(html,/class="katex"/);
 assert.equal((html.match(/<tr>/g)||[]).length,3);
});
test('table cell source positions skip the separator row and preserve repeated labels',()=>{
 const source='前文\n\n| 项目 | 数值 |\n|---|---|\n| 相同 | 1 |\n| 相同 | 2 |\n\n后文';
 const blocks=markdownBlocks(source);assert.deepEqual(blocks.map(b=>b.type),['paragraph','table','paragraph']);
 const cells=blocks[1].tableCells;
 const first=cells.find(c=>c.row===1&&c.column===0),second=cells.find(c=>c.row===2&&c.column===0);
 assert.equal(source.slice(first.from,first.to).trim(),'相同');assert.equal(source.slice(second.from,second.to).trim(),'相同');assert.ok(second.from>first.to);
 assert.equal(source.slice(cells.find(c=>c.row===2&&c.column===1).from,cells.find(c=>c.row===2&&c.column===1).to).trim(),'2');
});
test('escaped pipes and empty cells survive; fenced or incomplete tables stay source',()=>{
 const html=renderMarkdown('| 内容 | 空白 |\n|---|---|\n| a\\|b | |');
 assert.match(html,/<td>a\|b<\/td>/);assert.match(html,/<td><\/td>/);
 const incomplete='| 内容 | 数值 |\n| 相机 | 60 |';assert.equal(markdownBlocks(incomplete)[0].type,'paragraph');assert.doesNotMatch(renderMarkdown(incomplete),/<table>/);
 const fenced='```text\n| a | b |\n|---|---|\n| 1 | 2 |\n```';assert.equal(markdownBlocks(fenced)[0].type,'code');assert.doesNotMatch(renderMarkdown(fenced),/<table>/);
});
test('one-line and multiline display math both keep exact original source ranges',()=>{
 const source='## 中文标题\n\n$$\\frac{x^2}{3}$$\n\n$$\ny = x + 1\n$$';
 const blocks=markdownBlocks(source);assert.deepEqual(blocks.map(b=>b.type),['heading','math','math']);
 assert.equal(source.slice(blocks[1].from,blocks[1].to),'$$\\frac{x^2}{3}$$');assert.equal(source.slice(blocks[2].from,blocks[2].to),'$$\ny = x + 1\n$$');
});
test('inline math stays embedded in its Chinese sentence with UTF-16 positions',()=>{
 const source='文字 🪴 $x^2$ 与 $\\alpha$。';const [b]=markdownBlocks(source);assert.equal(b.type,'paragraph');assert.deepEqual(b.inlineMath.map(r=>source.slice(r.from,r.to)),['$x^2$','$\\alpha$']);
});
test('unfinished math remains editable source and code fences do not become math',()=>{
 const source='$$\\frac{x\n\n```python\nprint("$x$")\n```';const blocks=markdownBlocks(source);for(const b of blocks){assert.ok(b.from>=0&&b.to<=source.length);assert.ok(b.to>b.from);}assert.equal(source,'$$\\frac{x\n\n```python\nprint("$x$")\n```');
 const [code]=markdownBlocks('```python\nprint("$x$")\n```');assert.equal(code.type,'code');assert.deepEqual(code.inlineMath,[]);
});

import {renderMappedMath} from '../src/editor/mapped-math.js';
import {editorPreviewLayout} from '../src/editor-layout.js';
const glyphRanges=(html,glyph)=>Array.from(html.matchAll(/<(mjx-mi|mjx-mn|mjx-mo)\b[^>]*data-math-from="(\d+)" data-math-to="(\d+)"[^>]*>([\s\S]*?)<\/\1>/g)).filter(m=>m[4].includes(glyph)).map(m=>[Number(m[2]),Number(m[3])]);
test('formula provenance distinguishes repeated variables, powers and fraction denominator',()=>{
 const source='$$\\frac{x^2}{3} + x$$',html=renderMappedMath(source,true);
 assert.deepEqual(glyphRanges(html,'mjx-c1D465'),[[8,9],[18,19]]);
 assert.deepEqual(glyphRanges(html,'mjx-c32'),[[10,11]]);
 assert.deepEqual(glyphRanges(html,'mjx-c33'),[[13,14]]);
});
test('multiline and inline math maps point to original source including delimiters and whitespace',()=>{
 for(const source of ['$$\n  x + x\n$$','$ x + x $']){
  const ranges=glyphRanges(renderMappedMath(source,true),'mjx-c1D465');
  assert.equal(ranges.length,2);assert.deepEqual(ranges.map(([a,b])=>source.slice(a,b)),['x','x']);assert.notEqual(ranges[0][0],ranges[1][0]);
 }
});
test('custom macro expansions render without claiming exact glyph provenance',()=>{
 const html=renderMappedMath('$$\\newcommand{\\foo}[1]{#1+#1}\\foo{x}$$',true);
 assert.ok(html.includes('mjx-container'));assert.ok(!html.includes('data-math-from'));
});
test('preview growth and shrink derive from the original grid without moving saved neighbors',()=>{
 const base=[{id:'a',col:0,row:0,w:12,h:10},{id:'b',col:0,row:11,w:12,h:8},{id:'side',col:12,row:0,w:12,h:8}];
 const before=structuredClone(base),expanded=editorPreviewLayout(base,'a',20);
 assert.equal(expanded[1].row,21);assert.equal(expanded[2].row,0);assert.deepEqual(base,before);
 assert.equal(editorPreviewLayout(base,'a',10),base);
 assert.equal(editorPreviewLayout(base,'a',6),base);
 assert.equal(editorPreviewLayout(base,'a',14)[1].row,15);
 assert.deepEqual(editorPreviewLayout(base,'a',20),expanded);
});
test('temporary editor expansion respects locked neighbors',()=>{
 const base=[{id:'a',col:0,row:0,w:12,h:10},{id:'b',col:0,row:11,w:12,h:8,locked:true}];
 assert.equal(editorPreviewLayout(base,'a',20),base);
});

test('render cache reuses only identical content and bounds retained output',async()=>{
 const {cachedRenderer}=await import('../src/editor/render-cache.js');let calls=0;
 const render=cachedRenderer(s=>{calls++;return s.toUpperCase();},{entries:2,characters:12});
 assert.equal(render('ab'),'AB');assert.equal(render('ab'),'AB');assert.equal(calls,1);
 render('cd');render('ab');render('ef');render('cd');assert.equal(calls,4);
 render('oversized');render('oversized');assert.equal(calls,6);
 assert.equal(render('changed'),'CHANGED');
});

test('Mermaid fences share a safe render placeholder, other code stays code',()=>{
 const source='```mermaid\nflowchart LR\n A["<script>alert(1)</script>"] --> B\n```';
 const html=renderMarkdown(source);
 assert.match(html,/data-mermaid-source=/);
 assert.match(html,/&lt;script&gt;/);
 assert.doesNotMatch(html,/<script>/);
 assert.equal(markdownBlocks(source)[0].type,'code');
 assert.doesNotMatch(renderMarkdown('```python\nprint("mermaid")\n```'),/data-mermaid-source/);
 assert.match(renderMarkdown('~~~mermaid\ngraph TD\n A-->B\n~~~'),/data-mermaid-source=/);
});

import {plainOutput,runPresentation} from '../src/run-output.js';
test('runtime diagnostics do not masquerade as failure and ANSI stays out of visible output',()=>{
 const view=runPresentation({status:'done',stdout:'\x1b[32m完成\x1b[0m\n',stderr:'UserWarning: calibration is approximate\n'});
 assert.equal(view.stdout,'完成\n');assert.equal(view.failed,false);assert.equal(view.traceback,'');assert.equal(view.label,'输出');
 assert.equal(plainOutput('\x1b]0;window title\x07result'),'result');
 assert.equal(plainOutput('\x1b]8;;https://example.com\x1b\\linked text\x1b]8;;\x1b\\'),'linked text');
});
test('error summary selects the final exception while preserving the complete chained traceback',()=>{
 const stderr='ValueError: first cause\n\nDuring handling of the above exception, another exception occurred:\nTraceback (most recent call last):\n  File "experiment.py", line 5\n\x1b[31mIndexError: list index out of range\x1b[0m';
 const view=runPresentation({status:'done',error:'list index out of range',stderr});
 assert.equal(view.summary,'IndexError: list index out of range');assert.ok(view.traceback.includes('ValueError: first cause'));assert.ok(view.traceback.includes('line 5'));assert.doesNotMatch(view.traceback,/\x1b/);
 assert.equal(view.failed,true);assert.equal(view.label,'运行失败');
});
test('interruptions with an empty error value remain errors; no-output completion is distinct from running',()=>{
 const interrupted=runPresentation({status:'done',error:'',stderr:'Traceback (most recent call last):\nKeyboardInterrupt'});
 assert.equal(interrupted.interrupted,true);assert.equal(interrupted.label,'已中断');
 assert.equal(runPresentation({status:'done'}).label,'运行完成 · 无输出');
 assert.equal(runPresentation({status:'running',stdout:'partial'}).label,'运行中…');
 assert.equal(runPresentation({status:'done',error:'本地服务连接失败'}).summary,'本地服务连接失败');
 assert.equal(runPresentation({status:'done',error:'single line',stderr:'single line'}).traceback,'');
});
