from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
import re
import threading

import pytest

from fangcun_server.course_github import CourseGitHubError, GitHubCourse
from fangcun_server.shared_books import BOOK_MARKER, create_shared_book, shared_book_name


class FakeGitHub:
    """GitHub's per-owner atomic name uniqueness, without a network connection."""
    def __init__(self):
        self.rows = {}
        self.calls = []
        self.lock = threading.Lock()
        self.first_gets = None
        self.post_error = None
        self.drop_response = False
        self.hide_created = False

    def request(self, method, endpoint, payload=None):
        with self.lock:
            self.calls.append((method, endpoint, deepcopy(payload)))
            if method == "GET":
                assert endpoint.startswith("/repos/alice/")
                target = endpoint.removeprefix("/repos/")
                if target in self.rows and not self.hide_created:
                    return deepcopy(self.rows[target])
                barrier = self.first_gets
            else:
                assert method == "POST" and endpoint == "/user/repos"
                if self.post_error:
                    raise self.post_error
                target = "alice/" + payload["name"]
                if target in self.rows:
                    raise CourseGitHubError("name exists", status=422)
                row = {"full_name": target, "description": payload["description"], "private": payload["private"],
                       "visibility": "private" if payload["private"] else "public", "fork": False}
                self.rows[target] = row
                if self.drop_response:
                    raise CourseGitHubError("connection lost")
                return deepcopy(row)
        if barrier:
            barrier.wait(timeout=3)
        raise CourseGitHubError("not found", status=404)


def test_chinese_display_name_and_default_private_creation():
    api = FakeGitHub()
    result = create_shared_book(api, "Alice", "  机器人  运动学  ")
    target = result["repository"]
    assert result == {"repository":target, "displayName":"机器人  运动学", "private":True,
                      "created":True, "url":"https://github.com/" + target}
    assert re.fullmatch(r"alice/fangcun-book-[a-f0-9]{16}", target)
    get, post = api.calls
    assert get == ("GET", "/repos/" + target, None)
    assert post == ("POST", "/user/repos", {"name":target.split("/")[1],
                    "description":BOOK_MARKER + result["displayName"], "private":True, "auto_init":True})
    assert shared_book_name(api.rows[target]) == result["displayName"]
    again = create_shared_book(api, "ALICE", result["displayName"])
    assert again == {**result, "created":False}
    assert len(api.calls) == 3 and api.calls[-1][0] == "GET"


def test_readable_public_address_and_hash_preserve_distinct_names():
    api = FakeGitHub()
    names = ["MEAM 520 · 作业", "MEAM 520 · 实验", "meam 520 · 作业", "a"*200]
    results = [create_shared_book(api, "Alice", name, False) for name in names]
    assert len({r["repository"] for r in results}) == len(names)
    assert results[0]["repository"].startswith("alice/fangcun-meam-520-")
    assert all(r["private"] is False and len(r["repository"].split("/")[1]) <= 100 for r in results)
    first = create_shared_book(api, "Alice", "Café")
    retry = create_shared_book(api, "Alice", "Cafe\u0301")
    assert retry["repository"] == first["repository"] and not retry["created"]


@pytest.mark.parametrize("name", [None, "", "\t", "a"*350, "x\ny", "x\x00y", "x\ud800y"])
def test_invalid_display_name_rejected_before_any_request(name):
    api = FakeGitHub()
    with pytest.raises(CourseGitHubError, match="名称"):
        create_shared_book(api, "Alice", name)
    assert not api.calls


@pytest.mark.parametrize("visibility", ["private", 1, None, [], {}])
def test_visibility_is_explicitly_boolean(visibility):
    api = FakeGitHub()
    with pytest.raises(CourseGitHubError, match="私有或公开"):
        create_shared_book(api, "Alice", "A", visibility)
    assert not api.calls


@pytest.mark.parametrize("patch", [
    {"description":"ordinary project with same address"}, {"description":BOOK_MARKER + "不同的名字"},
    {"fork":True}, {"mirror_url":"https://example.com"}, {"archived":True}, {"disabled":True},
    {"private":False, "visibility":"public"}, {"private":True, "visibility":"internal"},
    {"private":None}, {"full_name":"someone-else/target"},
])
def test_existing_other_content_or_visibility_never_written_or_adopted(patch):
    api = FakeGitHub()
    result = create_shared_book(api, "Alice", "作业")
    row = api.rows[result["repository"]]
    row.update(patch)
    before = deepcopy(row)
    api.calls.clear()
    with pytest.raises(CourseGitHubError):
        create_shared_book(api, "Alice", "作业")
    assert row == before and [method for method, _, _ in api.calls] == ["GET"]


def test_success_response_lost_is_confirmed_without_a_second_create():
    api = FakeGitHub()
    api.drop_response = True
    result = create_shared_book(api, "Alice", "study plan")
    assert result["created"] is False and result["private"] is True
    assert [c[0] for c in api.calls] == ["GET", "POST", "GET"]
    assert len(api.rows) == 1


def test_ambiguous_readback_keeps_same_address_on_later_retry():
    api = FakeGitHub()
    api.drop_response = api.hide_created = True
    with pytest.raises(CourseGitHubError, match="相同名称"):
        create_shared_book(api, "Alice", "重试")
    assert len(api.rows) == 1
    api.hide_created = False
    result = create_shared_book(api, "Alice", "重试")
    assert result["repository"] in api.rows and not result["created"]
    assert [c[0] for c in api.calls] == ["GET", "POST", "GET", "GET"]


def test_concurrent_creators_confirm_one_atomic_name():
    api = FakeGitHub()
    api.first_gets = threading.Barrier(2)
    with ThreadPoolExecutor(max_workers=2) as pool:
        requests = [pool.submit(create_shared_book, api, "Alice", "课程", False) for _ in range(2)]
        results = [r.result(timeout=4) for r in requests]
    assert [r["created"] for r in sorted(results, key=lambda r:r["created"])] == [False, True]
    assert results[0]["repository"] == results[1]["repository"] and len(api.rows) == 1


def test_permission_error_never_falls_back_to_public():
    api = FakeGitHub()
    api.post_error = CourseGitHubError("Forbidden", status=403)
    with pytest.raises(CourseGitHubError, match="无权创建") as failure:
        create_shared_book(api, "Alice", "私有")
    assert failure.value.status == 403 and not api.rows
    assert [c[0] for c in api.calls] == ["GET", "POST"] and api.calls[-1][2]["private"] is True


@pytest.mark.parametrize("row", [{}, {"description":None}, {"description":"ordinary project"},
                                  {"description":BOOK_MARKER}, {"description":BOOK_MARKER + "a\nb"}])
def test_ordinary_or_damaged_marker_is_not_shown_as_book(row):
    assert shared_book_name(row) is None


def test_connect_via_link_sets_real_metadata_and_clears_missing_fields(monkeypatch):
    course = GitHubCourse("https://github.com/Alice/legacy")
    assert (course.book_name, course.book_private, course.book_can_admin) == (None, None, None)
    repo = {"default_branch":"main", "description":BOOK_MARKER + "笔记 原名",
            "private":True, "permissions":{"admin":False}}
    def read(method, endpoint):
        assert method == "GET"
        if endpoint == "":
            return repo
        raise CourseGitHubError("empty repository", status=409, empty=True)
    monkeypatch.setattr(course, "_request", read)
    assert course.tip() == ("main", "")
    assert (course.book_name, course.book_private, course.book_can_admin) == ("笔记 原名", True, False)
    repo.update(private=False, permissions={"admin":True})
    assert course.snapshot().head == ""
    assert (course.book_private, course.book_can_admin) == (False, True)
    repo.clear()
    repo.update(default_branch="main")
    assert course.tip() == ("main", "")
    assert (course.book_name, course.book_private, course.book_can_admin) == (None, None, None)
