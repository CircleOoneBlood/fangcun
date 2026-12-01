import test from 'node:test';
import assert from 'node:assert/strict';
import {linkKind,installLinkNavigation} from '../src/links.js';
import {closeRequestHandler} from '../src/desktop-close.js';
import {shouldShowSlidesForClick,isSameCanvasPress} from '../src/canvas-navigation.js';

test('local source links and line numbers are files, never application routes',()=>{
 for(const href of ['/home/user/project/control','/home/user/项目/file.py:39','geometry.py:39:2','../file.py#L3','file:///home/user/a.py']) assert.equal(linkKind(href),'file');
 for(const href of ['https://example.com','http://example.com','mailto:user@example.com','//example.com']) assert.equal(linkKind(href),'external');
 for(const href of ['javascript:alert(1)','data:text/html,x','command:workbench','\u0000x']) assert.equal(linkKind(href),'invalid');
 assert.equal(linkKind('#heading'),'anchor');
});
test('captured link clicks prevent navigation, keep downloads, and report missing files',async()=>{
 const listeners=new Map(),root={addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:name=>listeners.delete(name)};
 const opened=[],errors=[];
 const dispose=installLinkNavigation({root,baseDir:'/notes/note.note',openFile:async(...args)=>{opened.push(args);if(args[0]==='missing.py')throw new Error('找不到文件');},openExternal:async value=>opened.push(value),onError:error=>errors.push(error)});
 function click(href,download=false,type='click',button=0){let prevented=false;const link={hasAttribute:()=>download,getAttribute:()=>href};listeners.get(type)({type,button,target:{closest:()=>link},preventDefault:()=>{prevented=true;}});return prevented;}
 assert.equal(click('/home/user/a.py:39'),true);assert.deepEqual(opened[0],['/home/user/a.py:39','/notes/note.note']);
 assert.equal(click('blob:export',true),false);
 assert.equal(click('https://example.com',false,'auxclick',1),true);
 click('missing.py');await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(errors,['找不到文件']);
 dispose();assert.equal(listeners.size,0);
});
test('close waits for save and replies with the native request identity',async()=>{
 const calls=[];let saved;
 const flush=()=>new Promise(resolve=>{saved=resolve;});
 const task=closeRequestHandler({flush,invoke:async(...args)=>calls.push(args),onError:()=>assert.fail('unexpected failure')})({payload:7});
 assert.deepEqual(calls,[]);saved();await task;
 assert.deepEqual(calls,[['close_application',{requestId:7}]]);
});
test('save failure reaches a native close fallback instead of trapping the window',async()=>{
 const calls=[];
 await closeRequestHandler({flush:async()=>{throw new Error('offline');},invoke:async(...args)=>calls.push(args),onError:error=>calls.push(error.message)})({payload:8});
 assert.deepEqual(calls,['offline',['close_failed',{requestId:8}]]);
});

import {createReadingMemory} from '../src/reading-position.js';
test('reading position survives reopen and reload, isolated by workspace',()=>{
 const values=new Map();const storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
 const note={id:'note',pages:[{id:'first'},{id:'fourth'}]};
 const memory=createReadingMemory(storage);
 memory.remember('workspace-a',note.id,'fourth',460);memory.flush();
 const reopened=createReadingMemory(storage);
 assert.deepEqual(reopened.get('workspace-a',note),{pageId:'fourth',scrollTop:460});
 assert.deepEqual(reopened.get('workspace-b',note),{pageId:'first',scrollTop:0});
 assert.deepEqual(reopened.get('workspace-a',{...note,pages:[{id:'first'}]}),{pageId:'first',scrollTop:0});
});
test('reading state tolerates unavailable storage and malformed positions',()=>{
 const broken={getItem:()=>{throw Error('unavailable');},setItem:()=>{throw Error('full');}};
 const memory=createReadingMemory(broken),note={id:'n',pages:[{id:'p'}]};
 memory.remember('w','n','p',-12);assert.deepEqual(memory.get('w',note),{pageId:'p',scrollTop:0});
 memory.remember('w','n','p',Infinity);assert.deepEqual(memory.get('w',note),{pageId:'p',scrollTop:0});
 memory.flush();
 assert.deepEqual(createReadingMemory({getItem:()=>'{bad'}).get('w',note),{pageId:'p',scrollTop:0});
 assert.deepEqual(memory.get('w',{id:'empty',pages:[]}),{pageId:undefined,scrollTop:0});
});

test('only primary clicks on slide titles and blocks in the visible workspace explorer reveal slides',()=>{
 const click=(match,button=0)=>({button,target:{closest:selector=>selector.split(', ').includes(match)?{}:null}});
 for(const content of ['.slide-title-input','.slide-heading h1','article[data-block-id]']){
   assert.equal(shouldShowSlidesForClick('files',true,click(content)),true);
   for(const mode of ['pages','variables','packages'])assert.equal(shouldShowSlidesForClick(mode,true,click(content)),false);
   assert.equal(shouldShowSlidesForClick('files',false,click(content)),false);
   for(const button of [1,2])assert.equal(shouldShowSlidesForClick('files',true,click(content,button)),false);
 }
 for(const surface of ['.canvas','.file-row','.scroll-area','dialog'])assert.equal(shouldShowSlidesForClick('files',true,click(surface)),false);
});

test('tap matching tolerates small movement and survives a replaced formula DOM target',()=>{
 const down={pointerId:3,clientX:120,clientY:100};
 assert.ok(isSameCanvasPress(down,{...down,clientX:123,clientY:104,target:{}}));
 assert.equal(isSameCanvasPress(down,{...down,clientY:114}),false);
 assert.equal(isSameCanvasPress(down,{...down,pointerId:4}),false);
 assert.equal(isSameCanvasPress(null,down),false);
});
