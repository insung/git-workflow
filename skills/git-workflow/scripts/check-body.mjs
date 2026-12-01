#!/usr/bin/env node
// Issue·PR 본문이 「펼치는 절」과 길이 기준을 지키는지 검사한다.
// 사용: node skills/git-workflow/scripts/check-body.mjs --type issue|pr <본문 파일>
// 기준의 정본: skills/issue-create/references/issue.md, skills/pr-request/references/pr.md
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const SUMMARY_LIMIT = 400;
export const AC_LIMIT = 120;
const ISSUE_OPEN = ['요약', '진행 상황', '목표', '달성 조건', '남은 결정', '작업 중 막힌 점', '기대 동작', '실제 동작'];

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
const count = text => [...text.replace(/\s+/g, ' ').trim()].length;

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
  const length = count(text);
  if (length > SUMMARY_LIMIT) errors.push(`「요약」이 ${SUMMARY_LIMIT}자를 넘음: ${length}자`);
  for (const line of text.split('\n')) {
    if (!noRefsIn(line)) continue;
    if (/\]\(|https?:\/\//.test(line)) errors.push(`「요약」에 링크가 있음: ${line.trim()}`);
    if (/(^|[\s(])#\d+/.test(line) || /\b(AC|TC)-\d+/.test(line)) errors.push(`「요약」에 번호 참조가 있음: ${line.trim()}`);
  }
}

export function checkIssueBody(body) {
  const errors = [];
  const all = sections(body);
  checkSummary(all, errors, { noRefsIn: () => true });
  for (const section of all) {
    if (ISSUE_OPEN.includes(section.name)) continue;
    if (!folded(section.lines)) errors.push(`접어야 할 절이 펼쳐져 있음: 「${section.name}」`);
  }
  const ac = all.find(section => section.name === '달성 조건');
  for (const line of ac?.lines ?? []) {
    const match = line.match(/^- \[[ x]\] (AC-\d+):\s*(.*)$/);
    if (!match) continue;
    const [, id, raw] = match;
    const text = raw.replace(/\s*\(\d{2}-\d{2} 추가\)\s*$/, '').trim();
    const length = [...text].length;
    if (length > AC_LIMIT) errors.push(`${id} 줄이 ${AC_LIMIT}자를 넘음: ${length}자`);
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
