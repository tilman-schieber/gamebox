/* Recompute Sokoban pars: the move count of the fewest-moves solution.
 *
 *   node games/sokoban/tools/par.js [maxStates]       report only
 *   node games/sokoban/tools/par.js [maxStates] --write  update levels.js
 *
 * Each level is solved by breadth-first search over (player, boxes) states,
 * which is move-optimal. Where that hits the state cap the push-optimal
 * solution's move count is kept, so a par is always a proven solution length.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const S = require('../sokoban.js');
const LEVELS = require('../levels.js');

const cap = Number(process.argv.find((a) => /^\d+$/.test(a))) || 3000000;
const write = process.argv.includes('--write');
const file = path.join(__dirname, '..', 'levels.js');
let text = fs.readFileSync(file, 'utf8');
let improved = 0;

for (const lvl of LEVELS) {
  const level = S.parse(lvl.lines);
  const t0 = Date.now();
  const best = S.solveMoves(level, null, cap);
  const push = best ? null : S.solve(level, 2000000);
  const moves = (best || push).length;
  const note = best ? 'move-optimal' : 'push-optimal (cap hit)';
  if (moves < lvl.par) improved++;
  console.log(`${lvl.name.padEnd(10)} par ${String(lvl.par).padStart(3)} -> ${String(moves).padStart(3)}  ${note}  ${Date.now() - t0} ms`);
  if (write && moves !== lvl.par) {
    text = text.replace(`name: "${lvl.name}",\n    par: ${lvl.par},`, `name: "${lvl.name}",\n    par: ${moves},`);
  }
}
console.log(`${improved} of ${LEVELS.length} pars lowered`);
if (write) fs.writeFileSync(file, text);
