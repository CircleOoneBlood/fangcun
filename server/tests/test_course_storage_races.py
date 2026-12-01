"""A prepared sync can wait on GitHub while notebooks or their attachments change."""
from copy import deepcopy
from pathlib import Path

import pytest

from fangcun_server.storage import Conflict, WorkspaceStore, atomic_write, encode


@pytest.fixture
def saved(tmp_path):
    store = WorkspaceStore(tmp_path / 'data', tmp_path / 'public')
    ws = store.create('课程')
    note = {'id':'a', 'title':'Old', 'pages':[{'id':'p', 'title':'第一课', 'blocks':[]}]}
    ws = store.save(ws['id'], ws['revision'], {**ws, 'notes':[note]})
    return store, ws, store.note_dir(ws['id'], 'a')


def plan(store, ws, rename=True):
    updated = deepcopy(ws)
    if rename:
        updated['notes'][0]['title'] = 'New'
    else:
        updated['notes'] = []
    return store.prepare_save(ws['id'], ws['revision'], updated, supplied_assets={})


@pytest.mark.parametrize('rename', [True, False], ids=['rename', 'delete'])
@pytest.mark.parametrize('change', ['edit', 'add', 'remove'])
def test_changes_to_untracked_attachments_during_network_wait_abort(saved, rename, change):
    store, ws, old = saved
    old_file = old / 'experiment.txt'
    old_file.write_bytes(b'first value')
    prepared = plan(store, ws, rename)
    if change == 'edit':
        old_file.write_bytes(b'latest value')
    elif change == 'add':
        (old / 'new result.txt').write_bytes(b'new result')
    else:
        old_file.unlink()
    with pytest.raises(Conflict, match='附件已改变'):
        store.commit_save(prepared)
    assert (old / 'note.json').is_file() and not old.with_name('New.note').exists()
    if change == 'edit':
        assert old_file.read_bytes() == b'latest value'
    elif change == 'add':
        assert (old / 'new result.txt').read_bytes() == b'new result'
    else:
        assert not old_file.exists()
    assert not (Path(ws['root']) / '.workspace/trash').exists()


def test_move_into_nonempty_destination_never_overwrites_its_attachment(saved):
    store, ws, old = saved
    (old / 'lab.txt').write_bytes(b'old notebook')
    new = old.with_name('New.note')
    new.mkdir()
    (new / 'lab.txt').write_bytes(b'independent data')
    with pytest.raises(Conflict, match='目标笔记目录已有内容'):
        plan(store, ws)
    assert (new / 'lab.txt').read_bytes() == b'independent data'
    assert (old / 'lab.txt').read_bytes() == b'old notebook'


@pytest.mark.parametrize('was_empty', [False, True])
def test_destination_occupied_after_preview_is_rechecked(saved, was_empty):
    store, ws, old = saved
    destination = old.with_name('New.note')
    if was_empty:
        destination.mkdir()
    prepared = plan(store, ws)
    destination.mkdir(exist_ok=True)
    (destination / 'new.txt').write_bytes(b'created during push')
    with pytest.raises(Conflict, match='目标笔记目录'):
        store.commit_save(prepared)
    assert (destination / 'new.txt').read_bytes() == b'created during push'
    assert not (destination / 'note.json').exists() and (old / 'note.json').is_file()


def test_new_unselected_nested_note_survives_attempt_to_delete_legacy_parent(saved):
    store, ws, old = saved
    nested = old / 'Private.note'
    atomic_write(nested / 'note.json', encode({'version':1, 'id':'private', 'title':'Private', 'pages':[]}))
    ws = store.load(ws['id'])
    updated = {**ws, 'notes':[n for n in ws['notes'] if n['id'] == 'private']}
    with pytest.raises(Conflict, match='嵌套'):
        store.prepare_save(ws['id'], ws['revision'], updated, supplied_assets={})
    assert (nested / 'note.json').is_file() and (old / 'note.json').is_file()


def test_cleanup_after_commit_never_recursively_removes_new_or_rewritten_files(saved, monkeypatch):
    store, ws, old = saved
    (old / 'first.txt').write_bytes(b'first')
    (old / 'copied.txt').write_bytes(b'unchanged')
    prepared = plan(store, ws)
    commit = store._commit
    def concurrent_editor(root, writes):
        commit(root, writes)
        (old / 'first.txt').write_bytes(b'written during commit')
        extra = old / 'new results'
        extra.mkdir()
        (extra / 'sample.txt').write_bytes(b'new')
    monkeypatch.setattr(store, '_commit', concurrent_editor)
    store.commit_save(prepared)
    assert (old / 'first.txt').read_bytes() == b'written during commit'
    assert (old / 'new results/sample.txt').read_bytes() == b'new'
    assert not (old / 'copied.txt').exists()
    assert (old.with_name('New.note') / 'copied.txt').read_bytes() == b'unchanged'


def test_autosave_in_place_does_not_scan_private_attachments(saved, monkeypatch):
    store, ws, old = saved
    def unexpected(*_):
        pytest.fail('ordinary in-place autosave should not scan attachments')
    monkeypatch.setattr('fangcun_server.storage._capture_directory', unexpected)
    (old / 'large output').write_bytes(b'user data')
    ws['notes'][0]['pages'][0]['title'] = '编辑正文'
    store.save(ws['id'], ws['revision'], ws)
    assert (old / 'large output').read_bytes() == b'user data'

def test_partial_rename_rolls_back_new_directories_and_can_be_retried(saved, monkeypatch):
    store, ws, old = saved
    child = Path('attachments') / '实验' / 'result.txt'
    (old / child).parent.mkdir(parents=True)
    (old / child).write_bytes(b'important')
    prepared = plan(store, ws)
    new = old.with_name('New.note')
    write = atomic_write
    state = Path(ws['root']) / '.workspace/state.json'
    failed = False
    def fail_once(path, data):
        nonlocal failed
        if path == state and not failed:
            failed = True
            assert (new / child).exists()
            raise OSError('simulated disk error')
        write(path, data)
    monkeypatch.setattr('fangcun_server.storage.atomic_write', fail_once)
    with pytest.raises(OSError, match='simulated'):
        store.commit_save(prepared)
    assert not new.exists() and (old / child).read_bytes() == b'important'
    assert not (Path(ws['root']) / '.workspace/transaction.json').exists()
    store.commit_save(plan(store, ws))
    assert (new / child).read_bytes() == b'important' and not old.exists()
