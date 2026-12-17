// Append to a log with a size cap: past `max` bytes the file is renamed to <file>.old (replacing the previous one) and a new
// one starts, the same rule notifications.log already had. Hooks load this lazily inside their logging try-block.
const fs = require('fs');
exports.append = function append(file, line, max = 200000) {
  try { if (fs.existsSync(file) && fs.statSync(file).size > max) fs.renameSync(file, file + '.old'); } catch { /* rotation is best effort */ }
  fs.appendFileSync(file, line);
};
