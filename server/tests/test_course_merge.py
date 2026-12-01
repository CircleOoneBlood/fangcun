from copy import deepcopy
import json

import pytest

from fangcun_server.course_merge import reconcile


def block(key, source=None, **fields):
    return {'id': key, 'type': 'markdown', 'source': source or key,
            'col': 0, 'row': 0, 'w': 12, 'h': 5, **fields}


def page(key, *blocks):
    return {'id': key, 'title': '页' + key, 'blocks': list(blocks)}


def note(*pages):
    return {'id': 'n', 'title': '力学', 'pages': list(pages)}


def conflicts(changes):
    return [change for change in changes if change['status'] == 'conflict']


def ids(items):
    return [item['id'] for item in items]


def select(side, changes):
    return {change['key']: side for change in conflicts(changes)}


def test_note_existence_and_delete_against_edit():
    base = note(page('a', block('one')))
    new = {**base, 'title': '修改'}
    assert reconcile(None, None, None) == (None, [])
    assert reconcile(base, base, base) == (base, [])
    for states, expected, side in [((None, new, None), new, 'local'), ((None, None, new), new, 'remote'),
                                  ((base, None, base), None, 'local'), ((base, base, None), None, 'remote'),
                                  ((base, None, None), None, 'both')]:
        merged, changes = reconcile(*states)
        assert merged == expected
        change, = changes
        assert (change['scope'], change['field'], change['status']) == ('note', 'existence', side)
    merged, changes = reconcile(base, None, new)
    assert merged is None and len(conflicts(changes)) == 1
    assert reconcile(base, None, new, select('remote', changes))[0] == new


def test_different_fields_blocks_unknown_metadata_and_no_input_mutation():
    base = note(page('p', block('one'), block('two')))
    local, remote = deepcopy(base), deepcopy(base)
    local['pages'][0]['blocks'][0].update(source='第一行\n第二行', col=1)
    remote['pages'][0]['blocks'][0].update(row=2, future={'items':[None, False]})
    remote['pages'][0]['blocks'][1]['source'] = '同学改了第二块'
    original = deepcopy((base, local, remote))
    merged, changes = reconcile(base, local, remote)
    assert not conflicts(changes)
    one, two = merged['pages'][0]['blocks']
    assert one['source'] == '第一行\n第二行' and one['col'] == 1 and one['row'] == 2
    assert one['future'] == {'items':[None, False]} and two['source'] == '同学改了第二块'
    assert len({change['key'] for change in changes}) == len(changes)
    for change in changes:
        assert change['scope'] == 'block' and change['pageId'] == 'p'
    assert (base, local, remote) == original
    json.dumps(changes, allow_nan=False)


def test_same_field_can_be_chosen_while_unrelated_changes_survive():
    base = note(page('p', block('one')))
    local, remote = deepcopy(base), deepcopy(base)
    local.update(title='本机标题', extra='保留')
    local['pages'][0]['blocks'][0]['source'] = 'local'
    remote['pages'][0]['blocks'][0].update(source='remote', h=8)
    merged, changes = reconcile(base, local, remote)
    conflict, = conflicts(changes)
    assert (conflict['field'], conflict['base'], conflict['local'], conflict['remote']) == ('source','one','local','remote')
    assert merged['pages'][0]['blocks'][0]['source'] == 'local'
    resolved, after = reconcile(base, local, remote, {conflict['key']: 'remote'})
    assert resolved['pages'][0]['blocks'][0] == block('one', 'remote', h=8)
    assert resolved['title'] == '本机标题' and resolved['extra'] == '保留' and changes == after


def test_explicit_null_differs_from_missing_and_json_boolean_differs_from_number():
    base = note(page('p', block('one')))
    base['config'] = {'value': True}
    local, remote = deepcopy(base), deepcopy(base)
    local['config']['value'] = 1
    remote['future'] = None
    merged, changes = reconcile(base, local, remote)
    assert type(merged['config']['value']) is int and merged['future'] is None
    item = next(c for c in changes if c['field'] == 'future')
    assert not item['basePresent'] and not item['localPresent'] and item['remotePresent']


def test_fast_forward_with_nested_add_delete_move_is_exact():
    base = note(page('p', block('one'), block('two')), page('q', block('three')))
    changed = note(page('q', block('one', '移入后编辑'), block('four')), page('r'))
    for states in [(base, base, changed), (base, changed, base)]:
        merged, changes = reconcile(*states)
        assert merged == changed and not conflicts(changes)
    assert reconcile(base, changed, changed)[0] == changed


def test_independent_insertions_and_reorders_are_symmetric():
    pages = {key:page(key) for key in 'abcdxy'}
    def ordered(keys):
        return note(*(pages[key] for key in keys))
    base = ordered('abcd')
    local = ordered('baxcd')
    remote = ordered('abydc')
    result, changes = reconcile(base, local, remote)
    assert not conflicts(changes)
    got = ids(result['pages'])
    assert got.index('b') < got.index('a') < got.index('x') < got.index('c')
    assert got.index('b') < got.index('y') < got.index('d') < got.index('c')
    assert result == reconcile(base, remote, local)[0]
    assert next(c for c in changes if c['field'] == 'order')['status'] == 'both'


def test_order_conflict_choice_keeps_exclusive_additions_from_both_sides():
    def ordered(keys):
        return note(page('p', *(block(key) for key in keys)))
    base, local, remote = ordered('abc'), ordered('baxc'), ordered('acyb')
    merged, changes = reconcile(base, local, remote)
    conflict, = conflicts(changes)
    assert (conflict['scope'], conflict['pageId'], conflict['field']) == ('page', 'p', 'order')
    for side, preferred in [('local','baxc'), ('remote','acyb')]:
        result, _ = reconcile(base, local, remote, {conflict['key']:side})
        got = ids(result['pages'][0]['blocks'])
        assert set(got) == set('abcxy') and [k for k in got if k in preferred] == list(preferred)


@pytest.mark.parametrize('entity', ['page','block'])
def test_deletion_against_change_preserves_selected_subtree(entity):
    base = note(page('p', block('a'), block('b')), page('q'))
    local, remote = deepcopy(base), deepcopy(base)
    remote['pages'][0]['blocks'][0]['source'] = '改了'
    if entity == 'page':
        local['pages'].pop(0)
    else:
        local['pages'][0]['blocks'].pop(0)
    chosen, changes = reconcile(base, local, remote)
    assert chosen == local
    conflict, = conflicts(changes)
    assert conflict['scope'] == entity and conflict['field'] == 'existence'
    assert reconcile(base, local, remote, select('remote', changes))[0] == remote


def test_delete_vs_reorder_is_a_choice():
    base = note(page('p', block('a'), block('b'), block('c')))
    local = note(page('p', block('a'), block('c')))
    remote = note(page('p', block('b'), block('a'), block('c')))
    got, changes = reconcile(base, local, remote)
    assert got == local
    conflict, = conflicts(changes)
    assert (conflict['blockId'],conflict['field']) == ('b','existence')
    assert reconcile(base, local, remote, select('remote', changes))[0] == remote


def test_block_move_merges_with_independent_content_change_even_into_new_page():
    base = note(page('p', block('a'), block('b')), page('q'))
    local = note(page('p', block('b')), page('q'), page('r', block('a')))
    remote = deepcopy(base)
    remote['pages'][0]['blocks'][0]['source'] = '编辑后'
    got, changes = reconcile(base, local, remote)
    assert not conflicts(changes)
    assert got['pages'][2]['blocks'] == [block('a', '编辑后')]
    move = next(c for c in changes if c['field']=='pageId')
    assert (move['blockId'], move['base'], move['local'], move['remote']) == ('a','p','r','p')


def test_conflicting_block_destinations_do_not_create_duplicates():
    base = note(page('p',block('a')),page('q'),page('r'))
    left = note(page('p'),page('q',block('a')),page('r'))
    right = note(page('p'),page('q'),page('r',block('a')))
    got, changes = reconcile(base, left, right)
    conflict, = conflicts(changes)
    assert conflict['field'] == 'pageId' and got == left
    assert reconcile(base,left,right,select('remote',changes))[0] == right


def test_independent_move_and_resize_cannot_produce_an_invalid_frame():
    base = note(page('p', block('a')))
    left = note(page('p', block('a', col=12)))
    right = note(page('p', block('a', w=24)))
    got, changes = reconcile(base,left,right)
    conflict, = conflicts(changes)
    assert conflict['field'] == 'horizontalFrame' and got == left
    assert reconcile(base,left,right,select('remote',changes))[0] == right


def test_rejects_mismatched_and_duplicate_ids():
    with pytest.raises(ValueError,match='同一'):
        reconcile(note(),{**note(),'id':'other'},None)
    with pytest.raises(ValueError,match='重复'):
        reconcile(None,None,note(page('p',block('a')),page('q',block('a'))))


def test_preview_includes_child_move_conflict_before_deleted_page_is_restored():
    base = note(page('p'), page('q', block('a')))
    left = note(page('q'))
    right = note(page('p', block('a')), page('q'))
    got, changes = reconcile(base, left, right)
    assert got == left
    items = conflicts(changes)
    assert {(c['scope'],c['field']) for c in items} == {('page','existence'),('block','existence')}
    restored, resolved = reconcile(base, left, right, select('remote', changes))
    assert restored == right and {c['key'] for c in conflicts(resolved)} == {c['key'] for c in items}


def test_switching_to_image_against_text_edit_keeps_content_and_type_together():
    base = note(page('p', block('a')))
    local = note(page('p', block('a', 'assets/' + 'a'*24 + '.png', type='image', row=3)))
    remote = note(page('p', block('a', '更新正文', h=7)))
    got, changes = reconcile(base, local, remote)
    item, = conflicts(changes)
    assert item['field'] == 'content' and got['pages'][0]['blocks'][0]['type'] == 'image'
    restored, _ = reconcile(base, local, remote, select('remote', changes))
    assert restored['pages'][0]['blocks'] == [block('a', '更新正文', row=3, h=7)]
