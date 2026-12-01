"""Translate between disk notes, the course repository and the workspace save API."""
import base64
import hashlib
from pathlib import PurePosixPath
import re

from jsonschema.exceptions import ValidationError
from .storage import StorageError, _INLINE_DISK_IMAGE, _INLINE_PORTABLE_IMAGE, contained, safe_name


ASSET = re.compile(r'assets/([0-9a-f]{24}\.(?:png|jpg|jpeg|gif|webp))')
ID = re.compile(r'[A-Za-z0-9_-]{1,100}')
MAX_ASSET = 10 * 1024 * 1024


def asset_name(value):
    match = ASSET.fullmatch(value) if isinstance(value, str) else None
    if not match:
        raise StorageError('共享图片必须引用本篇笔记 assets 目录中的图片')
    return match[1]


def validate_note(store, note_id, note):
    if note is None:
        return set()
    schema = {**store.validator.schema, '$ref': '#/$defs/Note'}
    try:
        store.validator.evolve(schema=schema).validate(note)
    except ValidationError as error:
        raise StorageError('共享笔记格式无效：' + '.'.join(map(str, error.absolute_path))) from None
    if note['id'] != note_id or 'path' in note or 'version' in note:
        raise StorageError('共享笔记的标识或路径无效')
    safe_name(note['title'])
    pages, blocks, files = set(), set(), set()
    for page in note['pages']:
        if page['id'] in pages:
            raise StorageError('共享笔记中出现重复页 ID')
        pages.add(page['id'])
        for block in page['blocks']:
            if block['id'] in blocks:
                raise StorageError('共享笔记中出现重复 Block ID')
            blocks.add(block['id'])
            if block['col'] + block['w'] > 24:
                raise StorageError('合并后 Block 超出 24 列网格，请核对位置和宽度')
            if block['type'] == 'image':
                files.add(asset_name(block['source']))
                if block.get('displaySource'):
                    files.add(asset_name(block['displaySource']))
            if block['type'] == 'markdown':
                if _INLINE_PORTABLE_IMAGE.search(block['source']):
                    raise StorageError('共享 Markdown 图片引用了本机资源，请先在来源笔记重新保存图片')
                files.update(asset_name(match[2]) for match in _INLINE_DISK_IMAGE.finditer(block['source']))
    return files


def checked_asset(filename, data):
    if len(data) > MAX_ASSET or hashlib.sha256(data).hexdigest()[:24] != filename.split('.')[0]:
        raise StorageError('笔记图片的内容与文件名校验不符，请重新预览')
    return data


def local_asset(store, workspace_id, note_id, filename):
    root = store.note_dir(workspace_id, note_id)
    path = contained(root, 'assets/' + filename)
    if not path.is_file() or path.stat().st_size > MAX_ASSET:
        raise StorageError('本地图片缺失或过大，请重新插入图片')
    return checked_asset(filename, path.read_bytes())


def data_url(filename, data):
    kind = filename.split('.')[-1]
    kind = 'jpeg' if kind == 'jpg' else kind
    return 'data:image/' + kind + ';base64,' + base64.b64encode(data).decode('ascii')


def page_index(*notes):
    pages = {}
    for note in notes:
        for page in (note or {}).get('pages', []):
            summary = pages.setdefault(page['id'], {'id': page['id'], 'title': page['title'], 'blocks': {}})
            for block in page['blocks']:
                summary['blocks'].setdefault(block['id'], {
                    'id': block['id'], 'type': block['type'], 'title': block.get('title', ''),
                })
    return [{**p, 'blocks': list(p['blocks'].values())} for p in pages.values()]


def replace_notes(workspace, merged):
    current = {n['id']: n for n in workspace['notes']}
    taken = {n['path'].casefold() for n in current.values() if n['id'] not in merged}
    for note_id, note in merged.items():
        if note is None:
            current.pop(note_id, None)
            continue
        incoming = dict(note)
        before = current.get(note_id)
        parent = PurePosixPath(before['path']).parent if before else PurePosixPath('课程共享')
        name = safe_name(note['title']) + '.note'
        path = parent / name
        if path.as_posix().casefold() in taken:
            path = PurePosixPath('课程共享', note_id, name)
        if path.as_posix().casefold() in taken:
            raise StorageError('本地已有同名笔记，请先重命名或移动本地笔记')
        incoming['path'] = path.as_posix()
        taken.add(incoming['path'].casefold())
        current[note_id] = incoming
    workspace = {**workspace, 'notes': list(current.values())}
    if 'openNoteIds' in workspace:
        workspace['openNoteIds'] = [n for n in workspace['openNoteIds'] if n in current]
    if workspace.get('activeNoteId') and workspace['activeNoteId'] not in current:
        workspace['activeNoteId'] = next(iter(workspace.get('openNoteIds', [])), next(iter(current), None))
    return workspace
