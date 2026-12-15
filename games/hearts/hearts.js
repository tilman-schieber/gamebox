/* Hearts — the card game, for you and three computer opponents.
 *
 * Standard rules, without "shooting the moon":
 * - Each round, cards are passed left, right, across, then not at all.
 * - The holder of the 2 of clubs leads the first trick.
 * - Hearts cannot be led until a heart has been played (broken), unless a player has only hearts.
 * - Players must follow suit. Without the led suit, the first trick cannot take points.
 * - Hearts are 1 point each, the Queen of Spades is 13. The lowest score after someone reaches 100 wins.
 *
 * The rules live in `Hearts` (pure functions, no DOM) so they can be tested.
 */
(function () {
  'use strict';

  const SUITS = ['C', 'D', 'S', 'H'];
  const SUIT_SYMBOL = { C: '♣', D: '♦', S: '♠', H: '♥' };
  const RANK_NAME = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  const PASS_DIRS = ['left', 'right', 'across', 'none'];
  const TARGET = 100;
  const YOU = 0;

  const same = (a, b) => a.s === b.s && a.r === b.r;

  const Hearts = {
    SUITS,
    SUIT_SYMBOL,
    PASS_DIRS,
    TARGET,
    YOU,

    label(card) {
      return (RANK_NAME[card.r] || String(card.r)) + SUIT_SYMBOL[card.s];
    },

    points(card) {
      if (card.s === 'H') return 1;
      if (card.s === 'S' && card.r === 12) return 13;
      return 0;
    },

    deck() {
      const cards = [];
      for (const s of SUITS) for (let r = 2; r <= 14; r++) cards.push({ s, r });
      return cards;
    },

    shuffle(arr, rng = Math.random) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    },

    sortHand(hand) {
      return hand.slice().sort((a, b) => SUITS.indexOf(a.s) - SUITS.indexOf(b.s) || a.r - b.r);
    },

    /** Seat that receives the cards passed by `seat` in direction `dir`. */
    passTarget(seat, dir) {
      if (dir === 'left') return (seat + 1) % 4;
      if (dir === 'right') return (seat + 3) % 4;
      if (dir === 'across') return (seat + 2) % 4;
      return null;
    },

    /** Deal a round. Hands are sorted. The passing direction follows the round number. */
    deal(rng = Math.random, roundNo = 0) {
      const cards = Hearts.shuffle(Hearts.deck(), rng);
      const hands = [0, 1, 2, 3].map((seat) => Hearts.sortHand(cards.slice(seat * 13, seat * 13 + 13)));
      return { hands, passDir: PASS_DIRS[roundNo % 4] };
    },

    /** Move cards: picks[seat] is the three cards that seat passes. */
    passCards(hands, passDir, picks) {
      if (passDir === 'none') return hands;
      const next = hands.map((h) => h.filter((c) => !picks.some((p) => p.some((g) => same(g, c)))));
      for (let seat = 0; seat < 4; seat++) {
        next[Hearts.passTarget(seat, passDir)].push(...picks[seat]);
      }
      return next.map((h) => Hearts.sortHand(h));
    },

    /** Begin the play phase after passing. `picks` is null when the round has no passing. */
    startPlay(hands, passDir, picks, scores = [0, 0, 0, 0], roundNo = 0) {
      const dealt = picks ? Hearts.passCards(hands, passDir, picks) : hands;
      const leader = dealt.findIndex((h) => h.some((c) => c.s === 'C' && c.r === 2));
      return {
        hands: dealt,
        captured: [[], [], [], []],
        trick: [],          // [{ seat, card }] in the order played
        leader,
        turn: leader,
        ledSuit: null,
        heartsBroken: false,
        firstTrick: true,
        passDir,
        roundNo,
        scores,
        phase: 'play',
      };
    },

    /** Cards that `seat` may play now. */
    legalCards(st, seat) {
      const hand = st.hands[seat];
      if (st.trick.length === 0) {
        if (st.firstTrick) return hand.filter((c) => c.s === 'C' && c.r === 2);
        if (!st.heartsBroken) {
          const nonHearts = hand.filter((c) => c.s !== 'H');
          if (nonHearts.length) return nonHearts;
        }
        return hand;
      }
      const follow = hand.filter((c) => c.s === st.ledSuit);
      if (follow.length) return follow;
      if (st.firstTrick) {
        const clean = hand.filter((c) => Hearts.points(c) === 0);
        if (clean.length) return clean;
      }
      return hand;
    },

    /** Seat that wins a complete trick: highest card of the led suit. */
    trickWinner(trick) {
      const led = trick[0].card.s;
      let best = trick[0];
      for (const t of trick) {
        if (t.card.s === led && t.card.r > best.card.r) best = t;
      }
      return best.seat;
    },

    /** State after `seat` plays `card`. A full trick waits in `trick` until `collect`. */
    play(st, seat, card) {
      const hands = st.hands.map((h) => h.slice());
      hands[seat] = hands[seat].filter((c) => !same(c, card));
      const trick = [...st.trick, { seat, card }];
      return {
        ...st,
        hands,
        trick,
        ledSuit: st.trick.length === 0 ? card.s : st.ledSuit,
        heartsBroken: st.heartsBroken || card.s === 'H',
        turn: trick.length < 4 ? (seat + 1) % 4 : null,
      };
    },

    /** Give a finished trick to its winner. The round ends after the last trick. */
    collect(st) {
      const winner = Hearts.trickWinner(st.trick);
      const captured = st.captured.map((c) => c.slice());
      captured[winner].push(...st.trick.map((t) => t.card));
      const roundOver = st.hands.every((h) => h.length === 0);
      return {
        ...st,
        captured,
        trick: [],
        ledSuit: null,
        leader: winner,
        turn: roundOver ? null : winner,
        firstTrick: false,
        phase: roundOver ? 'done' : 'play',
      };
    },

    /** Points each seat takes in the round. They always total 26. */
    roundPoints(captured) {
      return captured.map((cards) => cards.reduce((sum, c) => sum + Hearts.points(c), 0));
    },

    addRound(scores, roundPoints) {
      return scores.map((s, i) => s + roundPoints[i]);
    },

    gameOver(scores) {
      return Math.max(...scores) >= TARGET;
    },

    winners(scores) {
      const best = Math.min(...scores);
      return scores.map((s, i) => (s === best ? i : -1)).filter((i) => i >= 0);
    },

    /** Three cards a computer opponent passes: the Queen of Spades, then high spades and hearts. */
    botPickPass(hand) {
      const score = (c) => {
        if (c.s === 'S' && c.r === 12) return 100;
        if (c.s === 'S' && c.r >= 13) return 60 + c.r;
        if (c.s === 'H') return 30 + c.r;
        return c.r;
      };
      return hand.slice().sort((a, b) => score(b) - score(a)).slice(0, 3);
    },

    /** The card a computer opponent plays. */
    botPlay(st, seat) {
      const legal = Hearts.legalCards(st, seat);
      const highest = (cards) => cards.reduce((best, c) => (c.r > best.r ? c : best));
      const lowest = (cards) => cards.reduce((best, c) => (c.r < best.r ? c : best));
      if (st.trick.length === 0) return lowest(legal);

      const led = st.ledSuit;
      let high = 0;
      for (const t of st.trick) if (t.card.s === led && t.card.r > high) high = t.card.r;
      const follow = legal.filter((c) => c.s === led);
      if (follow.length) {
        const under = follow.filter((c) => c.r < high);
        return under.length ? highest(under) : lowest(follow);
      }
      const qs = legal.find((c) => c.s === 'S' && c.r === 12);
      if (qs) return qs;
      const hearts = legal.filter((c) => c.s === 'H');
      return hearts.length ? highest(hearts) : highest(legal);
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Hearts;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const els = {
    table: document.getElementById('table'),
    scores: document.getElementById('scores'),
    status: document.getElementById('status'),
    pass: document.getElementById('pass'),
    nextRound: document.getElementById('next-round'),
    newGame: document.getElementById('new-game'),
  };
  const NAMES = ['You', 'Ada', 'Bo', 'Cy'];
  // Seats around the table: 0 bottom (you), 1 left, 2 top, 3 right.
  const POS = { 0: 'bottom', 1: 'left', 2: 'top', 3: 'right' };

  let scores = [0, 0, 0, 0];
  let roundNo = 0;
  let st = null;        // round state
  let selected = [];    // cards you have chosen to pass
  let timer = null;     // scheduled computer move or trick collection

  function cardEl(card, opts = {}) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'card' + (card.s === 'H' || card.s === 'D' ? ' red' : '');
    b.textContent = Hearts.label(card);
    b.disabled = !!opts.disabled;
    if (opts.selected) b.classList.add('selected');
    if (opts.playable) b.classList.add('playable');
    if (opts.onClick) b.addEventListener('click', opts.onClick);
    return b;
  }

  function renderScores() {
    els.scores.innerHTML = '';
    NAMES.forEach((name, i) => {
      const cell = document.createElement('div');
      cell.className = 'score' + (i === Hearts.YOU ? ' you' : '');
      const who = document.createElement('span');
      who.className = 'who';
      who.textContent = name;
      const total = document.createElement('span');
      total.className = 'total';
      total.textContent = scores[i];
      const round = document.createElement('span');
      round.className = 'round';
      if (st && st.captured) {
        const taken = Hearts.roundPoints(st.captured)[i];
        round.textContent = `+${taken} this round`;
      }
      cell.append(who, total, round);
      els.scores.appendChild(cell);
    });
  }

  function renderTable() {
    els.table.innerHTML = '';
    for (const seat of [2, 1, 3, 0]) {
      const area = document.createElement('div');
      area.className = `seat ${POS[seat]}`;
      const label = document.createElement('div');
      label.className = 'label';
      label.textContent = NAMES[seat];
      const hand = document.createElement('div');
      hand.className = 'hand';

      if (seat === Hearts.YOU) {
        const myTurn = st.phase === 'play' && st.turn === Hearts.YOU;
        const legal = myTurn ? Hearts.legalCards(st, Hearts.YOU) : [];
        const passing = st.phase === 'pass';
        for (const card of st.hands[Hearts.YOU]) {
          const chosen = selected.some((c) => same(c, card));
          const playable = legal.some((c) => same(c, card));
          hand.appendChild(cardEl(card, {
            selected: chosen,
            playable,
            disabled: !(playable || passing),
            onClick: () => onCardClick(card),
          }));
        }
      } else {
        for (let i = 0; i < st.hands[seat].length; i++) {
          const back = document.createElement('div');
          back.className = 'card back';
          hand.appendChild(back);
        }
      }
      area.append(label, hand);
      els.table.appendChild(area);
    }

    const middle = document.createElement('div');
    middle.className = 'trick';
    for (const { seat, card } of st.trick) {
      const slot = document.createElement('div');
      slot.className = `played ${POS[seat]}`;
      slot.appendChild(cardEl(card, { disabled: true }));
      middle.appendChild(slot);
    }
    els.table.appendChild(middle);
  }

  function roundSummary() {
    const pts = Hearts.roundPoints(st.captured);
    return `Round over. ${pts.map((p, i) => `${NAMES[i]} +${p}`).join(', ')}.`;
  }

  function statusText() {
    if (st.phase === 'pass') return `Pick 3 cards to pass ${st.passDir}.`;
    if (st.phase === 'done') {
      if (Hearts.gameOver(scores)) {
        const names = Hearts.winners(scores).map((i) => NAMES[i]).join(' and ');
        return `Game over. ${names} wins with ${Math.min(...scores)} points.`;
      }
      return roundSummary();
    }
    if (st.turn === Hearts.YOU) return st.trick.length === 0 ? 'Your turn: lead a card.' : 'Your turn.';
    return `${NAMES[st.turn]} is playing…`;
  }

  function render() {
    renderScores();
    renderTable();
    const passing = st.phase === 'pass';
    els.pass.hidden = !passing;
    els.pass.disabled = selected.length !== 3;
    els.nextRound.hidden = !(st.phase === 'done' && !Hearts.gameOver(scores));
    els.status.textContent = statusText();
  }

  function startRound() {
    const deal = Hearts.deal(Math.random, roundNo);
    selected = [];
    if (deal.passDir === 'none') {
      st = Hearts.startPlay(deal.hands, 'none', null, scores, roundNo);
    } else {
      st = {
        hands: deal.hands,
        passDir: deal.passDir,
        captured: [[], [], [], []],
        trick: [],
        phase: 'pass',
        scores,
        roundNo,
      };
    }
    render();
    schedule();
  }

  function confirmPass() {
    if (st.phase !== 'pass' || selected.length !== 3) return;
    const picks = [selected.slice()];
    for (let seat = 1; seat < 4; seat++) picks.push(Hearts.botPickPass(st.hands[seat]));
    st = Hearts.startPlay(st.hands, st.passDir, picks, scores, roundNo);
    selected = [];
    render();
    schedule();
  }

  function onCardClick(card) {
    if (st.phase === 'pass') {
      const i = selected.findIndex((c) => same(c, card));
      if (i >= 0) selected.splice(i, 1);
      else if (selected.length < 3) selected.push(card);
      render();
      return;
    }
    if (st.phase !== 'play' || st.turn !== Hearts.YOU) return;
    if (!Hearts.legalCards(st, Hearts.YOU).some((c) => same(c, card))) return;
    st = Hearts.play(st, Hearts.YOU, card);
    render();
    schedule();
  }

  /** Next step of the round: collect a finished trick, let a computer play, or wait for you. */
  function schedule() {
    if (timer || st.phase !== 'play') return;
    if (st.trick.length === 4) {
      timer = setTimeout(() => {
        timer = null;
        st = Hearts.collect(st);
        if (st.phase === 'done') {
          scores = Hearts.addRound(scores, Hearts.roundPoints(st.captured));
          roundNo++;
        }
        render();
        schedule();
      }, 900);
      return;
    }
    if (st.turn === Hearts.YOU) return;
    timer = setTimeout(() => {
      timer = null;
      const seat = st.turn;
      st = Hearts.play(st, seat, Hearts.botPlay(st, seat));
      render();
      schedule();
    }, 550);
  }

  function newGame() {
    if (timer) clearTimeout(timer);
    timer = null;
    scores = [0, 0, 0, 0];
    roundNo = 0;
    startRound();
  }

  els.pass.addEventListener('click', confirmPass);
  els.nextRound.addEventListener('click', startRound);
  els.newGame.addEventListener('click', newGame);

  newGame();
})();
