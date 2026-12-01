// JSON responses have fresh identities. Retain unchanged branches, including
// ID-addressed items after insertion/reordering, so saving doesn't redraw notes.
export function structuralShare(before, after) {
 if(Object.is(before,after))return before;
 if(!before||!after||typeof before!=='object'||typeof after!=='object'||Array.isArray(before)!==Array.isArray(after))return after;
 const keys=Object.keys(after);
 let unchanged=Object.keys(before).length===keys.length;
 const result=Array.isArray(after)?[]:{};
 const byId=Array.isArray(before)?new Map(before.filter(x=>x&&typeof x==='object'&&typeof x.id==='string').map(x=>[x.id,x])):null;
 for(const key of keys){
  const value=after[key];
  const previous=byId&&value&&typeof value.id==='string'?byId.get(value.id):before[key];
  result[key]=structuralShare(previous,value);
  if(!Object.hasOwn(before,key)||result[key]!==before[key])unchanged=false;
 }
 return unchanged?before:result;
}
