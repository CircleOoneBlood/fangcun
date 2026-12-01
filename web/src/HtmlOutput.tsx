import {useMemo,useState} from 'react';

// Opaque-origin frame with no network or host access. The artifact owns its JS state.
const policy = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'\">";

export function HtmlOutput({html,staticView=false}:{html:string;staticView?:boolean}) {
 const document=useMemo(()=>policy+html,[html]);
 const [loaded,setLoaded]=useState(false);
 if(staticView)return <div className="output-unavailable">HTML 交互回放</div>;
 return <div data-interactive-output="html" style={{width:'100%'}}>
  {!loaded&&<span role="status">正在载入交互内容…</span>}
  <iframe title="HTML 交互输出" sandbox="allow-scripts" srcDoc={document}
   onLoad={()=>setLoaded(true)} data-html-ready={loaded?'true':'false'}
   referrerPolicy="no-referrer"
   style={{display:'block',width:'100%',height:660,border:0,background:'#fff'}}/>
 </div>;
}
