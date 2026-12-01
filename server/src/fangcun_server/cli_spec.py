"""Single source for CLI argument parsing and the AI-access reference UI."""
import argparse
import copy

VERSION = '0.3.0'
NOTE_TARGET = [
    {'flags': ['--workspace'], 'required': True, 'help': '工作区 ID、名称或绝对路径', 'metavar': 'WORKSPACE_ID'},
    {'flags': ['--note'], 'required': True, 'help': '笔记 ID、名称或路径；同名时使用 ID', 'metavar': 'NOTE_ID'},
]
PAGE = {'flags': ['--page'], 'help': '幻灯片 ID、从 1 开始的页码或标题；数字标题可用 ID 定位', 'metavar': 'PAGE'}
BLOCK = {'flags': ['--block'], 'help': 'Block ID，须同时提供 --page', 'metavar': 'BLOCK_ID'}

GLOBAL_ARGUMENTS = [
    {'flags': ['--registry'], 'help': '指定 .registry.json；默认从当前用户的方寸登记表发现工作区', 'metavar': 'PATH'},
    {'flags': ['--project'], 'help': '指定方寸应用目录，用于保存和渲染', 'metavar': 'PATH'},
    {'flags': ['--port'], 'help': '本地服务端口，可重复指定；默认 8765、8767', 'type': 'int', 'action': 'append', 'metavar': 'PORT'},
]
COMMANDS = [
    {'name': 'index', 'title': '查找笔记', 'mode': 'read', 'description': '列出工作区、笔记与幻灯片，按名称和正文检索。',
     'example': '{cli} index "关键词" --limit 30', 'output': '工作区、稳定 ID、路径、页码、摘要与匹配总数。',
     'arguments': [
         {'flags': ['query'], 'nargs': '?', 'default': '', 'help': '可选关键词，多个词用引号包在一起'},
         {'flags': ['--workspace'], 'help': '工作区 ID、名称或绝对路径', 'metavar': 'WORKSPACE_ID'},
         {'flags': ['--limit'], 'type': 'positive_int', 'default': 30, 'help': '最多返回多少条匹配，默认 30', 'metavar': 'N'},
     ]},
    {'name': 'read', 'title': '读取内容', 'mode': 'read', 'description': '读取已保存的笔记、指定幻灯片或指定 Block。',
     'example': '{cli} read --workspace WORKSPACE_ID --note NOTE_ID --page 6 --block BLOCK_ID',
     'output': '指定范围的内容、选中的稳定 ID 和带 baseSha256 的 plan。',
     'arguments': [*NOTE_TARGET, PAGE, BLOCK,
         {'flags': ['--full-note'], 'action': 'store_true', 'help': '指定页时仍返回完整笔记'},
         {'flags': ['--out'], 'help': '将 JSON 快照写入新文件', 'metavar': 'PATH'},
     ]},
    {'name': 'check', 'title': '检查编辑计划', 'mode': 'check', 'description': '检查目标、版本、锁定 Block 与排版冲突，不修改笔记。',
     'example': '{cli} check /tmp/fangcun-plan.json --diff', 'output': '计划是否有效、操作数量和页数；--diff 返回改动明细。',
     'arguments': [
         {'flags': ['plan'], 'help': '从 read 返回的 plan 构建的编辑计划 JSON；用 - 从标准输入读取', 'metavar': 'PLAN_JSON'},
         {'flags': ['--diff'], 'action': 'store_true', 'help': '列出内容变更和受影响的布局'},
     ]},
    {'name': 'apply', 'title': '保存编辑计划', 'mode': 'write', 'description': '通过方寸的保存服务执行计划，保留版本检查和事务写入。',
     'example': '{cli} apply /tmp/fangcun-plan.json', 'output': '保存状态、目标笔记路径、新版本与操作数量；不会运行笔记中的 Python。',
     'arguments': [{'flags': ['plan'], 'help': '已经检查且获用户授权的编辑计划 JSON；用 - 从标准输入读取', 'metavar': 'PLAN_JSON'}]},
    {'name': 'write', 'title': '写入指定位置', 'mode': 'write', 'description': '更新指定 Block、插入对照 Block、追加到指定幻灯片或修改页标题。',
     'example': '{cli} write --workspace WORKSPACE_ID --note NOTE_ID --page PAGE_ID --after BLOCK_ID --source-file /tmp/content.md --base-sha256 SHA256',
     'output': '已保存的页和 Block ID、新版 SHA256；--dry-run 返回结构化预览。',
     'arguments': [*NOTE_TARGET, {**PAGE, 'required': True}, BLOCK,
         {'flags': ['--after'], 'help': '在该 Block 下方插入，保留原文', 'metavar': 'BLOCK_ID'},
         {'flags': ['--source-file'], 'help': 'UTF-8 源码文件；用 - 从标准输入读取', 'metavar': 'PATH'},
         {'flags': ['--type'], 'choices': ['markdown', 'code'], 'help': '新 Block 类型；插入时默认继承原 Block 类型'},
         {'flags': ['--title'], 'help': '更新幻灯片标题', 'metavar': 'TEXT'},
         {'flags': ['--base-sha256'], 'help': 'read 返回的 baseSha256；保存时必填', 'metavar': 'SHA256'},
         {'flags': ['--dry-run'], 'action': 'store_true', 'help': '仅预览内容与排版变化'},
     ]},
    {'name': 'layout', 'title': '调整幻灯片布局', 'mode': 'write',
     'description': '在同一张幻灯片上批量创建、删除、定位、调整大小或对齐 Block。',
     'example': '{cli} layout --workspace WORKSPACE_ID --note NOTE_ID --page PAGE_ID /tmp/layout.json --dry-run',
     'output': '改动明细或实际保存的 ID 和 SHA256。24 列网格，col/row 为左上角，w/h 为宽高。',
     'arguments': [*NOTE_TARGET, {**PAGE, 'required': True},
         {'flags': ['changes'], 'help': '布局操作 JSON 数组；- 从标准输入读取', 'metavar': 'LAYOUT_JSON'},
         {'flags': ['--base-sha256'], 'help': 'read 返回的 baseSha256；保存时必填', 'metavar': 'SHA256'},
         {'flags': ['--dry-run'], 'action': 'store_true', 'help': '检查最终布局，不写入'},
     ]},
    {'name': 'render', 'title': '导出 Block 图片', 'mode': 'read', 'description': '用方寸渲染器把一个或多个指定 Block，或整张幻灯片导出成 PNG。',
     'example': '{cli} render --workspace WORKSPACE_ID --note NOTE_ID --page PAGE_ID --block BLOCK_ID --block ANOTHER_BLOCK_ID',
     'output': 'PNG 路径、尺寸、版本和警告。临时预览同时返回 previewId 和 expiresAt。',
     'arguments': [*NOTE_TARGET, {**PAGE, 'required': True},
         {**BLOCK, 'action': 'append', 'help': '可重复；按选中 Block 的外接区域导出，保留原位置与间距'},
         {'flags': ['--out'], 'help': '持久导出到新 PNG；省略时生成一小时临时预览', 'metavar': 'PATH'},
         {'flags': ['--layout'], 'help': '在图片里预览布局 JSON 数组；- 从标准输入读取', 'metavar': 'LAYOUT_JSON'},
         {'flags': ['--sha256'], 'help': '可选。只渲染对应的已保存版本', 'metavar': 'SHA256'},
         {'flags': ['--scale'], 'type': 'int', 'choices': [1, 2, 3], 'default': 2, 'help': '输出倍率，默认 2'},
     ]},
    {'name': 'release-preview', 'title': '释放临时 PNG', 'mode': 'read',
     'description': '立即删除已查看的临时渲染图片。',
     'example': '{cli} release-preview PREVIEW_ID', 'output': '释放结果。',
     'arguments': [{'flags': ['preview_id'], 'help': 'render 返回的 previewId', 'metavar': 'PREVIEW_ID'}]},
]
LAYOUT_CHANGES = [
    {'action': 'create', 'frame': {'col': 0, 'row': 0, 'w': 12, 'h': 14}, 'type': 'markdown', 'source': ''},
    {'action': 'place', 'blockId': 'BLOCK_ID', 'frame': {'col': 12, 'row': 0, 'w': 12, 'h': 14}},
    {'action': 'align', 'blockIds': ['BLOCK_A', 'BLOCK_B'], 'edge': 'top'},
    {'action': 'delete', 'blockId': 'BLOCK_ID'},
]
OPERATIONS = [
    {'name': 'layout-blocks', 'description': '对指定页应用一组布局操作，按最终排版检查冲突'},
    {'name': 'append-block', 'description': '在指定幻灯片末尾追加 Markdown 或 Python Block'},
    {'name': 'insert-after-block', 'description': '在原 Block 下方插入对照版本，保留原内容'},
    {'name': 'update-block', 'description': '更新指定的未锁定文字或代码 Block'},
    {'name': 'set-page-title', 'description': '修改独立的幻灯片标题'},
    {'name': 'append-page', 'description': '在笔记末尾追加幻灯片'},
]


def positive_int(value):
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError('必须大于 0')
    return number


def add_arguments(parser, definitions):
    for definition in definitions:
        options = copy.deepcopy(definition)
        flags = options.pop('flags')
        if 'type' in options:
            options['type'] = {'int': int, 'positive_int': positive_int}[options['type']]
        parser.add_argument(*flags, **options)


def catalog():
    return copy.deepcopy({'schemaVersion': 1, 'version': VERSION, 'globalArguments': GLOBAL_ARGUMENTS,
                          'commands': COMMANDS, 'operations': OPERATIONS,
                          'layout': {'columns': 24, 'rowHeight': 12, 'pageWidth': 800,
                                     'changes': LAYOUT_CHANGES,
                                     'alignmentEdges': ['left', 'right', 'top', 'bottom']},
                          'outputFormat': 'JSON',
                          'errorCodes': {'ambiguous_target': '使用候选 ID 重新定位',
                                         'target_not_found': '目标不存在，检查候选项',
                                         'stale_plan': '重新读取后再写入或渲染',
                                         'render_unavailable': '检查 Chromium 和方寸前端构建',
                                         'render_failed': '检查渲染错误',
                                         'layout_overlap': '调整返回的冲突块坐标',
                                         'invalid_layout': '检查网格尺寸或锁定状态',
                                         'output_exists': '使用新的输出路径',
                                         'invalid_output': '使用 .png 文件名'},
                           'exitCodes': {'0': '成功', '1': '执行失败或结果未确认', '2': '参数错误'}})
