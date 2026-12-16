# claude-code-hooks

The Claude Code hooks that guard and observe every session on the owner's machine. A bad edit to a guard hook fails silently, so they get a repo, tests and a review gate.

This is an **initial import** of the live files in `~\.claude\hooks` and `C:\Users\thele\source\_claude\discord`. The live hooks are unchanged and still run from there; cutover (pointing `settings.json` at a checkout of this repo) is a separate change.

## Contents

| Path | Role | Failure mode |
| --- | --- | --- |
| `hooks/agent-guard.js` | Sub-agent model rules (sonnet by default, opus only for research, never fable) | denies |
| `hooks/subagent-guard.js` | What sub-agents may read, write and run | denies |
| `hooks/protect-tests.js` | Known-good tests are never edited or deleted | denies |
| `hooks/role-guard.js` (+ test) | Role limits per session | denies |
| `hooks/orch-state.js` | Stop / StopFailure / Notification state, Stop block while a project is `working`, end-of-turn ping | fails open |
| `settings.hooks.example.json` | The `hooks` section of `settings.json` as installed today, with the machine's absolute paths | |
| `legacy-discord/` | Old-system Discord hooks (`hook.js`, `notify.js`, `hubsession.js`, selftest) and their README. `hubsession.js` makes them skip sessions hosted by discord-agent-runner. Delete this folder when the old Discord system is retired | fails open |

Guard hooks fail closed or deny; state and notification hooks fail open. Keep that split when editing.

## Known coupling to remove before cutover

- `orch-state.js` and the legacy hooks use absolute paths under `C:\Users\thele\source\_claude` for state, config and the notifier.
- `settings.hooks.example.json` hard-codes the Node path and the hook locations.

## Quality gate

`make check` (syntax check, settings template parses, `node --test hooks/`). CI runs the same. PRs need the `automated-review` check and a code-owner approval.
