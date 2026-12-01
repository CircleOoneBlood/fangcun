// Rebuild platform sizes from the approved Fangcun icon, without redrawing it.
import {spawnSync} from 'node:child_process';
import {copyFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const run=args=>{
 const result=spawnSync(root+'app/node_modules/.bin/tauri',['icon','design/icon-v11/fangcun-icon.png','-o','app/src-tauri/icons',...args],{cwd:root,stdio:'inherit'});
 if(result.error)throw result.error;
 if(result.status!==0)process.exit(result.status??1);
};
run([]);
run([16,24,48,64,256,512].flatMap(size=>['-p',String(size)]));
copyFileSync(root+'app/src-tauri/icons/64x64.png',root+'web/public/fangcun-icon.png');
