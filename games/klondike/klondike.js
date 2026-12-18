/* Klondike — classic patience.
 *
 * Rules:
 * - 28 cards are dealt to 7 tableau piles (1 to 7 cards, the top one face up); the rest form the stock.
 * - Clicking the stock turns 1 or 3 cards onto the waste. An empty stock is refilled from the waste, as often as you like.
 * - Tableau piles build down in alternating colours. Any face-up run can move as a unit. Only a King (or a run
 *   starting with a King) can fill an empty pile. A face-down card left on top is turned over.
 * - Foundations build up by suit from Ace to King. Their top card may come back to the tableau.
 * - The game is won when all 52 cards are on the foundations.
 *
 * The rules live in `Klondike` (pure functions, no DOM) so they can be tested.
 * Piles are named 's' (stock), 'w' (waste), 'f0'–'f3' (foundations) and 't0'–'t6' (tableau).
 * An action is { type: 'draw' }, { type: 'recycle' } or { type: 'move', from, n, to } (n cards off the top of `from`).
 */
(function () {
  'use strict';

  // The shared helpers (seeded rng, daily seeds): a global in the browser, a module in Node tests.
  const Gamebox = (typeof window !== 'undefined' && window.Gamebox) ||
    (typeof require === 'function' ? require('../shared/gamebox.js') : null);

  const SUITS = ['S', 'H', 'C', 'D'];
  const SUIT_SYMBOL = { S: '♠', H: '♥', C: '♣', D: '♦' };
  const RANK_NAME = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };
  const RED = { H: true, D: true };
  const TABLEAU = ['t0', 't1', 't2', 't3', 't4', 't5', 't6'];
  const FOUNDATIONS = ['f0', 'f1', 'f2', 'f3'];

  const isRed = (c) => !!RED[c.s];

  const Klondike = {
    SUITS,
    SUIT_SYMBOL,
    TABLEAU,
    FOUNDATIONS,

    id(card) {
      return card.s + card.r;
    },

    rankLabel(card) {
      return RANK_NAME[card.r] || String(card.r);
    },

    label(card) {
      return Klondike.rankLabel(card) + SUIT_SYMBOL[card.s];
    },

    isRed,

    deck() {
      const cards = [];
      for (const s of SUITS) for (let r = 1; r <= 13; r++) cards.push({ s, r, up: false });
      return cards;
    },

    /** Spoken name of a card, for screen readers: "7 of hearts". */
    cardName(card) {
      const names = { 1: 'Ace', 11: 'Jack', 12: 'Queen', 13: 'King' };
      const suits = { S: 'spades', H: 'hearts', C: 'clubs', D: 'diamonds' };
      return `${names[card.r] || card.r} of ${suits[card.s]}`;
    },

    shuffle(arr, rng = Math.random) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    },

    /** A new game. `seed` is a number (replayable deal) or a random function. */
    deal(seed, draw = 1) {
      const rng = typeof seed === 'function' ? seed : Gamebox.rng(seed == null ? Date.now() : seed);
      const cards = Klondike.shuffle(Klondike.deck(), rng);
      const tab = [[], [], [], [], [], [], []];
      for (let row = 0; row < 7; row++) {
        for (let col = row; col < 7; col++) {
          const card = cards.pop();
          card.up = col === row;
          tab[col].push(card);
        }
      }
      return {
        draw: draw === 3 ? 3 : 1,
        moves: 0,
        stock: cards,           // the last card is the top of the stock
        waste: [],
        found: [[], [], [], []],
        tab,
      };
    },

    clone(st) {
      const copy = (pile) => pile.map((c) => ({ ...c }));
      return {
        ...st,
        stock: copy(st.stock),
        waste: copy(st.waste),
        found: st.found.map(copy),
        tab: st.tab.map(copy),
      };
    },

    /** The array for a pile name. */
    pile(st, name) {
      if (name === 's') return st.stock;
      if (name === 'w') return st.waste;
      if (name[0] === 'f') return st.found[+name.slice(1)];
      if (name[0] === 't') return st.tab[+name.slice(1)];
      return undefined;
    },

    top(pile) {
      return pile.length ? pile[pile.length - 1] : null;
    },

    /** Can `card` go on top of the tableau card `onto` (null for an empty pile)? */
    canStack(card, onto) {
      if (!onto) return card.r === 13;
      return onto.up && isRed(card) !== isRed(onto) && card.r === onto.r - 1;
    },

    /** Can `card` go on the foundation pile `pile`? */
    canFound(card, pile) {
      const t = Klondike.top(pile);
      if (!t) return card.r === 1;
      return t.s === card.s && card.r === t.r + 1;
    },

    /** Can the top `n` cards of pile `from` be picked up together? */
    canPick(st, from, n) {
      const pile = Klondike.pile(st, from);
      if (!pile || !(n >= 1) || n > pile.length || from === 's') return false;
      if (from[0] !== 't' && n !== 1) return false;
      const run = pile.slice(pile.length - n);
      if (!run.every((c) => c.up)) return false;
      for (let i = 1; i < run.length; i++) {
        if (!Klondike.canStack(run[i], run[i - 1])) return false;
      }
      return true;
    },

    canMove(st, from, n, to) {
      if (from === to || !Klondike.canPick(st, from, n)) return false;
      const dest = Klondike.pile(st, to);
      if (!dest || to === 's' || to === 'w') return false;
      const src = Klondike.pile(st, from);
      const card = src[src.length - n];
      if (to[0] === 'f') return n === 1 && Klondike.canFound(card, dest);
      return Klondike.canStack(card, Klondike.top(dest));
    },

    canDraw(st) {
      return st.stock.length > 0;
    },

    canRecycle(st) {
      return st.stock.length === 0 && st.waste.length > 0;
    },

    isLegal(st, action) {
      if (!action) return false;
      if (action.type === 'draw') return Klondike.canDraw(st);
      if (action.type === 'recycle') return Klondike.canRecycle(st);
      if (action.type === 'move') return Klondike.canMove(st, action.from, action.n, action.to);
      return false;
    },

    /** The state after `action`, or null if it is not allowed. Never changes `st`. */
    apply(st, action) {
      if (!Klondike.isLegal(st, action)) return null;
      const next = Klondike.clone(st);
      next.moves = st.moves + 1;
      if (action.type === 'draw') {
        const k = Math.min(st.draw, next.stock.length);
        for (let i = 0; i < k; i++) {
          const c = next.stock.pop();
          c.up = true;
          next.waste.push(c);
        }
      } else if (action.type === 'recycle') {
        next.stock = next.waste.reverse().map((c) => ({ ...c, up: false }));
        next.waste = [];
      } else {
        const src = Klondike.pile(next, action.from);
        const run = src.splice(src.length - action.n, action.n);
        Klondike.pile(next, action.to).push(...run);
        // Turn over a face-down card left on top of a tableau pile.
        const t = Klondike.top(src);
        if (action.from[0] === 't' && t && !t.up) t.up = true;
      }
      return next;
    },

    /** Where to find a card: { pile, index }, or null. */
    locate(st, id) {
      for (const name of ['s', 'w', ...FOUNDATIONS, ...TABLEAU]) {
        const i = Klondike.pile(st, name).findIndex((c) => Klondike.id(c) === id);
        if (i >= 0) return { pile: name, index: i };
      }
      return null;
    },

    /** Every legal card move (draws and recycles are not included). */
    legalMoves(st) {
      const moves = [];
      const sources = ['w', ...FOUNDATIONS, ...TABLEAU];
      for (const from of sources) {
        const pile = Klondike.pile(st, from);
        const maxN = from[0] === 't' ? pile.length : Math.min(1, pile.length);
        for (let n = 1; n <= maxN; n++) {
          if (!Klondike.canPick(st, from, n)) break;
          for (const to of [...FOUNDATIONS, ...TABLEAU]) {
            if (Klondike.canMove(st, from, n, to)) moves.push({ type: 'move', from, n, to });
          }
        }
      }
      return moves;
    },

    /** Moving a run that already fills an empty pile to another empty pile changes nothing. */
    isPointless(st, move) {
      const src = Klondike.pile(st, move.from);
      return move.from[0] === 't' && move.to[0] === 't' && move.n === src.length && Klondike.pile(st, move.to).length === 0;
    },

    /**
     * Best place for the top `n` cards of `from`, for a click: a foundation first, then a tableau pile
     * (one with cards before an empty one). Returns a move, or null if they cannot go anywhere useful.
     */
    bestMove(st, from, n) {
      if (!Klondike.canPick(st, from, n)) return null;
      if (n === 1 && from[0] !== 'f') {
        for (const to of FOUNDATIONS) {
          if (Klondike.canMove(st, from, 1, to)) return { type: 'move', from, n: 1, to };
        }
      }
      const start = from[0] === 't' ? +from.slice(1) + 1 : 0;
      let empty = null;
      for (let k = 0; k < 7; k++) {
        const to = TABLEAU[(start + k) % 7];
        if (!Klondike.canMove(st, from, n, to)) continue;
        const move = { type: 'move', from, n, to };
        if (Klondike.isPointless(st, move)) continue;
        if (Klondike.pile(st, to).length) return move;
        if (!empty) empty = move;
      }
      return empty;
    },

    /**
     * A good next action, for the Hint button and the computer player in the tests:
     * 1. a card to a foundation, 2. a tableau run that turns over a face-down card or empties a pile for a King,
     * 3. the waste card onto the tableau, 4. a run move that lets the card under it go to a foundation,
     * 5. drawing or recycling the stock. Returns null when nothing is left to do.
     */
    hint(st) {
      const moves = Klondike.legalMoves(st).filter((m) => m.from[0] !== 'f' && !Klondike.isPointless(st, m));
      const toFound = moves.filter((m) => m.to[0] === 'f');
      if (toFound.length) {
        // The lowest card first, so it never blocks anything.
        const rank = (m) => Klondike.top(Klondike.pile(st, m.from)).r;
        return toFound.sort((a, b) => rank(a) - rank(b))[0];
      }
      const below = (m) => {
        const src = Klondike.pile(st, m.from);
        return src[src.length - m.n - 1] || null;
      };
      const kingWaiting = () => st.waste.some((c) => c.r === 13) || st.stock.some((c) => c.r === 13) ||
        st.tab.some((p) => p.findIndex((c) => c.up && c.r === 13) > 0);
      const tabMoves = moves.filter((m) => m.from[0] === 't' && m.to[0] === 't');
      const reveal = tabMoves
        .filter((m) => { const b = below(m); return b ? !b.up : kingWaiting(); })
        .sort((a, b) => Klondike.pile(st, b.from).length - Klondike.pile(st, a.from).length);
      if (reveal.length) return reveal[0];
      const fromWaste = moves.find((m) => m.from === 'w');
      if (fromWaste) return fromWaste;
      const freeing = tabMoves.find((m) => {
        const b = below(m);
        return b && b.up && FOUNDATIONS.some((f) => Klondike.canFound(b, Klondike.pile(st, f)));
      });
      if (freeing) return freeing;
      if (Klondike.canDraw(st)) return { type: 'draw' };
      if (Klondike.canRecycle(st)) return { type: 'recycle' };
      return null;
    },

    isWon(st) {
      return st.found.every((p) => p.length === 13);
    },

    /** Nothing is hidden any more, so every card can simply be played to the foundations. */
    canAutoComplete(st) {
      return st.stock.length === 0 && st.waste.length === 0 && st.tab.every((p) => p.every((c) => c.up)) &&
        !Klondike.isWon(st);
    },

    /** The next foundation move while auto-completing: the lowest playable card. */
    autoStep(st) {
      let best = null;
      for (const from of TABLEAU) {
        const card = Klondike.top(Klondike.pile(st, from));
        if (!card || (best && card.r >= best.r)) continue;
        const to = FOUNDATIONS.find((f) => Klondike.canFound(card, Klondike.pile(st, f)));
        if (to) best = { r: card.r, move: { type: 'move', from, n: 1, to } };
      }
      return best ? best.move : null;
    },

    /**
     * True when the game is at a dead end: the hint would only ever draw or recycle. A full pass
     * through the stock is simulated; if no card move turns up on any waste card, nothing can change.
     */
    isStuck(st) {
      if (Klondike.isWon(st)) return false;
      let s = st;
      const passes = 2 * (st.stock.length + st.waste.length) + 4; // more than one full cycle
      for (let i = 0; i < passes; i++) {
        const h = Klondike.hint(s);
        if (!h) return true;
        if (h.type === 'move') return false;
        s = Klondike.apply(s, h);
      }
      return true;
    },

    /**
     * Can `card` go up to a foundation without ever being missed on the tableau? True for Aces and
     * Twos, and when both foundations of the other colour are at most one rank below it.
     */
    isSafeToFound(st, card) {
      if (card.r <= 2) return true;
      const others = st.found.filter((p) => p.length && isRed(p[0]) !== isRed(card)).map((p) => p.length);
      return others.length === 2 && Math.min(...others) >= card.r - 1;
    },

    /** The next foundation move that is safe to make automatically (double-click), or null. */
    safeStep(st) {
      for (const from of ['w', ...TABLEAU]) {
        const card = Klondike.top(Klondike.pile(st, from));
        if (!card || !card.up || !Klondike.isSafeToFound(st, card)) continue;
        const to = FOUNDATIONS.find((f) => Klondike.canFound(card, Klondike.pile(st, f)));
        if (to) return { type: 'move', from, n: 1, to };
      }
      return null;
    },

    /**
     * A compact copy of a state for saving: every card is two characters (rank, then suit in
     * upper case when face up, lower case when face down).
     */
    encode(st) {
      const RANKS = 'A23456789TJQK';
      const pileCode = (p) => p.map((c) => RANKS[c.r - 1] + (c.up ? c.s : c.s.toLowerCase())).join('');
      return { d: st.draw, m: st.moves, p: [st.stock, st.waste, ...st.found, ...st.tab].map(pileCode) };
    },

    decode(code) {
      const RANKS = 'A23456789TJQK';
      const pile = (str) => {
        const out = [];
        for (let i = 0; i < str.length; i += 2) {
          out.push({ s: str[i + 1].toUpperCase(), r: RANKS.indexOf(str[i]) + 1, up: str[i + 1] === str[i + 1].toUpperCase() });
        }
        return out;
      };
      const p = code.p.map(pile);
      return { draw: code.d === 3 ? 3 : 1, moves: code.m || 0, stock: p[0], waste: p[1], found: p.slice(2, 6), tab: p.slice(6, 13) };
    },

    /**
     * Search for a win in Draw 1, up to `budget` positions. With Draw 1 and unlimited turns of the
     * stock, every stock or waste card can be brought to the top of the waste, so the solver treats
     * them as one free set; and once no tableau card is face down the game can always be finished.
     * Deterministic (no clock), so every player's browser picks the same daily deal.
     * Returns { won, nodes }: won false only means "not found within the budget".
     */
    solve(st, budget = 3000) {
      const code = (c) => SUITS.indexOf(c.s) * 13 + c.r - 1;
      const suitOf = (x) => (x / 13) | 0;
      const rank = (x) => (x % 13) + 1;
      const red = (x) => !!RED[SUITS[suitOf(x)]];
      const found = [0, 0, 0, 0]; // rank on each suit's foundation
      st.found.forEach((p) => { if (p.length) found[SUITS.indexOf(p[0].s)] = p.length; });
      const tab = st.tab.map((p) => ({ down: p.filter((c) => !c.up).map(code), up: p.filter((c) => c.up).map(code) }));
      const talon = new Set([...st.stock, ...st.waste].map(code));
      const seen = new Set();
      let nodes = 0;
      const stacks = (x, onto) => red(x) !== red(onto) && rank(x) === rank(onto) - 1;
      const fits = (x) => found[suitOf(x)] === rank(x) - 1;
      const safe = (x) => {
        if (rank(x) <= 2) return true;
        return found.every((f, i) => !!RED[SUITS[i]] === red(x) || f >= rank(x) - 1);
      };
      const key = () => found.join(',') + '|' + tab.map((t) => t.down.length + ':' + t.up.join('.')).sort().join('|');
      const flip = (t) => {
        if (t.up.length || !t.down.length) return false;
        t.up.push(t.down.pop());
        return true;
      };
      // Each change returns a function that takes it back, so the search needs no copies.
      const toFound = (t, x) => {
        t.up.pop();
        found[suitOf(x)]++;
        const f = flip(t);
        return () => { if (f) t.down.push(t.up.pop()); found[suitOf(x)]--; t.up.push(x); };
      };
      const fromTalon = (x) => {
        talon.delete(x);
        found[suitOf(x)]++;
        return () => { found[suitOf(x)]--; talon.add(x); };
      };
      function autoplay() {
        const undo = [];
        for (let again = true; again;) {
          again = false;
          for (const t of tab) {
            const x = t.up[t.up.length - 1];
            if (x != null && fits(x) && safe(x)) { undo.push(toFound(t, x)); again = true; }
          }
          for (const x of [...talon]) {
            if (fits(x) && safe(x)) { undo.push(fromTalon(x)); again = true; }
          }
        }
        return () => { for (let i = undo.length - 1; i >= 0; i--) undo[i](); };
      }
      function moves() {
        const out = [];
        tab.forEach((t, i) => {
          const x = t.up[t.up.length - 1];
          if (x != null && fits(x)) out.push({ k: 'tf', i, pri: 0 });
          for (let j = 0; j < t.up.length; j++) {
            const head = t.up[j];
            const whole = j === 0;
            // Only runs that turn a card, empty a pile, or free the card below for a foundation.
            if (!whole && !fits(t.up[j - 1])) continue;
            tab.forEach((d, k) => {
              if (k === i) return;
              const top = d.up[d.up.length - 1];
              if (top == null) {
                if (d.down.length || rank(head) !== 13 || (whole && !t.down.length)) return;
              } else if (!stacks(head, top)) return;
              out.push({ k: 'tt', i, j, d: k, pri: whole ? 1 - t.down.length / 100 : 4 });
            });
          }
        });
        for (const x of talon) {
          if (fits(x)) out.push({ k: 'sf', x, pri: 2 });
          tab.forEach((d, k) => {
            const top = d.up[d.up.length - 1];
            if (top == null ? !d.down.length && rank(x) === 13 : stacks(x, top)) out.push({ k: 'st', x, d: k, pri: 3 });
          });
        }
        return out.sort((a, b) => a.pri - b.pri);
      }
      function doMove(m) {
        if (m.k === 'tf') return toFound(tab[m.i], tab[m.i].up[tab[m.i].up.length - 1]);
        if (m.k === 'sf') return fromTalon(m.x);
        const d = tab[m.d];
        if (m.k === 'st') {
          talon.delete(m.x);
          d.up.push(m.x);
          return () => { d.up.pop(); talon.add(m.x); };
        }
        const t = tab[m.i];
        const run = t.up.splice(m.j);
        d.up.push(...run);
        const f = flip(t);
        return () => { if (f) t.down.push(t.up.pop()); d.up.splice(d.up.length - run.length); t.up.push(...run); };
      }
      // true: won; false: no win below here; null: out of budget.
      function search() {
        if (++nodes > budget) return null;
        const back = autoplay();
        let res = false;
        if (tab.every((t) => t.down.length === 0)) res = true;
        else {
          const k = key();
          if (!seen.has(k)) {
            seen.add(k);
            for (const m of moves()) {
              const undo = doMove(m);
              const r = search();
              undo();
              if (r !== false) { res = r; break; }
            }
          }
        }
        back();
        return res;
      }
      tab.forEach(flip);
      return { won: search() === true, nodes };
    },

    /**
     * Today's daily deal (always Draw 1): the first seed variant the solver can win, so the daily is
     * never hopeless. Falls back to the first variant if none is found. Same for everyone on a date.
     */
    dailyDeal(dateKey, tries = 12) {
      let first = null;
      for (let v = 0; v < tries; v++) {
        const seed = Gamebox.dailySeed('klondike', dateKey, 'v' + v);
        const st = Klondike.deal(seed, 1);
        if (!first) first = { st, seed, variant: v, solvable: false };
        if (Klondike.solve(st).won) return { st, seed, variant: v, solvable: true };
      }
      return first;
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Klondike;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const store = Gamebox.init({
    id: 'klondike',
    title: 'Klondike',
    metric: { label: 'Best time', better: 'low', format: Gamebox.formatTime },
    modes: { draw1: 'Draw 1', draw3: 'Draw 3', daily: 'Daily' },
    daily: true,
    onReset: () => renderInfo(),
  });

  // Old keys from before Gamebox: the draw setting, and a best time per draw mode (folded into stats).
  store.migrate('klondike-draw', 'draw', (raw) => (raw === '3' ? 3 : 1));
  for (const n of [1, 3]) {
    const raw = Gamebox.readRaw(`klondike-best-draw${n}`);
    if (raw == null) continue;
    const v = parseInt(raw, 10);
    if (Number.isFinite(v)) {
      const stats = store.get('stats') || Gamebox.emptyStats();
      const m = Object.assign({ played: 0, won: 0, streak: 0, maxStreak: 0, best: null, total: 0, last: null }, stats.modes[`draw${n}`]);
      if (m.best == null || v < m.best) m.best = v;
      stats.modes[`draw${n}`] = m;
      store.set('stats', stats);
    }
    Gamebox.removeRaw(`klondike-best-draw${n}`);
  }

  const $ = (id) => document.getElementById(id);
  const els = {
    table: $('table'),
    tabs: [...document.querySelectorAll('.tab[data-mode]')],
    newGame: $('new-game'),
    draw: $('draw'),
    drawLabel: $('draw-label'),
    undo: $('undo'),
    hint: $('hint'),
    auto: $('auto'),
    modeName: $('mode-name'),
    moves: $('moves'),
    time: $('time'),
    best: $('best'),
    bestStat: $('best-stat'),
    status: $('status'),
    result: $('result'),
  };

  const SLIDE = 240;       // card slide in ms; matches the CSS transition
  const AUTO_STEP = 95;    // time between cards while auto-completing
  const HISTORY_KEPT = 300; // undo steps saved for a reload

  const reducedMotion = () => Gamebox.reducedMotion;

  let mode = 'free';      // 'free' or 'daily'
  let dailyKey = null;    // date of the daily deal on the table
  let st = null;          // game state (see Klondike.deal)
  let history = [];       // earlier states, for undo
  let won = false;
  let over = false;       // the game has ended (won, or the daily given up); the table is read-only
  let hinted = false;     // a hint was used: no best time from this game
  let stuck = false;      // the "No moves left" card is showing
  let autoTimer = null;
  let finale = null;      // the running finishing animation
  let drag = null;        // a press or drag in progress
  let hintTimer = null;
  let geo = null;         // card size and pile positions
  let hideResult = () => { els.result.hidden = true; };
  let lastTap = null;     // for double-tap detection

  // Keyboard play: a cursor on a pile (and a card within a tableau pile), and cards picked up.
  let cursor = { pile: 't0', index: null };
  let held = null;        // { from, n }

  const cardEls = new Map();  // card id -> element
  const slotEls = {};         // pile name -> outline element

  const clock = Gamebox.timer((secs) => { els.time.textContent = Gamebox.formatTime(secs); });

  const modeId = () => (mode === 'daily' ? 'daily' : `draw${st ? st.draw : 1}`);
  const saveName = () => (mode === 'daily' ? 'game-daily' : 'game-free');
  const started = () => !!st && !over && (st.moves > 0 || history.length > 0);

  // ---------- saving

  function saveGame() {
    if (!st) return;
    store.set(saveName(), {
      st: Klondike.encode(st),
      h: history.slice(-HISTORY_KEPT).map(Klondike.encode),
      t: Math.floor(clock.seconds()),
      hinted,
      over,
      won,
      date: mode === 'daily' ? dailyKey : null,
    });
  }

  function restore(saved) {
    try {
      st = Klondike.decode(saved.st);
      history = (saved.h || []).map(Klondike.decode);
    } catch (_) {
      return false;
    }
    hinted = !!saved.hinted;
    over = !!saved.over;
    won = !!saved.won;
    clock.reset(saved.t || 0);
    return true;
  }

  // ---------- elements

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function makeCard(card) {
    const c = el('div', 'card' + (Klondike.isRed(card) ? ' red' : ''));
    const corner = el('span', 'corner');
    corner.append(el('span', 'rank', Klondike.rankLabel(card)), el('span', 'suit', Klondike.SUIT_SYMBOL[card.s]));
    c.append(corner, el('span', 'pip', Klondike.SUIT_SYMBOL[card.s]));
    c.dataset.id = Klondike.id(card);
    c.setAttribute('role', 'button');
    c.tabIndex = -1;
    return c;
  }

  function build() {
    for (const name of ['s', ...Klondike.FOUNDATIONS, ...Klondike.TABLEAU]) {
      const s = el('div', 'slot' + (name === 's' ? ' stock' : ''), name[0] === 'f' ? 'A' : '');
      s.dataset.pile = name;
      s.setAttribute('role', 'button');
      s.tabIndex = -1;
      slotEls[name] = s;
      els.table.append(s);
    }
    for (const card of Klondike.deck()) {
      const c = makeCard(card);
      cardEls.set(c.dataset.id, c);
      els.table.append(c);
    }
  }

  // ---------- layout

  /** Card size and pile positions from the table width and the window height. */
  function measure() {
    const w = els.table.clientWidth;
    const narrow = w < 520;
    const pad = narrow ? 8 : Math.round(Math.min(20, Math.max(12, w * 0.025)));
    const inner = w - 2 * pad;
    const gap = narrow ? 4 : Math.round(Math.min(16, Math.max(6, inner * 0.02)));
    const cw = Math.floor((inner - 6 * gap) / 7);
    const ch = Math.round(cw * 1.4);
    const top = pad + 2;
    const tabY = top + ch + Math.max(10, Math.round(gap * 1.6));
    // Room down to the bottom of the window (with the page scrolled to the top).
    const tableTop = els.table.getBoundingClientRect().top + window.scrollY;
    const avail = Math.max(ch * 2.2, window.innerHeight - tableTop - tabY - pad - 12);
    return {
      pad, gap, cw, ch, top, tabY, avail,
      colX: (i) => pad + i * (cw + gap),
      fanDown: Math.round(ch * (narrow ? 0.1 : 0.11)),
      fanUp: Math.round(ch * (narrow ? 0.27 : 0.25)),
      // Wide enough to show rank and suit (stacked) of the covered Draw 3 cards, even "10".
      wasteFan: Math.round(cw * (narrow ? 0.4 : 0.3)),
    };
  }

  /** Vertical offsets of a tableau pile's cards, squeezed so the pile fits in the window. */
  function fanOffsets(pile) {
    const downs = pile.filter((c) => !c.up).length;
    const ups = pile.length - downs;
    let fd = geo.fanDown;
    let fu = geo.fanUp;
    const spread = downs * fd + Math.max(0, ups - 1) * fu;
    const room = geo.avail - geo.ch;
    if (spread > room && spread > 0) {
      const k = room / spread;
      fd *= k;
      fu *= k;
    }
    const ys = [];
    let y = 0;
    pile.forEach((c) => {
      ys.push(Math.round(y));
      y += c.up ? fu : fd;
    });
    return ys;
  }

  /** Where every card goes: id -> { x, y, z, up, under, fan }. */
  function placeCards() {
    const pos = new Map();
    // `under`: hidden under the same place's top cards, so its shadow would only darken the stack.
    const put = (card, x, y, z, under = false, fan = false) => pos.set(Klondike.id(card), { x, y, z, up: card.up, under, fan });
    st.stock.forEach((c, i) => put(c, geo.colX(0), geo.top, i + 1, i < st.stock.length - 2));
    const shown = st.draw === 3 ? 3 : 1;
    st.waste.forEach((c, i) => {
      const k = Math.max(0, i - (st.waste.length - shown));
      // Covered cards of a Draw 3 fan show their corner as a column: rank over suit.
      const fan = shown === 3 && i >= st.waste.length - shown && i < st.waste.length - 1;
      put(c, geo.colX(1) + k * geo.wasteFan, geo.top, i + 1, i < st.waste.length - shown - 1, fan);
    });
    st.found.forEach((p, f) => p.forEach((c, i) => put(c, geo.colX(3 + f), geo.top, i + 1, i < p.length - 2)));
    let bottom = 0;
    st.tab.forEach((p, t) => {
      const ys = fanOffsets(p);
      p.forEach((c, i) => put(c, geo.colX(t), geo.tabY + ys[i], i + 1));
      if (p.length) bottom = Math.max(bottom, ys[ys.length - 1] + geo.ch);
    });
    return { pos, bottom };
  }

  function setTransform(e, x, y) {
    e.style.transform = `translate(${x}px, ${y}px)`;
  }

  /**
   * Put every card in place. Cards that change place slide there (CSS transition) and stay on top
   * while they travel. opts.instant: jump; opts.delay(id): per-card start delay; opts.raise: ids to keep on top.
   */
  function render(opts = {}) {
    geo = measure();
    const t = els.table;
    t.style.setProperty('--cw', geo.cw + 'px');
    t.style.setProperty('--ch', geo.ch + 'px');

    const { pos, bottom } = placeCards();
    // Room for a few more face-up cards than the deal, not for the longest possible pile:
    // the table grows when a pile gets long, so the felt is not half empty at the start.
    const tall = Math.max(bottom + geo.fanUp, Math.min(geo.avail, geo.ch + 6 * geo.fanDown + 2 * geo.fanUp), geo.ch * 2.2);
    t.style.height = Math.ceil(geo.tabY + tall + geo.pad) + 'px';

    for (const name in slotEls) {
      const s = slotEls[name];
      if (name === 's') setTransform(s, geo.colX(0), geo.top);
      else if (name[0] === 'f') setTransform(s, geo.colX(3 + +name.slice(1)), geo.top);
      else setTransform(s, geo.colX(+name.slice(1)), geo.tabY);
    }
    const stockSlot = slotEls.s;
    stockSlot.textContent = st.stock.length === 0 && st.waste.length ? '↻' : '';
    stockSlot.classList.toggle('empty-stock', st.stock.length === 0 && st.waste.length > 0);
    stockSlot.classList.toggle('done', st.stock.length === 0 && st.waste.length === 0);
    stockSlot.title = st.stock.length ? 'Draw' : st.waste.length ? 'Turn the waste over' : '';

    const now = performance.now();
    const instant = opts.instant || reducedMotion();
    for (const [id, p] of pos) {
      const e = cardEls.get(id);
      e.classList.toggle('down', !p.up);
      e.classList.toggle('up', p.up);
      e.classList.toggle('under', p.under);
      e.classList.toggle('fan', p.fan);
      e.classList.toggle('stock-card', !p.up && st.stock.length > 0 && id === Klondike.id(st.stock[st.stock.length - 1]));
      const moved = e._x !== p.x || e._y !== p.y;
      const delay = opts.delay ? opts.delay(id) : 0;
      if (instant) {
        e.style.transition = 'none';
        e._raisedUntil = 0;
      } else {
        e.style.transition = '';
        e.style.transitionDelay = delay ? delay + 'ms' : '';
        if ((moved && e._x != null) || (opts.raise && opts.raise.includes(id))) e._raisedUntil = now + delay + SLIDE + 30;
      }
      e._x = p.x;
      e._y = p.y;
      e._z = p.z;
      setTransform(e, p.x, p.y);
      const wait = (e._raisedUntil || 0) - now;
      e.style.zIndex = wait > 0 ? 1000 + p.z : p.z;
      clearTimeout(e._zt);
      if (wait > 0) e._zt = setTimeout(() => { e.style.zIndex = e._z; e.style.transitionDelay = ''; }, wait);
    }
    if (instant) {
      void t.offsetWidth; // apply the jump before turning transitions back on
      for (const e of cardEls.values()) e.style.transition = '';
    }
    renderLabels();
    renderInfo();
  }

  /** Screen reader names for cards and empty places, and the keyboard cursor. */
  function renderLabels() {
    for (const [id, e] of cardEls) {
      const loc = Klondike.locate(st, id);
      const card = Klondike.pile(st, loc.pile)[loc.index];
      let label = card.up ? Klondike.cardName(card) : 'Face-down card';
      if (loc.pile === 's') label = `Stock, ${st.stock.length} cards: draw`;
      else if (loc.pile === 'w') label += ', waste';
      else if (loc.pile[0] === 'f') label += ', foundation';
      e.setAttribute('aria-label', label);
    }
    slotEls.s.setAttribute('aria-label', st.waste.length ? 'Stock is empty: turn the waste over' : 'Stock is empty');
    Klondike.FOUNDATIONS.forEach((f, i) => slotEls[f].setAttribute('aria-label', `Foundation ${i + 1}, empty`));
    Klondike.TABLEAU.forEach((t, i) => slotEls[t].setAttribute('aria-label', `Pile ${i + 1}, empty`));
    const heldIds = held ? Klondike.pile(st, held.from).slice(-held.n).map(Klondike.id) : [];
    for (const [id, e] of cardEls) e.classList.toggle('held', heldIds.includes(id));
    placeCursor(false);
  }

  function renderInfo() {
    els.moves.textContent = String(st.moves);
    els.undo.disabled = history.length === 0 || over;
    els.hint.disabled = over;
    els.newGame.disabled = mode === 'daily' && over;
    els.auto.hidden = over || autoTimer !== null || !Klondike.canAutoComplete(st);
    els.modeName.hidden = mode !== 'daily';
    els.modeName.textContent = `Daily #${Gamebox.dayNumber(dailyKey || Gamebox.today())}`;
    const best = Gamebox.best(modeId());
    els.bestStat.hidden = best == null;
    if (best != null) els.best.textContent = Gamebox.formatTime(best);
    els.time.textContent = Gamebox.formatTime(clock.seconds());
  }

  // ---------- playing

  function setStatus(text) {
    els.status.textContent = text;
  }

  /** Make a move. Returns false (and changes nothing) if it is not allowed. */
  function act(action, opts = {}) {
    if (over) return false;
    const next = Klondike.apply(st, action);
    if (!next) return false;
    history.push(st);
    st = next;
    held = null;
    clock.start();
    clearHint();
    if (stuck) closeStuck();
    render(opts);
    Gamebox.sound(action.type === 'move' ? 'place' : 'deal');
    if (Klondike.isWon(st)) {
      win();
    } else {
      if (!autoTimer) setStatus(Klondike.canAutoComplete(st) ? 'Every card is face up: auto-complete is ready.' : '');
      if (!autoTimer && Klondike.isStuck(st)) showStuck();
    }
    saveGame();
    return true;
  }

  function undo() {
    if (over || finale || !history.length) return;
    stopAuto();
    st = history.pop();
    Gamebox.sound('tap');
    held = null;
    clearHint();
    if (stuck) closeStuck();
    setStatus('');
    render();
    saveGame();
  }

  function clickStock() {
    if (Klondike.canDraw(st)) act({ type: 'draw' });
    else if (Klondike.canRecycle(st)) act({ type: 'recycle' });
  }

  function shake(ids) {
    Gamebox.sound('error');
    for (const id of ids) {
      const e = cardEls.get(id);
      e.classList.remove('nope');
      void e.offsetWidth;
      e.classList.add('nope');
      setTimeout(() => e.classList.remove('nope'), 320);
    }
  }

  /** Play moves one after another with a short pause, e.g. auto-complete. `next(st)` gives the next move. */
  function runSteps(next) {
    if (autoTimer || over) return;
    setStatus('');
    const step = () => {
      const m = next(st);
      if (!m || !act(m)) stopAuto();
      if (won) stopAuto();
    };
    if (reducedMotion()) {
      while (!over && next(st) && act(next(st))) { /* all at once */ }
      return;
    }
    autoTimer = setInterval(step, AUTO_STEP);
    renderInfo();
    step();
  }

  function startAuto() {
    if (Klondike.canAutoComplete(st)) runSteps(Klondike.autoStep);
  }

  /** Double-click or double-tap: every card that can safely go up goes to its foundation. */
  function collectSafe() {
    if (over || finale) return;
    if (!Klondike.safeStep(st)) {
      setStatus('No card is safe to send up yet.');
      return;
    }
    runSteps(Klondike.safeStep);
  }

  function stopAuto() {
    if (!autoTimer) return;
    clearInterval(autoTimer);
    autoTimer = null;
    renderInfo();
    if (!over && Klondike.isStuck(st)) showStuck();
  }

  // ---------- hints

  function clearHint() {
    clearTimeout(hintTimer);
    hintTimer = null;
    els.table.querySelectorAll('.hint').forEach((e) => e.classList.remove('hint'));
  }

  function topEl(name) {
    const card = Klondike.top(Klondike.pile(st, name));
    return card ? cardEls.get(Klondike.id(card)) : slotEls[name];
  }

  function showHint() {
    if (over || finale) return;
    clearHint();
    if (Klondike.isStuck(st)) {
      showStuck();
      return;
    }
    const h = Klondike.hint(st);
    if (!h) return;
    hinted = true;
    saveGame();
    const marks = [];
    if (h.type === 'draw' || h.type === 'recycle') {
      marks.push(topEl('s'));
      setStatus(h.type === 'draw' ? 'Draw from the stock.' : 'Turn the waste over.');
    } else {
      const src = Klondike.pile(st, h.from);
      const run = src.slice(src.length - h.n);
      run.forEach((c) => marks.push(cardEls.get(Klondike.id(c))));
      marks.push(topEl(h.to));
      const dest = Klondike.top(Klondike.pile(st, h.to));
      const where = h.to[0] === 'f' ? 'to a foundation' : dest ? `onto ${Klondike.label(dest)}` : 'to the empty pile';
      setStatus(`Move ${Klondike.label(run[0])} ${where}.`);
    }
    marks.forEach((e) => e.classList.add('hint'));
    hintTimer = setTimeout(clearHint, 1800);
  }

  // ---------- dead end

  function showStuck() {
    if (stuck || over) return;
    stuck = true;
    clock.stop();
    Gamebox.sound('lose');
    setStatus('');
    const actions = [{ label: 'Undo', onClick: () => { closeStuck(); undo(); } }];
    if (mode === 'daily') {
      actions.push({ label: 'Restart', onClick: () => { closeStuck(); restartDaily(); } });
      actions.push({ label: 'Give up', primary: true, onClick: giveUpDaily });
    } else {
      actions.push({ label: 'New game', primary: true, onClick: () => { recordLoss(); dealNew(); } });
    }
    actions.push({ label: 'Keep looking', onClick: closeStuck });
    hideResult = Gamebox.showResult(els.result, {
      title: 'No moves left',
      tone: 'lose',
      lines: ['Turning the stock over again will not help.'],
      actions,
    });
  }

  function closeStuck() {
    stuck = false;
    hideResult();
    if (!over && started()) clock.start();
  }

  // ---------- pointer: tap to auto-move, drag to move, double-tap to send safe cards up

  function tablePoint(e) {
    const r = els.table.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  /** True if this tap is the second of a double tap. */
  function doubleTap(p) {
    const now = performance.now();
    const isDouble = lastTap && now - lastTap.t < 350 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 30;
    lastTap = isDouble ? null : { t: now, x: p.x, y: p.y };
    return isDouble;
  }

  function onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (over || finale || drag || stuck) return;
    if (e.target.closest('.result-card')) return;
    held = null;
    const cardEl = e.target.closest('.card');
    const slotEl = e.target.closest('.slot');
    if (!cardEl && slotEl && slotEl.dataset.pile === 's') {
      e.preventDefault();
      stopAuto();
      clickStock();
      return;
    }
    if (!cardEl) {
      if (doubleTap(tablePoint(e))) collectSafe();
      return;
    }
    const loc = Klondike.locate(st, cardEl.dataset.id);
    if (!loc) return;
    if (loc.pile === 's') {
      e.preventDefault();
      stopAuto();
      clickStock();
      return;
    }
    const pile = Klondike.pile(st, loc.pile);
    const n = pile.length - loc.index;
    if (!Klondike.canPick(st, loc.pile, n)) {
      if (pile[loc.index].up) shake([cardEl.dataset.id]);
      return;
    }
    e.preventDefault();
    stopAuto();
    const ids = pile.slice(loc.index).map(Klondike.id);
    const p = tablePoint(e);
    drag = {
      id: e.pointerId, from: loc.pile, n, ids, start: p, moved: false,
      origins: ids.map((id) => ({ x: cardEls.get(id)._x, y: cardEls.get(id)._y })),
    };
    try { els.table.setPointerCapture(e.pointerId); } catch (_) { /* fine without */ }
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const p = tablePoint(e);
    const dx = p.x - drag.start.x;
    const dy = p.y - drag.start.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 6) return;
      drag.moved = true;
      clearHint();
      drag.ids.forEach((id, k) => {
        const c = cardEls.get(id);
        c.classList.add('dragging');
        c.style.zIndex = 2000 + k;
      });
    }
    drag.dx = dx;
    drag.dy = dy;
    drag.ids.forEach((id, k) => setTransform(cardEls.get(id), drag.origins[k].x + dx, drag.origins[k].y + dy));
    markDrop(dropTarget(drag));
  }

  function markDrop(target) {
    els.table.querySelectorAll('.slot.drop').forEach((s) => s.classList.remove('drop'));
    if (target && !Klondike.pile(st, target).length) slotEls[target].classList.add('drop');
  }

  /** The legal pile under the dragged cards that they overlap most, or null. */
  function dropTarget(d) {
    const x = d.origins[0].x + d.dx;
    const y = d.origins[0].y + d.dy;
    const { cw, ch } = geo;
    let best = null;
    let bestArea = 0;
    for (const name of [...Klondike.FOUNDATIONS, ...Klondike.TABLEAU]) {
      if (name === d.from || !Klondike.canMove(st, d.from, d.n, name)) continue;
      let rx;
      let ry;
      let rh = ch;
      if (name[0] === 'f') {
        rx = geo.colX(3 + +name.slice(1));
        ry = geo.top;
      } else {
        const t = Klondike.top(Klondike.pile(st, name));
        rx = geo.colX(+name.slice(1));
        ry = geo.tabY;
        rh = (t ? cardEls.get(Klondike.id(t))._y - geo.tabY : 0) + ch;
      }
      const ox = Math.min(x + cw, rx + cw) - Math.max(x, rx);
      const oy = Math.min(y + ch, ry + rh) - Math.max(y, ry);
      const area = ox > 0 && oy > 0 ? ox * oy : 0;
      if (area > bestArea) {
        bestArea = area;
        best = name;
      }
    }
    return best;
  }

  function onPointerUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    markDrop(null);
    if (!d.moved) {
      if (e.type === 'pointerup' && doubleTap(d.start)) {
        collectSafe();
        return;
      }
      const m = Klondike.bestMove(st, d.from, d.n);
      if (!m || !act(m)) shake(d.ids);
      return;
    }
    lastTap = null;
    d.ids.forEach((id) => cardEls.get(id).classList.remove('dragging'));
    const to = e.type === 'pointerup' ? dropTarget(d) : null;
    // Dropped cards slide from where they were let go, on top of the others.
    if (!to || !act({ type: 'move', from: d.from, n: d.n, to }, { raise: d.ids })) render({ raise: d.ids });
  }

  // ---------- keyboard play

  // Piles in Tab order; the top row has a gap in column 2.
  const PILE_ORDER = ['s', 'w', ...Klondike.FOUNDATIONS, ...Klondike.TABLEAU];
  const TOP_ROW = ['s', 'w', null, 'f0', 'f1', 'f2', 'f3'];
  const column = (name) => (name[0] === 't' ? +name.slice(1) : TOP_ROW.indexOf(name));

  /** Index of the cursor's card in its pile (tableau only can point below the top). */
  function cursorIndex() {
    const pile = Klondike.pile(st, cursor.pile);
    if (cursor.pile[0] !== 't' || cursor.index == null) return pile.length - 1;
    const firstUp = pile.findIndex((c) => c.up);
    return Math.max(firstUp < 0 ? pile.length - 1 : firstUp, Math.min(cursor.index, pile.length - 1));
  }

  function cursorEl() {
    const pile = Klondike.pile(st, cursor.pile);
    const i = cursorIndex();
    return i >= 0 ? cardEls.get(Klondike.id(pile[i])) : slotEls[cursor.pile];
  }

  /** Roving tabindex: only the cursor's element is in the Tab order. Focus it if asked. */
  function placeCursor(focus) {
    const target = cursorEl();
    for (const e of [...cardEls.values(), ...Object.values(slotEls)]) {
      if (e !== target && e.tabIndex !== -1) e.tabIndex = -1;
    }
    target.tabIndex = 0;
    if (focus) target.focus({ preventScroll: false });
  }

  function moveCursor(pile, index = null) {
    cursor = { pile, index };
    placeCursor(true);
  }

  function onTableKey(e) {
    if (Gamebox.ignoreKey(e) || over || finale || stuck) return;
    if (!e.target.closest || !e.target.closest('.card, .slot')) return;
    const k = e.key;
    const col = column(cursor.pile);
    const top = cursor.pile[0] !== 't';
    if (k === 'ArrowLeft' || k === 'ArrowRight') {
      const dir = k === 'ArrowLeft' ? -1 : 1;
      if (top) {
        let c = col + dir;
        while (c >= 0 && c < 7 && !TOP_ROW[c]) c += dir;
        if (c >= 0 && c < 7) moveCursor(TOP_ROW[c]);
      } else if (col + dir >= 0 && col + dir < 7) {
        moveCursor(Klondike.TABLEAU[col + dir]);
      }
    } else if (k === 'ArrowDown') {
      if (top) moveCursor(Klondike.TABLEAU[col]);
      else {
        const pile = Klondike.pile(st, cursor.pile);
        moveCursor(cursor.pile, Math.min(pile.length - 1, cursorIndex() + 1));
      }
    } else if (k === 'ArrowUp') {
      if (top) return;
      const pile = Klondike.pile(st, cursor.pile);
      const firstUp = pile.findIndex((c) => c.up);
      const i = cursorIndex();
      if (!held && firstUp >= 0 && i > firstUp) moveCursor(cursor.pile, i - 1);
      else moveCursor(TOP_ROW[col] || 'w');
    } else if (k === 'Tab') {
      const i = PILE_ORDER.indexOf(cursor.pile) + (e.shiftKey ? -1 : 1);
      if (i < 0 || i >= PILE_ORDER.length) return; // let Tab leave the table
      moveCursor(PILE_ORDER[i]);
    } else if (k === 'Enter' || k === ' ') {
      keySelect();
    } else if (k === 'Escape') {
      if (!held) return;
      held = null;
      setStatus('');
      renderLabels();
    } else {
      return;
    }
    e.preventDefault();
  }

  /** Enter or Space: pick up the cards at the cursor, or put the held cards down here. */
  function keySelect() {
    stopAuto();
    if (held) {
      const h = held;
      held = null;
      const move = cursor.pile === h.from ? Klondike.bestMove(st, h.from, h.n) : { type: 'move', from: h.from, n: h.n, to: cursor.pile };
      const ids = Klondike.pile(st, h.from).slice(-h.n).map(Klondike.id);
      if (move && act(move)) {
        cursor = { pile: h.from, index: null };
        placeCursor(true);
      } else {
        shake(ids);
        setStatus('');
        renderLabels();
      }
      return;
    }
    if (cursor.pile === 's') {
      clickStock();
      placeCursor(true);
      return;
    }
    const pile = Klondike.pile(st, cursor.pile);
    const i = cursorIndex();
    if (i < 0) return;
    const n = pile.length - i;
    if (!Klondike.canPick(st, cursor.pile, n)) {
      shake([Klondike.id(pile[i])]);
      return;
    }
    held = { from: cursor.pile, n };
    setStatus(`Holding ${Klondike.cardName(pile[i])}${n > 1 ? ` and ${n - 1} more` : ''}. Choose a pile and press Enter; Enter here sends it to the best place, Escape puts it back.`);
    renderLabels();
  }

  // ---------- the finish

  function recordWin() {
    const secs = Math.max(1, Math.round(clock.seconds()));
    const daily = mode === 'daily';
    const text = `Klondike #${Gamebox.dayNumber(dailyKey || Gamebox.today())} 🃏 ${Gamebox.formatTime(secs)} · ${st.moves} moves`;
    const res = Gamebox.record({ mode: modeId(), won: true, value: secs, daily: daily ? dailyKey : null, text: daily ? text : null, noBest: hinted });
    return { secs, res, text };
  }

  function recordLoss() {
    if (!started()) return;
    Gamebox.record({ mode: modeId(), won: false, daily: mode === 'daily' ? dailyKey : null });
  }

  let winInfo = null;

  function win() {
    won = true;
    over = true;
    clock.stop();
    stopAuto();
    clearHint();
    winInfo = recordWin();
    setStatus('');
    renderInfo();
    saveGame();
    Gamebox.sound('win');
    if (reducedMotion()) showWinCard();
    else setTimeout(() => { if (won && !finale) celebrate(); }, SLIDE + 120);
  }

  function showWinCard() {
    const { secs, res, text } = winInfo;
    const daily = mode === 'daily';
    const lines = [`${Gamebox.formatTime(secs)} · ${st.moves} moves`];
    if (hinted) lines.push('Hints used, so this time does not count as a best.');
    else if (!res.newBest && res.best != null && res.best !== secs) lines.push(`Best time ${Gamebox.formatTime(res.best)}`);
    hideResult = Gamebox.showResult(els.result, {
      badge: '🃏',
      title: daily ? 'Daily solved!' : 'You win!',
      lines,
      newBest: res.newBest,
      newBestText: 'New best time!',
      share: daily ? `${text}${res.dailyStreak > 1 ? ` 🔥${res.dailyStreak}` : ''}` : null,
      actions: daily
        ? [{ label: 'Free play', primary: true, onClick: () => switchMode('free') }]
        : [{ label: 'New game', primary: true, onClick: dealNew }],
    });
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /** A card face drawn on its own small canvas, stamped many times by the finale. */
  function cardSprite(card, w, h, dpr) {
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * dpr);
    c.height = Math.ceil(h * dpr);
    const ctx = c.getContext('2d');
    ctx.scale(dpr, dpr);
    const g = ctx.createLinearGradient(0, 0, w * 0.3, h);
    g.addColorStop(0.4, '#ffffff');
    g.addColorStop(1, '#f3eee4');
    roundRect(ctx, 0.5, 0.5, w - 1, h - 1, w * 0.11);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#a99f8f';
    ctx.stroke();
    const font = '"Segoe UI", system-ui, -apple-system, Roboto, sans-serif';
    ctx.fillStyle = Klondike.isRed(card) ? '#c62f2f' : '#1d1d1d';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `800 ${w * 0.27}px ${font}`;
    const rank = Klondike.rankLabel(card);
    const base = w * 0.05 + w * 0.25;
    ctx.fillText(rank, w * 0.07, base);
    const rw = ctx.measureText(rank).width;
    ctx.font = `800 ${w * 0.23}px ${font}`;
    ctx.fillText(Klondike.SUIT_SYMBOL[card.s], w * 0.07 + rw + 1, base);
    ctx.font = `800 ${w * 0.56}px ${font}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(Klondike.SUIT_SYMBOL[card.s], w * 0.91, h * 0.97);
    return c;
  }

  /**
   * The classic finish: one card at a time leaves a foundation (Kings first), flies sideways and bounces
   * along the bottom of the window, losing height each time. The canvas is never cleared, so every
   * step stamps the card again and leaves a trail.
   */
  function celebrate() {
    const canvas = el('canvas', 'finale');
    canvas.setAttribute('aria-hidden', 'true');
    document.body.append(canvas);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = window.innerWidth;
    const H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    const w = geo.cw;
    const h = geo.ch;
    const queue = [];
    for (let r = 13; r >= 1; r--) {
      st.found.forEach((p, f) => {
        const card = p[r - 1];
        if (card) queue.push({ card, f });
      });
    }
    const sprites = new Map(queue.map(({ card }) => [Klondike.id(card), cardSprite(card, w, h, dpr)]));
    const starts = Klondike.FOUNDATIONS.map((name) => slotEls[name].getBoundingClientRect());

    const sx = Math.max(0.5, Math.min(1.4, W / 1000));
    const sy = Math.max(0.6, Math.min(1.4, H / 800));
    const gravity = 0.42 * sy;
    const GAP = 22;            // steps (1/60 s) between launches
    const STEP = 1000 / 60;
    const flying = [];
    let launched = 0;
    let steps = 0;
    let nextLaunch = 0;
    let last = performance.now();
    let acc = 0;

    const rand = (a, b) => a + Math.random() * (b - a);

    function launch() {
      const { card, f } = queue[launched++];
      const id = Klondike.id(card);
      cardEls.get(id).classList.add('launched');
      const r = starts[f];
      const leftward = r.left > W * 0.55 ? Math.random() < 0.8 : r.left + w < W * 0.45 ? Math.random() < 0.2 : Math.random() < 0.5;
      flying.push({
        sprite: sprites.get(id),
        x: r.left,
        y: r.top,
        vx: (leftward ? -1 : 1) * rand(2.6, 6.5) * sx,
        vy: -rand(0, 7) * sy,
        bounce: rand(0.68, 0.84),
      });
    }

    function step() {
      steps++;
      if (launched < queue.length && steps >= nextLaunch) {
        launch();
        nextLaunch = steps + GAP;
      }
      for (let i = flying.length - 1; i >= 0; i--) {
        const c = flying[i];
        c.vy += gravity;
        c.x += c.vx;
        c.y += c.vy;
        if (c.y + h > H) {
          c.y = H - h;
          c.vy = -c.vy * c.bounce;
        }
        ctx.drawImage(c.sprite, c.x, c.y, w, h);
        if (c.x + w < 0 || c.x > W) flying.splice(i, 1);
      }
    }

    function frame(now) {
      acc += Math.min(now - last, 100);
      last = now;
      while (acc >= STEP) {
        acc -= STEP;
        step();
      }
      if (launched === queue.length && flying.length === 0) end();
      else finale.raf = requestAnimationFrame(frame);
    }

    function skip(e) {
      e.preventDefault();
      e.stopPropagation();
      end();
    }

    function end() {
      if (!finale) return;
      cancelAnimationFrame(finale.raf);
      window.removeEventListener('pointerdown', skip, true);
      window.removeEventListener('keydown', skip, true);
      for (const e of cardEls.values()) e.classList.add('launched');
      canvas.classList.add('fade');
      setTimeout(() => canvas.remove(), 650);
      finale = null;
      showWinCard();
    }

    finale = { raf: requestAnimationFrame(frame), end };
    window.addEventListener('pointerdown', skip, true);
    window.addEventListener('keydown', skip, true);
  }


  // ---------- new games, the daily deal and modes

  /** Clear everything about the game on the table. */
  function resetPlay() {
    if (finale) finale.end();
    stopAuto();
    clearHint();
    drag = null;
    held = null;
    won = false;
    over = false;
    hinted = false;
    stuck = false;
    history = [];
    winInfo = null;
    hideResult();
    setStatus('');
    for (const e of cardEls.values()) e.classList.remove('launched', 'dragging');
    clock.reset(0);
  }

  /** Put a fresh deal on the table, the cards flying out from the stock. */
  function startDeal(deal) {
    resetPlay();
    st = deal;
    saveGame();
    Gamebox.sound('deal');
    if (reducedMotion() || !geo) {
      render({ instant: true });
      return;
    }
    const real = st;
    st = { ...st, stock: [...st.tab.flat().map((c) => ({ ...c, up: false })), ...st.stock], tab: [[], [], [], [], [], [], []] };
    render({ instant: true });
    st = real;
    const order = new Map();
    let k = 0;
    for (let row = 0; row < 7; row++) {
      for (let col = row; col < 7; col++) order.set(Klondike.id(st.tab[col][row]), k++);
    }
    render({ delay: (id) => (order.has(id) ? order.get(id) * 28 : 0) });
  }

  function dealNew() {
    startDeal(Klondike.deal(Math.random, +els.draw.value === 3 ? 3 : 1));
  }

  /** The daily deal of a date; the solver's pick is remembered so it runs once a day. */
  function dailyDealFor(key) {
    const cached = store.get('daily-deal');
    if (cached && cached.date === key) return Klondike.deal(cached.seed, 1);
    const d = Klondike.dailyDeal(key);
    store.set('daily-deal', { date: key, seed: d.seed });
    return Klondike.deal(d.seed, 1);
  }

  function restartDaily() {
    startDeal(dailyDealFor(dailyKey));
  }

  function giveUpDaily() {
    recordLoss();
    over = true;
    clock.stop();
    stuck = false;
    renderInfo();
    saveGame();
    showDailyDone();
  }

  /** The card over a finished daily: its result, a share button, and the way to free play. */
  function showDailyDone() {
    const r = Gamebox.dailyToday();
    const solved = !!(r && r.won);
    const streak = Gamebox.currentDailyStreak(Gamebox.loadStats());
    hideResult = Gamebox.showResult(els.result, {
      badge: solved ? '🃏' : null,
      title: solved ? 'Daily solved!' : 'Daily over',
      tone: solved ? 'win' : 'lose',
      lines: [solved && r.value != null ? `Solved in ${Gamebox.formatTime(r.value)}` : 'Better luck tomorrow.', 'A new deal comes at midnight.'],
      share: solved && r.text ? `${r.text}${streak > 1 ? ` 🔥${streak}` : ''}` : null,
      actions: [{ label: 'Free play', primary: true, onClick: () => switchMode('free') }],
    });
  }

  function loadDaily() {
    dailyKey = Gamebox.today();
    const saved = store.get('game-daily');
    resetPlay();
    if (saved && saved.date === dailyKey && restore(saved)) {
      render({ instant: true });
      if (over) showDailyDone();
      else if (Klondike.isStuck(st)) showStuck();
      return;
    }
    if (Gamebox.dailyToday()) {
      // Played today, but the table was not saved: show the deal, finished.
      st = dailyDealFor(dailyKey);
      over = true;
      render({ instant: true });
      showDailyDone();
      return;
    }
    startDeal(dailyDealFor(dailyKey));
  }

  function loadFree() {
    const saved = store.get('game-free');
    resetPlay();
    if (saved && !saved.over && restore(saved)) {
      els.draw.value = String(st.draw);
      render({ instant: true });
      if (Klondike.isStuck(st)) showStuck();
      return;
    }
    dealNew();
  }

  function switchMode(m) {
    if (st) {
      clock.stop();
      saveGame(); // each mode keeps its own game
    }
    mode = m;
    store.set('mode', m);
    els.tabs.forEach((t) => t.setAttribute('aria-pressed', String(t.dataset.mode === m)));
    els.drawLabel.hidden = m === 'daily';
    els.newGame.textContent = m === 'daily' ? 'Restart' : 'New game';
    els.newGame.title = m === 'daily' ? 'Restart the daily deal (N)' : 'New game (N)';
    if (m === 'daily') loadDaily();
    else loadFree();
  }

  async function onNewGame() {
    if (finale) return;
    if (started()) {
      const daily = mode === 'daily';
      const ok = await Gamebox.confirm(daily
        ? { title: 'Restart the daily?', message: 'The same deal starts again from the beginning.', ok: 'Restart' }
        : { title: 'Start a new game?', message: 'Your current game will be lost and counts as a loss.', ok: 'New game' });
      if (!ok) return;
      if (!daily) recordLoss();
    } else if (mode === 'daily' && over) {
      return; // a finished daily stays finished
    }
    if (mode === 'daily') restartDaily();
    else dealNew();
  }

  async function onDrawChange() {
    const n = +els.draw.value === 3 ? 3 : 1;
    if (started()) {
      const ok = await Gamebox.confirm({ title: `Switch to Draw ${n}?`, message: 'Your current game will be lost and counts as a loss.', ok: 'New game' });
      if (!ok) {
        els.draw.value = String(st.draw);
        return;
      }
      recordLoss();
    }
    store.set('draw', n);
    dealNew();
  }


  // ---------- wiring

  build();
  els.draw.value = String(store.get('draw', 1) === 3 ? 3 : 1);

  els.table.addEventListener('pointerdown', onPointerDown);
  els.table.addEventListener('pointermove', onPointerMove);
  els.table.addEventListener('pointerup', onPointerUp);
  els.table.addEventListener('pointercancel', onPointerUp);
  els.table.addEventListener('lostpointercapture', (e) => { if (drag && drag.moved) onPointerUp(e); else if (drag && e.pointerId === drag.id) drag = null; });
  els.table.addEventListener('contextmenu', (e) => { if (e.target.closest('.card')) e.preventDefault(); });
  els.table.addEventListener('keydown', onTableKey);
  // Clicking a card or place with the mouse moves the keyboard cursor there too.
  els.table.addEventListener('focusin', (e) => {
    const c = e.target.closest('.card, .slot');
    if (!c || !st) return;
    const loc = c.dataset.id ? Klondike.locate(st, c.dataset.id) : { pile: c.dataset.pile, index: null };
    if (loc && (loc.pile !== cursor.pile || (loc.pile[0] === 't' && loc.index !== cursorIndex()))) {
      cursor = { pile: loc.pile, index: loc.pile[0] === 't' ? loc.index : null };
      placeCursor(false);
    }
  });

  els.newGame.addEventListener('click', onNewGame);
  els.undo.addEventListener('click', undo);
  els.hint.addEventListener('click', showHint);
  els.auto.addEventListener('click', startAuto);
  els.draw.addEventListener('change', onDrawChange);
  els.tabs.forEach((t) => t.addEventListener('click', () => { if (t.dataset.mode !== mode && !finale) switchMode(t.dataset.mode); }));

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e, { allowModifiers: true })) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === 'u' || k === 'z') undo();
    else if (k === 'h') showHint();
    else if (k === 'n') onNewGame();
    else if (k === 'a' && !els.auto.hidden) startAuto();
    else if (k.startsWith('arrow') && !(e.target.closest && e.target.closest('#table')) && !over && !stuck) {
      // Arrow keys anywhere start keyboard play on the table.
      e.preventDefault();
      placeCursor(true);
    }
  });

  // Keep the timer and the table when the page is hidden or closed; a new day brings a new daily.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      saveGame();
    } else if (mode === 'daily' && dailyKey !== Gamebox.today() && (!started() || over)) {
      loadDaily();
    }
  });
  window.addEventListener('pagehide', saveGame);

  // Lay the cards out again when the window or the table changes size.
  let lastSize = '';
  const relayout = () => {
    const size = `${els.table.clientWidth}x${window.innerHeight}`;
    if (st && !drag && size !== lastSize) {
      lastSize = size;
      render({ instant: true });
    }
  };
  window.addEventListener('resize', relayout);
  if (window.ResizeObserver) new ResizeObserver(relayout).observe(els.table);

  // ?mode=daily (from the lobby) or ?mode=draw1 / draw3; otherwise the last mode used.
  const asked = Gamebox.param('mode');
  if (asked === 'draw1' || asked === 'draw3') {
    // Only when no free game is in progress: a link never throws a started game away.
    const saved = store.get('game-free');
    if (!saved || saved.over || !saved.st || !saved.st.m) {
      els.draw.value = asked.slice(4);
      store.set('draw', +asked.slice(4));
      if (saved && saved.st && saved.st.d !== +asked.slice(4)) store.remove('game-free');
    }
  }
  switchMode(asked === 'daily' ? 'daily' : asked ? 'free' : store.get('mode', 'free') === 'daily' ? 'daily' : 'free');
})();
