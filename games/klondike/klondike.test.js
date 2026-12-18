const assert = require('node:assert');
const { test } = require('node:test');
const K = require('./klondike.js');
const Gamebox = require('../shared/gamebox.js');

const c = (label, up = true) => {
  const m = /^(A|J|Q|K|\d+)([SHCD])$/.exec(label);
  const r = { A: 1, J: 11, Q: 12, K: 13 }[m[1]] || +m[1];
  return { s: m[2], r, up };
};

/** A state built by hand: piles given as arrays of labels; a leading '-' means face down. */
function state({ stock = [], waste = [], found = [[], [], [], []], tab = [[], [], [], [], [], [], []], draw = 1 } = {}) {
  const cards = (list, up) => list.map((l) => (l[0] === '-' ? c(l.slice(1), false) : c(l, up)));
  return {
    draw,
    moves: 0,
    stock: cards(stock, false),
    waste: cards(waste, true),
    found: [0, 1, 2, 3].map((i) => cards(found[i] || [], true)),
    tab: [0, 1, 2, 3, 4, 5, 6].map((i) => cards(tab[i] || [], true)),
  };
}

const move = (from, n, to) => ({ type: 'move', from, n, to });

function allCards(st) {
  return [st.stock, st.waste, ...st.found, ...st.tab].flat();
}

/** Invariants that must hold after every action. */
function checkInvariants(st) {
  const ids = allCards(st).map(K.id);
  assert.strictEqual(ids.length, 52, 'there are always 52 cards');
  assert.strictEqual(new Set(ids).size, 52, 'every card is present exactly once');
  assert.ok(st.stock.every((x) => !x.up), 'stock is face down');
  assert.ok(st.waste.every((x) => x.up), 'waste is face up');
  st.found.forEach((p) => p.forEach((x, i) => {
    assert.ok(x.up);
    assert.strictEqual(x.r, i + 1, 'foundations build up from the Ace');
    assert.strictEqual(x.s, p[0].s, 'foundations hold a single suit');
  }));
  for (const p of st.tab) {
    if (p.length) assert.ok(p[p.length - 1].up, 'the top tableau card is face up');
    const firstUp = p.findIndex((x) => x.up);
    if (firstUp >= 0) {
      assert.ok(p.slice(firstUp).every((x) => x.up), 'no face-down card above a face-up one');
    }
  }
}

/** An independent statement of the rules, to compare with K.isLegal. */
function refLegal(st, a) {
  if (a.type === 'draw') return st.stock.length > 0;
  if (a.type === 'recycle') return st.stock.length === 0 && st.waste.length > 0;
  const src = K.pile(st, a.from);
  const dst = K.pile(st, a.to);
  if (!src || !dst || a.from === a.to || a.from === 's' || a.to === 's' || a.to === 'w') return false;
  if (a.n < 1 || a.n > src.length) return false;
  if (a.from[0] !== 't' && a.n !== 1) return false;
  const run = src.slice(src.length - a.n);
  for (let i = 0; i < run.length; i++) {
    if (!run[i].up) return false;
    if (i > 0) {
      const red = (x) => x.s === 'H' || x.s === 'D';
      if (run[i].r !== run[i - 1].r - 1 || red(run[i]) === red(run[i - 1])) return false;
    }
  }
  const head = run[0];
  const top = dst[dst.length - 1];
  if (a.to[0] === 'f') {
    if (a.n !== 1) return false;
    return top ? top.s === head.s && head.r === top.r + 1 : head.r === 1;
  }
  if (!top) return head.r === 13;
  const red = (x) => x.s === 'H' || x.s === 'D';
  return red(head) !== red(top) && head.r === top.r - 1;
}

const PILES = ['s', 'w', 'f0', 'f1', 'f2', 'f3', 't0', 't1', 't2', 't3', 't4', 't5', 't6'];

function randomAction(rng) {
  const x = rng();
  if (x < 0.05) return { type: 'draw' };
  if (x < 0.1) return { type: 'recycle' };
  const pick = () => PILES[Math.floor(rng() * PILES.length)];
  return move(pick(), 1 + Math.floor(rng() * 4), pick());
}

/** Play a game with the hint as a greedy player. Returns the final state. */
function playGreedy(seed, draw) {
  let st = K.deal(seed, draw);
  checkInvariants(st);
  const rng = Gamebox.rng(seed * 7 + 1);
  let idle = 0; // draws and recycles since the last card move
  for (let step = 0; step < 3000; step++) {
    // Random actions: accepted exactly when they are legal.
    for (let k = 0; k < 4; k++) {
      const a = randomAction(rng);
      const legal = refLegal(st, a);
      assert.strictEqual(K.isLegal(st, a), legal, `isLegal disagrees for ${JSON.stringify(a)}`);
      const next = K.apply(st, a);
      assert.strictEqual(next !== null, legal);
      if (next) checkInvariants(next);
    }
    for (const m of K.legalMoves(st)) assert.ok(refLegal(st, m), `legalMoves lists an illegal ${JSON.stringify(m)}`);

    const a = K.hint(st);
    if (!a) break;
    assert.ok(refLegal(st, a), `hint is illegal: ${JSON.stringify(a)}`);
    const before = JSON.stringify(st);
    const next = K.apply(st, a);
    assert.strictEqual(JSON.stringify(st), before, 'apply does not change its input');
    assert.strictEqual(next.moves, st.moves + 1);
    checkInvariants(next);
    st = next;
    if (K.isWon(st)) break;
    if (a.type === 'move') idle = 0;
    else if (++idle > 2 * (st.stock.length + st.waste.length) + 4) break; // a full pass through the stock with nothing to do
  }
  return st;
}

test('deck has 52 unique cards', () => {
  assert.strictEqual(new Set(K.deck().map(K.id)).size, 52);
});

test('deal: 1 to 7 cards per pile, only the top face up, 24 in the stock', () => {
  const st = K.deal(42, 1);
  st.tab.forEach((p, i) => {
    assert.strictEqual(p.length, i + 1);
    p.forEach((x, j) => assert.strictEqual(x.up, j === i));
  });
  assert.strictEqual(st.stock.length, 24);
  assert.strictEqual(st.waste.length, 0);
  checkInvariants(st);
});

test('the same seed gives the same deal, another seed a different one', () => {
  assert.deepStrictEqual(K.deal(7), K.deal(7));
  assert.notDeepStrictEqual(K.deal(7).tab, K.deal(8).tab);
});

test('draw 1 and draw 3 turn cards onto the waste face up', () => {
  let st = K.deal(1, 1);
  const top = K.id(st.stock[23]);
  st = K.apply(st, { type: 'draw' });
  assert.strictEqual(st.waste.length, 1);
  assert.strictEqual(K.id(st.waste[0]), top);
  assert.ok(st.waste[0].up);

  let s3 = K.deal(1, 3);
  const ids = s3.stock.slice(-3).map(K.id).reverse();
  s3 = K.apply(s3, { type: 'draw' });
  assert.deepStrictEqual(s3.waste.map(K.id), ids);
  assert.strictEqual(s3.stock.length, 21);
});

test('draw 3 with fewer than 3 cards left takes what is there', () => {
  const st = state({ stock: ['2S', '3S'], draw: 3 });
  const next = K.apply(st, { type: 'draw' });
  assert.strictEqual(next.waste.length, 2);
  assert.strictEqual(next.stock.length, 0);
});

test('recycling only works with an empty stock, and keeps the order', () => {
  let st = K.deal(3, 1);
  assert.strictEqual(K.apply(st, { type: 'recycle' }), null);
  const original = st.stock.map(K.id);
  for (let i = 0; i < 24; i++) st = K.apply(st, { type: 'draw' });
  assert.strictEqual(K.apply(st, { type: 'draw' }), null);
  st = K.apply(st, { type: 'recycle' });
  assert.deepStrictEqual(st.stock.map(K.id), original);
  assert.ok(st.stock.every((x) => !x.up));
  assert.strictEqual(st.waste.length, 0);
  // Unlimited redeals.
  for (let round = 0; round < 5; round++) {
    for (let i = 0; i < 24; i++) st = K.apply(st, { type: 'draw' });
    st = K.apply(st, { type: 'recycle' });
    assert.ok(st);
  }
  assert.strictEqual(K.apply(state(), { type: 'recycle' }), null, 'nothing to recycle');
});

test('tableau: alternate colours, one rank lower; only Kings on empty piles', () => {
  const st = state({ tab: [['9S'], ['8H'], ['8C'], ['KD'], [], ['QS'], ['7D']] });
  assert.ok(K.canMove(st, 't1', 1, 't0'), '8♥ on 9♠');
  assert.ok(!K.canMove(st, 't2', 1, 't0'), '8♣ not on 9♠ (same colour)');
  assert.ok(!K.canMove(st, 't6', 1, 't0'), '7♦ not on 9♠ (rank)');
  assert.ok(K.canMove(st, 't3', 1, 't4'), 'K♦ to empty pile');
  assert.ok(!K.canMove(st, 't0', 1, 't4'), '9♠ not to empty pile');
  assert.ok(K.canMove(st, 't5', 1, 't3'), 'Q♠ on K♦');
  assert.ok(!K.canMove(st, 't0', 1, 't0'), 'not onto itself');
});

test('a face-up run moves together; a broken run or face-down card cannot', () => {
  const st = state({ tab: [['-2C', '9S', '8H', '7C'], ['10D'], ['10H', '8S'], [], [], [], ['-KS', 'QH']] });
  assert.ok(K.canMove(st, 't0', 3, 't1'), '9♠ 8♥ 7♣ onto 10♦');
  assert.ok(!K.canMove(st, 't0', 4, 't1'), 'face-down card cannot be picked up');
  assert.ok(!K.canPick(st, 't2', 2), '10♥ 8♠ is not a run');
  assert.ok(K.canPick(st, 't2', 1));
  const next = K.apply(st, move('t0', 3, 't1'));
  assert.deepStrictEqual(next.tab[1].map(K.label), ['10♦', '9♠', '8♥', '7♣']);
  assert.strictEqual(next.tab[0].length, 1);
  assert.ok(next.tab[0][0].up, 'the face-down card underneath is turned over');
  assert.ok(!K.canMove(st, 't6', 2, 't3'), 'Q♥ alone is not a King');
});

test('foundations: Ace first, then same suit upwards; one card at a time', () => {
  const st = state({ waste: ['AH'], tab: [['2H'], ['2S'], ['3H', '2C'], [], [], [], []] });
  assert.ok(!K.canMove(st, 't0', 1, 'f0'), '2♥ needs the Ace first');
  const a = K.apply(st, move('w', 1, 'f0'));
  assert.ok(a);
  assert.ok(K.canMove(a, 't0', 1, 'f0'), '2♥ on A♥');
  assert.ok(!K.canMove(a, 't1', 1, 'f0'), '2♠ not on A♥');
  assert.ok(!K.canMove(a, 't2', 2, 'f1'), 'only single cards go to a foundation');
  assert.ok(!K.canMove(a, 'w', 1, 't0'), 'empty waste');
});

test('foundation top card can come back to the tableau', () => {
  const st = state({ found: [['AH', '2H', '3H'], [], [], []], tab: [['4S'], [], [], [], [], [], []] });
  assert.ok(K.canMove(st, 'f0', 1, 't0'));
  const next = K.apply(st, move('f0', 1, 't0'));
  assert.deepStrictEqual(next.tab[0].map(K.label), ['4♠', '3♥']);
  assert.strictEqual(next.found[0].length, 2);
  assert.ok(!K.canPick(st, 'f0', 2));
});

test('only the top waste card can move', () => {
  const st = state({ waste: ['5D', '9C'], tab: [['6S'], [], [], [], [], [], []] });
  assert.ok(!K.canMove(st, 'w', 1, 't0'), '9♣ is on top');
  assert.ok(!K.canMove(st, 'w', 2, 't0'));
  assert.ok(!K.canMove(st, 's', 1, 't0'));
});

test('apply rejects illegal actions and never changes the state', () => {
  const st = K.deal(5);
  const before = JSON.stringify(st);
  assert.strictEqual(K.apply(st, move('t0', 2, 't1')), null);
  assert.strictEqual(K.apply(st, move('t0', 1, 'w')), null);
  assert.strictEqual(K.apply(st, { type: 'bogus' }), null);
  assert.strictEqual(K.apply(st, null), null);
  assert.strictEqual(JSON.stringify(st), before);
});

test('bestMove: foundation first, then a tableau pile, empty piles last', () => {
  const st = state({
    found: [['AS'], [], [], []],
    tab: [['2S'], ['3H'], [], ['KC'], ['10D'], ['9C'], ['-5D', 'QD']],
  });
  assert.deepStrictEqual(K.bestMove(st, 't0', 1), move('t0', 1, 'f0'));
  assert.deepStrictEqual(K.bestMove(st, 't5', 1), move('t5', 1, 't4'), '9♣ onto 10♦');
  assert.strictEqual(K.bestMove(st, 't1', 1), null, '3♥ has nowhere to go');
  assert.strictEqual(K.bestMove(st, 't6', 2), null, 'face-down cards cannot move');
  const kings = state({ tab: [['-2S', 'KH'], ['KC'], [], [], [], [], ['QD']] });
  assert.deepStrictEqual(K.bestMove(kings, 't0', 1), move('t0', 1, 't2'), 'King to the first empty pile');
  assert.strictEqual(K.bestMove(kings, 't1', 1), null, 'a King alone on a pile has no useful move');
  const queen = state({ tab: [['-2S', 'KH'], ['KC'], [], [], [], [], ['QD']] });
  assert.deepStrictEqual(K.bestMove(queen, 't6', 1), move('t6', 1, 't1'), 'Q♦ onto K♣, not onto K♥');
});

test('hint prefers foundations, then revealing moves, then the waste, then drawing', () => {
  const found = state({ waste: ['AC'], stock: ['5S'], tab: [['-4H', '9H'], ['10S'], [], [], [], [], []] });
  assert.deepStrictEqual(K.hint(found), move('w', 1, 'f0'));
  const reveal = state({ waste: ['9D'], stock: ['5S'], tab: [['-4H', '9H'], ['10S'], ['10C'], [], [], [], []] });
  assert.deepStrictEqual(K.hint(reveal), move('t0', 1, 't1'));
  const waste = state({ waste: ['9D'], stock: ['5S'], tab: [['9H'], ['10S'], [], [], [], [], []] });
  assert.deepStrictEqual(K.hint(waste), move('w', 1, 't1'));
  const draw = state({ stock: ['5S'], tab: [['9H'], [], [], [], [], [], []] });
  assert.deepStrictEqual(K.hint(draw), { type: 'draw' });
  const recycle = state({ waste: ['5S'], tab: [['9H'], [], [], [], [], [], []] });
  assert.deepStrictEqual(K.hint(recycle), { type: 'recycle' });
  assert.strictEqual(K.hint(state({ tab: [['9H'], [], [], [], [], [], []] })), null);
});

test('win and auto-complete detection', () => {
  const suits = ['S', 'H', 'C', 'D'];
  const full = suits.map((s) => Array.from({ length: 13 }, (_, i) => K.label({ s, r: i + 1 }).replace(/[♠♥♣♦]/, '') + s));
  const won = state({ found: full });
  assert.ok(K.isWon(won));
  assert.ok(!K.canAutoComplete(won));

  // Kings left on the tableau, all face up.
  const near = state({ found: full.map((p) => p.slice(0, 12)), tab: [['KS'], ['KH'], ['KC'], ['KD'], [], [], []] });
  assert.ok(!K.isWon(near));
  assert.ok(K.canAutoComplete(near));
  const hidden = state({ found: full.map((p) => p.slice(0, 12)), tab: [['-KS'], ['KH'], ['KC'], ['KD'], [], [], []] });
  assert.ok(!K.canAutoComplete(hidden), 'a face-down card blocks auto-complete');
  const stock = state({ found: full.map((p) => p.slice(0, 12)), stock: ['KS'], tab: [[], ['KH'], ['KC'], ['KD'], [], [], []] });
  assert.ok(!K.canAutoComplete(stock), 'cards in the stock block auto-complete');

  let st = near;
  let steps = 0;
  while (!K.isWon(st)) {
    const m = K.autoStep(st);
    assert.ok(m);
    st = K.apply(st, m);
    steps++;
  }
  assert.strictEqual(steps, 4);
});

test('autoStep plays the lowest card first and finishes any auto-completable game', () => {
  // Two piles of runs, all face up.
  const found = [['AS', '2S', '3S', '4S'], ['AH', '2H', '3H', '4H'], ['AC', '2C', '3C', '4C', '5C'], ['AD', '2D', '3D', '4D', '5D']];
  const st0 = state({
    found,
    tab: [['KS', 'QH', 'JS', '10H', '9S', '8H', '7S', '6H', '5S'], ['KH', 'QS', 'JH', '10S', '9H', '8S', '7H', '6S', '5H'],
      ['KC', 'QD', 'JC', '10D', '9C', '8D', '7C', '6D'], ['KD', 'QC', 'JD', '10C', '9D', '8C', '7D', '6C'], [], [], []],
  });
  checkInvariants(st0);
  assert.ok(K.canAutoComplete(st0));
  let st = st0;
  let guard = 0;
  while (!K.isWon(st) && guard++ < 60) st = K.apply(st, K.autoStep(st));
  assert.ok(K.isWon(st));
  assert.strictEqual(guard, 52 - 18);
});

test('cardName reads a card out', () => {
  assert.strictEqual(K.cardName(c('7H')), '7 of hearts');
  assert.strictEqual(K.cardName(c('QS')), 'Queen of spades');
  assert.strictEqual(K.cardName(c('AD')), 'Ace of diamonds');
});

test('encode and decode keep a state exactly, face-down cards included', () => {
  for (const seed of [1, 2, 3]) {
    let st = K.deal(seed, seed === 2 ? 3 : 1);
    for (let i = 0; i < 40 && K.hint(st); i++) st = K.apply(st, K.hint(st));
    const code = K.encode(st);
    assert.ok(JSON.stringify(code).length < 260, 'saved compactly');
    assert.deepStrictEqual(K.decode(JSON.parse(JSON.stringify(code))), st);
  }
});

test('isStuck: only when no pass through the stock gives a card move', () => {
  // Fresh deals with something to do are not stuck.
  assert.strictEqual(K.isStuck(state({ stock: ['5C'], tab: [['AS']] })), false);
  // A waste card that fits somewhere after drawing: not stuck.
  assert.strictEqual(K.isStuck(state({ stock: ['6H', '9C'], tab: [['-KD', '7S']] })), false);
  // Nothing in the stock or on the tableau fits anywhere: stuck, though the hint still draws.
  const dead = state({ stock: ['9C', '4D'], waste: ['JD'], tab: [['-AS', '7S'], ['-AH', '7C'], ['-2S', 'QH']] });
  assert.deepStrictEqual(K.hint(dead), { type: 'draw' });
  assert.strictEqual(K.isStuck(dead), true);
  // Draw 3: a card that fits turns up when its group of three is drawn.
  const later = state({ stock: ['6D', '9C', '4D', 'JD'], tab: [['-AS', '7S']], draw: 3 });
  assert.strictEqual(K.isStuck(later), false);
  // A won game is not stuck.
  const done = state({ found: K.SUITS.map((s) => Array.from({ length: 13 }, (_, i) => K.label({ s, r: i + 1 }).replace(/[♠♥♣♦]/, '') + s)) });
  assert.ok(K.isWon(done));
  assert.strictEqual(K.isStuck(done), false);
});

test('safe moves to the foundations: low cards, and cards no lower card of the other colour needs', () => {
  let st = state({ tab: [['2H'], ['3H'], ['3S']], found: [['AH'], ['AS'], [], []] });
  assert.ok(K.isSafeToFound(st, c('2H')));
  assert.ok(!K.isSafeToFound(st, c('3H')), 'the 2s of the black suits might still need the 3H');
  assert.deepStrictEqual(K.safeStep(st), move('t0', 1, 'f0'));
  st = state({ tab: [['3H']], found: [['AH', '2H'], ['AS', '2S'], ['AC', '2C'], []] });
  assert.ok(K.isSafeToFound(st, c('3H')));
  assert.deepStrictEqual(K.safeStep(st), move('t0', 1, 'f0'));
  assert.strictEqual(K.safeStep(state({ tab: [['9H']] })), null);
});

test('the solver wins easy positions and always gives the same answer', () => {
  // All face up: won at once.
  assert.strictEqual(K.solve(state({ stock: ['AS'], tab: [['2S']] })).won, true);
  // A buried card under a run that must move first.
  const st = state({ stock: ['KH'], tab: [['-AS', 'QC'], ['-2S', 'KD']] });
  assert.strictEqual(K.solve(st).won, true);
  // Same input, same answer: no clock involved.
  const deal = K.deal(12345, 1);
  assert.deepStrictEqual(K.solve(deal), K.solve(deal));
});

test('dailyDeal: the same deal for a date everywhere, a different one the next day, Draw 1', () => {
  const a = K.dailyDeal('2026-12-18');
  const b = K.dailyDeal('2026-12-18');
  const c2 = K.dailyDeal('2026-12-19');
  assert.deepStrictEqual(a, b);
  assert.notDeepStrictEqual(a.st.tab, c2.st.tab);
  assert.strictEqual(a.st.draw, 1);
  assert.deepStrictEqual(K.deal(a.seed, 1), a.st, 'the seed alone rebuilds the deal');
  // Most days are found winnable within a few variants.
  let solvable = 0;
  for (let d = 1; d <= 20; d++) if (K.dailyDeal(`2027-01-${String(d).padStart(2, '0')}`).solvable) solvable++;
  assert.ok(solvable >= 19);
});

test('greedy player: many seeded games keep every invariant and only legal moves are accepted', () => {
  let won = 0;
  const games = 300;
  for (let seed = 1; seed <= games; seed++) {
    const st = playGreedy(seed, seed % 2 ? 1 : 3);
    if (K.isWon(st)) won++;
    // Once auto-complete is possible, it must finish the game.
    if (K.canAutoComplete(st)) {
      let s = st;
      let guard = 0;
      while (!K.isWon(s) && guard++ < 60) s = K.apply(s, K.autoStep(s));
      assert.ok(K.isWon(s));
    }
  }
  assert.ok(won > 0, 'the greedy player wins at least some games');
});
