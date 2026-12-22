const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { redact, stripFdRedirects } = require('./redact.js');

test('redact: tokens, keys and password assignments become placeholders', () => {
  const out = redact('curl -H "x: ghp_' + 'a'.repeat(30) + '" password=hunter2 sk-ant-' + 'b'.repeat(20));
  assert.ok(!out.includes('ghp_') && !out.includes('hunter2') && !out.includes('sk-ant-'));
  assert.match(out, /\[redacted-github-token\]/);
});

test('redact: env-style names with the keyword after an underscore or hyphen are redacted', () => {
  for (const s of ['GH_TOKEN=abc123', 'DB_PASSWORD: hunter2', 'access_token=abc123', 'ANTHROPIC_API_KEY=zzz', 'CLIENT_SECRET="a b"', 'x-auth-token=abc123']) {
    const out = redact(s);
    assert.match(out, /\[redacted\]/, s);
    assert.doesNotMatch(out, /abc123|hunter2|zzz|a b/, s);
  }
  assert.equal(redact('mytokens=1 retoken=2'), 'mytokens=1 retoken=2');
});

test('stripFdRedirects: fd redirects go, a redirect to a file stays', () => {
  assert.doesNotMatch(stripFdRedirects('node t.js 2>&1'), />/);
  assert.doesNotMatch(stripFdRedirects('cmd >/dev/null 2>nul >$null'), />/);
  assert.match(stripFdRedirects('echo x > tests/a.test.js'), />/);
  assert.match(stripFdRedirects('echo x >> tests/a.test.js'), />/);
});

// protect-tests.js end to end: a sub-agent may run a known-good test (2>&1) but not redirect output into it
function runHook(cmd) {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-'));
  fs.mkdirSync(path.join(proj, 'tests'));
  fs.writeFileSync(path.join(proj, 'tests', 'KNOWN_GOOD.lock'), 'abc  tests/a.test.js\n');
  const r = spawnSync(process.execPath, [path.join(__dirname, 'protect-tests.js')], {
    input: JSON.stringify({ agent_id: 'x', tool_name: 'Bash', cwd: proj, tool_input: { command: cmd } }),
    encoding: 'utf8', env: { ...process.env, HOOKS_SRC_ROOT: proj },   // never read the machine's live locks
  });
  fs.rmSync(proj, { recursive: true, force: true });
  return r.stdout;
}

test('protect-tests: running a locked test with 2>&1 is allowed; writing into it is denied', () => {
  assert.equal(runHook('node tests/a.test.js 2>&1'), '');
  assert.match(runHook('echo x > tests/a.test.js'), /"permissionDecision":"deny"/);
  assert.match(runHook('rm tests/a.test.js'), /"permissionDecision":"deny"/);
});

test('redact: more credential formats (AWS, npm, JWT, Bearer, URL passwords, Authorization)', () => {
  const s = [
    'AKIA' + 'A'.repeat(16),
    'npm_' + 'b'.repeat(36),
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijkLMNOP',
    'Bearer ' + 'c'.repeat(30),
    'https://user:hunter2@example.com/x',
    'Authorization: Basic ZGVhZGJlZWY=',
  ].join(' ');
  const out = redact(s);
  for (const bad of ['AKIAAAAA', 'npm_bbbb', 'eyJhbGci', 'cccccc', 'hunter2', 'ZGVhZGJlZWY']) assert.ok(!out.includes(bad), bad);
});

test('redact: JSON-form secrets, and redact-before-truncate for a PEM block', () => {
  const j = redact('{"token":"abc123def456","password": "hunter2", "api_key":"k"}');
  assert.ok(!/abc123def456|hunter2/.test(j), j);
  const pem = '-----BEGIN PRIVATE KEY-----\n' + 'A'.repeat(300) + '\n-----END PRIVATE KEY-----';
  assert.ok(!redact(pem).includes('AAAA'));
});

test('stripFdRedirects: &> to a real file still counts as a write, &>/dev/null does not', () => {
  assert.match(stripFdRedirects('echo x &> tests/a.test.js'), /&>/);
  assert.doesNotMatch(stripFdRedirects('cmd &>/dev/null'), />/);
});

test('protect-tests: &> into a locked test is denied', () => {
  assert.match(runHook('echo x &> tests/a.test.js'), /"permissionDecision":"deny"/);
});

test('applog: a log past the cap is rotated to .old', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'al-'));
  const f = path.join(dir, 'x.log');
  const { append } = require('./applog.js');
  append(f, 'a'.repeat(50), 40);
  append(f, 'b\n', 40);
  assert.equal(fs.readFileSync(f + '.old', 'utf8'), 'a'.repeat(50));
  assert.equal(fs.readFileSync(f, 'utf8'), 'b\n');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('notify.js removes its payload file even when it returns early (no config)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nt-'));
  const payload = path.join(dir, 'p.json');
  fs.writeFileSync(payload, JSON.stringify({ last_assistant_message: 'secret ghp_' + 'a'.repeat(30) }));
  spawnSync(process.execPath, [path.join(__dirname, '..', 'legacy-discord', 'notify.js'), 'answer', payload], { encoding: 'utf8' });
  assert.equal(fs.existsSync(payload), false);
  fs.rmSync(dir, { recursive: true, force: true });
});
