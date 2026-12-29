# claude-code-hooks

The Claude Code hooks that guard and observe every session on the owner's machine. A bad edit to a guard hook fails silently, so they get a repo, tests and a review gate.

This is an **initial import** of the live files in `~\.claude\hooks` and `<source-root>\_claude\discord`. The live hooks are unchanged and still run from there; cutover (pointing `settings.json` at a checkout of this repo) is a separate change.

## Contents

| Path | Role | Failure mode |
| --- | --- | --- |
| `hooks/agent-guard.js` | Sub-agent model rules (sonnet by default, opus only for research, never fable) | denies |
| `hooks/subagent-guard.js` | What sub-agents may read, write and run | denies |
| `hooks/foreground-guard.js` (+ test) | Hub thread sessions (env `HUB_THREAD_ID`) may not run long work in the foreground (see below) | denies, fails open on bad input |
| `hooks/protect-tests.js` | Known-good tests are never edited or deleted | denies |
| `hooks/role-guard.js` (+ test) | Role limits per session | denies |
| `hooks/subagent-rules.js` (+ test) | SubagentStart: gives Explore, Plan and web-fetch sub-agents (which do not load CLAUDE.md) the source-root `CLAUDE.md` and `.claude/rules/*.md` as additionalContext, capped at 9,500 characters | fails open |
| `hooks/orch-state.js` | Stop / StopFailure / Notification state, Stop block while a project is `working`, end-of-turn ping | fails open |
| `settings.hooks.example.json` | The `hooks` section of `settings.json` as installed today, with `<home>` and `<source-root>` placeholders to replace by the real paths | |
| `legacy-discord/` | Old-system Discord hooks (`hook.js`, `notify.js`, selftest) and their README. `hooks/hubsession.js` makes them skip sessions hosted by discord-agent-runner. Delete this folder when the old Discord system is retired | fails open |

Guard hooks deny on a policy hit. `agent-guard.js` also denies input it cannot parse (the no-fable rule is hard); the other guards log input they cannot parse, or a lock file they cannot read (error name only), and allow the call. State and notification hooks fail open too, and log. Keep that split when editing.

## foreground-guard

PreToolUse hook (matcher `Bash|PowerShell|Agent|Task`). Opt-in: nothing changes until it is added to `settings.json`, and it does nothing unless env `HUB_THREAD_ID` is set. Breaking change: no.

Denies, with a reason the model sees, when the main agent:
- calls `Agent`/`Task` with `run_in_background: false`;
- calls `Bash`/`PowerShell` without `run_in_background: true` and with `timeout` over 60000, or a command matching `make check|test`, `npm ci|install|test|run test`, `npx playwright`, `node --test`, `pytest`, `dotnet build|test`, `git clone`, `sleep`/`Start-Sleep` over 20 s, `*deploy*.sh`/`*deploy*.ps1`, `docker build`, `kubectl wait`, `gh run watch`, `gh pr checks --watch`, `*-check.mjs`, or `skills/commit/scripts/commit`.

Add `# fg-ok` to a command to allow an intentional short foreground run. Decisions are logged (redacted, truncated) to `foreground-guard.log` next to the hook.

Hook contract, from <https://docs.claude.com/en/docs/claude-code/hooks> (read 2026-12-29):
- PreToolUse input has `tool_name` and `tool_input` (Bash/PowerShell: `command`, `timeout`, `run_in_background`).
- Subagent marker: the common input fields `agent_id` and `agent_type` identify the subagent a hook fires in. The guard skips calls with `agent_id`.
- Deny: `hookSpecificOutput.permissionDecision: "deny"` with `permissionDecisionReason`; for deny the reason is shown to Claude.
- `updatedInput` exists but only for `"allow"` and replaces the whole input. The guard does not use it (it cannot force a background run safely).

## Known coupling to remove before cutover

- `orch-state.js` and the legacy hooks use absolute paths under `<source-root>\_claude` (default `~\source`, override with `HOOKS_SRC_ROOT`) for state, config and the notifier.
- `settings.hooks.example.json` hard-codes the Node path and the hook locations.

## Quality gate

`make check` (syntax check, settings template parses, `node --test hooks/*.test.js`). CI runs the same. PRs need a code-owner approval.
