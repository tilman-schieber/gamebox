/* Minesweeper — rules and browser UI.
 *
 * The rules live in `Minesweeper`. Its functions change the board they are
 * given, so tests and the UI pass a fresh board each time.
 */
(function () {
  'use strict';

  const LEVELS = {
    small: { rows: 9, cols: 9, mines: 10 },
    medium: { rows: 12, cols: 12, mines: 24 },
    large: { rows: 16, cols: 16, mines: 40 },
  };

  const Minesweeper = {
    LEVELS,

    create(rows, cols) {
      const grid = (fill) => Array.from({ length: rows }, () => Array(cols).fill(fill));
      return { rows, cols, mine: grid(false), count: grid(0), open: grid(false), flag: grid(false) };
    },

    neighbors(board, r, c) {
      const out = [];
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nc >= 0 && nr < board.rows && nc < board.cols) out.push([nr, nc]);
        }
      }
      return out;
    },

    /** Place mines at random, keeping the 3x3 around (safeR, safeC) free so the first open is safe. */
    place(board, mines, safeR, safeC, rng = Math.random) {
      const candidates = [];
      for (let r = 0; r < board.rows; r++) {
        for (let c = 0; c < board.cols; c++) {
          if (Math.abs(r - safeR) <= 1 && Math.abs(c - safeC) <= 1) continue;
          candidates.push([r, c]);
        }
      }
      for (let i = candidates.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
      }
      for (const [r, c] of candidates.slice(0, mines)) board.mine[r][c] = true;
      for (let r = 0; r < board.rows; r++) {
        for (let c = 0; c < board.cols; c++) {
          board.count[r][c] = Minesweeper.neighbors(board, r, c).filter(([y, x]) => board.mine[y][x]).length;
        }
      }
    },

    /** Opens a cell. Zero-count cells open their neighbours. Returns 'mine' or 'ok'. */
    reveal(board, r, c) {
      if (board.open[r][c] || board.flag[r][c]) return 'ok';
      board.open[r][c] = true;
      if (board.mine[r][c]) return 'mine';
      if (board.count[r][c] === 0) {
        const stack = [[r, c]];
        while (stack.length) {
          const [y, x] = stack.pop();
          for (const [ny, nx] of Minesweeper.neighbors(board, y, x)) {
            if (board.open[ny][nx] || board.flag[ny][nx]) continue;
            board.open[ny][nx] = true;
            if (board.count[ny][nx] === 0 && !board.mine[ny][nx]) stack.push([ny, nx]);
          }
        }
      }
      return 'ok';
    },

    toggleFlag(board, r, c) {
      if (board.open[r][c]) return;
      board.flag[r][c] = !board.flag[r][c];
    },

    flagCount(board) {
      return board.flag.flat().filter(Boolean).length;
    },

    isWon(board) {
      for (let r = 0; r < board.rows; r++) {
        for (let c = 0; c < board.cols; c++) {
          if (!board.mine[r][c] && !board.open[r][c]) return false;
        }
      }
      return true;
    },

    /**
     * Game state: { board, mines, status }. status is 'ready' until the first open
     * (mines are placed then), 'playing', 'won' or 'lost'.
     */
    newGame(level, rng = Math.random) {
      const { rows, cols, mines } = LEVELS[level];
      return { board: Minesweeper.create(rows, cols), mines, status: 'ready', rng };
    },

    open(state, r, c) {
      if (state.status === 'won' || state.status === 'lost') return state;
      if (state.status === 'ready') {
        Minesweeper.place(state.board, state.mines, r, c, state.rng);
        state.status = 'playing';
      }
      return Minesweeper.settle(state, Minesweeper.reveal(state.board, r, c) === 'mine');
    },

    /**
     * Chording: on an open number whose neighbouring flags match it, open every
     * other closed neighbour. A wrong flag means this can hit a mine.
     */
    chord(state, r, c) {
      const b = state.board;
      if (state.status !== 'playing' || !b.open[r][c] || b.mine[r][c] || b.count[r][c] === 0) return state;
      const around = Minesweeper.neighbors(b, r, c);
      if (around.filter(([y, x]) => b.flag[y][x]).length !== b.count[r][c]) return state;
      let hit = false;
      for (const [y, x] of around) {
        if (Minesweeper.reveal(b, y, x) === 'mine') hit = true;
      }
      return Minesweeper.settle(state, hit);
    },

    /** After opening cells: a mine loses (and shows all mines), otherwise check for a win. */
    settle(state, hitMine) {
      const b = state.board;
      if (hitMine) {
        for (let y = 0; y < b.rows; y++) {
          for (let x = 0; x < b.cols; x++) {
            if (b.mine[y][x]) b.open[y][x] = true;
          }
        }
        state.status = 'lost';
      } else if (Minesweeper.isWon(b)) {
        state.status = 'won';
      }
      return state;
    },

    /** Seconds as m:ss. */
    formatTime(seconds) {
      const s = Math.max(0, Math.floor(seconds));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    },

    flag(state, r, c) {
      if (state.status !== 'playing' && state.status !== 'ready') return state;
      Minesweeper.toggleFlag(state.board, r, c);
      return state;
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Minesweeper;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const LONG_PRESS_MS = 400;

  const els = {
    board: document.getElementById('board'),
    level: document.getElementById('level'),
    newGame: document.getElementById('new-game'),
    flagMode: document.getElementById('flag-mode'),
    mines: document.getElementById('mines'),
    time: document.getElementById('time'),
    best: document.getElementById('best'),
    bestStat: document.getElementById('best-stat'),
    status: document.getElementById('status'),
  };

  let state = null;
  let cellEls = null;
  let flagging = false;
  let startedAt = 0;
  let elapsed = 0;
  let ticker = null;
  let newBest = false;
  let pressTimer = null;
  let longPressed = false;

  function bestKey() {
    return `minesweeper-best-${els.level.value}`;
  }

  function loadBest() {
    try {
      const v = parseInt(localStorage.getItem(bestKey()), 10);
      return Number.isFinite(v) ? v : null;
    } catch {
      return null;
    }
  }

  function saveBest(seconds) {
    try {
      localStorage.setItem(bestKey(), String(seconds));
    } catch {
      // Storage can be unavailable (private mode); the best time just isn't kept.
    }
  }

  function stopTimer() {
    clearInterval(ticker);
    ticker = null;
  }

  function cellAt(target) {
    const el = target.closest('.cell');
    return el ? [Number(el.dataset.r), Number(el.dataset.c)] : null;
  }

  function build() {
    const { rows, cols } = state.board;
    els.board.innerHTML = '';
    els.board.style.setProperty('--cols', cols);
    cellEls = [];
    for (let r = 0; r < rows; r++) {
      cellEls.push([]);
      for (let c = 0; c < cols; c++) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'cell';
        el.dataset.r = r;
        el.dataset.c = c;
        els.board.appendChild(el);
        cellEls[r].push(el);
      }
    }
  }

  function act(fn, r, c) {
    const before = state.status;
    fn(state, r, c);
    if (before === 'ready' && state.status !== 'ready') {
      startedAt = Date.now();
      ticker = setInterval(renderTime, 250);
    }
    if (before !== state.status && (state.status === 'won' || state.status === 'lost')) finish();
    render();
  }

  function finish() {
    stopTimer();
    elapsed = Math.floor((Date.now() - startedAt) / 1000);
    if (state.status !== 'won') return;
    const best = loadBest();
    newBest = best === null || elapsed < best;
    if (newBest) saveBest(elapsed);
  }

  function onCell(r, c) {
    if (state.board.open[r][c]) {
      act(Minesweeper.chord, r, c);
    } else if (flagging) {
      act(Minesweeper.flag, r, c);
    } else {
      act(Minesweeper.open, r, c);
    }
  }

  function renderTime() {
    const secs = state.status === 'playing' ? (Date.now() - startedAt) / 1000 : elapsed;
    els.time.textContent = Minesweeper.formatTime(secs);
  }

  function render() {
    const b = state.board;
    for (let r = 0; r < b.rows; r++) {
      for (let c = 0; c < b.cols; c++) {
        const el = cellEls[r][c];
        const wasOpen = el.classList.contains('open');
        el.className = 'cell';
        el.textContent = '';
        if (state.status === 'lost' && b.flag[r][c]) {
          // After a loss: a flag on a mine was right and stays; a flag on a safe cell is marked wrong.
          el.classList.add(b.mine[r][c] ? 'flag' : 'wrong');
          el.textContent = b.mine[r][c] ? '⚑' : '✕';
        } else if (b.open[r][c]) {
          el.classList.add('open');
          if (!wasOpen) el.classList.add('reveal');
          if (b.mine[r][c]) {
            el.classList.add('mine');
            el.textContent = '✹';
          } else if (b.count[r][c] > 0) {
            el.classList.add('n' + b.count[r][c]);
            el.textContent = b.count[r][c];
          }
        } else if (b.flag[r][c]) {
          el.classList.add('flag');
          el.textContent = '⚑';
        }
      }
    }
    els.mines.textContent = state.mines - Minesweeper.flagCount(b);
    renderTime();
    const best = loadBest();
    els.bestStat.hidden = best === null;
    if (best !== null) els.best.textContent = Minesweeper.formatTime(best);
    const time = Minesweeper.formatTime(elapsed);
    els.status.textContent = {
      won: newBest ? `Cleared in ${time}. New best!` : `You cleared the field in ${time}!`,
      lost: 'Boom. Try again.',
    }[state.status] || '';
    els.flagMode.setAttribute('aria-pressed', String(flagging));
    els.flagMode.classList.toggle('active', flagging);
  }

  function newGame() {
    stopTimer();
    clearTimeout(pressTimer);
    elapsed = 0;
    newBest = false;
    state = Minesweeper.newGame(els.level.value);
    build();
    render();
  }

  els.board.addEventListener('click', (e) => {
    const cell = cellAt(e.target);
    if (!cell) return;
    // The click that ends a long press must not also open the cell.
    if (longPressed) {
      longPressed = false;
      return;
    }
    onCell(...cell);
  });

  els.board.addEventListener('contextmenu', (e) => {
    const cell = cellAt(e.target);
    if (!cell) return;
    e.preventDefault();
    // Touch browsers also fire contextmenu on a long press, which already flagged.
    if (longPressed) return;
    act(Minesweeper.flag, ...cell);
  });

  // Touch: a long press toggles the flag.
  els.board.addEventListener('pointerdown', (e) => {
    longPressed = false;
    const cell = cellAt(e.target);
    if (!cell || e.pointerType === 'mouse') return;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      longPressed = true;
      act(Minesweeper.flag, ...cell);
    }, LONG_PRESS_MS);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
    els.board.addEventListener(type, () => clearTimeout(pressTimer));
  }

  els.newGame.addEventListener('click', newGame);
  els.level.addEventListener('change', newGame);
  els.flagMode.addEventListener('click', () => {
    flagging = !flagging;
    render();
  });

  newGame();
})();
