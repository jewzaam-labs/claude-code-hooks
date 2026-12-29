// PreToolUse guard: hub thread sessions (env HUB_THREAD_ID) must not run long work in the foreground, so the owner can reach the thread.
// Only the main agent is checked: the hook input carries agent_id inside a subagent, and those calls are skipped.
// Escape hatch: put `# fg-ok` in the command for an intentional short foreground run. Fails open on unreadable input (logged).
const path = require('path');

const LONG = [
  ['make check/test', /\bmake\s+(check|test)\b/],
  ['npm ci/install/test', /\bnpm\s+(ci|install|test|run\s+test)\b/],
  ['npx playwright', /\bnpx\s+playwright\b/],
  ['node --test', /\bnode\s+(\S+\s+)*--test\b/],
  ['pytest', /\bpytest\b/],
  ['dotnet build/test', /\bdotnet\s+(build|test)\b/],
  ['git clone', /\bgit\s+clone\b/],
  ['sleep over 20 s', /\bsleep\s+(\d+(\.\d+)?)\b/, m => Number(m[1]) > 20],
  ['Start-Sleep over 20 s', /\bstart-sleep\s+(?:-s(?:econds)?\s+)?(\d+(\.\d+)?)\b/, m => Number(m[1]) > 20],
  ['deploy script', /[\w.-]*deploy[\w.-]*\.(sh|ps1)\b/],
  ['docker build', /\bdocker\s+build\b/],
  ['kubectl wait', /\bkubectl\s+wait\b/],
  ['gh run watch', /\bgh\s+run\s+watch\b/],
  ['gh pr checks --watch', /\bgh\s+pr\s+checks\b[^|;&\n]*--watch\b/],
  ['browser check (*-check.mjs)', /-check\.mjs\b/],
  ['commit skill (runs make check)', /skills\/commit\/scripts\/commit\b/],
];

// Returns the matched rule text, or '' to allow.
function decide(i, env = process.env) {
  if (!env.HUB_THREAD_ID || !i || i.agent_id) return '';
  const ti = i.tool_input || {};
  if (i.tool_name === 'Agent' || i.tool_name === 'Task') return ti.run_in_background === false ? 'foreground Agent (run_in_background is false)' : '';
  if (i.tool_name !== 'Bash' && i.tool_name !== 'PowerShell') return '';
  if (ti.run_in_background === true) return '';
  const cmd = String(ti.command || '').toLowerCase().replace(/\\/g, '/');
  if (cmd.includes('# fg-ok')) return '';
  if (Number(ti.timeout) > 60000) return `timeout ${ti.timeout} ms is over 60000`;
  for (const [name, re, test] of LONG) { const m = re.exec(cmd); if (m && (!test || test(m))) return name; }
  return '';
}
exports.decide = decide;

function log(rec) {
  try { require('./applog.js').append(path.join(__dirname, 'foreground-guard.log'), JSON.stringify({ t: new Date().toISOString(), ...rec }) + '\n'); } catch { /* audit only */ }
}

if (require.main === module) {
  let raw = '';
  process.stdin.on('data', d => (raw += d));
  process.stdin.on('end', () => {
    let i; try { i = JSON.parse(raw.replace(/^﻿/, '')); } catch { log({ error: 'hook input not JSON, call allowed' }); process.exit(0); }
    const why = decide(i);
    if (why) {
      const ti = i.tool_input || {};
      let sample = '[logging without redaction is off]';
      try { sample = require('./redact.js').redact(String(ti.command || ti.description || '')).slice(0, 160); } catch { /* keep placeholder */ }
      log({ tool: i.tool_name, why, sample });
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
        permissionDecisionReason: `Foreground limit: this can run longer than 30 s. Re-run it with run_in_background: true (Bash/PowerShell) or as a background Agent, then end your turn or continue other work; you are notified when it finishes. Matched rule: ${why}. For an intentional short foreground run, add the marker "# fg-ok" to the command.` } }));
    }
    process.exit(0);
  });
}
