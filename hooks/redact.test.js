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
    encoding: 'utf8',
  });
  fs.rmSync(proj, { recursive: true, force: true });
  return r.stdout;
}

test('protect-tests: running a locked test with 2>&1 is allowed; writing into it is denied', () => {
  assert.equal(runHook('node tests/a.test.js 2>&1'), '');
  assert.match(runHook('echo x > tests/a.test.js'), /"permissionDecision":"deny"/);
  assert.match(runHook('rm tests/a.test.js'), /"permissionDecision":"deny"/);
});
