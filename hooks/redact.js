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
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[redacted-aws-key]')
    .replace(/\bnpm_[A-Za-z0-9]{30,}\b/g, '[redacted-npm-token]')
    .replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, '[redacted-key]')
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, '[redacted-slack-token]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[redacted-jwt]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]{12,}/gi, '$1 [redacted]')
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s:@\/]+:[^\s@\/]+@/gi, '$1[redacted]@')
    // key = value, key: value (also env-style names such as GH_TOKEN=, DB_PASSWORD=) and JSON-form "key":"value" (optional closing quote after the key, quoted or bare value)
    .replace(/(?<![A-Za-z0-9])(password|passwd|secret|token|api[_-]?key|authorization)(["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|\S+)/gi, '$1$2[redacted]');
}

// Shell write heuristics must not count fd redirects (2>&1, >$null, >/dev/null, 2>nul) as writes to a file.
function stripFdRedirects(cmd) {
  return String(cmd).replace(/\d*>&\d+|&>>?\s*(?:\/dev\/null|\$null|nul)(?![\w.\/-])|\d*>>?\s*(?:\/dev\/null|\$null|nul)(?![\w.\/-])/gi, ' ');
}

module.exports = { redact, stripFdRedirects };
