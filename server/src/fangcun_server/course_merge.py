"""Three-way comparison of portable Fangcun notes, independent of Git and disk I/O."""
from copy import deepcopy
from heapq import heapify, heappop, heappush
from itertools import combinations


MISSING = object()
LABELS = {'title': '标题', 'source': '内容', 'type': '类型', 'row': '行', 'col': '列',
          'w': '宽度', 'h': '高度', 'locked': '锁定', 'caption': '图注',
          'displaySource': '显示图片', 'pageId': '所在页', 'order': '顺序',
          'existence': '增删', 'horizontalFrame': '水平位置与宽度', 'content': '类型与内容'}


def _public(value):
    return None if value is MISSING else deepcopy(value)


def _same(left, right):
    if left is right:
        return True
    if type(left) is bool or type(right) is bool:
        return False  # JSON booleans differ from 0 and 1.
    if isinstance(left, dict) and isinstance(right, dict):
        return left.keys() == right.keys() and all(_same(left[k], right[k]) for k in left)
    if isinstance(left, list) and isinstance(right, list):
        return len(left) == len(right) and all(_same(a, b) for a, b in zip(left, right))
    return left == right


def _status(base, local, remote):
    if _same(local, base):
        return None if _same(remote, base) else 'remote'
    if _same(remote, base):
        return 'local'
    return 'both' if _same(local, remote) else 'conflict'


def _may_survive(versions, moved):
    base, local, remote = versions
    if local is MISSING and remote is MISSING:
        return False
    if base is MISSING or (local is not MISSING and remote is not MISSING):
        return True
    return moved or not _same(base, remote if local is MISSING else local)


def _index(note):
    pages, blocks, locations = {}, {}, {}
    if note is not MISSING:
        if not isinstance(note.get('pages'), list):
            raise ValueError('笔记页列表无效')
        for page in note['pages']:
            if not isinstance(page, dict) or not isinstance(page.get('id'), str) or not isinstance(page.get('blocks'), list):
                raise ValueError('笔记页或 Block 列表无效')
            page_id = page['id']
            if page_id in pages:
                raise ValueError('笔记内存在重复的页 ID')
            pages[page_id] = page
            for block in page['blocks']:
                if not isinstance(block, dict) or not isinstance(block.get('id'), str):
                    raise ValueError('Block 缺少有效 ID')
                block_id = block['id']
                if block_id in blocks:
                    raise ValueError('笔记内存在重复的 Block ID')
                blocks[block_id] = block
                locations[block_id] = page_id
    return pages, blocks, locations


def _reordered_ids(base, side):
    # Members whose relative order changed with respect to any surviving base
    # member. A deletion on the other side must not silently discard that edit.
    original = {key: index for index, key in enumerate(base)}
    common = [key for key in side if key in original]
    changed = set()
    highest = -1
    for key in common:
        rank = original[key]
        if rank < highest:
            changed.add(key)
        highest = max(highest, rank)
    lowest = len(original)
    for key in reversed(common):
        rank = original[key]
        if rank > lowest:
            changed.add(key)
        lowest = min(lowest, rank)
    return changed


def _relative_change(base, side):
    common = set(base) & set(side)
    return [i for i in base if i in common] != [i for i in side if i in common]


def _core_order(base, local, remote, left_changed, right_changed):
    """Merge base IDs. Each changed pair takes precedence over its base relation."""
    if not (left_changed or right_changed):
        return base
    if local == remote and len(local) == len(base):
        return local
    if left_changed and not right_changed and len(local) == len(base):
        return local
    if right_changed and not left_changed and len(remote) == len(base):
        return remote
    ranks = [{key: i for i, key in enumerate(order)} for order in (local, remote)]
    # Every pair has exactly one direction. In a consistent total order its number
    # of predecessors is also its index. Duplicate ranks mean a cycle.
    predecessors = dict.fromkeys(base, 0)
    for first, second in combinations(base, 2):
        reversed_pair = any(first in rank and second in rank and rank[first] > rank[second]
                            for rank in ranks)
        predecessors[first if reversed_pair else second] += 1
    if len(set(predecessors.values())) != len(base):
        return None
    return sorted(base, key=predecessors.__getitem__)


def _with_insertions(core, local, remote, members):
    # Anchor each run of new IDs between its neighbours. Independent additions
    # at the same position break ties by stable ID in both peers' previews.
    old = set(core)
    edges = {key: set() for key in members}
    for first, second in zip(core, core[1:]):
        edges[first].add(second)
    for order in (local, remote):
        for first, second in zip(order, order[1:]):
            if first not in old or second not in old:
                edges[first].add(second)
    indegree = dict.fromkeys(members, 0)
    for destinations in edges.values():
        for key in destinations:
            indegree[key] += 1
    ready = [key for key in members if not indegree[key]]
    heapify(ready)
    result = []
    while ready:
        key = heappop(ready)
        result.append(key)
        for successor in edges[key]:
            indegree[successor] -= 1
            if not indegree[successor]:
                heappush(ready, successor)
    return result if len(result) == len(members) else None


def _prefer_order(primary, secondary, members):
    """Retain the chosen order plus every survivor exclusive to the other side."""
    primary_set = set(primary)
    before, pending = {}, []
    for key in secondary:
        if key in primary_set:
            before[key] = pending
            pending = []
        else:
            pending.append(key)
    result = []
    for key in primary:
        result.extend(before.get(key, []))
        result.append(key)
    result.extend(pending)
    return result + sorted(members - set(result))


class _Merge:
    def __init__(self, note_id, choices):
        self.note_id = note_id
        self.choices = choices
        self.changes = []

    def record(self, context, kind, field, versions, status):
        scope, page_id, block_id = context
        parts = [self.note_id, scope, block_id or page_id or self.note_id, kind, field]
        key = '/' + '/'.join(part.replace('~', '~0').replace('/', '~1') for part in parts)
        base, local, remote = versions
        self.changes.append({'key': key, 'scope': scope, 'noteId': self.note_id,
                             'pageId': page_id, 'blockId': block_id, 'field': field,
                             'label': LABELS.get(field, field), 'status': status,
                             'base': _public(base), 'local': _public(local), 'remote': _public(remote),
                             'basePresent': base is not MISSING, 'localPresent': local is not MISSING,
                             'remotePresent': remote is not MISSING})
        return self.choices.get(key, 'local')

    def value(self, context, kind, field, versions, force_conflict=False):
        base, local, remote = versions
        status = 'conflict' if force_conflict else _status(*versions)
        choice = self.record(context, kind, field, versions, status) if status else None
        selected = remote if status == 'remote' or (status == 'conflict' and choice == 'remote') else local
        return deepcopy(selected) if selected is not MISSING else MISSING

    def entity(self, context, versions, children=None, moved=False):
        base, local, remote = versions
        if local is MISSING or remote is MISSING:
            conflict = moved and base is not MISSING and (local is MISSING) != (remote is MISSING)
            return self.value(context, 'entity', 'existence', versions, conflict)
        if base is MISSING:
            self.record(context, 'entity', 'existence', versions, 'both')
            if _same(local, remote):
                return deepcopy(local)
            base = {}
        merged = {'id': local['id']}
        fields = (base.keys() | local.keys() | remote.keys()) - {'id', children}
        if (context[0] == 'block' and local.get('type') != remote.get('type')
                and 'image' in (local.get('type'), remote.get('type'))):
            # An image source refers to a validated asset; text from the other
            # version cannot be selected while keeping the image block type.
            content_fields = ('type', 'source', 'displaySource')
            content = [{k: obj[k] for k in content_fields if k in obj} if obj else MISSING
                       for obj in (base, local, remote)]
            if _status(*content) == 'conflict':
                merged.update(self.value(context, 'content', 'content', content))
                fields -= set(content_fields)
        if context[0] == 'block' and all('col' in obj and 'w' in obj for obj in (local, remote)):
            # A valid move and a valid resize can jointly cross the canvas edge.
            # Group them even if only a *nondefault* conflict choice crosses it.
            bounds = []
            for field in ('col', 'w'):
                left, right = local[field], remote[field]
                status = _status(base.get(field, MISSING), left, right)
                bounds.append(max(left, right) if status == 'conflict' else right if status == 'remote' else left)
            if sum(bounds) > 24:
                frames = [{k: obj[k] for k in ('col', 'w')} if 'col' in obj and 'w' in obj else MISSING
                          for obj in (base, local, remote)]
                merged.update(self.value(context, 'frame', 'horizontalFrame', frames, True))
                fields -= {'col', 'w'}
        for field in sorted(fields):
            versions = [obj.get(field, MISSING) for obj in (base, local, remote)]
            chosen = self.value(context, 'field', field, versions)
            if chosen is not MISSING:
                merged[field] = chosen
        return merged

    def order(self, context, sequences, members):
        base, local, remote = ([key for key in order if key in members] for order in sequences)
        old = set(base)
        left_core = [key for key in local if key in old]
        right_core = [key for key in remote if key in old]
        left_changed = _relative_change(base, left_core)
        right_changed = _relative_change(base, right_core)
        core = _core_order(base, left_core, right_core, left_changed, right_changed)
        ordered = _with_insertions(core, local, remote, members) if core is not None else None
        if ordered is None:
            choice = self.record(context, 'sequence', 'order', sequences, 'conflict')
            if choice == 'remote':
                return _prefer_order(remote, local, members)
            return _prefer_order(local, remote, members)
        if left_changed or right_changed:
            status = 'both' if left_changed and right_changed else 'local' if left_changed else 'remote'
            self.record(context, 'sequence', 'order', sequences, status)
        return ordered


def reconcile(base, local, remote, choices=None):
    """Return (merged_note_or_None, changes). Inputs and choices are never mutated.

    None denotes an absent note. All three snapshots must refer to the same note.
    Each conflict key accepts 'local' or 'remote'; unresolved conflicts preview
    the local version. Resolved conflicts retain their status in the change list.
    """
    choices = {} if choices is None else choices
    if any(value not in ('local', 'remote') for value in choices.values()):
        raise ValueError('冲突选择必须是 local 或 remote')
    notes = tuple(MISSING if value is None else value for value in (base, local, remote))
    if any(not isinstance(note, dict) or not isinstance(note.get('id'), str)
           for note in notes if note is not MISSING):
        raise ValueError('笔记缺少有效 ID')
    ids = {note['id'] for note in notes if note is not MISSING}
    if not ids:
        return None, []
    if len(ids) != 1:
        raise ValueError('只能比较同一 ID 的笔记')
    merge = _Merge(ids.pop(), choices)
    indices = [_index(note) for note in notes]
    note_context = ('note', None, None)
    merged = merge.entity(note_context, notes, 'pages')
    if local is None or remote is None:
        return _public(merged), merge.changes

    page_maps, block_maps, parent_maps = zip(*indices)
    page_reorders = [_reordered_ids(page_maps[0], side) for side in page_maps[1:]]
    block_reorders = set()
    for page_id, page in page_maps[0].items():
        base_ids = [block['id'] for block in page['blocks']]
        for side in page_maps[1:]:
            block_reorders.update(_reordered_ids(base_ids, [b['id'] for b in side.get(page_id, {}).get('blocks', [])]))
    merged_pages = {}
    possible_pages = set()
    for page_id in sorted(set().union(*page_maps)):
        versions = [pages.get(page_id, MISSING) for pages in page_maps]
        reordered = any(page_id in members for members in page_reorders)
        if _may_survive(versions, reordered):
            possible_pages.add(page_id)
        page = merge.entity(('page', page_id, None), versions, 'blocks', moved=reordered)
        if page is not MISSING:
            merged_pages[page_id] = page

    # Analyse every possible parent before applying the choices. A user choosing
    # to keep a deleted page can then resolve its child conflicts in the same preview.
    blocks_by_page = {key: {} for key in possible_pages}
    possible_blocks = {key: set() for key in possible_pages}
    for block_id in sorted(set().union(*block_maps)):
        versions = [blocks.get(block_id, MISSING) for blocks in block_maps]
        parents = [locations.get(block_id, MISSING) for locations in parent_maps]
        present_pages = [key for key in parents if key in possible_pages]
        if not present_pages:
            continue
        context = ('block', present_pages[0], block_id)
        base_page = parents[0]
        # A chosen page overrides a deletion of its entire subtree. Treat the
        # missing parent's children as their base versions, except actual moves.
        for side in (1, 2):
            if (versions[side] is MISSING and base_page in possible_pages
                    and base_page not in page_maps[side] and parents[3-side] == base_page):
                versions[side], parents[side] = versions[0], base_page
        if parents[1] is MISSING or parents[2] is MISSING:
            parent = next((key for key in parents[1:] if key is not MISSING), MISSING)
            destinations = {parent}
        elif parents[1] == parents[2] and (base_page is MISSING or base_page == parents[1]):
            parent = parents[1]
            destinations = {parent}
        else:
            parent = merge.value(context, 'parent', 'pageId', parents)
            destinations = set(parents[1:]) if _status(*parents) == 'conflict' else {parent}
        destinations &= possible_pages
        if not destinations:
            continue
        moved = block_id in block_reorders or (
            base_page is not MISSING and any(key != base_page for key in parents[1:] if key is not MISSING))
        if _may_survive(versions, moved):
            for destination in destinations:
                possible_blocks[destination].add(block_id)
        if base_page is MISSING and parent not in page_maps[0] and MISSING in versions[1:]:
            # The new page's existence entry already contains this new block.
            block = deepcopy(next(value for value in versions[1:] if value is not MISSING))
        else:
            block = merge.entity(context, versions, moved=moved)
        if block is not MISSING and parent in blocks_by_page:
            blocks_by_page[parent][block_id] = block

    for page_id in sorted(possible_pages):
        sequences = [[block['id'] for block in pages.get(page_id, {}).get('blocks', [])] for pages in page_maps]
        order = merge.order(('page', page_id, None), sequences, possible_blocks[page_id])
        if page_id in merged_pages:
            blocks = blocks_by_page[page_id]
            merged_pages[page_id]['blocks'] = [blocks[key] for key in order if key in blocks]
    page_order = merge.order(note_context, [list(pages) for pages in page_maps], possible_pages)
    merged['pages'] = [merged_pages[key] for key in page_order if key in merged_pages]
    return merged, merge.changes
