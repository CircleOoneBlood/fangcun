import {WidgetType} from '@codemirror/view';
import {isolateHistory} from '@codemirror/commands';

const previews = new WeakMap();

export function tableDeletionAt(target) {
  const entry = previews.get(target?.closest?.('.markdown-table-preview'));
  if (!entry || entry.view.state.readOnly) return null;
  const {view, block: {from, to, source}} = entry;
  return () => {
    if (!view.dom.isConnected || view.state.readOnly || to > view.state.doc.length || view.state.sliceDoc(from, to) !== source) return false;
    view.dispatch({selection: {anchor: from}});
    view.dispatch({changes: {from, to}, selection: {anchor: from}, userEvent: 'delete', annotations: isolateHistory.of('full')});
    view.focus();
    return true;
  };
}

export function enterProseAfterTable(view, to) {
  const tail = view.state.sliceDoc(to);
  const existing = tail.match(/^\n{0,2}/)[0].length;
  const separator = '\n'.repeat(2 - existing);
  const following = tail.slice(existing);
  const insert = separator + (following && !following.startsWith('\n') ? '\n\n' : '');
  view.dispatch({...(insert ? {changes:{from:to+existing,insert},userEvent:'input',annotations:isolateHistory.of('full')} : {}),
    selection:{anchor:to+2},scrollIntoView:true});
  view.focus();
  return true;
}

export function tableHitPosition(view, cell, range, event) {
  const doc=cell.ownerDocument;
  const caret=doc.caretPositionFromPoint?.(event.clientX,event.clientY);
  const legacy=caret?null:doc.caretRangeFromPoint?.(event.clientX,event.clientY);
  const node=caret?.offsetNode??legacy?.startContainer, offset=caret?.offset??legacy?.startOffset;
  if(node?.nodeType!==3 || !cell.contains(node))return range.from;
  const source=view.state.sliceDoc(range.from,range.to);
  const prefix=doc.createRange();
  prefix.selectNodeContents(cell);prefix.setEnd(node,0);
  const text=node.textContent;
  // Match the clicked text run after earlier runs, including repeated words.
  const walker=doc.createTreeWalker(cell,NodeFilter.SHOW_TEXT);
  let start=0,part;
  while((part=walker.nextNode()) && part!==node){
    const at=source.indexOf(part.textContent,start);
    if(at>=0)start=at+part.textContent.length;
  }
  const at=source.indexOf(text,start);
  return range.from+Math.min(source.length,at>=0?at+offset:prefix.toString().length+offset);
}

export class MarkdownTable extends WidgetType {
  constructor(block,render,editing,activate) {super();Object.assign(this,{block,render,editing,activate});}
  eq(other) {return this.block.from===other.block.from && this.block.source===other.block.source && this.editing===other.editing;}
  toDOM(view) {
    const box=view.dom.ownerDocument.createElement('div'),block=this.block;
    box.className='markdown-preview-block markdown-table-preview obsidian-markdown'+(this.editing?' is-source-preview':'');
    box.dataset.markdownFrom=String(block.from);box.dataset.markdownTo=String(block.to);
    box.setAttribute('aria-label',this.editing?'表格实时预览':'Markdown 表格，点击查看源码');
    box.innerHTML=this.render(block.source);
    previews.set(box,{view,block});
    let down;
    box.addEventListener('mousedown',e=>{
      if(e.button!==0 || e.target.closest('a'))return;
      down=[e.clientX,e.clientY];

    });
    box.addEventListener('click',e=>{
      if(!down || e.button!==0 || e.detail>1 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || view.state.readOnly || e.target.closest('a'))return;
      const [x,y]=down;down=null;
      if(Math.hypot(x-e.clientX,y-e.clientY)>4)return;
      const cell=e.target.closest('td,th');
      if(!cell){
        if(e.clientY>=box.querySelector('table').getBoundingClientRect().bottom)enterProseAfterTable(view,block.to);
        return;
      }
      const row=cell.parentElement.rowIndex;
      const range=block.tableCells.find(c=>c.row===row&&c.column===cell.cellIndex);
      this.activate(view,range?tableHitPosition(view,cell,range,e):block.tableRows[row].to);
    });
    return box;
  }
  ignoreEvent(event){return event.type!=='mousedown' || !!event.target.closest?.('a,button,input,textarea,[data-markdown-interactive]');}
}

export function highlightTableSource(view){
  for(const box of view.dom.querySelectorAll('.markdown-table-preview.is-source-preview')){
    const entry=previews.get(box);
    if(!entry)continue;
    const {block}=entry,{head}=view.state.selection.main;
    let row=block.tableRows.findIndex(line=>head>=line.from&&head<=line.to);
    let column;
    if(row<0 && head>block.tableRows[0].to && head<(block.tableRows[1]?.from??block.to+1)){
      row=0;
      const line=view.state.doc.lineAt(head);
      const before=view.state.sliceDoc(line.from,head).trimStart();
      column=Math.max(0,(before.match(/\|/g)||[]).length-(before.startsWith('|')?1:0));
    }else if(row>=0){
      const cells=block.tableCells.filter(c=>c.row===row);
      column=(cells.find(c=>head<=c.to)||cells.at(-1))?.column;
    }
    const next=box.querySelector('table')?.rows[row]?.cells[Math.min(column??-1,block.tableColumns-1)];
    const old=box.querySelector('.table-source-active');
    if(old!==next){old?.classList.remove('table-source-active');next?.classList.add('table-source-active');}
  }
}
