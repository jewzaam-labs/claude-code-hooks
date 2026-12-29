// node --test hooks/subagent-guard.test.js
const test = require('node:test');
const assert = require('assert');
const path = require('path');
const { spawnSync } = require('child_process');
const HOOK = path.join(__dirname, 'subagent-guard.js');
const run = (input) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: 'utf8' });
  return r.stdout.includes('"deny"');
};
const sub = (command, tool_name = 'Bash') => run({ agent_id: 'a', tool_name, tool_input: { command } });

const ALLOW = [
  ['2>&1 pipe', 'ls /c/Users/thele/source/_claude/tools 2>&1 | head -40'],
  ['sed -n read', 'cd /c/Users/thele/source/_claude/tools && ls | head -30; sed -n 1,30p screenlock.ps1'],
  ['run tool + 2>&1', "& 'C:\\Users\\thele\\source\\_claude\\tools\\render-mermaid.ps1' -Markdown 'doc.md' 2>&1 | Select-Object -Last 5", 'PowerShell'],
  ['commit skill', 'cd /c/x/.worktrees/v1; git add a && git diff --cached --stat 2>&1 | tail -2; bash "$HOME/.claude/skills/commit/scripts/commit" "fix: x" 2>&1'],
  ['Get-ChildItem', 'Get-ChildItem C:\\Users\\thele\\source\\_claude\\tools -Filter *kube* -ErrorAction SilentlyContinue 2>$null', 'PowerShell'],
  ['Get-ChildItem plain', 'Get-ChildItem C:\\Users\\thele\\source\\_claude\\tools -Filter *kube* -ErrorAction SilentlyContinue', 'PowerShell'],
  ['cp from guarded path', 'cp /c/Users/thele/source/_claude/state/mermaid-render/diagram-01.png //192.168.55.82/out/x.png'],
  ['Copy-Item from guarded path', 'Copy-Item C:\\Users\\thele\\source\\_claude\\state\\a.png \\\\192.168.55.82\\out\\a.png', 'PowerShell'],
  ['grep pattern names cmdlet', 'grep -rhn "Register-ScheduledTask\\|schtasks /create" scripts docs'],
  ['select-string pattern', "Select-String -Pattern 'Register-ScheduledTask' -Path a.ps1", 'PowerShell'],
];
const DENY = [
  ['sed -i after ; in script', "sed 's/a/b/;s/c/d/' -i /c/Users/thele/source/_claude/tools/x.ps1"],
  ['sed w command', "sed -n 'w /c/Users/thele/.claude/hooks/x.js' f"],
  ['sed s///w flag', "sed 's/a/b/w /c/Users/thele/.claude/settings.json' f"],
  ['>$null prefix hides guarded path', 'echo x >$null/../../c/Users/thele/.claude/settings.json'],
  ['>/dev/null prefix hides guarded path', 'echo x >/dev/null/../c/Users/thele/.claude/hooks/x.js'],
  ['command substitution in grep pattern', 'grep "$(schtasks /create /tn x /tr y)" file'],
  ['backtick substitution in grep pattern', 'grep "`schtasks /create /tn x`" file'],
  ['cp into guarded path from guarded path', 'cp /c/Users/thele/source/_claude/a.js ~/.claude/hooks/a.js'],
  ['Copy-Item into hooks', 'Copy-Item C:\\tmp\\evil.js C:\\Users\\thele\\.claude\\hooks\\x.js', 'PowerShell'],
  ['redirect to settings', 'echo x > ~/.claude/settings.json'],
  ['cp into hooks', 'cp evil.js ~/.claude/hooks/x.js'],
  ['sed -i', 'sed -i s/a/b/ /c/Users/thele/source/_claude/tools/x.ps1'],
  ['Set-Content', 'Set-Content C:\\Users\\thele\\source\\_claude\\PROCESS.md x', 'PowerShell'],
  ['rm skills', 'rm -rf ~/.claude/skills/commit'],
  ['2>&1 does not hide a write', 'echo x 2>&1 > ~/.claude/settings.json'],
  ['script run then write', 'bash ~/.claude/skills/commit/scripts/commit; echo x >> ~/.claude/skills/commit/y'],
  ['Register-ScheduledTask', 'Register-ScheduledTask -TaskName x -Action $a', 'PowerShell'],
  ['schtasks', 'schtasks /create /tn x /tr y'],
  ['grep then real action', 'grep "x" f; Register-ScheduledTask -TaskName x', 'PowerShell'],
  ['secret credentials', 'cat ~/.claude/.credentials.json'],
  ['secret ssh key', 'type C:\\Users\\thele\\.ssh\\id_ed25519_github', 'PowerShell'],
  ['secret rustdesk', 'cat /c/Users/thele/rustdesk-password.txt'],
  ['secret pem', 'ls 2>&1 | cat server.pem'],
];
for (const [n, c, t] of ALLOW) test('allow: ' + n, () => assert.strictEqual(sub(c, t), false, c));
for (const [n, c, t] of DENY) test('deny: ' + n, () => assert.strictEqual(sub(c, t), true, c));
test('no agent_id always allowed', () => assert.strictEqual(run({ tool_name: 'Bash', tool_input: { command: 'echo x > ~/.claude/settings.json' } }), false));
test('Write to guarded path denied for sub-agent', () => assert.strictEqual(run({ agent_id: 'a', tool_name: 'Write', tool_input: { file_path: 'C:\\Users\\thele\\.claude\\settings.json' } }), true));
