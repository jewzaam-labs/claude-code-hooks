const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { decide } = require('./foreground-guard.js');

const ENV = { HUB_THREAD_ID: '1' };
const sh = (command, extra = {}, tool = 'Bash') => ({ tool_name: tool, tool_input: { command, ...extra } });

test('denies each long-work rule', () => {
  const cmds = ['make check', 'make test', 'npm ci', 'npm install', 'npm test', 'npm run test', 'npx playwright test', 'node --test hooks/*.test.js',
    'pytest -q', 'dotnet build', 'dotnet test', 'git clone https://x/y', 'sleep 30', 'Start-Sleep -Seconds 25', 'Start-Sleep 60', 'bash scripts/deploy.sh',
    './k3s-deploy-all.sh', 'pwsh deploy-app.ps1', 'docker build .', 'kubectl wait --for=condition=ready pod/x', 'gh run watch 1', 'gh pr checks 5 --watch',
    'node ui-check.mjs', 'bash ~/.claude/skills/commit/scripts/commit', 'bash C:\\Users\\x\\.claude\\skills\\commit\\scripts\\commit "msg"'];
  for (const c of cmds) for (const tool of ['Bash', 'PowerShell']) assert.ok(decide(sh(c, {}, tool), ENV), `${tool}: ${c}`);
});

test('denies long timeout and foreground Agent/Task', () => {
  assert.match(decide(sh('echo hi', { timeout: 120000 }), ENV), /timeout/);
  for (const tool of ['Agent', 'Task']) assert.ok(decide({ tool_name: tool, tool_input: { run_in_background: false } }, ENV));
});

test('allows short, background, other tools, subagents and unset env', () => {
  for (const c of ['ls', 'git status', 'sleep 5', 'Start-Sleep -Seconds 20', 'gh pr checks 5', 'git commit -m x']) assert.equal(decide(sh(c), ENV), '', c);
  assert.equal(decide(sh('make check', { run_in_background: true }), ENV), '');
  assert.equal(decide(sh('ls', { timeout: 60000 }), ENV), '');
  assert.equal(decide({ tool_name: 'Agent', tool_input: {} }, ENV), '');
  assert.equal(decide({ tool_name: 'Agent', tool_input: { run_in_background: true } }, ENV), '');
  assert.equal(decide({ tool_name: 'Read', tool_input: { file_path: 'make check' } }, ENV), '');
  assert.equal(decide({ ...sh('make check'), agent_id: 'a1' }, ENV), '');
  assert.equal(decide(sh('make check'), {}), '');
});

test('matches only executed commands, not text', () => {
  for (const c of ['cat .worktrees/hub-auto-deploy/scripts/install-auto-deploy.ps1 | head -30', 'grep "make check" Makefile', 'echo npm test',
    "gh pr create --body-file - <<'EOF'\nran make check and npm test\nEOF", 'gh pr create --body @"\nmake check\n"@', 'git commit -m "docs: make check"'])
    assert.equal(decide(sh(c), ENV), '', c);
  for (const c of ['cd x && make check', 'FOO=bar make check', 'git status; npm test', 'timeout 400 bash ~/.claude/skills/commit/scripts/commit "msg"',
    'bash "$TEMP/deploy144.sh"', "cat <<'EOF' > f\nx\nEOF\nmake check", 'powershell -File deploy.ps1', 'bash -c "make check"'])
    assert.ok(decide(sh(c), ENV), c);
});

test('sees commands behind &, keywords, groups and line continuations', () => {
  for (const c of ['true & make check', 'if x; then make check; fi', 'for i in 1; do npm test; done', '(make check)', '{ make check; }',
    'make \\\ncheck', 'echo $(make check)', 'if make check; then echo; fi', '! make check', 'time make check'])
    assert.ok(decide(sh(c), ENV), c);
  for (const c of ['ls 2>&1', 'make --version &> /dev/null', 'echo "a & b (make check)"', 'echo hi; echo (x)'])
    assert.equal(decide(sh(c), ENV), '', c);
});

test('fg-ok marker allows', () => {
  assert.equal(decide(sh('make check # fg-ok'), ENV), '');
  assert.notEqual(decide(sh('make check', { timeout: 90000 }), ENV), '');
  assert.equal(decide(sh('sleep 30 # fg-ok', { timeout: 90000 }), ENV), '');
});

test('process: deny output, allow output, fail open on bad input', () => {
  const run = (input, env) => spawnSync(process.execPath, [path.join(__dirname, 'foreground-guard.js')], { input, env: { ...process.env, HUB_THREAD_ID: '', ...env }, encoding: 'utf8', timeout: 10000 });
  const log = path.join(__dirname, 'foreground-guard.log');
  const before = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  try {
    const d = run(JSON.stringify(sh('make check')), ENV);
    const out = JSON.parse(d.stdout).hookSpecificOutput;
    assert.equal(d.status, 0);
    assert.equal(out.permissionDecision, 'deny');
    assert.match(out.permissionDecisionReason, /run_in_background: true/);
    assert.match(out.permissionDecisionReason, /make check/);
    assert.equal(run(JSON.stringify(sh('make check')), {}).stdout, '');
    const bad = run('not json', ENV);
    assert.equal(bad.status, 0);
    assert.equal(bad.stdout, '');
    assert.match(fs.readFileSync(log, 'utf8'), /not JSON/);
  } finally { if (before) fs.writeFileSync(log, before); else fs.rmSync(log, { force: true }); }
});
