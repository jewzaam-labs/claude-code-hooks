// Deterministic Discord behavior as hooks (no reliance on the model remembering). Usage: node hook.js <prompt|ask|replyguard>
//  prompt      (UserPromptSubmit)  record where the latest user prompt came from -> state/inbound.json {origin: discord|terminal, chat_id, message_id, t}
//  ask         (PreToolUse AskUserQuestion)  Discord-origin turn: post the question to that chat/thread and DENY the terminal prompt (it would block
//              the turn, and a Discord reply cannot be read while blocked); terminal-origin: mirror it to Discord and allow.
//  replyguard  (PreToolUse mcp__plugin_discord_discord__reply)  deny mid-turn replies (no chatter): the Stop hook posts the final message,
//              the question hook posts questions. Replies that attach files are allowed.
// Not configured (no config.json) or worker session = no-op. Fails open: a bug here must never block work.
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
if (process.env.ORCH_WORKER) process.exit(0);
const mode = process.argv[2];
const STATE = path.join(__dirname, '..', 'state');
let raw = '';
process.stdin.on('data', d => (raw += d));
process.stdin.on('end', () => {
  let cfg, i = {};
  try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8').replace(/^﻿/, '')); } catch { process.exit(0); }   // Discord not wired
  try { i = JSON.parse(raw.replace(/^﻿/, '')); } catch { process.exit(0); }
  try { if (require('../hooks/hubsession.js')(i.session_id)) process.exit(0); } catch { /* fail open */ }   // hub-hosted session: the old Discord system stays out of it
  const readJ = f => { try { return JSON.parse(fs.readFileSync(path.join(STATE, f), 'utf8').replace(/^﻿/, '')); } catch { return null; } };
  const writeJ = (f, o) => { try { fs.mkdirSync(STATE, { recursive: true }); const p = path.join(STATE, f); fs.writeFileSync(p + '.tmp', JSON.stringify(o)); fs.renameSync(p + '.tmp', p); } catch { /* best effort */ } };
  const notify = (kind, payload) => { try { fs.mkdirSync(STATE, { recursive: true }); const f = path.join(STATE, `notify-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.json`); fs.writeFileSync(f, JSON.stringify(payload)); spawn(process.execPath, [path.join(__dirname, 'notify.js'), kind, f], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch { /* best effort */ } };
  const deny = reason => process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
  const fresh = ib => ib && ib.origin === 'discord' && /^\d{15,25}$/.test(String(ib.chat_id)) && Date.now() - ib.t < 12 * 3600e3;

  if (mode === 'prompt') {
    // The channel tag is the only proof a prompt came from the owner on Discord, so it counts only at the very start of the prompt
    // field: a forged tag inside fetched or quoted text (or anywhere in the raw hook JSON) must not redirect the answer.
    const text = typeof i.prompt === 'string' ? i.prompt : '';
    const tag = text.match(/^\s*<channel\b[^>]*source=\\?"plugin:discord:discord\\?"[^>]*>/);
    const attr = (t, n) => { const m = t.match(new RegExp(n + '=\\\\?"(\\d+)\\\\?"')); return m ? m[1] : null; };
    if (process.env.DISCORD_HOOK_DEBUG) try { require('../hooks/applog.js').append(path.join(STATE, 'discord-hook-debug.log'), JSON.stringify({ t: new Date().toISOString(), keys: Object.keys(i), tag: !!tag, head: (() => { try { return require('./notify.js').redact(String(text).slice(0, 80).replace(/\s+/g, ' ')); } catch { return ''; } })() }) + '\n'); } catch { /* audit only */ }
    if (tag && attr(tag[0], 'user_id') === String(cfg.userId) && attr(tag[0], 'chat_id')) writeJ('inbound.json', { origin: 'discord', chat_id: attr(tag[0], 'chat_id'), message_id: attr(tag[0], 'message_id'), t: Date.now() });
    else if (!/<task-notification>|\[SYSTEM NOTIFICATION/.test(text)) writeJ('inbound.json', { origin: 'terminal', t: Date.now() });   // injected notifications do not change where the conversation is
    process.exit(0);
  }

  if (mode === 'ask') {
    const qs = ((i.tool_input || {}).questions || []).slice(0, 4).map(q => ({ header: q.header, question: q.question, options: (q.options || []).slice(0, 4).map(o => ({ label: o.label, description: o.description })) }));
    if (!qs.length) process.exit(0);
    const ib = readJ('inbound.json');
    if (fresh(ib)) {
      notify('question', { origin: 'discord', target: ib.chat_id, cwd: i.cwd, questions: qs });
      writeJ('asked.json', { t: Date.now() });
      deny('The user is talking to you on Discord, not at the terminal. This question was already posted to them there automatically. Do NOT call AskUserQuestion. End your turn now with one short line (e.g. "Waiting for your answer on Discord.") and wait for their reply, which will arrive as a new message.');
    } else notify('question', { origin: 'terminal', cwd: i.cwd, questions: qs });   // mirror only; the terminal prompt proceeds
    process.exit(0);
  }

  if (mode === 'replyguard') {
    const files = (i.tool_input || {}).files;
    if (!(Array.isArray(files) && files.length)) deny('Discord output is automatic (user rule: no mid-turn chatter). Your final message of this turn is posted to Discord by the Stop hook, and questions are posted by the question hook. Do not call reply; just finish your turn with the answer. (Replies that attach files are allowed.)');
    process.exit(0);
  }
  process.exit(0);
});
