import asyncio
from copy import deepcopy
import hashlib
import json

import pytest
from fangcun_server.course_github import RemoteSnapshot
from fangcun_server.course_sync import CourseSync, CONFIG
from fangcun_server.storage import Conflict, StorageError, WorkspaceStore


class Remote:
    """Immutable remote snapshots and a fast-forward-only branch, shared by two clients."""
    def __init__(self):
        self.head = ''
        self.notes = {}
        self.assets = {}
        self.objects = {}
        self.writes = 0
        self.on_push = None

    def tip(self):
        return 'main', self.head

    def snapshot(self):
        return RemoteSnapshot(self.head, 'main', notes=deepcopy(self.notes), assets=dict(self.assets))

    def asset(self, snapshot, nid, name):
        return self.objects[snapshot.assets[nid, name]]

    def push(self, snapshot, changes, assets, message):
        assert self.head == snapshot.head
        for nid, note in changes.items():
            if note is None:
                self.notes.pop(nid, None)
            else:
                self.notes[nid] = deepcopy(note)
        for key, data in assets.items():
            sha = hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()
            self.assets[key] = sha
            self.objects[sha] = data
        self.writes += 1
        self.head = str(self.writes)
        if self.on_push:
            self.on_push()
        return self.head


def note(nid, title, text):
    return {'id': nid, 'title': title, 'pages': [{'id': 'page', 'title': '第一课', 'blocks': [
        {'id': 'text', 'type': 'markdown', 'source': text, 'col': 0, 'row': 0, 'w': 24, 'h': 8},
        {'id': 'code', 'type': 'code', 'source': 'print(6 * 7)', 'col': 0, 'row': 10, 'w': 24, 'h': 10}
    ]}]}


class Student:
    def __init__(self, path, remote):
        self.store = WorkspaceStore(path / 'data', path / 'public')
        self.wid = self.store.create('课程')['id']
        self.sync = CourseSync(self.store, asyncio.Lock(), lambda *args: remote)

    def notes(self):
        return self.store.load(self.wid)['notes']

    def set_notes(self, notes):
        w = self.store.load(self.wid)
        self.store.save(self.wid, w['revision'], {**w, 'notes': notes})

    def call(self, kind, **args):
        return self.sync.request('course.' + kind, {'workspaceId': self.wid, **args})

    def connect(self, token='temporary-class-token'):
        return self.call('connect', repository='school/class', token=token)

    def apply(self, preview, mode, choices=None):
        return self.call('apply', direction=mode, previewId=preview['previewId'], choices=choices or {})


@pytest.mark.asyncio
async def test_two_students_choose_notes_images_and_conflict_winners(tmp_path):
    remote = Remote()
    a, b = [Student(tmp_path / user, remote) for user in ('甲', '乙')]
    await a.connect()
    await b.connect()
    data = b'test jpeg'
    name = hashlib.sha256(data).hexdigest()[:24] + '.jpg'
    image = a.store.public_dir / 'assets' / name
    image.parent.mkdir(parents=True)
    image.write_bytes(data)
    shared = note('shared', '同一门课', '初稿')
    shared['pages'][0]['blocks'].append({'id': 'img', 'type': 'image', 'source': '/assets/' + name,
                                        'row': 25, 'col': 1, 'w': 15, 'h': 13})
    a.set_notes([shared, note('personal', '私有草稿', 'never share this')])
    raw = a.notes()
    raw[0]['pages'][0]['blocks'][0]['source'] += '\n![原图](' + raw[0]['pages'][0]['blocks'][-1]['source'] + ')'
    a.set_notes(raw)
    directory = a.store.note_dir(a.wid, 'shared')
    (directory / 'private.txt').write_text('not a note asset')
    (directory / '.cache').mkdir()
    (directory / '.cache/output.txt').write_text('local output')
    p = await a.call('preview')
    assert p['selected'] == [] and not remote.notes
    p = await a.call('preview', selected=['shared'])
    await a.apply(p, 'push')
    assert set(remote.notes) == {'shared'} and set(remote.assets) == {('shared', name)}
    assert '/api/' not in json.dumps(remote.notes) and 'path' not in remote.notes['shared']
    assert remote.notes['shared']['pages'][0]['blocks'][-1]['source'] == 'assets/' + name
    p = await b.call('preview', selected=['shared'])
    img = await b.call('image', previewId=p['previewId'], noteId='shared', filename=name)
    assert img['dataUrl'].startswith('data:image/jpeg;base64,')
    await b.apply(p, 'pull')
    assert (b.store.note_dir(b.wid, 'shared') / 'assets' / name).read_bytes() == data
    assert not (await b.call('preview'))['notes'][0]['changes']
    assert not (b.store.note_dir(b.wid, 'shared') / '.cache').exists()
    mine, theirs = a.notes(), b.notes()
    mine[0]['pages'][0]['blocks'][0]['source'] = '甲的推导'
    theirs[0]['pages'][0]['blocks'][1]['source'] = 'print(84)'
    a.set_notes(mine)
    b.set_notes(theirs)
    await a.apply(await a.call('preview'), 'push')
    await b.apply(await b.call('preview'), 'push')
    result = remote.notes['shared']['pages'][0]['blocks']
    assert [x['source'] for x in result[:2]] == ['甲的推导', 'print(84)']
    await a.apply(await a.call('preview'), 'pull')
    mine, theirs = a.notes(), b.notes()
    mine[0]['pages'][0]['blocks'][0]['source'] = '甲版本'
    theirs[0]['pages'][0]['blocks'][0]['source'] = '乙版本'
    a.set_notes(mine)
    b.set_notes(theirs)
    await a.apply(await a.call('preview'), 'push')
    p = await b.call('preview')
    conflicts = [x for x in p['notes'][0]['changes'] if x['status'] == 'conflict']
    assert len(conflicts) == 1
    c = conflicts[0]
    assert (c['pageId'], c['blockId'], c['local'], c['remote']) == ('page', 'text', '乙版本', '甲版本')
    with pytest.raises(StorageError, match='每一处冲突'):
        await b.apply(p, 'push')
    await b.apply(p, 'pull', {c['key']: 'local'})
    assert b.notes()[0]['pages'][0]['blocks'][0]['source'] == '乙版本'
    await b.apply(await b.call('preview'), 'push')
    assert remote.notes['shared']['pages'][0]['blocks'][0]['source'] == '乙版本'
    mine = a.notes()
    mine[0]['pages'][0]['blocks'][0]['source'] = '甲又改了'
    a.set_notes(mine)
    p = await a.call('preview')
    c = next(x for x in p['notes'][0]['changes'] if x['status'] == 'conflict')
    await a.apply(p, 'pull', {c['key']: 'remote'})
    assert a.notes()[0]['pages'][0]['blocks'][0]['source'] == '乙版本'
    assert len(a.notes()) == 2
    await a.call('preview', selected=[])
    assert remote.notes and remote.writes == 5
    state = (a.store.root(a.wid) / CONFIG).read_text(encoding='utf-8')
    assert 'temporary-class-token' not in state and 'never share this' not in state


@pytest.mark.asyncio
async def test_stale_revision_retry_after_remote_succeeded_and_session_restart(tmp_path):
    remote = Remote()
    a = Student(tmp_path, remote)
    await a.connect()
    a.set_notes([note('shared', '测试', 'first')])
    p = await a.call('preview', selected=['shared'])
    a.set_notes([note('shared', '测试', 'second')])
    with pytest.raises(Conflict):
        await a.apply(p, 'push')
    assert remote.writes == 0
    p = await a.call('preview')
    remote.head = 'unrelated'
    with pytest.raises(Conflict):
        await a.apply(p, 'push')
    assert remote.writes == 0
    p = await a.call('preview')
    remote.on_push = lambda: a.set_notes([note('shared', '测试', 'concurrent draft')])
    with pytest.raises(Conflict, match='笔记已分享'):
        await a.apply(p, 'push')
    remote.on_push = None
    assert a.notes()[0]['pages'][0]['blocks'][0]['source'] == 'concurrent draft'
    assert remote.notes['shared']['pages'][0]['blocks'][0]['source'] == 'second'
    a.sync = CourseSync(a.store, asyncio.Lock(), lambda *args: remote)
    status = await a.call('status')
    assert status == {'selected': ['shared'], 'authenticated': False, 'repository': 'school/class',
                      'displayName': 'class', 'owner': 'school', 'shareUrl': 'https://github.com/school/class'}
    p = await a.call('preview')
    with pytest.raises(StorageError, match='编辑权限'):
        await a.apply(p, 'push')
    await a.call('disconnect')
    assert not (await a.call('status'))['repository'] and a.notes()


@pytest.mark.asyncio
async def test_unselected_and_invalid_remote_never_read_or_replace_private_note(tmp_path):
    remote = Remote()
    student = Student(tmp_path, remote)
    await student.connect()
    student.set_notes([note('private', '同名', 'private')])
    unknown = note('public', '同名', 'GitHub')
    remote.notes['public'] = unknown
    p = await student.call('preview', selected=['public'])
    with pytest.raises(StorageError):
        await student.call('image', previewId=p['previewId'], noteId='private', filename='0'*24 + '.png')
    await student.apply(p, 'pull')
    by_id = {n['id']: n for n in student.notes()}
    assert by_id['public']['path'] == '共享笔记/同名.note' and by_id['private']['path'] == '同名.note'
    unknown['pages'][0]['blocks'][0]['source'] = f'![private](/api/assets/{student.wid}/private/{"0"*24}.png)'
    remote.head = 'updated'
    with pytest.raises(StorageError, match='本机资源'):
        await student.call('preview')
    assert by_id['public'] == next(n for n in student.notes() if n['id'] == 'public')


@pytest.mark.asyncio
async def test_deleted_vs_edited_note_selected_version_and_unshared_files(tmp_path):
    remote = Remote()
    a, b = (Student(tmp_path / who, remote) for who in ('one', 'two'))
    for s in (a, b):
        await s.connect()
    a.set_notes([note('publish', '共享', '原文'), note('private', '个人', 'private')])
    await a.apply(await a.call('preview', selected=['publish']), 'push')
    await b.apply(await b.call('preview', selected=['publish']), 'pull')
    b.set_notes([note('publish', '共享', 'edited on second device')])
    a.set_notes([n for n in a.notes() if n['id'] == 'private'])
    await a.apply(await a.call('preview'), 'push')
    assert not remote.notes and [n['id'] for n in a.notes()] == ['private']
    p = await b.call('preview')
    conflict, = [c for c in p['notes'][0]['changes'] if c['status'] == 'conflict']
    assert conflict['scope'] == 'note' and not conflict['remotePresent']
    await b.apply(p, 'pull', {conflict['key']: 'remote'})
    assert not b.notes() and (await b.call('status'))['selected'] == []
    assert list((b.store.root(b.wid) / '.workspace/trash').rglob('note.json'))


@pytest.mark.asyncio
async def test_preview_cannot_restore_replaced_connection_or_vanished_selection(tmp_path):
    remote = Remote()
    student = Student(tmp_path, remote)
    await student.connect()
    student.set_notes([note('transient', '草稿', 'x')])
    await student.call('preview', selected=['transient'])
    student.set_notes([])
    assert (await student.call('preview'))['selected'] == []
    # A second process can update the connection while the first fetches GitHub.
    before = student.sync._config(student.wid)
    await student.call('connect', repository='school/other', token='')
    with pytest.raises(Conflict):
        student.sync._preview(student.wid, before, remote.snapshot(), [])
    assert (await student.call('status'))['repository'] == 'school/other'


@pytest.mark.asyncio
async def test_github_identity_persists_but_switching_accounts_requires_reconnect(tmp_path):
    remote = Remote()
    student = Student(tmp_path, remote)
    class Account:
        login_name = 'Alice'
        def info(self): return {'available': True, 'login': self.login_name}
        def credentials(self): return (self.login_name, 'test-secret-' + self.login_name) if self.login_name else ('', '')
        def login(self): return {'login': self.login_name, 'verificationUrl': '', 'userCode': ''}
        def repositories(self, page): return {'repositories': [{'fullName': 'school/class', 'private': True, 'canPush': True}], 'hasMore': page == 1}
    account = Account()
    observed = []
    def make_client(repo, token=''):
        observed.append((repo, token))
        return remote
    def restart():
        student.sync = CourseSync(student.store, asyncio.Lock(), make_client, account=account)
    restart()
    assert await student.sync.request('course.account', {}) == account.info()
    assert await student.sync.request('course.login', {}) == account.login()
    assert await student.sync.request('course.repositories', {'page': 2}) == account.repositories(2)
    status = await student.call('connect', repository='school/class', authMode='github', accountLogin='Alice')
    assert status['accountLogin'] == 'Alice' and status['authenticated'] and status['authMode'] == 'github'
    student.set_notes([note('n', '共享', 'v1')])
    preview = await student.call('preview', selected=['n'])
    await student.apply(preview, 'push')
    config_file = student.store.root(student.wid) / CONFIG
    assert 'test-secret-' not in config_file.read_text()
    restart()
    assert (await student.call('status'))['authenticated']
    assert observed[-1] == ('school/class', 'test-secret-Alice')
    student.set_notes([note('n', '共享', 'v2')])
    preview = await student.call('preview')
    account.login_name = 'Bob'
    status = await student.call('status')
    assert not status['authenticated'] and status['needsReconnect'] and '重新打开' in status['authNotice']
    with pytest.raises(StorageError, match='重新打开'):
        await student.apply(preview, 'push')
    assert remote.writes == 1 and remote.notes['n']['pages'][0]['blocks'][0]['source'] == 'v1'
    with pytest.raises(StorageError, match='已切换'):
        await student.call('connect', repository='school/class', authMode='github', accountLogin='Alice')
    status = await student.call('connect', repository='school/class', authMode='github', accountLogin='Bob')
    assert status['accountLogin'] == 'Bob' and status['selected'] == ['n']
    assert 'test-secret-' not in config_file.read_text()
    account.login_name = ''
    assert (await student.call('status'))['needsReconnect']


@pytest.mark.asyncio
async def test_token_and_anonymous_modes_preserve_legacy_shared_paths(tmp_path):
    remote = Remote()
    s = Student(tmp_path, remote)
    status = await s.call('connect', repository='school/class', authMode='token', token='temporary-test-secret')
    assert status['authMode'] == 'token' and status['authenticated']
    s.set_notes([{**note('prior', '原有笔记', 'v1'), 'path': '课程共享/原有笔记.note'}])
    p = await s.call('preview', selected=['prior'])
    await s.apply(p, 'push')
    status = await s.call('connect', repository='school/class', authMode='anonymous', token='ignored')
    assert not status['authenticated']
    remote.notes['prior']['pages'][0]['blocks'][0]['source'] = 'v2'
    remote.notes['new'] = note('new', '新增笔记', 'v2')
    remote.head = 'new'
    p = await s.call('preview', selected=['prior', 'new'])
    await s.apply(p, 'pull')
    assert {n['id']: n['path'] for n in s.notes()} == {'prior': '课程共享/原有笔记.note', 'new': '共享笔记/新增笔记.note'}
    config = (s.store.root(s.wid) / CONFIG).read_text()
    assert 'temporary-test-secret' not in config and 'ignored' not in config


@pytest.mark.asyncio
async def test_create_share_join_and_switch_identities(tmp_path):
    books, remotes = {}, {}

    class Accounts:
        def __init__(self, login):
            self.name = login

        def info(self):
            return {'login': self.name, 'available': True}

        def accounts(self):
            return {'login': self.name, 'accounts': [{'login': n, 'active': n == self.name} for n in ('Alice', 'Bob')]}

        def switch(self, login):
            assert login in ('Alice', 'Bob')
            self.name = login
            return self.info()

        def login(self, add_account=False):
            assert add_account
            return {'loginAttempt': 'example', 'userCode': 'ABCD-EFGH', 'verificationUrl': 'https://github.com/login/device'}

        def credentials(self):
            return self.name, 'fake-auth-for-' + self.name

    def create(_api, login, name, private):
        key = login.lower() + '/fangcun-example'
        if key not in books:
            books[key] = {'repository': key, 'displayName': name, 'private': private,
                          'url': 'https://github.com/' + key, 'created': True}
            remotes[key] = Remote()
        return books[key]

    def client(repo, token):
        remote = remotes[repo]
        remote.book_name = books[repo]['displayName']
        remote.book_private = books[repo]['private']
        remote.book_can_admin = token == 'fake-auth-for-Alice'
        return remote

    a, b = [Student(tmp_path / n, None) for n in ('one', 'two')]
    for s, who in ((a, 'Alice'), (b, 'Bob')):
        s.sync = CourseSync(s.store, asyncio.Lock(), client, account=Accounts(who), book_creator=create)
    a.set_notes([note('shared', '读书笔记', 'p. 42'), note('own', '自己的草稿', 'private')])
    with pytest.raises(StorageError, match='已切换'):
        await a.call('createBook', name='读书小组', accountLogin='Bob')
    with pytest.raises(StorageError, match='可见范围'):
        await a.call('createBook', name='读书小组', visibility='typo')
    assert not books
    book = await a.call('createBook', name='读书小组', accountLogin='Alice')
    assert book['displayName'] == '读书小组' and book['private'] and book['canAdmin']
    assert book['selected'] == [] and not remotes[book['repository']].notes
    await a.apply(await a.call('preview', selected=['shared']), 'push')
    again = await a.call('createBook', name='读书小组', accountLogin='Alice')
    assert again['shareUrl'] == book['shareUrl'] and again['selected'] == ['shared'] and len(books) == 1
    joined = await b.call('connect', repository=book['shareUrl'], authMode='github', accountLogin='Bob')
    assert joined['displayName'] == '读书小组' and joined['private'] and not joined['canAdmin']
    p = await b.call('preview', selected=['shared'])
    assert p['displayName'] == book['displayName'] and p['shareUrl'] == book['shareUrl']
    await b.apply(p, 'pull')
    assert [(n['id'], n['title']) for n in b.notes()] == [('shared', '读书笔记')]
    assert (await b.call('accounts'))['login'] == 'Bob'
    assert (await b.call('login', addAccount=True))['loginAttempt'] == 'example'
    p = await b.call('preview')
    await b.call('switchAccount', login='Alice')
    with pytest.raises(StorageError, match='重新打开'):
        await b.apply(p, 'push')
    assert remotes[book['repository']].writes == 1


@pytest.mark.asyncio
async def test_reopening_a_book_uses_its_own_selection_and_common_version(tmp_path):
    first, second = Remote(), Remote()
    a = Student(tmp_path, first)
    a.sync = CourseSync(a.store, asyncio.Lock(), lambda address, token: {'club/first': first, 'club/second': second}[address])
    a.set_notes([note('one', '读书笔记', '原稿'), note('private', '自己的草稿', '个人')])
    await a.call('connect', repository='club/first', token='fake')
    await a.apply(await a.call('preview', selected=['one']), 'push')
    status = await a.call('connect', repository='club/second', token='fake')
    assert status['selected'] == [] and not second.notes
    # Someone deleted the note while the reader had another notebook open.
    first.notes.clear()
    first.head = 'peer-removed'
    status = await a.call('connect', repository='club/first', token='fake')
    assert status['selected'] == ['one']
    p = await a.call('preview')
    row = next(n for n in p['notes'] if n['id'] == 'one')
    assert row['changes'][0]['status'] == 'remote'
    await a.apply(p, 'pull')
    assert [n['id'] for n in a.notes()] == ['private']
