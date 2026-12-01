"""Per-workspace, opt-in sharing of portable notes with a GitHub repository."""
import asyncio
from copy import copy
from dataclasses import dataclass
import hashlib
import json
import secrets
import time

from .course_github import GitHubAPI, GitHubCourse, canonical_repository
from .github_account import GitHubAccount
from .shared_books import create_shared_book
from .course_merge import reconcile
from .course_notes import ID, asset_name, checked_asset, data_url, local_asset, page_index, replace_notes, validate_note
from .storage import Conflict, StorageError, atomic_write, contained, encode


CONFIG = '.workspace/course-sync.json'
STALE = '这篇笔记又有了修改，请重新查看修改后再继续'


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


@dataclass
class ClientSession:
    repository: str
    client: object
    mode: str
    fingerprint: bytes
    authenticated: bool


class CourseSync:
    def __init__(self, store, storage_lock, client_factory=GitHubCourse, *, account=None, book_creator=create_shared_book):
        self.store = store
        self.storage_lock = storage_lock
        self.client_factory = client_factory
        self.account = account if account is not None else GitHubAccount(data_dir=store.data_dir)
        self.book_creator = book_creator
        self.identity_write_lock = asyncio.Lock()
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
        result = {'repository': config['repository'], 'selected': config['selected'],
                  'authenticated': bool(session and session.repository == config['repository']
                                        and session.authenticated)}
        if 'authMode' in config:
            result.update(authMode=config['authMode'], accountLogin=config.get('accountLogin', ''))
        repo = config['repository']
        if repo:
            owner, name = repo.split('/', 1)
            client = session.client if session and session.repository == repo else None
            result.update(displayName=getattr(client, 'book_name', None) or config.get('displayName') or name,
                          owner=owner, shareUrl=f'https://github.com/{repo}')
            visibility = getattr(client, 'book_private', None)
            if visibility is None:
                visibility = config.get('private')
            if isinstance(visibility, bool):
                result['private'] = visibility
            admin = getattr(client, 'book_can_admin', None)
            if isinstance(admin, bool) and result['authenticated']:
                result['canAdmin'] = admin
        return result

    def _session(self, repo, token, mode):
        return ClientSession(repo, self.client_factory(repo, token), mode,
                             hashlib.sha256(token.encode()).digest(), bool(token))

    async def _client(self, wid, config):
        repo = config['repository']
        if not repo:
            raise StorageError('请先打开共享笔记本')
        session = self.clients.get(wid)
        mode = config.get('authMode')
        if mode == 'github':
            login, token = await asyncio.to_thread(self.account.credentials)
            if not login or login.casefold() != config.get('accountLogin', '').casefold():
                self.clients.pop(wid, None)
                self.previews.pop(wid, None)
                raise StorageError('账号已切换或退出，请用当前账号重新打开共享笔记本。')
            fingerprint = hashlib.sha256(token.encode()).digest()
            if (not session or session.repository != repo or session.mode != mode
                    or session.fingerprint != fingerprint):
                session = self.clients[wid] = self._session(repo, token, mode)
        elif not session or session.repository != repo or (mode and session.mode != mode):
            # Manual tokens deliberately expire at app exit. Public reads still
            # work until the user supplies a new token to upload or read privately.
            session = self.clients[wid] = self._session(repo, '', mode or 'anonymous')
        return session.client

    async def _connect(self, wid, config, payload):
        repo = canonical_repository(payload.get('repository'))
        token = payload.get('token', '')
        if not isinstance(token, str) or len(token) > 4096 or any(ord(c) < 32 for c in token):
            raise StorageError('个人访问令牌格式不正确')
        token = token.strip()
        mode = payload.get('authMode', 'token' if token else 'anonymous')
        login = ''
        if mode == 'github':
            login, token = await asyncio.to_thread(self.account.credentials)
            if not login:
                raise StorageError('请先登录自己的账号。')
            self._check_identity(payload, login)
        elif mode == 'anonymous':
            token = ''
        elif mode != 'token' or not token:
            raise StorageError('请选择有效的登录方式或填写 GitHub 令牌。')
        session = self._session(repo, token, mode)
        await asyncio.to_thread(session.client.tip)
        return await self._bind(wid, config, session, login, 'authMode' in payload)

    @staticmethod
    def _check_identity(payload, login):
        expected = payload.get('accountLogin')
        if expected is not None and (not isinstance(expected, str) or login.casefold() != expected.casefold()):
            raise StorageError('账号已切换，请核对当前账号后再试。')

    async def _bind(self, wid, config, session, login, remember_mode):
        next_config = await self._disk(self._remember_book, wid, config, session, login, remember_mode)
        self.clients[wid] = session
        self.previews.pop(wid, None)
        return self._status(wid, next_config)

    @staticmethod
    def _history_path(root, book):
        key = hashlib.sha256(book.encode()).hexdigest()
        return contained(root, '.workspace/shared-books/' + key + '.json')

    def _remember_book(self, wid, config, session, login, remember_mode):
        # Opening another notebook must not turn an old deletion into a new
        # local note when the user returns. Keep each book's last common base.
        if self._config(wid) != config:
            raise Conflict('打开的共享笔记本或所选笔记已变更，请重新查看修改')
        root = self.store.root(wid)
        repo = session.repository
        if repo == config['repository']:
            next_config = dict(config)
        else:
            saved_file = self._history_path(root, repo)
            if saved_file.is_file():
                next_config = json.loads(saved_file.read_text(encoding='utf-8'))
                if next_config.get('repository') != repo:
                    raise StorageError('这本笔记的上次共享记录无法识别')
            else:
                next_config = {'repository': repo, 'selected': [], 'base': {}, 'blobs': {}}
        next_config.pop('accountLogin', None)
        if remember_mode:
            next_config['authMode'] = session.mode
        else:
            next_config.pop('authMode', None)
        if login:
            next_config['accountLogin'] = login
        if getattr(session.client, 'book_name', None):
            next_config['displayName'] = session.client.book_name
        if isinstance(getattr(session.client, 'book_private', None), bool):
            next_config['private'] = session.client.book_private
        if next_config != config:
            if config['repository'] and repo != config['repository']:
                # Archive before changing the active pointer. An interrupted
                # switch can always be retried from the authoritative config.
                saved = {key: config[key] for key in ('repository', 'selected', 'base', 'blobs') if key in config}
                atomic_write(self._history_path(root, config['repository']), encode(saved))
            self._store_config(wid, next_config, config)
        return next_config

    async def _create_book(self, wid, config, payload):
        visibility = payload.get('visibility', 'private')
        if visibility not in ('private', 'public'):
            raise StorageError('请选择笔记本的可见范围')
        login, token = await asyncio.to_thread(self.account.credentials)
        if not login or not token:
            raise StorageError('请先登录，再创建自己的共享笔记本')
        self._check_identity(payload, login)
        book = await asyncio.to_thread(self.book_creator, GitHubAPI(token), login, payload.get('name'), visibility == 'private')
        session = self._session(canonical_repository(book['repository']), token, 'github')
        session.client.book_name = book['displayName']
        session.client.book_private = book['private']
        session.client.book_can_admin = True
        try:
            status = await self._bind(wid, config, session, login, True)
            return {**status, 'created': book['created']}
        except (Conflict, OSError) as error:
            raise Conflict(f'共享笔记本「{book["displayName"]}」已经存在。本机未能打开，请从已有笔记本中选择它。') from error

    async def _disk(self, func, *args):
        async with self.storage_lock:
            return await asyncio.to_thread(func, *args)

    async def request(self, kind, payload):
        if kind == 'course.account':
            return await asyncio.to_thread(self.account.info)
        if kind == 'course.accounts':
            return await asyncio.to_thread(self.account.accounts)
        if kind == 'course.switchAccount':
            async with self.identity_write_lock:
                return await asyncio.to_thread(self.account.switch, payload.get('login'))
        if kind == 'course.repositories':
            return await asyncio.to_thread(self.account.repositories, payload.get('page', 1))
        if kind == 'course.login':
            if 'addAccount' in payload:
                if type(payload['addAccount']) is not bool:
                    raise StorageError('登录参数无效')
                return await asyncio.to_thread(self.account.login, add_account=payload['addAccount'])
            return await asyncio.to_thread(self.account.login)
        wid = payload.get('workspaceId')
        if not isinstance(wid, str) or not ID.fullmatch(wid):
            raise StorageError('工作区 ID 无效')
        lock = self.locks.setdefault(wid, asyncio.Lock())
        async with lock:
            config = await self._disk(self._config, wid)
            if kind == 'course.status':
                if config.get('authMode') == 'github':
                    try:
                        await self._client(wid, config)
                    except (StorageError, ValueError) as error:
                        return {**self._status(wid, config), 'authenticated': False,
                                'needsReconnect': True, 'authNotice': str(error)}
                return self._status(wid, config)
            if kind == 'course.connect':
                return await self._connect(wid, config, payload)
            if kind == 'course.createBook':
                async with self.identity_write_lock:
                    return await self._create_book(wid, config, payload)
            if kind == 'course.disconnect':
                await self._disk(self._disconnect, wid)
                self.clients.pop(wid, None)
                self.previews.pop(wid, None)
                return {'repository': '', 'selected': [], 'authenticated': False}
            client = await self._client(wid, config)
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
                async with self.identity_write_lock:
                    client = await self._client(wid, config)
                    return await self._apply(wid, p, client, config, payload)
            raise StorageError('此笔记共享操作不可用')

    def _store_config(self, wid, config, expected=None):
        if expected is not None and self._config(wid) != expected:
            raise Conflict('打开的共享笔记本或所选笔记已变更，请重新查看修改')
        atomic_write(self.store.root(wid) / CONFIG, encode(config))

    def _check_config(self, wid, p):
        if hashlib.sha256(encode(self._config(wid))).digest() != p.config_digest:
            raise Conflict('打开的共享笔记本或所选笔记已变更，请重新查看修改')

    def _disconnect(self, wid):
        root = self.store.root(wid)
        active = self._config(wid)['repository']
        if active:
            self._history_path(root, active).unlink(missing_ok=True)
        (root / CONFIG).unlink(missing_ok=True)

    def _preview(self, wid, config, remote, selected):
        if self._config(wid) != config:
            raise Conflict('打开的共享笔记本或所选笔记已变更，请重新查看修改')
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
        return {**self._status(wid, config), 'head': remote.head, 'branch': remote.branch,
                'revision': revision, 'previewId': p.key, 'selected': selection, 'notes': result}

    async def _asset(self, wid, p, client, nid, name):
        if name in p.local_files.get(nid, set()):
            return await self._disk(local_asset, self.store, wid, nid, name)
        source = p.remote
        if (nid, name) not in source.assets:
            previous = p.historic_assets.get(nid, {}).get(name)
            if not previous:
                raise StorageError('共享笔记本中缺少图片，请让分享者再分享一次')
            source = copy(source)
            source.assets = {(nid, name): previous}
        raw = await asyncio.to_thread(client.asset, source, nid, name)
        return checked_asset(name, raw)

    async def _apply(self, wid, p, client, config, payload):
        direction = payload.get('direction')
        choices = payload.get('choices', {})
        if direction not in ('pull', 'push') or not isinstance(choices, dict):
            raise StorageError('笔记共享操作无效')
        if not p.selected:
            raise StorageError('请先勾选要分享或获取的笔记')
        if direction == 'push' and not self._status(wid, config)['authenticated']:
            raise StorageError('当前身份只能阅读。请用有编辑权限的账号打开这个共享笔记本。')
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
            raise StorageError('所选的笔记版本无效')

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
                        raise StorageError('共享笔记本中缺少这张图片')
                next_state['blobs'][nid] = refs
        next_state['selected'] = [n for n in p.selected if n in next_state['base'] or merged[n] is not None]
        plan = await self._disk(self._prepare, wid, p, incoming, blobs)
        if direction == 'push' and outgoing:
            await asyncio.to_thread(client.push, p.remote, outgoing, uploads, '同步方寸共享笔记')
        elif await asyncio.to_thread(client.tip) != (p.remote.branch, p.remote.head):
            raise Conflict(STALE)
        try:
            rev = await self._disk(self._finish, wid, p, plan, next_state)
        except (OSError, Conflict) as error:
            # A new preview compares the actual remote against the previous common
            # base, including when GitHub committed before a local edit or disk error.
            self.previews.pop(wid, None)
            if direction == 'push' and outgoing:
                raise Conflict('笔记已分享，本机更新未完成。请先查看修改，再获取更新；你的本机编辑仍保留。') from error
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
