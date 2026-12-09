#!/usr/bin/env node
// Issue·PR 본문의 절이 정해진 이름과 자리에 있고 접을 절만 접혀 있는지 검사한다. 글자 수와 문장은 검사하지 않는다.
// 사용: node skills/git-workflow/scripts/check-body.mjs --type issue|pr <본문 파일>
// 기준의 정본: skills/issue-create/references/issue.md, skills/pr-request/references/pr.md
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const ISSUE_OPEN = ['요약', '진행 상황', '목표', '달성 조건', '남은 결정', '작업 중 막힌 점', '기대 동작', '실제 동작'];
const ISSUE_FOLDED = ['현재 동작과 변경 후 동작', '영향 범위', '제약 사항', '계획', '결정 기록', '지금 알고 있는 것', '참고 링크', '사용자 요청 원문', '재현 절차', '확인한 환경'];
// 끝난 항목을 접어 두는 「작업 중 막힌 점」만 펼치는 절 안에 접힌 블록을 둘 수 있다.
const ISSUE_NEVER_FOLDED = ISSUE_OPEN.filter(name => name !== '작업 중 막힌 점');
const PROGRESS_ITEMS = ['지금', '다음', '차단 요인'];
const PLAN_TABLES = ['단계', '배포 뒤 확인'];
const isDesign = name => /설계$/.test(name);

// 본문을 `## ` 절로 나눈다. 코드 블록 안의 `## ` 줄은 절 제목이 아니다.
export function sections(body) {
  const out = [];
  let current = null;
  let fence = null;
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    const mark = line.match(/^\s*(```+|~~~+)/)?.[1];
    if (mark && (!fence || mark.startsWith(fence))) fence = fence ? null : mark;
    const heading = !fence && line.match(/^## (.+?)\s*$/);
    if (heading) {
      current = { name: heading[1], lines: [] };
      out.push(current);
    } else if (current) current.lines.push(line);
  }
  return out;
}

const withoutComments = text => text.replace(/<!--[\s\S]*?-->/g, '');

// 절 내용 전체가 `<details>` 블록 하나 안에 있는가.
function folded(lines) {
  const text = withoutComments(lines.join('\n')).trim();
  if (text === '') return true;
  if (!/^<details>/.test(text) || !/<\/details>$/.test(text)) return false;
  let depth = 0;
  const tokens = text.match(/<details(?: open)?>|<\/details>/g) ?? [];
  for (let i = 0; i < tokens.length; i++) {
    depth += tokens[i].startsWith('</') ? -1 : 1;
    if (depth === 0 && i < tokens.length - 1) return false;
  }
  return depth === 0;
}

function checkSummary(all, errors, { noRefsIn }) {
  const first = all[0];
  if (!first || first.name !== '요약') {
    errors.push(`첫 절이 「요약」이 아님: ${first ? `「${first.name}」` : '절 없음'}`);
    return;
  }
  const text = withoutComments(first.lines.join('\n'));
  for (const line of text.split('\n')) {
    if (!noRefsIn(line)) continue;
    if (/\]\(|https?:\/\//.test(line)) errors.push(`「요약」에 링크가 있음: ${line.trim()}`);
    if (/(^|[\s(])#\d+/.test(line) || /\b(AC|TC)-\d+/.test(line)) errors.push(`「요약」에 번호 참조가 있음: ${line.trim()}`);
  }
}

// 절의 줄을 코드 블록 밖의 줄(주석 제외)과 코드 블록의 수로 나눈다.
function outsideFences(lines) {
  const prose = [];
  let fence = null;
  let fences = 0;
  for (const line of withoutComments(lines.join('\n')).split('\n')) {
    const mark = line.match(/^\s*(```+|~~~+)/)?.[1];
    if (mark && (!fence || mark.startsWith(fence))) {
      if (!fence) fences++;
      fence = fence ? null : mark;
    } else if (!fence) prose.push(line);
  }
  return { prose, fences };
}

// 줄 첫머리의 `<details>` 만 접힌 블록이다. 문장 안에 코드로 쓴 `<details>` 는 아니다.
const opensBlock = line => /^\s*<details[\s>]/i.test(line);
const cut = line => (line.trim().length > 60 ? `${line.trim().slice(0, 60)}…` : line.trim());

// 「진행 상황」은 지금·다음·차단 요인 세 항목만 둔다. 이력과 근거가 이 절에 쌓이지 않게 한다.
// 코드 블록으로 붙인 로그도 세 항목 밖의 줄이므로 코드 블록 안의 줄까지 센다.
function checkProgress(sectionLines, errors) {
  const lines = withoutComments(sectionLines.join('\n')).split('\n').filter(line => line.trim() !== '');
  const label = line => line.match(/^- (.+?):/)?.[1];
  const extra = lines.filter(line => !PROGRESS_ITEMS.includes(label(line)));
  if (extra.length > 0) errors.push(`「진행 상황」에 세 항목(지금·다음·차단 요인) 밖의 줄이 ${extra.length}개 있음. 첫 줄: ${cut(extra[0])}`);
  for (const item of PROGRESS_ITEMS) {
    if (lines.filter(line => label(line) === item).length > 1) errors.push(`「진행 상황」에 「${item}」 항목이 둘 이상 있음`);
  }
}

// 「계획」에는 단계 표, 선택 이유, 전달, 배포 뒤 확인 표만 둔다. 설계와 실행 방법은 설계 절이나 저장소 문서에 쓴다.
function checkPlan(lines, errors) {
  const { prose, fences } = outsideFences(lines);
  if (fences > 0) errors.push('「계획」 절에 코드 블록이 있음. 설계는 설계 절이나 저장소 문서에, 실행 방법은 저장소 문서에 씀');
  if (prose.filter(opensBlock).length > 1) errors.push('「계획」 절 안에 접힌 블록이 더 있음');
  prose.forEach((line, i) => {
    if (!/^\s*\|/.test(line) || !/^\s*\|\s*:?-{3,}/.test(prose[i + 1] ?? '')) return;
    const first = line.split('|')[1].trim();
    if (!PLAN_TABLES.includes(first)) errors.push(`「계획」 절에 단계 표와 배포 뒤 확인 표 밖의 표가 있음: ${cut(line)}`);
  });
}

export function checkIssueBody(body) {
  const errors = [];
  const all = sections(body);
  checkSummary(all, errors, { noRefsIn: () => true });
  for (const section of all) {
    const { name, lines } = section;
    const known = ISSUE_OPEN.includes(name) || ISSUE_FOLDED.includes(name) || isDesign(name);
    if (!known) errors.push(`양식에 없는 절: 「${name}」`);
    const { prose } = outsideFences(lines);
    for (const line of prose) {
      const sub = line.match(/^#{3,6} (.+?)\s*$/)?.[1];
      if (!sub || isDesign(name) || (name === '달성 조건' && sub === '확인 사례(TC)')) continue;
      errors.push(`양식에 없는 소절: 「${sub}」(「${name}」 절)`);
    }
    if (ISSUE_NEVER_FOLDED.includes(name) && prose.some(opensBlock)) errors.push(`펼쳐야 할 절에 접힌 블록이 있음: 「${name}」`);
    if (name === '진행 상황') checkProgress(lines, errors);
    if (name === '계획') checkPlan(lines, errors);
    if (ISSUE_OPEN.includes(name)) continue;
    if (!folded(lines)) errors.push(`접어야 할 절이 펼쳐져 있음: 「${name}」`);
  }
  const ac = all.find(section => section.name === '달성 조건');
  for (const line of ac?.lines ?? []) {
    const match = line.match(/^- \[[ x]\] (AC-\d+):\s*(.*)$/);
    if (!match) continue;
    const [, id, raw] = match;
    const text = raw.replace(/\s*\(\d{2}-\d{2} 추가\)\s*$/, '').trim();
    if (!text.endsWith('?')) errors.push(`${id} 줄이 질문으로 끝나지 않음`);
    if (/[.?!。]\s+\S/.test(text)) errors.push(`${id} 줄이 한 문장이 아님`);
    if (/\d{4}-\d{2}-\d{2}|\d{2}-\d{2} (변경|수정)/.test(text)) errors.push(`${id} 줄에 날짜가 있음. 바뀐 이유는 결정 기록에 씀`);
  }
  return errors;
}

export function checkPrBody(body) {
  const errors = [];
  checkSummary(sections(body), errors, { noRefsIn: line => !/^\s*- 상태:/.test(line) });
  return errors;
}

function main(argv) {
  const typeAt = argv.indexOf('--type');
  const type = typeAt >= 0 ? argv[typeAt + 1] : undefined;
  const file = argv.filter((arg, i) => i !== typeAt && i !== typeAt + 1)[0];
  if (!['issue', 'pr'].includes(type) || !file) {
    console.error('usage: node skills/git-workflow/scripts/check-body.mjs --type issue|pr <file>');
    return 2;
  }
  const body = readFileSync(file, 'utf8');
  const errors = type === 'issue' ? checkIssueBody(body) : checkPrBody(body);
  for (const error of errors) console.error(error);
  if (errors.length === 0) console.log(`${type} body ok: ${file}`);
  return errors.length === 0 ? 0 : 1;
}

// 설치 경로가 심볼릭 링크여도 실행되도록 실제 경로로 비교한다.
function isEntryPoint() {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) process.exitCode = main(process.argv.slice(2));
