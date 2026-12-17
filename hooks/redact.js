// Redaction for anything a hook writes to a log or sends out: tokens, keys and private keys become placeholders.
// Same patterns as legacy-discord/notify.js. Hooks load this lazily inside their logging try-block, so a missing file can only
// switch logging off; it can never disable a guard.
function redact(s) {
  return String(s)
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[redacted-github-token]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[redacted-github-token]')
    .replace(/\bsk-ant-[A-Za-z0-9_-]{10,}\b/g, '[redacted-key]')
    .replace(/\b[A-Za-z0-9_-]{23,28}\.[A-Za-z0-9_-]{6,7}\.[A-Za-z0-9_-]{27,}\b/g, '[redacted-discord-token]')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[redacted-private-key]')
    .replace(/\b(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi, '$1=[redacted]');
}

// Shell write heuristics must not count fd redirects (2>&1, >$null, >/dev/null, 2>nul) as writes to a file.
function stripFdRedirects(cmd) {
  return String(cmd).replace(/\d*>&\d+|&>\s*\S+|\d*>>?\s*(?:\/dev\/null|\$null|nul)(?![\w.\/-])/gi, ' ');
}

module.exports = { redact, stripFdRedirects };
