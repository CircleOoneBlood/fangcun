import assert from 'node:assert/strict';
import {test} from 'node:test';
import {compareLines} from '../src/course/line-diff.js';
import {matchingRepositories,updateRepositoryPage} from '../src/course/repositories.js';

test('keeps intervening matches, repeated lines, blank lines and trailing newline', () => {
  const old = '标题\n重复\nA\n重复\nB\n', next = '标题\n重复\nC\n重复\nD\n';
  const lines = compareLines(old, next);
  assert.deepEqual(lines.map(v => v.kind), ['same','same','remove','add','same','remove','add','same']);
  assert.equal(lines.filter(v => v.kind !== 'add').map(v => v.text).join('\n'), old);
  assert.equal(lines.filter(v => v.kind !== 'remove').map(v => v.text).join('\n'), next);
});

test('distinguishes a missing value from a present empty source', () => {
  assert.deepEqual(compareLines(null, ''), [{kind:'add',text:''}]);
  assert.deepEqual(compareLines('', null), [{kind:'remove',text:''}]);
});

test('large replacements keep every input line without a quadratic table', () => {
  const old = Array.from({length: 1000}, (_,i) => '前'+i).join('\n');
  const next = Array.from({length: 1100}, (_,i) => '后'+i).join('\n');
  const lines = compareLines(old, next);
  assert.equal(lines.filter(v => v.kind === 'remove').length, 1000);
  assert.equal(lines.filter(v => v.kind === 'add').length, 1100);
});

test('GitHub repository picker matches owner, name and pasted HTTPS links case-insensitively',()=>{
 const items=[{fullName:'Student/Lab',private:true,canPush:true},{fullName:'Student/Thesis',private:false,canPush:false}];
 for(const input of ['lab','STUDENT/LA','https://github.com/Student/Lab.git/'])assert.deepEqual(matchingRepositories(items,input),items.slice(0,1));
 assert.deepEqual(matchingRepositories(items,'  '),items);
 assert.deepEqual(matchingRepositories(items,'missing'),[]);
});
test('a fresh account list replaces old results; further pages refresh duplicates and keep order',()=>{
 const prior=[{fullName:'team/a',canPush:false},{fullName:'team/b',canPush:true}];
 const incoming=[{fullName:'team/a',canPush:true},{fullName:'team/c',canPush:false}];
 assert.deepEqual(updateRepositoryPage(prior,1,incoming),incoming);
 assert.deepEqual(updateRepositoryPage(prior,2,incoming),[incoming[0],prior[1],incoming[1]]);
 assert.equal(prior[0].canPush,false);
});

test('book selection hides unmarked projects and includes a previously connected legacy book', async()=>{
  const {availableBooks,bookTitle,matchingRepositories}=await import('../src/course/repositories.js');
  const entries=[
    {fullName:'Alice/tools',name:'tools',isNotebook:false},
    {fullName:'Alice/study-abc',name:'study-abc',displayName:'数学小组',isNotebook:true},
    {fullName:'Bob/legacy',isNotebook:false}
  ];
  assert.deepEqual(availableBooks(entries,'bob/LEGACY'),entries.slice(1));
  assert.deepEqual(availableBooks(entries,''),entries.slice(1,2));
  assert.equal(bookTitle(entries[1]),'数学小组');
  assert.equal(bookTitle(entries[2]),'legacy');
  assert.deepEqual(matchingRepositories(entries,'数学'),[entries[1]]);
});
test('joining uses a shareable link with no credential or writable file path', async()=>{
  const {joinLink,sharingError}=await import('../src/course/repositories.js');
  assert.equal(joinLink('Alice/book-one'),'https://github.com/Alice/book-one');
  assert.equal(joinLink('https://github.com/Alice/book-one/'),'https://github.com/Alice/book-one');
  for (const bad of ['','https://token@github.com/Alice/book-one','https://example.com/Alice/book-one','Alice/name/file']) {
    assert.equal(joinLink(bad),'');
  }
  assert.equal(sharingError(new Error('远端已变化，请重新查看差异再上传。')),'共享本已变化，请重新查看修改再分享。');
});
