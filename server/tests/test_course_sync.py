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
    with pytest.raises(Conflict, match='GitHub 已收到'):
        await a.apply(p, 'push')
    remote.on_push = None
    assert a.notes()[0]['pages'][0]['blocks'][0]['source'] == 'concurrent draft'
    assert remote.notes['shared']['pages'][0]['blocks'][0]['source'] == 'second'
    a.sync = CourseSync(a.store, asyncio.Lock(), lambda *args: remote)
    status = await a.call('status')
    assert status == {'selected': ['shared'], 'authenticated': False, 'repository': 'school/class'}
    p = await a.call('preview')
    with pytest.raises(StorageError, match='令牌'):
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
    assert by_id['public']['path'] == '课程共享/同名.note' and by_id['private']['path'] == '同名.note'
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
