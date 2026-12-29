// SubagentStart hook: Explore, Plan and web-fetch sub-agents do not load CLAUDE.md, so hand them the owner's rules as additionalContext.
// Fails open: any problem means no context, never a blocked sub-agent. Claude Code caps additionalContext at 10,000 characters.
const fs = require('fs');
const path = require('path');

const SRC_ROOT = process.env.HOOKS_SRC_ROOT || path.join(require('os').homedir(), 'source');
const TYPES = /^(Explore|Plan|web-fetch)$/;   // general-purpose and custom agents load CLAUDE.md themselves
const MAX = 9500;

// Best-effort audit line, same pattern as the sibling hooks (lazy applog require inside a try). Never changes the fail-open result.
function log(o) { try { require('./applog.js').append(process.env.HOOKS_RULES_LOG || path.join(__dirname, 'subagent-rules.log'), JSON.stringify({ t: new Date().toISOString(), ...o }) + '\n'); } catch { /* logging only */ } }

function read(f, optional) { try { return fs.readFileSync(f, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n').trim(); } catch (e) { if (!(optional && e.code === 'ENOENT')) log({ error: 'rules file unreadable, skipped', file: f, code: e.code }); return ''; } }

function rulesText(root) {
  const parts = [];
  const claude = read(path.join(root, 'CLAUDE.md'));
  if (claude) parts.push(`## ${path.join(root, 'CLAUDE.md')}\n${claude}`);
  const dir = path.join(root, '.claude', 'rules');
  let names = [];
  try { names = fs.readdirSync(dir).filter(n => n.endsWith('.md')).sort(); } catch (e) { if (e.code !== 'ENOENT') log({ error: 'rules dir unreadable, skipped', file: dir, code: e.code }); }
  for (const n of names) { const t = read(path.join(dir, n)); if (t) parts.push(`## ${path.join(dir, n)}\n${t}`); }
  if (!parts.length) return '';
  const head = "The owner's standing rules (your sub-agent type does not load CLAUDE.md itself):\n\n";
  const s = head + parts.join('\n\n');
  return s.length > MAX ? s.slice(0, MAX) + '\n... (truncated; read the files for the rest)' : s;
}

module.exports = { rulesText, TYPES, MAX };

if (require.main === module) {
  let raw = '';
  process.stdin.on('data', d => (raw += d));
  process.stdin.on('end', () => {
    try {
      let i; try { i = JSON.parse(raw.replace(/^﻿/, '')); } catch { log({ error: 'hook input not JSON, no rules injected' }); process.exit(0); }
      if (!TYPES.test(String(i.agent_type || ''))) process.exit(0);
      const ctx = rulesText(SRC_ROOT);
      if (ctx) { process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: ctx } })); log({ injected: i.agent_type, length: ctx.length }); }
      else log({ error: 'no rules found, nothing injected', root: SRC_ROOT });
    } catch (e) { log({ error: 'hook failed, no rules injected', message: String(e && e.message) }); }
    process.exit(0);
  });
}
