"""Create a personal, name-addressed shared notebook in the signed-in GitHub account."""
import hashlib
import re
import unicodedata

from .course_github import BOOK_MARKER, CourseGitHubError, canonical_repository, shared_book_name


def _display_name(value):
    if not isinstance(value, str):
        raise CourseGitHubError("请输入共享笔记本名称。")
    name = unicodedata.normalize("NFC", value.strip())
    if shared_book_name({"description": BOOK_MARKER + name}) is None:
        raise CourseGitHubError(f"请输入一行有效的共享笔记本名称，最多 {350 - len(BOOK_MARKER)} 个字符。")
    return name


def _storage_name(name):
    # The digest includes exact display case, punctuation and non-ASCII characters.
    # GitHub names are case-insensitive and limited to 100 ASCII characters.
    ascii_form = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    readable = re.sub(r"[^a-z0-9]+", "-", ascii_form).strip("-")[:72].rstrip("-") or "book"
    digest = hashlib.sha256(name.encode("utf-8")).hexdigest()[:16]
    return f"fangcun-{readable}-{digest}"


def _confirmed(row, full_name, name, private, *, created):
    actual_name = row.get("full_name") if isinstance(row, dict) else None
    if not isinstance(actual_name, str) or actual_name.lower() != full_name:
        raise CourseGitHubError("GitHub 未能确认共享笔记本的地址，请刷新后重试。")
    if shared_book_name(row) != name or row.get("fork") or row.get("mirror_url"):
        raise CourseGitHubError("这个地址已被其他内容使用。请换一个共享笔记本名称，原有内容会保留。")
    expected_visibility = "private" if private else "public"
    if type(row.get("private")) is not bool:
        raise CourseGitHubError("GitHub 未能确认共享笔记本的可见性，请刷新后核对。")
    if row["private"] is not private or row.get("visibility", expected_visibility) != expected_visibility:
        raise CourseGitHubError("GitHub 上的可见性与本次选择不同。请到 GitHub 核对，方寸已停止分享。")
    if row.get("archived") or row.get("disabled"):
        raise CourseGitHubError("这个共享笔记本目前无法更新，请检查 GitHub 设置或换一个名称。")
    return {"repository": full_name, "displayName": name, "private": private,
            "url": "https://github.com/" + full_name, "created": created}


def create_shared_book(api, login, name, private=True):
    """Idempotent for the same account, display name and visibility, including concurrent requests.

    login must be the identity verified for this exact API client credential.
    A retry always checks the same personal address; no existing object is modified.
    """
    if type(private) is not bool:
        raise CourseGitHubError("请选择私有或公开共享笔记本。")
    name = _display_name(name)
    if not isinstance(login, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,38}", login):
        raise CourseGitHubError("请先登录 GitHub，再创建共享笔记本。")
    slug = _storage_name(name)
    target = canonical_repository(f"{login}/{slug}")
    endpoint = "/repos/" + target
    try:
        row = api.request("GET", endpoint)
    except CourseGitHubError as error:
        if error.status != 404:
            raise
    else:
        return _confirmed(row, target, name, private, created=False)

    try:
        row = api.request("POST", "/user/repos", {"name": slug, "description": BOOK_MARKER + name,
                                                 "private": private, "auto_init": True})
    except CourseGitHubError as error:
        # 422/409 can mean the other writer just won. A dropped response or a
        # server error can arrive *after* GitHub created the notebook.
        if error.status not in (0, 409, 422) and error.status < 500:
            if error.status == 403 and "频率" not in str(error):
                raise CourseGitHubError("当前 GitHub 账号无权创建此共享笔记本，请检查账号授权或机构限制。",
                                        status=error.status) from None
            raise
        try:
            row = api.request("GET", endpoint)
        except CourseGitHubError as check_error:
            if error.status in (409, 422) and check_error.status == 404:
                raise CourseGitHubError("GitHub 未允许创建此共享笔记本，请检查名称和账号权限后重试。",
                                        status=error.status) from None
            raise CourseGitHubError("暂时无法确认共享笔记本是否已创建。请用相同名称和可见性重试。",
                                    status=check_error.status) from None
        return _confirmed(row, target, name, private, created=False)
    return _confirmed(row, target, name, private, created=True)
