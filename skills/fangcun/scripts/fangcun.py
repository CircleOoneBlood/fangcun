#!/usr/bin/env python3
"""Compatibility entrypoint for the Fangcun skill; execution lives in the app CLI."""
import os
from pathlib import Path
import shutil
import sys

args = sys.argv[1:]
project = os.environ.get('FANGCUN_PROJECT')
for index, value in enumerate(args):
    if value == '--project' and index + 1 < len(args): project = args[index + 1]
    elif value.startswith('--project='): project = value.split('=', 1)[1]
if project:
    launcher = Path(project).expanduser() / 'scripts/fangcun'
else:
    launcher = Path(shutil.which('fangcun') or Path.home() / '.local/bin/fangcun')
if not launcher.is_file():
    import json
    print(json.dumps({'error': '未找到方寸 CLI，请从方寸设置 → AI 接入安装或指定 FANGCUN_PROJECT。'}, ensure_ascii=False))
    sys.exit(1)
os.execv(str(launcher), [str(launcher), *args])
