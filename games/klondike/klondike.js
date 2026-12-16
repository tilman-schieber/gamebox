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

    /** A small seeded random number generator (mulberry32), so a deal can be replayed. */
    seeded(seed) {
      let a = seed >>> 0;
      return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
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
      const rng = typeof seed === 'function' ? seed : Klondike.seeded(seed == null ? Date.now() : seed);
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

    formatTime(seconds) {
      const s = Math.max(0, Math.floor(seconds));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Klondike;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const $ = (id) => document.getElementById(id);
  const els = {
    table: $('table'),
    newGame: $('new-game'),
    draw: $('draw'),
    undo: $('undo'),
    hint: $('hint'),
    auto: $('auto'),
    moves: $('moves'),
    time: $('time'),
    best: $('best'),
    bestStat: $('best-stat'),
    status: $('status'),
    result: $('result'),
    resultStats: $('result-stats'),
    resultBest: $('result-best'),
    again: $('again'),
  };

  const SLIDE = 240;       // card slide in ms; matches the CSS transition
  const AUTO_STEP = 95;    // time between cards while auto-completing
  const DRAW_KEY = 'klondike-draw';

  const reducedMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  let st = null;          // game state (see Klondike.deal)
  let history = [];       // earlier states, for undo
  let startedAt = null;   // when the first move was made
  let finalSeconds = 0;
  let clock = null;
  let won = false;
  let autoTimer = null;
  let finale = null;      // the running finishing animation
  let drag = null;        // a press or drag in progress
  let hintTimer = null;
  let geo = null;         // card size and pile positions

  const cardEls = new Map();  // card id -> element
  const slotEls = {};         // pile name -> outline element

  // ---------- storage

  function load(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }

  function save(key, value) {
    try { localStorage.setItem(key, value); } catch (_) { /* not kept; the game still works */ }
  }

  const bestKey = () => `klondike-best-draw${st.draw}`;

  function loadBest() {
    const v = parseInt(load(bestKey()), 10);
    return Number.isFinite(v) ? v : null;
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
    return c;
  }

  function build() {
    for (const name of ['s', ...Klondike.FOUNDATIONS, ...Klondike.TABLEAU]) {
      const s = el('div', 'slot' + (name === 's' ? ' stock' : ''), name[0] === 'f' ? 'A' : '');
      s.dataset.pile = name;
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
      wasteFan: Math.round(cw * (narrow ? 0.2 : 0.24)),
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
    pile.forEach((c, i) => {
      ys.push(Math.round(y));
      y += c.up ? fu : fd;
    });
    return ys;
  }

  /** Where every card goes: id -> { x, y, z, up }. */
  function placeCards() {
    const pos = new Map();
    // `under`: hidden under the same place's top cards, so its shadow would only darken the stack.
    const put = (card, x, y, z, under = false) => pos.set(Klondike.id(card), { x, y, z, up: card.up, under });
    st.stock.forEach((c, i) => put(c, geo.colX(0), geo.top, i + 1, i < st.stock.length - 2));
    const shown = st.draw === 3 ? 3 : 1;
    st.waste.forEach((c, i) => {
      const k = Math.max(0, i - (st.waste.length - shown));
      put(c, geo.colX(1) + k * geo.wasteFan, geo.top, i + 1, i < st.waste.length - shown - 1);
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
    const tall = Math.max(bottom, Math.min(geo.avail, geo.ch + 6 * geo.fanDown + 6 * geo.fanUp), geo.ch * 2.2);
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
    renderInfo();
  }

  function renderInfo() {
    els.moves.textContent = String(st.moves);
    els.undo.disabled = history.length === 0 || won;
    els.hint.disabled = won;
    els.auto.hidden = won || autoTimer !== null || !Klondike.canAutoComplete(st);
    const best = loadBest();
    els.bestStat.hidden = best === null;
    if (best !== null) els.best.textContent = Klondike.formatTime(best);
    updateTime();
  }

  // ---------- clock

  const seconds = () => (won ? finalSeconds : startedAt === null ? 0 : (Date.now() - startedAt) / 1000);

  function updateTime() {
    els.time.textContent = Klondike.formatTime(seconds());
  }

  function startClock() {
    if (startedAt !== null) return;
    startedAt = Date.now();
    clock = setInterval(updateTime, 500);
  }

  function stopClock() {
    clearInterval(clock);
    clock = null;
  }

  // ---------- playing

  function setStatus(text) {
    els.status.textContent = text;
  }

  /** Make a move. Returns false (and changes nothing) if it is not allowed. */
  function act(action, opts = {}) {
    if (won) return false;
    const next = Klondike.apply(st, action);
    if (!next) return false;
    history.push(st);
    st = next;
    startClock();
    clearHint();
    render(opts);
    if (Klondike.isWon(st)) {
      win();
    } else if (!autoTimer) {
      setStatus(Klondike.canAutoComplete(st) ? 'Every card is face up: auto-complete is ready.' : '');
    }
    return true;
  }

  function undo() {
    if (won || finale || !history.length) return;
    stopAuto();
    st = history.pop();
    clearHint();
    setStatus('');
    render();
  }

  function clickStock() {
    if (Klondike.canDraw(st)) act({ type: 'draw' });
    else if (Klondike.canRecycle(st)) act({ type: 'recycle' });
  }

  function shake(ids) {
    for (const id of ids) {
      const e = cardEls.get(id);
      e.classList.remove('nope');
      void e.offsetWidth;
      e.classList.add('nope');
      setTimeout(() => e.classList.remove('nope'), 320);
    }
  }

  function startAuto() {
    if (autoTimer || !Klondike.canAutoComplete(st)) return;
    setStatus('');
    const step = () => {
      const m = Klondike.autoStep(st);
      if (!m || !act(m)) stopAuto();
      if (won) stopAuto();
    };
    if (reducedMotion()) {
      while (!won && Klondike.autoStep(st)) step();
      return;
    }
    autoTimer = setInterval(step, AUTO_STEP);
    renderInfo();
    step();
  }

  function stopAuto() {
    if (!autoTimer) return;
    clearInterval(autoTimer);
    autoTimer = null;
    renderInfo();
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
    if (won || finale) return;
    clearHint();
    const h = Klondike.hint(st);
    if (!h) {
      setStatus('No useful moves left. Undo, or start a new game.');
      return;
    }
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

  // ---------- pointer: tap to auto-move, drag to move

  function tablePoint(e) {
    const r = els.table.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (won || finale || drag) return;
    const cardEl = e.target.closest('.card');
    const slotEl = e.target.closest('.slot');
    if (!cardEl && slotEl && slotEl.dataset.pile === 's') {
      e.preventDefault();
      stopAuto();
      clickStock();
      return;
    }
    if (!cardEl) return;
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
      const m = Klondike.bestMove(st, d.from, d.n);
      if (!m || !act(m)) shake(d.ids);
      return;
    }
    d.ids.forEach((id) => cardEls.get(id).classList.remove('dragging'));
    const to = e.type === 'pointerup' ? dropTarget(d) : null;
    // Dropped cards slide from where they were let go, on top of the others.
    if (!to || !act({ type: 'move', from: d.from, n: d.n, to }, { raise: d.ids })) render({ raise: d.ids });
  }

  // ---------- the finish

  function win() {
    won = true;
    finalSeconds = Math.floor((Date.now() - (startedAt || Date.now())) / 1000);
    stopClock();
    stopAuto();
    clearHint();
    const best = loadBest();
    const newBest = best === null || finalSeconds < best;
    if (newBest) save(bestKey(), String(finalSeconds));
    els.resultStats.textContent = `${st.moves} moves · ${Klondike.formatTime(finalSeconds)}`;
    els.resultBest.textContent = newBest ? 'New best time!' : `Best time ${Klondike.formatTime(best)}`;
    els.resultBest.className = newBest ? 'new-best' : '';
    setStatus('You win!');
    renderInfo();
    if (reducedMotion()) showResult();
    else setTimeout(() => { if (won && !finale) celebrate(); }, SLIDE + 120);
  }

  function showResult() {
    els.result.hidden = false;
    els.again.focus({ preventScroll: true });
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
      showResult();
    }

    finale = { raf: requestAnimationFrame(frame), end };
    window.addEventListener('pointerdown', skip, true);
    window.addEventListener('keydown', skip, true);
  }

  // ---------- new game

  function newGame() {
    if (finale) finale.end();
    stopAuto();
    stopClock();
    clearHint();
    drag = null;
    won = false;
    history = [];
    startedAt = null;
    finalSeconds = 0;
    els.result.hidden = true;
    setStatus('');
    for (const e of cardEls.values()) e.classList.remove('launched', 'dragging');
    st = Klondike.deal(Math.random, els.draw.value === '3' ? 3 : 1);
    if (reducedMotion() || !geo) {
      render({ instant: true });
      return;
    }
    // Deal: every card starts on the stock, then the tableau cards fly out one by one.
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

  // ---------- wiring

  build();
  const savedDraw = load(DRAW_KEY);
  if (savedDraw === '1' || savedDraw === '3') els.draw.value = savedDraw;

  els.table.addEventListener('pointerdown', onPointerDown);
  els.table.addEventListener('pointermove', onPointerMove);
  els.table.addEventListener('pointerup', onPointerUp);
  els.table.addEventListener('pointercancel', onPointerUp);
  els.table.addEventListener('lostpointercapture', (e) => { if (drag && drag.moved) onPointerUp(e); else if (drag && e.pointerId === drag.id) drag = null; });
  els.table.addEventListener('contextmenu', (e) => { if (e.target.closest('.card')) e.preventDefault(); });

  els.newGame.addEventListener('click', newGame);
  els.again.addEventListener('click', newGame);
  els.undo.addEventListener('click', undo);
  els.hint.addEventListener('click', showHint);
  els.auto.addEventListener('click', startAuto);
  els.draw.addEventListener('change', () => {
    save(DRAW_KEY, els.draw.value);
    newGame();
  });

  document.addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('input, select, textarea')) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      if (k === 'u') undo();
      else if (k === 'h') showHint();
    }
  });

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

  newGame();
})();
