import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { verifyReply } from '../skills/git-workflow/scripts/verify-reply.mjs';
const expected = { host: 'github.com', repo: 'o/r', pr: 7, parentId: 100, replyId: 101, author: 'insung', body: '**회신 유형: 수정 결과 · 작성 AI: Codex**\n\n부분 반영' };
function actual() { return { id: 101, html_url: 'https://github.com/o/r/pull/7#discussion_r101', body: expected.body, user: { login: 'insung' }, pull_request_url: 'https://api.github.com/repos/o/r/pulls/7', in_reply_to_id: 100 }; }
test('confirms only the complete stored response and returns its actual URL', () => {
  assert.deepEqual(verifyReply(expected, actual()), { confirmed: true, id: 101, url: actual().html_url });
});
for (const field of ['id', 'html_url', 'body', 'user', 'pull_request_url', 'in_reply_to_id']) {
  test(`does not confirm a success summary missing ${field}`, () => {
    const response = actual(); delete response[field];
    const result = verifyReply(expected, response);
    assert.equal(result.confirmed, false);
    assert.equal(result.url, undefined);
  });
}
for (const [label, change] of [
  ['wrong reply ID', r => { r.id = 102; }],
  ['wrong body', r => { r.body = '전부 완료'; }],
  ['wrong author', r => { r.user.login = 'other'; }],
  ['wrong parent', r => { r.in_reply_to_id = 99; }],
  ['wrong PR', r => { r.pull_request_url = 'https://api.github.com/repos/o/r/pulls/8'; }],
  ['wrong URL target', r => { r.html_url = 'https://github.com/o/r/pull/8#discussion_r101'; }],
  ['URL with other reply ID', r => { r.html_url = 'https://github.com/o/r/pull/7#discussion_r99'; }],
]) test(`does not confirm ${label}`, () => {
  const response = actual(); change(response);
  const result = verifyReply(expected, response);
  assert.equal(result.confirmed, false);
  assert.equal(result.url, undefined);
});
test('normalizes only line endings and rejects meaningful whitespace changes', () => {
  const response = actual(); response.body = expected.body.replaceAll('\n', '\r\n');
  assert.equal(verifyReply(expected, response).confirmed, true);
  response.body += ' ';
  assert.equal(verifyReply(expected, response).confirmed, false);
});
test('does not accept an expected contract with omitted target/body fields', () => {
  assert.equal(verifyReply({ body: expected.body }, actual()).confirmed, false);
});
test('accepts a verified enterprise host without borrowing github.com URLs', () => {
  const contract = { ...expected, host: 'git.example.com' }, response = actual();
  response.html_url = 'https://git.example.com/o/r/pull/7#discussion_r101';
  response.pull_request_url = 'https://git.example.com/api/v3/repos/o/r/pulls/7';
  assert.equal(verifyReply(contract, response).confirmed, true);
});

for (const body of ['반영 완료', '작성 AI: Codex', '회신 유형: 수정 결과', '**회신 유형: 수정 결과 · 작성 AI: <실제 작성 도구>**', '**회신 유형: 승인 완료 · 작성 AI: Codex**']) {
  test('rejects an identical stored body with missing or invalid AI attribution: ' + body, () => {
    const contract = { ...expected, body }, response = { ...actual(), body };
    assert.equal(verifyReply(contract, response).confirmed, false);
  });
}
test('does not accept AI attribution hidden in a quote or fenced example', () => {
  for (const body of ['> ' + expected.body, '\x60\x60\x60markdown\n' + expected.body + '\n\x60\x60\x60'])
    assert.equal(verifyReply({ ...expected, body }, { ...actual(), body }).confirmed, false);
});

for (const kind of ['수정 결과', '검토 결과', '질문 답변', '반려·보류 사유']) {
  test('accepts real-tool attribution for ' + kind, () => {
    for (const tool of ['Claude', 'Codex (GPT-6)']) {
      const body = '**회신 유형: ' + kind + ' · 작성 AI: ' + tool + '**\n\n결과와 남은 판단';
      assert.equal(verifyReply({ ...expected, body }, { ...actual(), body }).confirmed, true);
    }
  });
}

test('CLI prints the same result when it runs through a symlinked install path', t => {
  const script = join(import.meta.dirname, '..', 'skills/git-workflow/scripts/verify-reply.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'verify-reply-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'expected.json'), JSON.stringify(expected));
  writeFileSync(join(dir, 'confirmed.json'), JSON.stringify(actual()));
  writeFileSync(join(dir, 'different.json'), JSON.stringify({ ...actual(), id: 102 }));
  symlinkSync(dirname(script), join(dir, 'scripts-link'));
  symlinkSync(script, join(dir, 'file-link.mjs'));
  const run = (path, response) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [path, '--expected', join(dir, 'expected.json'), '--response', join(dir, response)], { encoding: 'utf8' });
    return { status, stdout, stderr };
  };
  for (const [response, status, confirmed] of [['confirmed.json', 0, true], ['different.json', 2, false]]) {
    const direct = run(script, response);
    assert.equal(direct.status, status);
    assert.equal(JSON.parse(direct.stdout).confirmed, confirmed);
    for (const linked of [join(dir, 'scripts-link', 'verify-reply.mjs'), join(dir, 'file-link.mjs')])
      assert.deepEqual(run(linked, response), direct);
  }
});
