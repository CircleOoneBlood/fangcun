"""Test an installed desktop app and its own kernel from an empty working directory."""

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
from urllib.request import Request, urlopen
from uuid import uuid4

from websockets.sync.client import connect


def rpc(socket, method, payload=None):
    request_id = str(uuid4())
    socket.send(json.dumps({"id": request_id, "type": method, "payload": payload or {}}))
    deadline = time.monotonic() + 90
    while True:
        reply = json.loads(socket.recv(timeout=max(.1, deadline - time.monotonic())))
        if reply.get("id") == request_id:
            if reply.get("type") != "result":
                raise RuntimeError(f"{method}: {reply.get('error')}")
            return reply["payload"]


def health(origin):
    try:
        with urlopen(origin + "/api/health", timeout=1) as response:
            return json.load(response)
    except (OSError, ValueError):
        return {}


@contextmanager
def desktop(exe, directory, env):
    data = Path(env["FANGCUN_DATA_DIR"])
    process = subprocess.Popen([exe], env=env, cwd=directory)
    origin = None
    try:
        for _ in range(180):
            if process.poll() is not None:
                raise RuntimeError(f"Desktop exited on startup: {process.returncode}")
            for port in (8765, 8767):
                candidate = f"http://127.0.0.1:{port}"
                info = health(candidate)
                if info.get("app") == "fangcun" and Path(info["dataDir"]).samefile(data):
                    origin = candidate
                    root = Path(info["projectRoot"])
                    break
            if origin:
                break
            time.sleep(.5)
        if not origin:
            raise RuntimeError("Installed desktop did not start its backend")
        with urlopen(origin + "/api/session", timeout=5) as response:
            session = json.load(response)
            cookie = response.headers["Set-Cookie"].split(";", 1)[0]
        python = root / ("runtime/python.exe" if os.name == "nt" else "runtime/bin/python3")
        assert python.samefile(session["python"]), session
        gh = root / 'runtime/github-cli' / ('gh.exe' if os.name == 'nt' else 'gh')
        assert subprocess.check_output([str(gh), '--version'], text=True, timeout=15).startswith('gh version ')
        with urlopen(origin + "/", timeout=5) as response:
            assert 'id="root"' in response.read().decode()
        with connect(origin.replace("http:", "ws:") + "/api/ws", origin=origin,
                     additional_headers={"Cookie": cookie}, open_timeout=10) as socket:
            yield socket, python, origin, cookie
    finally:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=25)
        if origin:
            for _ in range(100):
                if not health(origin):
                    break
                time.sleep(.2)
            else:
                raise RuntimeError("Owned backend survived desktop exit")


def verify(exe, directory):
    data = directory / "用户数据"
    data.mkdir()
    env = {**os.environ, "FANGCUN_DATA_DIR": str(data)}
    for key in ("FANGCUN_PROJECT", "FANGCUN_PYTHON", "PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV"):
        env.pop(key, None)
    code = "import sys, numpy as np\nprint(sys.executable)\nanswer = int(np.arange(7).sum() * 2)\nprint(answer)"
    plot = "import matplotlib.pyplot as plt\nprint(answer)\nplt.plot([0, 1], [0, answer])\nplt.show()"
    blocks = [{"id": key, "type": "code", "source": src, "row": i * 12,
               "col": 0, "w": 16, "h": 10} for i, (key, src) in enumerate([("calc", code), ("plot", plot)])]
    with desktop(exe, directory, env) as (socket, python, origin, cookie):
        workspace = rpc(socket, "workspace.create", {"name": "安装测试", "root": str(directory / "课程 笔记")})
        course = rpc(socket, "course.status", {"workspaceId": workspace["id"]})
        assert not course['repository'] and course['selected'] == [] and not course['authenticated'], course
        workspace["notes"] = [{"id": "sample", "title": "中文笔记", "pages": [
            {"id": "page", "title": "计算", "blocks": blocks}]}]
        rpc(socket, "workspace.save", {"id": workspace["id"], "revision": workspace["revision"], "workspace": workspace})
        run = {"workspaceId": workspace["id"], "noteId": "sample"}
        calc = rpc(socket, "kernel.run", {**run, "blockId": "calc", "code": code})
        lines = calc["stdout"].splitlines()
        assert len(lines) == 2 and lines[1] == "42" and python.samefile(lines[0]), calc
        result = rpc(socket, "kernel.run", {**run, "blockId": "plot", "code": plot})
        assert result["stdout"].strip() == "42", result
        image_url = next(output["resources"]["image/png"] for output in result["outputs"]
                         if "image/png" in output.get("resources", {}))
        with urlopen(Request(origin + image_url, headers={"Cookie": cookie}), timeout=5) as response:
            assert response.read(8) == b"\x89PNG\r\n\x1a\n"
    with desktop(exe, directory, env) as (socket, *_):
        restored = rpc(socket, "workspace.list")["workspaces"]
        note = next(w for w in restored if w["id"] == workspace["id"])["notes"][0]
        assert note["title"] == "中文笔记" and note["pages"][0]["blocks"][0]["source"] == code
        assert rpc(socket, "kernel.outputs", run)["calc"]["stdout"].splitlines()[-1] == "42"
    with subprocess.Popen([exe, "--smoke-test"], env=env, cwd=directory) as smoke:
        try:
            status = smoke.wait(timeout=120)
        except subprocess.TimeoutExpired:
            smoke.kill()
            smoke.wait(timeout=10)
            raise RuntimeError("Desktop did not finish its startup and save-on-close check in 120 seconds") from None
        if status != 0:
            raise RuntimeError("Desktop failed to reopen and close")
        assert json.loads((data / "smoke-saved.json").read_text(encoding="utf-8")) == {"saved": True, "pid": smoke.pid}
    print("Verified native frontend, bundled interpreter, saved Chinese note, persistent kernel and PNG.", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("executable", type=Path)
    exe = parser.parse_args().executable.resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="Fangcun Install QA ") as temp:
        try:
            verify(exe, Path(temp))
        except Exception:
            for logfile in Path(temp).rglob("desktop-server.log"):
                print(logfile.read_text(encoding="utf-8", errors="replace")[-8000:], flush=True)
            raise
