import copy
import json
from pathlib import Path
import pytest
from fangcun_server.storage import WorkspaceStore, Conflict, StorageError, encode, atomic_write

@pytest.fixture
def store(tmp_path):
    public=tmp_path/'public'; (public/'assets').mkdir(parents=True)
    (public/'assets'/'tiny.png').write_bytes(b'png-example')
    return WorkspaceStore(tmp_path/'workspaces',public)

def note(title='笔记',image=False):
    return {'id':'note-a','title':title,'path':'课程/笔记.note','pages':[{'id':'page-a','title':'第一页','blocks':[{'id':'block-a','type':'image' if image else 'markdown','col':0,'row':0,'w':24,'h':12,'source':'/assets/tiny.png' if image else '中文 $x^2$'}]}]}

def save(store,w,notes):
    return store.save(w['id'],w['revision'],{**w,'notes':notes})

def test_roundtrip_layout_assets_and_rename(store):
    w=store.create('测试'); w=save(store,w,[note(image=True)])
    assert w['notes'][0]['path'] == '课程/笔记.note'
    root=Path(w['root']); disk=json.loads((root/'课程/笔记.note/note.json').read_text(encoding='utf-8'))
    assert disk['pages'][0]['layout'][0]['w']==24
    assert 'col' not in disk['pages'][0]['blocks']['block-a']
    assert disk['pages'][0]['blocks']['block-a']['source'].startswith('assets/')
    (root/'课程/笔记.note/attached.txt').write_text('preserve')
    renamed=copy.deepcopy(w['notes']); renamed[0]['title']='改名'; renamed[0]['path']='子目录/改名.note'
    w=save(store,w,renamed)
    assert not (root/'课程/笔记.note').exists()
    assert (root/'子目录/改名.note/note.json').exists()
    assert (root/'子目录/改名.note/attached.txt').read_text(encoding='utf-8')=='preserve'
    assert '/api/assets/' in w['notes'][0]['pages'][0]['blocks'][0]['source']

def test_deleted_image_note_can_be_undone(store):
    w=save(store,store.create('测试'),[note(image=True)]); before=copy.deepcopy(w['notes'])
    w=save(store,w,[]); assert w['notes']==[]
    assert list((Path(w['root'])/'.workspace/trash').rglob('note.json'))
    w=save(store,w,before); assert len(w['notes'])==1
    assert list((Path(w['root'])/'课程/笔记.note/assets').glob('*.png'))

def test_stale_revision_and_external_edit_never_overwrite(store):
    w=save(store,store.create('测试'),[note()]); stale=w['revision']
    changed=copy.deepcopy(w['notes']);changed[0]['title']='新标题';new=save(store,w,changed)
    with pytest.raises(Conflict): store.save(w['id'],stale,w)
    path=Path(new['root'])/'课程/新标题.note/note.json'; path.write_text(path.read_text(encoding='utf-8').replace('中文','外部编辑'),encoding='utf-8')
    with pytest.raises(Conflict): save(store,new,new['notes'])
    assert '外部编辑' in path.read_text(encoding='utf-8')

def test_name_collision_and_path_escape(store):
    w=save(store,store.create('测试'),[note()]); another=note();another['id']='note-b'
    with pytest.raises(StorageError):save(store,w,[*w['notes'],another])
    bad=note();bad['path']='../../outside/a.note'
    with pytest.raises(StorageError):save(store,w,[bad])
    bad=note();bad['id']='../outside'
    with pytest.raises(StorageError):save(store,w,[bad])

def test_crash_journal_restores_previous_files(store):
    w=save(store,store.create('测试'),[note()]);root=Path(w['root']);path=root/'课程/笔记.note/note.json'; original=path.read_bytes()
    import base64
    atomic_write(root/'.workspace/transaction.json',encode([{'path':path.relative_to(root).as_posix(),'before':base64.b64encode(original).decode()}]))
    path.write_text('broken')
    store.recover(root);assert path.read_bytes()==original

def test_legacy_migration_backups_and_idempotence(store):
    legacy={'activeId':'legacy','workspaces':[{'id':'legacy','name':'原工作区','notes':[note(image=True)]}]}
    result=store.import_legacy(legacy)
    assert json.loads(Path(result['backup']).read_text(encoding='utf-8'))==legacy
    assert result['migration']=={'workspaces':1,'notes':1,'pages':1,'images':1}
    assert len(store.import_legacy(legacy)['workspaces'])==1


def test_display_asset_survives_disk_roundtrip(store):
    (store.public_dir/'assets/display.png').write_bytes(b'cropped-image')
    image_note=note(image=True)
    image_note['pages'][0]['blocks'][0]['displaySource']='/assets/display.png'
    w=save(store,store.create('裁切预览'),[image_note])
    block=w['notes'][0]['pages'][0]['blocks'][0]
    assert block['source']!=block['displaySource']
    assert block['displaySource'].startswith('/api/assets/')
    folder=store.note_dir(w['id'],'note-a')
    assert (folder/'assets'/block['displaySource'].split('/')[-1]).read_bytes()==b'cropped-image'
    saved=save(store,w,w['notes'])
    assert saved['notes'][0]['pages'][0]['blocks'][0]['displaySource']==block['displaySource']
