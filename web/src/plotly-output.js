export const PLOTLY_MIME='application/vnd.plotly.v1+json';

export function plotlyPayload(output){
 const value=output?.data?.[PLOTLY_MIME];
 return value&&typeof value==='object'&&Array.isArray(value.data)?value:null;
}

export function plotlySpec(value){
 // Plotly mutates its input. Never let camera/legend changes alter cached output.
 const data=structuredClone(value.data),layout=structuredClone(value.layout||{});
 const height=Number(layout.height);
 layout.height=Number.isFinite(height)?Math.max(240,Math.min(1200,height)):520;
 delete layout.width;
 layout.autosize=true;
 layout.uirevision??='python-output';
 return {data,layout,config:{responsive:true,scrollZoom:true,displayModeBar:true,
  displaylogo:false,showLink:false,modeBarButtonsToRemove:['sendDataToCloud','sendChartToCloud']}};
}
