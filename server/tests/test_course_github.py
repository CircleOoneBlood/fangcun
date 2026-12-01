import base64
import hashlib
import io
import json
from urllib.error import HTTPError

import pytest

from fangcun_server.course_github import (
    CourseGitHubError, GitHubCourse, RemoteSnapshot, _NoRedirect, canonical_repository,
)


HEAD, ROOT, COURSE, NOTES, NEW_TREE, COMMIT = (c * 40 for c in "abcdef")
IMAGE = b"sample PNG bytes"
NAME = hashlib.sha256(IMAGE).hexdigest()[:24] + ".png"
NOTE = {"id": "n1", "title": "电路", "pages": [{"id": "p", "source": "assets/" + NAME}]}
NOTE_RAW = json.dumps(NOTE, ensure_ascii=False).encode()
API = "https://api.github.com/repos/class/notes"


def git_sha(raw):
    return hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()


def blob(raw):
    return {"sha": git_sha(raw), "size": len(raw), "encoding": "base64",
            "content": base64.encodebytes(raw).decode()}


def entry(path, sha, kind="tree", size=0):
    return {"path": path, "sha": sha, "type": kind, "size": size,
            "mode": "040000" if kind == "tree" else "100644"}


class HTTP:
    def __init__(self, *responses):
        self.responses = list(responses)
        self.calls = []

    def open(self, request, timeout):
        method, suffix, status, answer = self.responses.pop(0)
        assert timeout > 0
        assert (request.method, request.full_url) == (method, API + suffix)
        payload = json.loads(request.data) if request.data else None
        self.calls.append((method, suffix, payload, request.headers))
        result = answer(payload) if callable(answer) else answer
        data = io.BytesIO(json.dumps(result).encode())
        if status >= 300:
            raise HTTPError(request.full_url, status, "Error", {}, data)
        return data


def client(*script, token=""):
    remote = GitHubCourse("https://github.com/Class/Notes.git", token)
    remote._http = HTTP(*script)
    return remote


def get(suffix, answer, status=200):
    return ("GET", suffix, status, answer)


def tip(head=HEAD):
    return [get("", {"default_branch": "course/main"}),
            get("/git/ref/heads/course/main", {"object": {"sha": head}})]


def empty():
    return [get("", {"default_branch": "course/main"}),
            get("/git/ref/heads/course/main", {"message": "Git Repository is empty."}, 409)]


def put_changes(prefix_root=ROOT, prefix_head=HEAD, fail_patch=False):
    def tree(payload):
        assert payload["base_tree"] == prefix_root
        return {"sha": NEW_TREE}
    def commit(payload):
        assert payload == {"message": "课后修订", "tree": NEW_TREE, "parents": [prefix_head]}
        return {"sha": COMMIT}
    def patch(payload):
        assert payload == {"sha": COMMIT, "force": False}
        return {"message": "Update is not a fast forward"} if fail_patch else {"object": {"sha": COMMIT}}
    return [("POST", "/git/trees", 201, tree), ("POST", "/git/commits", 201, commit),
            ("PATCH", "/git/refs/heads/course/main", 422 if fail_patch else 200, patch)]


def uploaded(payload):
    assert payload["encoding"] == "base64"
    return {"sha": git_sha(base64.b64decode(payload["content"], validate=True))}


@pytest.mark.parametrize("bad", [
    "http://github.com/org/repo", "https://github.com.evil.org/org/repo",
    "https://github.com@other.test/org/repo", "https://token@github.com/org/repo",
    "https://github.com/org/repo/tree/main", "org/../repo", "https://github.com/org/repo?q=1",
    "git@github.com:org/repo.git", "org/%2e%2e", "org/..", "//other.test/path",
])
def test_reject_unapproved_repository_hosts_and_paths(bad):
    with pytest.raises(CourseGitHubError):
        canonical_repository(bad)


def test_snapshot_fetches_only_course_subtree_and_hash_verified_immutable_blobs():
    r = client(*tip(), get("/git/commits/" + HEAD, {"tree": {"sha": ROOT}}),
               get("/git/trees/" + ROOT, {"tree": [entry("big-unrelated-dir", COMMIT), entry(".fangcun", COURSE)]}),
               get("/git/trees/" + COURSE, {"tree": [entry("notes", NOTES)]}),
               get("/git/trees/" + NOTES + "?recursive=1", {"tree": [
                   entry("n1", NEW_TREE), entry("n1/note.json", git_sha(NOTE_RAW), "blob", len(NOTE_RAW)),
                   entry("n1/assets/" + NAME, git_sha(IMAGE), "blob", len(IMAGE)),
                   entry("n1/other/readme", ROOT, "blob"), entry("lecture.md", COMMIT, "blob"),
                   entry("LICENSE", ROOT, "blob")]}),
               get("/git/blobs/" + git_sha(NOTE_RAW), blob(NOTE_RAW)),
               get("/git/blobs/" + git_sha(IMAGE), blob(IMAGE)))
    s = r.snapshot()
    assert (s.head, s.branch, s.tree) == (HEAD, "course/main", ROOT)
    assert s.notes == {"n1": NOTE} and s.assets == {("n1", NAME): git_sha(IMAGE)}
    assert s.blocked_dirs == {"LICENSE"}
    assert r.asset(s, "n1", NAME) == IMAGE
    assert all("Authorization" not in call[-1] for call in r._http.calls)
    assert not r._http.responses


def test_name_collision_with_unrelated_course_file_never_writes():
    s = RemoteSnapshot(HEAD, "course/main", tree=ROOT, repository="class/notes", blocked_dirs={"LICENSE"})
    r = client(token="sample")
    with pytest.raises(CourseGitHubError, match="重名"):
        r.push(s, {"LICENSE": {"id": "LICENSE"}}, {}, "message")
    assert not r._http.calls


def test_tip_does_not_download_notes_and_verified_blobs_are_cached_with_limit(monkeypatch):
    import fangcun_server.course_github as gh
    monkeypatch.setattr(gh, "MAX_CACHED_BYTES", 5)
    first, second = b"abcd", b"efgh"
    a, b = git_sha(first), git_sha(second)
    r = client(*tip(), get("/git/blobs/" + a, blob(first)), get("/git/blobs/" + b, blob(second)),
               get("/git/blobs/" + a, blob(first)))
    assert r.tip() == ("course/main", HEAD)
    assert r._note_bytes(a) == r._note_bytes(a) == first
    assert r._note_bytes(b) == second
    assert r._note_bytes(a) == first
    assert r._cached_bytes == 4
    assert not r._http.responses


def test_push_preserves_other_files_and_creates_one_nonforced_commit():
    s = RemoteSnapshot(HEAD, "course/main", {"removed": {"id": "removed"}},
                       {("removed", NAME): git_sha(IMAGE)}, ROOT, "class/notes")
    r = client(*tip(), ("POST", "/git/blobs", 201, uploaded),
               ("POST", "/git/blobs", 201, uploaded), *put_changes(), token="sample")
    assert r.push(s, {"n1": NOTE, "removed": None}, {("n1", NAME): IMAGE}, "课后修订") == COMMIT
    assert all(c[-1]["Authorization"] == "Bearer sample" for c in r._http.calls)
    tree = next(call[2] for call in r._http.calls if call[1] == "/git/trees")
    assert {row["path"] for row in tree["tree"]} == {
        ".fangcun/notes/n1/note.json", ".fangcun/notes/n1/assets/" + NAME,
        ".fangcun/notes/removed/note.json", ".fangcun/notes/removed/assets/" + NAME,
    }
    assert all(row["sha"] is None for row in tree["tree"] if "/removed/" in row["path"])
    assert not r._http.responses


def test_empty_reads_are_read_only_then_first_push_bootstraps_and_commits_atomically():
    r = client(*empty(), *empty(),
               ("PUT", "/contents/.fangcun/README.md", 201,
                {"commit": {"sha": HEAD, "tree": {"sha": ROOT}, "parents": []}}),
               ("POST", "/git/blobs", 201, uploaded), *put_changes(), token="sample")
    s = r.snapshot()
    assert s.head == "" and not s.notes and all(call[0] == "GET" for call in r._http.calls)
    assert r.push(s, {"n1": NOTE}, {}, "课后修订") == COMMIT


def test_race_on_first_push_does_not_overwrite_competing_commits():
    r = client(*empty(), *empty(),
               ("PUT", "/contents/.fangcun/README.md", 201,
                {"commit": {"sha": NEW_TREE, "parents": [{"sha": HEAD}]}}), token="sample")
    with pytest.raises(CourseGitHubError, match="刚初始化"):
        r.push(r.snapshot(), {"n1": NOTE}, {}, "课后修订")
    assert r._http.calls[-1][0] == "PUT"


def test_empty_reserved_404_is_not_confused_with_private_repository():
    r = client(get("", {"default_branch": "main"}), get("/git/ref/heads/main", {}, 404),
               get("/branches?per_page=1", []))
    assert not r.snapshot().head
    r = client(get("", {}, 404))
    with pytest.raises(CourseGitHubError, match="权限"):
        r.snapshot()


def test_stale_compare_rejected_before_upload_and_non_fast_forward_rejected_after_upload():
    s = RemoteSnapshot(HEAD, "course/main", tree=ROOT, repository="class/notes")
    r = client(*tip(COMMIT), token="sample")
    with pytest.raises(CourseGitHubError, match="版本已变化"):
        r.push(s, {"n1": NOTE}, {}, "课后修订")
    assert all(call[0] == "GET" for call in r._http.calls)
    r = client(*tip(), ("POST", "/git/blobs", 201, uploaded), *put_changes(fail_patch=True), token="sample")
    with pytest.raises(CourseGitHubError, match="新提交"):
        r.push(s, {"n1": NOTE}, {}, "课后修订")


def test_rejects_corrupt_download_and_wrong_content_addressed_upload_before_any_write():
    s = RemoteSnapshot(HEAD, "course/main", assets={("n1", NAME): git_sha(IMAGE)}, tree=ROOT, repository="class/notes")
    invalid = dict(blob(b"corrupt"), sha=git_sha(IMAGE))
    r = client(get("/git/blobs/" + git_sha(IMAGE), invalid), token="sample")
    with pytest.raises(CourseGitHubError, match="完整性"):
        r.asset(s, "n1", NAME)
    with pytest.raises(CourseGitHubError, match="文件哈希"):
        r.push(s, {"n1": NOTE}, {("n1", NAME): b"other"}, "message")
    assert len(r._http.calls) == 1


def test_truncated_tree_is_never_treated_as_deleted_and_errors_are_actionable():
    r = client(*tip(), get("/git/commits/" + HEAD, {"tree": {"sha": ROOT}}),
               get("/git/trees/" + ROOT, {"truncated": True, "tree": []}))
    with pytest.raises(CourseGitHubError, match="清单不完整"):
        r.snapshot()
    for code, detail, hint in [(429, "rate limit", "频率"), (403, "GH013 repository rule", "保护规则"),
                               (401, "Bad credentials", "令牌"), (301, "Moved", "重定向")]:
        r = client(get("", {"message": detail}, code), token="private-token")
        with pytest.raises(CourseGitHubError, match=hint) as error:
            r.snapshot()
        assert "private-token" not in str(error.value)
    assert _NoRedirect().redirect_request(None, None, 302, "", {}, "https://elsewhere.test") is None
