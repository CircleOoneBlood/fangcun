from __future__ import annotations

import argparse
import hashlib
import asyncio
from contextlib import asynccontextmanager
import json
import os
from pathlib import Path
import secrets
import sys
import threading
import time
import shutil
import importlib.metadata

import uvicorn
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse, Response
from starlette.routing import Route, WebSocketRoute, Mount
from starlette.staticfiles import StaticFiles
from starlette.websockets import WebSocket, WebSocketDisconnect
from .storage import WorkspaceStore, StorageError, contained
from .kernels import KernelPool
from .ai_access import access_info, skill_archive
from .cli_install import cli_install_command, install_cli
from .preview_cache import sweep_previews
from .paths import default_data_dir
from .course_sync import CourseSync


def create_app(data_dir, project_root, port=8765):
    project_root = Path(project_root).resolve()
    public_dir = project_root / 'web' / 'public'
    if not public_dir.is_dir():
        public_dir = project_root / 'web' / 'dist'
    storage = WorkspaceStore(Path(data_dir), public_dir, schema_path=project_root / 'protocol/schema/workspaces.json')
    token = secrets.token_urlsafe(32)
    connections = set()
    storage_lock = asyncio.Lock()
    origins = {f'http://{host}:{p}' for host in ('127.0.0.1', 'localhost') for p in (4173, 4174, port)} | {'tauri://localhost', 'http://tauri.localhost'}

    async def emit(kind, payload):
        for connection in list(connections):
            try:
                await connection({'type': kind, 'payload': payload})
            except (RuntimeError, WebSocketDisconnect):
                connections.discard(connection)

    kernels = KernelPool(storage, emit)
    courses = CourseSync(storage, storage_lock)

    def allowed(request):
        host = request.headers.get('host', '').split(':')[0]
        origin = request.headers.get('origin')
        return host in ('127.0.0.1', 'localhost', 'testserver') and (origin is None or origin in origins) and request.headers.get('sec-fetch-site') != 'cross-site'

    def authenticated(request):
        return allowed(request) and secrets.compare_digest(request.cookies.get('fangcun_session', ''), token)

    async def bootstrap(request: Request):
        if not allowed(request):
            return JSONResponse({'error': '来源不允许'}, status_code=403)
        response = JSONResponse({'version': 1, 'python': sys.executable, 'dataDir': str(storage.data_dir), 'workspaceParent': str(Path.home() / 'Documents')})
        response.set_cookie('fangcun_session', token, httponly=True, samesite='strict', path='/api')
        response.headers['Cache-Control'] = 'no-store'
        return response

    async def dispatch(kind, payload):
        if isinstance(kind, str) and kind.startswith('course.'):
            if kind == 'course.apply' and any(wid == payload.get('workspaceId') and session.lock.locked()
                                               for (wid, _), session in kernels.sessions.items()):
                raise StorageError('工作区内的 Python 正在运行，请结束运行后再同步')
            result = await courses.request(kind, payload)
            if kind == 'course.apply':
                await emit('workspace.changed', {'id': payload['workspaceId'], 'revision': result['revision']})
            return result
        if kind == 'ai.info':
            return await asyncio.to_thread(access_info, project_root, storage.data_dir, port)
        if kind == 'ai.install-cli':
            if os.name == 'nt':
                # The Windows bundle already ships a runnable command.
                return await asyncio.to_thread(access_info, project_root, storage.data_dir, port)
            try:
                await asyncio.to_thread(install_cli, project_root)
            except (OSError, ValueError) as error:
                raise StorageError(str(error)) from error
            return await asyncio.to_thread(access_info, project_root, storage.data_dir, port)
        if kind == 'workspace.list':
            async with storage_lock:
                return await asyncio.to_thread(storage.list)
        if kind == 'workspace.importLegacy':
            async with storage_lock:
                return await asyncio.to_thread(storage.import_legacy, payload['store'])
        if kind == 'workspace.create':
            async with storage_lock:
                return await asyncio.to_thread(storage.create, payload['name'], payload.get('root'))
        if kind == 'workspace.open':
            async with storage_lock:
                return await asyncio.to_thread(storage.open, payload['root'])
        if kind == 'workspace.relocate':
            async with storage_lock:
                if kernels.start_lock.locked() or any(session.lock.locked() for (wid, _), session in kernels.sessions.items() if wid == payload['id']):
                    raise StorageError('Python 正在运行，请结束后再改名或移动工作区')
                saved = await asyncio.to_thread(storage.relocate, payload['id'], payload.get('name'), payload.get('parent'))
            await emit('workspace.changed', {'id': saved['id'], 'revision': saved['revision']})
            return saved
        if kind == 'python.packages':
            def installed():
                items = {d.metadata['Name']: d.version for d in importlib.metadata.distributions() if d.metadata['Name']}
                return {'python': sys.executable, 'packages': [{'name': n, 'version': v} for n, v in sorted(items.items(), key=lambda p: p[0].lower())]}
            return await asyncio.to_thread(installed)
        if kind == 'kernel.variables':
            return await kernels.variables(payload['workspaceId'], payload['noteId'])
        if kind == 'workspace.activate':
            async with storage_lock:
                saved = await asyncio.to_thread(storage.load, payload['id'])
                storage.registry['activeId'] = payload['id']
                await asyncio.to_thread(storage.save_registry)
            return saved
        if kind == 'workspace.save':
            async with storage_lock:
                saved = await asyncio.to_thread(storage.save, payload['id'], payload['revision'], payload['workspace'])
            await emit('workspace.changed', {'id': saved['id'], 'revision': saved['revision']})
            return saved
        if kind == 'kernel.run':
            return await kernels.run(payload['workspaceId'], payload['noteId'], payload['blockId'], payload['code'])
        if kind == 'kernel.interrupt':
            return await kernels.interrupt(payload['workspaceId'], payload['noteId'])
        if kind == 'kernel.restart':
            return await kernels.restart(payload['workspaceId'], payload['noteId'])
        if kind == 'kernel.outputs':
            return kernels.outputs(payload['workspaceId'], payload['noteId'])
        raise StorageError('不支持的请求')

    async def websocket(websocket: WebSocket):
        if not authenticated(websocket) or websocket.headers.get('origin') not in origins:
            await websocket.close(code=1008)
            return
        await websocket.accept()
        send_lock = asyncio.Lock()
        async def send(message):
            async with send_lock:
                await websocket.send_json(message)
        connections.add(send)
        tasks = set()
        async def respond(message):
            try:
                if not isinstance(message, dict) or not isinstance(message.get('id'), str) or not isinstance(message.get('payload', {}), dict):
                    raise StorageError('消息格式无效')
                result = await dispatch(message.get('type'), message.get('payload', {}))
                reply = {'id': message['id'], 'type': 'result', 'payload': result}
            except Exception as exc:
                reply = {'id': message.get('id') if isinstance(message, dict) else None, 'type': 'error', 'error': {'code': getattr(exc, 'code', 'internal'), 'message': str(exc)}}
            try:
                await send(reply)
            except (RuntimeError, WebSocketDisconnect):
                pass
        try:
            while True:
                message = await websocket.receive_json()
                task = asyncio.create_task(respond(message))
                tasks.add(task)
                task.add_done_callback(tasks.discard)
        except WebSocketDisconnect:
            pass
        finally:
            connections.discard(send)
            # In-flight kernels finish and cache results even if a window reloads.

    async def resource(request: Request):
        if not authenticated(request):
            return JSONResponse({'error': '未连接本地服务'}, status_code=403)
        try:
            args = request.path_params
            name = args['name']
            if Path(name).name != name or Path(name).suffix not in ('.png', '.jpg', '.jpeg', '.gif', '.webp'):
                raise StorageError('资源格式无效')
            folder = storage.note_dir(args['workspace_id'], args['note_id'])
            subfolder = '.cache' if request.url.path.startswith('/api/output/') else 'assets'
            path = contained(folder, subfolder + '/' + name)
            if not path.is_file():
                return JSONResponse({'error': '资源不存在'}, status_code=404)
            return FileResponse(path, headers={'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=3600'})
        except (StorageError, OSError):
            return JSONResponse({'error': '资源不存在'}, status_code=404)

    async def upload(request: Request):
        if not authenticated(request):
            return JSONResponse({'error': '未连接本地服务'}, status_code=403)
        media = request.headers.get('content-type', '').split(';')[0]
        extension = {'image/png':'png','image/jpeg':'jpeg','image/webp':'webp','image/gif':'gif'}.get(media)
        if not extension:
            return JSONResponse({'error': '图片格式不支持'}, status_code=415)
        content = bytearray()
        async for chunk in request.stream():
            content.extend(chunk)
            if len(content)>5*1024*1024:
                return JSONResponse({'error': '图片超过 5 MB'}, status_code=413)
        try:
            args=request.path_params
            folder=storage.note_dir(args['workspace_id'],args['note_id'])
            name=hashlib.sha256(content).hexdigest()[:24]+'.'+extension
            from .storage import atomic_write
            atomic_write(folder/'assets'/name,bytes(content))
            return JSONResponse({'source':f'/api/assets/{args["workspace_id"]}/{args["note_id"]}/{name}'})
        except StorageError as error:
            return JSONResponse({'error':str(error)},status_code=400)

    async def ai_download(request):
        if not authenticated(request):
            return JSONResponse({'error': '未连接本地服务'}, status_code=403)
        package = request.path_params['package']
        if package == 'cli':
            if os.name == 'nt':
                return JSONResponse({'error': 'Windows 版已内置 CLI，可在设置中复制命令路径'}, status_code=404)
            if not (project_root / 'scripts/install-cli.py').is_file():
                return JSONResponse({'error': '未找到 CLI 安装器'}, status_code=404)
            content = '#!/bin/sh\nset -eu\nexec ' + cli_install_command(project_root, sys.executable) + ' "$@"\n'
            name, mime = 'install-fangcun-cli.sh', 'text/x-shellscript'
        else:
            try:
                content = await asyncio.to_thread(skill_archive, project_root, package)
            except (KeyError, OSError, ValueError):
                return JSONResponse({'error': '未找到完整的 Skill 安装包'}, status_code=404)
            name, mime = package + '-skill.zip', 'application/zip'
        return Response(content, media_type=mime, headers={
            'Content-Disposition': f'attachment; filename="{name}"',
            'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        })

    async def health(request):
        return JSONResponse({'ok': True, 'version': 1, 'courseSyncVersion': 1, 'githubAccountVersion': 1, 'sharedBookVersion': 1, 'app': 'fangcun',
                             'dataDir': str(storage.data_dir), 'projectRoot': str(project_root)})

    async def clean_previews():
        while True:
            await asyncio.to_thread(sweep_previews, storage.data_dir)
            await asyncio.sleep(60)

    @asynccontextmanager
    async def lifespan(app):
        cleanup = asyncio.create_task(clean_previews())
        try:
            yield
        finally:
            cleanup.cancel()
            await asyncio.gather(cleanup, return_exceptions=True)
            await kernels.close()

    routes = [Route('/api/session', bootstrap), Route('/api/ai/download/{package}', ai_download), Route('/api/upload/{workspace_id}/{note_id}', upload, methods=['POST']), Route('/api/health', health), WebSocketRoute('/api/ws', websocket), Route('/api/assets/{workspace_id}/{note_id}/{name}', resource), Route('/api/output/{workspace_id}/{note_id}/{name}', resource)]
    dist = project_root / 'web' / 'dist'
    if dist.is_dir():
        routes.append(Mount('/', StaticFiles(directory=dist, html=True), name='web'))
    app = Starlette(routes=routes, lifespan=lifespan)
    app.state.storage, app.state.kernels, app.state.courses = storage, kernels, courses
    return app


def prepare_data_dir(project_root, data_dir):
    data_dir.mkdir(parents=True, exist_ok=True)
    legacy = project_root / 'workspaces/.registry.json'
    target = data_dir / '.registry.json'
    if data_dir == default_data_dir() and not target.exists() and legacy.is_file():
        # Move only the application index. User workspaces stay where they are.
        shutil.copy2(legacy, target)
    return data_dir


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--project-root', type=Path, default=Path(__file__).resolve().parents[3])
    parser.add_argument('--data-dir', type=Path)
    parser.add_argument('--port', type=int, default=8765)
    parser.add_argument('--parent-pid', type=int)
    parser.add_argument('--watch-stdin', action='store_true', help='Exit when the desktop closes its pipe')
    args = parser.parse_args()
    os.umask(0o077)
    data_dir = prepare_data_dir(args.project_root, args.data_dir or default_data_dir())
    app = create_app(data_dir, args.project_root, args.port)
    server = uvicorn.Server(uvicorn.Config(app, host='127.0.0.1', port=args.port,
                                          ws_max_size=16*1024*1024, log_level='warning'))
    if args.watch_stdin or args.parent_pid:
        def watch_parent():
            if args.watch_stdin:
                # The desktop's write handle also closes if the desktop crashes.
                while sys.stdin.buffer.read(1):
                    pass
            else:
                while os.getppid() == args.parent_pid:
                    time.sleep(1)
            server.should_exit = True
        threading.Thread(target=watch_parent, daemon=True).start()
    server.run()


if __name__ == '__main__':
    main()
