// True when session_id belongs to a discord-agent-runner session (hub thread): the old Discord hooks must stay silent for it.
// Fails open (false) on any read problem. Cached per process; hooks are short-lived.
const fs = require('fs'), path = require('path');
module.exports = function isHubSession(sessionId) {
  if (!sessionId) return false;
  try {
    const f = path.join(process.env.LOCALAPPDATA || '', 'discord-agent-runner', 'sessions.json');
    const j = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
    return (j.sessions || []).some(s => s.sessionId === sessionId);
  } catch { return false; }
};
