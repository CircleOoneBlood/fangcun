import {spawnSync} from 'node:child_process';
import {existsSync,copyFileSync,mkdirSync,chmodSync,renameSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const env={...process.env};
if(existsSync(root+'/.tools/cargo/bin/cargo'))Object.assign(env,{CARGO_HOME:root+'/.tools/cargo',RUSTUP_HOME:root+'/.tools/rustup',PATH:root+'/.tools/cargo/bin:'+env.PATH});
const sdk=root+'/.tools/linux-dev';
if(existsSync(sdk)){
 env.PKG_CONFIG_PATH=[sdk+'/usr/lib/x86_64-linux-gnu/pkgconfig',sdk+'/usr/share/pkgconfig',env.PKG_CONFIG_PATH].filter(Boolean).join(':');
 env.LIBRARY_PATH=[sdk+'/usr/lib/x86_64-linux-gnu',sdk+'/usr/lib',env.LIBRARY_PATH].filter(Boolean).join(':');
}
const run=(cmd,args)=>{const result=spawnSync(cmd,args,{cwd:root,env,stdio:'inherit'});if(result.error)throw result.error;if(result.status!==0)process.exit(result.status??1)};
run('npm',['--prefix','web','run','build']);
run('cargo',['build','--release','--features','custom-protocol','--manifest-path','app/src-tauri/Cargo.toml','-j','4']);
mkdirSync(root+'/app/bin',{recursive:true});
copyFileSync(root+'/app/src-tauri/target/release/fangcun',root+'/app/bin/fangcun.next');chmodSync(root+'/app/bin/fangcun.next',0o755);renameSync(root+'/app/bin/fangcun.next',root+'/app/bin/fangcun');
console.log('Built app/bin/fangcun');
