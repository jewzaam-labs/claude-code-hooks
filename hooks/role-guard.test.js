// node role-guard.test.js  (self-check, exits 1 on failure)
const assert = require('assert');
const { decide } = require('./role-guard.js');
const W = 'C:\\Users\\thele\\source\\work\\specs\\36-x.md', C = 'C:\\Users\\thele\\source\\discord-router\\src\\a.js';
assert(decide('implementation', 'Edit', { file_path: W }), 'builder denied on spec');
assert(!decide('implementation', 'Edit', { file_path: C }), 'builder allowed on code');
assert(decide('implementation', 'PowerShell', { command: 'Set-Content work/specs/36-x.md hi' }), 'builder shell spec write denied');
assert(!decide('implementation', 'PowerShell', { command: 'Get-Content work/specs/36-x.md' }), 'builder may read spec');
assert(!decide('curator', 'Write', { file_path: W }), 'curator allowed on spec');
assert(decide('curator', 'Write', { file_path: C }), 'curator denied on code');
assert(!decide('curator', 'Write', { file_path: 'C:\\Users\\thele\\AppData\\Local\\Temp\\x.txt' }), 'curator scratch ok');
assert(decide('curator', 'PowerShell', { command: 'Set-Content src/a.js hi' }), 'curator shell code write denied');
assert(!decide('curator', 'Bash', { command: 'git checkout main' }), 'curator git ok');
assert(!decide('curator', 'PowerShell', { command: 'Set-Content work/specs/36-x.md hi' }), 'curator shell spec ok');
assert(!decide('', 'Edit', { file_path: C }) && !decide('implementation-x', 'Edit', { file_path: W }), 'other roles unrestricted');
console.log('role-guard ok');
