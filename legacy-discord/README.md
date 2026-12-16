# Discord integration

## Current (since 2026-11-28): the thin shell
Discord is served by **discord-router** (repo `source\discord-router`, scheduled task `DiscordRouter`, runs from `.worktrees\live`), rebuilt as a thin shell for Claude sessions and independent of the work pipeline (whose tasks are disabled). Spec: `source\work-system-spec\sketches\discord-shell.md`; behaviour and commands: `discord-router\README.md`; choices: `discord-router\docs\decisions.md`.
- Main channel: router commands only. `!new <title>` (or `!new <title> in <folder>`) creates a thread with its own session; `!sessions`; `!help`. Any other text gets one hint line; Claude never answers there.
- Thread: a message goes to that thread's session; `/clear`, `/compact`, `/context` and skills go to Claude unchanged; `!stop`, `!model <sonnet|haiku|opus|fable>`, `!close` (end the session, archive the thread).
- At most 3 live sessions (extra messages wait and the thread is told), idle exit after 30 min (resumes by id), no progress chatter, a usage limit is reported once with its reset time.
- Terminal sessions still send end-of-turn and usage-limit pings via the Stop hooks (`notify.js`, below). The official plugin and `--channels` are no longer used.

The rest of this file describes the original plugin setup (history; the token, config and notifier parts still apply).

Chat with the orchestrator from Discord: you get a message when a turn finishes (or a usage limit stops me), and you can reply in Discord and I receive it in my session.

## What you get
1. **Two-way chat** — Anthropic's official `discord` channel plugin (`discord@claude-plugins-official`, research preview, installed, v0.0.6). Your messages in the channel arrive in my session as events; I answer with the plugin's `reply` tool. Needs `claude` started with `--channels=plugin:discord@claude-plugins-official` (the installer adds that to the `claude` wrapper). The `=` form matters: with a space, `--channels` is variadic and swallows the next words (tested: it broke `claude plugin list`).
2. **Automatic end-of-turn / usage-limit ping** — `notify.js`, called by the existing Stop/StopFailure hook (`~\.claude\hooks\orch-state.js`). It posts to the same channel via Discord's REST API, pinging you. A blocked "don't stop yet" turn sends nothing. No `config.json` = off.

## Threads (one per work stream)
Each project, feature or ops task gets its own thread in the channel, named `<Project>: <topic>`. I create it (the plugin's `create_thread` tool; threads inherit the channel's access rules, so only your user ID counts there), register it with `set-thread.ps1 -Id <id> -Name "<name>"`, and keep that stream's replies in it. Automatic pings go to the current thread (fallback: main channel). Post in a thread and I answer in that thread; the main channel stays for general chat. Closing a stream: summary in the thread, then `set-thread.ps1 -Clear`.

## Deterministic behavior (all hooks, none depends on me remembering)
| Behavior | Mechanism |
|---|---|
| Final message of every turn posted to the chat/thread you last wrote in, with a status footer (model, ctx % of window, $, 5h/7d quota left; ⚠ at 80% context) | `UserPromptSubmit` hook `hook.js prompt` records the origin; `Stop` hook (`orch-state.js`) + `notify.js` posts it |
| No mid-turn chatter | `PreToolUse` hook `hook.js replyguard` denies the plugin's `reply` tool (files excepted) |
| Questions reach Discord | `PreToolUse` hook `hook.js ask`: Discord-origin turns post the question there and deny the blocking terminal prompt; terminal-origin turns mirror it |
| Working icon on receipt, ✅ on finish, no stale icons | plugin `ackReaction` (🔨) + `notify.js` sweep |
| Usage-limit / API-error notice | `StopFailure` hook |
Still judgment: which thread a new work stream belongs to (one thread per stream).
Context: auto-compaction runs by itself at about 967K tokens of the 1M window (docs). `/clear` and `/compact` cannot be triggered from Discord: I have no tool for them and the docs do not say channel messages are parsed as slash commands (UNVERIFIED).

## Status icons
The plugin puts 👀 on each of your messages when it arrives. When I finish (the turn really ends, nothing running in the background) the notifier replaces it with ✅; if a usage limit or API error stops me it just removes the 👀 (not done), so no stale icons. It clears 👀 and 🔨 so either works as the "working" icon. Changing the receipt icon is `ackReaction` in the plugin's `access.json` (`/discord:access set ackReaction 🔨`).

## Your steps (about 10 minutes)
1. **Developer Portal** (https://discord.com/developers/applications): use your existing app or create one. *Bot* page: turn **Message Content Intent ON** (without it the bot receives empty messages); turn **Public Bot OFF** (only you can add it); **Reset Token** and copy it (shown once).
2. **Invite link:** give me the Application ID (*General Information*, not a secret) and I give you the link, or run `New-InviteUrl.ps1 -ApplicationId <id>`. Open it and add the bot to your dedicated server. It requests exactly: View Channels, Send Messages, Send Messages in Threads, Create Public Threads, Read Message History, Attach Files, Add Reactions.
3. **In Discord:** Settings > Advanced > **Developer Mode ON**. Make or pick a channel (for example `#claude`, private is fine; the bot's role must be able to view and send there). Right-click the channel > **Copy Channel ID**. Right-click your own name > **Copy User ID**.
4. **Token:** on the laptop, in a normal PowerShell window (RustDesk is fine) run  
   `powershell -ExecutionPolicy Bypass -File C:\Users\thele\source\_claude\discord\set-token.ps1`  
   and paste the token when prompted (hidden). **Do not paste the token into chat or Discord.**
5. **Tell me three numbers** (none are secrets): Application ID, Channel ID, your User ID. Then I do the rest.

## What I do when I have them
`config.json` (channelId, userId) -> `install.ps1 -Check` (validates token, bot identity and channel against Discord, changes nothing) -> `install.ps1 -WireWrapper` (sends a test message, writes the plugin's access policy, adds `--channels` to the wrapper). You restart `claude`; the Discord channel connects. Test: post in the channel, I answer there.

## Security model
- **Only your user ID counts.** `access.json`: DMs allowlist = you, the channel opt-in lists only you, no @mention needed. Everyone else is ignored. Under bypass permissions anyone I obey can run commands on this laptop, so this list is the gate. Pairing is not used; the plugin's own rule also forbids approving access because a message asked.
- Messages from you in Discord carry the same authority as typing in the terminal. Anything else (other people, attachments, links, web content) is data.
- The token lives in `~\.claude\channels\discord\.env`, ACL limited to your account (+ Administrators/SYSTEM as Windows keeps). Sub-agents are denied reading anything under `~\.claude\channels\`. If it leaks, Reset Token and rerun `set-token.ps1`.
- **What leaves the laptop:** the notifier posts the first ~1500 characters of my last message of the turn plus the project folder name, with obvious secrets (GitHub/Anthropic/Discord tokens, private keys, `password=...`) stripped first. It cannot catch everything. To mute: set `"enabled": false` in `config.json` (or delete the file). Chat replies via the plugin are separate and go only where I choose to send them.
- Discord is not private from Discord; do not expect confidential content there.

## Operating notes
- **Only while a session is open.** Channel events arrive only in a running session (docs). The watchdog's headless resumes also pass `--channels` once `config.json` exists, so you stay reachable. If you start an interactive session while a headless resume is running, both listen to the bot: expect a double answer; the watchdog does not resume while an interactive session is alive.
- Needs claude.ai login or a Console key (this machine uses claude.ai). Team/Enterprise orgs would also need an admin to enable channels; Pro/Max individuals skip that.
- The plugin shows inbound messages in the terminal but not the reply text; the reply appears in Discord.
- Troubleshooting: bot silent -> is `claude` running with `--channels`? Message arrives empty -> Message Content Intent is off. `install.ps1 -Check` says 403 -> bot not in the server or no View/Send on the channel; 404 -> wrong channel ID or bot not in that server; 401 -> token wrong or reset. Notifier log (statuses only, no content): `..\state\discord.log`.

## Verified vs. not yet
Verified here: the plugin installs and its server loads and fails cleanly without a token under Bun on this Windows machine; Discord REST rules, permission bits and invite URL against Discord's docs; `notify.js` against a fake Discord (headers, redaction, 2000-char cap, 429 retry, worker silence, hook integration: `node selftest.js`); `install.ps1` against a fake Discord (missing config/token, wrong token, wrong channel, success, rerun). **Not verified until you give me a token:** a real connection to Discord, delivery of a Discord message into a live session as a `<channel>` event, how the first `--channels` launch looks, and `--channels` combined with a headless `-p` resume.

## Files
`set-thread.ps1` (register the current thread) · `config.example.json` (copy to `config.json`) · `set-token.ps1` (you run) · `New-InviteUrl.ps1` · `install.ps1` (I run) · `notify.js` (hook calls it) · `selftest.js` (`node selftest.js`)
