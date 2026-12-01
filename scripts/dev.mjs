import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const children=[];
const start=(command,args,env={})=>{const child=spawn(command,args,{cwd:root,stdio:'inherit',env:{...process.env,...env}});children.push(child);child.on('exit',code=>{if(code)stop(code)});return child;};
const stop=(code=0)=>{for(const child of children)child.kill('SIGTERM');process.exit(code);};
process.on('SIGINT',()=>stop());process.on('SIGTERM',()=>stop());
start(root+'/.venv/bin/python',['-m','fangcun_server.main','--project-root',root],{PYTHONPATH:root+'/server/src'});
start('npm',['--prefix','web','run','dev']);
