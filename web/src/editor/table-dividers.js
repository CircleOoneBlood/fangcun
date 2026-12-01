// Native pointer coordinates include canvas zoom; stored dimensions are CSS pixels.
export function enableTableDividers(editor) {
  const {box, view} = editor;
  let drag;
  function edge(e) {
    const cell = e.target.closest('th,td');
    if (!cell || view.state.readOnly) return null;
    const r = cell.getBoundingClientRect(), col = cell.cellIndex, row = cell.parentElement.rowIndex;
    if (Math.abs(e.clientX-r.right)<=4) return {axis:'columns', index:col};
    if (col && Math.abs(e.clientX-r.left)<=4) return {axis:'columns', index:col-1};
    if (Math.abs(e.clientY-r.bottom)<=4) return {axis:'rows', index:row};
    if (row && Math.abs(e.clientY-r.top)<=4) return {axis:'rows', index:row-1};
    return null;
  }
  function paint(e) {
    const {axis,index,scale,table,sizes,initial,x,y}=drag;
    const horizontal=axis==='columns';
    const delta=(horizontal?e.clientX-x:e.clientY-y)/scale;
    if (!drag.moved && Math.abs(delta)<2) return;
    drag.moved=true;
    const value=Math.min(10000,Math.max(horizontal?20:1,Math.round(initial+delta)));
    sizes[axis][index]=value;
    if(horizontal){
      table.querySelector('colgroup')?.remove();
      table.style.tableLayout='fixed';
      table.style.width=sizes.columns.reduce((sum,w)=>sum+w,0)+'px';
      Array.from(table.rows[0].cells).forEach((cell,i)=>{cell.style.width=sizes.columns[i]+'px';});
    }else table.rows[index].style.height=value+'px';
    view.requestMeasure();
  }
  function finish(e,save) {
    if(!drag||drag.pointer!==e.pointerId)return;
    if(save)paint(e);
    const {sizes,table,original,moved,source}=drag;
    drag=null;
    delete box.dataset.divider;
    if(box.hasPointerCapture(e.pointerId))box.releasePointerCapture(e.pointerId);
    if(!moved)return;
    editor.press={moved:true};
    if(save && editor.source===source){
      const {from,tableStart=from}=editor.block;
      editor.saveSizeChange(from,tableStart,'<!-- fangcun-table '+JSON.stringify(sizes)+' -->\n');
    }else{
      table.style.cssText=original.style.cssText;
      table.querySelector('colgroup')?.remove();
      if(original.querySelector('colgroup'))table.prepend(original.querySelector('colgroup').cloneNode(true));
      Array.from(table.rows).forEach((row,i)=>{row.style.height=original.rows[i].style.height;});
      Array.from(table.rows[0].cells).forEach((cell,i)=>{cell.style.width=original.rows[0].cells[i].style.width;});
    }
  }
  box.addEventListener('pointerdown',e=>{
    if(drag||e.button!==0||!e.isPrimary)return;
    const at=edge(e);
    if(!at)return;
    e.preventDefault();e.stopPropagation();
    editor.active?.input.blur();
    const table=box.querySelector('table'),rect=table.getBoundingClientRect(),scale=rect.width/table.offsetWidth;
    const sizes={...editor.block.tableSizes};
    const horizontal=at.axis==='columns';
    if(horizontal)sizes.columns=Array.from(table.rows[0].cells,c=>Math.round(c.getBoundingClientRect().width/scale));
    else sizes.rows=[...(sizes.rows||[])];
    drag={...at,table,sizes,source:editor.source,original:table.cloneNode(true),scale,pointer:e.pointerId,x:e.clientX,y:e.clientY,
      initial:horizontal?sizes.columns[at.index]:table.rows[at.index].getBoundingClientRect().height/scale};
    box.setPointerCapture(e.pointerId);
    box.dataset.divider=at.axis;
  },true);
  box.addEventListener('pointermove',e=>{
    if(drag){if(drag.pointer===e.pointerId)paint(e);return;}
    const at=edge(e);
    if(at)box.dataset.divider=at.axis;else delete box.dataset.divider;
  });
  box.addEventListener('pointerleave',()=>{if(!drag)delete box.dataset.divider;});
  box.addEventListener('pointerup',e=>finish(e,true));
  box.addEventListener('pointercancel',e=>finish(e,false));
  box.addEventListener('lostpointercapture',e=>finish(e,false));
}
