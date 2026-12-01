import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import time
from urllib.request import urlopen
import pytest
from starlette.testclient import TestClient
from fangcun_server.main import create_app

ROOT=Path(__file__).resolve().parents[2]

def test_desktop_can_identify_the_existing_service(tmp_path):
    with TestClient(create_app(tmp_path/'data',ROOT)) as client:
        health=client.get('/api/health').json()
        assert health['app']=='fangcun'
        assert health['courseSyncVersion']==1
        assert health['githubAccountVersion']==1
        assert health['sharedBookVersion']==1
        assert health['dataDir']==str(tmp_path/'data')
        assert health['projectRoot']==str(ROOT)

@pytest.mark.skipif(sys.platform!='linux',reason='Linux desktop parent-watch test')
def test_service_exits_when_its_desktop_parent_exits(tmp_path):
    with socket.socket() as listener:
        listener.bind(('127.0.0.1',0));port=listener.getsockname()[1]
    launcher='''import os,subprocess,sys
child=subprocess.Popen([sys.executable,'-m','fangcun_server.main',*sys.argv[1:],'--parent-pid',str(os.getpid())],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
print(child.pid,flush=True)
sys.stdin.read()
'''
    parent=subprocess.Popen([sys.executable,'-c',launcher,'--project-root',str(ROOT),'--data-dir',str(tmp_path/'data'),'--port',str(port)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,start_new_session=True)
    child_id=int(parent.stdout.readline())
    try:
        ready=False
        for _ in range(100):
            try:
                with urlopen(f'http://127.0.0.1:{port}/api/health',timeout=.2) as response:ready=json.load(response)['ok']
                break
            except OSError:time.sleep(.05)
        assert ready,'child service failed to start'
        parent.terminate();parent.wait(timeout=2)
        exited=False
        for _ in range(100):
            stat=Path(f'/proc/{child_id}/stat')
            if not stat.exists() or stat.read_text().split(') ')[1].startswith('Z'):
                exited=True;break
            time.sleep(.05)
        assert exited,'service remained after its desktop parent exited'
    finally:
        if parent.poll() is None:parent.terminate();parent.wait(timeout=2)
        try:os.killpg(parent.pid,signal.SIGTERM)
        except ProcessLookupError:pass

def test_service_closes_cleanly_when_desktop_pipe_closes(tmp_path):
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        port = listener.getsockname()[1]
    with subprocess.Popen(
        [sys.executable, '-m', 'fangcun_server.main', '--project-root', str(ROOT),
         '--data-dir', str(tmp_path / 'data'), '--port', str(port), '--watch-stdin'],
        stdin=subprocess.PIPE,
    ) as child:
        try:
            deadline = time.monotonic() + 20
            while True:
                assert child.poll() is None, 'service exited before its desktop'
                try:
                    with urlopen(f'http://127.0.0.1:{port}/api/health', timeout=.3) as response:
                        assert json.load(response)['ok']
                    break
                except OSError:
                    if time.monotonic() > deadline:
                        raise
                    time.sleep(.1)
            child.stdin.close()
            assert child.wait(timeout=10) == 0
        finally:
            if child.poll() is None:
                child.kill()
