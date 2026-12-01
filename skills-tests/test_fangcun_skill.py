import copy
import importlib.util
from pathlib import Path
import socket
import sys

import pytest

PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT / 'server/src'))
from fangcun_server.storage import WorkspaceStore

SPEC = importlib.util.spec_from_file_location('fangcun_skill', Path(__file__).resolve().parents[1] / 'skills/fangcun/scripts/fangcun.py')
skill = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(skill)


@pytest.fixture
def setup(tmp_path):
    registry = tmp_path / 'application-data/.registry.json'
    store = WorkspaceStore(registry.parent, PROJECT / 'web/public')
    ws = store.create('独立工作区', tmp_path / 'other-project/独立工作区', 'qa-workspace')
    ws['notes'] = [
        {'id': 'note-a', 'title': '动力学', 'path': '课程/动力学.note', 'pages': [
            {'id': 'page-a', 'title': '稳球', 'custom': 'keep', 'blocks': [
                {'id': 'text-a', 'type': 'markdown', 'source': '已有推导 $x_1$，不能删除。', 'col': 0, 'row': 0, 'w': 24, 'h': 8, 'custom': 'keep'},
                {'id': 'code-a', 'type': 'code', 'source': 'value = 42', 'col': 0, 'row': 10, 'w': 24, 'h': 8},
            ]},
            {'id': 'page-b', 'title': '参数表', 'blocks': []},
        ]},
        {'id': 'note-b', 'title': '动力学', 'path': '备课/动力学.note', 'pages': [
            {'id': 'page-other', 'title': '另一份推导', 'blocks': []}
        ]},
    ]
    saved = store.save(ws['id'], ws['revision'], ws)
    return registry, store, saved


def plan_for(setup, operations):
    registry, _, ws = setup
    snapshot = skill.snapshot(registry, ws['id'], 'note-a', '1')
    plan = snapshot['plan']; plan['operations'] = operations
    return plan


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def test_index_is_read_only_and_searches_outside_application(setup):
    registry, _, ws = setup
    before = {p: p.read_bytes() for p in registry.parent.parent.rglob('*') if p.is_file()}
    result = skill.index(registry, '稳球')
    assert len(result['matches']) == 1
    assert result['matches'][0]['pageId'] == 'page-a'
    assert result['matches'][0]['pageIndex'] == 1
    assert result['workspaces'][0]['root'] == ws['root']
    assert all(p.read_bytes() == content for p, content in before.items())
    assert not (Path(ws['root']) / '.workspace/skill-backups').exists()


def test_ambiguity_page_index_and_hidden_backups(setup):
    registry, _, ws = setup
    with pytest.raises(skill.SkillError, match='唯一定位'):
        skill.snapshot(registry, ws['id'], '动力学')
    result = skill.snapshot(registry, ws['id'], 'note-a', '2')
    assert result['selectedPageId'] == 'page-b'
    hidden = Path(ws['root']) / '.workspace/skill-backups/old.note'
    hidden.mkdir(parents=True)
    (hidden / 'note.json').write_text('invalid fixture')
    assert not skill.index(registry)['errors']


def test_rename_follows_identity_without_rewriting_registry(setup):
    registry, _, ws = setup
    before = registry.read_bytes()
    root = Path(ws['root']); renamed = root.with_name('已重命名'); root.rename(renamed)
    result = skill.workspaces(registry)[0]
    assert result['available'] and result['root'] == str(renamed)
    assert registry.read_bytes() == before
    renamed.rename(renamed.parent.parent / 'moved-elsewhere')
    assert not skill.workspaces(registry)[0]['available']
    assert not root.exists()


def test_update_keeps_metadata_and_reflows_lower_blocks(setup):
    plan = plan_for(setup, [{'op':'update-block', 'pageId':'page-a', 'blockId':'text-a', 'source':r'$$\frac{x_1}{2}=3$$', 'h':12}])
    _, _, updated = skill.check_plan(setup[0], plan)
    page = updated['pages'][0]
    assert page['custom'] == 'keep'
    assert page['blocks'][0]['custom'] == 'keep'
    assert page['blocks'][1]['source'] == 'value = 42'
    assert page['blocks'][1]['row'] == 14


def test_stale_plan_and_unsafe_operations_are_rejected(setup):
    plan = plan_for(setup, [{'op':'append-block','pageId':'page-b','block':{'source':'新资料'}}])
    path = Path(plan['workspaceRoot']) / plan['notePath']
    path.write_bytes(path.read_bytes() + b'\n')
    with pytest.raises(skill.SkillError, match='已被修改'):
        skill.check_plan(setup[0], plan)
    fresh = plan_for(setup, [{'op':'delete-note'}])
    with pytest.raises(skill.SkillError, match='不支持'):
        skill.check_plan(setup[0], fresh)


def test_locked_blocks_and_invalid_geometry_are_rejected(setup):
    note = skill.snapshot(setup[0], setup[2]['id'], 'note-a')['note']
    note['pages'][0]['blocks'][1]['locked'] = True
    with pytest.raises(skill.SkillError, match='锁定'):
        skill.edit_note(note, [{'op':'update-block','pageId':'page-a','blockId':'text-a','source':'修改', 'h':20}])
    with pytest.raises(skill.SkillError, match='布局|网格'):
        skill.edit_note(note, [{'op':'append-block','pageId':'page-b','block':{'source':'正文','h':float('nan')}}])


def test_comparison_cell_preserves_original_and_parallel_column(setup):
    note = skill.snapshot(setup[0], setup[2]['id'], 'note-a')['note']
    page = note['pages'][0]
    page['blocks'][0]['w'] = 12
    parallel = {'id':'parallel', 'type':'markdown', 'source':'右列保持原样', 'col':12, 'row':0, 'w':12, 'h':8}
    page['blocks'].append(parallel)
    original = copy.deepcopy(page['blocks'][0])
    result = skill.edit_note(note, [{'op':'insert-after-block','pageId':'page-a','afterBlockId':'text-a','block':{'source':'整理后的推导 $x_1=2$', 'h':10}}])
    blocks = result['pages'][0]['blocks']
    assert blocks[0] == original
    assert next(b for b in blocks if b['id'] == 'parallel') == parallel
    assert blocks[1]['source'] == '整理后的推导 $x_1=2$'
    assert blocks[1]['type'] == 'markdown'
    assert (blocks[1]['col'], blocks[1]['w'], blocks[1]['row']) == (0, 12, 10)
    assert next(b for b in blocks if b['id'] == 'code-a')['row'] == 22
    assert note['pages'][0]['blocks'][1]['row'] == 10


def test_comparison_insertion_respects_locked_lower_cell(setup):
    note = skill.snapshot(setup[0], setup[2]['id'], 'note-a')['note']
    note['pages'][0]['blocks'][1]['locked'] = True
    with pytest.raises(skill.SkillError, match='锁定 Cell'):
        skill.edit_note(note, [{'op':'insert-after-block','pageId':'page-a','afterBlockId':'text-a','block':{'source':'对照版'}}])
    assert note['pages'][0]['blocks'][0]['source'] == '已有推导 $x_1$，不能删除。'


def test_apply_through_real_service_preserves_content_and_stops_owned_backend(setup):
    registry, store, ws = setup
    source = '完整资料\n\n$$\n\\frac{x_1}{2} = 3\n$$\n\n| 变量 | 说明 |\n|---|---|\n| $x_1$ | a \\| b |'
    plan = plan_for(setup, [{'op':'append-block','pageId':'page-b','block':{'source':source}}])
    root = Path(plan['workspaceRoot'])
    files_before = {str(p.relative_to(root)) for p in root.rglob('*') if p.is_file()}
    other_note = copy.deepcopy(next(n for n in store.load(ws['id'])['notes'] if n['id'] == 'note-b'))
    port = free_port()
    result = skill.apply_plan(registry, PROJECT, [port], plan)
    assert result['saved']
    assert 'backup' not in result
    assert {str(p.relative_to(root)) for p in root.rglob('*') if p.is_file()} == files_before
    assert not (root / '.workspace/skill-backups').exists()
    saved = store.load(ws['id'])
    note = next(n for n in saved['notes'] if n['id'] == 'note-a')
    assert note['pages'][1]['blocks'][0]['source'] == source
    assert note['pages'][0]['blocks'][0]['source'] == '已有推导 $x_1$，不能删除。'
    assert next(n for n in saved['notes'] if n['id'] == other_note['id']) == other_note
    with pytest.raises(OSError):
        skill.http_get(f'http://127.0.0.1:{port}/api/health')
    with pytest.raises(skill.SkillError, match='已被修改'):
        skill.apply_plan(registry, PROJECT, [port], plan)


def test_reuses_service_without_stopping_it(setup):
    registry, _, ws = setup
    port = free_port()
    plan = plan_for(setup, [{'op':'append-page','title':'守恒定律','blocks':[{'source':'$E=mc^2$'}]}])
    with skill.service(registry, PROJECT, [port]) as rpc:
        result = skill.apply_plan(registry, PROJECT, [port], plan)
        assert result['saved']
        assert rpc('workspace.list')['workspaces'][0]['id'] == ws['id']
        assert skill.http_get(f'http://127.0.0.1:{port}/api/health')['ok']


def test_comparison_cell_round_trip_keeps_both_versions_without_backup(setup):
    registry, store, ws = setup
    original = copy.deepcopy(next(n for n in ws['notes'] if n['id'] == 'note-a')['pages'][0]['blocks'][0])
    plan = plan_for(setup, [{'op':'insert-after-block','pageId':'page-a','afterBlockId':'text-a','block':{'source':'保留说明，整理公式：\n\n$$\nx_1 = 2\n$$'}}])
    result = skill.apply_plan(registry, PROJECT, [free_port()], plan)
    assert result['saved']
    note = next(n for n in store.load(ws['id'])['notes'] if n['id'] == 'note-a')
    blocks = note['pages'][0]['blocks']
    assert len(blocks) == 3
    assert blocks[0] == original
    assert blocks[1]['source'] == plan['operations'][0]['block']['source']
    assert blocks[1]['row'] > original['row'] + original['h']
    assert blocks[2]['source'] == 'value = 42'
    assert not (Path(ws['root']) / '.workspace/skill-backups').exists()
