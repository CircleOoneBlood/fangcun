import {useLayoutEffect,useRef} from 'react';
import {EditorState,Annotation} from '@codemirror/state';
import {EditorView,keymap,drawSelection} from '@codemirror/view';
import {defaultKeymap,history,historyKeymap,indentWithTab} from '@codemirror/commands';
import {bracketMatching,indentOnInput,indentUnit,syntaxHighlighting,HighlightStyle} from '@codemirror/language';
import {python} from '@codemirror/lang-python';
import {markdown,markdownLanguage} from '@codemirror/lang-markdown';
import {tags} from '@lezer/highlight';
import {markdownLivePreview} from './markdown-live-preview.js';
import {markdownBlocks} from './markdown-blocks.js';
import {markdownImageLabel} from '../links.js';
import {imageFileName,clipboardImageFile,readNativeClipboardImage,usesNativeImageClipboard} from '../image-clipboard.js';
import './editor.css';

const external=Annotation.define();
const colors=HighlightStyle.define([
 {tag:tags.keyword,color:'#8c4cb4'},{tag:tags.comment,color:'#687580',fontStyle:'italic'},
 {tag:[tags.string,tags.docString],color:'#3d8466'},{tag:tags.number,color:'#92672f'},
 {tag:[tags.function(tags.variableName),tags.function(tags.propertyName)],color:'#326fb8'},
 {tag:[tags.bool,tags.null],color:'#9b67b9'},{tag:tags.operator,color:'#657b94'},
 {tag:tags.heading,class:'md-heading-text'},{tag:tags.strong,class:'md-strong'},
 {tag:tags.emphasis,class:'md-emphasis'},{tag:[tags.link,tags.url],class:'md-link'},
 {tag:tags.monospace,class:'md-inline-code'},{tag:[tags.processingInstruction,tags.meta],class:'md-formatting'},
]);
// Keep the painted caret inside the scrolling viewport at column zero.
// Zero line/content padding clipped its left border (and the first-line top)
// when the canvas was scaled.
const theme=EditorView.theme({
 '&':{backgroundColor:'transparent',color:'#29343e'},'&.cm-focused':{outline:'none'},
 '.cm-content':{padding:'2px 0',caretColor:'#35473e',minHeight:'1.5em'},
 '.cm-line':{padding:'0 2px'},'.cm-scroller':{fontFamily:'inherit',overflow:'auto',lineHeight:'inherit'},
 '.cm-selectionBackground,&.cm-focused .cm-selectionBackground':{backgroundColor:'#4795ff29'},
 '.cm-cursor':{borderLeftColor:'#35473e'},'.cm-matchingBracket':{backgroundColor:'#6aabff24',outline:'1px solid #8fc0ff66'},
});

export function BlockEditor({block,active,onFocus,onChange,onBlur,onRun,onMeasure,onPasteImage,onPasteError,renderMarkdown}){
 const parent=useRef(null),viewRef=useRef(null),callbacks=useRef(null);
 callbacks.current={onFocus,onChange,onBlur,onRun,onMeasure,onPasteImage,onPasteError};
 useLayoutEffect(()=>{
  const isMarkdown=block.type==='markdown';
  let pendingImage, nativePasteFallback;
  function editorTarget(event,view){
   return event.target===view.contentDOM || (view.contentDOM.contains(event.target) &&
    !event.target.closest?.('input,textarea,button,[contenteditable="false"]'));
  }
  async function pasteImage(view,loadFile){
   if(pendingImage||!callbacks.current.onPasteImage)return;
   const range=view.state.selection.main;
   const pending={from:range.from,to:range.to};
   pendingImage=pending;
   try{
    const file=await loadFile();
    if(!file||viewRef.current!==view)return;
    const source=await callbacks.current.onPasteImage(file);
    if(!source||viewRef.current!==view)return;
    const {from,to}=pending;
    const before=view.state.sliceDoc(Math.max(0,from-2),from);
    const gap=!from||before.endsWith('\n\n')?'':before.endsWith('\n')?'\n':'\n\n';
    const insert=gap+'!['+markdownImageLabel(imageFileName(file)||'图片')+']('+source+')\n\n';
    const sameSelection=view.state.selection.main.from===from&&view.state.selection.main.to===to;
    pendingImage=null;
    view.dispatch({
     changes:{from,to,insert},
     ...(sameSelection?{selection:{anchor:from+insert.length},scrollIntoView:true}:{}),
     userEvent:'input.paste',
    });
   }catch(error){
    if(viewRef.current===view)callbacks.current.onPasteError?.(typeof error==='string'?error:error?.message||'无法粘贴图片');
   }finally{pendingImage=null;}
  }
  const imagePaste=EditorView.domEventHandlers({
   paste(event,view){
    clearTimeout(nativePasteFallback);
    if(!editorTarget(event,view))return false;
    const file=clipboardImageFile(event.clipboardData);
    if(file){
     event.preventDefault();
     void pasteImage(view,()=>file);
     return true;
    }
    const types=Array.from(event.clipboardData?.types??[]);
    if(usesNativeImageClipboard()&&!types.some(type=>type.startsWith('text/'))){
     event.preventDefault();
     void pasteImage(view,readNativeClipboardImage);
     return true;
    }
    return false;
   },
   keydown(event,view){
    if(!usesNativeImageClipboard()||!editorTarget(event,view)||event.isComposing||event.repeat||
     !event.ctrlKey||event.altKey||event.shiftKey||event.key.toLowerCase()!=='v')return false;
    // Let WebKit deliver its normal text paste before trying the native image reader.
    clearTimeout(nativePasteFallback);
    nativePasteFallback=setTimeout(()=>{
     if(viewRef.current===view&&view.hasFocus)void pasteImage(view,readNativeClipboardImage);
    },100);
    return false;
   },
  });
  const view=new EditorView({parent:parent.current,state:EditorState.create({doc:block.source,extensions:[
   history(),drawSelection(),indentOnInput(),indentUnit.of('    '),bracketMatching(),theme,
   isMarkdown?[imagePaste,markdown({base:markdownLanguage,codeLanguages:info=>/^(python|py)$/i.test(info)?python().language:null}),EditorView.lineWrapping,markdownLivePreview({markdownBlocks,renderMarkdown})]:python(),
   syntaxHighlighting(colors),
   EditorView.contentAttributes.of({role:'textbox','aria-label':isMarkdown?'Markdown 编辑器':'Python 编辑器','aria-multiline':'true',spellcheck:'false'}),
   keymap.of([{key:'Mod-Enter',run:v=>{v.contentDOM.blur();return true;}},{key:'Escape',run:v=>{if(v.composing)return false;v.contentDOM.blur();return true;}},{key:'Shift-Enter',run:()=>{if(isMarkdown)return false;callbacks.current.onRun?.();return true;}},indentWithTab,...defaultKeymap,...historyKeymap]),
   EditorView.updateListener.of(u=>{
    if(!u.docChanged)return;
    if(pendingImage){
     const empty=pendingImage.from===pendingImage.to;
     pendingImage.from=u.changes.mapPos(pendingImage.from,empty?1:-1);
     pendingImage.to=u.changes.mapPos(pendingImage.to,1);
    }
    if(!u.transactions.some(t=>t.annotation(external)))callbacks.current.onChange(u.state.doc.toString());
   }),
  ]})});
  viewRef.current=view;const observer=new ResizeObserver(()=>callbacks.current.onMeasure?.());observer.observe(view.dom);return()=>{clearTimeout(nativePasteFallback);observer.disconnect();viewRef.current=null;view.destroy();};
 },[block.id,block.type]);
 useLayoutEffect(()=>{const view=viewRef.current;if(view&&view.state.doc.toString()!==block.source)view.dispatch({changes:{from:0,to:view.state.doc.length,insert:block.source},annotations:external.of(true)});},[block.source]);
 useLayoutEffect(()=>{if(active&&!parent.current?.contains(document.activeElement))viewRef.current?.focus();},[active]);
 // Cancel HTML text dragging before CM (or a preview widget) handles it. A
 // repeat drag over highlighted text should select again, never relocate it.
 return <div ref={parent} onFocusCapture={()=>callbacks.current.onFocus()} onBlurCapture={event=>{if(!event.currentTarget.contains(event.relatedTarget))callbacks.current.onBlur();}} onDragStartCapture={event=>event.preventDefault()} className={`live-block-editor ${block.type==='markdown'?'markdown-editor':'python-editor'}`}/>;
}
