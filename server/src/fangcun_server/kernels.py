from __future__ import annotations

import asyncio
import ast
import base64
import json
import os
import re
import sys
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from queue import Empty

from jupyter_client import AsyncKernelManager
from .storage import StorageError, atomic_write, encode

# An idle process with its cwd inside a Windows workspace prevents renames.
PARK_IDLE_KERNEL = os.name == 'nt'


@dataclass
class Session:
    manager: AsyncKernelManager
    client: object
    directory: Path
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


class KernelPool:
    def __init__(self, storage, emit):
        self.storage, self.emit = storage, emit
        self.sessions = {}
        self.start_lock = asyncio.Lock()

    async def session(self, workspace_id, note_id):
        key = (workspace_id, note_id)
        async with self.start_lock:
            if key in self.sessions:
                return self.sessions[key]
            directory = self.storage.note_dir(workspace_id, note_id)
            runtime = self.storage.data_dir / '.kernels'
            runtime.mkdir(parents=True, exist_ok=True)
            manager = AsyncKernelManager(kernel_name='python3', connection_file=str(runtime / f'{uuid.uuid4()}.json'))
            manager.kernel_spec.argv = [sys.executable, '-m', 'ipykernel_launcher', '-f', '{connection_file}']
            env = dict(os.environ)
            env.pop('PYTHONPATH', None)
            env['MPLBACKEND'] = 'module://matplotlib_inline.backend_inline'
            await manager.start_kernel(cwd=str(runtime if PARK_IDLE_KERNEL else directory), env=env)
            client = manager.client()
            client.start_channels()
            try:
                await client.wait_for_ready(timeout=30)
                init_id = client.execute("get_ipython().run_line_magic('matplotlib', 'inline')", silent=True, store_history=False)
                while True:
                    msg = await client.get_iopub_msg(timeout=30)
                    if msg.get('parent_header', {}).get('msg_id') == init_id and msg['msg_type'] == 'status' and msg['content']['execution_state'] == 'idle':
                        break
            except BaseException:
                client.stop_channels()
                await manager.shutdown_kernel(now=True)
                raise
            session = Session(manager, client, directory)
            self.sessions[key] = session
            return session

    async def _change_cwd(self, session, statement):
        # Wait for the kernel to release its directory before reporting the run complete.
        message_id = session.client.execute(statement, silent=True, store_history=False)
        async with asyncio.timeout(10):
            while True:
                reply = await session.client.get_shell_msg(timeout=10)
                if reply.get('parent_header', {}).get('msg_id') == message_id:
                    if reply['content']['status'] != 'ok':
                        raise StorageError('Python 无法切换工作目录')
                    return

    async def run(self, workspace_id, note_id, block_id, code):
        if not isinstance(code, str) or len(code) > 1_000_000:
            raise StorageError('代码过长或格式无效')
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', block_id):
            raise StorageError('模块 ID 无效')
        session = await self.session(workspace_id, note_id)
        if session.lock.locked():
            raise StorageError('这篇笔记已有代码正在运行，请等待或中断')
        async with session.lock:
            directory = self.storage.note_dir(workspace_id, note_id)
            if PARK_IDLE_KERNEL and directory == session.directory:
                # Keep a user-chosen cwd across cells, including changes made with %cd.
                await self._change_cwd(session, '__import__("os").chdir('
                    'getattr(get_ipython(), "_fangcun_cwd", ' + repr(str(directory)) + '))')
            elif directory != session.directory:
                session.client.execute('__import__("os").chdir(' + repr(str(directory)) + ')', silent=True, store_history=False)
                session.directory = directory
            run_id = str(uuid.uuid4())
            context = {'workspaceId': workspace_id, 'noteId': note_id, 'blockId': block_id, 'runId': run_id}
            result = {'status': 'running', 'stdout': '', 'stderr': '', 'outputs': []}
            await self.emit('kernel.output', {**context, 'result': result.copy()})
            message_id = session.client.execute(code, store_history=True, allow_stdin=False, stop_on_error=True)
            size = 0
            try:
                async with asyncio.timeout(300):
                    while True:
                        try:
                            msg = await session.client.get_iopub_msg(timeout=1)
                        except Empty:
                            if not await session.manager.is_alive():
                                raise StorageError('Python 内核已退出，请重启')
                            continue
                        if msg.get('parent_header', {}).get('msg_id') != message_id:
                            continue
                        content, kind = msg['content'], msg['msg_type']
                        if kind == 'status' and content['execution_state'] == 'idle':
                            break
                        if kind == 'stream':
                            text = content['text']
                            size += len(text)
                            if size <= 2_000_000:
                                result['stdout' if content['name'] == 'stdout' else 'stderr'] += text
                            elif not result.get('truncated'):
                                result['truncated'] = True
                                result['stderr'] += '\n输出超过 2 MB，后续文本已省略。'
                        elif kind == 'error':
                            result['stderr'] += '\n'.join(content.get('traceback', [content.get('evalue', '运行失败')]))
                            result['error'] = content.get('evalue', '运行失败')
                        elif kind in ('display_data', 'execute_result', 'update_display_data'):
                            output = {'output_type': kind, **content}
                            bundle = output.get('data', {})
                            if 'image/png' in bundle:
                                filename = f'{block_id}-{run_id}-{len(result["outputs"])}.png'
                                cache = self.storage.note_dir(workspace_id, note_id) / '.cache'
                                atomic_write(cache / filename, base64.b64decode(bundle['image/png']))
                                output = {**output, 'data': {k: v for k, v in bundle.items() if k != 'image/png'}, 'resources': {'image/png': f'/api/output/{workspace_id}/{note_id}/{filename}'}}
                            if kind == 'update_display_data' and content.get('transient', {}).get('display_id'):
                                display_id = content['transient']['display_id']
                                result['outputs'] = [output if o.get('transient', {}).get('display_id') == display_id else o for o in result['outputs']]
                            else:
                                result['outputs'].append(output)
                        elif kind == 'clear_output':
                            result['stdout'], result['stderr'], result['outputs'] = '', '', []
                        elif kind == 'execute_input':
                            result['executionCount'] = content.get('execution_count')
                        else:
                            continue
                        await self.emit('kernel.output', {**context, 'result': result.copy()})
            except TimeoutError:
                await session.manager.interrupt_kernel()
                result['error'] = '本次运行达到 5 分钟上限，已中断；变量仍保留。'
            except Exception as exc:
                result['error'] = str(exc)
            if PARK_IDLE_KERNEL and await session.manager.is_alive():
                runtime = self.storage.data_dir / '.kernels'
                await self._change_cwd(session,
                    'setattr(get_ipython(), "_fangcun_cwd", __import__("os").getcwd()); '
                    '__import__("os").chdir(' + repr(str(runtime)) + ')')
            result['status'] = 'done'
            cache = self.storage.note_dir(workspace_id, note_id) / '.cache'
            atomic_write(cache / f'{block_id}.json', encode(result))
            await self.emit('kernel.output', {**context, 'result': result})
            return result

    async def variables(self, workspace_id, note_id):
        self.storage.note_dir(workspace_id, note_id)
        session = self.sessions.get((workspace_id, note_id))
        if not session:
            return {'status': 'inactive', 'variables': []}
        if session.lock.locked():
            return {'status': 'busy', 'variables': []}
        # user_expressions has no history entry or helper variables in user_ns.
        expression = """__import__('json').dumps([
            {'name': k, 'type': type(v).__name__, 'value':
             repr(v)[:300] if type(v) in (str, int, float, bool, complex, type(None)) else
             repr(v[:20])[:300] if type(v) in (list, tuple) and all(type(x) in (str, int, float, bool, complex, type(None)) for x in v[:20]) else
             repr(dict(list(v.items())[:20]))[:300] if type(v) is dict and all(type(x) in (str, int, float, bool, type(None)) for pair in list(v.items())[:20] for x in pair) else
             str(len(v)) + ' 项' if type(v) in (list, tuple, dict, set, bytes, bytearray) else
             str(v.shape) if type(v).__module__ == 'numpy' and type(v).__name__ == 'ndarray' else
             '<' + type(v).__name__ + '>'}
            for k, v in list(get_ipython().user_ns.items())
            if not k.startswith('_') and k not in ('In', 'Out', 'get_ipython', 'exit', 'quit', 'open')
            and type(v).__name__ not in ('module', 'function', 'builtin_function_or_method', 'type')
        ][:500], ensure_ascii=False)"""
        async with session.lock:
            message_id = session.client.execute('', silent=True, store_history=False, user_expressions={'variables': expression})
            try:
                async with asyncio.timeout(5):
                    while True:
                        reply = await session.client.get_shell_msg(timeout=5)
                        if reply.get('parent_header', {}).get('msg_id') != message_id:
                            continue
                        value = reply['content'].get('user_expressions', {}).get('variables', {})
                        if value.get('status') != 'ok':
                            raise StorageError('暂时无法读取变量，请稍后刷新')
                        variables = json.loads(ast.literal_eval(value['data']['text/plain']))
                        return {'status': 'ready', 'variables': sorted(variables, key=lambda item: item['name'])}
            except (TimeoutError, Empty):
                raise StorageError('读取变量超时，请等待代码运行结束后刷新')

    async def interrupt(self, workspace_id, note_id):
        session = self.sessions.get((workspace_id, note_id))
        if session:
            await session.manager.interrupt_kernel()
        return {'interrupted': bool(session)}

    async def restart(self, workspace_id, note_id):
        key = (workspace_id, note_id)
        session = self.sessions.get(key)
        if session:
            await session.manager.interrupt_kernel()
            async with session.lock:
                session.client.stop_channels()
                await session.manager.shutdown_kernel(now=True)
                self.sessions.pop(key, None)
        await self.session(workspace_id, note_id)
        return {'restarted': True}

    def outputs(self, workspace_id, note_id):
        cache = self.storage.note_dir(workspace_id, note_id) / '.cache'
        return {p.stem: json.loads(p.read_bytes()) for p in cache.glob('*.json')}

    async def close(self):
        for session in list(self.sessions.values()):
            session.client.stop_channels()
            await session.manager.shutdown_kernel(now=True)
        self.sessions.clear()
