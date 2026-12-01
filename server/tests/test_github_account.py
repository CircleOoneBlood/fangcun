import io
import os
from pathlib import Path
import subprocess
import threading

import pytest

from fangcun_server import github_account as accounts
from fangcun_server.github_account import GitHubAccount, cli_options
from fangcun_server.storage import StorageError


def test_discovery_and_cli_never_resolve_commands_from_the_workspace(tmp_path, monkeypatch):
    impostor = tmp_path / ('gh.exe' if os.name == 'nt' else 'gh')
    impostor.touch(mode=0o755)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv('PATH', str(tmp_path))
    monkeypatch.setenv('GH_TOKEN', 'ambient-ci-secret')
    assert accounts.gh_executable() != impostor
    options = cli_options(Path('/opt/GitHubCLI/gh'))
    assert options['cwd'] != tmp_path and str(tmp_path) not in options['env']['PATH']
    assert 'GH_TOKEN' not in options['env']
    assert options['stdin'] == subprocess.DEVNULL


def test_local_identity_checked_against_captured_token_and_list_pages_redacted(monkeypatch, tmp_path):
    tokens = iter([b'token-a\n', b'token-a\n', b'token-b\n'])
    def run(command, **kwargs):
        assert command[1:] == ['auth', 'token', '--hostname', 'github.com']
        assert kwargs['stdout'] == subprocess.PIPE and kwargs['stderr'] == subprocess.DEVNULL
        assert not any(value.startswith('token-') for value in command)
        return subprocess.CompletedProcess(command, 0, next(tokens))
    monkeypatch.setattr(subprocess, 'run', run)
    calls = []
    class API:
        def __init__(self, token):
            self.token = token
        def request(self, method, path, **kwargs):
            assert method == 'GET'
            calls.append(path)
            if path == '/user':
                return {'login': 'Alice' if self.token == 'token-a' else 'Bob'}
            assert self.token == 'token-a' and 'page=2&' in path and kwargs == {'with_headers': True}
            rows = [{'full_name': 'Org/Repo', 'private': True, 'permissions': {'push': True}},
                    {'full_name': 'Org/View', 'private': False, 'permissions': {'pull': True}}]
            return rows, {'Link': '<https://api.github.com/user/repos?page=3>; rel="next"'}
    account = GitHubAccount(tmp_path / 'fake-gh', api_factory=API)
    assert account.info() == {'available': True, 'login': 'Alice', 'profileUrl': 'https://github.com/Alice'}
    assert account.repositories(2) == {'repositories': [
        {'fullName': 'Org/Repo', 'private': True, 'canPush': True},
        {'fullName': 'Org/View', 'private': False, 'canPush': False}], 'hasMore': True}
    assert account.info()['login'] == 'Bob'
    assert calls.count('/user') == 2
    for value in (0, True, '1', 1.5):
        with pytest.raises(StorageError):
            account.repositories(value)


def test_missing_cli_and_logged_in_fast_path(monkeypatch):
    monkeypatch.setattr(accounts, 'gh_executable', lambda: None)
    account = GitHubAccount()
    assert account.info() == {'available': False, 'login': ''}
    with pytest.raises(StorageError, match='找不到'):
        account.login()
    account.executable = Path('/opt/gh')
    monkeypatch.setattr(account, 'credentials', lambda: ('Alice', 'mock-token'))
    assert account.login() == {'login': 'Alice', 'userCode': '', 'verificationUrl': ''}


def test_device_code_is_reused_and_other_cli_output_does_not_reach_gui(monkeypatch, tmp_path):
    ready_to_exit = threading.Event()
    class Process:
        def __init__(self, cmd, **opts):
            assert cmd[1:] == ['auth', 'login', '--hostname', 'github.com', '--web']
            assert opts['stdin'] == opts['stdout'] == subprocess.DEVNULL
            assert opts['stderr'] == subprocess.PIPE
            self.stderr = io.BytesIO(b'secret diagnostics: do-not-render\n! First copy your one-time code: ABC1-234D\n')
            self.returncode = None
        def poll(self): return self.returncode
        def wait(self):
            ready_to_exit.wait(3)
            self.returncode = 1
            return self.returncode
        def kill(self):
            ready_to_exit.set()
    account = GitHubAccount(tmp_path / 'gh')
    monkeypatch.setattr(account, 'credentials', lambda: ('', ''))
    monkeypatch.setattr(subprocess, 'Popen', Process)
    try:
        expected = {'login': '', 'verificationUrl': 'https://github.com/login/device', 'userCode': 'ABC1-234D'}
        assert account.login() == account.login() == expected
    finally:
        account._device.stop()
