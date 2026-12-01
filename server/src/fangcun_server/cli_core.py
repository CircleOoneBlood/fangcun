#!/usr/bin/env python3
"""Discover Fangcun notes; apply bounded edits through its revision-checked API."""
from __future__ import annotations

import contextlib
import copy
import hashlib
import http.cookiejar
import json
import math
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid

from .cli_layout import FRAME_KEYS, apply_layout, frame
from .paths import default_data_dir


class SkillError(Exception):
    def __init__(self, message, code='operation_failed', **details):
        super().__init__(message)
        self.code = code
        self.details = details


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def emit(value):
    print(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False))


def json_file(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def project_path(value=None):
    return Path(value or os.environ.get('FANGCUN_PROJECT') or Path(__file__).resolve().parents[3]).expanduser().resolve()


def registry_path(value=None):
    if value:
        path = Path(value).expanduser().resolve()
        if path.name != '.registry.json':
            raise SkillError('登记表文件名必须是 .registry.json，与方寸服务保持一致')
        return path
    return (default_data_dir() / '.registry.json').resolve()


def workspaces(registry):
    if not registry.is_file():
        raise SkillError(f'未找到工作区索引：{registry}。请提供索引路径或先在方寸中打开工作区。')
    data = json_file(registry)
    result = []
    for entry in data.get('workspaces', []):
        root = Path(entry['root']).expanduser().resolve()

        def matches(path):
            try:
                return (path / '.workspace/state.json').is_file() and json_file(path / '.workspace/identity.json').get('id') == entry['id']
            except (OSError, ValueError):
                return False

        if not matches(root) and root.parent.is_dir():
            siblings = [p for p in root.parent.iterdir() if p.is_dir() and not p.is_symlink() and matches(p)]
            if len(siblings) == 1:
                root = siblings[0].resolve()
        result.append({'id': entry['id'], 'name': root.name, 'root': str(root), 'available': matches(root), 'active': data.get('activeId') == entry['id']})
    return result


def note_paths(root):
    root = Path(root)
    for parent, directories, files in os.walk(root, followlinks=False):
        directories[:] = sorted(d for d in directories if not d.startswith('.') and not (Path(parent) / d).is_symlink())
        if Path(parent).suffix == '.note':
            directories[:] = []
            candidate = Path(parent) / 'note.json'
            if 'note.json' in files and not candidate.is_symlink() and candidate.resolve().is_relative_to(root):
                yield candidate


def read_note(path):
    raw = Path(path).read_bytes()
    note = json.loads(raw)
    if note.get('version') != 1 or not isinstance(note.get('pages'), list):
        raise SkillError(f'不支持的笔记格式：{path}')
    normalized = copy.deepcopy(note)
    for page in normalized['pages']:
        blocks, positions = page.get('blocks', {}), page.get('layout', [])
        if not isinstance(blocks, dict) or set(blocks) != {p['block'] for p in positions} or len(positions) != len(blocks):
            raise SkillError(f'笔记内容与布局不一致：{path}')
        page['blocks'] = [{**blocks[p['block']], **{k: v for k, v in p.items() if k != 'block'}, 'id': p['block']} for p in positions]
        page.pop('layout', None)
    return normalized, raw


def unique(items, selector, keys, label):
    exact_ids = [item for item in items if 'id' in keys and item['id'] == selector]
    matches = exact_ids or [item for item in items if str(selector).casefold() in
                            {str(item.get(k, '')).casefold() for k in keys}]
    if len(matches) != 1:
        candidates = [{k: item.get(k) for k in keys} for item in (matches or items)[:30]]
        raise SkillError(f'{label}无法唯一定位，请从候选中确认',
                         'ambiguous_target' if matches else 'target_not_found',
                         target=label, selector=selector, candidates=candidates,
                         candidateCount=len(matches or items))
    return matches[0]


def locate(registry, workspace, note):
    ws = unique(workspaces(registry), workspace, ('id', 'name', 'root'), '工作区')
    if not ws['available']:
        raise SkillError(f"工作区位置不可用：{ws['root']}；请在方寸中重新关联，不能自动新建替代目录。")
    records = []
    for path in note_paths(ws['root']):
        try:
            data, raw = read_note(path)
        except (SkillError, OSError, ValueError, KeyError, TypeError):
            if note in (str(path), path.relative_to(ws['root']).as_posix()):
                raise
            continue
        records.append({'id': data['id'], 'title': data['title'], 'path': path.relative_to(ws['root']).as_posix(), 'absolute': str(path), 'note': data, 'raw': raw})
    return ws, unique(records, note, ('id', 'title', 'path', 'absolute'), '笔记')


def index(registry, query='', workspace=None, limit=30):
    all_workspaces = workspaces(registry)
    selected = [unique(all_workspaces, workspace, ('id', 'name', 'root'), '工作区')] if workspace else all_workspaces
    tokens = query.casefold().split()
    rows, errors = [], []
    for ws in selected:
        if not ws['available']:
            continue
        for path in note_paths(ws['root']):
            try:
                note, _ = read_note(path)
            except (SkillError, OSError, ValueError) as error:
                errors.append(str(error)); continue
            for ordinal, page in enumerate(note['pages'], 1):
                source = '\n'.join(b.get('source', '') for b in page['blocks'] if b['type'] in ('markdown', 'code', 'title'))
                heading = f"{ws['name']} {note['title']} {path.relative_to(ws['root'])} {page['title']}"
                combined = (heading + '\n' + source).casefold()
                if not all(token in combined for token in tokens):
                    continue
                position = min((source.casefold().find(t) for t in tokens if t in source.casefold()), default=0)
                block_matches = []
                for block in page['blocks']:
                    body = f"{block.get('title', '')} {block.get('source', '') if block['type'] != 'image' else ''}"
                    folded = body.casefold()
                    hits = [folded.find(token) for token in tokens if token in folded]
                    if hits:
                        start = min(hits)
                        block_matches.append({'blockId': block['id'], 'type': block['type'],
                                              'excerpt': body[max(0, start - 35):start + 120],
                                              'matchedTerms': len(hits)})
                block_matches.sort(key=lambda block: -block['matchedTerms'])
                rows.append({'blockMatches': block_matches[:10], 'workspaceId': ws['id'], 'workspace': ws['name'], 'noteId': note['id'], 'note': note['title'], 'notePath': str(path), 'pageIndex': ordinal, 'pageId': page['id'], 'page': page['title'], 'blockCount': len(page['blocks']), 'excerpt': source[max(0, position - 35):position + 160], 'score': sum(5 if t in heading.casefold() else 1 for t in tokens)})
            if not note['pages'] and not tokens:
                rows.append({'workspaceId':ws['id'], 'workspace':ws['name'], 'noteId':note['id'], 'note':note['title'], 'notePath':str(path), 'pageIndex':None, 'pageId':None, 'page':'', 'blockCount':0, 'excerpt':'', 'score':0})
    rows.sort(key=lambda r: -r['score'])
    return {'registry': str(registry), 'workspaces': selected, 'matches': rows[:limit], 'total': len(rows), 'errors': errors}


def select_page(note, selector):
    pages = note['pages']
    by_id = [page for page in pages if page['id'] == selector]
    if by_id:
        return by_id[0]
    if selector.isascii() and selector.isdecimal():
        ordinal = int(selector)
        if 1 <= ordinal <= len(pages):
            return pages[ordinal - 1]
    return unique(pages, selector, ('id', 'title'), '幻灯片')


def plan_for(ws, item):
    return {'version': 1, 'workspaceId': ws['id'], 'workspaceRoot': ws['root'],
            'noteId': item['id'], 'notePath': item['path'], 'baseSha256': digest(item['raw']),
            'operations': []}


def snapshot(registry, workspace, note, page=None, block=None, full_note=False):
    ws, item = locate(registry, workspace, note)
    document = item['note']
    selected = select_page(document, page) if page is not None else None
    chosen = unique(selected['blocks'], block, ('id',), 'Block') if block is not None else None
    scope = 'note' if full_note or selected is None else 'block' if chosen is not None else 'page'
    if scope != 'note':
        document = {**document, 'pages': [{**selected, 'blocks': [chosen]} if chosen is not None else selected]}
    return {'workspace': ws, 'scope': scope, 'selectedPageId': selected['id'] if selected else None,
            'selectedBlockId': chosen['id'] if chosen else None, 'note': document, 'plan': plan_for(ws, item)}


def write_plan(registry, workspace, note, page, block=None, after=None, source=None,
               block_type=None, title=None, base_sha256=None):
    ws, item = locate(registry, workspace, note)
    plan = plan_for(ws, item)
    if base_sha256 is not None:
        plan['baseSha256'] = base_sha256
    selected = select_page(item['note'], page)
    operation = {'pageId': selected['id']}
    if title is not None:
        operation.update(op='set-page-title', title=title)
    elif block is not None:
        operation.update(op='update-block', blockId=block, source=source)
    else:
        value = {'source': source}
        if block_type is not None:
            value['type'] = block_type
        if after is not None:
            operation.update(op='insert-after-block', afterBlockId=after, block=value)
        else:
            operation.update(op='append-block', block=value)
    plan['operations'].append(operation)
    return plan


def layout_plan(registry, workspace, note, page, changes, base_sha256):
    ws, item = locate(registry, workspace, note)
    plan = plan_for(ws, item)
    if base_sha256 is not None:
        plan['baseSha256'] = base_sha256
    selected = select_page(item['note'], page)
    plan['operations'].append({'op': 'layout-blocks', 'pageId': selected['id'], 'changes': changes})
    return plan


def edit_diff(original, changed, *, preview):
    previous_pages = {page['id']: page for page in original['pages']}
    diff = []
    for ordinal, page in enumerate(changed['pages'], 1):
        previous = previous_pages.get(page['id'])
        old_blocks = {block['id']: block for block in previous['blocks']} if previous else {}
        changes = []
        remaining = set()
        for block in page['blocks']:
            old = old_blocks.get(block['id'])
            remaining.add(block['id'])
            layout = frame(block)
            if old is None:
                changes.append({'action': 'added', 'blockId': None if preview else block['id'],
                                'type': block['type'], 'layout': layout,
                                **({'source': block['source']} if preview else {})})
                continue
            fields = {}
            old_layout = frame(old)
            if old_layout != layout:
                fields['layout'] = {'before': old_layout, 'after': layout}
            if old.get('fixedHeight', False) != block.get('fixedHeight', False):
                fields['fixedHeight'] = block.get('fixedHeight', False)
            if old['source'] != block['source']:
                fields['source'] = {'before': old['source'], 'after': block['source']} if preview else True
            if fields:
                changes.append({'action': 'updated', 'blockId': block['id'], **fields})
        for old_id, old in old_blocks.items():
            if old_id not in remaining:
                changes.append({'action': 'deleted', 'blockId': old_id, 'type': old['type'],
                                'layout': frame(old), **({'source': old['source']} if preview else {})})
        old_title = previous['title'] if previous else None
        if old_title != page['title'] or changes:
            diff.append({'pageId': None if preview and previous is None else page['id'],
                         'pageIndex': ordinal, 'title': page['title'],
                         'titleBefore': old_title, 'blocks': changes})
    return diff


def height(source, width=24):
    # Conservative estimate at the app's 800-unit width / 12-unit row height.
    capacity = max(8, int(width * 1.55))
    lines = sum(max(1, math.ceil(sum(1 if ord(c) > 255 else .55 for c in line) / capacity)) for line in source.split('\n'))
    return max(8, math.ceil((36 + lines * 25 + source.count('$$') * 22) / 12))


def validate_blocks(note):
    ids = set()
    for page in note['pages']:
        if page['id'] in ids:
            raise SkillError('幻灯片 ID 重复')
        ids.add(page['id'])
        for block in page['blocks']:
            if block['id'] in ids:
                raise SkillError('Block ID 重复')
            ids.add(block['id'])
            for key in FRAME_KEYS:
                number = block.get(key)
                if isinstance(number, bool) or not isinstance(number, (int, float)) or not math.isfinite(number):
                    raise SkillError(f'布局字段无效：{key}')
            if block['col'] < 0 or block['row'] < 0 or block['w'] < 1 or block['h'] < 1 or block['col'] + block['w'] > 24:
                raise SkillError('Block 超出 24 列网格', 'invalid_layout',
                                 pageId=page['id'], blockId=block['id'], frame=frame(block))
        for i, a in enumerate(page['blocks']):
            for b in page['blocks'][i + 1:]:
                if a['col'] < b['col'] + b['w'] and b['col'] < a['col'] + a['w'] and a['row'] < b['row'] + b['h'] and b['row'] < a['row'] + a['h']:
                    raise SkillError(f"布局有重叠：{a['id']} / {b['id']}", 'layout_overlap',
                                     pageId=page['id'], blockIds=[a['id'], b['id']])


def text_block(value, row, col=0, width=24):
    if set(value) - {'type', 'source', 'h'} or value.get('type', 'markdown') not in ('markdown', 'code') or not isinstance(value.get('source'), str):
        raise SkillError('新增 Block 只接受 type(markdown/code)、source、可选 h')
    return {'id': 'b-' + uuid.uuid4().hex, 'type': value.get('type', 'markdown'), 'source': value['source'], 'col': col, 'row': row, 'w': width, 'h': value.get('h', height(value['source'], width))}


def insert_after(page, anchor_id, value):
    anchor = unique(page['blocks'], anchor_id, ('id',), '原 Cell')
    value = {'type': anchor['type'] if anchor['type'] in ('markdown', 'code') else 'markdown', **value}
    block = text_block(value, anchor['row'] + anchor['h'] + 2, anchor['col'], anchor['w'])
    validate_blocks({'pages': [{'id': page['id'], 'blocks': [block]}]})
    placed = [anchor, block]
    for other in sorted((b for b in page['blocks'] if b is not anchor), key=lambda b: (b['row'], b['col'])):
        while True:
            hits = [p for p in placed if other['col'] < p['col'] + p['w'] and p['col'] < other['col'] + other['w'] and other['row'] < p['row'] + p['h'] + 1 and p['row'] < other['row'] + other['h'] + 1]
            if not hits:
                break
            if other.get('locked'):
                raise SkillError('下方有锁定 Cell，不能插入对照版本；请改为追加到本页末尾')
            other['row'] = max(p['row'] + p['h'] + 2 for p in hits)
        placed.append(other)
    page['blocks'].insert(page['blocks'].index(anchor) + 1, block)


def edit_note(original, operations):
    note = copy.deepcopy(original)
    if not operations:
        raise SkillError('编辑计划没有操作')
    allowed = {
        'append-page': {'op', 'title', 'blocks'},
        'set-page-title': {'op', 'pageId', 'title'},
        'append-block': {'op', 'pageId', 'block'},
        'insert-after-block': {'op', 'pageId', 'afterBlockId', 'block'},
        'update-block': {'op', 'pageId', 'blockId', 'source', 'h'},
        'layout-blocks': {'op', 'pageId', 'changes'},
    }
    for op in operations:
        kind = op.get('op')
        if kind not in allowed or set(op) - allowed[kind]:
            raise SkillError(f'不支持的操作或字段：{kind}')
        if kind == 'append-page':
            if not isinstance(op.get('title'), str) or not isinstance(op.get('blocks'), list):
                raise SkillError('新增幻灯片需要 title 和 blocks')
            page = {'id': 'p-' + uuid.uuid4().hex, 'title': op['title'], 'blocks': []}
            for value in op['blocks']:
                row = max((b['row'] + b['h'] + 2 for b in page['blocks']), default=0)
                page['blocks'].append(text_block(value, row))
            note['pages'].append(page)
            continue
        page = unique(note['pages'], op.get('pageId'), ('id',), '幻灯片')
        if kind == 'layout-blocks':
            apply_layout(page, op.get('changes'))
        elif kind == 'set-page-title':
            if not isinstance(op.get('title'), str):
                raise SkillError('标题必须是文字')
            page['title'] = op['title']
        elif kind == 'append-block':
            row = max((b['row'] + b['h'] + 2 for b in page['blocks']), default=0)
            page['blocks'].append(text_block(op['block'], row))
        elif kind == 'insert-after-block':
            insert_after(page, op.get('afterBlockId'), op['block'])
        else:
            block = unique(page['blocks'], op.get('blockId'), ('id',), 'Block')
            if block['type'] not in ('markdown', 'code') or block.get('locked') or not isinstance(op.get('source'), str):
                raise SkillError('只能编辑未锁定的 Markdown/Python Block')
            old_bottom = block['row'] + block['h']
            automatic_height = block['h'] if block.get('fixedHeight') else max(block['h'], height(op['source'], block['w']))
            new_height = op.get('h', automatic_height)
            if isinstance(new_height, bool) or not isinstance(new_height, (int, float)) or not math.isfinite(new_height) or new_height < 1:
                raise SkillError('Block 高度无效')
            delta = new_height - block['h']
            for other in page['blocks']:
                if other['id'] != block['id'] and other['row'] >= old_bottom:
                    if other.get('locked') and delta:
                        raise SkillError('下方有锁定 Block，不能自动移动；请改为追加内容或调整计划')
                    other['row'] += delta
            block.update(source=op['source'], h=new_height)
    validate_blocks(note)
    return note


def check_plan(registry, plan):
    if plan.get('version') != 1:
        raise SkillError('不支持的编辑计划版本')
    ws, item = locate(registry, plan['workspaceId'], plan['noteId'])
    if ws['root'] != plan['workspaceRoot'] or item['path'] != plan['notePath']:
        raise SkillError('笔记位置已经变化，请重新定位并生成计划')
    if digest(item['raw']) != plan['baseSha256']:
        raise SkillError('笔记已被修改，请重新读取并合并；不能覆盖新版本', 'stale_plan',
                         workspaceId=ws['id'], noteId=item['id'], currentSha256=digest(item['raw']))
    return ws, item, edit_note(item['note'], plan['operations'])


def http_get(url, opener=None):
    opener = opener or urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(url, timeout=2) as response:
        return json.load(response)


@contextlib.contextmanager
def service(registry, project, ports):
    from websockets.sync.client import connect
    child, log = None, None
    try:
        port = None
        for candidate in ports:
            try:
                info = http_get(f'http://127.0.0.1:{candidate}/api/health')
                if info.get('app') == 'fangcun' and info.get('version') == 1 and Path(info['dataDir']).resolve() == registry.parent:
                    port = candidate; break
            except (OSError, ValueError, KeyError):
                pass
        if port is None:
            if not (project / 'server/src/fangcun_server/main.py').is_file():
                raise SkillError('方寸服务未运行，且未找到运行环境；请打开方寸或设置 FANGCUN_PROJECT')
            for candidate in ports:
                with socket.socket() as sock:
                    try:
                        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                        sock.bind(('127.0.0.1', candidate))
                        port = candidate
                        break
                    except OSError:
                        continue
            if port is None:
                raise SkillError('方寸端口被其他服务占用，未改动它们')
            log = tempfile.TemporaryFile()
            env = {**os.environ, 'PYTHONPATH': str(project / 'server/src')}
            child = subprocess.Popen(
                [sys.executable, '-m', 'fangcun_server.main', '--project-root', str(project),
                 '--data-dir', str(registry.parent), '--port', str(port), '--watch-stdin'],
                env=env, stdin=subprocess.PIPE, stdout=log, stderr=log,
            )
            deadline = time.monotonic() + 15
            while True:
                try:
                    info = http_get(f'http://127.0.0.1:{port}/api/health')
                    if info.get('app') == 'fangcun' and Path(info['dataDir']).resolve() == registry.parent:
                        break
                except (OSError, ValueError, KeyError):
                    pass
                if child.poll() is not None or time.monotonic() > deadline:
                    raise SkillError('临时方寸服务启动失败；未保存笔记')
                time.sleep(.1)
        jar = http.cookiejar.CookieJar()
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor(jar))
        http_get(f'http://127.0.0.1:{port}/api/session', opener)
        cookie = '; '.join(f'{c.name}={c.value}' for c in jar)
        with connect(f'ws://127.0.0.1:{port}/api/ws', origin=f'http://127.0.0.1:{port}', additional_headers={'Cookie': cookie}, proxy=None, max_size=16 * 1024 * 1024, open_timeout=5, close_timeout=2) as ws:
            def rpc(kind, payload=None):
                ident = uuid.uuid4().hex
                ws.send(json.dumps({'id': ident, 'type': kind, 'payload': payload or {}}))
                deadline = time.monotonic() + 20
                while True:
                    response = json.loads(ws.recv(timeout=max(.01, deadline - time.monotonic())))
                    if response.get('id') != ident:
                        continue
                    if response.get('type') == 'error':
                        error = response['error']
                        raise SkillError(error['message'], error['code'])
                    return response['payload']
            yield rpc
    finally:
        if child is not None:
            child.stdin.close()
            try:
                child.wait(timeout=8)
            except subprocess.TimeoutExpired:
                child.kill(); child.wait()
        if log:
            log.close()


def equivalent_saved_note(saved, expected, workspace_id):
    from .storage import _INLINE_DISK_IMAGE
    expected = copy.deepcopy(expected)
    for page in expected['pages']:
        for block in page['blocks']:
            if block['type'] == 'markdown':
                block['source'] = _INLINE_DISK_IMAGE.sub(
                    lambda match: match[1] + f'/api/assets/{workspace_id}/{expected["id"]}/{Path(match[2]).name}',
                    block['source'])
    return saved == expected


def apply_plan(registry, project, ports, plan):
    from websockets.exceptions import ConnectionClosed
    check_plan(registry, plan)
    with service(registry, project, ports) as rpc:
        listing = rpc('workspace.list')
        workspace = unique(listing['workspaces'], plan['workspaceId'], ('id',), '工作区')
        # Recheck after the API read; server revision rejects any subsequent race.
        check_plan(registry, plan)
        live_note = unique(workspace['notes'], plan['noteId'], ('id',), '笔记')
        updated = edit_note(live_note, plan['operations'])
        if workspace['root'] != plan['workspaceRoot'] or live_note.get('path') != Path(plan['notePath']).parent.as_posix():
            raise SkillError('服务中的笔记位置已变化，请重新读取')
        for i, note in enumerate(workspace['notes']):
            if note['id'] == plan['noteId']:
                workspace['notes'][i] = updated
        workspace['clientMutationId'] = str(uuid.uuid4())
        try:
            saved = rpc('workspace.save', {'id': workspace['id'], 'revision': workspace['revision'], 'workspace': workspace})
        except (TimeoutError, OSError, ConnectionClosed) as error:
            raise SkillError('保存连接中断或应答超时，结果尚未确认；请重新读取核对，不能直接重试追加。') from error
        confirmed = unique(saved['notes'], plan['noteId'], ('id',), '笔记')
        if not equivalent_saved_note(confirmed, updated, workspace['id']):
            raise SkillError('保存结果与计划不同，请重新读取核对')
        _, after_raw = read_note(Path(workspace['root']) / plan['notePath'])
        return {'saved': True, 'workspace': workspace['name'], 'note': confirmed['title'], 'notePath': str(Path(workspace['root']) / plan['notePath']), 'revision': saved['revision'], 'sha256': digest(after_raw), 'operations': len(plan['operations']), 'workspaceId': workspace['id'],
                'noteId': plan['noteId'], 'changes': edit_diff(live_note, confirmed, preview=False), 'pages': [{'id': p['id'], 'title': p['title']} for p in confirmed['pages']]}

