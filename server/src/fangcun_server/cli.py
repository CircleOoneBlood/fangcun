"""Fangcun command line: discover, read, validate and save bounded note edits."""
import argparse
import json
from pathlib import Path
import sys

from .cli_core import (SkillError, apply_plan, check_plan, edit_diff, emit, index,
                       json_file, layout_plan, project_path, registry_path, snapshot, write_plan)
from .preview_cache import release_preview, sweep_previews
from .cli_spec import VERSION, COMMANDS, GLOBAL_ARGUMENTS, add_arguments, catalog


class Parser(argparse.ArgumentParser):
    def error(self, message):
        emit({'error': message, 'code': 'usage', 'hint': 'fangcun --help / fangcun COMMAND --help'})
        raise SystemExit(2)


def parser():
    result = Parser(prog='fangcun', description='方寸 AI CLI · 读取笔记并通过本地服务保存编辑计划。',
                    epilog='命令结果为 JSON。全局选项放在子命令之前；用 --help-json 获取机器可读的命令参考。')
    result.add_argument('--version', action='version', version=f'fangcun {VERSION}')
    result.add_argument('--help-json', action='store_true', help='输出完整的 JSON 命令参考')
    add_arguments(result, GLOBAL_ARGUMENTS)
    sub = result.add_subparsers(dest='command')
    for spec in COMMANDS:
        cmd = sub.add_parser(spec['name'], help=spec['description'], description=spec['description'],
                             epilog='示例：' + spec['example'].replace('{cli}', 'fangcun'))
        add_arguments(cmd, spec['arguments'])
    return result


def preview(registry, plan, include_diff):
    ws, item, changed = check_plan(registry, plan)
    result = {'valid': True, 'workspace': ws['name'], 'note': item['title'],
              'operations': len(plan['operations']), 'pagesBefore': len(item['note']['pages']),
              'pagesAfter': len(changed['pages'])}
    if include_diff:
        result['changes'] = edit_diff(item['note'], changed, preview=True)
        result['baseSha256'] = plan['baseSha256']
    return result


def run(argv=None):
    command_parser = parser()
    args = command_parser.parse_args(argv)
    if args.help_json:
        emit(catalog())
        return
    if args.command is None:
        command_parser.error('请选择子命令')
    if getattr(args, 'block', None) is not None and args.page is None:
        command_parser.error('--block 需要 --page')

    registry = registry_path(args.registry)
    sweep_previews(registry.parent)
    if args.command == 'index':
        result = index(registry, args.query, args.workspace, args.limit)
    elif args.command == 'read':
        if args.full_note and args.block is not None:
            command_parser.error('--full-note 和 --block 不能同时使用')
        result = snapshot(registry, args.workspace, args.note, args.page, args.block, args.full_note)
        if args.out:
            path = Path(args.out).expanduser()
            with path.open('x', encoding='utf-8') as stream:
                stream.write(json.dumps(result, ensure_ascii=False, indent=2))
            result = {'snapshot': str(path.resolve()), 'workspace': result['workspace']['name'],
                      'note': result['note']['title'], 'scope': result['scope'],
                      'selectedPageId': result['selectedPageId'], 'selectedBlockId': result['selectedBlockId']}
    elif args.command == 'render':
        from .cli_render import render
        changes = None
        if args.layout is not None:
            changes = json.load(sys.stdin) if args.layout == '-' else json_file(args.layout)
            if not isinstance(changes, list):
                command_parser.error('--layout 需要 JSON 数组')
        result = render(registry, project_path(args.project), args.workspace, args.note,
                        args.page, args.block, args.out, args.scale, args.sha256, changes)
    elif args.command == 'release-preview':
        result = release_preview(registry.parent, args.preview_id)
    elif args.command == 'layout':
        if not args.dry_run and not args.base_sha256:
            command_parser.error('保存需要 --base-sha256；先用 read 或 layout --dry-run 获取版本')
        changes = json.load(sys.stdin) if args.changes == '-' else json_file(args.changes)
        plan = layout_plan(registry, args.workspace, args.note, args.page, changes, args.base_sha256)
        result = (preview(registry, plan, True) if args.dry_run else
                  apply_plan(registry, project_path(args.project), args.port or [8765, 8767], plan))
    elif args.command == 'write':
        if args.title is not None:
            if any(value is not None for value in (args.source_file, args.block, args.after, args.type)):
                command_parser.error('--title 不能与 Block 编辑参数同时使用')
            source = None
        else:
            if args.source_file is None or (args.block is not None and (args.after is not None or args.type is not None)):
                command_parser.error('需要 --source-file；更新 --block 时不能指定 --after 或 --type')
            source = sys.stdin.read() if args.source_file == '-' else Path(args.source_file).expanduser().read_text(encoding='utf-8')
        if not args.dry_run and not args.base_sha256:
            command_parser.error('保存需要 --base-sha256；请先用 read 或 write --dry-run 获取版本')
        plan = write_plan(registry, args.workspace, args.note, args.page, args.block, args.after,
                          source, args.type, args.title, args.base_sha256)
        result = (preview(registry, plan, True) if args.dry_run else
                  apply_plan(registry, project_path(args.project), args.port or [8765, 8767], plan))
    else:
        plan = json.load(sys.stdin) if args.plan == '-' else json_file(args.plan)
        result = (preview(registry, plan, args.diff) if args.command == 'check' else
                  apply_plan(registry, project_path(args.project), args.port or [8765, 8767], plan))
    emit(result)


def main():
    try:
        run()
    except SkillError as error:
        emit({'error': str(error), 'code': error.code, **error.details})
        return 1
    except (OSError, ValueError, KeyError, TypeError, AttributeError, ImportError, TimeoutError) as error:
        emit({'error': str(error), 'code': 'operation_failed'}); return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
