from __future__ import annotations

import base64
import copy
import hashlib
import json
import os
import re
import shutil
import tempfile
import time
import uuid
from dataclasses import dataclass
from pathlib import Path, PurePosixPath, PureWindowsPath
from jsonschema import Draft202012Validator, ValidationError



_INLINE_IMAGE_PREFIX = r'(!\[(?:\\.|[^\]\\\r\n])*\]\()'
_INLINE_DISK_IMAGE = re.compile(_INLINE_IMAGE_PREFIX + r'(assets/[a-f0-9]{24}\.(?:png|jpe?g|gif|webp))(?=\))')
_INLINE_PORTABLE_IMAGE = re.compile(
    _INLINE_IMAGE_PREFIX +
    r'(/api/assets/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+/[a-f0-9]{24}\.(?:png|jpe?g|gif|webp)'
    r'|data:image/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+)(?=\))'
)

class StorageError(Exception):
    code = 'invalid_request'


class Conflict(StorageError):
    code = 'conflict'


@dataclass
class PreparedSave:
    root: Path
    revision: str
    writes: dict
    # Only directories that change ownership or location need these guards.
    retirements: dict[Path, dict]
    destinations: dict[Path, tuple | None]
    folders: list
    retired_folders: set


def _destination_state(folder):
    if folder.resolve() != folder:
        raise Conflict('目标笔记路径含链接，请选择其他位置')
    if not folder.exists():
        return None
    if not folder.is_dir() or any(folder.iterdir()):
        raise Conflict('目标笔记目录已有内容，请先移开原有文件或换一个名称')
    stat = folder.stat()
    return stat.st_dev, stat.st_ino


def _capture_directory(folder, destination=None, writes=None):
    """Snapshot copied entries. A second scan checks them after any network wait."""
    if not folder.is_dir() or folder.resolve() != folder:
        raise Conflict('原笔记目录已移动或变为链接，请重新载入')
    manifest = {}
    pending = [folder]
    while pending:
        for path in pending.pop().iterdir():
            relative = path.relative_to(folder)
            if path.is_symlink() or path.resolve() != path:
                raise Conflict('原笔记目录包含链接，请先移开链接再移动或删除笔记')
            if path.is_dir():
                pending.append(path)
                manifest[relative] = None
                continue
            if not path.is_file():
                raise Conflict('原笔记目录含特殊文件，请先移开该文件')
            if path.name == 'note.json' and path.parent != folder and path.parent.name.endswith('.note'):
                raise Conflict('笔记目录中嵌套了其他笔记，请先将内层笔记单独移出')
            with path.open('rb') as stream:
                if destination is None:
                    digest = hashlib.file_digest(stream, 'sha256').digest()
                else:
                    data = stream.read()
                    digest = hashlib.sha256(data).digest()
                    # An already planned note.json contains the new title/layout.
                    writes.setdefault(destination / relative, data)
            manifest[relative] = digest
    return manifest


def _cleanup_copied_files(folder, manifest):
    # If an editor/kernel changed something after the last preflight, leave it
    # in the original directory. Never recursively remove unrecorded entries.
    for relative in sorted(manifest, key=lambda path: len(path.parts), reverse=True):
        path = folder / relative
        try:
            if path.resolve() != path:
                continue
            digest = manifest[relative]
            if digest is None:
                path.rmdir()
            elif relative != Path('note.json') and path.is_file():
                with path.open('rb') as stream:
                    before = os.fstat(stream.fileno())
                    matches = hashlib.file_digest(stream, 'sha256').digest() == digest
                after = path.stat()
                if (matches and os.path.samestat(before, after) and before.st_size == after.st_size
                        and before.st_mtime_ns == after.st_mtime_ns and before.st_ctime_ns == after.st_ctime_ns):
                    path.unlink()
        except (OSError, RuntimeError):
            # The transaction succeeded; newly occupied or busy files stay put.
            continue
    try:
        folder.rmdir()
    except OSError:
        pass


def encode(value):
    return (json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + '\n').encode()


def atomic_write(path: Path, content: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(prefix='.' + path.name + '.', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)
        # Windows supports atomic replacement, but cannot open directory FDs for fsync.
        if os.name != 'nt':
            directory = os.open(path.parent, os.O_RDONLY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def safe_name(name):
    value = re.sub(r'[\\/\x00-\x1f<>:"|?*]', '_', str(name)).strip(' .')[:100]
    if not value:
        raise StorageError('名称不能为空')
    if os.name == 'nt' and PureWindowsPath(value).is_reserved():
        raise StorageError('此名称是 Windows 保留的设备名')
    return value


def contained(root: Path, relative: str):
    parts = PurePosixPath(relative)
    if parts.is_absolute() or '..' in parts.parts or '\\' in relative or '\x00' in relative:
        raise StorageError('无效的工作区相对路径')
    if os.name == 'nt' and any(
        re.search(r'[<>:"|?*\x00-\x1f]|[ .]$', part) or PureWindowsPath(part).is_reserved()
        for part in parts.parts
    ):
        raise StorageError('此相对路径不能在 Windows 上保存')
    candidate = root.joinpath(*parts.parts)
    if not candidate.resolve().is_relative_to(root.resolve()):
        raise StorageError('路径不能越过工作区边界')
    return candidate


class WorkspaceStore:
    def __init__(self, data_dir: Path, public_dir: Path, *, schema_path: Path | None = None):
        self.data_dir = data_dir.resolve()
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.public_dir = public_dir.resolve()
        schema_path = schema_path or Path(__file__).resolve().parents[3] / 'protocol/schema/workspaces.json'
        schema = json.loads(schema_path.read_text(encoding='utf-8'))
        self.validator = Draft202012Validator({**schema, '$ref': '#/$defs/Workspace', 'required': [], 'properties': {}})
        self.registry_path = self.data_dir / '.registry.json'
        self.registry = json.loads(self.registry_path.read_text(encoding='utf-8')) if self.registry_path.exists() else {'activeId': None, 'workspaces': []}
        for item in self.registry['workspaces']:
            root = Path(item['root'])
            if (root / '.workspace/state.json').is_file():
                self.recover(root)
                self._identity(root, item['id'])

    def save_registry(self):
        atomic_write(self.registry_path, encode(self.registry))

    def _identity(self, root, fallback=None):
        path = root / '.workspace/identity.json'
        if path.is_file():
            value = json.loads(path.read_text(encoding='utf-8')).get('id')
            if isinstance(value, str) and re.fullmatch(r'[A-Za-z0-9_-]{1,100}', value):
                return value
            raise StorageError('工作区标识无效')
        value = fallback or str(uuid.uuid4())
        atomic_write(path, encode({'id': value}))
        return value

    def root(self, workspace_id):
        item = next((w for w in self.registry['workspaces'] if w['id'] == workspace_id), None)
        if item is None:
            raise StorageError('工作区不存在')
        root = Path(item['root'])
        if (root / '.workspace/state.json').is_file():
            if self._identity(root, workspace_id) == workspace_id:
                return root
        # A folder renamed in the file manager remains the same workspace.
        matches = []
        if root.parent.is_dir():
            for sibling in root.parent.iterdir():
                identity = sibling / '.workspace/identity.json'
                try:
                    if (sibling / '.workspace/state.json').is_file() and identity.is_file() and json.loads(identity.read_text(encoding='utf-8')).get('id') == workspace_id:
                        matches.append(sibling.resolve())
                except (OSError, ValueError):
                    continue
        if len(matches) == 1:
            item['root'] = str(matches[0])
            self.save_registry()
            return matches[0]
        raise StorageError('找不到工作区文件夹，请重新选择它的位置')

    def recover(self, root):
        journal = root / '.workspace' / 'transaction.json'
        if not journal.exists():
            return
        entries = json.loads(journal.read_text(encoding='utf-8'))
        for entry in entries:
            path = contained(root, entry['path'])
            if entry['before'] is None:
                path.unlink(missing_ok=True)
            else:
                atomic_write(path, base64.b64decode(entry['before']))
        # Older journals contained only file backups. New ones also undo empty
        # directories created for those files, so a failed rename is retryable.
        for relative in entries[0].get('createdDirs', []) if entries else []:
            directory = contained(root, relative)
            if directory != root and directory.resolve() == directory:
                try:
                    directory.rmdir()
                except OSError:
                    pass
        journal.unlink()

    def _commit(self, root, writes):
        entries = [{'path': p.relative_to(root).as_posix(), 'before': base64.b64encode(p.read_bytes()).decode() if p.exists() else None} for p in writes]
        created = set()
        for parent in {path.parent for path, content in writes.items() if content is not None}:
            while parent != root and parent not in created and not parent.exists():
                created.add(parent)
                parent = parent.parent
        if created:
            entries[0]['createdDirs'] = [p.relative_to(root).as_posix() for p in
                                         sorted(created, key=lambda path: len(path.parts), reverse=True)]
        journal = root / '.workspace' / 'transaction.json'
        atomic_write(journal, encode(entries))
        try:
            for path, content in writes.items():
                if content is None:
                    path.unlink(missing_ok=True)
                else:
                    atomic_write(path, content)
            journal.unlink()
        except BaseException:
            self.recover(root)
            raise

    def _files(self, root):
        return sorted(p for p in root.rglob('note.json') if p.parent.name.endswith('.note') and '.workspace' not in p.relative_to(root).parts and not p.is_symlink() and p.resolve().is_relative_to(root))

    def revision(self, root):
        digest = hashlib.sha256()
        meta = root / '.workspace' / 'state.json'
        if meta.exists():
            digest.update(meta.read_bytes())
        for path in self._files(root):
            digest.update(path.relative_to(root).as_posix().encode())
            digest.update(path.read_bytes())
        return digest.hexdigest()

    def _read_note(self, workspace_id, root, path, *, portable=False):
        data = json.loads(path.read_text(encoding='utf-8'))
        if data.get('version') != 1 or not isinstance(data.get('pages'), list):
            raise StorageError(f'笔记格式不支持：{path.parent.name}')
        note = {k: copy.deepcopy(v) for k, v in data.items() if k not in ('version', 'pages')}
        if not portable:
            note['path'] = path.parent.relative_to(root).as_posix()
        note['pages'] = []
        for page in data['pages']:
            blocks = []
            for position in page.get('layout', []):
                block = copy.deepcopy(page['blocks'][position['block']])
                block.update({k: v for k, v in position.items() if k != 'block'})
                block['id'] = position['block']
                if not portable and block['type'] == 'image' and block['source'].startswith('assets/'):
                    asset = contained(path.parent, block['source'])
                    if not asset.is_file():
                        raise StorageError(f'图片缺失：{asset.name}')
                    block['source'] = f'/api/assets/{workspace_id}/{note["id"]}/{asset.name}'
                    # Keep the prototype's approved display crop alongside its original image.
                    original = self.public_dir / 'assets/surface.png'
                    if not block.get('displaySource') and original.is_file() and asset.name == hashlib.sha256(original.read_bytes()).hexdigest()[:24] + '.png':
                        block['displaySource'] = '/assets/surface-tight.png'
                    if block.get('displaySource', '').startswith('assets/'):
                        display = contained(path.parent, block['displaySource'])
                        block['displaySource'] = f'/api/assets/{workspace_id}/{note["id"]}/{display.name}'
                if not portable and block['type'] == 'markdown':
                    block['source'] = _INLINE_DISK_IMAGE.sub(
                        lambda match: match[1] + f'/api/assets/{workspace_id}/{note["id"]}/{Path(match[2]).name}',
                        block['source'],
                    )
                blocks.append(block)
            note['pages'].append({**{k: v for k, v in page.items() if k not in ('blocks', 'layout')}, 'blocks': blocks})
        return note

    def load(self, workspace_id):
        root = self.root(workspace_id)
        meta = json.loads((root / '.workspace' / 'state.json').read_text(encoding='utf-8'))
        notes = [self._read_note(workspace_id, root, path) for path in self._files(root)]
        order = {note_id: i for i, note_id in enumerate(meta.get('noteOrder', []))}
        notes.sort(key=lambda n: (order.get(n['id'], len(order)), n['path']))
        folders = set(meta.get('folders', []))
        for note in notes:
            parent = PurePosixPath(note['path']).parent
            while str(parent) != '.':
                folders.add(str(parent))
                parent = parent.parent
        return {**meta, 'name': root.name, 'id': workspace_id, 'kind': 'disk', 'root': str(root), 'notes': notes, 'folders': sorted(folders), 'revision': self.revision(root)}

    def list(self):
        available, missing = [], []
        for item in self.registry['workspaces']:
            try:
                available.append(self.load(item['id']))
            except (StorageError, OSError, ValueError) as error:
                missing.append({**item, 'name': Path(item['root']).name, 'reason': str(error)})
        active = self.registry['activeId']
        if active not in {w['id'] for w in available}:
            active = available[0]['id'] if available else None
        return {'activeId': active, 'workspaces': available, 'missingWorkspaces': missing}

    def create(self, name, root=None, workspace_id=None):
        name = safe_name(name)
        workspace_id = workspace_id or str(uuid.uuid4())
        if root and not Path(root).expanduser().is_absolute():
            raise StorageError('请填写保存位置的完整路径')
        root = Path(root).expanduser().resolve() if root else self.data_dir / name
        if any(Path(w['root']) == root for w in self.registry['workspaces']):
            raise StorageError('这个工作区已打开')
        if any((parent / '.workspace/state.json').exists() for parent in root.parents):
            raise StorageError('请在其他位置创建，不能嵌套在已有工作区内')
        if root.exists() and (not root.is_dir() or any(root.iterdir())):
            raise StorageError('目标位置已存在内容，请选择空文件夹或使用打开工作区')
        root.mkdir(parents=True, exist_ok=True)
        self._identity(root, workspace_id)
        atomic_write(root / '.workspace/state.json', encode({'name': root.name, 'folders': [], 'noteOrder': [], 'updatedAt': int(time.time()*1000)}))
        self.registry['workspaces'].append({'id': workspace_id, 'root': str(root)})
        self.registry['activeId'] = workspace_id
        self.save_registry()
        return self.load(workspace_id)

    def open(self, root):
        if not Path(root).expanduser().is_absolute():
            raise StorageError('请填写工作区文件夹的完整路径')
        root = Path(root).expanduser().resolve()
        if not (root / '.workspace/state.json').is_file():
            raise StorageError('文件夹中没有方寸工作区；请先新建工作区')
        existing = next((w for w in self.registry['workspaces'] if Path(w['root']) == root), None)
        workspace_id = self._identity(root, existing['id'] if existing else None)
        existing = next((w for w in self.registry['workspaces'] if w['id'] == workspace_id), None)
        if existing and Path(existing['root']) != root and (Path(existing['root']) / '.workspace/state.json').exists():
            raise StorageError('原工作区仍在其他位置；请打开原目录，避免把复制件误认为同一工作区')
        self.recover(root)
        if existing:
            existing['root'] = str(root)
        else:
            self.registry['workspaces'].append({'id': workspace_id, 'root': str(root)})
        self.registry['activeId'] = workspace_id
        self.save_registry()
        return self.load(workspace_id)

    def relocate(self, workspace_id, name=None, parent=None):
        root = self.root(workspace_id)
        name = name if name is not None else root.name
        if not isinstance(name, str) or name != safe_name(name) or name.startswith('.'):
            raise StorageError('请使用有效的文件夹名称，不要包含斜线或特殊字符')
        if parent and not Path(parent).expanduser().is_absolute():
            raise StorageError('请填写保存位置的完整路径')
        destination = (Path(parent).expanduser().resolve() if parent else root.parent) / name
        if destination == root:
            return self.load(workspace_id)
        if destination.exists():
            raise StorageError('这个位置已有同名文件夹，请换一个名称或位置')
        if destination.is_relative_to(root) or any((p / '.workspace/state.json').exists() for p in destination.parents):
            raise StorageError('不能移动到自身或其他工作区内')
        if not destination.parent.is_dir():
            raise StorageError('保存位置不存在，请重新选择文件夹')
        # shutil.move keeps all notes, assets, caches and attachments together.
        shutil.move(str(root), str(destination))
        item = next(w for w in self.registry['workspaces'] if w['id'] == workspace_id)
        item['root'] = str(destination)
        try:
            self.save_registry()
        except BaseException:
            shutil.move(str(destination), str(root))
            item['root'] = str(root)
            raise
        return self.load(workspace_id)

    def note_dir(self, workspace_id, note_id):
        if not isinstance(note_id, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', note_id):
            raise StorageError('笔记 ID 无效')
        root = self.root(workspace_id)
        for path in self._files(root):
            if json.loads(path.read_text(encoding='utf-8')).get('id') == note_id:
                return path.parent
        retired = sorted((root / '.workspace' / 'trash').glob('*/' + note_id), reverse=True)
        if retired:
            return retired[0]
        raise StorageError('笔记不存在')

    def _asset(self, source, workspace_id, note_id, supplied=None):
        if supplied is not None and source.startswith('assets/'):
            filename = source.removeprefix('assets/')
            if (note_id, filename) not in supplied:
                raise StorageError('共享笔记缺少引用的图片')
            data, ext = supplied[note_id, filename], filename.rsplit('.', 1)[-1]
        elif source.startswith('data:'):
            match = re.fullmatch(r'data:image/(png|jpeg|webp|gif);base64,(.*)', source, re.S)
            if not match:
                raise StorageError('仅支持 PNG、JPEG、WebP 或 GIF 图片')
            data, ext = base64.b64decode(match[2], validate=True), match[1]
        elif source.startswith('/api/assets/'):
            parts = source.split('/')
            if len(parts) != 6:
                raise StorageError('图片路径无效')
            path = contained(self.note_dir(parts[3], parts[4]), 'assets/' + parts[5])
            data, ext = path.read_bytes(), path.suffix.lstrip('.')
        elif source.startswith('/assets/'):
            path = contained(self.public_dir, source.lstrip('/'))
            data, ext = path.read_bytes(), path.suffix.lstrip('.')
        else:
            raise StorageError('图片尚未存为本地资源，请重新插入')
        if len(data) > 10 * 1024 * 1024:
            raise StorageError('图片不能超过 10 MiB')
        if ext not in ('png', 'jpg', 'jpeg', 'webp', 'gif'):
            raise StorageError('图片格式不支持')
        return hashlib.sha256(data).hexdigest()[:24] + '.' + ext, data

    def save(self, workspace_id, expected_revision, workspace):
        plan = self.prepare_save(workspace_id, expected_revision, workspace)
        self.commit_save(plan)
        return self.load(workspace_id)

    def prepare_save(self, workspace_id, expected_revision, workspace, *, supplied_assets=None):
        try:
            self.validator.validate(workspace)
        except ValidationError as error:
            raise StorageError("笔记数据格式无效：" + ".".join(map(str,error.absolute_path))) from error
        root = self.root(workspace_id)
        previous_folders = json.loads((root / '.workspace/state.json').read_text(encoding='utf-8')).get('folders', [])
        if self.revision(root) != expected_revision:
            raise Conflict('磁盘笔记已被修改，请保留当前草稿后重新载入')
        current = {json.loads(p.read_text(encoding='utf-8'))['id']: p for p in self._files(root)}
        writes = {}
        seen_paths, seen_ids = set(), set()
        notes = workspace.get('notes', [])
        retirements, destinations = {}, {}
        target_by_id = {}
        for note in notes:
            if not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', note['id']):
                raise StorageError('笔记 ID 无效')
            if note['id'] in seen_ids:
                raise StorageError('笔记 ID 重复')
            seen_ids.add(note['id'])
            parent = PurePosixPath(note.get('path') or '').parent
            relative = str(parent / (safe_name(note['title']) + '.note'))
            folder = contained(root, relative)
            if '.workspace' in PurePosixPath(relative).parts or folder in seen_paths:
                raise StorageError('目标文件夹中已有同名笔记')
            seen_paths.add(folder)
            target_by_id[note['id']] = folder
            disk = {**{k: copy.deepcopy(v) for k, v in note.items() if k not in ('path', 'pages')}, 'version': 1, 'pages': []}
            for page in note['pages']:
                blocks, layout = {}, []
                for block in page['blocks']:
                    if block['id'] in blocks or block['type'] not in ('markdown', 'code', 'image', 'title'):
                        raise StorageError('模块类型或 ID 无效')
                    if not all(isinstance(block.get(k), (int, float)) for k in ('col', 'row', 'w', 'h')) or block['col'] < 0 or block['row'] < 0 or block['w'] < 1 or block['h'] < 1 or block['col']+block['w'] > 24:
                        raise StorageError('模块布局超出网格范围')
                    value = {k: copy.deepcopy(v) for k, v in block.items() if k not in ('col', 'row', 'w', 'h')}
                    if block['type'] == 'image':
                        filename, data = self._asset(block['source'], workspace_id, note['id'], supplied_assets)
                        value['source'] = 'assets/' + filename
                        writes[folder / 'assets' / filename] = data
                        display = block.get('displaySource') or ('/assets/surface-tight.png' if block['source'] == '/assets/surface.png' else None)
                        if display:
                            display_name, display_data = self._asset(display, workspace_id, note['id'], supplied_assets)
                            value['displaySource'] = 'assets/' + display_name
                            writes[folder / 'assets' / display_name] = display_data
                    elif block['type'] == 'markdown':
                        def store_inline_image(match):
                            filename, data = self._asset(match[2], workspace_id, note['id'], supplied_assets)
                            writes[folder / 'assets' / filename] = data
                            return match[1] + 'assets/' + filename
                        if supplied_assets is not None:
                            value['source'] = _INLINE_DISK_IMAGE.sub(store_inline_image, value['source'])
                        value['source'] = _INLINE_PORTABLE_IMAGE.sub(store_inline_image, value['source'])
                    blocks[block['id']] = value
                    layout.append({'block': block['id'], **{k: block[k] for k in ('col', 'row', 'w', 'h')}})
                disk['pages'].append({**{k: copy.deepcopy(v) for k, v in page.items() if k != 'blocks'}, 'blocks': blocks, 'layout': layout})
            target = folder / 'note.json'
            writes[target] = encode(disk)

        # Do not mix an unrelated directory with the incoming note, or remove a
        # nested, unselected note while retiring its parent.
        new_dirs = {folder for note_id, folder in target_by_id.items()
                    if current.get(note_id) != folder / 'note.json'}
        retiring = {note_id: path for note_id, path in current.items()
                    if path.parent != target_by_id.get(note_id)}
        all_dirs = {path.parent for path in current.values()} | seen_paths
        ancestors = {parent for folder in all_dirs for parent in folder.parents} if new_dirs or retiring else set()
        for folder in new_dirs:
            if folder in ancestors or not all_dirs.isdisjoint(folder.parents):
                raise Conflict('笔记目录不能相互嵌套，请先将内层笔记单独移出')
            destinations[folder] = _destination_state(folder)
        trash = root / '.workspace' / 'trash' / str(time.time_ns())
        for note_id, previous in retiring.items():
            folder = previous.parent
            destination = target_by_id.get(note_id)
            if folder in ancestors:
                raise Conflict('笔记目录中嵌套了其他笔记，请先将内层笔记单独移出')
            retirements[folder] = _capture_directory(folder, destination or trash / note_id, writes)
            writes[previous] = None
        for folder in workspace.get('folders', []):
            if any(part.startswith('.') for part in PurePosixPath(folder).parts):
                raise StorageError('文件夹不能使用内部保留目录')
            contained(root, folder)
        meta = {k: copy.deepcopy(v) for k, v in workspace.items() if k not in ('notes', 'revision', 'root', 'kind', 'id')}
        meta['name'] = root.name
        meta['noteOrder'] = [n['id'] for n in notes]
        meta['updatedAt'] = int(time.time()*1000)
        writes[root / '.workspace' / 'state.json'] = encode(meta)
        return PreparedSave(root, expected_revision, writes, retirements, destinations, workspace.get('folders', []),
                            set(previous_folders) - set(workspace.get('folders', [])))

    def commit_save(self, plan):
        root = plan.root
        if self.revision(root) != plan.revision:
            raise Conflict('磁盘笔记已被修改，请保留当前草稿后重新载入')
        for folder, manifest in plan.retirements.items():
            if _capture_directory(folder) != manifest:
                raise Conflict('原笔记中的附件已改变，请刷新后再移动或删除笔记')
        for folder, state in plan.destinations.items():
            if _destination_state(folder) != state:
                raise Conflict('目标笔记目录已被占用或替换，请重新载入')
        for folder in plan.folders:
            contained(root, folder).mkdir(parents=True, exist_ok=True)
        self._commit(root, plan.writes)
        for folder, manifest in plan.retirements.items():
            _cleanup_copied_files(folder, manifest)
        for folder in sorted(plan.retired_folders, key=len, reverse=True):
            try:
                contained(root, folder).rmdir()
            except OSError:
                pass

    def import_legacy(self, legacy):
        raw = encode(legacy)
        fingerprint = hashlib.sha256(raw).hexdigest()
        backup = self.data_dir / '.migration-backups' / (fingerprint + '.json')
        atomic_write(backup, raw)
        if self.registry.get('legacyImported') == fingerprint:
            return {**self.list(), 'backup': str(backup)}
        if self.registry['workspaces']:
            raise Conflict('已有磁盘工作区，旧草稿备份已保留，请显式导入避免覆盖')
        original_registry = copy.deepcopy(self.registry)
        created = []
        try:
            for index, item in enumerate(legacy['workspaces']):
                base = safe_name(item['name'])
                dest = self.data_dir / base
                suffix = 2
                while dest.exists():
                    dest = self.data_dir / f'{base}-{suffix}'
                    suffix += 1
                ws = self.create(item['name'], dest, item['id'])
                created.append(ws)
                self.save(ws['id'], ws['revision'], item)
            self.registry['activeId'] = legacy.get('activeId') or created[0]['id']
            self.registry['legacyImported'] = fingerprint
            self.save_registry()
        except BaseException:
            # Keep both original backup and partially imported folders recoverable.
            self.registry = original_registry
            self.registry['migrationIncomplete'] = str(backup)
            self.save_registry()
            raise
        return {**self.list(), 'backup': str(backup), 'migration': {'workspaces': len(created), 'notes': sum(len(w['notes']) for w in legacy['workspaces']), 'pages': sum(len(n['pages']) for w in legacy['workspaces'] for n in w['notes']), 'images': sum(b['type']=='image' for w in legacy['workspaces'] for n in w['notes'] for p in n['pages'] for b in p['blocks'])}}
