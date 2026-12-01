"""Apply an explicit set of edits to a slide's 24-column grid."""
import math

FRAME_KEYS = ('col', 'row', 'w', 'h')


def frame(block):
    return {key: block[key] for key in FRAME_KEYS}


def apply_layout(page, changes):
    from .cli_core import SkillError, text_block, unique

    def fail(message, **details):
        raise SkillError(message, 'invalid_layout', pageId=page['id'], **details)

    def editable(block_id):
        block = unique(page['blocks'], block_id, ('id',), 'Block')
        if block.get('locked'):
            fail('Block 已锁定', blockId=block_id)
        return block

    def rectangle(value, required=()):
        if not isinstance(value, dict) or set(value) - set(FRAME_KEYS) or not set(required) <= value.keys():
            fail('布局字段为 col、row、w、h；新增块须提供 col、row、w')
        for key, number in value.items():
            minimum = 0 if key in ('col', 'row') else 1
            if isinstance(number, bool) or not isinstance(number, (int, float)) or not math.isfinite(number) or number < minimum:
                fail(f'布局字段无效：{key}')
        return value

    if not isinstance(changes, list) or not changes:
        fail('布局需要非空的 changes 数组')
    fields = {
        'create': {'action', 'frame', 'type', 'source'},
        'place': {'action', 'blockId', 'frame'},
        'delete': {'action', 'blockId'},
        'align': {'action', 'blockIds', 'edge'},
    }
    for change in changes:
        action = change.get('action') if isinstance(change, dict) else None
        if not isinstance(action, str) or action not in fields or set(change) - fields[action]:
            fail('布局操作须为 create、place、delete 或 align')
        if action == 'create':
            target = rectangle(change.get('frame'), ('col', 'row', 'w'))
            value = {'type': change.get('type', 'markdown'), 'source': change.get('source', '')}
            if 'h' in target:
                value['h'] = target['h']
            block = text_block(value, target['row'], target['col'], target['w'])
            if 'h' in target:
                block['fixedHeight'] = True
            page['blocks'].append(block)
        elif action == 'place':
            block = editable(change.get('blockId'))
            target = rectangle(change.get('frame'))
            if not target:
                fail('place 须至少指定一个布局字段', blockId=block['id'])
            block.update(target)
            if 'h' in target:
                block['fixedHeight'] = True
        elif action == 'delete':
            page['blocks'].remove(editable(change.get('blockId')))
        else:
            ids = change.get('blockIds')
            edge = change.get('edge')
            if (not isinstance(ids, list) or not all(isinstance(block_id, str) for block_id in ids)
                    or len(set(ids)) < 2 or edge not in ('left', 'right', 'top', 'bottom')):
                fail('align 需要至少两个不同的 Block ID，以及 left、right、top 或 bottom')
            selected = [editable(block_id) for block_id in dict.fromkeys(ids)]
            axis, size = ('col', 'w') if edge in ('left', 'right') else ('row', 'h')
            if edge in ('left', 'top'):
                origin = min(block[axis] for block in selected)
                for block in selected:
                    block[axis] = origin
            else:
                end = max(block[axis] + block[size] for block in selected)
                for block in selected:
                    block[axis] = end - block[size]
