"""Register the application's CLI for the current account."""
from pathlib import Path
import shlex


def install_cli(project, bin_dir=None):
    launcher = project / 'scripts/fangcun'
    if not launcher.is_file() or not launcher.stat().st_mode & 0o111:
        raise ValueError('方寸安装缺少可执行的 CLI 入口')
    directory = (bin_dir or Path.home() / '.local/bin').expanduser()
    directory.mkdir(parents=True, exist_ok=True)
    target = directory.resolve() / 'fangcun'
    try:
        target.symlink_to(launcher)
    except FileExistsError:
        if not target.is_symlink() or target.resolve() != launcher.resolve():
            raise ValueError(f'该位置已有其他命令，请保留原文件：{target}') from None
    return {'installed': True, 'path': str(target), 'launcher': str(launcher)}


def cli_install_command(project, python):
    return shlex.join([python, str(project / 'scripts/install-cli.py')])
