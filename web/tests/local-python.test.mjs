import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {EventEmitter} from 'node:events';
import {localPython} from '../server/local-python.mjs';
let handler;
localPython().configureServer({config:{root:process.cwd()},httpServer:new EventEmitter(),middlewares:{use(path,fn){handler=fn;}}});
function request(method,body='',headers={}) {
  return new Promise((resolve,reject)=>{
    const req=Readable.from([body]);req.method=method;req.headers={host:'127.0.0.1:4173',...headers};
    const res=new EventEmitter();res.destroyed=false;res.writeHead=status=>{res.status=status;};res.end=data=>resolve({status:res.status,...JSON.parse(data)});
    Promise.resolve(handler(req,res)).catch(reject);
  });
}
const {token}=await request('GET');
const run=code=>request('POST',JSON.stringify({code}),{'x-fangcun-token':token});
test('requests without the session token cannot execute code',async()=>{assert.equal((await request('POST',JSON.stringify({code:'print(123)'}))).status,403);});
test('foreign origins cannot acquire a runner token',async()=>{assert.equal((await request('GET','',{origin:'https://example.com'})).status,403);});
test('explicit execution returns real stdout and Python failures',async()=>{const result=await run('print("方寸")');assert.equal(result.stdout,'方寸\n');assert.equal(result.exitCode,0);const error=await run('raise ValueError("expected failure")');assert.equal(error.exitCode,1);assert.match(error.stderr,/ValueError: expected failure/);});
test('each execution starts fresh',async()=>{await run('test_value=42');const result=await run('print(test_value)');assert.equal(result.exitCode,1);assert.match(result.stderr,/NameError/);});
test('output is bounded',async()=>{const result=await run('print("x" * 400000)');assert.ok(result.stdout.length<=262144);assert.match(result.stderr,/输出超过限制/);});
