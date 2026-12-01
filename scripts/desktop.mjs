import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const env={...process.env};
if(existsSync(root+'/.tools/cargo/bin/cargo'))Object.assign(env,{CARGO_HOME:root+'/.tools/cargo',RUSTUP_HOME:root+'/.tools/rustup',PATH:root+'/.tools/cargo/bin:'+env.PATH});
const child=spawn('npm',['--prefix','app','run','dev'],{cwd:root,env,stdio:'inherit'});
child.on('exit',code=>process.exit(code??1));
