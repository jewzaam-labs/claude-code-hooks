// PreToolUse guard for Agent/Task: sub-agents must name an explicit model, never fable, never inherit.
// Hard rule from the user (2026-11-22): NEVER spawn sub-agents with fable. Logs every call for audit.
const fs = require('fs');
const path = require('path');

let raw = '';
process.stdin.on('data', d => (raw += d));
process.stdin.on('end', () => {
  let input = {};
  let parseFailed = false;
  try { input = JSON.parse(raw.replace(/^﻿/, '')); } catch { parseFailed = true; try { require('./applog.js').append(path.join(process.env.USERPROFILE || process.env.HOME || '.', '.claude', 'hooks', 'agent-guard.log'), JSON.stringify({ t: new Date().toISOString(), error: 'hook input not JSON' }) + '\n'); } catch { /* logging only */ } }
  const ti = input.tool_input || {};
  const model = String(ti.model || '').toLowerCase().trim();
  const type = String(ti.subagent_type || '').toLowerCase();

  let reason = '';
  if (parseFailed) reason = 'agent-guard could not parse hook input; failing closed because the no-fable rule is hard.';
  else if (!model) reason = 'Agent call has no explicit model. Pass model: "sonnet" or "haiku" (opus only with justification).';
  else if (model.includes('fable')) reason = 'fable is forbidden for sub-agents (user hard rule).';
  else if (model === 'inherit') reason = 'inherit is forbidden: parent model may be fable. Name sonnet/haiku/opus.';
  else if (model.includes('opus') && !/^\[research\]/i.test(String(ti.description || '').trim())) reason = 'opus is only for research sub-agents (user rule 2026-11-26): use sonnet, or put "research" in the description.';
  else if (type === 'fork') reason = 'fork always runs on the parent model, which may be fable. Use a fresh agent with an explicit model.';

  try {
    const dir = path.join(process.env.USERPROFILE || process.env.HOME || '.', '.claude', 'hooks');
    require('./applog.js').append(path.join(dir, 'agent-guard.log'),
      JSON.stringify({ t: new Date().toISOString(), tool: input.tool_name, model, type, denied: !!reason, keys: Object.keys(ti) }) + '\n');
  } catch { /* logging is best-effort */ }

  if (reason) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
  }
  process.exit(0);
});
