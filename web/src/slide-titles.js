export function slideHeaderHeight(){return 72;}
export function normalizeNoteTitles(note){
 let changed=false;
 const pages=note.pages.map(page=>{
  const heading=page.blocks.find(b=>b.type==='title');if(!heading)return page;
  changed=true;const rest=page.blocks.filter(b=>b.id!==heading.id);
  const offset=heading.row===0&&rest.every(b=>b.row>=heading.h+1)?heading.h+1:0;
  return {...page,title:page.title&&!/^(第一页|未命名页面|未命名幻灯片)$/.test(page.title)?page.title:heading.source,eyebrow:heading.eyebrow||page.eyebrow,subtitle:heading.subtitle||page.subtitle,blocks:rest.map(b=>({...b,row:b.row-offset}))};
 });
 return changed?{...note,pages}:note;
}
