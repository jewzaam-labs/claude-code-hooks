// Rules-read gate for sessions hosted by discord-agent-hub (env HUB_THREAD_ID, set by discord-agent-runner).
//   node rules-gate.js start  (SessionStart, matcher compact|resume): write a marker listing the rules files still unread.
//   node rules-gate.js pre    (PreToolUse, matcher *): while a marker exists, deny every tool call except a full Read of a listed file.
// Never applies to sub-agents (hook input has agent_id) or to sessions without HUB_THREAD_ID (plain terminal).
// Fails open on any error; markers older than 6 h are ignored. Only a Read covering the whole file counts:
// no limit, or limit >= the file's line count, and offset absent/0/1.
const fs = require('fs'), path = require('path');

const MAX_AGE_MS = 6 * 3600 * 1000;
// Fallback list; the hub publishes the live one (the same list it names in its compact/resume prompts) to rules-files.json.
const DEFAULT_FILES = [
  'C:/Users/thele/source/_claude/templates/SESSION-BOOT.md',
  'C:/Users/thele/source/_claude/PROCESS.md',
  'C:/Users/thele/source/_claude/templates/USER-RULES.md',
  'C:/Users/thele/.claude/CLAUDE.md',
  'C:/Users/thele/source/CLAUDE.md',
];
const norm = p => String(p || '').replace(/\\/g, '/').toLowerCase();
const baseDir = env => env.RULES_GATE_HOME || path.join(env.LOCALAPPDATA || '', 'discord-agent-hub');
const markerFile = (env, sid) => path.join(baseDir(env), 'rules-gate', String(sid).replace(/[^\w-]/g, '_') + '.json');

function ruleFiles(env) {
  let list = DEFAULT_FILES;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(baseDir(env), 'rules-files.json'), 'utf8').replace(/^\uFEFF/, ''));
    if (Array.isArray(j.files) && j.files.length) list = j.files;
  } catch { /* hub has not published a list yet: default */ }
  return list.filter(f => { try { return fs.statSync(f).isFile(); } catch { return false; } });
}
const readMarker = (env, sid) => {
  try {
    const m = JSON.parse(fs.readFileSync(markerFile(env, sid), 'utf8'));
    return Date.now() - m.t > MAX_AGE_MS || !Array.isArray(m.files) ? null : m;
  } catch { return null; }
};
const lineCount = f => fs.readFileSync(f, 'utf8').split('\n').length;

function onStart(env, i) {
  if (!env.HUB_THREAD_ID || i.agent_id || !i.session_id) return;
  const files = ruleFiles(env);
  if (!files.length) return;
  fs.mkdirSync(path.dirname(markerFile(env, i.session_id)), { recursive: true });
  fs.writeFileSync(markerFile(env, i.session_id), JSON.stringify({ t: Date.now(), files }));
}

// Returns a deny reason, or null to allow (and updates the marker when a rules file was read).
function onPre(env, i) {
  if (!env.HUB_THREAD_ID || i.agent_id || !i.session_id) return null;
  const m = readMarker(env, i.session_id);
  if (!m) return null;
  const ti = i.tool_input || {};
  if (i.tool_name === 'Read' && ti.file_path) {
    const hit = m.files.find(f => norm(f) === norm(path.resolve(String(ti.file_path).replace(/\\/g, '/'))));
    if (hit) {
      let whole = !ti.offset || ti.offset <= 1;
      if (whole && ti.limit) { try { whole = ti.limit >= lineCount(hit); } catch { whole = true; } }
      if (whole) {
        const left = m.files.filter(f => f !== hit);
        if (left.length) fs.writeFileSync(markerFile(env, i.session_id), JSON.stringify({ t: m.t, files: left }));
        else fs.unlinkSync(markerFile(env, i.session_id));
      }
      return null; // a partial read of a listed file is allowed but does not count
    }
  }
  return `Your context was compacted or resumed, so the owner's rules are not loaded. Before any other tool call, read each of these files in full with the Read tool (no offset or limit, or a limit that covers the whole file): ${m.files.join(', ')}. Every other tool call is denied until all are read.`;
}
module.exports = { onStart, onPre, markerFile, DEFAULT_FILES };

if (require.main === module) {
  let raw = '';
  process.stdin.on('data', d => (raw += d));
  process.stdin.on('end', () => {
    try {
      const i = JSON.parse(raw.replace(/^\uFEFF/, ''));
      if (process.argv[2] === 'start') onStart(process.env, i);
      else {
        const reason = onPre(process.env, i);
        if (reason) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
      }
    } catch { /* fail open */ }
    process.exit(0);
  });
}
