"""Build Fangcun's relocatable Python runtime on a native x64 release runner."""

import argparse
import hashlib
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path
from urllib.request import urlopen


HERE = Path(__file__).resolve().parent
RELEASE = "20261201"
PYTHON_VERSION = "3.12.16"
TARGETS = {
    "Windows": (
        "x86_64-pc-windows-msvc",
        "952f83b16f7e8023bac5e1c48dba9e4c1b9a14d63341eb5433c05869093acb97",
        Path("python.exe"),
    ),
    "Linux": (
        "x86_64-unknown-linux-gnu",
        "9c494efad4224aa6f6ed2e0083ff26abd2a743c6698451fd99758974b453a617",
        Path("bin/python3"),
    ),
}
STAMP = ".fangcun-runtime"


def download(archive, target):
    name = f"cpython-{PYTHON_VERSION}%2B{RELEASE}-{target}-install_only_stripped.tar.gz"
    url = f"https://github.com/astral-sh/python-build-standalone/releases/download/{RELEASE}/{name}"
    with urlopen(url, timeout=120) as response, archive.open("wb") as file:
        shutil.copyfileobj(response, file)


def clean_launchers(runtime, executable):
    # pip console scripts hard-code the temporary build path. Fangcun invokes
    # Python modules directly, including ipykernel in child processes.
    if sys.platform == "win32":
        launchers = runtime / "Scripts"
        if launchers.is_dir():
            shutil.rmtree(launchers)
    else:
        # Use a regular file so packaging tools can copy the interpreter
        # without needing to preserve or dereference its symlink.
        binary = executable.resolve(strict=True)
        executable.unlink()
        binary.rename(executable)
        for entry in executable.parent.iterdir():
            if entry != executable:
                entry.unlink()
    for cache in runtime.rglob("__pycache__"):
        if cache.is_dir():
            shutil.rmtree(cache)


def build(output, archive):
    system = platform.system()
    if system not in TARGETS or platform.machine().lower() not in {"amd64", "x86_64"}:
        raise SystemExit("Use a native x64 Windows or glibc Linux runner.")
    target, expected, relative_executable = TARGETS[system]
    lock = HERE / f"pylock.{system.lower()}.toml"
    if output.exists() and not (output / STAMP).is_file():
        raise SystemExit(f"Destination already exists and is not a generated Fangcun runtime: {output}")
    output.parent.mkdir(parents=True, exist_ok=True)

    # Build and verify outside the destination. A failed download, install or
    # kernel test leaves any previously staged runtime available to the bundler.
    with tempfile.TemporaryDirectory(prefix=".fangcun-build-", dir=output.parent) as directory:
        work = Path(directory)
        if archive is None:
            archive = work / "cpython.tar.gz"
            download(archive, target)
        with archive.open("rb") as file:
            if hashlib.file_digest(file, "sha256").hexdigest() != expected:
                raise SystemExit(f"CPython archive failed SHA-256 verification: {archive}")
        with tarfile.open(archive, "r:gz") as source:
            source.extractall(work, filter="data")
        runtime = work / "python"
        python = runtime / relative_executable
        subprocess.run([
            str(python), "-I", "-B", "-m", "pip", "--isolated", "--disable-pip-version-check",
            "install", "--no-compile", "--only-binary", ":all:", "-r", str(lock),
        ], check=True)
        clean_launchers(runtime, python)
        relocated = work / "Relocated Runtime"
        runtime.rename(relocated)
        user_dir = work / "user"
        user_dir.mkdir()
        env = {
            **os.environ, "PYTHONNOUSERSITE": "1", "PYTHONDONTWRITEBYTECODE": "1",
            "IPYTHONDIR": str(user_dir / "ipython"), "JUPYTER_CONFIG_DIR": str(user_dir / "jupyter"),
            "JUPYTER_RUNTIME_DIR": str(user_dir / "jupyter-runtime"),
            "MPLCONFIGDIR": str(user_dir / "matplotlib"),
        }
        env.pop("PYTHONHOME", None)
        env.pop("PYTHONPATH", None)
        subprocess.run([str(relocated / relative_executable), "-I", "-B", str(HERE / "smoke_runtime.py")],
                       env=env, cwd=user_dir, timeout=120, check=True)
        (relocated / STAMP).write_text(f"CPython {PYTHON_VERSION}+{RELEASE}\n", encoding="utf-8")
        previous = work / "previous"
        if output.exists():
            output.rename(previous)
        try:
            relocated.rename(output)
        except OSError:
            if previous.exists():
                previous.rename(output)
            raise
    print(f"Verified {system} runtime: {output / relative_executable}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True, help="Tauri runtime resource directory")
    parser.add_argument("--archive", type=Path, help="Use a cached, hash-verified native CPython archive")
    args = parser.parse_args()
    build(args.output.resolve(), args.archive)
