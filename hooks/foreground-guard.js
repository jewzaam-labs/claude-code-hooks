// PreToolUse guard: hub thread sessions (env HUB_THREAD_ID) must not run long work in the foreground, so the owner can reach the thread.
// Only the main agent is checked: the hook input carries agent_id inside a subagent, and those calls are skipped.
// Escape hatch: put `# fg-ok` in the command for an intentional short foreground run. Fails open on unreadable input (logged).
const path = require('path');

// Matching is token based: only a command that is actually executed counts, not words inside quotes, heredocs or arguments.
// shortcut: no parsing of $(...), backticks or `bash -c` nesting beyond -c/-command; upgrade if bypasses show up in the log.
const SCRIPTS = [
  ['deploy script', /(^|\/)[\w.-]*deploy[\w.-]*\.(sh|ps1)$/],
  ['browser check (*-check.mjs)', /-check\.mjs$/],
  ['commit skill (runs make check)', /skills\/commit\/scripts\/commit$/],
];
const RUNNERS = new Set(['bash', 'sh', 'zsh', 'powershell', 'pwsh', 'node', 'python', 'python3']);
const PREFIX = new Set(['sudo', 'time', 'nohup', 'env', 'exec', 'command', '&', 'call', 'then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{', '(']);

function stripBodies(t) {
  return t.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\r?\n|$)/g, '$3')
    .replace(/@(['"])[ \t]*\r?\n[\s\S]*?\r?\n[ \t]*\1@/g, '""')
    .replace(/\\\r?\n/g, ' ');
}

// Split into command segments (on ; && || | newline) of unquoted tokens, lowercased with / separators.
function segments(text) {
  const segs = []; let cur = [], tok = '', has = false, q = null;
  const pushTok = () => { if (has) cur.push(tok.toLowerCase().replace(/\\/g, '/')); tok = ''; has = false; };
  const endSeg = () => { pushTok(); if (cur.length) segs.push(cur); cur = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === q) q = null; else if (q === '"' && c === '\\' && text[i + 1] === '"') { tok += '"'; i++; } else tok += c; continue; }
    if (c === "'" || c === '"') { q = c; has = true; continue; }
    if (c === '#' && !has) { while (i + 1 < text.length && text[i + 1] !== '\n') i++; continue; }
    if (c === '\n' || c === ';' || c === '|' || c === '(' || c === ')') { endSeg(); continue; }
    if (c === '&' && text[i + 1] === '&') { endSeg(); i++; continue; }
    if (c === '&' && text[i - 1] !== '>' && text[i - 1] !== '<' && text[i + 1] !== '>') { endSeg(); continue; }
    if (/\s/.test(c)) { pushTok(); continue; }
    tok += c; has = true;
  }
  endSeg();
  return segs;
}

function scriptRule(tok) { const r = SCRIPTS.find(([, re]) => re.test(tok)); return r ? r[0] : ''; }

function matchSegment(t) {
  t = t.slice();
  for (;;) {
    if (!t.length) return '';
    if (/^\w+=/.test(t[0]) || PREFIX.has(t[0])) t.shift();
    else if (t[0] === 'timeout') { t.shift(); while (t.length && /^-/.test(t[0])) t.shift(); if (t.length && /^\d/.test(t[0])) t.shift(); }
    else break;
  }
  const [cmd, ...a] = t, plain = a.filter(x => !x.startsWith('-'));
  const direct = scriptRule(cmd); if (direct) return direct;
  if (RUNNERS.has(cmd)) {
    const ci = a.findIndex(x => x === '-c' || x === '-command');
    if (ci >= 0 && a[ci + 1]) { for (const s of segments(stripBodies(a[ci + 1]))) { const r = matchSegment(s); if (r) return r; } return ''; }
    if (cmd === 'node' && a.includes('--test')) return 'node --test';
    if (cmd.startsWith('python') && a[0] === '-m' && a[1] === 'pytest') return 'pytest';
    for (const x of a) { const r = scriptRule(x); if (r) return r; }
    return '';
  }
  if (cmd === 'make' && a.some(x => x === 'check' || x === 'test')) return 'make check/test';
  if (cmd === 'npm' && (['ci', 'install', 'test'].includes(a[0]) || (a[0] === 'run' && a[1] === 'test'))) return 'npm ci/install/test';
  if (cmd === 'npx' && plain[0] === 'playwright') return 'npx playwright';
  if (cmd === 'pytest') return 'pytest';
  if (cmd === 'dotnet' && ['build', 'test'].includes(a[0])) return 'dotnet build/test';
  if (cmd === 'git' && plain.includes('clone')) return 'git clone';
  if (cmd === 'docker' && a[0] === 'build') return 'docker build';
  if (cmd === 'kubectl' && plain[0] === 'wait') return 'kubectl wait';
  if (cmd === 'gh' && a[0] === 'run' && a[1] === 'watch') return 'gh run watch';
  if (cmd === 'gh' && a[0] === 'pr' && a[1] === 'checks' && a.includes('--watch')) return 'gh pr checks --watch';
  if (cmd === 'sleep') { const n = Number(plain[0]); if (n > 20) return 'sleep over 20 s'; }
  if (cmd === 'start-sleep') {
    const n = Number(a.find(x => /^\d/.test(x)));
    if (n / (a.some(x => /^-m/.test(x)) ? 1000 : 1) > 20) return 'Start-Sleep over 20 s';
  }
  return '';
}

// Returns the matched rule text, or '' to allow.
function decide(i, env = process.env) {
  if (!env.HUB_THREAD_ID || !i || i.agent_id) return '';
  const ti = i.tool_input || {};
  if (i.tool_name === 'Agent' || i.tool_name === 'Task') return ti.run_in_background === false ? 'foreground Agent (run_in_background is false)' : '';
  if (i.tool_name !== 'Bash' && i.tool_name !== 'PowerShell') return '';
  if (ti.run_in_background === true) return '';
  const raw = String(ti.command || '');
  if (raw.toLowerCase().includes('# fg-ok')) return '';
  if (Number(ti.timeout) > 60000) return `timeout ${ti.timeout} ms is over 60000`;
  for (const s of segments(stripBodies(raw))) { const r = matchSegment(s); if (r) return r; }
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
