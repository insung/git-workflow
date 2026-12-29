import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Read-only collector for the issue-status skill. It gathers facts and prints
// them; it does not judge, summarize or write anywhere. Long fields are cut and
// the session part has a size limit (see renderSession).

export function ghRequest({ host, endpoint }) {
  const args = ['api', '--hostname', host, '--method', 'GET', endpoint, '--paginate', '--slurp'];
  return JSON.parse(execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }));
}

const cut = (text, max) => {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
// Drop fenced code blocks. The fence is the whole run of backticks or tildes, and a line that starts
// with the same run closes it. An unclosed fence is kept as text. Line by line, so a long unclosed
// fence costs one pass instead of one pass for every shorter run.
const stripFences = text => {
  const lines = String(text ?? '').split('\n'), out = [], unclosed = new Set();
  for (let i = 0; i < lines.length;) {
    const fence = /^(`{3,}|~{3,})/.exec(lines[i])?.[1];
    if (fence && i + 1 < lines.length && !unclosed.has(fence)) {
      let j = i + 1;
      while (j < lines.length && !lines[j].startsWith(fence)) j++;
      if (j < lines.length) { if (j === lines.length - 1) out.push(''); i = j + 1; continue; }
      unclosed.add(fence);
    }
    out.push(lines[i++]);
  }
  return out.join('\n');
};
const stripComments = text => String(text ?? '').replace(/<!--[\s\S]*?-->/g, '');
const stripFolds = text => text.replace(/<\/?details[^>]*>/gi, '').replace(/<summary>[\s\S]*?<\/summary>/gi, '');

// ---- Issue body (git-workflow form) ----

function sectionLines(body) {
  const sections = new Map();
  let name = null;
  for (const line of stripComments(stripFences(body)).split(/\r?\n/)) {
    const heading = line.match(/^##\s+(.+?)\s*$/);
    if (heading) { name = heading[1].replace(/[`*]/g, '').trim(); if (!sections.has(name)) sections.set(name, []); continue; }
    if (name) sections.get(name).push(line);
  }
  return sections;
}

export function splitSections(body) {
  const sections = new Map();
  for (const [key, lines] of sectionLines(body)) sections.set(key, stripFolds(lines.join('\n')).trim());
  return sections;
}

// Step tables only: a table counts when its header names both 단계 and 상태.
// A step inside a folded block keeps the fold's title, which often says the steps were dropped.
function tableRows(text) {
  const cells = line => line.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').trim());
  const rows = [];
  let names = null, inTable = false, openSummary = null;
  const folds = [];
  const setTitle = text => {
    const title = text.replace(/<[^>]+>/g, '').trim() || '(제목 없음)';
    if (folds.length) folds[folds.length - 1] = title; else folds.push(title);
  };
  for (const raw of text.split('\n')) {
    let line = raw.trim();
    if (openSummary !== null) {
      const end = line.search(/<\/summary>/i);
      if (end < 0) { openSummary += ` ${line}`; continue; }
      setTitle(`${openSummary} ${line.slice(0, end)}`);
      openSummary = null; line = line.slice(end);
    }
    for (const tag of line.matchAll(/<details[^>]*>|<\/details>|<summary>(.*?)<\/summary>|<summary>(.*)$/gi)) {
      if (/^<details/i.test(tag[0])) folds.push(null);
      else if (/^<\/details/i.test(tag[0])) folds.pop();
      else if (tag[1] !== undefined) setTitle(tag[1]);
      else openSummary = tag[2];
    }
    // Every enclosing fold counts: an outer title often says the steps inside were dropped.
    const fold = folds.filter(Boolean).join(' > ') || null;
    if (!line.startsWith('|')) { inTable = false; continue; }
    if (!inTable) { inTable = true; names = /단계/.test(line) && /상태/.test(line) ? cells(line) : null; continue; }
    if (!names || /^\|[\s:|-]+\|?$/.test(line)) continue;
    const values = cells(line);
    // A row is a step when its 단계 cell is filled. A row with cells missing at the end is
    // still a step; a one-cell row is a group title unless it is a step number.
    const step = values[names.findIndex(n => /단계/.test(n))];
    if (!step || (values.length < 2 && !/^\d/.test(step))) continue;
    while (values.length < names.length) values.push('(칸 없음)');
    rows.push({ ...Object.fromEntries(names.map((n, i) => [n, values[i]])), ...(fold ? { '접힌 부분': fold } : {}) });
  }
  return rows;
}

export function parseIssueBody(body) {
  const sections = splitSections(body ?? '');
  const pick = (...names) => names.map(n => sections.get(n)).find(v => v !== undefined);
  const bullets = text => (text ?? '').split('\n').map(l => l.match(/^\s*[-*]\s+(.*)$/)?.[1]).filter(Boolean);
  const progressText = pick('진행 상황', '한눈에');
  const progress = {};
  for (const item of bullets(progressText)) {
    const m = item.replace(/\*\*/g, '').match(/^(지금(?: 단계)?|다음(?: 행동)?|차단 요인|막힌 것)\s*[:：]\s*(.*)$/);
    if (!m) continue;
    progress[m[1].startsWith('지금') ? 'now' : m[1].startsWith('다음') ? 'next' : 'blocked'] = m[2];
  }
  const all = stripComments(stripFences(body ?? ''));
  const acIn = text => [...text.matchAll(/^\s*[-*]\s*\[( |x|X)\]\s*(AC-\d+)\s*[:：]?\s*(.*)$/gm)].map(m => ({ id: m[2], done: m[1] !== ' ', text: m[3].trim() }));
  // Sections named after 달성 조건 are the list; a checked `AC-07` quoted in another section is not a criterion.
  const listed = acIn([...sections].filter(([name]) => name.includes('달성 조건')).map(([, text]) => text).join('\n'));
  const ac = (listed.length ? listed : acIn(all)).filter((a, i, list) => list.findIndex(b => b.id === a.id) === i);
  const tcBoxes = [...all.matchAll(/^\s*[-*]\s*\[( |x|X)\]\s*(TC-\d+-\d+)/gm)];
  const tcRows = [...all.matchAll(/^\|\s*(TC-\d+-\d+)\s*\|/gm)];
  return {
    form: Boolean(pick('목표') !== undefined && pick('달성 조건') !== undefined),
    summary: bullets(pick('요약')),
    progress,
    progressLines: bullets(progressText).length,
    goal: pick('목표') ?? '',
    ac,
    tc: tcBoxes.length ? { total: tcBoxes.length, done: tcBoxes.filter(m => m[1] !== ' ').length, checkable: true } : { total: tcRows.length, done: null, checkable: false },
    plan: tableRows((sectionLines(body ?? '').get('계획') ?? []).join('\n')),
    openDecisions: bullets(pick('남은 결정')),
  };
}

// ---- GitHub facts ----

export async function collectIssue({ repo, number, host = 'github.com' }, request = ghRequest) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !Number.isInteger(number) || number < 1) throw new Error('Invalid repo/issue');
  const notes = [];
  const pages = async endpoint => {
    const result = await request({ host, endpoint });
    if (!Array.isArray(result) || !result.length) throw new Error(`Missing REST pages: ${endpoint}`);
    return result;
  };
  const object = async endpoint => (await pages(endpoint))[0];
  const list = async endpoint => (await pages(`${endpoint}?per_page=100`)).flat();
  const reason = error => String(error?.stderr || error?.message || error);
  const optional = async (label, fetch) => {
    try { return await fetch(); } catch (error) {
      notes.push(`${label}: 조회 실패 (${cut(reason(error), 120)})`);
      return undefined;
    }
  };
  const issue = await object(`repos/${repo}/issues/${number}`);
  if (!issue || issue.pull_request) throw new Error(`${repo}#${number} is not an issue`);
  const body = issue.body ?? '';
  const parsed = parseIssueBody(body);
  const brief = item => {
    const p = parseIssueBody(item.body ?? '');
    return {
      number: item.number, title: item.title, state: item.state, reason: item.state_reason ?? null,
      repo: repoOf(item),
      closedAt: item.closed_at ?? null, updatedAt: item.updated_at ?? null,
      ac: p.ac.length ? { done: p.ac.filter(a => a.done).length, total: p.ac.length, open: p.ac.filter(a => !a.done).map(a => `${a.id} ${a.text}`) } : null,
      progress: p.progress,
    };
  };
  const mentioned = n => new RegExp(`(?:#|issues/|pull/)${n}(?!\\d)`).test(body);
  const subs = await optional('하위 이슈', () => list(`repos/${repo}/issues/${number}/sub_issues`));
  // GitHub answers "no parent" with 404; every other failure stays a failure.
  const parent = await optional('상위 이슈', () => object(`repos/${repo}/issues/${number}/parent`).catch(error => {
    if (/\(HTTP 404\)/.test(reason(error))) return null;
    throw error;
  }));
  const timeline = await optional('연결 기록', () => list(`repos/${repo}/issues/${number}/timeline`));
  const repoOf = item => item.repository_url?.match(/repos\/([^/]+\/[^/]+)$/)?.[1] ?? null;
  const subKeys = new Set((subs ?? []).map(s => `${repoOf(s) ?? repo}#${s.number}`));
  const related = new Map();
  for (const event of timeline ?? []) {
    const source = event?.event === 'cross-referenced' ? event.source?.issue : null;
    if (!source) continue;
    const sourceRepo = source.repository?.full_name ?? repo;
    if ((sourceRepo === repo && source.number === number) || subKeys.has(`${sourceRepo}#${source.number}`)) continue;
    const isPr = Boolean(source.pull_request);
    related.set(`${sourceRepo}#${source.number}`, {
      ...brief(source), repo: sourceRepo, isPr,
      merged: isPr ? Boolean(source.pull_request.merged_at) : null,
      mergedAt: isPr ? source.pull_request.merged_at ?? null : null,
      mentionedInBody: sourceRepo === repo ? mentioned(source.number) : body.includes(`${sourceRepo}#${source.number}`),
    });
  }
  return {
    repo, number, title: issue.title, state: issue.state, reason: issue.state_reason ?? null, url: issue.html_url,
    closedAt: issue.closed_at ?? null, updatedAt: issue.updated_at ?? null, milestone: issue.milestone?.title ?? null, bodyChars: body.length,
    parsed,
    parent: parent === undefined ? undefined : parent ? { number: parent.number, title: parent.title, state: parent.state } : null,
    subs: subs === undefined ? undefined : subs.map(s => ({ ...brief(s), mentionedInBody: mentioned(s.number) })),
    related: timeline === undefined ? undefined : [...related.values()],
    notes,
  };
}

// ---- Session record (Claude Code transcript) ----

export function findTranscript(sessionId, root = join(homedir(), '.claude', 'projects')) {
  if (!sessionId || !/^[\w-]+$/.test(sessionId) || !existsSync(root)) return null;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = join(root, entry.name, `${sessionId}.jsonl`);
    if (existsSync(file)) return file;
  }
  return null;
}

// Host commands that change the screen or the session, not the work.
const UI_COMMANDS = new Set(['model', 'compact', 'clear', 'recap', 'config', 'fast', 'effort', 'permissions', 'help', 'resume', 'rename', 'context', 'cost', 'status', 'usage', 'mcp', 'plugin', 'login', 'logout', 'exit', 'memory']);
export const FIELD_NAMES = ['검토한 것', '판단', '선택하지 않으면', '다른 의견을 내면'];
// `**제안:** text`; also `**D5 제안: text**` and `**제안**: text`, which sessions write by mistake.
const PROPOSAL = /^\s*(?:>\s*)?\*\*(?:[^*:：\n]{1,20}\s)?제안(?:\s*\d+)?\s*(?:[:：]\s*([^*\n]*)\*\*|\*\*\s*[:：])\s*(.*)$/;
// A status screen repeats open proposals; reading it again would count them twice.
const STATUS_SCREEN = /^### 5\. 답을 기다리는 것/m;

const FIELD_LINE = /^\s*(?:>\s*)?(?:[-*]|\d+[.)])\s+(?:\*\*)?([^:：*]+?)(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(.*)$/;
const fieldName = line => { const name = line.match(FIELD_LINE)?.[1].trim(); return FIELD_NAMES.includes(name) ? name : null; };

// The four lines belong to the proposal line above them, up to the next proposal line.
// A table, a paragraph or blank lines may sit in between.
export function parseProposals(text) {
  const lines = stripFences(text).split(/\r?\n/);
  const heads = lines.flatMap((line, i) => { const head = line.match(PROPOSAL); return head ? [[i, head]] : []; });
  return heads.map(([start, head], n) => {
    const end = heads[n + 1]?.[0] ?? lines.length;
    const fields = {};
    let last = null;
    for (let j = start + 1; j < end; j++) {
      const name = fieldName(lines[j]);
      if (name) { last = name in fields ? null : name; if (last) fields[last] = lines[j].match(FIELD_LINE)[2].trim(); continue; }
      if (last && /^\s{2,}\S/.test(lines[j])) { fields[last] += ` ${lines[j].trim()}`; continue; }
      last = null;
    }
    return { title: `${head[1] ?? ''} ${head[2]}`.trim(), fields, missing: FIELD_NAMES.filter(n => !fields[n]) };
  });
}

function promptText(content) {
  let text = typeof content === 'string' ? content
    : Array.isArray(content) ? content.filter(b => b?.type === 'text').map(b => b.text ?? '').join('\n') : '';
  text = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').replace(/^(?:\s*<(artifact-view-context|preview-annotation-context)\b[^>]*>[\s\S]*?<\/\1>)+/, '');
  // A shell command the person ran from the prompt box: the command is kept, its output is not.
  const shell = text.match(/^\s*<bash-input>([\s\S]*?)<\/bash-input>/);
  if (shell) return `!${shell[1].trim()}`;
  if (/<local-command-(stdout|caveat)>/.test(text) && !/<command-name>/.test(text)) return '';
  const command = text.match(/<command-name>\s*([^<]*?)\s*<\/command-name>/);
  if (command) {
    const args = text.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1]?.trim() ?? '';
    if (UI_COMMANDS.has(command[1].replace(/^\//, ''))) return '';
    return `${command[1]} ${args}`.trim();
  }
  text = text.replace(/<\/?pasted_content[^>]*>/g, '').trim();
  return /^\[Request interrupted by user/.test(text) ? '' : text;
}

// Rows the host writes as user rows: notices about other sessions, tasks and CI.
const HOST_EVENT = /^\s*<(?:side-sessions-event|cross-session-message|task-notification|ci-monitor-event|agent-message)\b/;
const HOST_TURNS = new Set(['peer', 'task_notification', 'scheduled', 'system', 'host_synthetic']);
// The first instruction of a session that another session started.
const PARENT_BRIEF = /^(?:Task|Background) \(from the session that started this one\):\s*/;
// The stored prompt of a scheduled task that started the session.
const SCHEDULED = /^<scheduled-task\b[^>]*>\s*([\s\S]*?)\s*(?:<\/scheduled-task>\s*)?$/;
// Plain text the host sends without marking who sent it.
const HOST_TEXT = /^\s*The app was quit while you were working\./;
// What a person typed while refusing a tool call is recorded inside that tool's result.
const REFUSAL = /^The user doesn't want to proceed with this tool use\.[\s\S]*?To tell you how to proceed, the user said:\s*\n([\s\S]+)$/;

// One question's answer from a question box. The result text carries every pair of the box,
// so the pair of this question is taken out; the structured result is used when the row has it.
const shown = value => value === '[No preference]' ? '(답하지 않고 넘김)' : value;
function answerTo(question, structured, result) {
  const picked = structured?.answers?.[question];
  if (picked !== undefined) {
    const note = structured.annotations?.[question]?.notes;
    return `${shown([picked].flat().join(', '))}${note ? ` (메모: ${note})` : ''}`;
  }
  const at = result.indexOf(`"${question}"="`);
  if (at >= 0) return shown(result.slice(at + question.length + 4).split(/"(?:, "| user notes:| selected preview:|\. |$)/)[0]);
  return /doesn't want to proceed with this tool use/.test(result) ? '(답하지 않고 닫음)' : result;
}

export function readSession(source, { recentPrompts = 12, maxRecent = 600, maxOlder = 200, maxAnswer = 160 } = {}) {
  const events = [];
  const asks = new Map();
  // heldAsked, heldLast: what the answers before a notice asked. They stay until a person speaks.
  let bad = 0, pendingAnswer = null, current = null, openTool = false, heldAsked = [], heldLast = [];
  const flush = () => { if (pendingAnswer) { events.push(pendingAnswer); pendingAnswer = null; } heldAsked = []; heldLast = []; };
  const prompt = (at, text, extra) => { flush(); events.push(current = { kind: 'user', at, text, ...extra, full: [] }); };
  for (const line of source.split('\n')) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { bad++; continue; }
    if (!row || row.isSidechain) continue;
    const at = row.timestamp ?? row.attachment?.timestamp ?? null;
    if (row.type === 'system' && row.subtype === 'compact_boundary') { flush(); events.push({ kind: 'compact', at, trigger: row.compactMetadata?.trigger ?? null }); continue; }
    if (row.type === 'attachment' && row.attachment?.type === 'queued_command') {
      const queued = row.attachment;
      const person = String(queued.humanTurn).toLowerCase() === 'true' || (row.origin ?? queued.origin)?.kind === 'human';
      const text = promptText(queued.prompt);
      // The answer so far goes before the prompt, so what it asked is not read as still open after it.
      if (SCHEDULED.test(text)) prompt(at, text.match(SCHEDULED)[1], { brief: 'scheduled' });
      else if (person && text) prompt(at, text, { midTurn: true });
      continue;
    }
    if (row.type === 'user' && !row.isCompactSummary) {
      const content = row.message?.content;
      let said = '';
      if (Array.isArray(content)) for (const block of content) {
        if (block?.type !== 'tool_result') continue;
        const result = typeof block.content === 'string' ? block.content : (Array.isArray(block.content) ? block.content : []).map(b => b?.text ?? '').join(' ');
        if (block.is_error) said ||= result.match(REFUSAL)?.[1].trim() ?? '';
        for (const ask of asks.get(block.tool_use_id) ?? []) ask.answer = answerTo(ask.question, row.toolUseResult, result);
      }
      if (said) { prompt(at, said, { refusal: true }); continue; }
      const text = promptText(content);
      if (!text) continue;
      // Notices about tasks and other sessions are user rows too; only a person's row is a prompt.
      const kind = row.origin?.kind;
      const unmarked = !kind && !HOST_TURNS.has(row.turnOrigin) && !HOST_EVENT.test(text) && !HOST_TEXT.test(text);
      const person = !row.isMeta && (kind === 'human' || unmarked);
      if (!row.isMeta && PARENT_BRIEF.test(text)) prompt(at, text.replace(PARENT_BRIEF, '').replace(/(Task|Background) \(from the session that started this one\):/g, (_, name) => name === 'Task' ? '할 일:' : '배경:'), { brief: 'session' });
      else if (!row.isMeta && SCHEDULED.test(text)) prompt(at, text.match(SCHEDULED)[1], { brief: 'scheduled' });
      else if (person) prompt(at, text);
      // Such a row starts another turn. The answer before it ended a turn, so what it asked stays open.
      else if (pendingAnswer?.asked && !openTool) { heldAsked = pendingAnswer.asked; heldLast = pendingAnswer.lasts; }
      continue;
    }
    if (row.type === 'assistant') for (const block of Array.isArray(row.message?.content) ? row.message.content : []) {
      if (block?.type === 'tool_use') openTool = true;
      if (block?.type === 'tool_use' && block.name === 'AskUserQuestion') {
        const list = value => Array.isArray(value) ? value : [];
        const group = list(block.input?.questions).map(q => ({ kind: 'ask', at, question: q?.question ?? '', options: list(q?.options).map(o => o?.label), answer: null }));
        asks.set(block.id, group); events.push(...group);
      }
      // A host's end-of-turn question box (a tool input named `ask`); its answer is the next prompt.
      if (block?.type === 'tool_use' && typeof block.input?.ask === 'string' && block.input.ask.trim()) {
        events.push({ kind: 'ask', at, question: block.input.ask.trim(), options: (Array.isArray(block.input.actions) ? block.input.actions : []).map(a => a?.label).filter(Boolean), turnEnd: true });
      }
      if (block?.type !== 'text' || typeof block.text !== 'string' || !block.text.trim()) continue;
      openTool = false;
      const screen = STATUS_SCREEN.test(stripFences(block.text));
      current?.full.push(screen ? '(issue-status 화면을 보여 줌)' : block.text.trim());
      if (screen) { pendingAnswer = { kind: 'answer', at, text: '(issue-status 화면을 보여 줌)', questions: [] }; continue; }
      for (const proposal of parseProposals(block.text)) events.push({ kind: 'proposal', at, ...proposal });
      const plain = l => l.replace(/^[#>\s*-]+/, '').replace(/\*\*/g, '').trim();
      const prose = stripFences(block.text).split('\n').map(l => l.trim()).filter(l => l && !/^(?:[-*]\s*)?\[[ xX]\]|^\|/.test(l) && !PROPOSAL.test(l) && !fieldName(l));
      const first = stripFences(block.text).split('\n').map(plain).find(Boolean);
      // A decision asked outside the proposal format still shows up: by its question lines,
      // or, when it has no question mark, by the last line of the answer.
      const own = prose.filter(l => /[?？]/.test(l)).map(plain).filter(l => l !== first);
      const asked = [...new Set([...heldAsked, ...own])];
      const keptFirst = asked.length > 5 && heldAsked.length > 0;
      const questions = keptFirst ? [asked[0], ...asked.slice(-4)] : asked.slice(-5);
      const end = plain(prose.at(-1) ?? '');
      const last = end && end !== first && !asked.includes(end) ? end : null;
      // The last lines of the answers that ended before a notice: the first one answered the person,
      // the latest one is the newest. The ones between are left to --answer.
      const before = heldLast.filter(l => l !== last && !asked.includes(l));
      const earlier = before.length > 2 ? [before[0], before.at(-1)] : before;
      if (first) pendingAnswer = { kind: 'answer', at, text: first, asked, questions, keptFirst, moreQuestions: asked.length - questions.length, last, earlier, lasts: [...new Set([...heldLast, ...(last ? [last] : [])])] };
    }
  }
  flush();
  const timeline = events;
  const total = timeline.filter(e => e.kind === 'user').length;
  let users = 0, proposals = 0;
  for (const e of timeline) {
    if (e.kind === 'user') e.id = `U${++users}`;
    e.recent = users > total - recentPrompts;
    if (e.kind === 'user') { e.whole = e.text; e.text = cut(e.text, e.recent ? maxRecent : maxOlder); }
    if (e.kind === 'proposal') e.id = `P${++proposals}`;
    if (e.kind === 'answer') { e.text = cut(e.text, maxAnswer); e.questions = (e.questions ?? []).map(q => cut(q, 200)); e.earlier = (e.earlier ?? []).map(q => cut(q, 200)); e.last = e.last ? cut(e.last, 200) : null; }
  }
  return { timeline, users, briefs: timeline.filter(e => e.kind === 'user' && e.brief).length, proposals, compactions: timeline.filter(e => e.kind === 'compact').length, badLines: bad, recentPrompts };
}

// ---- Output ----

const stamp = iso => {
  if (!iso) return '--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--';
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
// The zone is named, not given as one offset: the offset of a date depends on daylight saving time.
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const stateLabel = item => item.isPr
  ? (item.merged ? `PR 머지됨 ${stamp(item.mergedAt).slice(0, 10)}` : item.state === 'open' ? 'PR 열림' : 'PR 닫힘(머지 안 됨)')
  : item.state === 'open' ? '열림' : `닫힘${item.reason === 'not_planned' ? '(진행 안 함)' : item.reason === 'duplicate' ? '(중복)' : ''}`;

export function renderIssue(issue) {
  const out = [];
  const p = issue.parsed;
  const closed = `${stateLabel({ state: 'closed', reason: issue.reason })}${issue.closedAt ? ` ${stamp(issue.closedAt).slice(0, 10)}` : ''}`;
  out.push(`## 이슈 ${issue.repo}#${issue.number} [${issue.state === 'open' ? '열림' : closed}] ${issue.title}`);
  out.push(`주소: ${issue.url} · 마지막 수정: ${stamp(issue.updatedAt)} · 본문 ${issue.bodyChars}자 · 마일스톤: ${issue.milestone ?? '없음'}`);
  if (issue.parent) out.push(`상위 이슈: #${issue.parent.number} ${issue.parent.title} [${issue.parent.state === 'open' ? '열림' : '닫힘'}]`);
  if (!p.form) out.push('주의: 본문에 「목표」 또는 「달성 조건」 절이 없다. git-workflow 양식이 아니다.');
  if (p.summary.length) out.push('### 본문 「요약」', ...p.summary.map(l => `- ${cut(l, 300)}`));
  out.push('### 본문 「목표」', cut(p.goal, 700) || '(없음)');
  out.push(`### 본문 「진행 상황」 (적힌 내용. 실제와 다를 수 있다. ${p.progressLines}줄)`);
  out.push(`- 지금: ${cut(p.progress.now, 300) || '(없음)'}`, `- 다음: ${cut(p.progress.next, 300) || '(없음)'}`, `- 차단 요인: ${cut(p.progress.blocked, 300) || '(없음)'}`);
  out.push(`### 본문 「달성 조건」 (체크 ${p.ac.filter(a => a.done).length}/${p.ac.length}) · 확인 사례 ${p.tc.checkable ? `체크 ${p.tc.done}/${p.tc.total}` : `${p.tc.total}건(체크 칸 없음)`}`);
  out.push(...(p.ac.length ? p.ac.map(a => `- [${a.done ? 'x' : ' '}] ${a.id}: ${cut(a.text, 220)}`) : ['(없음)']));
  out.push(`### 본문 「계획」 단계 표 (${p.plan.length}단계. 상태 칸은 적힌 내용)`);
  for (const row of p.plan) out.push(`- ${row['단계']}. ${cut(row['할 일'], 120)} | 끝나는 조건: ${cut(row['끝나는 조건'], 160)} | 달성 조건: ${cut(row['AC'], 60) || '-'} | 수행: ${cut(row['수행 주체'], 60) || '-'} | 상태: ${cut(row['상태'], 160)}${row['접힌 부분'] ? ` | 본문의 접힌 부분 제목: ${cut(row['접힌 부분'], 100)}` : ''}`);
  if (!p.plan.length) out.push('(단계 표 없음)');
  if (p.openDecisions.length) out.push('### 본문 「남은 결정」', ...p.openDecisions.map(l => `- ${cut(l, 240)}`));
  const line = item => {
    const parts = [`- ${item.repo && item.repo !== issue.repo ? `${item.repo}` : ''}#${item.number} [${stateLabel(item)}] ${cut(item.title, 100)}`];
    if (item.mentionedInBody === false) parts.push('이 이슈 본문에 언급 없음');
    if (item.state === 'open' && !item.isPr) {
      if (item.ac) parts.push(`달성 조건 ${item.ac.done}/${item.ac.total}${item.ac.open.length ? ` (남음: ${item.ac.open.map(t => cut(t, 90)).join(' / ')})` : ''}`);
      if (item.progress?.now) parts.push(`지금: ${cut(item.progress.now, 140)}`);
      if (item.progress?.next) parts.push(`다음: ${cut(item.progress.next, 140)}`);
      if (item.progress?.blocked && !/^없음/.test(item.progress.blocked)) parts.push(`차단 요인: ${cut(item.progress.blocked, 140)}`);
    }
    return parts.join(' | ');
  };
  if (issue.subs === undefined) out.push('### 하위 이슈: 조회 실패');
  else {
    const open = issue.subs.filter(s => s.state === 'open'), closed = issue.subs.filter(s => s.state !== 'open');
    out.push(`### 하위 이슈 (실제 상태. 닫힘 ${closed.length}/${issue.subs.length})`);
    out.push(...open.map(line), ...closed.map(line));
    if (!issue.subs.length) out.push('(없음)');
  }
  if (issue.related === undefined) out.push('### 이 이슈를 언급한 다른 이슈·PR: 조회 실패');
  else {
    const items = [...issue.related].sort((a, b) => b.number - a.number);
    const open = items.filter(i => i.state === 'open');
    const closedIssues = items.filter(i => i.state !== 'open' && !i.isPr);
    const closedPrs = items.filter(i => i.state !== 'open' && i.isPr);
    const short = i => `${i.repo !== issue.repo ? i.repo : ''}#${i.number} ${cut(i.title, 50)}${i.isPr || (i.reason && i.reason !== 'completed') ? ` [${stateLabel(i)}]` : ''}${i.mentionedInBody === false ? ' (본문에 언급 없음)' : ''}`;
    out.push(`### 이 이슈를 언급한 다른 이슈·PR (실제 상태. 열림 ${open.length}건, 닫힌 이슈 ${closedIssues.length}건, 끝난 PR ${closedPrs.length}건)`);
    out.push(...open.map(line));
    if (closedIssues.length) out.push(`- 닫힌 이슈: ${closedIssues.slice(0, 8).map(short).join(' · ')}${closedIssues.length > 8 ? ` · 그 밖 ${closedIssues.length - 8}건` : ''}`);
    if (closedPrs.length) out.push(`- 끝난 PR(최근 5건): ${closedPrs.slice(0, 5).map(short).join(' · ')}${closedPrs.length > 5 ? ` · 그 밖 ${closedPrs.length - 5}건` : ''}`);
    if (!items.length) out.push('(없음)');
  }
  if (issue.notes.length) out.push('### 수집하지 못한 것', ...issue.notes.map(n => `- ${n}`));
  return out.join('\n');
}

// Who sent a prompt. A brief is an instruction no person typed in this session.
const sender = e => e.brief ? `시작 지시(${e.brief === 'scheduled' ? '예약 작업이 보냄' : '이 세션을 만든 세션이 보냄'})` : `사용자${e.midTurn ? '(작업 중에 보냄)' : e.refusal ? '(도구 실행을 거절하며 보냄)' : ''}`;

// One event as output lines. `brief` is the short form used for old events of a long record.
function eventLines(e, brief) {
  if (e.kind === 'user') return [`[${e.id}] ${stamp(e.at)} ${sender(e)}: ${e.text}`];
  if (e.kind === 'answer') {
    if (brief) return [`  [A] ${cut(e.text, 100)}`];
    const asked = e.questions.map(q => `  [A?] ${q}`);
    // The question asked before the notices stays first; the lines left out are the ones after it.
    if (e.moreQuestions) asked.splice(e.keptFirst ? 1 : 0, 0, `  [A?] (${e.keptFirst ? '그 사이의' : '이 답의 앞쪽'} 물음 줄 ${e.moreQuestions}개는 줄였다. 필요하면 --answer 로 읽는다)`);
    return [`  [A] ${e.text}`, ...asked, ...(e.earlier ?? []).map(l => `  [A끝·알림 전] ${l}`), ...(e.last ? [`  [A끝] ${e.last}`] : [])];
  }
  if (e.kind === 'compact') return [`--- ${stamp(e.at)} 대화가 요약됨(${e.trigger === 'manual' ? '수동' : '자동'}) ---`];
  if (e.kind === 'ask') return [`  [Q] ${stamp(e.at)} ${cut(e.question, 200)} (선택지: ${e.options.map(o => cut(o, 80)).join(' / ')}) → ${e.turnEnd ? '답: 바로 다음 사용자 발화를 본다' : `답: ${e.answer === null ? '(없음)' : cut(e.answer, 300)}`}`];
  const lines = [`  [${e.id}] ${stamp(e.at)} 제안: ${cut(e.title, brief ? 160 : 240)}`];
  for (const name of brief ? ['판단'] : FIELD_NAMES) if (e.fields[name]) lines.push(`      - ${name}: ${cut(e.fields[name], brief ? 160 : 300)}`);
  if (e.missing.length) lines.push(`      - (빠진 줄: ${e.missing.join(', ')})`);
  return lines;
}

export function renderSession(session, label, { maxChars = 40000 } = {}) {
  const out = [`## 세션 기록 ${label}`];
  out.push(`사용자 발화 ${session.users}개${session.briefs ? `(그 가운데 시작 지시 ${session.briefs}개)` : ''} · 형식을 갖춘 제안 ${session.proposals}개 · 대화 요약(컴팩트) ${session.compactions}회${session.badLines ? ` · 읽지 못한 줄 ${session.badLines}` : ''}`);
  out.push('읽는 법: U=사용자 발화(작업 알림과 다른 세션의 알림은 세지 않는다. 「시작 지시」는 다른 세션이나 예약 작업이 보낸 지시이고 사람이 한 말이 아니다. `!` 로 시작하면 사용자가 직접 실행한 셸 명령이다), A=바로 위 발화에 대한 마지막 답의 첫 줄, A?=그 답에 있던 물음 줄(알림 때문에 답이 이어졌으면 알림 전 답의 물음 줄도 포함. 알림은 작업 알림, 다른 세션의 메시지, 앱과 훅이 넣은 줄이다), A끝=그 답의 마지막 줄, A끝·알림 전=알림 전에 끝난 답의 마지막 줄(처음 것과 가장 최근 것), P=형식을 갖춘 제안, Q=대화창 질문 또는 턴 끝 질문(「답하지 않고 넘김」과 「답하지 않고 닫음」은 승인이 아니다), 「요약됨」=그 앞 대화는 지금 대화 문맥에 요약으로만 남음. 잘린 발화와 그 발화에 대한 답 전체는 `--answer U<번호>` 로 따로 읽는다(발화는 앞 6천 자, 답은 뒤 6천 자)');
  // The output stays under maxChars: first the old part is shortened, then the oldest events are left out.
  // Both are said in the output, so a missing part is never read as "nothing happened".
  const size = parts => parts.reduce((n, lines) => n + lines.reduce((m, l) => m + l.length + 1, 0), 0);
  const shortened = `주의: 기록이 길어 최근 사용자 발화 ${session.recentPrompts}개보다 앞의 기록은 줄였다. 그 부분의 답은 첫 줄만, 제안은 제목과 「판단」 줄만 나온다.`;
  const left = n => `주의: 길이 상한 때문에 맨 앞 사용자 발화 ${n}개와 그 사이의 기록을 뺐다. 그 부분은 이 출력으로 확인하지 못한다.`;
  // The limit covers the whole session part: the head lines and both notices count too.
  const orphan = id => `  (바로 아래의 줄은 위에서 뺀 발화 ${id} 에 대한 기록이다)`;
  const budget = maxChars - size([out, [shortened, left(session.users), orphan(`U${session.users}`)]]);
  let parts = session.timeline.map(e => eventLines(e, false));
  const brief = size(parts) > budget && session.timeline.some(e => !e.recent);
  if (brief) parts = session.timeline.map(e => eventLines(e, !e.recent));
  let total = size(parts), start = 0, dropped = 0;
  while (total > budget && start < parts.length - 1) {
    total -= size([parts[start]]);
    if (session.timeline[start].kind === 'user') dropped++;
    start++;
  }
  if (brief) out.push(shortened);
  if (dropped) out.push(left(dropped));
  else if (start) out.push('주의: 길이 상한 때문에 맨 앞의 기록 일부를 뺐다. 그 부분은 이 출력으로 확인하지 못한다.');
  // Lines that follow a prompt that was left out say so; they are not read as answers to nothing.
  const cutPrompt = session.timeline.slice(0, start).findLast(e => e.kind === 'user');
  if (cutPrompt && session.timeline[start].kind !== 'user') out.push(orphan(cutPrompt.id));
  out.push(...parts.slice(start).flat());
  return out.join('\n');
}

// The whole answer to one prompt, for a result that sits in the middle of an answer.
// A long answer keeps its end: progress notes come first and the result comes last.
export function renderAnswer(session, id, { maxChars = 6000 } = {}) {
  const prompt = session.timeline.find(e => e.kind === 'user' && e.id === id);
  if (!prompt) return `## 답 전문 [${id}]: 그런 발화가 없다 (${session.users ? `사용자 발화는 U1~U${session.users}` : '이 기록에 사용자 발화가 없다'})`;
  const text = prompt.full.join('\n\n');
  const out = [`## 답 전문 [${id}] ${stamp(prompt.at)} ${sender(prompt)}: ${cut(prompt.text, 200)}`];
  const whole = (prompt.whole ?? '').trim();
  if (whole.replace(/\s+/g, ' ').length > 200) out.push(`### 발화 전체 (${whole.length}자${whole.length > maxChars ? `, 앞 ${maxChars}자만 낸다` : ''})`, whole.slice(0, maxChars), '### 답');
  if (!text) out.push('(이 발화 뒤에 답이 없다)');
  else if (text.length > maxChars) out.push(`주의: 답이 ${text.length}자여서 뒤 ${maxChars}자만 낸다. 앞부분은 뺐다.`, text.slice(-maxChars));
  else out.push(text);
  return out.join('\n');
}

function parseArgs(argv) {
  const options = { host: 'github.com', session: 'auto' };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!['--repo', '--issue', '--host', '--session', '--answer'].includes(key) || argv[i + 1] === undefined) throw new Error(`Usage: collect-status.mjs [--repo owner/name --issue N] [--host github.com] [--session auto|none|<file>] [--answer U3[,U7]] (bad argument: ${key})`);
    options[key.slice(2)] = argv[++i];
  }
  if ((options.repo === undefined) !== (options.issue === undefined)) throw new Error('--repo and --issue go together');
  if (options.issue !== undefined && !/^\d+$/.test(options.issue)) throw new Error(`--issue takes a number (got: ${options.issue})`);
  return options;
}

export async function main(argv, env = process.env) {
  const options = parseArgs(argv);
  const own = () => findTranscript(env.CLAUDE_CODE_SESSION_ID, env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, 'projects') : undefined);
  if (options.answer !== undefined) {
    const file = options.session === 'auto' ? own() : options.session;
    if (!file || options.session === 'none' || !existsSync(file)) throw new Error('--answer needs a session transcript');
    const session = readSession(readFileSync(file, 'utf8'));
    const ids = options.answer.split(',').map(id => id.trim().toUpperCase()).filter(Boolean);
    const parts = ids.slice(0, 3).map(id => renderAnswer(session, id));
    if (ids.length > 3) parts.push(`주의: 한 번에 세 개까지만 낸다. 내지 않은 것: ${ids.slice(3).join(', ')}`);
    return parts.join('\n\n');
  }
  const out = [`# issue-status 수집 결과 (읽기 전용, 조회 시각 ${stamp(new Date().toISOString())}, 모든 시각은 이 컴퓨터의 시간대(${zone()}) 기준)`];
  if (options.issue !== undefined) out.push('', renderIssue(await collectIssue({ repo: options.repo, number: Number(options.issue), host: options.host })));
  else out.push('', '## 이슈: 지정하지 않음 (세션 부분만 만든다)');
  out.push('');
  if (options.session === 'none') out.push('## 세션 기록: 읽지 않음');
  else {
    const file = options.session === 'auto' ? own() : options.session;
    const found = Boolean(file) && existsSync(file);
    if (found) out.push(renderSession(readSession(readFileSync(file, 'utf8')), options.session === 'auto' ? `(이 세션 ${String(env.CLAUDE_CODE_SESSION_ID).slice(0, 8)}의 기록 파일)` : `(${file})`));
    else if (options.session === 'auto') out.push(`## 세션 기록: 찾지 못함 (${env.CLAUDE_CODE_SESSION_ID ? '세션 번호에 맞는 기록 파일 없음' : '이 호스트는 세션 번호를 주지 않음'}). 지금 대화 문맥에 남은 내용으로만 세션 부분을 만든다.`);
    // A path the user gave names another session; this conversation must not stand in for it.
    else out.push(`## 세션 기록: 찾지 못함 (준 경로에 파일 없음: ${options.session}). 그 세션의 내용은 확인하지 못했다. 지금 대화의 내용으로 채우지 않는다.`);
  }
  return out.join('\n');
}

// An install path is often a symbolic link; compare with the real path, or a run through the link prints nothing.
const isEntryPoint = () => {
  try { return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href; } catch { return false; }
};

if (isEntryPoint()) {
  main(process.argv.slice(2)).then(text => console.log(text), error => {
    console.error(`issue-status 수집 실패: ${error.stderr ? String(error.stderr).trim() : error.message}`);
    process.exitCode = 1;
  });
}
