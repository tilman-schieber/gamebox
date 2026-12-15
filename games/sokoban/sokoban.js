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

  const PROGRESS_KEY = 'sokoban-level';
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
    status: document.getElementById('status'),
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
  let cellEls = null;

  function loadIndex(i) {
    index = Math.max(0, Math.min(levels.length - 1, i));
    try { localStorage.setItem(PROGRESS_KEY, String(index)); } catch (_) { /* not saved */ }
    level = Sokoban.parse(levels[index].lines);
    state = { player: level.player, boxes: level.boxes };
    history = [];
    build();
    render();
  }

  function build() {
    els.board.innerHTML = '';
    els.board.style.setProperty('--cols', level.w);
    els.board.style.setProperty('--rows', level.h);
    cellEls = [];
    for (let r = 0; r < level.h; r++) {
      for (let c = 0; c < level.w; c++) {
        const el = document.createElement('div');
        el.className = 'cell';
        if (level.wall[r][c]) el.classList.add('wall');
        else el.classList.add('floor');
        if (level.target[r][c]) el.classList.add('target');
        els.board.appendChild(el);
        cellEls.push(el);
      }
    }
  }

  function render() {
    const { player, boxes } = state;
    for (let r = 0; r < level.h; r++) {
      for (let c = 0; c < level.w; c++) {
        const el = cellEls[r * level.w + c];
        el.classList.toggle('box', Sokoban.boxAt(boxes, r, c) >= 0);
        el.classList.toggle('on-target', Sokoban.boxAt(boxes, r, c) >= 0 && level.target[r][c]);
        el.classList.toggle('player', player[0] === r && player[1] === c);
      }
    }
    const won = Sokoban.isWon(level, boxes);
    els.title.textContent = `${levels[index].name}`;
    els.moves.textContent = `${history.length} move${history.length === 1 ? '' : 's'}`;
    els.status.textContent = won ? 'Solved!' : '';
    els.undo.disabled = history.length === 0;
    els.prev.disabled = index === 0;
    els.next.disabled = index === levels.length - 1;
    els.level.value = String(index);
  }

  function move(dir) {
    if (Sokoban.isWon(level, state.boxes)) return;
    const next = Sokoban.step(level, state, dir);
    if (!next) return;
    history.push(state);
    state = next;
    render();
  }

  function undo() {
    if (!history.length) return;
    state = history.pop();
    render();
  }

  function populateLevels() {
    els.level.innerHTML = '';
    levels.forEach((lvl, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = lvl.name;
      els.level.appendChild(o);
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (KEY_TO_DIR[e.key]) {
      e.preventDefault();
      move(KEY_TO_DIR[e.key]);
    } else if (e.key === 'u' || e.key === 'U' || e.key === 'Backspace') {
      e.preventDefault();
      undo();
    } else if (e.key === 'r' || e.key === 'R') {
      loadIndex(index);
    }
  });

  els.prev.addEventListener('click', () => loadIndex(index - 1));
  els.next.addEventListener('click', () => loadIndex(index + 1));
  els.undo.addEventListener('click', undo);
  els.restart.addEventListener('click', () => loadIndex(index));
  els.level.addEventListener('change', () => loadIndex(Number(els.level.value)));

  populateLevels();
  let saved = 0;
  try { saved = Number(localStorage.getItem(PROGRESS_KEY)) || 0; } catch (_) { /* default */ }
  loadIndex(saved);
})();
