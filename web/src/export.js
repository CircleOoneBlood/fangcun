import {renderMermaidDiagrams} from './editor/mermaid-renderer.js';
export async function exportRendered(elements,type,title){
 await Promise.all(elements.map(element=>renderMermaidDiagrams(element)));
 const {toPng,getFontEmbedCSS}=await import('html-to-image');
 const options={backgroundColor:'#fefefe',pixelRatio:2,preferredFontFormat:'woff2'};
 const fontEmbedCSS=await getFontEmbedCSS(elements[0],options);
 const pictures=[];
 for(const element of elements){await Promise.all([...element.querySelectorAll('img')].map(img=>img.decode().catch(()=>{})));pictures.push({url:await toPng(element,{...options,fontEmbedCSS}),width:element.offsetWidth,height:element.offsetHeight});}
 if(type==='png')return download(pictures[0].url,title+'.png');
 const {jsPDF}=await import('jspdf');let pdf;
 for(const picture of pictures){const width=210,height=Math.min(3000,picture.height/picture.width*width),orientation=height<width?'landscape':'portrait';if(!pdf)pdf=new jsPDF({orientation,unit:'mm',format:[width,height],compress:true});else pdf.addPage([width,height],orientation);pdf.addImage(picture.url,'PNG',0,0,width,height,undefined,'FAST');}
 return download(URL.createObjectURL(pdf.output('blob')),title+'.pdf');
}

function download(url,filename){const a=document.createElement('a');a.download=filename;a.href=url;document.body.appendChild(a);a.click();a.remove();return {url,filename};}
