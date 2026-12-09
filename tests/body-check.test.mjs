import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkIssueBody, checkPrBody } from '../skills/git-workflow/scripts/check-body.mjs';

const script = join(import.meta.dirname, '..', 'skills/git-workflow/scripts/check-body.mjs');
const fold = (summary, text) => `<details>\n<summary>${summary}</summary>\n\n${text}\n\n</details>`;
const issue = (over = {}) => [
  '## 요약', '', over.summary ?? '- 바뀌는 것: 목록 화면이 빨라진다.\n- 영향: 운영자 화면.\n- 이유: 느리다는 의견이 있다.', '',
  '## 진행 상황', '', '- 지금: 1. 조사 (진행)\n- 다음: 구현 에이전트 — 구현\n- 차단 요인: 없음', '',
  '## 목표', '', '운영자가 목록을 기다리지 않는다.', '',
  '## 현재 동작과 변경 후 동작', '', fold('동작 1행', '| 구분 | 현재 동작(확인) | 변경 후 동작(합의) |\n| --- | --- | --- |\n| 목록 | 느리다 | 빠르다 |'), '',
  '## 영향 범위', '', fold('대상 1곳', '| 대상 | 바뀌는 것 | 관련 동작 |\n| --- | --- | --- |\n| 목록 API | 캐시 | 목록 |'), '',
  '## 달성 조건', '', over.ac ?? '- [ ] AC-01: 목록 화면의 응답 시간이 2초 이내인가?', '',
  '### 확인 사례(TC)', '', '- [ ] TC-01-1 · 성능 · 100건 목록의 응답이 2초 이내인가?\n  - 확인 방법: 100건 fixture 로 측정. 기대: 2초 이내', '',
  '## 계획', '', over.plan ?? fold('계획 1단계', '| 단계 | 할 일 | 끝나는 조건 | AC | 운영 접근 | 수행 주체 | 상태 |\n| --- | --- | --- | --- | --- | --- | --- |\n| 1 | 조사 | 원인 확인 | AC-01 | 없음 | 구현 에이전트 | 진행 |\n\n전달: 배포 없음.'), '',
  '## 남은 결정', '', '- D1 기준값을 2초로 하는가?', '',
  '## 참고 링크', '', fold('참고 링크 1줄', '- 확인된 참고 링크 없음'), '',
  '## 사용자 요청 원문', '', fold('사용자 요청 원문', '> 목록이 느려.'), '',
].join('\n');
const pr = (over = {}) => [
  ...(over.first ?? []),
  '## 요약', '', over.summary ?? '- 바뀌는 것: 목록 API 가 캐시를 쓴다.\n- 리뷰어가 볼 곳: 캐시 만료 시간은 AI 가 정했고 확인 전이다.\n- 상태: 자체 검증 · HEAD `abc1234` · 독립 검토 전', '',
  '## Issue와 해결 범위', '', '- 관련 Issue: Refs: #12\n- 해결 범위: AC-01', '',
].join('\n');

test('issue body within the rules passes', () => {
  assert.deepEqual(checkIssueBody(issue()), []);
});

test('a long summary or a long AC line does not fail', () => {
  assert.deepEqual(checkIssueBody(issue({ summary: `- 바뀌는 것: ${'가'.repeat(401)}` })), []);
  assert.deepEqual(checkIssueBody(issue({ ac: `- [ ] AC-01: ${'가'.repeat(121)}인가?` })), []);
  assert.deepEqual(checkPrBody(pr({ summary: `- 바뀌는 것: ${'가'.repeat(401)}\n- 리뷰어가 볼 곳: 없음\n- 상태: 자체 검증` })), []);
});

test('issue body without the summary section fails', () => {
  const errors = checkIssueBody(issue().replace(/^## 요약\n[\s\S]*?(?=^## 진행 상황)/m, ''));
  assert.deepEqual(errors, ['첫 절이 「요약」이 아님: 「진행 상황」']);
});

test('issue summary with a link or a number reference fails', () => {
  const errors = checkIssueBody(issue({ summary: '- 바뀌는 것: [PR 74](https://github.com/o/r/pull/74) 참고.\n- 영향: AC-01, #12' }));
  assert.ok(errors.some(e => e.includes('링크가 있음')), errors.join('\n'));
  assert.ok(errors.some(e => e.includes('번호 참조가 있음')), errors.join('\n'));
});

test('AC line with more than one sentence fails', () => {
  const errors = checkIssueBody(issue({ ac: '- [ ] AC-01: 응답 시간이 2초 이내인가? 원래 1초였으나 요청자가 2초로 정함.' }));
  assert.ok(errors.some(e => e === 'AC-01 줄이 한 문장이 아님'), errors.join('\n'));
});

test('AC line with a change date fails', () => {
  const dated = checkIssueBody(issue({ ac: '- [ ] AC-01: 응답 시간이 2초 이내인가 (2026-11-20 기준값 변경)?' }));
  assert.ok(dated.some(e => e.includes('AC-01 줄에 날짜가 있음')), dated.join('\n'));
});

test('AC line may end with the scope-added marker and may be checked', () => {
  assert.deepEqual(checkIssueBody(issue({ ac: '- [x] AC-01: 목록 화면의 응답 시간이 2초 이내인가? (12-01 추가)' })), []);
});

test('unfolded plan table fails and names the section', () => {
  const errors = checkIssueBody(issue({ plan: '| 단계 | 할 일 |\n| --- | --- |\n| 1 | 조사 |\n\n전달: 배포 없음.' }));
  assert.deepEqual(errors, ['접어야 할 절이 펼쳐져 있음: 「계획」']);
});

test('text after the folded block of a section fails', () => {
  const errors = checkIssueBody(issue({ plan: `${fold('계획 1단계', '| 단계 |\n| --- |\n| 1 |')}\n\n전달: 배포 없음.` }));
  assert.deepEqual(errors, ['접어야 할 절이 펼쳐져 있음: 「계획」']);
});

test('nested details inside one folded block still counts as folded', () => {
  const nested = fold('결정 기록 1건 · 최근 2026-12-01', `- 2026-12-01 D1 질문: 답(요청자)\n\n${fold('D1 배경 — 요지', '- 이유: 이유')}`);
  assert.deepEqual(checkIssueBody(`${issue()}\n## 결정 기록\n\n${nested}\n`), []);
});

test('a heading inside a code block is not a section', () => {
  const body = issue().replace('운영자가 목록을 기다리지 않는다.', '운영자가 목록을 기다리지 않는다.\n\n```markdown\n## 계획\n\n| 단계 |\n```');
  assert.deepEqual(checkIssueBody(body), []);
});

test('PR body whose first section is the summary passes', () => {
  assert.deepEqual(checkPrBody(pr()), []);
});

test('PR body whose first section is not the summary fails', () => {
  const errors = checkPrBody(pr({ first: ['## Issue와 해결 범위', '', '- 관련 Issue: Refs: #12', ''] }));
  assert.deepEqual(errors, ['첫 절이 「요약」이 아님: 「Issue와 해결 범위」']);
});

test('PR summary allows a link only on the status line', () => {
  const ok = pr({ summary: '- 바뀌는 것: 캐시를 쓴다.\n- 리뷰어가 볼 곳: 없음\n- 상태: 독립 검토 warn([검토 결과](https://github.com/o/r/pull/7#issuecomment-1)) · HEAD `abc1234` · 남은 일 없음' });
  assert.deepEqual(checkPrBody(ok), []);
  const bad = pr({ summary: '- 바뀌는 것: [문서](https://example.com) 를 고친다.\n- 리뷰어가 볼 곳: TC-01-1\n- 상태: 자체 검증' });
  assert.equal(checkPrBody(bad).length, 2);
});

test('CLI exits 1 with reasons on a failing body and 0 on a passing body', t => {
  const dir = mkdtempSync(join(tmpdir(), 'body-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'ok.md'), issue());
  writeFileSync(join(dir, 'long.md'), issue({ summary: `- 바뀌는 것: ${'가'.repeat(401)}`, ac: `- [ ] AC-01: ${'가'.repeat(121)}인가?` }));
  writeFileSync(join(dir, 'bad.md'), issue({ plan: '| 단계 |\n| --- |\n| 1 |' }));
  writeFileSync(join(dir, 'missing.md'), issue().replace(/^## 요약\n[\s\S]*?(?=^## 진행 상황)/m, ''));
  assert.match(execFileSync('node', [script, '--type', 'issue', join(dir, 'ok.md')], { encoding: 'utf8' }), /issue body ok/);
  assert.match(execFileSync('node', [script, '--type', 'issue', join(dir, 'long.md')], { encoding: 'utf8' }), /issue body ok/);
  assert.equal(spawnSync('node', [script, '--type', 'issue', join(dir, 'missing.md')], { encoding: 'utf8' }).status, 1);
  const failed = spawnSync('node', [script, '--type', 'issue', join(dir, 'bad.md')], { encoding: 'utf8' });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /접어야 할 절이 펼쳐져 있음: 「계획」/);
  assert.equal(spawnSync('node', [script, join(dir, 'ok.md')], { encoding: 'utf8' }).status, 2);
});

test('CLI still checks the body when it runs through a symlinked install path', t => {
  const dir = mkdtempSync(join(tmpdir(), 'body-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'bad.md'), issue({ plan: '| 단계 |\n| --- |\n| 1 |' }));
  symlinkSync(dirname(script), join(dir, 'scripts-link'));
  symlinkSync(script, join(dir, 'file-link.mjs'));
  for (const linked of [join(dir, 'scripts-link', 'check-body.mjs'), join(dir, 'file-link.mjs')]) {
    const failed = spawnSync('node', [linked, '--type', 'issue', join(dir, 'bad.md')], { encoding: 'utf8' });
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /접어야 할 절이 펼쳐져 있음: 「계획」/);
  }
});
