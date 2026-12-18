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
      const hit = Minesweeper.reveal(state.board, r, c) === 'mine';
      if (hit) state.hit = [r, c];
      return Minesweeper.settle(state, hit);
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
        if (b.open[y][x] || b.flag[y][x]) continue;
        if (Minesweeper.reveal(b, y, x) === 'mine' && !hit) {
          hit = true;
          state.hit = [y, x];
        }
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

    flag(state, r, c) {
      if (state.status !== 'playing' && state.status !== 'ready') return state;
      Minesweeper.toggleFlag(state.board, r, c);
      return state;
    },

    /** Mines minus flags; negative when there are more flags than mines. */
    remaining(state) {
      return state.mines - Minesweeper.flagCount(state.board);
    },

    /**
     * The daily board: the medium level with mines from `rng`, and a start
     * cell (chosen by `rng` too) whose 3x3 is kept free, so it is a zero and
     * opens an area. It is opened already, so everyone starts from the same
     * position and nobody has to guess the first click.
     */
    daily(rng) {
      const state = Minesweeper.newGame('medium', rng);
      const { rows, cols } = state.board;
      // Keep the start away from the edge so it opens a decent area.
      const r = 2 + Math.floor(rng() * (rows - 4));
      const c = 2 + Math.floor(rng() * (cols - 4));
      Minesweeper.place(state.board, state.mines, r, c, rng);
      state.status = 'playing';
      state.start = [r, c];
      Minesweeper.reveal(state.board, r, c);
      return state;
    },

    /** A plain copy of a game for saving (without the rng). */
    serialize(state) {
      const { rng, ...rest } = state;
      return JSON.parse(JSON.stringify(rest));
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Minesweeper;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const LONG_PRESS_MS = 400;
  const levelLabel = (id) => {
    if (id === 'daily') return 'Daily';
    const l = LEVELS[id];
    return l ? `${l.rows}×${l.cols} · ${l.mines} mines` : id;
  };

  const store = Gamebox.init({
    id: 'minesweeper',
    title: 'Minesweeper',
    metric: { label: 'Best time', better: 'low', format: Gamebox.formatTime },
    modes: levelLabel,
    daily: true,
  });

  // Old best times (seconds, one key per level) become stats bests.
  (function migrateBests() {
    const stats = store.get('stats', null) || Gamebox.emptyStats();
    let changed = false;
    for (const level of Object.keys(LEVELS)) {
      const key = `minesweeper-best-${level}`;
      const secs = parseInt(Gamebox.readRaw(key), 10);
      Gamebox.removeRaw(key);
      if (!Number.isFinite(secs)) continue;
      const m = Object.assign({ played: 0, won: 0, streak: 0, maxStreak: 0, best: null, total: 0, last: null }, stats.modes[level]);
      if (m.best == null || secs < m.best) m.best = secs;
      stats.modes[level] = m;
      changed = true;
    }
    if (changed) store.set('stats', stats);
  })();

  const els = {
    board: document.getElementById('board'),
    result: document.getElementById('result'),
    level: document.getElementById('level'),
    practiceControls: document.getElementById('practice-controls'),
    newGame: document.getElementById('new-game'),
    flagMode: document.getElementById('flag-mode'),
    tabs: [...document.querySelectorAll('.tab[data-mode]')],
    name: document.getElementById('name'),
    mines: document.getElementById('mines'),
    minesStat: document.getElementById('mines-stat'),
    time: document.getElementById('time'),
    best: document.getElementById('best'),
    bestStat: document.getElementById('best-stat'),
    status: document.getElementById('status'),
  };

  let mode = 'daily';  // 'daily' or 'practice'
  let state = null;    // { board, mines, status, hit, level, key, moves }
  let cellEls = null;
  let flagging = false;
  let pressTimer = null;
  let pressEl = null;
  let longPressed = false;
  let cursor = null;   // [r, c] of the keyboard focus
  let hideResult = () => {};

  const timer = Gamebox.timer((s) => { els.time.textContent = Gamebox.formatTime(s); });
  const over = () => state.status === 'won' || state.status === 'lost';
  const statsMode = () => (mode === 'daily' ? 'daily' : state.level);
  // Practice: started once the first cell is open. Daily: once the player did something.
  const started = () => state.status === 'playing' && (mode === 'practice' || state.moves > 0);
  const setStatus = (text) => { els.status.textContent = text; };

  // ---------- saving

  function save() {
    if (!state) return;
    if (mode === 'practice' && (over() || state.status === 'ready')) { store.remove('practice'); return; }
    store.set(mode, { ...Minesweeper.serialize(state), elapsed: timer.seconds() });
  }

  function useState(s, elapsed = 0) {
    state = s;
    state.moves = state.moves || 0;
    cursor = null;
    hideResult();
    timer.reset(elapsed);
    build();
    render();
  }

  // ---------- games

  function newPractice() {
    const level = els.level.value;
    store.set('level', level);
    const s = Minesweeper.newGame(level);
    s.level = level;
    useState(s);
    setStatus('');
    save();
  }

  function loadPractice() {
    const saved = store.get('practice');
    if (saved && saved.level && LEVELS[saved.level] && saved.status === 'playing') {
      els.level.value = saved.level;
      const { elapsed, ...s } = saved;
      useState(s, elapsed);
      setStatus('Welcome back. Your game is as you left it.');
    } else {
      newPractice();
    }
  }

  function loadDaily() {
    const key = Gamebox.today();
    const saved = store.get('daily');
    if (saved && saved.key === key) {
      const { elapsed, ...s } = saved;
      useState(s, elapsed);
      if (over()) showCard(false);
      else setStatus(state.moves ? 'Welcome back. Your daily board is as you left it.' : 'Today’s board is the same for everyone. It starts with a safe area open.');
      return;
    }
    const s = Minesweeper.daily(Gamebox.rng(Gamebox.dailySeed('minesweeper', key)));
    s.level = 'medium';
    s.key = key;
    useState(s);
    setStatus('Today’s board is the same for everyone. It starts with a safe area open.');
    save();
  }

  function setMode(m) {
    if (state && mode !== m) save();
    mode = m;
    store.set('mode', m);
    els.tabs.forEach((t) => t.setAttribute('aria-pressed', String(t.dataset.mode === m)));
    els.practiceControls.hidden = m === 'daily';
    if (m === 'daily') loadDaily(); else loadPractice();
  }

  /** Leaving a started practice game counts as a loss, after asking. */
  async function confirmAbandon() {
    if (mode !== 'practice' || !started()) return true;
    const ok = await Gamebox.confirm({ title: 'Start a new game?', message: 'Your current game will be lost and counts as a loss.', ok: 'New game' });
    if (ok) Gamebox.record({ mode: state.level, won: false });
    return ok;
  }

  async function requestNewGame() {
    if (mode !== 'practice') return;
    if (await confirmAbandon()) newPractice();
  }

  async function changeLevel() {
    if (await confirmAbandon()) newPractice();
    else els.level.value = state.level;
  }

  // ---------- moves

  function act(fn, r, c) {
    if (over()) return;
    const before = state.status;
    const snapshot = JSON.stringify([state.board.open, state.board.flag]);
    fn(state, r, c);
    if (JSON.stringify([state.board.open, state.board.flag]) === snapshot && before === state.status) return;
    state.moves++;
    if (!timer.running) timer.start();
    if (fn === Minesweeper.flag) {
      Gamebox.sound('place');
      if (navigator.vibrate) navigator.vibrate(25);
    } else if (state.status === 'playing') {
      Gamebox.sound('tap');
    }
    render();
    if (over()) finish();
    save();
  }

  function onCell(r, c) {
    if (state.board.open[r][c]) act(Minesweeper.chord, r, c);
    else if (flagging) act(Minesweeper.flag, r, c);
    else act(Minesweeper.open, r, c);
  }

  // ---------- the end

  function shareText(won, secs, streak) {
    const n = Gamebox.dayNumber(state.key);
    return won
      ? `Minesweeper #${n} 💣 ${Gamebox.formatTime(secs)}${streak ? ` 🔥${streak}` : ''}`
      : `Minesweeper #${n} 💥 lost`;
  }

  function finish() {
    timer.stop();
    const won = state.status === 'won';
    const secs = Math.floor(timer.seconds());
    const daily = mode === 'daily';
    const streak = daily && won ? Gamebox.currentDailyStreak(Gamebox.loadStats()) + 1 : 0;
    const res = Gamebox.record({
      mode: statsMode(),
      won,
      value: won ? secs : undefined,
      daily: daily ? state.key : undefined,
      text: daily ? shareText(won, secs, streak) : undefined,
    });
    Gamebox.sound(won ? 'win' : 'lose');
    if (!won && navigator.vibrate) navigator.vibrate([60, 40, 120]);
    renderBest();
    showCard(true, res);
  }

  /** The result card; `fresh` is false when showing a daily finished earlier today. */
  function showCard(fresh, res) {
    const won = state.status === 'won';
    const daily = mode === 'daily';
    const today = !fresh && Gamebox.dailyToday();
    const secs = fresh ? Math.floor(timer.seconds()) : today && today.value != null ? today.value : Math.floor(timer.seconds());
    const best = fresh ? res.best : Gamebox.best(statsMode());
    const newBest = fresh && res.newBest;
    const streak = daily ? (fresh ? res.dailyStreak : Gamebox.currentDailyStreak(Gamebox.loadStats())) : 0;
    const lines = [];
    if (won) {
      lines.push(`Time ${Gamebox.formatTime(secs)}`);
      if (best != null && !newBest && best < secs) lines.push(`Best ${Gamebox.formatTime(best)}`);
    } else {
      lines.push('You hit a mine.');
    }
    if (daily && streak) lines.push(`Daily streak: ${streak} ${streak === 1 ? 'day' : 'days'}`);
    hideResult = Gamebox.showResult(els.result, {
      title: won ? 'You win!' : 'Game over',
      tone: won ? 'win' : 'lose',
      lines,
      newBest,
      share: daily ? shareText(won, secs, streak) : undefined,
      delay: fresh ? (won ? 500 : 900) : 0,
      actions: [
        daily
          ? { label: 'Play practice', primary: true, onClick: () => setMode('practice') }
          : { label: 'New game', primary: true, onClick: () => newPractice() },
        { label: 'View board', onClick: () => hideResult() },
      ],
    });
    setStatus(daily ? 'A new daily board arrives tomorrow. Practice is unlimited.' : '');
  }

  // ---------- drawing

  function build() {
    const { rows, cols } = state.board;
    els.board.innerHTML = '';
    els.board.style.setProperty('--cols', cols);
    els.board.setAttribute('aria-label', `${rows} by ${cols} minefield`);
    cellEls = [];
    for (let r = 0; r < rows; r++) {
      cellEls.push([]);
      for (let c = 0; c < cols; c++) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'cell';
        el.dataset.r = r;
        el.dataset.c = c;
        // Roving focus: only one cell is in the tab order; arrows move it.
        el.tabIndex = r === 0 && c === 0 ? 0 : -1;
        els.board.appendChild(el);
        cellEls[r].push(el);
      }
    }
  }

  function renderBest() {
    const best = Gamebox.best(statsMode());
    els.bestStat.hidden = best == null;
    els.best.textContent = best == null ? '' : Gamebox.formatTime(best);
  }

  function render() {
    const b = state.board;
    const lost = state.status === 'lost';
    const hit = state.hit || [-1, -1];
    for (let r = 0; r < b.rows; r++) {
      for (let c = 0; c < b.cols; c++) {
        const el = cellEls[r][c];
        const wasOpen = el.classList.contains('open');
        const focus = el.tabIndex === 0;
        el.className = 'cell';
        el.textContent = '';
        let label = 'closed';
        if (lost && b.flag[r][c]) {
          // After a loss: a flag on a mine was right and stays; a flag on a safe cell is marked wrong.
          el.classList.add(b.mine[r][c] ? 'flag' : 'wrong');
          el.textContent = b.mine[r][c] ? '⚑' : '✕';
          label = b.mine[r][c] ? 'flag' : 'wrong flag';
        } else if (b.open[r][c]) {
          el.classList.add('open');
          if (!wasOpen && !Gamebox.reducedMotion) el.classList.add('reveal');
          if (b.mine[r][c]) {
            el.classList.add('mine');
            if (hit[0] === r && hit[1] === c) el.classList.add('hit');
            el.textContent = '✹';
            label = 'mine';
          } else if (b.count[r][c] > 0) {
            el.classList.add('n' + b.count[r][c]);
            el.textContent = b.count[r][c];
            label = String(b.count[r][c]);
          } else {
            label = 'empty';
          }
        } else if (b.flag[r][c]) {
          el.classList.add('flag');
          el.textContent = '⚑';
          label = 'flag';
        }
        el.tabIndex = focus ? 0 : -1;
        el.setAttribute('aria-label', `Row ${r + 1}, column ${c + 1}: ${label}`);
      }
    }
    const left = Minesweeper.remaining(state);
    els.mines.textContent = left;
    els.minesStat.classList.toggle('over', left < 0);
    els.name.textContent = mode === 'daily' ? `Daily #${Gamebox.dayNumber(state.key)}` : levelLabel(state.level).split(' · ')[0];
    renderBest();
    els.flagMode.setAttribute('aria-pressed', String(flagging));
    els.flagMode.disabled = over();
  }

  // ---------- pointer input

  function cellAt(target) {
    const el = target.closest('.cell');
    return el ? [Number(el.dataset.r), Number(el.dataset.c)] : null;
  }

  function endPress() {
    clearTimeout(pressTimer);
    if (pressEl) pressEl.classList.remove('pressing');
    pressEl = null;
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

  // Touch: a long press toggles the flag; the cell shows a filling ring meanwhile.
  els.board.addEventListener('pointerdown', (e) => {
    longPressed = false;
    const cell = cellAt(e.target);
    if (!cell || e.pointerType === 'mouse' || over()) return;
    const [r, c] = cell;
    if (state.board.open[r][c]) return;
    endPress();
    pressEl = cellEls[r][c];
    pressEl.style.setProperty('--press-ms', `${LONG_PRESS_MS}ms`);
    pressEl.classList.add('pressing');
    pressTimer = setTimeout(() => {
      longPressed = true;
      endPress();
      act(Minesweeper.flag, r, c);
    }, LONG_PRESS_MS);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
    els.board.addEventListener(type, endPress);
  }

  // ---------- keyboard

  function focusCell(r, c) {
    const { rows, cols } = state.board;
    r = Math.max(0, Math.min(rows - 1, r));
    c = Math.max(0, Math.min(cols - 1, c));
    for (const row of cellEls) for (const el of row) el.tabIndex = -1;
    cellEls[r][c].tabIndex = 0;
    cellEls[r][c].focus();
    cursor = [r, c];
  }

  els.board.addEventListener('focusin', (e) => {
    const cell = cellAt(e.target);
    if (cell) cursor = cell;
  });

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e)) return;
    const key = e.key.toLowerCase();
    const onBoard = !!cellAt(e.target);
    const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (arrows[e.key] && (onBoard || e.target === document.body)) {
      e.preventDefault();
      const [dr, dc] = arrows[e.key];
      if (!cursor || !onBoard) focusCell(cursor ? cursor[0] : 0, cursor ? cursor[1] : 0);
      else focusCell(cursor[0] + dr, cursor[1] + dc);
    } else if ((e.key === ' ' || e.key === 'Enter') && onBoard) {
      // Open (or chord) even in flag mode; F is the flag key.
      e.preventDefault();
      const [r, c] = cellAt(e.target);
      if (state.board.open[r][c]) act(Minesweeper.chord, r, c);
      else act(Minesweeper.open, r, c);
    } else if (key === 'f' && onBoard) {
      act(Minesweeper.flag, ...cellAt(e.target));
    } else if (key === 'n' && mode === 'practice') {
      requestNewGame();
    }
  });

  // ---------- wiring

  els.newGame.addEventListener('click', requestNewGame);
  els.level.addEventListener('change', changeLevel);
  els.flagMode.addEventListener('click', () => {
    flagging = !flagging;
    render();
  });
  els.tabs.forEach((t) => t.addEventListener('click', () => { if (t.dataset.mode !== mode) setMode(t.dataset.mode); }));
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { save(); return; }
    // Midnight rollover: a finished or untouched daily moves on to today's.
    if (mode === 'daily' && state && state.key !== Gamebox.today() && !started()) loadDaily();
  });

  const savedLevel = store.get('level');
  if (savedLevel && LEVELS[savedLevel]) els.level.value = savedLevel;
  const urlMode = Gamebox.param('mode');
  setMode(urlMode === 'daily' || urlMode === 'practice' ? urlMode : store.get('mode') === 'practice' ? 'practice' : 'daily');
})();
