// Keep only the latest pointer sample in each display frame. Flush on release
// so a pointerup arriving before the scheduled frame cannot lose the last move.
export function resizeFrame(update,request=requestAnimationFrame,cancel=cancelAnimationFrame){
 let frame=null,pending=null;
 const flush=()=>{if(frame!==null)cancel(frame);frame=null;const value=pending;pending=null;if(value)update(value);};
 return {push(value){pending=value;if(frame===null)frame=request(flush);},flush(value){if(value)pending=value;flush();},cancel(){if(frame!==null)cancel(frame);frame=null;pending=null;}};
}
