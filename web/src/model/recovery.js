// A reload can happen after the disk commit but before its acknowledgement.
// Compare document content, including view state and target paths, before
// treating that recoverable acknowledgement race as a real edit conflict.
const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
const cleanName=value=>String(value).replace(/[\\/\x00-\x1f<>:"|?*]/g,'_').replace(/^[ .]+|[ .]+$/g,'').slice(0,100);
export function equivalentWorkspace(a,b){
 const normalize=workspace=>{
  const {revision,updatedAt,root,kind,noteOrder,clientMutationId,...data}=workspace;
  return {...data,folders:[...(data.folders||[])].sort(),notes:data.notes.map(note=>{
   const parts=(note.path||'').split('/');parts.pop();
   return {...note,path:[...parts,cleanName(note.title)+'.note'].join('/')};
  })};
 };
 return JSON.stringify(stable(normalize(a)))===JSON.stringify(stable(normalize(b)));
}
