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
function playRound(rng, roundNo = 0, level = 'normal') {
  const deal = H.deal(rng, roundNo);
  const picks = deal.passDir === 'none' ? null : [0, 1, 2, 3].map((s) => H.botPickPass(deal.hands[s], level));
  let st = H.startPlay(deal.hands, deal.passDir, picks, [0, 0, 0, 0], roundNo);
  let guard = 0;
  while (st.phase !== 'done' && guard++ < 1000) {
    if (st.trick.length === 4) {
      st = H.collect(st);
      continue;
    }
    const seat = st.turn;
    const legal = H.legalCards(st, seat);
    const card = H.botPlay(st, seat, level);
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
  assert.strictEqual(H.gameOver([100, 40, 12, 12]), false, 'a shared lowest score plays on');
  assert.strictEqual(H.gameOver([104, 40, 12, 13]), true);
  assert.deepStrictEqual(H.winners([30, 12, 50, 12]), [1, 3]);
  assert.deepStrictEqual(H.addRound([10, 20, 30, 40], [1, 2, 3, 20]), [11, 22, 33, 60]);
});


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

test('winner text: one winner, or a proper plural', () => {
  const names = ['You', 'Ada', 'Bo', 'Cy'];
  assert.strictEqual(H.winnerText([0], names), 'You win!');
  assert.strictEqual(H.winnerText([1], names), 'Ada wins');
  assert.strictEqual(H.winnerText([1, 2], names), 'Ada and Bo win');
  assert.strictEqual(H.winnerText([0, 3], names), 'You and Cy win');
  assert.strictEqual(H.winnerText([1, 2, 3], names), 'Ada, Bo and Cy win');
});

test('every computer level plays only legal cards and passes three of its own', () => {
  for (const level of H.LEVELS) {
    for (let n = 0; n < 30; n++) {
      const st = playRound(seeded(500 + n), n, level);
      assert.strictEqual(H.roundPoints(st.captured).reduce((a, b) => a + b, 0), 26);
    }
    const hand = H.deal(seeded(3), 0).hands[1];
    const pass = H.botPickPass(hand, level);
    assert.strictEqual(pass.length, 3);
    assert.ok(pass.every((c) => hand.some((h) => key(h) === key(c))));
    assert.strictEqual(new Set(pass.map(key)).size, 3);
  }
});

test('collect remembers the last trick and who showed out of a suit', () => {
  let st = {
    hands: [[{ s: 'D', r: 2 }], [{ s: 'D', r: 3 }], [{ s: 'D', r: 4 }], [{ s: 'D', r: 5 }]],
    captured: [[], [], [], []], voids: ['', '', '', ''], firstTrick: false, heartsBroken: false,
    trick: [
      { seat: 0, card: { s: 'C', r: 5 } },
      { seat: 1, card: { s: 'H', r: 9 } },
      { seat: 2, card: { s: 'C', r: 10 } },
      { seat: 3, card: { s: 'C', r: 3 } },
    ],
  };
  st = H.collect(st);
  assert.strictEqual(st.lastTrick.winner, 2);
  assert.strictEqual(st.lastTrick.trick.length, 4);
  assert.deepStrictEqual(st.voids, ['', 'C', '', '']);
});

const S = (s, r) => ({ s, r });
const table = (hand, trick, extra = {}) => ({
  hands: [hand, [S('C', 2)], [S('C', 3)], [S('C', 4)]],
  captured: [[], [], [], []], voids: ['', '', '', ''],
  trick, ledSuit: trick.length ? trick[0].card.s : null, heartsBroken: true, firstTrick: false, ...extra,
});

test('smarter players throw the Queen of Spades and high hearts when they cannot follow', () => {
  const hand = [S('S', 12), S('H', 13), S('D', 3)];
  const trick = [{ seat: 1, card: S('C', 9) }];
  for (const level of ['normal', 'hard']) {
    assert.deepStrictEqual(H.botPlay(table(hand, trick), 0, level), S('S', 12));
    assert.deepStrictEqual(H.botPlay(table([S('H', 13), S('H', 2), S('D', 3)], trick), 0, level), S('H', 13));
  }
});

test('smarter players duck under the winning card, and drop the Queen under a King', () => {
  const trick = [{ seat: 1, card: S('D', 10) }];
  assert.deepStrictEqual(H.botPlay(table([S('D', 4), S('D', 9), S('D', 13)], trick), 0, 'normal'), S('D', 9));
  const spades = [{ seat: 1, card: S('S', 13) }];
  assert.deepStrictEqual(H.botPlay(table([S('S', 3), S('S', 12)], spades), 0, 'hard'), S('S', 12));
});

test('smarter players do not lead the Queen or a high spade, and do not lead their lowest card blindly', () => {
  const hand = [S('S', 12), S('S', 14), S('C', 2), S('D', 6), S('D', 7), S('D', 8), S('D', 9)];
  for (const level of ['normal', 'hard']) {
    const c = H.botPlay(table(hand, []), 0, level);
    assert.ok(!(c.s === 'S' && c.r >= 12), `${level} led ${H.label(c)}`);
  }
  // Without the Queen, a small spade smokes her out rather than the lowest card overall.
  const c = H.botPlay(table([S('S', 5), S('C', 2), S('C', 3), S('C', 4), S('C', 7)], []), 0, 'normal');
  assert.deepStrictEqual(c, S('S', 5));
});

test('smarter players try to stop a moon shot by taking a trick with points', () => {
  // Ada has taken all 18 points so far and is winning a trick with a heart in it.
  const captured = [[], [S('S', 12), S('H', 2), S('H', 3), S('H', 4), S('H', 5), S('H', 6)], [], []];
  const trick = [{ seat: 1, card: S('C', 10) }, { seat: 2, card: S('H', 9) }];
  const hand = [S('C', 3), S('C', 12), S('C', 14)];
  const st = table(hand, trick, { captured });
  assert.deepStrictEqual(H.botPlay(st, 0, 'normal'), S('C', 12), 'takes it as cheaply as it can');
  assert.deepStrictEqual(H.botPlay(st, 0, 'easy'), S('C', 3), 'easy just ducks');
});

test('matchDeal: the same seed and round give the same deal, rounds differ', () => {
  assert.deepStrictEqual(H.matchDeal(77, 2), H.matchDeal(77, 2));
  assert.notDeepStrictEqual(H.matchDeal(77, 2).hands, H.matchDeal(77, 3).hands);
  assert.strictEqual(H.matchDeal(77, 2).passDir, 'across');
});

test('stronger levels take fewer points against weaker ones', () => {
  const avg = (me, them) => {
    const rng = seeded(4242);
    let mine = 0;
    for (let n = 0; n < 300; n++) {
      const deal = H.deal(rng, n);
      const levels = [me, them, them, them];
      const picks = deal.passDir === 'none' ? null : [0, 1, 2, 3].map((s) => H.botPickPass(deal.hands[s], levels[s]));
      let st = H.startPlay(deal.hands, deal.passDir, picks, [0, 0, 0, 0], n);
      while (st.phase !== 'done') {
        if (st.trick.length === 4) st = H.collect(st);
        else st = H.play(st, st.turn, H.botPlay(st, st.turn, levels[st.turn]));
      }
      mine += H.roundScores(st.captured)[0];
    }
    return mine / 300;
  };
  assert.ok(avg('normal', 'easy') < avg('easy', 'easy'));
  assert.ok(avg('hard', 'normal') < avg('normal', 'normal'));
});
