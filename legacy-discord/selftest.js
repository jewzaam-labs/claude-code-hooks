// Self-test for notify.js against a fake local Discord (no network, no real token). Run: node selftest.js
const http = require('http'), fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const assert = require('assert');
const dir = __dirname, cfgFile = path.join(dir, 'config.json');
const hadCfg = fs.existsSync(cfgFile); const saved = hadCfg ? fs.readFileSync(cfgFile) : null;
// isolate EVERY live state file the hooks read, for the whole run (the real hooks keep writing them while a session is open)
const liveNames = ['inbound.json', 'asked.json', 'statusline.json', 'stop-blocks.json']; const liveSaved = {}; for (const n of liveNames) { const p = path.join(dir, '..', 'state', n); liveSaved[n] = fs.existsSync(p) ? fs.readFileSync(p) : null; fs.rmSync(p, { force: true }); }
const thReal = path.join(dir, '..', 'state', 'threads.json'); const thRealSaved = fs.existsSync(thReal) ? fs.readFileSync(thReal) : null; fs.rmSync(thReal, { force: true });   // never let a real registered thread leak into tests
const FAKE_TOKEN = 'MTIzNDU2Nzg5MDEyMzQ1Njc4OTA.Gabcde.abcdefghijklmnopqrstuvwxyz0123456789ABC';
let seen = [], calls = [], mode = 'ok', msgsFixture = [];
const server = http.createServer((req, res) => {
  let b = ''; req.on('data', d => (b += d)); req.on('end', () => {
    if (req.method !== 'POST') { calls.push(req.method + ' ' + req.url); res.writeHead(req.method === 'GET' ? 200 : 204, { 'Content-Type': 'application/json' }); return res.end(req.method === 'GET' ? JSON.stringify(msgsFixture) : ''); }
    seen.push({ url: req.url, auth: req.headers.authorization, ua: req.headers['user-agent'], body: JSON.parse(b || '{}') });
    if (req.url.includes('/channels/999999999999999999/')) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{}'); }
    if (mode === '429' && seen.length === 1) { res.writeHead(429, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ retry_after: 0.1 })); }
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}');
  });
});
const run = (kind, hook, env = {}) => new Promise(r => {
  const p = spawn(process.execPath, [path.join(dir, 'notify.js'), kind], { env: { ...process.env, DISCORD_BOT_TOKEN: FAKE_TOKEN, ...env }, stdio: ['pipe', 'ignore', 'ignore'] });
  p.on('exit', r); p.stdin.end(JSON.stringify(hook));
});
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/v10`; const env = { DISCORD_API_BASE: base, ORCH_STATUSLINE_FILE: path.join(require('os').tmpdir(), 'selftest-statusline.json') };   // own copy: the live status line must not race the test
  fs.writeFileSync(cfgFile, JSON.stringify({ channelId: '111', userId: '222', maxChars: 1500 }));
  try {
    seen = []; await run('turn', { cwd: 'C:\\x\\MyApp', last_assistant_message: 'Built F1. password=hunter2 ghp_' + 'a'.repeat(30) }, env);
    assert.equal(seen.length, 1, 'one post'); const m = seen[0];
    assert.equal(m.url, '/api/v10/channels/111/messages'); assert.equal(m.auth, 'Bot ' + FAKE_TOKEN); assert.match(m.ua, /^DiscordBot \(.+, .+\)$/);
    assert.ok(m.body.content.includes('<@222>') && m.body.content.includes('MyApp') && m.body.content.includes('Built F1'));
    assert.ok(!m.body.content.includes('hunter2') && !m.body.content.includes('ghp_'), 'secrets redacted');
    assert.deepEqual(m.body.allowed_mentions, { users: ['222'] });
    { const { build } = require('./notify.js'); assert.ok(!build('answer', { last_assistant_message: 'x', mention: false }, { userId: '222' }).includes('<@222>'), 'mention:false = no tag'); assert.ok(build('answer', { last_assistant_message: 'x' }, { userId: '222' }).includes('<@222>'), 'default tags'); }
    seen = []; await run('turn', { cwd: 'x', last_assistant_message: 'y'.repeat(5000) }, env); assert.ok(seen[0].body.content.length <= 2000, '<=2000 chars');
    seen = []; await run('limit', { cwd: 'x', last_assistant_message: "You've hit your session limit · resets 3:45pm" }, env); assert.match(seen[0].body.content, /Usage limit hit/);
    seen = []; mode = '429'; await run('turn', { cwd: 'x', last_assistant_message: 'z' }, env); assert.equal(seen.length, 2, '429 then one retry'); mode = 'ok';
    seen = []; await run('turn', { cwd: 'x', last_assistant_message: 'w' }, { ...env, ORCH_WORKER: '1' }); assert.equal(seen.length, 0, 'workers silent');
    fs.writeFileSync(cfgFile, JSON.stringify({ channelId: '', userId: '222' })); seen = []; await run('turn', { cwd: 'x' }, env); assert.equal(seen.length, 0, 'no channel = no-op');
    fs.writeFileSync(cfgFile, JSON.stringify({ channelId: '111', enabled: false })); seen = []; await run('turn', { cwd: 'x' }, env); assert.equal(seen.length, 0, 'disabled = no-op');
    // --- thread routing: post to the current thread; fall back to the main channel when the thread is gone
    const thFile = path.join(dir, '..', 'state', 'threads.json'); const savedTh = fs.existsSync(thFile) ? fs.readFileSync(thFile) : null;
    try {
      fs.writeFileSync(cfgFile, JSON.stringify({ channelId: '111', userId: '222' }));
      fs.writeFileSync(thFile, JSON.stringify({ current: '555555555555555555' })); seen = []; await run('turn', { cwd: 'x', last_assistant_message: 'in thread' }, env);
      assert.equal(seen.length, 1); assert.equal(seen[0].url, '/api/v10/channels/555555555555555555/messages', 'posts to the current thread');
      fs.writeFileSync(thFile, JSON.stringify({ current: '999999999999999999' })); seen = []; await run('turn', { cwd: 'x', last_assistant_message: 'dead thread' }, env);
      assert.equal(seen.length, 2, 'thread 404 then fallback'); assert.equal(seen[1].url, '/api/v10/channels/111/messages', 'fell back to main channel');
      fs.writeFileSync(thFile, 'not json'); seen = []; await run('turn', { cwd: 'x', last_assistant_message: 'bad file' }, env); assert.equal(seen[0].url, '/api/v10/channels/111/messages', 'bad threads.json = main channel');
      console.log('thread routing: ok');
    } finally { if (savedTh) fs.writeFileSync(thFile, savedTh); else fs.rmSync(thFile, { force: true }); }    // --- reaction sweep: 👀 removed when the turn is over, ✅ added only on a real finish, only for messages the bot actually 👀'd
    const CH = '123456789012345678', EYES = '\u{1F440}', HAMMER = '\u{1F528}', hammerEnc = '%F0%9F%94%A8', DONE = '\u2705', eyesEnc = '%F0%9F%91%80', doneEnc = '%E2%9C%85';
    fs.writeFileSync(cfgFile, JSON.stringify({ channelId: CH, userId: '222' }));
    const thF = path.join(dir, '..', 'state', 'threads.json'); const savedTh2 = fs.existsSync(thF) ? fs.readFileSync(thF) : null; fs.rmSync(thF, { force: true });
    msgsFixture = [ { id: '1', reactions: [{ me: true, emoji: { name: EYES } }] }, { id: '2' }, { id: '3', reactions: [{ me: true, emoji: { name: EYES } }, { me: true, emoji: { name: DONE } }] }, { id: '4', reactions: [{ me: false, emoji: { name: EYES } }] }, { id: '5', reactions: [{ me: true, emoji: { name: HAMMER } }] } ];
    try {
      calls = []; await run('turn', { cwd: 'x', last_assistant_message: 'done' }, env); const c1 = calls.filter(c => !c.startsWith('GET'));
      assert.deepEqual(c1.sort(), [`DELETE /api/v10/channels/${CH}/messages/1/reactions/${eyesEnc}/@me`, `DELETE /api/v10/channels/${CH}/messages/3/reactions/${eyesEnc}/@me`, `DELETE /api/v10/channels/${CH}/messages/5/reactions/${hammerEnc}/@me`, `PUT /api/v10/channels/${CH}/messages/1/reactions/${doneEnc}/@me`, `PUT /api/v10/channels/${CH}/messages/5/reactions/${doneEnc}/@me`].sort(), 'turn: working icon (eyes or hammer) off, check on (not for #2 #4, no duplicate check on #3)');
      calls = []; await run('limit', { cwd: 'x', error: 'rate_limit', last_assistant_message: 'limit' }, env); const c2 = calls.filter(c => !c.startsWith('GET'));
      assert.deepEqual(c2.sort(), [`DELETE /api/v10/channels/${CH}/messages/1/reactions/${eyesEnc}/@me`, `DELETE /api/v10/channels/${CH}/messages/3/reactions/${eyesEnc}/@me`, `DELETE /api/v10/channels/${CH}/messages/5/reactions/${hammerEnc}/@me`].sort(), 'limit: working icon off, no check');
      fs.writeFileSync(cfgFile, JSON.stringify({ channelId: CH, userId: '222', sweepReactions: false })); calls = []; await run('turn', { cwd: 'x' }, env); assert.equal(calls.length, 0, 'sweepReactions:false = untouched');
      fs.writeFileSync(thF, JSON.stringify({ current: '555555555555555555', threads: { '555555555555555555': 't' } })); fs.writeFileSync(cfgFile, JSON.stringify({ channelId: CH, userId: '222' })); calls = []; await run('turn', { cwd: 'x' }, env);
      assert.ok(calls.some(c => c.startsWith('GET /api/v10/channels/555555555555555555/')) && calls.some(c => c.startsWith(`GET /api/v10/channels/${CH}/`)), 'sweeps both the thread and the main channel');
      console.log('reaction sweep: ok');
    } finally { msgsFixture = []; if (savedTh2) fs.writeFileSync(thF, savedTh2); else fs.rmSync(thF, { force: true }); }    // --- integration through the real hook (orch-state.js): normal stop pings, blocked stop is silent, limit stop pings
    const os = require('os'); const hookFile = path.join(os.homedir(), '.claude', 'hooks', 'orch-state.js');
    const stateDir = path.join(dir, '..', 'state'), lastSess = path.join(stateDir, 'last-session.json');
    const savedLS = fs.existsSync(lastSess) ? fs.readFileSync(lastSess) : null;
    const proj = path.join(dir, '..', '..', 'zz-hooktest'); fs.mkdirSync(path.join(proj, '.agent'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ channelId: '111', userId: '222' }));
    const hook = (mode, payload) => new Promise(r => { let out = ''; const p = spawn(process.execPath, [hookFile, mode], { env: { ...process.env, ...env, DISCORD_BOT_TOKEN: FAKE_TOKEN }, stdio: ['pipe', 'pipe', 'ignore'] }); p.stdout.on('data', d => (out += d)); p.on('exit', () => setTimeout(() => r(out), 1500)); p.stdin.end(JSON.stringify(payload)); });
    try {
      seen = []; await hook('stop', { cwd: 'C:\\x\\Other', session_id: 'S', last_assistant_message: 'all done' }); assert.equal(seen.length, 1, 'normal stop pings'); assert.match(seen[0].body.content, /Turn finished/);
      fs.writeFileSync(path.join(proj, '.agent', 'NEXT.md'), 'status: working\nnext: x'); fs.writeFileSync(path.join(proj, '.agent', 'features.json'), '[{"id":"F1","passes":false}]');
      seen = []; const out = await hook('stop', { cwd: 'C:\\x\\Other', session_id: 'S', last_assistant_message: 'x' }); assert.equal(seen.length, 0, 'blocked stop is silent'); assert.match(out, /"decision":"block"/);
      seen = []; await hook('stopfailure', { cwd: 'C:\\x\\Other', session_id: 'S', error: 'rate_limit', last_assistant_message: "You've hit your session limit · resets 3:45pm" }); assert.equal(seen.length, 1, 'limit pings'); assert.match(seen[0].body.content, /Usage limit hit/);
      seen = []; await hook('stopfailure', { cwd: 'C:\\x\\Other', session_id: 'S', error: 'server_error', last_assistant_message: 'API Error: 500' }); assert.match(seen[0].body.content, /API error: server_error/); assert.ok(!/Usage limit/.test(seen[0].body.content), 'non-limit errors are not mislabeled');
      seen = []; await hook('stop', { cwd: 'C:\\x\\Other', session_id: 'S', last_assistant_message: 'x', background_tasks: [{ id: 1 }] }); assert.equal(seen.length, 0, 'no ping while background agents run');
      console.log('orch-state -> notify integration: ok');
    // --- deterministic Discord behavior: origin detection, answer routing, question deny, reply guard, status footer
    const stateF = n => path.join(stateDir, n); const keep = {}; for (const n of ['inbound.json', 'asked.json', 'statusline.json']) { keep[n] = fs.existsSync(stateF(n)) ? fs.readFileSync(stateF(n)) : null; fs.rmSync(stateF(n), { force: true }); }
    fs.rmSync(proj, { recursive: true, force: true });   // the earlier section's 'unfinished work' project would (correctly) make the Stop hook block
    const hookJs = path.join(dir, 'hook.js'); const A = '777777777777777777';
    const hk = (mode, payload) => new Promise(r => { let out = ''; const p = spawn(process.execPath, [hookJs, mode], { env: { ...process.env, ...env, DISCORD_BOT_TOKEN: FAKE_TOKEN }, stdio: ['pipe', 'pipe', 'ignore'] }); p.stdout.on('data', d => (out += d)); p.on('exit', () => setTimeout(() => r(out), 1200)); p.stdin.end(JSON.stringify(payload)); });
    const ib = () => { try { return JSON.parse(fs.readFileSync(stateF('inbound.json'), 'utf8')); } catch { return null; } };
    try {
      fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ channelId: '123456789012345678', userId: '222' }));
      const chanPrompt = u => ({ prompt: `<channel source="plugin:discord:discord" chat_id="${A}" message_id="888888888888888888" user="x" user_id="${u}" ts="t">hello</channel>` });
      await hk('prompt', chanPrompt('222')); assert.deepEqual([ib().origin, ib().chat_id], ['discord', A], 'channel prompt from the allowlisted user = discord origin');
      await hk('prompt', chanPrompt('999')); assert.equal(ib().origin, 'terminal', 'channel tag from someone else is NOT trusted as discord origin');
      await hk('prompt', chanPrompt('222')); await hk('prompt', { prompt: '<task-notification>agent done</task-notification>' }); assert.equal(ib().origin, 'discord', 'injected notifications do not change the origin');
      await hk('prompt', { prompt: 'typed in the terminal' }); assert.equal(ib().origin, 'terminal');
      // Stop routing
      fs.writeFileSync(env.ORCH_STATUSLINE_FILE, JSON.stringify({ t: Date.now(), model: 'Sonnet 5.5', ctxUsedPct: 23.4, ctxSize: 1000000, costUsd: 0.49, fiveLeft: 66, sevenLeft: 29, fiveResetMin: 125, sevenResetMin: 4300 }));
      await hk('prompt', chanPrompt('222')); seen = []; calls = []; await hook('stop', { cwd: 'C:\\x\\source', session_id: 'S', last_assistant_message: 'Here is the answer.' });
      assert.equal(seen.length, 1, 'one answer, got ' + JSON.stringify(seen.map(x => [x.url, (x.body.content || '').slice(0, 60)])) + ' inbound=' + JSON.stringify(ib()) + ' calls=' + JSON.stringify(calls.slice(0, 4)) + ' log=' + JSON.stringify(fs.readFileSync(path.join(stateDir, 'discord.log'), 'utf8').trim().split('\n').slice(-2))); assert.equal(seen[0].url, `/api/v10/channels/${A}/messages`, 'answer goes to the chat the user wrote in'); const ans = seen[0].body.content;
      assert.ok(ans.includes('Here is the answer.') && !ans.includes('Turn finished'), 'answer is the message itself'); assert.ok(ans.includes('ctx 23% of 1M') && ans.includes('5h 66% left') && ans.includes('Sonnet 5.5'), 'status footer present');
      assert.ok(calls.some(c => c.startsWith(`GET /api/v10/channels/${A}/messages`)), 'sweep covers the origin chat');
      // question on a Discord-origin turn: posted there, terminal prompt denied; then the Stop hook stays quiet
      seen = []; const q = await hk('ask', { cwd: 'C:\\x', tool_input: { questions: [{ header: 'Pick', question: 'Which one?', options: [{ label: 'A', description: 'first' }, { label: 'B', description: 'second' }] }] } });
      assert.equal(seen.length, 1); assert.equal(seen[0].url, `/api/v10/channels/${A}/messages`); assert.ok(seen[0].body.content.includes('1) A') && seen[0].body.content.includes('Reply here'), 'question text + options + reply hint'); assert.match(q, /"permissionDecision":"deny"/, 'terminal prompt denied');
      seen = []; await hook('stop', { cwd: 'C:\\x', session_id: 'S', last_assistant_message: 'Waiting for your answer on Discord.' }); assert.equal(seen.length, 0, 'no duplicate message after a question');
      // terminal origin: generic ping, question mirrored but allowed
      await hk('prompt', { prompt: 'typed again' }); fs.rmSync(stateF('asked.json'), { force: true });
      seen = []; await hook('stop', { cwd: 'C:\\x\\source', session_id: 'S', last_assistant_message: 'done here' }); assert.ok(seen[0] && seen[0].body.content.includes('Turn finished'), 'terminal-origin keeps the generic ping');
      seen = []; const q2 = await hk('ask', { cwd: 'C:\\x', tool_input: { questions: [{ header: 'T', question: 'Terminal?', options: [{ label: 'Y' }] }] } }); assert.equal(q2, '', 'terminal prompt allowed'); assert.ok(seen[0].body.content.includes('terminal'), 'mirror says it is waiting at the terminal');
      // reply guard
      assert.match(await hk('replyguard', { tool_input: { chat_id: A, text: 'chatter' } }), /"permissionDecision":"deny"/, 'mid-turn reply denied');
      assert.equal(await hk('replyguard', { tool_input: { chat_id: A, text: 'pic', files: ['C:\\a.png'] } }), '', 'reply with a file is allowed');
      console.log('deterministic discord hooks: ok');
    } finally { for (const n of Object.keys(keep)) { if (keep[n]) fs.writeFileSync(stateF(n), keep[n]); else fs.rmSync(stateF(n), { force: true }); } }
    } finally { fs.rmSync(proj, { recursive: true, force: true }); if (savedLS) fs.writeFileSync(lastSess, savedLS); }
    console.log('notify.js selftest: ok');
  } finally { server.close(); if (hadCfg) fs.writeFileSync(cfgFile, saved); else fs.rmSync(cfgFile, { force: true }); if (thRealSaved) fs.writeFileSync(thReal, thRealSaved); for (const n of liveNames) { const p = path.join(dir, '..', 'state', n); if (liveSaved[n]) fs.writeFileSync(p, liveSaved[n]); else fs.rmSync(p, { force: true }); } }
})().catch(e => { console.error('selftest FAILED:', e.message); process.exitCode = 1; });
