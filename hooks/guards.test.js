const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'guards-'));
// Runs a hook with an isolated home and source root; ORCH_WORKER must not leak in from the host session.
function run(script, input, args = [], extra = {}) {
  const home = tmp(), src = tmp();
  const env = { ...process.env, USERPROFILE: home, HOME: home, HOOKS_SRC_ROOT: src, ...extra };
  if (!('ORCH_WORKER' in extra)) delete env.ORCH_WORKER;
  const r = spawnSync(process.execPath, [path.join(__dirname, script), ...args], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env });
  fs.rmSync(home, { recursive: true, force: true });
  return { stdout: r.stdout, status: r.status, src };
}
const denied = r => /"permissionDecision":"deny"/.test(r.stdout);
const agent = (model, extra = {}) => ({ tool_name: 'Agent', tool_input: { model, description: 'x', ...extra } });

test('agent-guard: missing, fable, inherit, fork, unapproved opus and unparsable input are denied', () => {
  for (const i of [agent(''), agent('fable'), agent('claude-fable-5'), agent('inherit'), agent('sonnet', { subagent_type: 'fork' }), agent('opus')])
    assert.ok(denied(run('agent-guard.js', i)), JSON.stringify(i));
  assert.ok(denied(run('agent-guard.js', 'not json')), 'fails closed');
});

test('agent-guard: sonnet, haiku and research opus are allowed', () => {
  for (const i of [agent('sonnet'), agent('haiku'), agent('opus', { description: '[research] x' })])
    assert.equal(run('agent-guard.js', i).stdout, '', JSON.stringify(i));
});

const sub = (tool, ti) => ({ agent_id: 'a', tool_name: tool, tool_input: ti, cwd: 'C:\\Users\\thele\\source' });

test('subagent-guard: secrets, guard files and system actions are denied with Windows paths', () => {
  assert.ok(denied(run('subagent-guard.js', sub('Read', { file_path: 'C:\\Users\\thele\\.credentials.json' }))));
  assert.ok(denied(run('subagent-guard.js', sub('Edit', { file_path: 'C:\\Users\\thele\\.claude\\settings.json' }))));
  assert.ok(denied(run('subagent-guard.js', sub('PowerShell', { command: 'Set-Content C:\\Users\\thele\\.claude\\hooks\\x.js hi' }))));
  assert.ok(denied(run('subagent-guard.js', sub('Bash', { command: 'git push --force origin x' }))));
  assert.ok(denied(run('subagent-guard.js', sub('PowerShell', { command: 'Start-Process x -Verb RunAs' }))));
});

test('subagent-guard: ordinary work and the orchestrator are allowed', () => {
  assert.equal(run('subagent-guard.js', sub('Bash', { command: 'git status' })).stdout, '');
  assert.equal(run('subagent-guard.js', sub('Edit', { file_path: 'C:\\Users\\thele\\source\\repo\\a.js' })).stdout, '');
  assert.equal(run('subagent-guard.js', { tool_name: 'Edit', tool_input: { file_path: 'C:\\Users\\thele\\.claude\\settings.json' } }).stdout, '');
});

test('orch-state: stopfailure writes limit.json under the source root, redacted; ORCH_WORKER writes nothing; bad input is logged', () => {
  const r = run('orch-state.js', { session_id: 's', cwd: 'c', error: 'rate_limit', last_assistant_message: 'limit hit, resets 5pm ghp_' + 'a'.repeat(30) }, ['stopfailure']);
  const j = JSON.parse(fs.readFileSync(path.join(r.src, '_claude', 'state', 'limit.json'), 'utf8'));
  assert.equal(j.error, 'rate_limit');
  assert.ok(!j.message.includes('ghp_'), 'persisted text is redacted');
  const w = run('orch-state.js', { session_id: 's' }, ['stopfailure'], { ORCH_WORKER: '1' });
  assert.ok(!fs.existsSync(path.join(w.src, '_claude', 'state', 'limit.json')));
  const b = run('orch-state.js', 'not json', ['stop']);
  assert.equal(b.status, 0);
  assert.match(fs.readFileSync(path.join(b.src, '_claude', 'state', 'orch-state-errors.log'), 'utf8'), /input not JSON/);
});
