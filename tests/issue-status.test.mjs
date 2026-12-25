import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FIELD_NAMES, collectIssue, findTranscript, main, parseIssueBody, parseProposals, readSession, renderAnswer, renderIssue, renderSession } from '../skills/issue-status/scripts/collect-status.mjs';

const body = `## 요약

- 바뀌는 것: 주문 취소를 고객이 직접 한다.

## 진행 상황

- 지금: 2. 취소 API (진행)
- 다음: 구현 에이전트 — 환불 연동
- 차단 요인: 없음

## 목표

고객이 상담 없이 주문을 취소한다.

## 달성 조건

- [x] AC-01: 결제 전 주문을 취소할 수 있는가?
- [ ] AC-02: 취소하면 환불이 시작되는가?
- [ ] TC-01-1 결제 전 취소
- [x] TC-02-1 환불 요청

## 계획

<details>
<summary>계획 3단계</summary>

| 단계 | 할 일 | 끝나는 조건 | AC | 운영 접근 | 수행 주체 | 상태 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 취소 화면 | 하위 A 가 닫힘 | AC-01 | 없음 | 구현 에이전트 | 완료(#11 닫힘) |
| 2 | 취소 API | 하위 B 가 닫힘 | AC-02 | 없음 | 구현 에이전트 | 진행(#12) |
| 3 | 환불 연동 | 환불 요청이 기록됨 | AC-02 | 읽기 | 구현 에이전트 | 보류(D1) |

</details>

## 남은 결정

- D1 환불을 즉시 할지 하루 뒤에 할지

\`\`\`markdown
## 목표
코드 블록 안의 제목은 절이 아니다.
- [ ] AC-09: 예시
\`\`\`
`;

test('parses the git-workflow issue form without reading fenced examples', () => {
  const p = parseIssueBody(body);
  assert.equal(p.form, true);
  assert.equal(p.goal, '고객이 상담 없이 주문을 취소한다.');
  assert.deepEqual(p.progress, { now: '2. 취소 API (진행)', next: '구현 에이전트 — 환불 연동', blocked: '없음' });
  assert.deepEqual(p.ac.map(a => [a.id, a.done]), [['AC-01', true], ['AC-02', false]]);
  assert.deepEqual(p.tc, { total: 2, done: 1, checkable: true });
  assert.deepEqual(p.plan.map(r => [r['단계'], r['상태']]), [['1', '완료(#11 닫힘)'], ['2', '진행(#12)'], ['3', '보류(D1)']]);
  assert.deepEqual(p.openDecisions, ['D1 환불을 즉시 할지 하루 뒤에 할지']);
  assert.equal(parseIssueBody('그냥 메모').form, false);
  const two = parseIssueBody('## 목표\nx\n## 달성 조건\n## 계획\n| 단계 | 할 일 | 상태 |\n| --- | --- | --- |\n| 8 | 새 일 | 대기 |\n\n이전 계획\n\n| 단계 | 할 일 | 상태 |\n| --- | --- | --- |\n| 1 | 옛 일 | 완료 |\n');
  assert.deepEqual(two.plan.map(r => r['단계']), ['8', '1']);
});

test('keeps the title of a folded block on its steps and reads step tables only', () => {
  const p = parseIssueBody(`## 목표
x
## 달성 조건
## 계획

| 단계 | 할 일 | 상태 |
| --- | --- | --- |
| 8 | 옵션 \\| 값 정리 | 대기 |

<details>
<summary>진행 안 함: 옛 설계의 1~2단계 (PR 폐기)</summary>

| 단계 | 할 일 | 상태 |
| --- | --- | --- |
| 1 | 옛 일 | 대기 |
| 2 | 옛 일 둘 | 완료 |

</details>

| 배포 뒤 확인 | 시점 | 대상 |
| --- | --- | --- |
| AC-01 | 배포 직후 | 운영 |
`);
  assert.deepEqual(p.plan.map(r => [r['단계'], r['할 일'], r['상태'], r['접힌 부분'] ?? null]), [
    ['8', '옵션 | 값 정리', '대기', null],
    ['1', '옛 일', '대기', '진행 안 함: 옛 설계의 1~2단계 (PR 폐기)'],
    ['2', '옛 일 둘', '완료', '진행 안 함: 옛 설계의 1~2단계 (PR 폐기)']]);
  const text = renderIssue({ repo: 'o/r', number: 1, title: 't', state: 'open', url: 'U', updatedAt: null, milestone: null, bodyChars: 0, parsed: p, parent: null, subs: [], related: [], notes: [] });
  assert.match(text, /- 1\. 옛 일 .*상태: 대기 \| 본문의 접힌 부분 제목: 진행 안 함: 옛 설계의 1~2단계 \(PR 폐기\)/);
  assert.doesNotMatch(text.split('\n').find(l => l.startsWith('- 8.')), /접힌 부분/);
});

// Dates are printed in the machine's time zone, so the expected day is computed the same way.
const localDay = iso => { const d = new Date(iso); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

function fixture(overrides = {}) {
  const calls = [];
  const request = async ({ endpoint }) => {
    calls.push(endpoint);
    if (overrides.fail?.(endpoint)) { const e = new Error('boom'); e.stderr = overrides.stderr ?? 'HTTP 403'; throw e; }
    if (endpoint === 'repos/o/r/issues/10') return [{ number: 10, title: '주문 취소', state: 'open', html_url: 'U', body, updated_at: '2026-12-20T01:00:00Z', ...(overrides.pr ? { pull_request: {} } : {}) }];
    if (endpoint.startsWith('repos/o/r/issues/10/sub_issues')) return [[{ number: 11, title: '취소 화면', state: 'closed', state_reason: 'completed', body: '' }], [{ number: 12, title: '취소 API', state: 'closed', state_reason: 'completed', body: '' }]];
    if (endpoint === 'repos/o/r/issues/10/parent') { const e = new Error('nf'); e.stderr = 'gh: No parent issue found (HTTP 404)'; throw e; }
    if (endpoint.startsWith('repos/o/r/issues/10/timeline')) return [[
      { event: 'labeled' },
      { event: 'cross-referenced', source: { issue: { number: 12, title: '하위는 뺀다', state: 'closed' } } },
      { event: 'cross-referenced', source: { issue: { number: 20, title: '환불 배포', state: 'open', body: '## 목표\n배포\n## 달성 조건\n- [ ] AC-01: 운영에 배포됐는가?\n## 진행 상황\n- 지금: 1. 배포 (대기)\n' } } },
      { event: 'cross-referenced', source: { issue: { number: 15, title: '취소 API 구현', state: 'closed', pull_request: { merged_at: '2026-12-19T03:00:00Z' } } } },
      { event: 'cross-referenced', source: { issue: { number: 7, title: '다른 저장소 문서', state: 'closed', state_reason: 'not_planned', repository: { full_name: 'o/docs' } } } },
    ]];
    throw new Error(`Unexpected ${endpoint}`);
  };
  return { request, calls };
}

test('collects live state next to what the body says', async () => {
  const f = fixture();
  const issue = await collectIssue({ repo: 'o/r', number: 10 }, f.request);
  assert.equal(issue.parent, null);
  assert.deepEqual(issue.subs.map(s => [s.number, s.state, s.mentionedInBody]), [[11, 'closed', true], [12, 'closed', true]]);
  assert.deepEqual(issue.related.map(r => [r.repo, r.number, r.isPr, r.merged, r.mentionedInBody]), [['o/r', 20, false, null, false], ['o/r', 15, true, true, false], ['o/docs', 7, false, null, false]]);
  assert.deepEqual(issue.related[0].ac, { done: 0, total: 1, open: ['AC-01 운영에 배포됐는가?'] });
  const text = renderIssue(issue);
  assert.match(text, /하위 이슈 \(실제 상태\. 닫힘 2\/2\)/);
  assert.match(text, /- 2\. 취소 API .*상태: 진행\(#12\)/);
  assert.match(text, /#20 \[열림\] 환불 배포 \| 이 이슈 본문에 언급 없음 \| 달성 조건 0\/1/);
  assert.ok(text.includes(`끝난 PR(최근 5건): #15 취소 API 구현 [PR 머지됨 ${localDay('2026-12-19T03:00:00Z')}]`), text);
  assert.match(text, /닫힌 이슈: o\/docs#7 다른 저장소 문서 \[닫힘\(진행 안 함\)\]/);
  assert.doesNotMatch(text, /코드 블록 안의 제목/);
});

test('a failed lookup is reported, never shown as empty', async () => {
  const partial = await collectIssue({ repo: 'o/r', number: 10 }, fixture({ fail: e => e.includes('/sub_issues') }).request);
  assert.equal(partial.subs, undefined);
  assert.match(renderIssue(partial), /하위 이슈: 조회 실패/);
  assert.match(partial.notes.join('\n'), /하위 이슈: 조회 실패 \(HTTP 403\)/);
  // Every optional lookup: a failure is named and its list is not printed as "(없음)" or as a count.
  const section = (text, title) => text.split('\n### ').find(part => part.startsWith(title)) ?? '';
  for (const [part, title, label] of [['/sub_issues', '하위 이슈', '하위 이슈'], ['/timeline', '이 이슈를 언급한 다른 이슈·PR', '연결 기록']]) {
    for (const stderr of ['gh: Not Found (HTTP 404)', 'gh: API rate limit exceeded for user ID 12345. (HTTP 403)', 'connect ETIMEDOUT']) {
      const issue = await collectIssue({ repo: 'o/r', number: 10 }, fixture({ fail: e => e.includes(part), stderr }).request);
      const text = renderIssue(issue);
      assert.equal(section(text, title).split('\n')[0], `${title}: 조회 실패`, stderr);
      assert.doesNotMatch(section(text, title), /없음|닫힘 \d|열림 \d/);
      assert.ok(section(text, '수집하지 못한 것').includes(`${label}: 조회 실패`), stderr);
    }
  }
  const noParentInfo = await collectIssue({ repo: 'o/r', number: 10 }, fixture({ fail: e => e.endsWith('/parent'), stderr: 'gh: Server Error (HTTP 502)' }).request);
  assert.equal(noParentInfo.parent, undefined);
  assert.match(renderIssue(noParentInfo), /상위 이슈: 조회 실패 \(gh: Server Error \(HTTP 502\)\)/);
  await assert.rejects(collectIssue({ repo: 'o/r', number: 10 }, fixture({ fail: e => e === 'repos/o/r/issues/10' }).request), /boom/);
  await assert.rejects(collectIssue({ repo: 'o/r', number: 10 }, fixture({ pr: true }).request), /not an issue/);
  await assert.rejects(collectIssue({ repo: 'bad repo', number: 10 }, fixture().request), /Invalid repo/);
});

const proposal = `결과부터 말한다.

**제안:** 환불을 하루 뒤에 한다
- 검토한 것: 결제사 문서, 지난달 취소 320건
- 판단: 즉시 환불은 실수 취소를 되돌릴 수 없다
- 선택하지 않으면: 실수로 취소한 고객이 다시 결제해야 한다
- 다른 의견을 내면: 대기 시간만 바꾸고 취소 API 는 그대로 쓴다

\`\`\`markdown
**제안:** 코드 블록 안의 예시는 제안이 아니다
- 검토한 것: 없음
\`\`\`

**제안:** 줄이 빠진 제안
- 판단: 이유만 있다
`;

test('reads proposals by their fixed names and reports missing lines', () => {
  const found = parseProposals(proposal);
  assert.deepEqual(found.map(p => p.title), ['환불을 하루 뒤에 한다', '줄이 빠진 제안']);
  assert.deepEqual(found[0].missing, []);
  assert.equal(found[0].fields['선택하지 않으면'], '실수로 취소한 고객이 다시 결제해야 한다');
  assert.deepEqual(found[1].missing, ['검토한 것', '선택하지 않으면', '다른 의견을 내면']);
  assert.deepEqual(parseProposals('**D5 제안: 담당자는 작성자로 한다.** 새 규칙이 아니다.\n\n**근거**\n- 이유: 표는 네 줄이 아니다').map(p => [p.title, p.missing.length]), [['담당자는 작성자로 한다. 새 규칙이 아니다.', 4]]);
  assert.deepEqual(parseProposals('**제안**: 그대로 둔다\n- 검토한 것: a\n- 판단: b\n- 선택하지 않으면: c\n- 다른 의견을 내면: d').map(p => [p.title, p.missing]), [['그대로 둔다', []]]);
  assert.deepEqual(parseProposals('**제안:** 번호로 쓴 네 줄\n1. 검토한 것: a\n2. 판단: b\n3. 선택하지 않으면: c\n4. 다른 의견을 내면: d').map(p => p.missing), [[]]);
});

test('finds the four lines after a table or blank lines, and stops at the next proposal', () => {
  const spaced = `**제안:** 환불 문구를 줄인다

| 안 | 길이 |
| --- | --- |
| 지금 | 세 줄 |

설명 한 문단.

- 검토한 것: 지금 문구 세 줄

- 판단: 길어서 읽지 않는다
  두 줄째 설명

- 선택하지 않으면: 문의가 계속 온다

- 다른 의견을 내면: 문구만 다시 쓴다

**제안:** 둘째 제안
- 판단: 둘째의 이유`;
  const found = parseProposals(spaced);
  assert.deepEqual(found.map(p => p.missing), [[], ['검토한 것', '선택하지 않으면', '다른 의견을 내면']]);
  assert.equal(found[0].fields['판단'], '길어서 읽지 않는다 두 줄째 설명');
  // A line the first proposal lacks is not taken from the next proposal.
  const shifted = parseProposals('**제안:** 첫째\n- 검토한 것: 가\n\n**제안:** 둘째\n- 판단: 둘째의 이유');
  assert.deepEqual(shifted.map(p => p.missing), [['판단', '선택하지 않으면', '다른 의견을 내면'], ['검토한 것', '선택하지 않으면', '다른 의견을 내면']]);
  assert.equal(shifted[0].fields['판단'], undefined);
  // A four-mark code block may hold a three-mark block; nothing inside it is a proposal.
  const nested = '````markdown\n예시:\n```\n**제안:** 코드 블록 안의 예시\n```\n- 판단: 예시의 줄\n````\n\n**제안:** 블록 밖의 제안\n- 판단: 실제 이유';
  assert.deepEqual(parseProposals(nested).map(p => p.title), ['블록 밖의 제안']);
  // An unclosed fence stays as text, and a shorter run later does not close it.
  assert.deepEqual(parseProposals('````\n**제안:** 열린 채 끝난 블록 뒤\n```\n- 판단: 이유').map(p => p.title), ['열린 채 끝난 블록 뒤']);
  // A long unclosed fence is read in one pass.
  const started = Date.now();
  parseProposals('`'.repeat(20000) + '\n' + 'x'.repeat(400000) + '\n**제안:** 긴 입력\n- 판단: 이유');
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
  assert.equal(found[1].fields['판단'], '둘째의 이유');
});

const row = (o, i) => JSON.stringify({ timestamp: `2026-12-20T0${i}:00:00Z`, ...o });
const transcript = [
  row({ type: 'user', message: { content: '주문 취소 기능을 만들자 <system-reminder>숨김</system-reminder>' } }, 1),
  row({ type: 'assistant', message: { content: [{ type: 'text', text: proposal }] } }, 1),
  row({ type: 'user', isSidechain: true, message: { content: '하위 에이전트의 말' } }, 2),
  row({ type: 'user', isMeta: true, message: { content: '도구가 넣은 말' } }, 2),
  row({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't0', content: 'ok' }] } }, 2),
  row({ type: 'user', message: { content: '<command-name>/model</command-name>\n<command-args>opus</command-args>' } }, 2),
  row({ type: 'user', message: { content: '<command-message>x</command-message>\n<command-name>/find-skills</command-name>\n<command-args>환불 스킬 찾아줘</command-args>' } }, 2),
  row({ type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'manual' } }, 3),
  row({ type: 'user', isCompactSummary: true, message: { content: 'This session is being continued' } }, 3),
  row({ type: 'attachment', attachment: { type: 'queued_command', humanTurn: true, prompt: '아니, 즉시 환불로 바꾸자', timestamp: '2026-12-20T04:00:00Z' } }, 4),
  row({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'AskUserQuestion', input: { questions: [{ question: '언제 배포할까요?', options: [{ label: '오늘' }, { label: '내일' }] }] } }] } }, 5),
  row({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: '내일' }] } }, 5),
  row({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'wrap_up', input: { ask: '환불 문구를 누가 정할까요?', actions: [{ label: '내가 정한다' }, { action: 'commit' }] } }] } }, 6),
  row({ type: 'assistant', message: { content: [{ type: 'text', text: '## 즉시 환불로 바꿨습니다.\n- [ ] AC-02: 환불이 시작되는가?\n| 표 | 물음? |\n- `D2`: 환불 문구는 누가 정할까요? (`나` / `팀`) — 권장: 나' }] } }, 6),
  '{broken',
].join('\n');

test('rebuilds the session flow across compaction from the transcript only', () => {
  const s = readSession(transcript);
  assert.deepEqual(s.timeline.filter(e => e.kind === 'user').map(e => [e.id, e.text, Boolean(e.midTurn)]), [
    ['U1', '주문 취소 기능을 만들자', false], ['U2', '/find-skills 환불 스킬 찾아줘', false], ['U3', '아니, 즉시 환불로 바꾸자', true]]);
  assert.deepEqual([s.users, s.proposals, s.compactions, s.badLines], [3, 2, 1, 1]);
  const text = renderSession(s, '(시험)');
  assert.ok(text.indexOf('[P1]') < text.indexOf('대화가 요약됨(수동)') && text.indexOf('대화가 요약됨(수동)') < text.indexOf('[U3]'));
  assert.match(text, /\[Q\] .*언제 배포할까요\? \(선택지: 오늘 \/ 내일\) → 답: 내일/);
  assert.match(text, /\[A\] 즉시 환불로 바꿨습니다\./);
  assert.match(text, /\[Q\] .*환불 문구를 누가 정할까요\? \(선택지: 내가 정한다\) → 답: 바로 다음 사용자 발화를 본다/);
  assert.deepEqual(text.split('\n').filter(l => l.includes('[A?]')), ['  [A?] `D2`: 환불 문구는 누가 정할까요? (`나` / `팀`) — 권장: 나']);
  assert.match(text, /빠진 줄: 검토한 것, 선택하지 않으면, 다른 의견을 내면/);
  assert.doesNotMatch(text, /하위 에이전트의 말|도구가 넣은 말|숨김|This session is being continued|\/model/);
});

test('keeps every prompt, also the same words sent again', () => {
  const again = [
    row({ type: 'user', message: { content: '다른 세션 보다 왔어. 여기 상황 정리해줘.' } }, 1),
    row({ type: 'assistant', message: { content: [{ type: 'text', text: '**제안:** A 로 한다\n- 검토한 것: a\n- 판단: b\n- 선택하지 않으면: c\n- 다른 의견을 내면: d' }] } }, 1),
    row({ type: 'user', message: { content: '응' } }, 2),
    row({ type: 'assistant', message: { content: [{ type: 'text', text: '**제안:** B 로 한다\n- 검토한 것: a\n- 판단: b\n- 선택하지 않으면: c\n- 다른 의견을 내면: d' }] } }, 2),
    row({ type: 'user', message: { content: '응' } }, 3),
    row({ type: 'user', message: { content: '다른 세션 보다 왔어. 여기 상황 정리해줘.' } }, 4),
  ].join('\n');
  const s = readSession(again);
  assert.deepEqual(s.timeline.filter(e => e.kind === 'user').map(e => [e.id, e.text]), [['U1', '다른 세션 보다 왔어. 여기 상황 정리해줘.'], ['U2', '응'], ['U3', '응'], ['U4', '다른 세션 보다 왔어. 여기 상황 정리해줘.']]);
  const text = renderSession(s, '');
  assert.ok(text.indexOf('[P2]') < text.indexOf('[U3]'), 'the second 응 answers the second proposal');
});

test('shows a decision asked without a question mark, and a plain first line', () => {
  const s = readSession([
    row({ type: 'user', message: { content: '구조 절을 어떻게 고칠까' } }, 1),
    row({ type: 'assistant', message: { content: [{ type: 'text', text: '**제안:** 표로 바꾼다\n\n표가 그림보다 고치기 쉽습니다.\n\n이 방향이 괜찮으면 한국어판과 영문판에 함께 반영하겠습니다.' }] } }, 1),
    row({ type: 'user', message: { content: '점심 먹고 올게' } }, 2),
    row({ type: 'assistant', message: { content: [{ type: 'text', text: '다녀오세요.' }] } }, 2),
  ].join('\n'));
  const lines = renderSession(s, '').split('\n');
  assert.ok(lines.includes('  [A] 제안: 표로 바꾼다'));
  assert.ok(lines.includes('  [A끝] 이 방향이 괜찮으면 한국어판과 영문판에 함께 반영하겠습니다.'));
  assert.ok(lines.includes('      - (빠진 줄: 검토한 것, 판단, 선택하지 않으면, 다른 의견을 내면)'));
  assert.equal(lines.filter(l => l.includes('[A끝]')).length, 1, 'a one-line answer has no separate last line');
});

test('stays under the size limit and says what it shortened or left out', () => {
  const turn = i => [
    row({ type: 'user', message: { content: `${i}번째 요청 ${'가'.repeat(300)}` } }, 1),
    row({ type: 'assistant', message: { content: [{ type: 'text', text: `${i}번째 답\n\n**제안:** ${i}번 안\n- 검토한 것: ${'나'.repeat(280)}\n- 판단: ${i}번 이유\n- 선택하지 않으면: ${'다'.repeat(280)}\n- 다른 의견을 내면: ${'라'.repeat(280)}\n\n어떻게 할까요?` }] } }, 1),
  ].join('\n');
  const s = readSession(Array.from({ length: 60 }, (_, i) => turn(i + 1)).join('\n'));
  const full = renderSession(s, '');
  assert.ok(full.length <= 40000, `default limit holds (${full.length})`);
  const short = renderSession(s, '', { maxChars: 31000 });
  assert.ok(short.length <= 31000, `limit holds, head lines and notices included (${short.length})`);
  assert.match(short, /주의: 기록이 길어 최근 사용자 발화 12개보다 앞의 기록은 줄였다/);
  assert.ok(short.includes('제안: 1번 안\n      - 판단: 1번 이유\n  [A] 1번째 답\n[U2]'), 'old events keep the title, the reason and the first line');
  assert.ok(short.slice(short.indexOf('[P60]')).includes('- 다른 의견을 내면: ') && short.slice(short.indexOf('[U60]')).includes('[A?] 어떻게 할까요?'), 'recent events stay whole');
  const tiny = renderSession(s, '', { maxChars: 9000 });
  assert.ok(tiny.length <= 9000, `limit holds when events are left out (${tiny.length})`);
  const dropped = Number(tiny.match(/주의: 길이 상한 때문에 맨 앞 사용자 발화 (\d+)개와 그 사이의 기록을 뺐다/)?.[1]);
  assert.ok(dropped > 0 && !tiny.includes('[U1]') && tiny.includes(`[U${dropped + 1}]`) && tiny.includes('[U60]'), `oldest first (${dropped})`);
  // One prompt with a long record: its lines stay, and the output says which prompt they belong to.
  const one = [row({ type: 'user', message: { content: '안 60개를 차례로 검토해줘' } }, 1), ...Array.from({ length: 60 }, (_, i) => turn(i + 1).split('\n')[1])].join('\n');
  const kept = renderSession(readSession(one), '');
  assert.ok(kept.length <= 40000 && kept.match(/^  \[P\d+\]/gm).length > 20, `the record of the last prompt is kept (${kept.length})`);
  assert.match(kept, /주의: 길이 상한 때문에 맨 앞 사용자 발화 1개와 그 사이의 기록을 뺐다\..*\n  \(바로 아래의 줄은 위에서 뺀 발화 U1 에 대한 기록이다\)\n  \[/);
  assert.doesNotMatch(kept, /최근 사용자 발화 12개보다 앞의 기록은 줄였다/, 'nothing was shortened, so the output does not say so');
  // Wherever the kept part starts, also at a summary line, the output says whose record it is.
  const summed = readSession([row({ type: 'user', message: { content: '안을 차례로 검토해줘' } }, 1), ...Array.from({ length: 20 }, (_, i) => turn(i + 1).split('\n')[1]),
    row({ type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto' } }, 2), ...Array.from({ length: 20 }, (_, i) => turn(i + 21).split('\n')[1])].join('\n'));
  const firstLines = maxChars => {
    const lines = renderSession(summed, '', { maxChars }).split('\n');
    const at = lines.findIndex(l => /^\[U\d+\]|^  \[|^---/.test(l));
    return [lines[at - 1], lines[at]];
  };
  let limit = 40000;
  while (limit > 4000 && /^--- /m.test(renderSession(summed, '', { maxChars: limit }))) limit -= 200;
  const starts = [];
  for (let max = limit; max <= limit + 200; max += 5) {
    const [note, first] = firstLines(max);
    assert.equal(note, '  (바로 아래의 줄은 위에서 뺀 발화 U1 에 대한 기록이다)', `limit ${max}`);
    starts.push(first.slice(0, 5));
  }
  assert.ok(starts.includes('--- 2'), `one of the limits starts the output at the summary line (${[...new Set(starts)].join(' | ')})`);
  // A long record that is shortened, cut inside one prompt's record, and says all three: the limit still holds.
  const many = readSession([row({ type: 'user', message: { content: '안 900개를 차례로 검토해줘' } }, 1), ...Array.from({ length: 900 }, (_, i) => turn(i + 1).split('\n')[1]),
    ...Array.from({ length: 13 }, (_, i) => row({ type: 'user', message: { content: `${i + 2}번째 요청` } }, 2))].join('\n'));
  for (let max = 39000; max <= 40000; max += 7) {
    const text = renderSession(many, '', { maxChars: max });
    assert.ok(text.length <= max && text.includes('앞의 기록은 줄였다') && text.includes('에 대한 기록이다'), `limit ${max}: ${text.length}`);
  }
  for (let n = 30; n <= 60; n++) {
    const sized = renderSession(readSession([row({ type: 'user', message: { content: '검토해줘' } }, 1), ...Array.from({ length: n }, (_, i) => turn(i + 1).split('\n')[1])].join('\n')), '');
    assert.ok(sized.length <= 40000, `${n} proposals: ${sized.length}`);
  }
  const none = renderSession(readSession(Array.from({ length: 60 }, (_, i) => turn(i + 1).split('\n')[1]).join('\n')), '');
  assert.ok(none.length <= 40000 && none.includes('주의: 길이 상한 때문에 맨 앞의 기록 일부를 뺐다.'), 'a record without prompts also says what it left out');
  assert.doesNotMatch(renderSession(readSession(turn(1)), ''), /주의:/);
});

test('prints times in the time zone of the machine and says which', () => {
  const script = fileURLToPath(new URL('../skills/issue-status/scripts/collect-status.mjs', import.meta.url));
  const code = `import(${JSON.stringify(script)}).then(async m => { const s = m.readSession(JSON.stringify({ type: 'user', timestamp: '2026-12-31T20:30:00Z', message: { content: 'x' } })); console.log(m.renderSession(s, '').split('\\n').at(-1)); console.log((await m.main(['--session', 'none'], {})).split('\\n')[0]); })`;
  const run = TZ => execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, TZ } });
  const seoul = run('Asia/Seoul'), la = run('America/Los_Angeles');
  assert.match(seoul, /^\[U1\] 2027-01-01 05:30 사용자: x\n.*시간대\(Asia\/Seoul\) 기준\)\n$/);
  assert.match(la, /^\[U1\] 2026-12-31 12:30 사용자: x\n.*시간대\(America\/Los_Angeles\) 기준\)\n$/);
});

test('does not read its own status screen as new proposals', () => {
  const screen = '## 지금 상태\n\n### 5. 답을 기다리는 것 (1건)\n\n**제안:** 환불을 하루 뒤에 한다\n- 검토한 것: a\n- 판단: b\n- 선택하지 않으면: c\n- 다른 의견을 내면: d\n\n다음에 무엇을 할까요?';
  const s = readSession([transcript, row({ type: 'user', message: { content: '상황 정리해줘' } }, 7), row({ type: 'assistant', message: { content: [{ type: 'text', text: screen }] } }, 7), row({ type: 'user', message: { content: '고마워' } }, 8)].join('\n'));
  assert.equal(s.proposals, 2);
  assert.match(renderSession(s, ''), /\[A\] \(issue-status 화면을 보여 줌\)\n\[U5\]/);
});

test('keeps recent prompts long and older prompts short', () => {
  const long = '가'.repeat(900);
  const rows = Array.from({ length: 14 }, (_, i) => JSON.stringify({ type: 'user', message: { content: `${i} ${long}` } })).join('\n');
  const users = readSession(rows).timeline.filter(e => e.kind === 'user');
  assert.equal(users[0].text.length, 200);
  assert.equal(users[13].text.length, 600);
});

test('finds only the transcript of the given session', async t => {
  const root = mkdtempSync(join(tmpdir(), 'issue-status-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'project-a'));
  writeFileSync(join(root, 'project-a', 'aaa-111.jsonl'), transcript);
  writeFileSync(join(root, 'project-a', 'bbb-222.jsonl'), row({ type: 'user', message: { content: '다른 세션의 말' } }, 1));
  assert.equal(findTranscript('aaa-111', root), join(root, 'project-a', 'aaa-111.jsonl'));
  assert.equal(findTranscript('zzz-999', root), null);
  assert.equal(findTranscript('../etc', root), null);
  const text = await main(['--session', join(root, 'project-a', 'aaa-111.jsonl')], {});
  assert.match(text, /이슈: 지정하지 않음/);
  assert.doesNotMatch(text, /다른 세션의 말/);
  assert.match(await main([], {}), /세션 기록: 찾지 못함 \(이 호스트는 세션 번호를 주지 않음\)/);
  await assert.rejects(main(['--repo', 'o/r'], {}), /go together/);
  // A path the user gave names another session: this conversation must not be used in its place.
  assert.match(await main(['--session', join(root, 'none.jsonl')], {}), /세션 기록: 찾지 못함 \(준 경로에 파일 없음: .*none\.jsonl\)\. 그 세션의 내용은 확인하지 못했다\. 지금 대화의 내용으로 채우지 않는다\.$/);
  await assert.rejects(main(['--repo', 'o/r', '--issue', '1e2'], {}), /--issue takes a number/);
});

test('prints the whole answer to one prompt on request', async t => {
  const rows = [
    row({ type: 'user', message: { content: '두 판의 설명이 같은 뜻인지 확인해줘' } }, 1),
    row({ type: 'assistant', message: { content: [{ type: 'text', text: 'D4 를 먼저 정리합니다.\n\n확인 결과: 두 판의 뜻이 같습니다.\n\n다음은 D5 입니다.' }] } }, 2),
    row({ type: 'assistant', message: { content: [{ type: 'text', text: '덧붙임: 한국어판에 오타가 하나 있습니다.' }] } }, 3),
    row({ type: 'user', message: { content: '다음' } }, 4),
  ].join('\n');
  const session = readSession(rows);
  assert.doesNotMatch(renderSession(session, ''), /확인 결과/);
  assert.match(renderSession(session, ''), /--answer U<번호>/);
  const answer = renderAnswer(session, 'U1');
  assert.match(answer, /^## 답 전문 \[U1\] .* 사용자: 두 판의 설명이 같은 뜻인지 확인해줘/);
  assert.match(answer, /확인 결과: 두 판의 뜻이 같습니다\.[\s\S]*덧붙임: 한국어판에 오타가 하나 있습니다\./);
  assert.match(renderAnswer(session, 'U2'), /이 발화 뒤에 답이 없다/);
  assert.match(renderAnswer(session, 'U9'), /그런 발화가 없다 \(사용자 발화는 U1~U2\)/);
  assert.match(renderAnswer(session, 'U1', { maxChars: 10 }), /주의: 답이 \d+자여서 뒤 10자만 낸다\. 앞부분은 뺐다\.\n가 하나 있습니다\.$/);
  const root = mkdtempSync(join(tmpdir(), 'issue-status-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 's.jsonl'), rows);
  const text = await main(['--session', join(root, 's.jsonl'), '--answer', 'U1,U9'], {});
  assert.match(text, /확인 결과: 두 판의 뜻이 같습니다\./);
  assert.match(text, /\[U9\]: 그런 발화가 없다/);
  assert.match(await main(['--session', join(root, 's.jsonl'), '--answer', 'U1,U2,U9,U3'], {}), /주의: 한 번에 세 개까지만 낸다\. 내지 않은 것: U3$/);
  assert.match(renderAnswer(readSession(''), 'U1'), /이 기록에 사용자 발화가 없다/);
  assert.doesNotMatch(text, /수집 결과/);
  // A lower-case id reads the same prompt.
  assert.equal(await main(['--session', join(root, 's.jsonl'), '--answer', 'u1'], {}), await main(['--session', join(root, 's.jsonl'), '--answer', 'U1'], {}));
  await assert.rejects(main(['--session', 'none', '--answer', 'U1'], {}), /needs a session transcript/);
  const long = readSession([row({ type: 'user', message: { content: `긴 요청 ${'가'.repeat(700)} 끝말` } }, 1), row({ type: 'assistant', message: { content: [{ type: 'text', text: '답' }] } }, 1)].join('\n'));
  assert.doesNotMatch(renderSession(long, ''), /끝말/);
  assert.match(renderAnswer(long, 'U1'), /### 발화 전체 \(708자\)\n긴 요청 가+ 끝말\n### 답\n답$/);
});

test('counts only what a person sent as a prompt', () => {
  const s = readSession([
    row({ type: 'user', turnOrigin: 'host_synthetic', promptSource: 'sdk', message: { content: 'Task (from the session that started this one):\nPR 본문을 고친다.\n\nBackground (from the session that started this one):\n끝나면 머지 여부를 묻는다.' } }, 0),
    row({ type: 'user', origin: { kind: 'human' }, message: { content: 'PR 본문을 고쳐줘' } }, 1),
    row({ type: 'assistant', message: { content: [{ type: 'text', text: 'PR 본문을 고쳤습니다.\n\n머지해도 될까요?' }] } }, 1),
    row({ type: 'user', origin: { kind: 'task-notification' }, message: { content: '<task-notification>\n<task-id>b1</task-id>\n</task-notification>' } }, 2),
    row({ type: 'user', turnOrigin: 'host_synthetic', promptSource: 'sdk', message: { content: '<side-sessions-event>None of the sessions you started is working now.</side-sessions-event>' } }, 2),
    row({ type: 'user', turnOrigin: 'sdk', promptSource: 'sdk', message: { content: '<cross-session-message from="x">다른 세션의 말</cross-session-message>' } }, 2),
    row({ type: 'user', turnOrigin: 'host_synthetic', message: { content: '앱이 만든 줄' } }, 2),
    row({ type: 'user', turnOrigin: 'sdk', message: { content: 'The app was quit while you were working. Please continue from where you left off.' } }, 2),
    row({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r1', content: "The user doesn't want to proceed with this tool use. To tell you how to proceed, the user said:\n파일 안의 글" }] } }, 2),
    row({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r2', is_error: true, content: 'grep: 1: To tell you how to proceed, the user said:\n오류 출력 안의 글' }] } }, 2),
    row({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r3', content: { text: '모양이 다른 결과' } }, { type: 'tool_result', tool_use_id: 'r4', content: [null] }] } }, 2),
    row({ type: 'assistant', message: { content: { text: '배열이 아닌 답' } } }, 2),
    row({ type: 'assistant', message: { content: [{ type: 'text', text: { 모양: '글이 아닌 답' } }] } }, 2),
    row({ type: 'attachment', attachment: { type: 'queued_command', prompt: '<task-notification>b2</task-notification>', origin: { kind: 'task-notification' } } }, 2),
    row({ type: 'user', message: { content: '[Request interrupted by user]' } }, 2),
    row({ type: 'user', origin: { kind: 'human' }, message: { content: '<bash-input>git status</bash-input><bash-stdout>nothing to commit</bash-stdout><bash-stderr></bash-stderr>' } }, 3),
    row({ type: 'user', origin: { kind: 'human' }, message: { content: '<artifact-view-context artifact="a1">보고 있는 화면</artifact-view-context>\n이 표를 고쳐줘' } }, 3),
    row({ type: 'attachment', origin: { kind: 'human' }, attachment: { type: 'queued_command', prompt: '<artifact-view-context artifact="a2">보고 있는 화면</artifact-view-context>\n<preview-annotation-context>표시한 곳</preview-annotation-context>\n잠깐, 제목도 고쳐줘' } }, 3),
    row({ type: 'attachment', origin: { kind: 'human' }, attachment: { type: 'queued_command', prompt: '<agent-message from="x">붙여 넣은 보고</agent-message> 이 보고가 맞아?' } }, 3),
    row({ type: 'user', origin: { kind: 'human' }, message: { content: '<project-context>\n내가 쓴 배경\n</project-context>' } }, 3),
    row({ type: 'user', message: { content: '<command-name>/pr-merge</command-name>\n<command-message>pr-merge</command-message>\n<command-args></command-args>' } }, 3),
    row({ type: 'user', message: { content: '<command-name>/model</command-name>\n<command-args></command-args>' } }, 3),
    row({ type: 'user', origin: { kind: 'human' }, message: { content: '<task-notification>b9</task-notification> 이 알림이 무슨 뜻이야?' } }, 4),
    row({ type: 'user', turnOrigin: 'sdk', promptSource: 'sdk', message: { content: '화면 없이 실행한 요청' } }, 4),
    row({ type: 'assistant', message: { content: [{ type: 'text', text: 'PR 을 머지했습니다.' }] } }, 4),
  ].join('\n'));
  assert.deepEqual(s.timeline.filter(e => e.kind === 'user').map(e => e.text), ['할 일: PR 본문을 고친다. 배경: 끝나면 머지 여부를 묻는다.'.replace('할 일: ', ''), 'PR 본문을 고쳐줘', '!git status', '이 표를 고쳐줘', '잠깐, 제목도 고쳐줘', '<agent-message from="x">붙여 넣은 보고</agent-message> 이 보고가 맞아?', '<project-context> 내가 쓴 배경 </project-context>', '/pr-merge', '<task-notification>b9</task-notification> 이 알림이 무슨 뜻이야?', '화면 없이 실행한 요청']);
  const text = renderSession(s, '');
  assert.match(text, /^사용자 발화 10개\(그 가운데 시작 지시 1개\) · /m);
  assert.match(text, /\[U1\] .* 시작 지시\(이 세션을 만든 세션이 보냄\): PR 본문을 고친다\. 배경: 끝나면/);
  assert.match(text, /\[A\?\] 머지해도 될까요\?\n\[U3\] .* 사용자: !git status\n/);
  assert.match(text, /\[U10\] .* 사용자: 화면 없이 실행한 요청\n  \[A\] PR 을 머지했습니다\./);
  assert.doesNotMatch(text, /side-sessions-event|다른 세션의 말|앱이 만든 줄|The app was quit|파일 안의 글|오류 출력 안의 글|모양이 다른|아닌 답|<task-id>|nothing to commit|보고 있는 화면|표시한 곳/);
  assert.match(renderAnswer(s, 'U1'), /^## 답 전문 \[U1\] .* 시작 지시\(이 세션을 만든 세션이 보냄\): /);
  assert.match(text, /읽는 법: .*「답하지 않고 넘김」과 「답하지 않고 닫음」은 승인이 아니다/);
  for (const sender of [{ origin: { kind: 'human' } }, { origin: { kind: 'task-notification' }, turnOrigin: 'scheduled' }]) {
    const scheduled = renderSession(readSession(row({ type: 'user', ...sender, message: { content: '<scheduled-task name="daily">매일 아침 상태를 정리해줘</scheduled-task>' } }, 1)), '');
    assert.match(scheduled, /^사용자 발화 1개\(그 가운데 시작 지시 1개\)[^]*\[U1\] .* 시작 지시\(예약 작업이 보냄\): 매일 아침 상태를 정리해줘$/m);
  }
  const queued = renderSession(readSession(row({ type: 'attachment', attachment: { type: 'queued_command', prompt: '<scheduled-task name="daily">점심 뒤에 다시 확인해줘</scheduled-task>', origin: { kind: 'task-notification' } } }, 1)), '');
  assert.match(queued, /\[U1\] .* 시작 지시\(예약 작업이 보냄\): 점심 뒤에 다시 확인해줘$/);
});

test('keeps what an answer asked when a notice starts another turn', () => {
  const notice = i => row({ type: 'user', origin: { kind: 'task-notification' }, message: { content: `<task-notification>\n<task-id>b${i}</task-id>\n</task-notification>` } }, 3);
  const said = text => row({ type: 'assistant', message: { content: [{ type: 'text', text }] } }, 3);
  const lines = rows => renderSession(readSession(rows.join('\n')), '').split('\n').filter(l => /^\[U|^  \[/.test(l)).map(l => l.replace(/^(\[U\d+\]) \S+ \S+ /, '$1 '));
  assert.deepEqual(lines([
    row({ type: 'user', message: { content: 'PR 본문을 고쳐줘' } }, 1),
    row({ type: 'assistant', message: { content: [{ type: 'text', text: '고치는 중입니다.\n\n먼저 볼까요?' }, { type: 'tool_use', id: 'k1', name: 'Skill', input: {} }] } }, 1),
    row({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'k1', content: 'ok' }] } }, 1),
    row({ type: 'user', isMeta: true, message: { content: '도구가 넣은 스킬 본문' } }, 1),
    said('PR 본문을 고쳤습니다.\n\n머지해도 될까요?\n\n괜찮으면 바로 머지하겠습니다.'),
    notice(1),
    said('백그라운드 테스트가 끝났습니다. 실패는 없습니다.'),
    row({ type: 'user', isMeta: true, message: { content: 'Stop hook feedback: 계속 진행' } }, 4),
    said('더 할 일이 없습니다.'),
    row({ type: 'user', message: { content: '응 머지해' } }, 5),
    said('머지했습니다.'),
  ]), [
    // The answer that ended the turn asked for a decision; the answers to the notices do not hide it.
    // A line written before a tool call (먼저 볼까요?) did not end a turn, so it is not carried.
    '[U1] 사용자: PR 본문을 고쳐줘', '  [A] 더 할 일이 없습니다.', '  [A?] 머지해도 될까요?', '  [A끝·알림 전] 괜찮으면 바로 머지하겠습니다.',
    '[U2] 사용자: 응 머지해', '  [A] 머지했습니다.']);
  // Many notices: the question stays, and the last lines of the answers between do not push it out.
  assert.deepEqual(lines([
    row({ type: 'user', message: { content: 'PR 본문을 고쳐줘' } }, 1),
    said('PR 본문을 고쳤습니다.\n\n머지해도 될까요?'),
    ...Array.from({ length: 6 }, (_, i) => [notice(i + 1), said(`${i + 1}번 백그라운드 작업이 끝났습니다.\n\n${i + 1}번 결과는 정상입니다.`)]).flat(),
  ]), ['[U1] 사용자: PR 본문을 고쳐줘', '  [A] 6번 백그라운드 작업이 끝났습니다.', '  [A?] 머지해도 될까요?', '  [A끝·알림 전] 1번 결과는 정상입니다.', '  [A끝·알림 전] 5번 결과는 정상입니다.', '  [A끝] 6번 결과는 정상입니다.']);
  assert.deepEqual(lines([
    row({ type: 'user', message: { content: 'PR 본문을 고쳐줘' } }, 1),
    said('PR 본문을 고쳤습니다.\n\n머지해도 될까요?'),
    ...Array.from({ length: 6 }, (_, i) => [notice(i + 1), said(`${i + 1}번 작업이 끝났습니다.\n\n${i + 1}번 결과를 볼까요?\n\n${i + 1}번 끝.`)]).flat(),
  ]), ['[U1] 사용자: PR 본문을 고쳐줘', '  [A] 6번 작업이 끝났습니다.', '  [A?] 머지해도 될까요?', '  [A?] (그 사이의 물음 줄 2개는 줄였다. 필요하면 --answer 로 읽는다)',
    '  [A?] 3번 결과를 볼까요?', '  [A?] 4번 결과를 볼까요?', '  [A?] 5번 결과를 볼까요?', '  [A?] 6번 결과를 볼까요?', '  [A끝·알림 전] 1번 끝.', '  [A끝·알림 전] 5번 끝.', '  [A끝] 6번 끝.']);
  // The same last line before and after a notice is shown once.
  assert.deepEqual(lines([
    row({ type: 'user', message: { content: 'PR 본문을 고쳐줘' } }, 1),
    said('PR 본문을 고쳤습니다.\n\n괜찮으면 머지하겠습니다.'),
    notice(1),
    said('백그라운드 테스트가 끝났습니다.\n\n괜찮으면 머지하겠습니다.'),
  ]), ['[U1] 사용자: PR 본문을 고쳐줘', '  [A] 백그라운드 테스트가 끝났습니다.', '  [A끝] 괜찮으면 머지하겠습니다.']);
  // A person who answers while work goes on has answered: the question stays before that prompt.
  assert.deepEqual(lines([
    row({ type: 'user', message: { content: 'PR 본문을 고쳐줘' } }, 1),
    said('PR 본문을 고쳤습니다.\n\n머지해도 될까요?'),
    notice(1),
    row({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'k2', name: 'Bash', input: {} }] } }, 3),
    row({ type: 'attachment', attachment: { type: 'queued_command', humanTurn: true, prompt: '응 머지해' } }, 4),
    said('머지했습니다.\n\n테스트도 통과했습니다.'),
  ]), ['[U1] 사용자: PR 본문을 고쳐줘', '  [A] PR 본문을 고쳤습니다.', '  [A?] 머지해도 될까요?', '[U2] 사용자(작업 중에 보냄): 응 머지해', '  [A] 머지했습니다.', '  [A끝] 테스트도 통과했습니다.']);
});

test('gives each question of a box its own answer, also when the questions are long', () => {
  const q1 = `첫째 질문입니다. ${'배포 전에 확인할 것을 길게 적은 문장입니다. '.repeat(6)}언제 배포할까요?`;
  const q2 = `둘째 질문입니다. ${'확인할 사람을 고르는 기준을 길게 적은 문장입니다. '.repeat(6)}누가 확인할까요?`;
  const box = id => row({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'AskUserQuestion', input: { questions: [{ question: q1, options: [{ label: '오늘' }, { label: '내일' }] }, { question: q2, options: [{ label: '나' }, { label: '팀' }] }] } }] } }, 1);
  const text = renderSession(readSession([
    box('t1'),
    row({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: `Your questions have been answered: "${q1}"="내일", "${q2}"="팀". You can now continue with the user's answers in mind.` }] } }, 2),
    box('t2'),
    row({ type: 'user', toolUseResult: { questions: [], answers: { [q1]: '오늘', [q2]: ['나', '팀'] }, annotations: { [q2]: { notes: '둘 다 본다' } } }, message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: 'Your questions have been answered: (앞에서 잘린 글)' }] } }, 3),
    box('t3'),
    row({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't3', is_error: true, content: "The user doesn't want to proceed with this tool use. The tool use was rejected. To tell you how to proceed, the user said:\n둘 다 다음 주에 정하자" }] } }, 4),
    box('t4'),
    row({ type: 'user', toolUseResult: { answers: { [q1]: '[No preference]', [q2]: `직접 쓴 긴 답 ${'가'.repeat(400)}` } }, message: { content: [{ type: 'tool_result', tool_use_id: 't4', content: 'x' }] } }, 5),
    box('t5'),
    row({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't5', content: `Your questions have been answered: "${q1}"="오늘" selected preview:\n배포 순서 그림, "${q2}"="[No preference]" user notes: 잘 모르겠다. You can now continue.` }] } }, 6),
    box('t7'),
    row({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't6', name: 'AskUserQuestion', input: { questions: '잘못된 모양' } }] } }, 6),
    row({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't8', name: 'AskUserQuestion', input: { questions: [{ question: '선택지가 배열이 아닌 질문?', options: '없음' }, { question: '선택지 이름이 긴 질문?', options: [{ label: '가'.repeat(500) }] }] } }] } }, 6),
    row({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't9', name: 'wrap_up', input: { ask: '단추가 배열이 아닌 질문?', actions: '없음' } }] } }, 6),
  ].join('\n')), '');
  assert.ok(q1.length > 150 && q2.length > 150);
  const answers = text.split('\n').filter(l => l.includes('[Q]')).map(l => l.slice(l.indexOf('→ 답: ') + 5));
  assert.deepEqual(answers, ['내일', '팀', '오늘', '나, 팀 (메모: 둘 다 본다)', '(답하지 않고 닫음)', '(답하지 않고 닫음)', '(답하지 않고 넘김)', `직접 쓴 긴 답 ${'가'.repeat(290)}…`, '오늘', '(답하지 않고 넘김)', '(없음)', '(없음)', '(없음)', '(없음)', '바로 다음 사용자 발화를 본다']);
  assert.match(text, /\[Q\] .* 선택지가 배열이 아닌 질문\? \(선택지: \) → 답: \(없음\)/);
  assert.match(text, new RegExp(`선택지 이름이 긴 질문\\? \\(선택지: ${'가'.repeat(79)}…\\)`));
  assert.match(text, /\[Q\] .* 단추가 배열이 아닌 질문\? \(선택지: \) → 답: 바로 다음 사용자 발화를 본다/);
  assert.match(text, /\[U1\] .* 사용자\(도구 실행을 거절하며 보냄\): 둘 다 다음 주에 정하자/);
});

test('says how many question lines it left out, and does not take a quoted screen for a screen', () => {
  const many = Array.from({ length: 7 }, (_, i) => `${i + 1}. ${i + 1}번을 할까요?`).join('\n');
  const s = readSession([
    row({ type: 'user', message: { content: '정리해줘' } }, 1),
    row({ type: 'assistant', message: { content: [{ type: 'text', text: `정리했습니다.\n\n${many}` }] } }, 1),
    row({ type: 'user', message: { content: '화면 틀을 보여줘' } }, 2),
    row({ type: 'assistant', message: { content: [{ type: 'text', text: `틀은 이렇습니다.\n\n\`\`\`markdown\n### 5. 답을 기다리는 것 (<N>건)\n\`\`\`\n\n${proposal}` }] } }, 2),
  ].join('\n'));
  const text = renderSession(s, '');
  assert.match(text, /\[A\?\] \(이 답의 앞쪽 물음 줄 2개는 줄였다\. 필요하면 --answer 로 읽는다\)\n  \[A\?\] 3\. 3번을 할까요\?/);
  assert.doesNotMatch(text, /\[A\?\] 2\. 2번을 할까요/);
  assert.equal(s.proposals, 2);
  assert.doesNotMatch(text, /issue-status 화면을 보여 줌/);
  const skill = readFileSync(new URL('../skills/issue-status/SKILL.md', import.meta.url), 'utf8');
  assert.equal(readSession(row({ type: 'assistant', message: { content: [{ type: 'text', text: skill.match(/^### 5\. .*$/m)[0] }] } }, 1) + '\n' + row({ type: 'user', message: { content: 'x' } }, 2)).timeline[0].text, '(issue-status 화면을 보여 줌)');
});

test('shows why and when the issue was closed, and reads folds that nest or break lines', async () => {
  const closed = async ({ endpoint }) => {
    if (endpoint === 'repos/o/r/issues/10') return [{ number: 10, title: '주문 취소', state: 'closed', state_reason: 'not_planned', closed_at: '2026-12-01T03:00:00Z', html_url: 'U', body: '', updated_at: '2026-12-20T01:00:00Z' }];
    if (endpoint.startsWith('repos/o/r/issues/10/sub_issues')) return [[{ number: 5, title: '문서', state: 'open', body: '', repository_url: 'https://api.github.com/repos/o/docs' }]];
    if (endpoint === 'repos/o/r/issues/10/parent') { const e = new Error('nf'); e.stderr = 'gh: No parent issue found (HTTP 404)'; throw e; }
    return [[]];
  };
  const text = renderIssue(await collectIssue({ repo: 'o/r', number: 10 }, closed));
  assert.ok(text.startsWith(`## 이슈 o/r#10 [닫힘(진행 안 함) ${localDay('2026-12-01T03:00:00Z')}] 주문 취소`), text);
  assert.match(text, /- o\/docs#5 \[열림\] 문서/);
  const head = '## 목표\nx\n## 달성 조건\n<!-- - [ ] AC-09: 양식의 예시 -->\n- [ ] AC-01: 되는가?\n## 계획\n';
  const table = n => `| 단계 | 할 일 | 상태 |\n| --- | --- | --- |\n| ${n} | 일 | 완료 |\n`;
  const p = parseIssueBody(`${head}<details>\n<summary>\n진행 안 함: 옛 설계\n</summary>\n\n${table(1)}\n</details>\n\n<details>\n<summary>폐기한 설계</summary>\n\n<details><summary>참고</summary>\n\n메모\n\n</details>\n\n${table(9)}\n</details>\n\n${table(10)}`);
  assert.deepEqual(p.plan.map(r => [r['단계'], r['접힌 부분'] ?? null]), [['1', '진행 안 함: 옛 설계'], ['9', '폐기한 설계'], ['10', null]]);
  assert.deepEqual(p.ac.map(a => a.id), ['AC-01']);
});

test('the always-loaded declaration and the reference carry the names the script reads', () => {
  const root = join(import.meta.dirname, '..', 'skills');
  const declaration = readFileSync(join(root, 'workflow-init/assets/agents-declaration.md'), 'utf8');
  const reference = readFileSync(join(root, 'git-workflow/references/proposal-format.md'), 'utf8');
  for (const text of [declaration, reference]) {
    const block = text.match(/```markdown\n(\*\*제안:\*\*[\s\S]*?)```/)?.[1] ?? '';
    assert.deepEqual(parseProposals(block).map(p => p.missing), [[]]);
    for (const name of FIELD_NAMES) assert.ok(block.includes(`- ${name}: `), name);
  }
  assert.ok(declaration.includes('skills/git-workflow/references/proposal-format.md'));
  // Every other place that spells the four names uses the same words.
  for (const file of ['git-workflow/SKILL.md', 'git-workflow/references/execution-boundaries.md', 'issue-status/SKILL.md']) {
    const text = readFileSync(join(root, file), 'utf8');
    for (const name of FIELD_NAMES) assert.ok(text.includes(name), `${file}: ${name}`);
  }
});

test('reads steps and criteria where the body is written loosely', async () => {
  const p = parseIssueBody('## 진행 상황\n- **지금:** 2. 구현 (진행)\n- **다음**: 리뷰\n## 목표\nx\n## 달성 조건\n- [ ] AC-01: 되는가?\n## 계획\n<details>\n<summary>진행 안 함: 옛 설계</summary>\n\n<details><summary>1차 시도</summary>\n\n| 단계 | 할 일 | 상태 |\n| --- | --- | --- |\n| 1 | 옛 일 | 완료 |\n| 2 | 칸이 모자란 줄 |\n\n</details>\n\n</details>\n## 결정 기록\n- [x] AC-07 은 뺐다\n');
  assert.deepEqual(p.progress, { now: '2. 구현 (진행)', next: '리뷰' });
  // Both titles stay: the outer one says the steps were dropped.
  assert.deepEqual(p.plan.map(r => [r['단계'], r['상태'], r['접힌 부분']]), [['1', '완료', '진행 안 함: 옛 설계 > 1차 시도'], ['2', '(칸 없음)', '진행 안 함: 옛 설계 > 1차 시도']]);
  assert.deepEqual(p.ac.map(a => a.id), ['AC-01']);
  // A sub-issue in another repository does not hide this repository's issue of the same number.
  const request = async ({ endpoint }) => {
    if (endpoint === 'repos/o/r/issues/10') return [{ number: 10, title: 't', state: 'open', html_url: 'U', body: '' }];
    if (endpoint.startsWith('repos/o/r/issues/10/sub_issues')) return [[{ number: 5, title: '문서', state: 'open', body: '', repository_url: 'https://api.github.com/repos/o/docs' }]];
    if (endpoint === 'repos/o/r/issues/10/parent') { const e = new Error('nf'); e.stderr = 'gh: No parent issue found (HTTP 404)'; throw e; }
    if (endpoint.startsWith('repos/o/r/issues/10/timeline')) return [[
      { event: 'cross-referenced', source: { issue: { number: 5, title: '같은 저장소의 5번', state: 'open', body: '' } } },
      { event: 'cross-referenced', source: { issue: { number: 5, title: '하위는 뺀다', state: 'open', body: '', repository: { full_name: 'o/docs' } } } },
    ]];
    throw new Error(`Unexpected ${endpoint}`);
  };
  const issue = await collectIssue({ repo: 'o/r', number: 10 }, request);
  assert.deepEqual(issue.related.map(r => [r.repo, r.number, r.title]), [['o/r', 5, '같은 저장소의 5번']]);
  // A step row is one whose 단계 cell is filled, wherever that column is; a one-cell row is a group title.
  const grouped = parseIssueBody('## 목표\nx\n## 달성 조건\n- [ ] AC-01: 되는가?\n## 추가 달성 조건\n- [x] AC-03: 더한 조건\n## 달성 조건 변경 기록\n- [x] AC-01: 문구를 고쳤다\n## 계획\n| 묶음 | 단계 | 할 일 | 상태 |\n| --- | --- | --- | --- |\n| A | 1 | 설계 | 완료 |\n|  | 2 | 구현 | 진행 |\n| **1차 범위** |\n| B |  | 메모 | |\n## 결정 기록\n- [x] AC-07 은 뺐다\n');
  assert.deepEqual(grouped.plan.map(r => [r['단계'], r['상태']]), [['1', '완료'], ['2', '진행']]);
  assert.deepEqual(grouped.ac.map(a => [a.id, a.done]), [['AC-01', false], ['AC-03', true]]);
  const firstColumn = parseIssueBody('## 계획\n| 단계 | 할 일 | 상태 |\n| --- | --- | --- |\n| **1차 범위** |\n| 1 | 설계 | 완료 |\n| 2 |\n');
  assert.deepEqual(firstColumn.plan.map(r => [r['단계'], r['상태']]), [['1', '완료'], ['2', '(칸 없음)']]);
});

test('prints the same output when it is run through a symbolic link', () => {
  const dir = mkdtempSync(join(tmpdir(), 'issue-status-link-'));
  try {
    const script = fileURLToPath(new URL('../skills/issue-status/scripts/collect-status.mjs', import.meta.url));
    // The first line carries the time to the minute; two runs can fall in different minutes.
    const run = path => execFileSync(process.execPath, [path, '--session', join(dir, 'none.jsonl')], { encoding: 'utf8' }).split('\n').slice(1).join('\n');
    // An install folder that is a link, and a link to the file itself.
    symlinkSync(fileURLToPath(new URL('..', import.meta.url)), join(dir, 'install'));
    symlinkSync(script, join(dir, 'collect.mjs'));
    const direct = run(script);
    assert.match(direct, /세션 기록: 찾지 못함/);
    assert.equal(run(join(dir, 'install', 'skills', 'issue-status', 'scripts', 'collect-status.mjs')), direct);
    assert.equal(run(join(dir, 'collect.mjs')), direct);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('asks GitHub with GET only, from one place', () => {
  const source = readFileSync(fileURLToPath(new URL('../skills/issue-status/scripts/collect-status.mjs', import.meta.url)), 'utf8');
  const calls = source.match(/execFileSync\(/g) ?? [];
  assert.equal(calls.length, 1);
  assert.match(source, /const args = \['api', '--hostname', host, '--method', 'GET', endpoint, '--paginate', '--slurp'\];\n\s*return JSON\.parse\(execFileSync\('gh', args,/);
  // The file functions it imports only read.
  assert.match(source, /^import \{ existsSync, readFileSync, readdirSync, realpathSync \} from 'node:fs';$/m);
  assert.match(source, /^import \{ execFileSync \} from 'node:child_process';$/m);
  assert.equal((source.match(/from 'node:(?:fs|child_process)[^']*'/g) ?? []).length, 2);
  assert.doesNotMatch(source, /\bimport\(|\brequire\(/);
});
