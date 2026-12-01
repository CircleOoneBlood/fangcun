// Match the storage filename rules before choosing a name for a new import.
const safeTitle=title=>Array.from(String(title).replace(/[\\/\u0000-\u001f<>:"|?*]/g,'_').replace(/^[ .]+|[ .]+$/g,'')).slice(0,100).join('')||'未命名笔记';
export function uniqueImportTitle(title,notes){
 const base=safeTitle(title),occupied=new Set(notes.map(note=>safeTitle(note.title)));
 if(!occupied.has(base))return base;
 for(let index=1;;index++){
  const suffix=index===1?'（导入）':`（导入 ${index}）`;
  const candidate=Array.from(base).slice(0,100-Array.from(suffix).length).join('')+suffix;
  if(!occupied.has(candidate))return candidate;
 }
}
