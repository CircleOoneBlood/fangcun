"""Render a saved snapshot in the same web components as desktop exports."""
import base64
from contextlib import contextmanager
import http.server
import json
import mimetypes
import os
from pathlib import Path
import re
import shutil
import signal
import struct
import subprocess
import tempfile
import threading
import time
import urllib.parse
import uuid

from .cli_core import SkillError, digest, edit_note, http_get, locate, select_page, unique
from .preview_cache import allocate_preview, preview_expiry
from .storage import _INLINE_DISK_IMAGE, contained


def browser_path():
    configured = os.environ.get('FANGCUN_BROWSER')
    names = ('google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge')
    browser = shutil.which(configured) if configured else next(
        (path for name in names if (path := shutil.which(name))), None)
    if os.name == 'nt' and not configured and not browser:
        for key in ('PROGRAMFILES(X86)', 'PROGRAMFILES', 'LOCALAPPDATA'):
            if directory := os.environ.get(key):
                for relative in ('Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'):
                    candidate = Path(directory) / relative
                    if candidate.is_file():
                        return str(candidate)
    if not browser:
        raise SkillError('找不到 Chromium。安装 Chrome 或 Chromium，或设置 FANGCUN_BROWSER。',
                         'render_unavailable')
    return browser


def render_snapshot(item, page, block_ids, token):
    note_dir = Path(item['absolute']).parent
    assets = {}
    runs = {}

    def local_url(source, folder):
        name = source.rsplit('/', 1)[-1]
        if re.fullmatch(r'[A-Za-z0-9_-]+\.(png|jpe?g|gif|webp)', name):
            path = contained(note_dir, folder + '/' + name)
            if path.is_file():
                url = f'/{token}/note-resources/{folder}/{name}'
                assets[url] = path
                return url
        return f'/{token}/note-resources/missing'

    for block in page['blocks']:
        if block_ids and block['id'] not in block_ids:
            continue
        if block['type'] == 'image':
            for field in ('source', 'displaySource'):
                if block.get(field, '').startswith('assets/'):
                    block[field] = local_url(block[field], 'assets')
        elif block['type'] == 'markdown':
            block['source'] = _INLINE_DISK_IMAGE.sub(
                lambda match: match[1] + local_url(match[2], 'assets'), block['source'])
        elif block['type'] == 'code' and re.fullmatch(r'[A-Za-z0-9_-]+', block['id']):
            cache = contained(note_dir, f".cache/{block['id']}.json")
            if cache.is_file():
                result = json.loads(cache.read_bytes())
                for output in result.get('outputs', []):
                    resources = output.get('resources', {})
                    if 'image/png' in resources:
                        resources['image/png'] = local_url(resources['image/png'], '.cache')
                runs[block['id']] = result

    return json.dumps({'page': page, 'runs': runs, 'blockIds': block_ids}, ensure_ascii=False).encode(), assets


@contextmanager
def serve_snapshot(dist, snapshot, assets, token):

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_GET(self):
            route = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
            if route == f'/{token}/snapshot.json':
                return self.send_content(snapshot, 'application/json')
            path = assets.get(route)
            if path is None:
                if route == '/render.html':
                    path = dist / 'render.html'
                elif route.startswith(('/assets/', '/vendor/')):
                    path = (dist / route.lstrip('/')).resolve()
                    if not path.is_relative_to(dist):
                        return self.send_error(404)
                else:
                    return self.send_error(404)
            if not path.is_file():
                return self.send_error(404)
            return self.send_content(path.read_bytes(), mimetypes.guess_type(path)[0] or 'application/octet-stream')

        def send_content(self, body, content_type):
            self.send_response(200)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(body)))
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-src 'none'")
            self.end_headers()
            self.wfile.write(body)

    with http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}/render.html#{token}'
        finally:
            server.shutdown()
            thread.join()


@contextmanager
def browser_page(browser, profile):
    from websockets.sync.client import connect
    port_file = Path(profile) / 'DevToolsActivePort'
    args = [browser, '--headless', '--disable-gpu', '--no-first-run',
            '--disable-background-networking', '--remote-debugging-port=0',
            f'--user-data-dir={profile}', 'about:blank']
    with tempfile.TemporaryFile() as log:
        process = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=os.name != 'nt')
        try:
            deadline = time.monotonic() + 12
            while not port_file.is_file():
                if process.poll() is not None or time.monotonic() > deadline:
                    log.seek(0)
                    raise SkillError('Chromium 无法启动', 'render_unavailable',
                                     diagnostic=log.read(4096).decode(errors='replace'))
                time.sleep(.05)
            port = port_file.read_text().splitlines()[0]
            targets = http_get(f'http://127.0.0.1:{port}/json/list')
            endpoint = next(target['webSocketDebuggerUrl'] for target in targets if target['type'] == 'page')
            with connect(endpoint, proxy=None, max_size=64 * 1024 * 1024, open_timeout=5, close_timeout=2) as socket:
                counter = 0

                def cdp(method, **params):
                    nonlocal counter
                    counter += 1
                    socket.send(json.dumps({'id': counter, 'method': method, 'params': params}))
                    deadline = time.monotonic() + 25
                    while True:
                        response = json.loads(socket.recv(timeout=max(0, deadline - time.monotonic())))
                        if response.get('id') != counter:
                            continue
                        if 'error' in response:
                            raise SkillError(response['error']['message'], 'render_failed')
                        return response['result']

                yield cdp
        finally:
            try:
                if os.name == 'nt':
                    process.terminate()
                else:
                    os.killpg(process.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            try:
                process.wait(timeout=4)
            except subprocess.TimeoutExpired:
                if os.name == 'nt':
                    process.kill()
                else:
                    os.killpg(process.pid, signal.SIGKILL)
                process.wait()


def screenshot(browser, url, scale):
    with tempfile.TemporaryDirectory(prefix='fangcun-render-', ignore_cleanup_errors=True) as profile, browser_page(browser, profile) as cdp:
        cdp('Emulation.setDeviceMetricsOverride', width=900, height=700, deviceScaleFactor=scale, mobile=False)
        loaded = cdp('Page.navigate', url=url)
        if loaded.get('errorText'):
            raise SkillError(loaded['errorText'], 'render_failed')
        deadline = time.monotonic() + 12
        while time.monotonic() < deadline:
            result = cdp('Runtime.evaluate', expression='window.fangcunRender', awaitPromise=True, returnByValue=True)
            value = result.get('result', {}).get('value')
            if value is not None:
                break
            time.sleep(.05)
        else:
            raise SkillError('方寸渲染入口未就绪', 'render_failed')
        if 'error' in value:
            raise SkillError(value['error'], 'render_failed')
        width, height = value['result']['width'], value['result']['height']
        if width <= 0 or height <= 0 or max(width, height)*scale > 16384 or width*height*scale**2 > 24_000_000:
            raise SkillError('渲染尺寸超出限制，请导出单个 Block 或降低 --scale', 'render_failed')
        data = cdp('Page.captureScreenshot', format='png', captureBeyondViewport=True,
                   clip={'x': 0, 'y': 0, 'width': width, 'height': height, 'scale': 1})
        return base64.b64decode(data['data']), value['result']['warnings']


def render(registry, project, workspace, note, page, blocks, out, scale, expected_sha, changes=None):
    from websockets.exceptions import WebSocketException
    path = Path(out).expanduser().absolute() if out is not None else None
    if path is not None and path.suffix.lower() != '.png':
        raise SkillError('输出文件需要 .png 扩展名', 'invalid_output')
    if path is not None and os.path.lexists(path):
        raise SkillError('输出文件已存在，请指定新的 PNG 路径', 'output_exists')
    ws, item = locate(registry, workspace, note)
    sha = digest(item['raw'])
    if expected_sha is not None and expected_sha != sha:
        raise SkillError('笔记已被修改，请重新读取后再渲染', 'stale_plan', currentSha256=sha)
    selected = select_page(item['note'], page)
    if changes is not None:
        updated = edit_note({'pages': [selected]}, [{'op': 'layout-blocks', 'pageId': selected['id'], 'changes': changes}])
        selected = updated['pages'][0]
    block_ids = list(dict.fromkeys(unique(selected['blocks'], block, ('id',), 'Block')['id']
                                   for block in (blocks or [])))
    dist = (project / 'web/dist').resolve()
    if not (dist / 'render.html').is_file():
        raise SkillError('找不到方寸渲染入口。请在方寸 web 目录运行 npm run build。',
                         'render_unavailable')
    browser = browser_path()
    token = uuid.uuid4().hex
    snapshot, assets = render_snapshot(item, selected, block_ids, token)
    try:
        with serve_snapshot(dist, snapshot, assets, token) as url:
            png, warnings = screenshot(browser, url, scale)
    except (OSError, TimeoutError, WebSocketException) as error:
        raise SkillError(f'无法完成 Chromium 渲染：{error}', 'render_failed') from error
    width, height = struct.unpack('>II', png[16:24])
    if path is None:
        path = allocate_preview(registry.parent)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as output:
        temporary_path = Path(output.name)
        try:
            output.write(png)
        except BaseException:
            output.close()
            temporary_path.unlink(missing_ok=True)
            raise
    try:
        if os.name == 'nt':
            # Windows rename fails if the destination already exists.
            temporary_path.rename(path)
        else:
            os.link(temporary_path, path)
    except FileExistsError as error:
        raise SkillError('输出文件已存在，请指定新的 PNG 路径', 'output_exists') from error
    finally:
        temporary_path.unlink(missing_ok=True)
    temporary = {'previewId': path.stem, 'expiresAt': preview_expiry(path)} if out is None else {}
    return {**temporary, 'path': str(path.resolve()), 'mimeType': 'image/png', 'width': width, 'height': height,
            'sha256': sha, 'draftLayout': changes is not None, 'workspaceId': ws['id'], 'noteId': item['id'],
            'pageId': selected['id'], 'blockIds': block_ids,
            'blockId': block_ids[0] if len(block_ids) == 1 else None, 'warnings': warnings}
