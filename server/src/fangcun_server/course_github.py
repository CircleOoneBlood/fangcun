"""Access a course repository through GitHub's HTTPS Git database API."""

import base64
import binascii
from collections import OrderedDict
from dataclasses import dataclass, field
import hashlib
import json
import re
import unicodedata
from threading import Lock
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


COURSE_DIR = ".fangcun/notes"
NOTE_ID = re.compile(r"[A-Za-z0-9_-]{1,100}")
ASSET_NAME = re.compile(r"([a-f0-9]{24})\.(?:png|jpe?g|gif|webp)")
MAX_BLOB = 10 * 1024 * 1024
MAX_RESPONSE = 18 * 1024 * 1024
MAX_NOTE_TOTAL = 64 * 1024 * 1024
MAX_CACHED_BYTES = 16 * 1024 * 1024


class CourseGitHubError(ValueError):
    def __init__(self, message, *, status=0, empty=False):
        super().__init__(message)
        self.status = status
        self.empty = empty


BOOK_MARKER = "方寸共享笔记本 · "


def shared_book_name(repository):
    """Read the display marker from a GitHub repository response (including list rows)."""
    description = repository.get("description") if isinstance(repository, dict) else None
    if not isinstance(description, str) or not description.startswith(BOOK_MARKER):
        return None
    name = description[len(BOOK_MARKER):]
    if not name or name.strip() != name or len(description) > 350:
        return None
    if any(unicodedata.category(char) in ("Cc", "Cs", "Zl", "Zp") for char in name):
        return None
    return name


class _NoRedirect(HTTPRedirectHandler):
    # Repository transfers must be reconnected using the new address.
    # In particular, never forward Authorization to a Location header.
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def canonical_repository(value):
    if not isinstance(value, str):
        raise CourseGitHubError("请输入共享笔记本的 GitHub 链接或 owner/name。")
    value = value.strip()
    if "://" in value:
        try:
            url = urlsplit(value)
        except ValueError as error:
            raise CourseGitHubError("共享笔记本的 GitHub 链接无效。") from error
        if url.scheme != "https" or url.netloc.lower() != "github.com" or url.query or url.fragment:
            raise CourseGitHubError("请输入共享笔记本在 https://github.com 上的主页链接。")
        value = url.path.removeprefix("/")
    value = value.removesuffix("/").removesuffix(".git")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,38}/[A-Za-z0-9_.-]{1,100}", value):
        raise CourseGitHubError("请输入共享笔记本的 GitHub 主页链接或 owner/name。")
    owner, repo = value.split("/")
    if repo in {".", ".."}:
        raise CourseGitHubError("共享笔记本的 GitHub 地址无效。")
    return f"{owner.lower()}/{repo.lower()}"


def _sha(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{40}", value):
        raise CourseGitHubError("GitHub 返回的版本标识无效，请刷新。")
    return value


def _branch(value):
    # Interpolate only validated and URL-quoted ref names in API paths.
    if (not isinstance(value, str) or not value or len(value) > 1024
            or ".." in value or any(part in {"", "."} for part in value.split("/"))
            or any(ord(c) < 33 or ord(c) == 127 or c in "~^:?*[\\" for c in value)):
        raise CourseGitHubError("GitHub 返回的默认版本位置无效。")
    return value


def _git_blob_sha(data):
    return hashlib.sha1(b"blob " + str(len(data)).encode("ascii") + b"\0" + data).hexdigest()


def _validate_asset(name, data):
    match = ASSET_NAME.fullmatch(name) if isinstance(name, str) else None
    if not match or not isinstance(data, bytes) or len(data) > MAX_BLOB:
        raise CourseGitHubError("附件文件名、类型或大小无效（单个文件最多 10 MiB）。")
    if hashlib.sha256(data).hexdigest()[:24] != match[1]:
        raise CourseGitHubError("附件内容与笔记中记录的文件哈希不一致。")


@dataclass
class RemoteSnapshot:
    head: str
    branch: str
    notes: dict = field(default_factory=dict)
    assets: dict = field(default_factory=dict)
    tree: str = ""
    repository: str = ""
    blocked_dirs: set = field(default_factory=set)


class GitHubAPI:
    """Send credentials only to the fixed HTTPS GitHub API origin."""

    def __init__(self, token=""):
        if not isinstance(token, str) or any(not 33 <= ord(c) <= 126 for c in token):
            raise CourseGitHubError("GitHub 访问令牌格式无效。")
        self._token = token
        self._http = build_opener(_NoRedirect())

    def request(self, method, endpoint, payload=None, *, with_headers=False):
        if not endpoint.startswith("/") or endpoint.startswith("//"):
            raise ValueError("Invalid GitHub API endpoint")
        url = "https://api.github.com" + endpoint
        headers = {"Accept": "application/vnd.github+json", "User-Agent": "Fangcun-Course-Sync",
                   "X-GitHub-Api-Version": "2022-11-28"}
        body = None
        if self._token:
            headers["Authorization"] = "Bearer " + self._token
        if payload is not None:
            body = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")
            headers["Content-Type"] = "application/json"
        request = Request(url, data=body, method=method, headers=headers)
        try:
            with self._http.open(request, timeout=30) as response:
                raw = response.read(MAX_RESPONSE + 1)
                headers = response.headers if with_headers else None
        except HTTPError as error:
            with error:
                detail = error.read(8192).decode("utf-8", errors="replace").lower()
            status = error.code
            if status in (403, 429) and (status == 429 or error.headers.get("X-RateLimit-Remaining") == "0"
                                         or error.headers.get("Retry-After") or "rate limit" in detail):
                message = "已达到 GitHub 请求频率限制，请稍后重试。匿名访问可登录 GitHub 提高额度。"
            elif any(word in detail for word in ("gh006", "gh013", "protected branch", "pull request", "repository rule")):
                message = "这个共享笔记本的保护规则不允许直接更新，请联系管理员。"
            elif status == 401:
                message = "GitHub 令牌无效或已过期，请重新连接。"
            elif status in (403, 404):
                message = "找不到共享笔记本或没有访问权限，请核对分享链接及当前 GitHub 账号的权限。"
            elif status in (409, 422):
                message = "GitHub 拒绝了此次操作，共享笔记本可能已有更新。请刷新后重试。"
            elif 300 <= status < 400:
                message = "GitHub 已重定向此地址，请使用共享笔记本的最新分享链接。"
            else:
                message = f"GitHub 请求失败（HTTP {status}），请稍后重试。"
            raise CourseGitHubError(message, status=status, empty=status == 409 and "empty" in detail) from None
        except (OSError, URLError) as error:
            raise CourseGitHubError("连接 GitHub 失败，请检查网络后重试。") from error
        if len(raw) > MAX_RESPONSE:
            raise CourseGitHubError("GitHub 响应过大，已停止读取。")
        try:
            value = json.loads(raw)
            return (value, headers) if with_headers else value
        except (UnicodeError, ValueError) as error:
            raise CourseGitHubError("GitHub 返回了不可识别的数据。") from error


class GitHubCourse(GitHubAPI):
    def __init__(self, repository, token=""):
        super().__init__(token)
        self.repository = canonical_repository(repository)
        self.book_name = None
        self.book_private = None
        self.book_can_admin = None
        self._note_cache = OrderedDict()
        self._cached_bytes = 0
        self._cache_lock = Lock()

    def _request(self, method, endpoint, payload=None):
        return self.request(method, "/repos/" + self.repository + endpoint, payload)

    def tip(self):
        repo = self._request("GET", "")
        if not isinstance(repo, dict):
            raise CourseGitHubError("GitHub 返回的共享笔记本信息无效。")
        self.book_name = shared_book_name(repo)
        self.book_private = repo["private"] if type(repo.get("private")) is bool else None
        permissions = repo.get("permissions")
        admin = permissions.get("admin") if isinstance(permissions, dict) else None
        self.book_can_admin = admin if type(admin) is bool else None
        branch = _branch(repo.get("default_branch"))
        try:
            ref = self._request("GET", "/git/ref/heads/" + quote(branch, safe="/"))
        except CourseGitHubError as error:
            if error.empty or (error.status == 404 and self._request("GET", "/branches?per_page=1") == []):
                return branch, ""
            raise
        return branch, _sha(ref["object"]["sha"])

    def _tree(self, sha, recursive=False):
        result = self._request("GET", "/git/trees/" + _sha(sha) + ("?recursive=1" if recursive else ""))
        entries = result.get("tree")
        if result.get("truncated") or not isinstance(entries, list):
            raise CourseGitHubError("GitHub 目录清单不完整，已停止同步，以保护现有文件。")
        return entries

    def _blob(self, sha):
        blob = self._request("GET", "/git/blobs/" + _sha(sha))
        if (blob.get("encoding") != "base64" or blob.get("sha") != sha
                or not isinstance(blob.get("size"), int) or not 0 <= blob["size"] <= MAX_BLOB):
            raise CourseGitHubError("GitHub 文件超出 10 MiB 或校验信息无效。")
        try:
            raw = base64.b64decode("".join(blob["content"].splitlines()), validate=True)
        except (KeyError, AttributeError, ValueError, binascii.Error) as error:
            raise CourseGitHubError("GitHub 文件编码无效。") from error
        if len(raw) != blob["size"] or _git_blob_sha(raw) != sha:
            raise CourseGitHubError("GitHub 文件完整性校验失败。")
        return raw

    def _note_bytes(self, sha):
        # Cache verified bytes; callers receive newly parsed, independently
        # editable note objects from snapshot(). Keep network I/O outside the lock.
        with self._cache_lock:
            if sha in self._note_cache:
                self._note_cache.move_to_end(sha)
                return self._note_cache[sha]
        raw = self._blob(sha)
        with self._cache_lock:
            if sha not in self._note_cache:
                self._note_cache[sha] = raw
                self._cached_bytes += len(raw)
                while self._cached_bytes > MAX_CACHED_BYTES or len(self._note_cache) > 1024:
                    _, evicted = self._note_cache.popitem(last=False)
                    self._cached_bytes -= len(evicted)
        return raw

    def snapshot(self):
        branch, head = self.tip()
        snap = RemoteSnapshot(head, branch, repository=self.repository)
        if not head:
            return snap
        commit = self._request("GET", "/git/commits/" + head)
        tree = snap.tree = _sha(commit["tree"]["sha"])
        for part in COURSE_DIR.split("/"):
            entry = next((item for item in self._tree(tree) if item.get("path") == part), None)
            if entry is None:
                return snap
            if entry.get("type") != "tree":
                raise CourseGitHubError("同步目录与共享笔记本中的现有文件重名。")
            tree = _sha(entry["sha"])
        total = 0
        for item in self._tree(tree, recursive=True):
            parts = item["path"].split("/")
            note_id = parts[0]
            if not NOTE_ID.fullmatch(note_id):
                continue
            if len(parts) == 1 or parts[1:] == ["assets"]:
                if item.get("type") != "tree":
                    # It may be a teacher's unrelated file (e.g. LICENSE).
                    # Block writes only when this exact path would be replaced.
                    snap.blocked_dirs.add(item["path"])
                continue
            note_json = parts[1:] == ["note.json"]
            asset = len(parts) == 3 and parts[1] == "assets" and ASSET_NAME.fullmatch(parts[2])
            if not (note_json or asset):
                continue
            if (item.get("type") != "blob" or item.get("mode") not in {"100644", "100755"}
                    or not isinstance(item.get("size"), int) or not 0 <= item["size"] <= MAX_BLOB):
                raise CourseGitHubError("共享文件必须是普通文件，且每个文件最多 10 MiB。")
            sha = _sha(item["sha"])
            if asset:
                snap.assets[(note_id, parts[2])] = sha
                continue
            total += item["size"]
            if total > MAX_NOTE_TOTAL:
                raise CourseGitHubError("共享笔记正文总量超过 64 MiB，请将内容分到多个共享笔记本。")
            try:
                note = json.loads(self._note_bytes(sha))
            except (UnicodeError, json.JSONDecodeError, RecursionError) as error:
                raise CourseGitHubError(f"笔记 {note_id} 的 note.json 无效。") from error
            if not isinstance(note, dict) or note.get("id") != note_id:
                raise CourseGitHubError(f"共享笔记本中笔记 {note_id} 的 ID 与目录不一致。")
            snap.notes[note_id] = note
        return snap

    def asset(self, snapshot, nid, filename):
        if snapshot.repository != self.repository or (nid, filename) not in snapshot.assets:
            raise CourseGitHubError("在共享笔记本的当前版本中找不到该附件。")
        raw = self._blob(snapshot.assets[nid, filename])
        _validate_asset(filename, raw)
        return raw

    def push(self, snapshot, changes, assets, message):
        if not self._token:
            raise CourseGitHubError("请使用有权更新此共享笔记本的 GitHub 账号或令牌。")
        if snapshot.repository != self.repository:
            raise CourseGitHubError("比较结果属于其他共享笔记本，请刷新。")
        if not isinstance(message, str) or not message.strip() or len(message) > 4096:
            raise CourseGitHubError("请填写不超过 4096 个字符的更新说明。")

        entries = []
        uploads = []
        for nid, note in changes.items():
            if not isinstance(nid, str) or not NOTE_ID.fullmatch(nid):
                raise CourseGitHubError("共享笔记 ID 无效。")
            if nid in snapshot.blocked_dirs:
                raise CourseGitHubError(f"目录 {nid} 与共享笔记本中的现有文件重名。")
            path = f"{COURSE_DIR}/{nid}/note.json"
            if note is None:
                if nid in snapshot.notes:
                    entries.append({"path": path, "sha": None})
                    for owner, name in snapshot.assets:
                        if owner == nid:
                            entries.append({"path": f"{COURSE_DIR}/{nid}/assets/{name}", "sha": None})
            elif not isinstance(note, dict) or note.get("id") != nid:
                raise CourseGitHubError("要更新的笔记 ID 与目标不符。")
            elif note != snapshot.notes.get(nid):
                raw = (json.dumps(note, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode("utf-8")
                if len(raw) > MAX_BLOB:
                    raise CourseGitHubError("笔记正文超过 10 MiB。")
                uploads.append((path, raw))
        for (nid, name), raw in assets.items():
            if changes.get(nid) is None:
                raise CourseGitHubError("只能上传本次选中笔记的附件。")
            if f"{nid}/assets" in snapshot.blocked_dirs:
                raise CourseGitHubError(f"笔记 {nid} 的 assets 目录与现有文件重名。")
            _validate_asset(name, raw)
            if snapshot.assets.get((nid, name)) != _git_blob_sha(raw):
                uploads.append((f"{COURSE_DIR}/{nid}/assets/{name}", raw))

        branch, head = self.tip()
        if (branch, head) != (snapshot.branch, snapshot.head):
            raise CourseGitHubError("远端版本已变化，请重新查看差异再上传。")
        if not uploads and not entries:
            return head
        base_tree = snapshot.tree
        if not head:
            # GitHub cannot create Git refs in an unborn repository. The
            # contents endpoint creates its initial commit, containing no notes.
            initial = self._request("PUT", "/contents/.fangcun/README.md", {
                "message": "Initialize shared Fangcun notes",
                "content": base64.b64encode(b"# Shared Fangcun notes\n").decode("ascii"),
            })["commit"]
            if initial.get("parents") != []:
                raise CourseGitHubError("其他人刚初始化了这个共享笔记本，请刷新后再分享。")
            head, base_tree = _sha(initial["sha"]), _sha(initial["tree"]["sha"])
        for path, raw in uploads:
            result = self._request("POST", "/git/blobs", {
                "content": base64.b64encode(raw).decode("ascii"), "encoding": "base64",
            })
            sha = _sha(result.get("sha"))
            if sha != _git_blob_sha(raw):
                raise CourseGitHubError("GitHub 上传文件的哈希与本地内容不一致。")
            entries.append({"path": path, "sha": sha})

        tree = self._request("POST", "/git/trees", {
            "base_tree": _sha(base_tree),
            "tree": [dict(entry, mode="100644", type="blob") for entry in entries],
        })
        commit = self._request("POST", "/git/commits", {
            "message": message.strip(), "tree": _sha(tree["sha"]), "parents": [head],
        })
        new_head = _sha(commit["sha"])
        ref = self._request("PATCH", "/git/refs/heads/" + quote(branch, safe="/"),
                            {"sha": new_head, "force": False})
        if _sha(ref["object"]["sha"]) != new_head:
            raise CourseGitHubError("GitHub 上的更新结果尚未确认，请刷新共享笔记本查看最新版本。")
        return new_head
