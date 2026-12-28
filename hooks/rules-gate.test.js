const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { onStart, onPre, markerFile } = require('./rules-gate.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rg-'));
const A = path.join(dir, 'A.md'), B = path.join(dir, 'B.md');
fs.writeFileSync(A, 'a\nb\nc'); fs.writeFileSync(B, 'x');
fs.writeFileSync(path.join(dir, 'rules-files.json'), JSON.stringify({ files: [A, B, path.join(dir, 'missing.md')] }));
const env = { HUB_THREAD_ID: '1', RULES_GATE_HOME: dir };
const sid = 's1', base = { session_id: sid };
const read = (file_path, extra) => ({ ...base, tool_name: 'Read', tool_input: { file_path, ...extra } });
const bash = { ...base, tool_name: 'Bash', tool_input: { command: 'ls' } };

test('no marker: everything allowed', () => assert.equal(onPre(env, bash), null));
test('plain terminal and sub-agents are never gated', () => {
  onStart(env, base);
  assert(fs.existsSync(markerFile(env, sid)));
  assert.equal(onPre({ RULES_GATE_HOME: dir }, bash), null);
  assert.equal(onPre(env, { ...bash, agent_id: 'x' }), null);
});
test('terminal and sub-agent SessionStart write no marker', () => {
  onStart({ RULES_GATE_HOME: dir }, { session_id: 'n1' });
  onStart(env, { session_id: 'n2', agent_id: 'x' });
  assert(!fs.existsSync(markerFile(env, 'n1')) && !fs.existsSync(markerFile(env, 'n2')));
});
test('denies other tools naming the files; a missing file is not listed', () => {
  const r = onPre(env, bash);
  assert(r.includes('A.md') && r.includes('B.md') && !r.includes('missing'));
  assert(onPre(env, read(path.join(dir, 'other.md'))));
});
test('partial read does not count; whole reads clear the marker', () => {
  assert.equal(onPre(env, read(A, { limit: 2 })), null);
  assert(onPre(env, bash), 'still gated');
  assert.equal(onPre(env, read(A, { limit: 3 })), null);
  const r = onPre(env, bash);
  assert(r.includes('B.md') && !r.includes('A.md'));
  assert.equal(onPre(env, read(B.replace(/\//g, '\\'))), null);
  assert(!fs.existsSync(markerFile(env, sid)));
  assert.equal(onPre(env, bash), null);
});
test('stale marker (over 6 h) is ignored; corrupt marker fails open', () => {
  fs.writeFileSync(markerFile(env, sid), JSON.stringify({ t: Date.now() - 7 * 3600e3, files: [A] }));
  assert.equal(onPre(env, bash), null);
  fs.writeFileSync(markerFile(env, sid), '{oops');
  assert.equal(onPre(env, bash), null);
});
test('process: garbage stdin exits 0 silently', () => {
  const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, 'rules-gate.js'), 'pre'], { input: 'nope', env });
  assert.equal(r.status, 0);
  assert.equal(String(r.stdout), '');
});
