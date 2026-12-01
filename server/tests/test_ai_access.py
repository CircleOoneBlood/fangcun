import copy
from io import BytesIO
from zipfile import ZipFile
import hashlib
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile

import pytest
from starlette.testclient import TestClient
from fangcun_server.ai_access import access_info
from fangcun_server.cli_core import service
from fangcun_server.cli_spec import catalog
from fangcun_server.main import create_app
from fangcun_server.storage import WorkspaceStore

PROJECT = Path(__file__).resolve().parents[2]
CLI = PROJECT / 'scripts/fangcun'


def cli(*args, env=None):
    result = subprocess.run([sys.executable, str(CLI), *map(str,args)], cwd=tempfile.gettempdir(), capture_output=True, text=True, encoding='utf-8',
                            timeout=40, env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1','PYTHONIOENCODING':'utf-8',**(env or {})})
    return result, json.loads(result.stdout)


@pytest.fixture
def notes(tmp_path):
    registry = tmp_path/'registry'
    store = WorkspaceStore(registry, PROJECT/'web/public')
    workspace = store.create('CLI 测试', str(tmp_path/'notes'))
    workspace['notes'] = [{'id':'note-ai','title':'测试笔记','pages':[{'id':'page-ai','title':'原始标题','blocks':[
        {'id':'text-ai','type':'markdown','source':'原文 $x^2$','col':0,'row':0,'w':24,'h':8},
        {'id':'python-ai','type':'code','source':'raise RuntimeError("不可自动执行")','col':0,'row':9,'w':24,'h':8},
    ]}, {'id':'page-other','title':'另一页','blocks':[]}]}]
    saved = store.save(workspace['id'], workspace['revision'], workspace)
    return store, saved, registry/'.registry.json'


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0)); return sock.getsockname()[1]


def test_cli_reference_and_validation_are_machine_readable():
    result, output = cli('--help-json')
    assert result.returncode == 0 and output == catalog()
    result, output = cli('index','--limit','0')
    assert result.returncode == 2 and output['code'] == 'usage'
    result, output = cli('read','--workspace','missing')
    assert result.returncode == 2 and '--note' in output['error']


def test_read_index_check_preserve_disk_and_handle_stale_plan(notes, tmp_path):
    store, workspace, registry = notes
    path = Path(workspace['root'])/'测试笔记.note/note.json'
    initial = path.read_bytes()
    result, output = cli('--registry',registry,'index','原文')
    assert result.returncode == 0 and output['total'] == 1 and output['matches'][0]['pageId']=='page-ai'
    assert output['matches'][0]['blockMatches'][0]['blockId'] == 'text-ai'
    result, snap = cli('--registry',registry,'read','--workspace',workspace['id'],'--note','note-ai','--page','1')
    assert result.returncode == 0 and snap['selectedPageId']=='page-ai'
    assert snap['scope'] == 'page' and len(snap['note']['pages']) == 1
    assert snap['note']['pages'][0]['blocks'][1]['source'].startswith('raise RuntimeError')
    result, block = cli('--registry',registry,'read','--workspace',workspace['id'],'--note','note-ai',
                        '--page','page-ai','--block','text-ai')
    assert result.returncode == 0 and block['scope'] == 'block'
    assert [item['id'] for item in block['note']['pages'][0]['blocks']] == ['text-ai']
    plan=snap['plan'];plan['operations']=[{'op':'append-block','pageId':'page-ai','block':{'type':'markdown','source':'新增 $$E=mc^2$$'}}]
    plan_path=tmp_path/'plan.json';plan_path.write_text(json.dumps(plan))
    result, check=cli('--registry',registry,'check',plan_path,'--diff')
    assert result.returncode==0 and check['valid'] and path.read_bytes()==initial
    assert check['changes'][0]['blocks'][0]['action'] == 'added'
    plan['baseSha256']='stale';plan_path.write_text(json.dumps(plan))
    result, error=cli('--registry',registry,'apply',plan_path)
    assert result.returncode==1 and '已被修改' in error['error'] and path.read_bytes()==initial
    # --out cannot overwrite a source document, an existing plan, or a user file.
    result, error=cli('--registry',registry,'read','--workspace',workspace['id'],'--note','note-ai','--out',path)
    assert result.returncode==1 and path.read_bytes()==initial


def test_apply_starts_owned_service_and_rejects_replay(notes,tmp_path):
    store, workspace, registry = notes
    _, snap=cli('--registry',registry,'read','--workspace',workspace['id'],'--note','note-ai')
    plan=snap['plan'];plan['operations']=[{'op':'append-block','pageId':'page-ai','block':{'type':'markdown','source':'已经保存的 AI 内容'}},{'op':'set-page-title','pageId':'page-ai','title':'整理后的标题'}]
    plan_path=tmp_path/'plan.json';plan_path.write_text(json.dumps(plan));port=free_port()
    result, saved=cli('--registry',registry,'--port',port,'apply',plan_path)
    assert result.returncode==0, (result.stdout,result.stderr)
    assert saved['saved'] is True
    result, after=cli('--registry',registry,'read','--workspace',workspace['id'],'--note','note-ai')
    assert after['note']['pages'][0]['title']=='整理后的标题'
    assert after['note']['pages'][0]['blocks'][-1]['source']=='已经保存的 AI 内容'
    assert after['note']['pages'][0]['blocks'][1]['source'].startswith('raise RuntimeError')
    assert not (registry.parent/'.kernels').exists()
    result,error=cli('--registry',registry,'apply',plan_path)
    assert result.returncode==1 and '已被修改' in error['error']
    with socket.socket() as sock:assert sock.connect_ex(('127.0.0.1',port))!=0


def test_apply_reuses_and_leaves_existing_service_running(notes,tmp_path):
    store, workspace, registry=notes;port=free_port()
    _,snap=cli('--registry',registry,'read','--workspace',workspace['id'],'--note','note-ai')
    plan=snap['plan'];plan['operations']=[{'op':'set-page-title','pageId':'page-ai','title':'复用服务'}]
    plan_path=tmp_path/'plan.json';plan_path.write_text(json.dumps(plan))
    with service(registry,PROJECT,[port]) as rpc:
        result,saved=cli('--registry',registry,'--port',port,'apply',plan_path)
        assert result.returncode==0 and saved['saved'],result.stdout
        assert rpc('workspace.list')['workspaces'][0]['notes'][0]['pages'][0]['title']=='复用服务'


def test_locked_blocks_are_not_modified(notes,tmp_path):
    store,workspace,registry=notes
    workspace['notes'][0]['pages'][0]['blocks'][0]['locked']=True
    store.save(workspace['id'],workspace['revision'],workspace)
    _,snap=cli('--registry',registry,'read','--workspace',workspace['id'],'--note','note-ai')
    plan=snap['plan'];plan['operations']=[{'op':'update-block','pageId':'page-ai','blockId':'text-ai','source':'覆盖'}]
    path=tmp_path/'plan.json';path.write_text(json.dumps(plan))
    result,error=cli('--registry',registry,'check',path)
    assert result.returncode==1 and '未锁定' in error['error']


def test_ai_bundles_download_and_register_cli_without_overwrite(tmp_path, monkeypatch):
    monkeypatch.setattr(Path, 'home', lambda: tmp_path)
    monkeypatch.setattr('fangcun_server.ai_access.shutil.which', lambda _: None)
    monkeypatch.setenv('FANGCUN_SKILLS_DIR', str(tmp_path/'missing-skills'))
    app = create_app(tmp_path/'registry', PROJECT, 8784)
    with TestClient(app) as client:
        assert client.get('/api/ai/download/fangcun-format').status_code == 403
        assert client.get('/api/session', headers={'origin':'https://untrusted.test'}).status_code == 403
        client.get('/api/session')
        assert client.get('/api/ai/download/unknown').status_code == 404
        guide = client.get('/api/ai/download/fangcun')
        assert guide.status_code == 200
        with ZipFile(BytesIO(guide.content)) as package:
            assert 'fangcun/references/cli.md' in package.namelist()
        archive = client.get('/api/ai/download/fangcun-format')
        assert archive.status_code == 200
        with ZipFile(BytesIO(archive.content)) as package:
            assert set(package.namelist()) == {
                'fangcun-format/SKILL.md', 'fangcun-format/agents/openai.yaml',
                'fangcun-format/references/formatting.md', 'fangcun-format/references/editing.md',
            }
        plan_archive = client.get('/api/ai/download/fangcun-plan')
        assert plan_archive.status_code == 200
        with ZipFile(BytesIO(plan_archive.content)) as package:
            assert set(package.namelist()) == {
                'fangcun-plan/SKILL.md', 'fangcun-plan/agents/openai.yaml',
                'fangcun-plan/references/execution.md',
            }
        cli_package = client.get('/api/ai/download/cli')
        if os.name == 'nt':
            assert cli_package.status_code == 404
            with client.websocket_connect('/api/ws',headers={'origin':'http://127.0.0.1:4174'}) as ws:
                ws.send_json({'id':'ai','type':'ai.info'})
                info = ws.receive_json()['payload']['cli']
                assert info['available'] and info['installed'] and not info['canInstall']
                assert Path(info['path']) == PROJECT / 'scripts/fangcun.cmd'
            return
        target = tmp_path/'other-bin'
        script = tmp_path/'install.sh'
        script.write_bytes(cli_package.content)
        result = subprocess.run(['sh', str(script), '--bin-dir', str(target)], capture_output=True, check=True)
        assert Path(json.loads(result.stdout)['path']).resolve() == CLI.resolve()
        with client.websocket_connect('/api/ws',headers={'origin':'http://127.0.0.1:4174'}) as ws:
            before = copy.deepcopy(app.state.storage.registry)
            ws.send_json({'id':'ai','type':'ai.info','payload':{'path':'/unrelated-file'}})
            data = ws.receive_json()['payload']
            assert [skill['name'] for skill in data['skills']] == ['fangcun', 'fangcun-format', 'fangcun-plan']
            assert all(skill['available'] and not skill['installed'] for skill in data['skills'])
            assert data['reference']['commands'][0]['arguments'] == catalog()['commands'][0]['arguments']
            assert '--registry' in data['cli']['prefix'] and '--port 8784' in data['cli']['prefix']
            ws.send_json({'id':'install','type':'ai.install-cli'})
            assert ws.receive_json()['payload']['cli']['installed']
            installed = tmp_path/'.local/bin/fangcun'
            assert installed.resolve() == CLI.resolve()
            installed.unlink()
            installed.write_text('existing command')
            ws.send_json({'id':'conflict','type':'ai.install-cli'})
            assert ws.receive_json()['type'] == 'error'
            assert installed.read_text() == 'existing command'
            assert app.state.storage.registry == before
