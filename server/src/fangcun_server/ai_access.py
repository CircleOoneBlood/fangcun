"""Catalog, portable Skill files and local onboarding instructions."""
from io import BytesIO
import os
from pathlib import Path
import shlex
import shutil
import sys
from zipfile import ZIP_DEFLATED, ZipFile

from .cli_install import cli_install_command
from .paths import default_data_dir
from .cli_spec import catalog, VERSION


CAPABILITIES = [
    {'id': 'read', 'title': '查找与读取', 'commands': ['index', 'read']},
    {'id': 'write', 'title': '预览与写入', 'commands': ['check', 'write', 'apply']},
    {'id': 'layout', 'title': '调整布局', 'commands': ['layout']},
    {'id': 'render', 'title': '渲染 PNG', 'commands': ['render', 'release-preview']},
]
SKILLS = [
    {'name': 'fangcun', 'title': '方寸使用指南',
     'description': '让 Agent 快速查阅方寸的功能、界面操作和 CLI 用法。',
     'files': ['SKILL.md', 'references/cli.md', 'agents/openai.yaml'],
     'includes': ['fangcun']},
    {'name': 'fangcun-format', 'title': '整理笔记',
     'description': '给 Agent 一份草稿、提纲或故事梗概，它会找到合适的笔记页，整理或扩写后保存到方寸。',
     'files': ['SKILL.md', 'references/formatting.md', 'references/editing.md', 'agents/openai.yaml'],
     'includes': ['fangcun-format']},
    {'name': 'fangcun-plan', 'title': '从聊天做笔记',
     'description': '把聊天内容做成方寸线框 Demo，用 Block 标出内容与排版。选定版式后再写入正文。',
     'files': ['SKILL.md', 'references/execution.md', 'agents/openai.yaml'],
     'includes': ['fangcun-plan']},
]


def bundled_skill(project, definition):
    root = project / 'skills'
    directory = root / definition['name']
    files = []
    for name in definition['files']:
        path = directory / name
        if not path.is_file() or not path.resolve().is_relative_to(root.resolve()) or path.stat().st_size > 200_000:
            continue
        files.append({'name': name, 'content': path.read_text(encoding='utf-8')})
    return files


def skill_archive(project, name):
    by_name = {skill['name']: skill for skill in SKILLS}
    if name not in by_name:
        raise KeyError(name)
    output = BytesIO()
    with ZipFile(output, 'w', compression=ZIP_DEFLATED) as archive:
        for member in by_name[name]['includes']:
            definition = by_name[member]
            files = bundled_skill(project, definition)
            if len(files) != len(definition['files']):
                raise FileNotFoundError(f'应用内置 Skill 文件不完整：{member}')
            for file in files:
                archive.writestr(f"{member}/{file['name']}", file['content'])
    return output.getvalue()


def access_info(project, data_dir, port):
    project, data_dir = Path(project).resolve(), Path(data_dir).resolve()
    windows = os.name == 'nt'
    launcher = project / 'scripts' / ('fangcun.cmd' if windows else 'fangcun')
    local = Path.home() / '.local/bin/fangcun'
    found = shutil.which('fangcun')
    on_path = bool(found and Path(found).resolve() == launcher.resolve())
    installed = not windows and local.is_symlink() and local.resolve() == launcher.resolve()
    entry = Path(found) if on_path else local if installed else launcher
    available = launcher.is_file() and (windows or os.access(launcher, os.X_OK))
    can_install = available and not windows and (project / 'scripts/install-cli.py').is_file()
    def quote_argument(path):
        if windows:
            return "'" + str(path).replace("'", "''") + "'"
        return shlex.quote(str(path))

    command = 'fangcun' if on_path else ('& ' if windows else '') + quote_argument(entry)
    registry = data_dir / '.registry.json'
    default_data = default_data_dir().resolve()
    prefix = command
    if data_dir != default_data:
        prefix += ' --registry ' + quote_argument(registry)
    if port not in (8765, 8767):
        prefix += f' --port {port}'

    skills_root = Path(os.environ.get('FANGCUN_SKILLS_DIR') or Path(os.environ.get('CODEX_HOME', Path.home()/'.codex'))/'skills').expanduser()
    bundles = {definition['name']: bundled_skill(project, definition) for definition in SKILLS}
    complete = {definition['name']: len(bundles[definition['name']]) == len(definition['files'])
                for definition in SKILLS}
    skills = []
    for definition in SKILLS:
        name = definition['name']
        files = bundles[name]
        included = definition['includes']
        skills.append({'name': name, 'title': definition['title'], 'description': definition['description'],
                       'path': str((project / 'skills' / name).resolve()),
                       'files': files, 'includes': included, 'available': all(complete[member] for member in included),
                       'installed': all((skills_root / member / 'SKILL.md').is_file() for member in included)})

    reference = catalog()
    for item in reference['commands']:
        item['example'] = item['example'].replace('{cli}', prefix)
    return {
        'cli': {'available': available, 'installed': available and (windows or installed or on_path), 'canInstall': can_install,
                'version': VERSION, 'path': str(entry), 'command': command, 'prefix': prefix,
                'installCommand': cli_install_command(project, sys.executable) if can_install else None},
        'reference': reference, 'capabilities': CAPABILITIES, 'skills': skills,
    }
