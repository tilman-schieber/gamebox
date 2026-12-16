const assert = require('node:assert');
const { test } = require('node:test');
const H = require('./hearts.js');

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const key = (c) => c.s + c.r;
const C2 = { s: 'C', r: 2 };

/** Play a whole round where every seat is a computer; checks each move is legal. */
function playRound(rng, roundNo = 0) {
  const deal = H.deal(rng, roundNo);
  const picks = deal.passDir === 'none' ? null : [0, 1, 2, 3].map((s) => H.botPickPass(deal.hands[s]));
  let st = H.startPlay(deal.hands, deal.passDir, picks, [0, 0, 0, 0], roundNo);
  let guard = 0;
  while (st.phase !== 'done' && guard++ < 1000) {
    if (st.trick.length === 4) {
      st = H.collect(st);
      continue;
    }
    const seat = st.turn;
    const legal = H.legalCards(st, seat);
    const card = H.botPlay(st, seat);
    assert.ok(legal.some((c) => key(c) === key(card)), `seat ${seat} played an illegal card`);
    st = H.play(st, seat, card);
  }
  return st;
}

test('deck has 52 unique cards', () => {
  const keys = new Set(H.deck().map(key));
  assert.strictEqual(keys.size, 52);
});

test('deal gives each seat 13 sorted cards and covers the deck', () => {
  const deal = H.deal(seeded(1), 0);
  assert.deepStrictEqual(deal.hands.map((h) => h.length), [13, 13, 13, 13]);
  assert.strictEqual(new Set(deal.hands.flat().map(key)).size, 52);
  const hand = deal.hands[0];
  for (let i = 1; i < hand.length; i++) {
    assert.ok(H.SUITS.indexOf(hand[i - 1].s) <= H.SUITS.indexOf(hand[i].s));
  }
});

test('passing directions cycle left, right, across, none', () => {
  const dirs = [0, 1, 2, 3].map((n) => H.deal(seeded(n), n).passDir);
  assert.deepStrictEqual(dirs, ['left', 'right', 'across', 'none']);
});

test('passed cards go to the right neighbour and nothing is lost', () => {
  const deal = H.deal(seeded(5), 0); // left
  const picks = [0, 1, 2, 3].map((s) => deal.hands[s].slice(0, 3));
  const after = H.passCards(deal.hands, 'left', picks);
  assert.deepStrictEqual(after.map((h) => h.length), [13, 13, 13, 13]);
  for (let s = 0; s < 4; s++) {
    const target = (s + 1) % 4;
    for (const c of picks[s]) assert.ok(after[target].some((x) => key(x) === key(c)));
  }
  assert.strictEqual(new Set(after.flat().map(key)).size, 52);
});

test('the holder of the 2 of clubs leads, and only the 2 of clubs is legal', () => {
  const deal = H.deal(seeded(9), 3); // no passing
  const st = H.startPlay(deal.hands, 'none', null);
  assert.ok(deal.hands[st.leader].some((c) => key(c) === key(C2)));
  assert.deepStrictEqual(H.legalCards(st, st.leader).map(key), [key(C2)]);
});

test('players must follow the led suit when they can', () => {
  const st = {
    hands: [[{ s: 'D', r: 5 }, { s: 'S', r: 9 }], [], [], []],
    trick: [{ seat: 1, card: { s: 'D', r: 14 } }],
    ledSuit: 'D',
    heartsBroken: false,
    firstTrick: false,
  };
  assert.deepStrictEqual(H.legalCards(st, 0).map(key), ['D5']);
});

test('hearts cannot be led before they are broken', () => {
  const hand = [{ s: 'H', r: 3 }, { s: 'C', r: 7 }];
  const st = { hands: [hand, [], [], []], trick: [], ledSuit: null, heartsBroken: false, firstTrick: false };
  assert.deepStrictEqual(H.legalCards(st, 0).map(key), ['C7']);
  const broken = { ...st, heartsBroken: true };
  assert.strictEqual(H.legalCards(broken, 0).length, 2);
});

test('playing a heart breaks hearts', () => {
  const st = { hands: [[{ s: 'H', r: 3 }], [], [], []], trick: [], ledSuit: null, heartsBroken: false, firstTrick: false, turn: 0 };
  const next = H.play(st, 0, { s: 'H', r: 3 });
  assert.strictEqual(next.heartsBroken, true);
});

test('the first trick cannot take points when a player can avoid them', () => {
  const st = {
    hands: [[{ s: 'D', r: 4 }, { s: 'H', r: 9 }, { s: 'S', r: 12 }], [], [], []],
    trick: [{ seat: 1, card: { s: 'C', r: 2 } }],
    ledSuit: 'C',
    heartsBroken: false,
    firstTrick: true,
  };
  assert.deepStrictEqual(H.legalCards(st, 0).map(key), ['D4']);
});

test('the highest card of the led suit wins the trick', () => {
  const trick = [
    { seat: 0, card: { s: 'C', r: 5 } },
    { seat: 1, card: { s: 'S', r: 14 } },
    { seat: 2, card: { s: 'C', r: 10 } },
    { seat: 3, card: { s: 'C', r: 9 } },
  ];
  assert.strictEqual(H.trickWinner(trick), 2);
});

test('the Queen of Spades is 13 points, each heart is 1', () => {
  assert.strictEqual(H.points({ s: 'S', r: 12 }), 13);
  assert.strictEqual(H.points({ s: 'H', r: 14 }), 1);
  assert.strictEqual(H.points({ s: 'S', r: 13 }), 0);
});

test('a full round with computer players is legal throughout and scores 26 points', () => {
  for (let n = 0; n < 40; n++) {
    const st = playRound(seeded(100 + n), n);
    assert.strictEqual(st.phase, 'done');
    assert.strictEqual(st.captured.flat().length, 52, 'every card is taken');
    assert.strictEqual(H.roundPoints(st.captured).reduce((a, b) => a + b, 0), 26);
  }
});

test('the game ends once someone reaches 100, and the lowest score wins', () => {
  assert.strictEqual(H.gameOver([99, 40, 10, 5]), false);
  assert.strictEqual(H.gameOver([100, 40, 10, 5]), true);
  assert.deepStrictEqual(H.winners([30, 12, 50, 12]), [1, 3]);
  assert.deepStrictEqual(H.addRound([10, 20, 30, 40], [1, 2, 3, 20]), [11, 22, 33, 60]);
});

console.log('hearts tests done');

test('shooting the moon gives everyone else 26', () => {
  const all = H.deck().filter((c) => H.points(c) > 0);
  const captured = [[], all, [], []];
  assert.strictEqual(H.moonShooter(captured), 1);
  assert.deepStrictEqual(H.roundScores(captured), [26, 0, 26, 26]);
});

test('without a moon, round scores are the points taken', () => {
  const captured = [[{ s: 'H', r: 2 }], [{ s: 'S', r: 12 }], [], []];
  assert.strictEqual(H.moonShooter(captured), -1);
  assert.deepStrictEqual(H.roundScores(captured), [1, 13, 0, 0]);
});
