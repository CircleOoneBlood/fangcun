// Bound both entry count and retained UTF-16 characters; never retain DOM or
// source selections. Export and live widgets share the same pure renderer.
export function cachedRenderer(render,{entries=128,characters=1000000}={}){
 const cache=new Map();let size=0;
 return source=>{
  if(cache.has(source)){const item=cache.get(source);cache.delete(source);cache.set(source,item);return item.html;}
  const html=render(source),cost=source.length+html.length;
  if(cost<=characters){
   while(cache.size&&(cache.size>=entries||size+cost>characters)){const key=cache.keys().next().value;size-=cache.get(key).cost;cache.delete(key);}
   cache.set(source,{html,cost});size+=cost;
  }
  return html;
 };
}
