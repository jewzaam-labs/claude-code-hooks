// SubagentStart hook: Explore, Plan and web-fetch sub-agents do not load CLAUDE.md, so hand them the owner's rules as additionalContext.
// Fails open: any problem means no context, never a blocked sub-agent. Claude Code caps additionalContext at 10,000 characters.
const fs = require('fs');
const path = require('path');

const SRC_ROOT = process.env.HOOKS_SRC_ROOT || 'C:/Users/thele/source';
const TYPES = /^(Explore|Plan|web-fetch)$/;   // general-purpose and custom agents load CLAUDE.md themselves
const MAX = 9500;

function read(f) { try { return fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim(); } catch { return ''; } }

function rulesText(root) {
  const parts = [];
  const claude = read(path.join(root, 'CLAUDE.md'));
  if (claude) parts.push(`## ${path.join(root, 'CLAUDE.md')}\n${claude}`);
  const dir = path.join(root, '.claude', 'rules');
  let names = [];
  try { names = fs.readdirSync(dir).filter(n => n.endsWith('.md')).sort(); } catch { /* no rules dir */ }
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
      const i = JSON.parse(raw.replace(/^\uFEFF/, ''));
      if (!TYPES.test(String(i.agent_type || ''))) process.exit(0);
      const ctx = rulesText(SRC_ROOT);
      if (ctx) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: ctx } }));
    } catch { /* fail open */ }
    process.exit(0);
  });
}
