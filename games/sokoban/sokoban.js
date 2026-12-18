/* Sokoban — rules, solver and browser UI.
 *
 * Push every box onto a target. The rules live in `Sokoban` (pure functions,
 * no DOM) so they can be tested and used by the level generator.
 */
(function () {
  'use strict';

  const DIRS = {
    up: [-1, 0],
    down: [1, 0],
    left: [0, -1],
    right: [0, 1],
  };

  const Sokoban = {
    DIRS,

    /**
     * Parse a level from text lines.
     * # wall, space floor, . target, $ box, * box on target, @ player, + player on target.
     */
    parse(lines) {
      const h = lines.length;
      const w = Math.max(...lines.map((l) => l.length));
      const level = {
        h,
        w,
        wall: [],
        target: [],
        player: null,
        boxes: [],
      };
      for (let r = 0; r < h; r++) {
        level.wall.push([]);
        level.target.push([]);
        for (let c = 0; c < w; c++) {
          const ch = lines[r][c] || ' ';
          level.wall[r].push(ch === '#');
          level.target[r].push(ch === '.' || ch === '*' || ch === '+');
          if (ch === '$' || ch === '*') level.boxes.push([r, c]);
          if (ch === '@' || ch === '+') level.player = [r, c];
        }
      }
      return level;
    },

    /** The same level written back as text lines (for generated levels and tests). */
    toLines(level) {
      const out = [];
      for (let r = 0; r < level.h; r++) {
        let line = '';
        for (let c = 0; c < level.w; c++) {
          const box = level.boxes.some(([y, x]) => y === r && x === c);
          const player = level.player[0] === r && level.player[1] === c;
          const target = level.target[r][c];
          if (level.wall[r][c]) line += '#';
          else if (player) line += target ? '+' : '@';
          else if (box) line += target ? '*' : '$';
          else line += target ? '.' : ' ';
        }
        out.push(line);
      }
      return out;
    },

    isWall(level, r, c) {
      return r < 0 || c < 0 || r >= level.h || c >= level.w || level.wall[r][c];
    },

    boxAt(boxes, r, c) {
      return boxes.findIndex(([y, x]) => y === r && x === c);
    },

    isWon(level, boxes) {
      return boxes.every(([r, c]) => level.target[r][c]);
    },

    /** New state after moving in `dir`, or null if the move is blocked. States are never mutated. */
    step(level, state, dir) {
      const [dr, dc] = DIRS[dir];
      const [pr, pc] = state.player;
      const nr = pr + dr;
      const nc = pc + dc;
      if (Sokoban.isWall(level, nr, nc)) return null;
      const i = Sokoban.boxAt(state.boxes, nr, nc);
      if (i < 0) return { player: [nr, nc], boxes: state.boxes };
      const br = nr + dr;
      const bc = nc + dc;
      if (Sokoban.isWall(level, br, bc) || Sokoban.boxAt(state.boxes, br, bc) >= 0) return null;
      const boxes = state.boxes.map((b) => b.slice());
      boxes[i] = [br, bc];
      return { player: [nr, nc], boxes };
    },

    /** Key that treats all player positions reachable without pushing as the same. */
    canonicalKey(level, state) {
      const { player, boxes } = state;
      const seen = new Set([player.join(',')]);
      const stack = [player];
      let min = player;
      while (stack.length) {
        const [r, c] = stack.pop();
        if (r < min[0] || (r === min[0] && c < min[1])) min = [r, c];
        for (const [dr, dc] of Object.values(DIRS)) {
          const nr = r + dr;
          const nc = c + dc;
          const k = nr + ',' + nc;
          if (seen.has(k) || Sokoban.isWall(level, nr, nc) || Sokoban.boxAt(boxes, nr, nc) >= 0) continue;
          seen.add(k);
          stack.push([nr, nc]);
        }
      }
      const sorted = boxes.map((b) => b.join(',')).sort();
      return min.join(',') + '|' + sorted.join(';');
    },

    /**
     * Shortest solution as a list of directions, or null if none exists within
     * `maxStates` explored states. Searches over pushes: from each state every
     * push reachable by walking is tried, and the walk to it is recorded.
     * The result is push-optimal, which is what decides how hard a level is.
     */
    solve(level, maxStates = 300000) {
      const start = { player: level.player, boxes: level.boxes, walk: [] };
      if (Sokoban.isWon(level, start.boxes)) return [];
      const nodes = [start];
      const seen = new Set([Sokoban.canonicalKey(level, start)]);
      for (let head = 0; head < nodes.length && nodes.length < maxStates; head++) {
        const node = nodes[head];
        for (const { cell, path } of Sokoban.reachable(level, node.player, node.boxes)) {
          for (const dir of Object.keys(DIRS)) {
            const [dr, dc] = DIRS[dir];
            const bi = Sokoban.boxAt(node.boxes, cell[0] + dr, cell[1] + dc);
            if (bi < 0) continue;
            const br = cell[0] + 2 * dr;
            const bc = cell[1] + 2 * dc;
            if (Sokoban.isWall(level, br, bc) || Sokoban.boxAt(node.boxes, br, bc) >= 0) continue;
            const boxes = node.boxes.map((b) => b.slice());
            boxes[bi] = [br, bc];
            const child = {
              player: [cell[0] + dr, cell[1] + dc],
              boxes,
              parent: head,
              walk: [...path, dir],
            };
            if (Sokoban.isWon(level, boxes)) {
              nodes.push(child);
              return Sokoban.fullPath(nodes, nodes.length - 1);
            }
            const key = Sokoban.canonicalKey(level, child);
            if (seen.has(key)) continue;
            seen.add(key);
            nodes.push(child);
          }
        }
      }
      return null;
    },

    /** Cells the player can walk to without pushing, each with the walk that reaches it. */
    reachable(level, from, boxes) {
      const key = (r, c) => r + ',' + c;
      const info = new Map([[key(...from), { cell: from, path: [] }]]);
      const queue = [from];
      for (let i = 0; i < queue.length; i++) {
        const [r, c] = queue[i];
        for (const [dir, [dr, dc]] of Object.entries(DIRS)) {
          const nr = r + dr;
          const nc = c + dc;
          const k = key(nr, nc);
          if (info.has(k) || Sokoban.isWall(level, nr, nc) || Sokoban.boxAt(boxes, nr, nc) >= 0) continue;
          info.set(k, { cell: [nr, nc], path: [...info.get(key(r, c)).path, dir] });
          queue.push([nr, nc]);
        }
      }
      return [...info.values()];
    },

    /** Concatenated walk and push directions from the start to nodes[index]. */
    fullPath(nodes, index) {
      const segments = [];
      for (let i = index; i > 0; i = nodes[i].parent) segments.push(nodes[i].walk);
      return segments.reverse().flat();
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Sokoban;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const LEVEL_KEY = 'sokoban-level';
  const BEST_KEY = 'sokoban-best';   // { levelId: fewest moves }
  const WALK_STEP = 110;             // ms per step when walking to a tapped cell
  const KEY_TO_DIR = {
    ArrowUp: 'up', w: 'up', W: 'up',
    ArrowDown: 'down', s: 'down', S: 'down',
    ArrowLeft: 'left', a: 'left', A: 'left',
    ArrowRight: 'right', d: 'right', D: 'right',
  };

  const els = {
    board: document.getElementById('board'),
    level: document.getElementById('level'),
    title: document.getElementById('title'),
    moves: document.getElementById('moves'),
    prev: document.getElementById('prev'),
    next: document.getElementById('next'),
    undo: document.getElementById('undo'),
    restart: document.getElementById('restart'),
  };

  const levels = window.SOKOBAN_LEVELS;
  let index = 0;
  let level = null;     // parsed static layout
  let state = null;     // { player, boxes }
  let history = [];     // earlier states, for undo
  let crateEls = [];
  let spriteEl = null;
  let resultEl = null;
  let walkQueue = [];   // steps left of a walk to a tapped cell
  let walkTimer = null;

  // A level is identified by its layout, so best scores survive renaming or reordering.
  const levelId = (lvl) => lvl.lines.join('/');

  function loadBests() {
    try { return JSON.parse(localStorage.getItem(BEST_KEY)) || {}; } catch (_) { return {}; }
  }

  function saveBest(moves) {
    const bests = loadBests();
    const id = levelId(levels[index]);
    const old = bests[id];
    if (old != null && old <= moves) return false;
    bests[id] = moves;
    try { localStorage.setItem(BEST_KEY, JSON.stringify(bests)); } catch (_) { /* not saved */ }
    return true;
  }

  function loadIndex(i) {
    stopWalk();
    index = Math.max(0, Math.min(levels.length - 1, i));
    try { localStorage.setItem(LEVEL_KEY, String(index)); } catch (_) { /* not saved */ }
    level = Sokoban.parse(levels[index].lines);
    state = { player: level.player, boxes: level.boxes };
    history = [];
    build();
    render();
  }

  // A little worker in a hard hat, in three-quarter view facing right (flipped to face left).
  // Limbs are groups so the CSS can swing them around the hip and shoulder.
  const SPRITE_SVG = `
    <svg viewBox="0 0 40 40" aria-hidden="true">
      <ellipse class="shadow" cx="20" cy="37.2" rx="10" ry="2" />
      <g class="leg leg-l"><path d="M16.8 28 L16.2 34.5" /><ellipse class="boot" cx="16.9" cy="35.4" rx="2.9" ry="1.7" /></g>
      <g class="leg leg-r"><path d="M23.2 28 L23.8 34.5" /><ellipse class="boot" cx="24.5" cy="35.4" rx="2.9" ry="1.7" /></g>
      <g class="arm arm-l"><path d="M13.2 21 L10.6 27.2" /><circle class="hand" cx="10.3" cy="28" r="2.1" /></g>
      <path class="shirt" d="M12 23 Q12 19 16 19 L24 19 Q28 19 28 23 L28 26 L12 26 Z" />
      <path class="overalls" d="M13.5 22 L26.5 22 L26.5 30 Q26.5 31.5 25 31.5 L15 31.5 Q13.5 31.5 13.5 30 Z" />
      <circle class="button" cx="15.8" cy="23.6" r="0.9" />
      <circle class="button" cx="24.2" cy="23.6" r="0.9" />
      <g class="arm arm-r"><path d="M26.8 21 L29.4 27.2" /><circle class="hand" cx="29.7" cy="28" r="2.1" /></g>
      <circle class="head" cx="20" cy="12.6" r="7.6" />
      <ellipse class="cheek" cx="16.6" cy="15.4" rx="1.3" ry="0.8" />
      <ellipse class="cheek" cx="25.4" cy="15.4" rx="1.3" ry="0.8" />
      <ellipse class="eye" cx="18.4" cy="12.6" rx="1.05" ry="1.45" />
      <ellipse class="eye" cx="23.4" cy="12.6" rx="1.05" ry="1.45" />
      <path class="mouth" d="M19.6 16 Q21.2 17.3 22.8 16" />
      <path class="hat" d="M12 9.6 Q12.2 2.6 20 2.6 Q27.8 2.6 28 9.6 Z" />
      <rect class="hat" x="10.8" y="8.6" width="20.4" height="2.6" rx="1.3" />
      <rect class="hat-ridge" x="18.8" y="2.8" width="2.4" height="6" rx="1" />
    </svg>`;

  /** Position an element on the board grid, using its --r and --c. */
  function place(el, r, c) {
    el.style.setProperty('--r', r);
    el.style.setProperty('--c', c);
  }

  function restartAnimation(el, cls) {
    el.classList.remove('walking', 'pushing');
    void el.offsetWidth; // restart the CSS animation
    el.classList.add(cls);
  }

  function build() {
    els.board.innerHTML = '';
    els.board.style.setProperty('--cols', level.w);
    els.board.style.setProperty('--rows', level.h);
    // Floor the player can never reach (outside the room) is drawn as empty space.
    const inside = new Set(Sokoban.reachable(level, level.player, []).map(({ cell }) => cell.join(',')));
    for (let r = 0; r < level.h; r++) {
      for (let c = 0; c < level.w; c++) {
        const el = document.createElement('div');
        el.className = 'cell';
        el.dataset.r = r;
        el.dataset.c = c;
        if (level.wall[r][c]) {
          // A wall touching no room floor (not even diagonally) is left out, so the room has a shape.
          let touches = false;
          for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
            if (inside.has(`${r + dr},${c + dc}`)) touches = true;
          }
          el.classList.add(touches ? 'wall' : 'void');
        } else if (inside.has(`${r},${c}`)) {
          el.classList.add('floor');
          if (level.target[r][c]) el.classList.add('target');
        } else {
          el.classList.add('void');
        }
        els.board.appendChild(el);
      }
    }
    // Crates and the worker are placed before they are shown, so they don't slide in from the corner.
    crateEls = state.boxes.map(([r, c]) => {
      const el = document.createElement('div');
      el.className = 'crate';
      place(el, r, c);
      els.board.appendChild(el);
      return el;
    });
    spriteEl = document.createElement('div');
    spriteEl.className = 'sprite';
    spriteEl.dataset.facing = 'right';
    spriteEl.innerHTML = SPRITE_SVG;
    place(spriteEl, state.player[0], state.player[1]);
    els.board.appendChild(spriteEl);

    resultEl = document.createElement('div');
    resultEl.className = 'result-card';
    resultEl.setAttribute('role', 'status');
    resultEl.hidden = true;
    els.board.appendChild(resultEl);
  }

  function showResult() {
    const moves = history.length;
    const par = levels[index].par;
    const newBest = saveBest(moves);
    const last = index === levels.length - 1;
    resultEl.innerHTML = '';
    const h = document.createElement('h2');
    h.textContent = moves <= par ? '★ Perfect!' : 'Solved!';
    const p = document.createElement('p');
    p.textContent = `${moves} moves · par ${par}${newBest ? ' · new best' : ''}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.textContent = last ? 'Play again' : 'Next level →';
    btn.addEventListener('click', () => loadIndex(last ? index : index + 1));
    resultEl.append(h, p, btn);
    // Let the last crate settle before the card covers the board.
    setTimeout(() => {
      if (!Sokoban.isWon(level, state.boxes)) return;
      resultEl.hidden = false;
      btn.focus();
    }, 450);
    populateLevels();
  }

  /** Show the current state. `anim` describes the last move, for the walk or push animation. */
  function render(anim = null) {
    const { player, boxes } = state;
    place(spriteEl, player[0], player[1]);
    boxes.forEach(([r, c], i) => {
      place(crateEls[i], r, c);
      crateEls[i].classList.toggle('on', level.target[r][c]);
    });
    if (anim) {
      if (anim.dir === 'left' || anim.dir === 'right') spriteEl.dataset.facing = anim.dir;
      restartAnimation(spriteEl, anim.pushed ? 'pushing' : 'walking');
    }
    const won = Sokoban.isWon(level, boxes);
    els.board.classList.toggle('won', won);
    if (!won) resultEl.hidden = true;
    const done = boxes.filter(([r, c]) => level.target[r][c]).length;
    els.title.textContent = `${levels[index].name} · ${done}/${boxes.length} crates`;
    const best = loadBests()[levelId(levels[index])];
    els.moves.textContent = `${history.length} moves · par ${levels[index].par}` + (best != null ? ` · best ${best}` : '');
    els.undo.disabled = history.length === 0;
    els.prev.disabled = index === 0;
    els.next.disabled = index === levels.length - 1;
    els.level.value = String(index);
  }

  function move(dir) {
    if (Sokoban.isWon(level, state.boxes)) return false;
    const next = Sokoban.step(level, state, dir);
    if (!next) return false;
    const pushed = next.boxes.some((b, i) => b[0] !== state.boxes[i][0] || b[1] !== state.boxes[i][1]);
    history.push(state);
    state = next;
    render({ dir, pushed });
    if (Sokoban.isWon(level, state.boxes)) showResult();
    return true;
  }

  function undo() {
    stopWalk();
    if (!history.length) return;
    state = history.pop();
    render();
  }

  function stopWalk() {
    walkQueue = [];
    if (walkTimer) clearTimeout(walkTimer);
    walkTimer = null;
  }

  function walk() {
    walkTimer = null;
    const dir = walkQueue.shift();
    if (!dir || !move(dir)) return stopWalk();
    if (walkQueue.length) walkTimer = setTimeout(walk, WALK_STEP);
  }

  /** Tap a cell: walk there if it can be reached, or push a crate next to the worker. */
  function tapCell(r, c) {
    stopWalk();
    const [pr, pc] = state.player;
    const box = Sokoban.boxAt(state.boxes, r, c);
    if (box >= 0) {
      // A crate next to the worker: push it away from the worker.
      const dir = Object.keys(Sokoban.DIRS).find((d) => {
        const [dr, dc] = Sokoban.DIRS[d];
        return pr + dr === r && pc + dc === c;
      });
      if (dir) move(dir);
      return;
    }
    const spot = Sokoban.reachable(level, state.player, state.boxes)
      .find(({ cell }) => cell[0] === r && cell[1] === c);
    if (!spot || !spot.path.length) return;
    walkQueue = spot.path.slice();
    walk();
  }

  function populateLevels() {
    const bests = loadBests();
    els.level.innerHTML = '';
    levels.forEach((lvl, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = (bests[levelId(lvl)] != null ? '✓ ' : ' ') + lvl.name;
      els.level.appendChild(o);
    });
    els.level.value = String(index);
  }

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest && e.target.closest('select')) return;
    if (KEY_TO_DIR[e.key]) {
      e.preventDefault();
      stopWalk();
      move(KEY_TO_DIR[e.key]);
    } else if (e.key === 'u' || e.key === 'U' || e.key === 'Backspace' || e.key === 'z' || e.key === 'Z') {
      e.preventDefault();
      undo();
    } else if (e.key === 'r' || e.key === 'R') {
      loadIndex(index);
    } else if ((e.key === 'n' || e.key === 'N') && Sokoban.isWon(level, state.boxes)) {
      loadIndex(index + 1);
    }
  });

  // Touch and mouse: a swipe moves one step, a tap walks to the tapped cell.
  let pointerStart = null;
  els.board.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.result-card')) return;
    pointerStart = { x: e.clientX, y: e.clientY };
  });
  els.board.addEventListener('pointerup', (e) => {
    if (!pointerStart) return;
    const dx = e.clientX - pointerStart.x;
    const dy = e.clientY - pointerStart.y;
    pointerStart = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) > 24) {
      stopWalk();
      move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
      return;
    }
    // Find the cell under the pointer from the board's geometry (crates and the worker cover cells).
    const rect = els.board.getBoundingClientRect();
    const c = Math.floor(((e.clientX - rect.left) / rect.width) * level.w);
    const r = Math.floor(((e.clientY - rect.top) / rect.height) * level.h);
    tapCell(r, c);
  });
  els.board.addEventListener('pointercancel', () => { pointerStart = null; });

  els.prev.addEventListener('click', () => loadIndex(index - 1));
  els.next.addEventListener('click', () => loadIndex(index + 1));
  els.undo.addEventListener('click', undo);
  els.restart.addEventListener('click', () => loadIndex(index));
  els.level.addEventListener('change', () => loadIndex(Number(els.level.value)));

  let saved = 0;
  try { saved = Number(localStorage.getItem(LEVEL_KEY)) || 0; } catch (_) { /* default */ }
  loadIndex(saved);
  populateLevels();
})();
