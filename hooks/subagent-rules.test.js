const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function run(root, input) {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'subagent-rules.js')], {
    input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env: { ...process.env, HOOKS_SRC_ROOT: root },
  });
  return { code: r.status, out: r.stdout };
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-'));
  fs.mkdirSync(path.join(root, '.claude', 'rules'), { recursive: true });
  fs.writeFileSync(path.join(root, 'CLAUDE.md'), '\uFEFFROOT RULE\r\n');
  fs.writeFileSync(path.join(root, '.claude', 'rules', 'b.md'), 'RULE B');
  fs.writeFileSync(path.join(root, '.claude', 'rules', 'a.md'), 'RULE A');
  fs.writeFileSync(path.join(root, '.claude', 'rules', 'x.txt'), 'IGNORED');
  return root;
}

test('Explore, Plan and web-fetch get CLAUDE.md and the rules files as additionalContext', () => {
  const root = fixture();
  for (const t of ['Explore', 'Plan', 'web-fetch']) {
    const r = run(root, { agent_id: 'a', agent_type: t, hook_event_name: 'SubagentStart' });
    assert.equal(r.code, 0);
    const o = JSON.parse(r.out).hookSpecificOutput;
    assert.equal(o.hookEventName, 'SubagentStart');
    assert.match(o.additionalContext, /ROOT RULE[^]*RULE A[^]*RULE B/);
    assert.doesNotMatch(o.additionalContext, /IGNORED|\uFEFF/);
  }
  fs.rmSync(root, { recursive: true, force: true });
});

test('other agent types get nothing; bad input and a missing root fail open', () => {
  const root = fixture();
  assert.equal(run(root, { agent_type: 'general-purpose' }).out, '');
  assert.equal(run(root, 'not json').out, '');
  assert.equal(run(path.join(root, 'nope'), { agent_type: 'Explore' }).out, '');
  assert.equal(run(root, 'not json').code, 0);
  fs.rmSync(root, { recursive: true, force: true });
});

test('the context is capped below 10,000 characters', () => {
  const root = fixture();
  fs.writeFileSync(path.join(root, '.claude', 'rules', 'big.md'), 'z'.repeat(20000));
  const ctx = JSON.parse(run(root, { agent_type: 'Plan' }).out).hookSpecificOutput.additionalContext;
  assert.ok(ctx.length < 10000 && ctx.endsWith('read the files for the rest)'));
  fs.rmSync(root, { recursive: true, force: true });
});
