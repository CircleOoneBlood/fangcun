// Python stderr may contain ordinary diagnostics. Only an explicit error field
// denotes failure; an empty error value is valid (for example KeyboardInterrupt).
export const plainOutput=(text='')=>String(text??'').replace(/\u001b\][\s\S]*?(?:\u0007|\u001b\\)/g,'').replace(/\u001b\[[0-?]*[ -/]*[@-~]/g,'');
export function runPresentation(result){
 const stdout=plainOutput(result.stdout),stderr=plainOutput(result.stderr);
 const failed=typeof result.error==='string',running=result.status==='running';
 const lines=stderr.trim().split('\n').map(line=>line.trim()).filter(Boolean);
 const exception=[...lines].reverse().find(line=>/^(?:[\w.]*Error|[\w.]*Exception|KeyboardInterrupt|SystemExit|GeneratorExit)(?::.*)?$/.test(line));
 const summary=failed?(exception||plainOutput(result.error).trim()||lines.at(-1)||'运行未完成'):'';
 const interrupted=failed&&/^KeyboardInterrupt\b/.test(summary);
 const hasOutput=Boolean(stdout||stderr||result.outputs?.length);
 return {stdout,stderr,failed,running,interrupted,summary,hasOutput,
  traceback:failed&&stderr.trim()!==summary?stderr.trim():'',
  label:running?'运行中…':interrupted?'已中断':failed?'运行失败':hasOutput?'输出':'运行完成 · 无输出'};
}
