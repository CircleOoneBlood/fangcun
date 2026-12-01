import io
import json
import os
from pathlib import Path
import subprocess
import threading
import time
from types import SimpleNamespace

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
            rows = [{'full_name': 'Org/Repo', 'description': '方寸共享笔记本 · 中文 技术课',
                     'private': True, 'permissions': {'push': True}},
                    {'full_name': 'Org/View', 'private': False, 'permissions': {'pull': True}}]
            return rows, {'Link': '<https://api.github.com/user/repos?page=3>; rel="next"'}
    account = GitHubAccount(tmp_path / 'fake-gh', api_factory=API, data_dir=tmp_path/'data')
    assert account.info() == {'available': True, 'login': 'Alice', 'profileUrl': 'https://github.com/Alice'}
    assert account.repositories(2) == {'repositories': [
        {'fullName': 'Org/Repo', 'private': True, 'canPush': True, 'isNotebook': True, 'displayName': '中文 技术课'},
        {'fullName': 'Org/View', 'private': False, 'canPush': False, 'isNotebook': False}], 'hasMore': True}
    assert account.info()['login'] == 'Bob'
    assert calls.count('/user') == 2
    for value in (0, True, '1', 1.5):
        with pytest.raises(StorageError):
            account.repositories(value)


def test_missing_cli_and_logged_in_fast_path(monkeypatch, tmp_path):
    monkeypatch.setattr(accounts, 'gh_executable', lambda: None)
    account = GitHubAccount(data_dir=tmp_path/'data')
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
    account = GitHubAccount(tmp_path / 'gh', data_dir=tmp_path/'data')
    monkeypatch.setattr(account, 'credentials', lambda: ('', ''))
    monkeypatch.setattr(subprocess, 'Popen', Process)
    try:
        expected = {'login': '', 'verificationUrl': 'https://github.com/login/device', 'userCode': 'ABC1-234D'}
        first = account.login()
        assert first == account.login()
        assert {k:v for k,v in first.items() if k != 'loginAttempt'} == expected and first['loginAttempt']
    finally:
        account._device.stop()


@pytest.fixture
def multi_account(monkeypatch, tmp_path):
    class CLI:
        users = ['Alice', 'Bob']
        terminal = 'Alice'
        calls = []

        def run(self, argv, **options):
            args = argv[1:]
            self.calls.append(args)
            assert options['stdout'] == subprocess.PIPE and options['stderr'] == subprocess.DEVNULL
            if args[:2] == ['auth', 'status']:
                assert '--show-token' not in args and '--jq' in args
                return subprocess.CompletedProcess(argv, 0, json.dumps(self.users).encode())
            assert args[:4] == ['auth', 'token', '--hostname', 'github.com']
            name = args[5] if args[4:] else self.terminal
            if args[4:]:
                assert args[4] == '--user'
            return subprocess.CompletedProcess(argv, 0 if name in self.users else 1, ('opaque-' + name).encode())

    class API:
        def __init__(self, token): self.token = token
        def request(self, method, endpoint):
            assert (method, endpoint) == ('GET', '/user')
            return {'login': self.token.removeprefix('opaque-')}

    class Flow:
        instances = []

        def __init__(self, executable):
            self.code = 'C0DE-0ABC'
            self.signed_in_as = ''
            self.process = SimpleNamespace(returncode=None)
            self.finished = threading.Event()
            self.ready = threading.Event()
            self.ready.set()
            self.instances.append(self)

        def finish(self, name, returncode=0):
            self.signed_in_as = name
            self.process.returncode = returncode
            self.finished.set()

        def stop(self):
            self.finish('', 1)

    cli = CLI()
    monkeypatch.setattr(subprocess, 'run', cli.run)
    monkeypatch.setattr(accounts, 'DeviceLogin', Flow)
    def factory():
        return GitHubAccount(tmp_path/'gh', api_factory=API, data_dir=tmp_path/'data')
    return cli, Flow, factory


def wait_for_outcome(account):
    end = time.monotonic() + 3
    while time.monotonic() < end:
        state = account.info()
        if not state.get('loginPending'):
            return state
        threading.Event().wait(.01)
    pytest.fail('Fake device flow did not finish')


def test_switch_is_app_local_verified_and_persisted(multi_account):
    cli, _, factory = multi_account
    app = factory()
    assert app.accounts() == {'login': 'Alice', 'accounts': [{'login':'Alice','active':True}, {'login':'Bob','active':False}]}
    assert app.switch('Bob')['login'] == 'Bob'
    assert cli.terminal == 'Alice' and app.credentials() == ('Bob', 'opaque-Bob')
    record = app._choice_file.read_text()
    assert json.loads(record) == {'login': 'Bob'} and 'opaque' not in record
    stamp = app._choice_file.stat().st_mtime_ns
    assert app.switch('Bob')['login'] == 'Bob' and app._choice_file.stat().st_mtime_ns == stamp
    assert factory().accounts() == {'login': 'Bob', 'accounts': [{'login':'Alice','active':False}, {'login':'Bob','active':True}]}
    cli.users.remove('Bob')
    assert factory().credentials() == ('', '')
    with pytest.raises(StorageError): app.switch('Bob')
    with pytest.raises(StorageError): app.switch('--read-token')
    assert not any(c[:2] == ['auth','switch'] for c in cli.calls)


def test_add_account_waits_for_named_authorization_and_preserves_parallel_terminal_choice(multi_account):
    from concurrent.futures import ThreadPoolExecutor
    cli, Flow, factory = multi_account
    app = factory()
    with ThreadPoolExecutor(max_workers=3) as threads:
        requests = list(threads.map(lambda _:app.login(add_account=True), range(3)))
    assert len(Flow.instances) == 1 and all(r == requests[0] for r in requests)
    attempt = requests[0]['loginAttempt']
    assert requests[0]['login'] == ''
    assert app.info() == {'available':True,'login':'Alice','profileUrl':'https://github.com/Alice',
                          'loginAttempt':attempt, 'loginPending':True}
    with pytest.raises(StorageError, match='正在进行'):
        app.switch('Bob')
    # gh authorized a new Carol, but another terminal already chose Bob.
    cli.users.append('Carol')
    cli.terminal = 'Bob'
    Flow.instances[0].finish('Carol')
    state = wait_for_outcome(app)
    assert (state['login'],state['authorizedLogin'],state['loginAttempt']) == ('Carol','Carol',attempt)
    assert factory().credentials() == ('Carol','opaque-Carol') and cli.terminal == 'Bob'


def test_authorizing_original_account_is_not_a_second_login_and_retry_works(multi_account):
    cli, Flow, factory = multi_account
    app = factory()
    first = app.login(add_account=True)
    Flow.instances[-1].finish('Alice')
    duplicate = wait_for_outcome(app)
    assert duplicate['login'] == 'Alice' and '原账号' in duplicate['loginError'] and 'authorizedLogin' not in duplicate
    retry = app.login(add_account=True)
    assert retry['loginAttempt'] != first['loginAttempt']
    Flow.instances[-1].finish('', 1)
    assert '登录已取消' in wait_for_outcome(app)['loginError']
    assert app.login()['login'] == 'Alice' and len(Flow.instances) == 2


def test_concurrent_selection_in_another_app_window_is_not_undone(multi_account):
    cli, Flow, factory = multi_account
    app = factory()
    app.login(add_account=True)
    factory().switch('Bob')
    cli.users.append('Carol')
    Flow.instances[-1].finish('Carol')
    state = wait_for_outcome(app)
    assert state['login'] == 'Bob' and '其他窗口' in state['loginError']
    assert any(row['login'] == 'Carol' for row in app.accounts()['accounts'])


def test_completed_gh_line_only_accepts_github_login():
    assert accounts.SIGNED_IN.search(b'\xe2\x9c\x93 Logged in as Other-Student\n')[1] == b'Other-Student'
    assert not accounts.SIGNED_IN.search(b'Logged in as bad/path\n')
