// PreToolUse (Write|Edit|NotebookEdit|PowerShell|Bash): sub-agents may not modify known-good tests.
// A project lists known-good test files in tests/KNOWN_GOOD.lock, one "<sha256>  <relative/path>" per line.
// Only the orchestrator (no agent_id in hook input) may change them, and only after the user approved an intent change.
// Edit/Write: exact path match. Shell: deny when the command names a locked file (or the lock / intent-approval) AND looks like
// a write. This is a heuristic: indirect writes (a script file, variables, encoded commands) can slip through. The backstop is
// _tools/check-tests.ps1 (hash check at commit, in init.ps1 and in the evaluator).
const fs = require('fs');
const path = require('path');
let raw = '';
process.stdin.on('data', d => (raw += d));
process.stdin.on('end', () => {
  let i; try { i = JSON.parse(raw.replace(/^﻿/, '')); } catch { try { require('./applog.js').append(path.join(__dirname, 'protect-tests.log'), JSON.stringify({ t: new Date().toISOString(), error: 'hook input not JSON, call allowed' }) + '\n'); } catch { /* logging only */ } process.exit(0); }
  if (!i.agent_id) process.exit(0); // orchestrator (main thread) is allowed
  const red = s => { try { return require('./redact.js').redact(s); } catch { return '[logging without redaction is off]'; } };   // lazy: a missing file never disables the guard
  try { require('./applog.js').append(path.join(__dirname, 'protect-tests.log'), JSON.stringify({ t: new Date().toISOString(), tool: i.tool_name, cwd: i.cwd, agent: i.agent_type, cmd: red(String((i.tool_input || {}).command || (i.tool_input || {}).file_path || '')).slice(0, 200) }) + '\n'); } catch { /* audit only */ }
  const ti = i.tool_input || {};
  const shell = i.tool_name === 'PowerShell' || i.tool_name === 'Bash';
  const target = ti.file_path || ti.notebook_path;
  if (!shell && !target) process.exit(0);

  // Sub-agents run with cwd = the source root (verified from the audit log), not the project. So find locks from: the cwd and
  // the target / absolute paths in the command (walking up), AND every project folder directly under the source root.
  const SRC = process.env.HOOKS_SRC_ROOT || path.join(require('os').homedir(), 'source');   // env seam: tests point it at a temp folder
  const up = start => { let d = start; for (let n = 0; n < 12; n++) { const c = path.join(d, 'tests', 'KNOWN_GOOD.lock'); if (fs.existsSync(c)) return c; const p = path.dirname(d); if (p === d) break; d = p; } return null; };
  const starts = [path.resolve(i.cwd || '.')];
  if (!shell) starts.push(path.dirname(path.resolve(i.cwd || '.', target)));
  else for (const m of String(ti.command || '').matchAll(/[a-z]:[\\/][^"'\s;|&<>()]+/gi)) starts.push(path.dirname(m[0]));
  const locks = new Set(starts.map(up).filter(Boolean));
  try { for (const d of fs.readdirSync(SRC, { withFileTypes: true })) if (d.isDirectory()) { const c = path.join(SRC, d.name, 'tests', 'KNOWN_GOOD.lock'); if (fs.existsSync(c)) locks.add(c); } } catch { /* ignore */ }
  if (!locks.size) process.exit(0);

  let hit = false;
  for (const lock of locks) {
    const root = path.dirname(path.dirname(lock));
    let rels; try { rels = fs.readFileSync(lock, 'utf8').split(/\r?\n/).map(l => l.trim().split(/\s+/)[1]).filter(Boolean); } catch (e) { try { require('./applog.js').append(path.join(__dirname, 'protect-tests.log'), JSON.stringify({ t: new Date().toISOString(), error: 'lock unreadable: ' + (e && e.code), lock: path.basename(path.dirname(path.dirname(lock))) }) + '\n'); } catch { /* logging only */ } continue; }
    if (!shell) {
      const abs = path.resolve(i.cwd || '.', target).toLowerCase();
      const prot = rels.map(p => path.resolve(root, p).toLowerCase());
      prot.push(path.resolve(lock).toLowerCase(), path.resolve(root, '.agent', 'intent-approval.txt').toLowerCase());
      hit = hit || prot.includes(abs);
    } else {
      const cmd = String(ti.command || '').toLowerCase().replace(/\\/g, '/');
      const names = rels.map(p => path.basename(p).toLowerCase()).concat(['known_good.lock', 'intent-approval']);
      const WRITE = /(set-content|add-content|out-file|clear-content|remove-item|move-item|rename-item|copy-item|new-item|\bsed\b|\btee\b|\brm\b|\bdel\b|\bmv\b|\bcp\b|\bgit\s+(checkout|restore|reset|stash|clean|apply|rm|mv)|>>?|\[io\.file\]::|writealltext|\.replace\()/;
      let plain = cmd; try { plain = require('./redact.js').stripFdRedirects(cmd); } catch { /* keep the raw command: stricter */ }
      hit = hit || (names.some(n => cmd.includes(n)) && WRITE.test(plain));
    }
  }
  if (hit) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
      permissionDecisionReason: 'Known-good test (or its lock). Sub-agents may not modify it, by tool or by shell. A failing known-good test is a product defect: fix the product, report to the orchestrator. Intent changes go through the user.' } }));
  }
  process.exit(0);
});
