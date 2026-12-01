import copy
import json
from pathlib import Path
import pytest
from starlette.testclient import TestClient
from fangcun_server.main import create_app, prepare_data_dir
from fangcun_server.storage import WorkspaceStore, StorageError

def test_external_rename_move_identity_assets_and_restart(tmp_path):
    registry=tmp_path/'application-state'
    store=WorkspaceStore(registry,tmp_path/'public')
    root=tmp_path/'Research'/'Mechanics'
    ws=store.create('Mechanics',root)
    ws=store.save(ws['id'],ws['revision'],{**ws,'notes':[{'id':'a','title':'Lesson','pages':[{'id':'p','title':'Page','blocks':[]}]}]})
    (root/'Lesson.note/attachment.txt').write_text('keep attachment')
    revision=ws['revision']
    root.rename(root.with_name('Dynamics'))
    renamed=store.list()['workspaces'][0]
    assert renamed['id']==ws['id'] and renamed['name']=='Dynamics'
    assert renamed['revision']==revision
    # A draft made before the external rename still saves at the new location.
    saved=store.save(ws['id'],revision,ws)
    assert saved['name']=='Dynamics' and not root.exists()
    moved=store.relocate(ws['id'],'Experiment')
    assert moved['id']==ws['id'] and moved['name']=='Experiment'
    parent=tmp_path/'elsewhere';parent.mkdir()
    moved=store.relocate(ws['id'],parent=parent)
    assert (Path(moved['root'])/'Lesson.note/attachment.txt').read_text()=='keep attachment'
    reopened=WorkspaceStore(registry,tmp_path/'public').list()['workspaces'][0]
    assert reopened['root']==str(parent/'Experiment') and reopened['id']==ws['id']
    assert not (registry/'Mechanics').exists()

def test_missing_workspace_can_reconnect_without_blocking_others(tmp_path):
    store=WorkspaceStore(tmp_path/'registry',tmp_path/'public')
    a=store.create('A',tmp_path/'one'/'A');b=store.create('B',tmp_path/'two'/'B')
    target=tmp_path/'another-parent'/'Renamed';target.parent.mkdir()
    Path(a['root']).rename(target)
    listing=store.list()
    assert [w['id'] for w in listing['workspaces']]==[b['id']]
    assert listing['missingWorkspaces'][0]['id']==a['id']
    linked=store.open(target)
    assert linked['id']==a['id'] and linked['name']=='Renamed'
    assert not store.list()['missingWorkspaces']
    assert len(store.registry['workspaces'])==2

def test_name_collision_invalid_names_and_nested_destination_preserve_files(tmp_path):
    store=WorkspaceStore(tmp_path/'registry',tmp_path/'public')
    w=store.create('A',tmp_path/'A');occupied=tmp_path/'B';occupied.mkdir()
    marker=occupied/'untouched';marker.write_text('safe')
    for name in ['B','../escape','','.internal']:
        with pytest.raises(StorageError):store.relocate(w['id'],name)
    with pytest.raises(StorageError):store.relocate(w['id'],parent=Path(w['root']))
    with pytest.raises(StorageError):store.create('Child',Path(w['root'])/'Child')
    assert marker.read_text()=='safe' and Path(w['root']).is_dir()

def test_registry_upgrade_does_not_move_notes(tmp_path,monkeypatch):
    monkeypatch.setenv('XDG_DATA_HOME',str(tmp_path/'user-data'))
    monkeypatch.setenv('LOCALAPPDATA',str(tmp_path/'user-data'))
    monkeypatch.delenv('FANGCUN_DATA_DIR',raising=False)
    project=tmp_path/'project';store=WorkspaceStore(project/'workspaces',tmp_path/'public');w=store.create('Legacy')
    target=tmp_path/'user-data'/'fangcun'
    prepare_data_dir(project,target)
    moved_index=WorkspaceStore(target,tmp_path/'public')
    assert moved_index.list()['workspaces'][0]['root']==w['root']
    assert Path(w['root']).is_dir()
    assert (project/'workspaces/.registry.json').is_file()

def test_api_external_workspaces_and_installed_packages(tmp_path):
    app=create_app(tmp_path/'registry',Path(__file__).resolve().parents[2])
    with TestClient(app) as client:
        client.get('/api/session')
        with client.websocket_connect('/api/ws',headers={'origin':'http://127.0.0.1:4174'}) as ws:
            counter=0
            def rpc(kind,payload={}):
                nonlocal counter
                counter+=1;key=str(counter);ws.send_json({'id':key,'type':kind,'payload':payload})
                while True:
                    result=ws.receive_json()
                    if result.get('id')==key:
                        assert result['type']=='result',result
                        return result['payload']
            w=rpc('workspace.create',{'name':'Research','root':str(tmp_path/'outside'/'Research')})
            renamed=rpc('workspace.relocate',{'id':w['id'],'name':'Lab'})
            assert renamed['name']=='Lab'
            assert rpc('workspace.activate',{'id':w['id']})['root']==renamed['root']
            packages=rpc('python.packages')
            assert any(p['name'].lower()=='ipykernel' for p in packages['packages'])
