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
      if (Minesweeper.reveal(state.board, r, c) === 'mine') {
        for (let y = 0; y < state.board.rows; y++) {
          for (let x = 0; x < state.board.cols; x++) {
            if (state.board.mine[y][x]) state.board.open[y][x] = true;
          }
        }
        state.status = 'lost';
      } else if (Minesweeper.isWon(state.board)) {
        state.status = 'won';
      }
      return state;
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

  const els = {
    board: document.getElementById('board'),
    level: document.getElementById('level'),
    newGame: document.getElementById('new-game'),
    flagMode: document.getElementById('flag-mode'),
    mines: document.getElementById('mines'),
    status: document.getElementById('status'),
  };

  let state = null;
  let cellEls = null;
  let flagging = false;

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
        el.addEventListener('click', () => onCell(r, c));
        el.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          Minesweeper.flag(state, r, c);
          render();
        });
        els.board.appendChild(el);
        cellEls[r].push(el);
      }
    }
  }

  function onCell(r, c) {
    if (flagging) {
      Minesweeper.flag(state, r, c);
    } else {
      Minesweeper.open(state, r, c);
    }
    render();
  }

  function render() {
    const b = state.board;
    for (let r = 0; r < b.rows; r++) {
      for (let c = 0; c < b.cols; c++) {
        const el = cellEls[r][c];
        el.className = 'cell';
        el.textContent = '';
        if (b.open[r][c]) {
          el.classList.add('open');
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
        if (state.status === 'lost' && b.mine[r][c] && b.flag[r][c]) el.classList.add('wrong');
      }
    }
    els.mines.textContent = `Mines left: ${state.mines - Minesweeper.flagCount(b)}`;
    els.status.textContent = {
      won: 'You cleared the field!',
      lost: 'Boom. Try again.',
    }[state.status] || '';
    els.flagMode.setAttribute('aria-pressed', String(flagging));
    els.flagMode.classList.toggle('active', flagging);
  }

  function newGame() {
    state = Minesweeper.newGame(els.level.value);
    build();
    render();
  }

  els.newGame.addEventListener('click', newGame);
  els.level.addEventListener('change', newGame);
  els.flagMode.addEventListener('click', () => {
    flagging = !flagging;
    render();
  });

  newGame();
})();
