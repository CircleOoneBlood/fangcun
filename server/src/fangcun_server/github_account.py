"""Choose verified github.com identities from the official CLI credential store."""

import atexit
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import threading

from .course_github import CourseGitHubError, GitHubAPI, canonical_repository
from .paths import default_data_dir
from .shared_books import shared_book_name
from .storage import StorageError, atomic_write


DEVICE_URL = 'https://github.com/login/device'
CODE = re.compile(rb'one-time code(?:\s*:\s*|\s+\()([A-Z0-9]{4}-[A-Z0-9]{4})\b', re.I)


ACCOUNT = re.compile(r'[A-Za-z0-9][A-Za-z0-9_-]{0,99}')
SIGNED_IN = re.compile(rb'\bLogged in as ([A-Za-z0-9][A-Za-z0-9_-]{0,99})\s*$')


def gh_executable():
    project = Path(__file__).resolve().parents[3]
    name = 'gh.exe' if os.name == 'nt' else 'gh'
    options = [project / 'runtime/github-cli' / name]
    if os.name == 'nt':
        for key in ('ProgramW6432', 'ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'):
            if os.environ.get(key):
                base = Path(os.environ[key])
                if key == 'LOCALAPPDATA':
                    base /= 'Programs'
                options.append(base / 'GitHub CLI' / name)
    else:
        options.extend(Path(folder) / name for folder in ('/usr/bin', '/usr/local/bin', '/snap/bin', '/opt/homebrew/bin'))
    return next((p for p in options if p.is_absolute() and p.is_file() and os.access(p, os.X_OK)), None)


def cli_options(executable):
    env = os.environ.copy()
    # Consult gh's chosen *local* github.com account; never adopt credentials
    # of a surrounding build, enterprise installation or notebook process.
    for key in ('GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN',
                'GH_DEBUG', 'GH_HTTP_UNIX_SOCKET', 'GH_REPO', 'GH_FORCE_TTY', 'GH_BROWSER', 'BROWSER'):
        env.pop(key, None)
    dirs = [str(executable.parent)]
    if os.name == 'nt':
        windows = Path(os.environ.get('SystemRoot', r'C:\Windows'))
        dirs.extend([str(windows / 'System32'), str(windows)])
        if os.environ.get('ProgramFiles'):
            dirs.append(str(Path(os.environ['ProgramFiles']) / 'Git/cmd'))
    else:
        dirs.extend(['/usr/bin', '/bin', '/usr/local/bin'])
    env.update(PATH=os.pathsep.join(dirs), GH_HOST='github.com', GH_PROMPT_DISABLED='1',
               GH_NO_UPDATE_NOTIFIER='1', GH_NO_EXTENSION_UPDATE_NOTIFIER='1', GH_PAGER='',
               NO_COLOR='1', GIT_TERMINAL_PROMPT='0', NoDefaultCurrentDirectoryInExePath='1')
    return dict(cwd=executable.parent, env=env, stdin=subprocess.DEVNULL,
                creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))


class DeviceLogin:
    def __init__(self, executable):
        # With pipes instead of a terminal, gh displays the code and polls
        # GitHub. The GUI opens the fixed verification URL and displays the code.
        self.process = subprocess.Popen(
            [str(executable), 'auth', 'login', '--hostname', 'github.com', '--web'],
            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, **cli_options(executable))
        self.code = ''
        self.signed_in_as = ''
        self.finished = threading.Event()
        self.ready = threading.Event()
        self.deadline = threading.Timer(15 * 60, self.stop)
        self.deadline.daemon = True
        self.deadline.start()
        threading.Thread(target=self._read_code, daemon=True).start()

    def _read_code(self):
        try:
            with self.process.stderr as stream:
                for line in iter(lambda: stream.readline(2048), b''):
                    match = CODE.search(line)
                    if match:
                        self.code = match[1].decode('ascii').upper()
                        self.ready.set()
                    identity = SIGNED_IN.search(line)
                    if identity:
                        self.signed_in_as = identity[1].decode('ascii')
        finally:
            self.process.wait()
            self.deadline.cancel()
            self.finished.set()
            self.ready.set()

    def stop(self):
        if self.process.poll() is None:
            try:
                self.process.kill()
            except ProcessLookupError:
                pass


class GitHubAccount:
    def __init__(self, executable=None, *, api_factory=GitHubAPI, data_dir=None):
        self.executable = Path(executable).resolve() if executable else gh_executable()
        self._choice_file = Path(data_dir if data_dir is not None else default_data_dir()) / 'github-account.json'
        self._api = api_factory
        self._cache_lock = threading.Lock()
        self._identity = ('', '')
        self._device_lock = threading.Lock()
        self._device = None
        self._attempt = ''
        self._login_result = None

    def _selected(self):
        # Re-read on use: multiple app processes can share the same app index.
        try:
            name = json.loads(self._choice_file.read_text(encoding='utf-8'))['login']
            if isinstance(name, str) and ACCOUNT.fullmatch(name):
                return name
        except FileNotFoundError:
            return ''
        except (UnicodeError, ValueError, KeyError, TypeError):
            pass
        raise StorageError('方寸的 GitHub 账号设置无效，请重新选择账号。')

    def _select(self, name):
        atomic_write(self._choice_file, json.dumps({'login': name}).encode('utf-8'))

    def _run(self, *args):
        try:
            return subprocess.run([str(self.executable), *args], stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL, timeout=15, **cli_options(self.executable))
        except (OSError, subprocess.TimeoutExpired):
            raise StorageError('无法读取本机 GitHub 登录状态，请重试。') from None

    def _known(self):
        if not self.executable:
            return []
        # Select only names, even if future gh versions add sensitive fields.
        result = self._run('auth', 'status', '--hostname', 'github.com', '--json', 'hosts', '--jq',
                           '[.hosts["github.com"][]? | .login]')
        if result.returncode:
            if not self.credentials()[0]:
                return []
            raise StorageError('无法读取 GitHub 账号列表，请检查网络或更新 GitHub CLI。')
        try:
            names = json.loads(result.stdout)
            if not isinstance(names, list) or not all(isinstance(n, str) and ACCOUNT.fullmatch(n) for n in names):
                raise ValueError
        except (UnicodeError, ValueError):
            raise StorageError('GitHub CLI 返回的账号列表无效。') from None
        return list(dict.fromkeys(names))

    def accounts(self):
        names = self._known()
        current, _ = self.credentials()
        return {'login': current, 'accounts': [{'login': name, 'active': name.casefold() == current.casefold()}
                                                for name in names]}

    def switch(self, login):
        if not isinstance(login, str) or not ACCOUNT.fullmatch(login):
            raise StorageError('请选择有效的 GitHub 账号。')
        with self._device_lock:
            if self._device and self._login_result is None:
                raise StorageError('GitHub 授权正在进行，请完成后切换账号。')
            name, _ = self._credentials_for(login)
            if not name:
                raise StorageError('该账号未登录或授权已失效，请先添加账号。')
            # Only change Fangcun's preference. Never switch the terminal's
            # global gh account, even when switching to the same user.
            try:
                previous = self._selected()
            except StorageError:
                previous = ''
            if previous != name:
                self._select(name)
            return {'available': True, 'login': name, 'profileUrl': 'https://github.com/' + name}

    def credentials(self):
        """Internal only: validate the token acquired for Fangcun's selected user."""
        return self._credentials_for(self._selected())

    def _credentials_for(self, requested):
        if not self.executable:
            return '', ''
        args = ['auth', 'token', '--hostname', 'github.com']
        if requested:
            args.extend(['--user', requested])
        result = self._run(*args)
        if result.returncode:
            return '', ''
        raw = result.stdout.strip()
        if not 1 <= len(raw) <= 4096 or not all(33 <= char <= 126 for char in raw):
            raise StorageError('GitHub CLI 返回的登录凭据无效。')
        token = raw.decode('ascii')
        digest = hashlib.sha256(raw).hexdigest()
        # The token we checked is the very token the repository client will use,
        # even if another process switches gh accounts between those operations.
        with self._cache_lock:
            if self._identity[0] != digest:
                try:
                    user = self._api(token).request('GET', '/user')
                except CourseGitHubError as error:
                    if error.status == 401:
                        return '', ''
                    raise
                name = user.get('login')
                if not isinstance(name, str) or not ACCOUNT.fullmatch(name):
                    raise StorageError('无法识别 GitHub 当前登录账号。')
                self._identity = (digest, name)
            name = self._identity[1]
            if requested and requested.casefold() != name.casefold():
                raise StorageError('GitHub 凭据与所选账号不符，请重新登录。')
            return name, token

    def info(self):
        with self._device_lock:
            login, _ = self.credentials()
            result = {'available': bool(self.executable), 'login': login}
            if login:
                result['profileUrl'] = 'https://github.com/' + login
            if self._attempt:
                result.update(loginAttempt=self._attempt, loginPending=self._login_result is None)
                if self._login_result:
                    result.update(self._login_result)
        return result

    def repositories(self, page=1):
        if type(page) is not int or not 1 <= page <= 1000000:
            raise StorageError('仓库列表页码无效。')
        _, token = self.credentials()
        if not token:
            raise StorageError('请先登录 GitHub，再选择仓库。')
        endpoint = (f'/user/repos?per_page=30&page={page}&sort=pushed&direction=desc'
                    '&visibility=all&affiliation=owner,collaborator,organization_member')
        rows, headers = self._api(token).request('GET', endpoint, with_headers=True)
        if not isinstance(rows, list):
            raise StorageError('GitHub 返回的仓库列表无效。')
        repositories = []
        for row in rows:
            name = row['full_name']
            canonical_repository(name)
            writable = row.get('permissions', {}).get('push') and not row.get('archived') and not row.get('disabled')
            book = shared_book_name(row)
            repo = {'fullName': name, 'private': bool(row['private']), 'canPush': bool(writable), 'isNotebook': bool(book)}
            if book:
                repo['displayName'] = book
            repositories.append(repo)
        return {'repositories': repositories, 'hasMore': 'rel="next"' in headers.get('Link', '')}

    def _complete_login(self, flow, original, previous_choice, adding):
        flow.finished.wait()
        try:
            if flow.process.returncode != 0 or not flow.signed_in_as:
                raise StorageError('GitHub 登录已取消或过期，请重新登录。')
            # Match the identity gh actually authorized, without inferring it
            # from whatever the terminal's active account happens to be now.
            name, _ = self._credentials_for(flow.signed_in_as)
            if not name:
                raise StorageError('GitHub 已结束授权，但没有可用的登录凭据。')
            if adding and original.casefold() == name.casefold():
                raise StorageError('此次授权仍是原账号。请在 GitHub 选择另一个账号，再试一次。')
            with self._device_lock:
                if self._device is not flow:
                    return
                selected = self._selected()
                if selected.casefold() not in {previous_choice.casefold(), name.casefold()}:
                    raise StorageError('方寸当前账号已在其他窗口更改。新账号已登录，可在账号列表中选择。')
                self._select(name)
                self._login_result = {'authorizedLogin': name}
        except (StorageError, CourseGitHubError, OSError) as error:
            with self._device_lock:
                if self._device is flow:
                    self._login_result = {'loginError': str(error)}

    def login(self, add_account=False):
        if type(add_account) is not bool:
            raise StorageError('添加账号选项无效。')
        if not self.executable:
            raise StorageError('找不到 GitHub CLI，请重新安装方寸或安装官方 GitHub CLI。')
        with self._device_lock:
            # Multiple windows share one live OAuth challenge, including while
            # its final verified username is being persisted.
            if self._device is None or self._login_result is not None:
                name, _ = self.credentials()
                if name and not add_account:
                    return {'login': name, 'verificationUrl': '', 'userCode': ''}
                if self._device:
                    atexit.unregister(self._device.stop)
                # gh activates the newly authorized account in its own store.
                # Keep Fangcun on the original user until verified completion.
                # No gh auth switch is attempted; gh has no compare-and-swap
                # and another terminal may have changed its account meanwhile.
                previous_choice = self._selected()
                if name and not previous_choice:
                    self._select(name)
                    previous_choice = name
                try:
                    self._device = DeviceLogin(self.executable)
                except OSError:
                    raise StorageError('无法启动 GitHub 登录，请重试。') from None
                self._attempt = secrets.token_hex(12)
                self._login_result = None
                atexit.register(self._device.stop)
                threading.Thread(target=self._complete_login, args=(self._device, name, previous_choice, add_account),
                                 daemon=True).start()
            flow, attempt = self._device, self._attempt
        ready = flow.ready.wait(15)
        if not ready or not flow.code:
            flow.stop()
            raise StorageError('未取得 GitHub 设备授权码，请检查网络后重新登录。')
        return {'login': '', 'verificationUrl': DEVICE_URL, 'userCode': flow.code, 'loginAttempt': attempt}
