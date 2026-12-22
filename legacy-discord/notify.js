// Discord end-of-turn notifier. Posts a short message to the configured channel via Discord's REST API.
//   Hook use (spawned detached by orch-state.js so the hook never waits): stdin = Stop/StopFailure hook JSON, argv[2] = turn | limit
//   Manual test:  node notify.js test "hello"       Self-test (fake local Discord): node selftest.js
// Needs: _claude\discord\config.json {channelId, userId, ...} and a bot token (env DISCORD_BOT_TOKEN, or ~/.claude/channels/discord/.env).
// No config or token = silent no-op. Never throws into the hook. Content is redacted and truncated: this leaves the machine.
// Facts (Discord docs, verified 2026-11-22): POST /channels/{id}/messages, header "Authorization: Bot <token>", required
// "User-Agent: DiscordBot ($url, $versionNumber)", content <= 2000 chars, allowed_mentions controls who is pinged, 429 carries retry_after.
const fs = require('fs');
const path = require('path');
const os = require('os');

const API = (process.env.DISCORD_API_BASE || 'https://discord.com/api/v10').replace(/\/$/, '');
const STATE = path.join(__dirname, '..', 'state');
const log = m => { try { fs.mkdirSync(STATE, { recursive: true }); require('../hooks/applog.js').append(path.join(STATE, 'discord.log'), `${new Date().toISOString()} ${m}\n`); } catch { /* best effort */ } };

const { redact } = require('../hooks/redact.js');   // one redaction list for every hook and the notifier

function loadToken() {
  if (process.env.DISCORD_BOT_TOKEN) return process.env.DISCORD_BOT_TOKEN;
  try {
    const env = fs.readFileSync(path.join(os.homedir(), '.claude', 'channels', 'discord', '.env'), 'utf8');
    const m = env.match(/^DISCORD_BOT_TOKEN=(.*)$/m); return m ? m[1].trim() : '';
  } catch { return ''; }
}

function build(kind, hook, cfg) {
  const project = hook.cwd ? path.basename(hook.cwd) : 'session';
  const pingTag = cfg.userId && hook.mention !== false ? `<@${cfg.userId}> ` : '';   // mention:false = automated information, not something the user must act on
  if (kind === 'question') {   // AskUserQuestion on Discord. Discord-origin: the terminal prompt was denied, the answer comes back here. Terminal-origin: mirror only.
    const body = (hook.questions || []).map(q => {
      const opts = (q.options || []).map((o, n) => `${n + 1}) ${redact(o.label)}${o.description ? ' — ' + redact(o.description).slice(0, 140) : ''}`).join('\n');
      return `**${redact(q.header || 'Question')}**: ${redact(q.question)}${opts ? '\n' + opts : ''}`;
    }).join('\n\n');
    const foot = hook.origin === 'discord' ? '_Reply here with the number or your own words._' : '_The prompt is open at the terminal and blocks me until answered there._';
    return `${pingTag}❓ **Question** (${project})\n${body}\n${foot}`.slice(0, 2000);
  }
  if (kind === 'answer') {   // Discord-origin turn finished: the final message IS the answer, with the status footer (user cannot see the status line here)
    const foot = statusFooter(); const body = redact(String(hook.last_assistant_message || '').trim()) || 'Done.';
    return `${pingTag}${body.slice(0, 2000 - pingTag.length - foot.length - 2)}${foot ? '\n' + foot : ''}`.slice(0, 2000);
  }
  const max = Math.min(cfg.maxChars || 1500, 1700);
  let body = redact(String(hook.last_assistant_message || '').trim()).slice(0, max);
  if (String(hook.last_assistant_message || '').length > max) body += ' …';
  const isLimit = kind === 'limit' && (!hook.error || hook.error === 'rate_limit');   // other API errors are labeled as such
  const foot2 = statusFooter();
  const head = kind === 'limit' ? (isLimit ? `⏸ **Usage limit hit** (${project}). ${body || ''}` : `⚠️ **Turn stopped by an API error: ${String(hook.error).replace(/[^\w-]/g, '').slice(0, 40)}** (${project}). ${body || ''}`) : `✅ **Turn finished** (${project})`;
  const ping = pingTag;
  const content = kind === 'limit' ? ping + head : `${ping}${head}${body ? '\n' + body : ''}`;
  return (foot2 ? content.slice(0, 2000 - foot2.length - 1) + '\n' + foot2 : content).slice(0, 2000);
}

// One-line status for Discord (the user cannot see the terminal status line there). Source: state/statusline.json, written by
// statusline.js on every refresh from the official status-line payload. Missing or stale file = no footer.
const dur = m => (m >= 1440 ? Math.floor(m / 1440) + 'd' + Math.floor((m % 1440) / 60) + 'h' : m >= 60 ? Math.floor(m / 60) + 'h' + (m % 60) + 'm' : m + 'm');
function statusFooter() {
  try {
    const s = JSON.parse(fs.readFileSync(process.env.ORCH_STATUSLINE_FILE || path.join(STATE, 'statusline.json'), 'utf8').replace(/^﻿/, ''));
    if (!s || Date.now() - s.t > 30 * 60e3) return '';
    const p = [];
    if (s.model) p.push(s.model);
    if (typeof s.ctxUsedPct === 'number') p.push(`ctx ${Math.round(s.ctxUsedPct)}%${s.ctxUsedPct >= 80 ? ' ⚠' : ''}${s.ctxSize ? ' of ' + (s.ctxSize >= 1e6 ? (s.ctxSize / 1e6) + 'M' : Math.round(s.ctxSize / 1e3) + 'k') : ''}`);
    if (typeof s.costUsd === 'number') p.push(`$${s.costUsd.toFixed(2)}`);
    if (typeof s.fiveLeft === 'number') p.push(`5h ${s.fiveLeft}% left${s.fiveResetMin != null ? ', resets in ' + dur(s.fiveResetMin) : ''}`);
    if (typeof s.sevenLeft === 'number') p.push(`7d ${s.sevenLeft}% left${s.sevenResetMin != null ? ', resets in ' + dur(s.sevenResetMin) : ''}`);
    return p.length ? '`' + p.join(' | ') + '`' : '';
  } catch { return ''; }
}

async function post(content, cfg, token) {
  const send = async () => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
    try {
      return await fetch(`${API}/channels/${cfg.channelId}/messages`, {
        method: 'POST', signal: ctl.signal,
        headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'DiscordBot (https://localhost/claude-orchestrator, 1.0)' },
        body: JSON.stringify({ content, allowed_mentions: { users: cfg.userId && !cfg.noMention ? [cfg.userId] : [] } }),
      });
    } finally { clearTimeout(t); }
  };
  let r = await send();
  if (r.status === 429) { const j = await r.json().catch(() => ({})); await new Promise(res => setTimeout(res, Math.min((j.retry_after || 1) * 1000, 5000))); r = await send(); }
  if (r.status !== 200) { const j = await r.json().catch(() => null); log(`post ${cfg.channelId} -> HTTP ${r.status}${j ? ` code ${j.code}: ${redact(j.message || '').slice(0, 200)}` : ''}`); }   // the body says why (permissions, archived thread, bad body)
  return r.status;
}

// Generic REST call with one 429 retry and an 8 s timeout. Returns { status, data }.
async function api(method, p, token, body) {
  const send = async () => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
    try {
      return await fetch(`${API}${p}`, { method, signal: ctl.signal, body: body ? JSON.stringify(body) : undefined,
        headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'DiscordBot (https://localhost/claude-orchestrator, 1.0)' } });
    } finally { clearTimeout(t); }
  };
  let r = await send();
  if (r.status === 429) { const j = await r.json().catch(() => ({})); await new Promise(res => setTimeout(res, Math.min((j.retry_after || 1) * 1000, 5000))); r = await send(); }
  return { status: r.status, data: await r.json().catch(() => null) };
}

// Stale-status cleanup (user rule: no stale icons). The plugin adds 👀 when a message arrives. When a turn truly ends:
// remove the bot's own 👀 from recent messages; on a real finish also add ✅ (not on a usage-limit/API-error stop: not done).
// Stateless: it reads each message's own `reactions[].me`. Discord docs: GET /channels/{id}/messages, PUT/DELETE .../reactions/{emoji}/@me
// (emoji URL-encoded), needs Read Message History + Add Reactions, which the invite grants. Sweeps the main channel and known threads.
async function sweep(kind, cfg, token, channels) {
  if (cfg.sweepReactions === false) return;
  const WORKING = ['\u{1F440}', '\u{1F528}'], DONE = '✅', enc = encodeURIComponent, mine = (rx, name) => (rx || []).some(x => x && x.me && x.emoji && x.emoji.name === name);   // 👀 (plugin default ack), 🔨 (if the user switches ackReaction)
  for (const ch of channels) try {
    const r = await api('GET', `/channels/${ch}/messages?limit=20`, token);
    if (r.status !== 200 || !Array.isArray(r.data)) { log(`sweep ${ch} -> HTTP ${r.status}`); continue; }
    for (const m of r.data) {
      const had = WORKING.filter(e => mine(m.reactions, e));
      if (!had.length) continue;
      for (const e of had) await api('DELETE', `/channels/${ch}/messages/${m.id}/reactions/${enc(e)}/@me`, token);
      if (kind === 'turn' && !mine(m.reactions, DONE)) await api('PUT', `/channels/${ch}/messages/${m.id}/reactions/${enc(DONE)}/@me`, token);
      await new Promise(res => setTimeout(res, 300));   // reaction routes are tightly rate limited
    }
  } catch (e) { log(`sweep ${ch} failed: ${e && e.name}: ${String(e && e.message || e).slice(0, 100)}`); }   // one bad channel must not abort the rest
}

async function main() {
  const kind = process.argv[2] || 'turn';
  // The payload file holds unredacted assistant text: read and delete it before anything can return early (no config, no token, worker).
  const file = kind === 'test' ? '' : process.argv[3];
  let fromFile = '';
  if (file) { try { fromFile = fs.readFileSync(file, 'utf8'); } catch (e) { log(`payload file unreadable: ${e && e.code}`); } finally { try { fs.rmSync(file, { force: true }); } catch { /* ignore */ } } }
  if (process.env.ORCH_WORKER) return;
  let cfg; try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8').replace(/^﻿/, '')); } catch (e) { if (!e || e.code !== 'ENOENT') log(`config.json unreadable: ${e && (e.code || e.name)}`); return; }   // missing = not configured (silent); present but broken = say so
  const token = loadToken();
  if (!cfg.channelId || !token || cfg.enabled === false) return;
  let hook = {};
  if (kind === 'test') hook = { cwd: 'notify-test', last_assistant_message: process.argv.slice(3).join(' ') || 'test message' };
  else {
    let raw = fromFile;   // orch-state.js passes the payload as a temp file (a detached child cannot rely on stdin flushing)
    if (!file) for await (const c of process.stdin) raw += c;
    try { hook = JSON.parse(raw.replace(/^﻿/, '')); } catch (e) { log(`hook payload not JSON${file ? ' (file ' + path.basename(file) + ')' : ' (stdin)'}: ${e && e.name}`); return; }
  }
  // Work streams live in Discord threads: _claude/state/threads.json {"current": "<threadId>"} (set by the orchestrator when a stream starts).
  // Post there; if the thread is gone/archived/inaccessible (403/404), fall back to the main channel so a ping is never lost.
  let target = cfg.channelId;
  try { const th = JSON.parse(fs.readFileSync(path.join(STATE, 'threads.json'), 'utf8').replace(/^﻿/, '')); if (/^\d{15,25}$/.test(String(th.current || ''))) target = String(th.current); } catch (e) { if (!e || e.code !== 'ENOENT') log(`threads.json unreadable, using main channel: ${e && (e.code || e.name)}`); }   // missing = main channel
  // A Discord-origin turn answers in the chat/thread the user wrote in (hook.target, from state/inbound.json), whatever "current" says.
  if (/^\d{15,25}$/.test(String(hook.target || ''))) target = String(hook.target);
  if (kind !== 'sweep') {
    const content = build(kind === 'test' ? 'turn' : kind, hook, cfg);
    let status = await post(content, { ...cfg, channelId: target, noMention: hook.mention === false }, token);
    if (target !== cfg.channelId && (status === 403 || status === 404)) { log(`thread ${target} -> HTTP ${status}, falling back to main channel`); status = await post(content, { ...cfg, noMention: hook.mention === false }, token); }
    log(`${kind} -> HTTP ${status}${target !== cfg.channelId ? ' (thread)' : ''}`);
    if (status !== 200) process.exitCode = 1;   // callers (request-runner.ps1) keep a reminder until a post succeeded
  }
  if (['turn', 'answer', 'limit', 'sweep'].includes(kind)) {   // done = clear working icon and add the check; limit/waiting (sweep) = clear only
    let known = []; try { known = Object.keys(JSON.parse(fs.readFileSync(path.join(STATE, 'threads.json'), 'utf8').replace(/^﻿/, '')).threads || {}); } catch (e) { if (!e || e.code !== 'ENOENT') log(`threads.json unreadable, sweeping main channel only: ${e && (e.code || e.name)}`); }
    await sweep(kind === 'turn' || kind === 'answer' ? 'turn' : 'limit', cfg, token, [...new Set([cfg.channelId, target, ...known])].filter(c => /^\d{15,25}$/.test(String(c))).slice(0, 6));
  }
}
module.exports = { redact, build };
if (require.main === module) main().catch(e => (process.exitCode = 1, log(`error ${String(e && e.message || e).replace(/[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{20,}/g, '[tok]')}`)));
