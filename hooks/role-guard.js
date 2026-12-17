// PreToolUse (Write|Edit|NotebookEdit|PowerShell|Bash): card 36 curator/builder split. A guard against mistakes, not a security boundary.
// Role comes from env BOARD_ROLE, inherited by sub-agents: 'curator' may write only specs/NN-*.md (+ temp/scratch files);
// 'implementation' (the builder) may not write specs/NN-*.md. Any other role (or none) is not restricted here.
// Shell: heuristic on write-looking commands, like protect-tests.js; git/gh/board.ps1 commands are not judged for the curator.
const path = require('path');
const ROLE = (process.env.BOARD_ROLE || '').toLowerCase();
const WRITE = /(set-content|add-content|out-file|clear-content|remove-item|move-item|rename-item|copy-item|new-item|\bsed\b|\btee\b|\brm\b|\bdel\b|\bmv\b|\bcp\b|>>?|\[io\.file\]::|writealltext|\.replace\()/;
const SPEC = /(^|\/)specs\/\d+-[^/]+\.md$/;
const SPECS_MENTION = /specs\/\d+-[^\s"']*\.md/;
const SCRATCH = /\/(temp|tmp|scratchpad)\//;
const norm = p => String(p || '').replace(/\\/g, '/').toLowerCase();

// Returns a deny reason, or null to allow.
function decide(role, tool, ti) {
  if (role !== 'curator' && role !== 'implementation') return null;
  const shell = tool === 'PowerShell' || tool === 'Bash';
  if (!shell) {
    const target = ti.file_path || ti.notebook_path;
    if (!target) return null;
    const t = norm(target);
    if (role === 'implementation' && SPEC.test(t)) return 'Builder may not change the spec. Post `blocked:` with numbered problems and move the card to Refinement; the curator resolves it.';
    if (role === 'curator' && !SPEC.test(t) && !SCRATCH.test(t)) return 'Curator may change only specs/NN-*.md (and the issue). Code is the builder\'s; put the work on a card.';
    return null;
  }
  const cmd = norm(ti.command);
  let plain = cmd; try { plain = require('./redact.js').stripFdRedirects(cmd); } catch { /* keep the raw command */ }
  if (!WRITE.test(plain)) return null;
  if (role === 'implementation' && SPECS_MENTION.test(cmd)) return 'Builder may not change the spec by shell either.';
  if (role === 'curator' && !/^\s*(git|gh|&?\s*\S*board\.ps1|powershell\b.*board\.ps1)/.test(cmd) && !SPECS_MENTION.test(cmd) && !SCRATCH.test(cmd)) return 'Curator shell commands that write must target specs/NN-*.md, scratch files, or be git/gh/board.ps1.';
  return null;
}
module.exports = { decide };

if (require.main === module) {
  let raw = '';
  process.stdin.on('data', d => (raw += d));
  process.stdin.on('end', () => {
    let i; try { i = JSON.parse(raw.replace(/^﻿/, '')); } catch { try { require('./applog.js').append(require('path').join(__dirname, 'role-guard.log'), JSON.stringify({ t: new Date().toISOString(), error: 'hook input not JSON, call allowed' }) + '\n'); } catch { /* logging only */ } process.exit(0); }
    const reason = decide(ROLE, i.tool_name, i.tool_input || {});
    if (reason) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
    process.exit(0);
  });
}
