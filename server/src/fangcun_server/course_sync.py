"""Per-workspace, opt-in sharing of portable notes with a GitHub repository."""
import asyncio
from copy import copy
from dataclasses import dataclass
import hashlib
import json
import secrets
import time

from .course_github import GitHubCourse, canonical_repository
from .course_merge import reconcile
from .course_notes import ID, asset_name, checked_asset, data_url, local_asset, page_index, replace_notes, validate_note
from .storage import Conflict, StorageError, atomic_write, encode


CONFIG = '.workspace/course-sync.json'
STALE = '笔记或仓库已更新，请刷新差异再继续'


@dataclass
class Preview:
    key: str
    expires: float
    revision: str
    config_digest: bytes
    selected: list
    base: dict
    historic_assets: dict
    local: dict
    local_files: dict
    remote: object


class CourseSync:
    def __init__(self, store, storage_lock, client_factory=GitHubCourse):
        self.store = store
        self.storage_lock = storage_lock
        self.client_factory = client_factory
        self.clients = {}
        self.previews = {}
        self.locks = {}

    def _config(self, workspace_id):
        path = self.store.root(workspace_id) / CONFIG
        if not path.exists():
            return {'repository': '', 'selected': [], 'base': {}, 'blobs': {}}
        return json.loads(path.read_text(encoding='utf-8'))

    def _status(self, wid, config):
        session = self.clients.get(wid)
        return {'repository': config['repository'], 'selected': config['selected'],
                'authenticated': bool(session and session[0] == config['repository'] and session[2])}

    def _client(self, wid, config):
        repo = config['repository']
        if not repo:
            raise StorageError('请先连接课程的 GitHub 仓库')
        if wid not in self.clients or self.clients[wid][0] != repo:
            self.clients[wid] = (repo, self.client_factory(repo), False)
        return self.clients[wid][1]

    async def _disk(self, func, *args):
        async with self.storage_lock:
            return await asyncio.to_thread(func, *args)

    async def request(self, kind, payload):
        wid = payload.get('workspaceId')
        if not isinstance(wid, str) or not ID.fullmatch(wid):
            raise StorageError('工作区 ID 无效')
        lock = self.locks.setdefault(wid, asyncio.Lock())
        async with lock:
            config = await self._disk(self._config, wid)
            if kind == 'course.status':
                return self._status(wid, config)
            if kind == 'course.connect':
                repo = canonical_repository(payload.get('repository'))
                token = payload.get('token', '')
                if not isinstance(token, str) or len(token) > 1024 or any(ord(c) < 32 for c in token):
                    raise StorageError('GitHub 令牌格式不正确')
                client = self.client_factory(repo, token.strip())
                await asyncio.to_thread(client.tip)
                if repo != config['repository']:
                    next_config = {'repository': repo, 'selected': [], 'base': {}, 'blobs': {}}
                    await self._disk(self._store_config, wid, next_config, config)
                    config = next_config
                self.clients[wid] = (repo, client, bool(token.strip()))
                self.previews.pop(wid, None)
                return self._status(wid, config)
            if kind == 'course.disconnect':
                await self._disk(self._disconnect, wid)
                self.clients.pop(wid, None)
                self.previews.pop(wid, None)
                return {'repository': '', 'selected': [], 'authenticated': False}
            client = self._client(wid, config)
            if kind == 'course.preview':
                previous = self.previews.get(wid)
                if previous and await asyncio.to_thread(client.tip) == (previous.remote.branch, previous.remote.head):
                    remote = previous.remote
                else:
                    remote = await asyncio.to_thread(client.snapshot)
                return await self._disk(self._preview, wid, config, remote, payload.get('selected'))
            p = self.previews.get(wid)
            if not p or p.key != payload.get('previewId') or p.expires < time.monotonic():
                raise Conflict('差异预览已过期，请刷新后再继续')
            if kind == 'course.image':
                nid = payload.get('noteId')
                name = asset_name('assets/' + str(payload.get('filename', '')))
                if nid not in p.selected or not any(name in validate_note(self.store, nid, n) for n in
                                                    (p.local.get(nid), p.remote.notes.get(nid), p.base.get(nid))):
                    raise StorageError('这张图片不在所选笔记的差异中')
                raw = await self._asset(wid, p, client, nid, name)
                return {'dataUrl': data_url(name, raw)}
            if kind == 'course.apply':
                return await self._apply(wid, p, client, config, payload)
            raise StorageError('不支持的同步操作')

    def _store_config(self, wid, config, expected=None):
        if expected is not None and self._config(wid) != expected:
            raise Conflict('课程连接或共享选择已变更，请重新预览')
        atomic_write(self.store.root(wid) / CONFIG, encode(config))

    def _check_config(self, wid, p):
        if hashlib.sha256(encode(self._config(wid))).digest() != p.config_digest:
            raise Conflict('课程连接或共享选择已变更，请重新预览')

    def _disconnect(self, wid):
        (self.store.root(wid) / CONFIG).unlink(missing_ok=True)

    def _preview(self, wid, config, remote, selected):
        if self._config(wid) != config:
            raise Conflict('课程连接或共享选择已变更，请重新预览')
        root = self.store.root(wid)
        revision = self.store.revision(root)
        selection = config['selected'] if selected is None else selected
        if not isinstance(selection, list) or not all(isinstance(n, str) and ID.fullmatch(n) for n in selection):
            raise StorageError('请选择有效的笔记')
        selection = list(dict.fromkeys(selection))
        wanted = set(selection)
        local, titles, files = {}, {}, {}
        for path in self.store._files(root):
            # The path is local-only. The repository receives just the portable note.
            content = json.loads(path.read_text(encoding='utf-8'))
            nid = content['id']
            if nid in titles:
                raise StorageError('工作区中有重复的笔记 ID')
            titles[nid] = content['title']
            if nid in wanted:
                note = self.store._read_note(wid, root, path, portable=True)
                files[nid] = validate_note(self.store, nid, note)
                local[nid] = note
        base = config['base']
        known = dict.fromkeys([*titles, *remote.notes, *base])
        # A never-published selection can disappear locally between sessions.
        selection = [nid for nid in selection if nid in known]
        result = []
        for nid in known:
            theirs, ancestor = remote.notes.get(nid), base.get(nid)
            title = titles.get(nid) or (theirs or ancestor or {}).get('title', nid)
            row = {'id': nid, 'title': title if isinstance(title, str) else nid, 'local': nid in titles, 'remote': theirs is not None,
                   'changes': [], 'pages': []}
            if nid in wanted:
                validate_note(self.store, nid, theirs)
                _, row['changes'] = reconcile(ancestor, local.get(nid), theirs)
                row['pages'] = page_index(local.get(nid), theirs, ancestor)
            result.append(row)
        if self.store.revision(root) != revision:
            raise Conflict(STALE)
        if selection != config['selected']:
            updated = {**config, 'selected': selection}
            self._store_config(wid, updated, config)
            config = updated
        now = time.monotonic()
        self.previews = {k: v for k, v in self.previews.items() if v.expires > now and k != wid}
        if len(self.previews) >= 8:
            self.previews.pop(next(iter(self.previews)))
        p = Preview(secrets.token_urlsafe(18), now + 1800, revision, hashlib.sha256(encode(config)).digest(), selection, base,
                    config.get('blobs', {}), local, files, remote)
        self.previews[wid] = p
        return {'repository': config['repository'], 'head': remote.head, 'branch': remote.branch,
                'revision': revision, 'previewId': p.key, 'selected': selection, 'notes': result}

    async def _asset(self, wid, p, client, nid, name):
        if name in p.local_files.get(nid, set()):
            return await self._disk(local_asset, self.store, wid, nid, name)
        source = p.remote
        if (nid, name) not in source.assets:
            previous = p.historic_assets.get(nid, {}).get(name)
            if not previous:
                raise StorageError('课程仓库缺少所引用的图片，请让上传者重新上传')
            source = copy(source)
            source.assets = {(nid, name): previous}
        raw = await asyncio.to_thread(client.asset, source, nid, name)
        return checked_asset(name, raw)

    async def _apply(self, wid, p, client, config, payload):
        direction = payload.get('direction')
        choices = payload.get('choices', {})
        if direction not in ('pull', 'push') or not isinstance(choices, dict):
            raise StorageError('同步参数无效')
        if not p.selected:
            raise StorageError('请先选择要共享的笔记')
        if direction == 'push' and not self._status(wid, config)['authenticated']:
            raise StorageError('上传需要对课程仓库有写权限的 GitHub 令牌，请在连接设置中填写')
        if await asyncio.to_thread(client.tip) != (p.remote.branch, p.remote.head):
            raise Conflict(STALE)
        merged, conflicts, incoming, outgoing = {}, set(), {}, {}
        for nid in p.selected:
            local, remote = p.local.get(nid), p.remote.notes.get(nid)
            value, changes = reconcile(p.base.get(nid), local, remote, choices)
            conflicts.update(c['key'] for c in changes if c['status'] == 'conflict')
            merged[nid] = value
            if value != local:
                incoming[nid] = value
            if direction == 'push' and value != remote:
                outgoing[nid] = value
        if any(choices.get(key) not in ('local', 'remote') for key in conflicts):
            raise StorageError('请为每一处冲突选择保留的版本')
        if any(value not in ('local', 'remote') for value in choices.values()):
            raise StorageError('冲突选择无效')

        # Only referenced content is materialised, even if a note directory also
        # contains cached outputs or private attachments.
        blobs, uploads = {}, {}
        total = 0
        for nid, note in merged.items():
            for name in validate_note(self.store, nid, note):
                key = (nid, name)
                upload = direction == 'push' and key not in p.remote.assets
                verify_upload = direction == 'push' and nid in outgoing and name in p.local_files.get(nid, set())
                if nid in incoming or upload or verify_upload:
                    blob = await self._asset(wid, p, client, nid, name)
                    total += len(blob)
                    if total > 128 * 1024 * 1024:
                        raise StorageError('本次同步图片超过 128 MiB，请分批选择笔记')
                    blobs[key] = blob
                    if upload or verify_upload:
                        uploads[key] = blob
                        outgoing[nid] = note
        next_state = {**config, 'base': dict(config['base']), 'blobs': dict(config.get('blobs', {}))}
        for nid in p.selected:
            baseline = merged[nid] if direction == 'push' else p.remote.notes.get(nid)
            if baseline is None:
                next_state['base'].pop(nid, None)
                next_state['blobs'].pop(nid, None)
            else:
                next_state['base'][nid] = baseline
                refs = {}
                for name in validate_note(self.store, nid, baseline):
                    key = (nid, name)
                    if key in uploads:
                        raw = uploads[key]
                        refs[name] = hashlib.sha1(b'blob ' + str(len(raw)).encode() + b'\0' + raw).hexdigest()
                    elif key in p.remote.assets:
                        refs[name] = p.remote.assets[key]
                    else:
                        raise StorageError('课程仓库缺少所引用的图片')
                next_state['blobs'][nid] = refs
        next_state['selected'] = [n for n in p.selected if n in next_state['base'] or merged[n] is not None]
        plan = await self._disk(self._prepare, wid, p, incoming, blobs)
        if direction == 'push' and outgoing:
            await asyncio.to_thread(client.push, p.remote, outgoing, uploads, '同步方寸课程笔记')
        elif await asyncio.to_thread(client.tip) != (p.remote.branch, p.remote.head):
            raise Conflict(STALE)
        try:
            rev = await self._disk(self._finish, wid, p, plan, next_state)
        except (OSError, Conflict) as error:
            # A new preview compares the actual remote against the previous common
            # base, including when GitHub committed before a local edit or disk error.
            self.previews.pop(wid, None)
            if direction == 'push' and outgoing:
                raise Conflict('GitHub 已收到提交，本地更新未完成。请刷新差异后拉取，当前本地编辑仍保留。') from error
            raise
        self.previews.pop(wid, None)
        return {'status': self._status(wid, next_state), 'changed': len(set(incoming) | set(outgoing)), 'revision': rev}

    def _prepare(self, wid, p, incoming, blobs):
        self._check_config(wid, p)
        root = self.store.root(wid)
        if self.store.revision(root) != p.revision:
            raise Conflict(STALE)
        if not incoming:
            return None
        workspace = replace_notes(self.store.load(wid), incoming)
        return self.store.prepare_save(wid, p.revision, workspace, supplied_assets=blobs)

    def _finish(self, wid, p, plan, state):
        self._check_config(wid, p)
        root = self.store.root(wid)
        if self.store.revision(root) != p.revision or (plan and plan.root != root):
            raise Conflict(STALE)
        if plan:
            plan.writes[root / CONFIG] = encode(state)
            self.store.commit_save(plan)
        else:
            self._store_config(wid, state)
        return self.store.revision(root)
