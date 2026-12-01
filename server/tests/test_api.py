import copy
from pathlib import Path
import pytest
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from fangcun_server.main import create_app

ORIGIN = {'origin': 'http://127.0.0.1:4174'}

def rpc(ws, kind, payload=None):
    ws.send_json({'id':'request', 'type':kind, 'payload':payload or {}})
    while True:
        message=ws.receive_json()
        if message.get('id')=='request':
            return message

def test_authenticated_rpc_disk_assets_and_conflict(tmp_path):
    app=create_app(tmp_path/'data',Path(__file__).resolve().parents[2])
    with TestClient(app) as client:
        assert client.get('/api/session',headers={'origin':'https://example.com'}).status_code==403
        assert client.get('/api/session',headers={'sec-fetch-site':'cross-site'}).status_code==403
        assert client.get('/api/assets/ws/note/a.png').status_code==403
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect('/api/ws',headers=ORIGIN): pass
        assert client.get('/api/session',headers=ORIGIN).status_code==200
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect('/api/ws',headers={'origin':'https://example.com'}): pass
        with client.websocket_connect('/api/ws',headers=ORIGIN) as ws:
            w=rpc(ws,'workspace.create',{'name':'接口测试'})['payload']
            w['notes']=[{'id':'note-a','title':'笔记','pages':[{'id':'page-a','title':'第一页','blocks':[]}]}]
            saved=rpc(ws,'workspace.save',{'id':w['id'],'revision':w['revision'],'workspace':w})['payload']
            uploaded=client.post(f'/api/upload/{w["id"]}/note-a',content=b'local-image-bytes',headers={'content-type':'image/png',**ORIGIN})
            assert uploaded.status_code==200
            source=uploaded.json()['source']
            assert client.get(source).content==b'local-image-bytes'
            changed=copy.deepcopy(saved)
            changed['notes'][0]['pages'][0]['blocks']=[{'id':'image-a','type':'image','source':source,'col':0,'row':0,'w':12,'h':12}]
            saved=rpc(ws,'workspace.save',{'id':w['id'],'revision':saved['revision'],'workspace':changed})['payload']
            assert rpc(ws,'workspace.save',{'id':w['id'],'revision':w['revision'],'workspace':w})['error']['code']=='conflict'
            assert rpc(ws,'workspace.list')['payload']['workspaces'][0]['notes'][0]['pages'][0]['blocks'][0]['source']==source
    reopened=create_app(tmp_path/'data',Path(__file__).resolve().parents[2])
    assert reopened.state.storage.list()['workspaces'][0]['notes'][0]['id']=='note-a'
