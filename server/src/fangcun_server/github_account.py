"""Use the active github.com identity in the official GitHub CLI credential store."""

import atexit
import hashlib
import os
from pathlib import Path
import re
import subprocess
import threading

from .course_github import CourseGitHubError, GitHubAPI, canonical_repository
from .storage import StorageError


DEVICE_URL = 'https://github.com/login/device'
CODE = re.compile(rb'one-time code(?:\s*:\s*|\s+\()([A-Z0-9]{4}-[A-Z0-9]{4})\b', re.I)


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
        finally:
            self.process.wait()
            self.deadline.cancel()
            self.ready.set()

    def stop(self):
        if self.process.poll() is None:
            try:
                self.process.kill()
            except ProcessLookupError:
                pass


class GitHubAccount:
    def __init__(self, executable=None, *, api_factory=GitHubAPI):
        self.executable = Path(executable).resolve() if executable else gh_executable()
        self._api = api_factory
        self._cache_lock = threading.Lock()
        self._identity = ('', '')
        self._device_lock = threading.Lock()
        self._device = None

    def credentials(self):
        """Internal only: active login and a token to pass directly to GitHubAPI."""
        if not self.executable:
            return '', ''
        try:
            result = subprocess.run([str(self.executable), 'auth', 'token', '--hostname', 'github.com'],
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                    timeout=10, **cli_options(self.executable))
        except (OSError, subprocess.TimeoutExpired):
            raise StorageError('无法读取本机 GitHub 登录状态，请重试。') from None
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
                if not isinstance(name, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', name):
                    raise StorageError('无法识别 GitHub 当前登录账号。')
                self._identity = (digest, name)
            return self._identity[1], token

    def info(self):
        login, _ = self.credentials()
        result = {'available': bool(self.executable), 'login': login}
        if login:
            result['profileUrl'] = 'https://github.com/' + login
        elif self._device and self._device.process.poll() not in (None, 0):
            result['loginError'] = '上次 GitHub 登录已取消或过期，请重新登录。'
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
            repositories.append({'fullName': name, 'private': bool(row['private']), 'canPush': bool(writable)})
        return {'repositories': repositories, 'hasMore': 'rel="next"' in headers.get('Link', '')}

    def login(self):
        if not self.executable:
            raise StorageError('找不到 GitHub CLI，请重新安装方寸或安装官方 GitHub CLI。')
        name, _ = self.credentials()
        if name:
            return {'login': name, 'verificationUrl': '', 'userCode': ''}
        with self._device_lock:
            if self._device is None or self._device.process.poll() is not None:
                if self._device:
                    atexit.unregister(self._device.stop)
                try:
                    self._device = DeviceLogin(self.executable)
                except OSError:
                    raise StorageError('无法启动 GitHub 登录，请重试。') from None
                atexit.register(self._device.stop)
            flow = self._device
        ready = flow.ready.wait(15)
        if ready and flow.process.poll() == 0:
            name, _ = self.credentials()
            if name:
                return {'login': name, 'verificationUrl': '', 'userCode': ''}
        if not ready or not flow.code or flow.process.poll() is not None:
            flow.stop()
            raise StorageError('未取得 GitHub 设备授权码，请检查网络后重新登录。')
        return {'login': '', 'verificationUrl': DEVICE_URL, 'userCode': flow.code}
