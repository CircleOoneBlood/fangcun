import {useEffect,useMemo,useRef,useState} from 'react';
import {plotlySpec} from './plotly-output.js';
import './plotly-output.css';

let runtime:Promise<any>|undefined;
const loadPlotly=()=>runtime??=(import('plotly.js-dist-min').then(module=>module.default||module));

export function PlotlyOutput({value}:{value:any}){
 const chart=useRef<HTMLDivElement>(null);
 const target=useRef<HTMLDivElement>(null);
 const spec=useMemo(()=>plotlySpec(value),[value]);
 const [error,setError]=useState('');
 const [ready,setReady]=useState(false);
 useEffect(()=>{
  const container=chart.current;
  if(!container)return;

  function allowPageScroll(event:WheelEvent){
   // Block Plotly's wheel handlers while leaving native scrolling available.
   if(!container.contains(document.activeElement))event.stopPropagation();
  }

  container.addEventListener('wheel',allowPageScroll,{capture:true,passive:true});
  return()=>container.removeEventListener('wheel',allowPageScroll,true);
 },[]);
 useEffect(()=>{
  const element=target.current;
  let cancelled=false,plotly:any,observer:ResizeObserver|undefined;
  setError('');setReady(false);
  (async()=>{
   try{
    plotly=await loadPlotly();
    if(cancelled||!element)return;
    await plotly.react(element,spec.data,spec.layout,spec.config);
    if(cancelled){plotly.purge(element);return;}
    setReady(true);
    let lastWidth=0;
    observer=new ResizeObserver(entries=>{
     const width=entries[0]?.contentRect.width||0;
     if(width>0&&Math.abs(width-lastWidth)>1){lastWidth=width;void plotly.Plots.resize(element);}
    });
    observer.observe(element);
   }catch(cause){if(!cancelled)setError(cause instanceof Error?cause.message:String(cause));}
  })();
  return()=>{cancelled=true;observer?.disconnect();if(plotly&&element)plotly.purge(element);};
 },[spec]);
 return <div ref={chart} className="kernel-plotly" data-interactive-output="plotly"
  role="group" aria-label="交互式 Python 图表" tabIndex={0}
  onPointerDownCapture={event=>{
   if(event.button===0&&!event.currentTarget.contains(document.activeElement)){
    event.currentTarget.focus({preventScroll:true});
   }
  }}>
  {!ready&&!error&&<span role="status">正在绘制交互图…</span>}
  {error&&<span role="alert">图表无法显示：{error}</span>}
  <div ref={target} className="kernel-plotly-canvas" style={{height:spec.layout.height}}/>
 </div>;
}
