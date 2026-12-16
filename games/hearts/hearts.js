/* Hearts — the card game, for you and three computer opponents.
 *
 * Standard rules:
 * - Each round, cards are passed left, right, across, then not at all.
 * - The holder of the 2 of clubs leads the first trick.
 * - Hearts cannot be led until a heart has been played (broken), unless a player has only hearts.
 * - Players must follow suit. Without the led suit, the first trick cannot take points.
 * - Hearts are 1 point each, the Queen of Spades is 13. The lowest score after someone reaches 100 wins.
 * - Taking all 26 points "shoots the moon": that player scores 0 and everyone else 26.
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

    /** Seat that took all 26 points ("shot the moon"), or -1. */
    moonShooter(captured) {
      return Hearts.roundPoints(captured).indexOf(26);
    },

    /** Points added to each score for the round. Shooting the moon gives everyone else 26 instead. */
    roundScores(captured) {
      const shooter = Hearts.moonShooter(captured);
      if (shooter < 0) return Hearts.roundPoints(captured);
      return [0, 1, 2, 3].map((seat) => (seat === shooter ? 0 : 26));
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
    hand: document.getElementById('hand'),
    status: document.getElementById('status'),
    newGame: document.getElementById('new-game'),
  };
  const NAMES = ['You', 'Ada', 'Bo', 'Cy'];
  // Seats around the table: 0 bottom (you), 1 left, 2 top, 3 right.
  const POS = ['bottom', 'left', 'top', 'right'];
  const PASS_ARROW = { left: '←', right: '→', across: '↑' };
  const PLAY_DELAY = 600;   // a computer's thinking time
  const SHOW_TRICK = 900;   // how long a full trick stays before it is collected
  const SWEEP = 350;        // the trick sliding to its winner; matches the CSS

  let scores = [0, 0, 0, 0];
  let roundNo = 0;
  let st = null;        // round state
  let selected = [];    // cards you have chosen to pass
  let received = [];    // cards passed to you this round, shown until you play
  let timer = null;     // scheduled computer move or trick collection
  let fresh = null;     // the card just played, which flies in
  let sweeping = false; // the full trick is sliding to its winner

  const key = (c) => c.s + c.r;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /** A card face: rank and suit in the corner, a large suit in the middle. */
  function cardFace(card, tag = 'div') {
    const c = el(tag, 'card' + (card.s === 'H' || card.s === 'D' ? ' red' : ''));
    const rank = Hearts.label(card).slice(0, -1);
    const suit = Hearts.SUIT_SYMBOL[card.s];
    const corner = el('span', 'corner');
    corner.append(el('span', 'rank', rank), el('span', 'suit', suit));
    c.append(corner, el('span', 'pip', suit));
    c.setAttribute('aria-label', Hearts.label(card));
    return c;
  }

  function seatBadge(seat) {
    const pts = st.captured ? Hearts.roundPoints(st.captured)[seat] : 0;
    const badge = el('div', `seat ${POS[seat]}`);
    if (st.phase === 'play' && st.turn === seat && !sweeping) badge.classList.add('turn');
    const avatar = el('div', 'avatar', NAMES[seat][0]);
    const meta = el('div', 'meta');
    meta.append(el('span', 'name', NAMES[seat]));
    const score = el('span', 'score', String(scores[seat]));
    if (pts) score.append(el('span', 'taken', ` +${pts}`));
    meta.append(score);
    badge.append(avatar, meta);
    const left = st.hands[seat].length;
    if (seat !== Hearts.YOU && left > 0) {
      const backs = el('div', 'backs');
      for (let i = 0; i < Math.min(left, 5); i++) backs.append(el('span', 'cardback'));
      backs.append(el('span', 'count', String(left)));
      badge.append(backs);
    }
    return badge;
  }

  function renderCenter() {
    const center = el('div', 'center');

    if (st.phase === 'pass') {
      const box = el('div', 'panel');
      box.append(el('div', 'arrow', PASS_ARROW[st.passDir]));
      box.append(el('p', null, `Pass 3 cards ${st.passDir === 'across' ? 'across to Bo' : `to the ${st.passDir}`}`));
      const btn = el('button', 'btn', selected.length === 3 ? 'Pass cards' : `Pick ${3 - selected.length} more`);
      btn.type = 'button';
      btn.disabled = selected.length !== 3;
      btn.addEventListener('click', confirmPass);
      box.append(btn);
      center.append(box);
      return center;
    }

    if (st.phase === 'done') {
      center.append(roundPanel());
      return center;
    }

    const winner = st.trick.length === 4 ? Hearts.trickWinner(st.trick) : -1;
    for (const { seat, card } of st.trick) {
      const c = cardFace(card);
      c.classList.add('played', POS[seat]);
      if (fresh && key(fresh) === key(card)) c.classList.add('fresh');
      if (seat === winner) c.classList.add('winner');
      if (sweeping) c.classList.add('sweep', 'to-' + POS[winner]);
      center.append(c);
    }
    return center;
  }

  /** Points for the round just played, and the button to go on. */
  function roundPanel() {
    const box = el('div', 'panel summary');
    const over = Hearts.gameOver(scores);
    const shooter = Hearts.moonShooter(st.captured);
    const pts = Hearts.roundScores(st.captured);
    if (over) {
      const win = Hearts.winners(scores);
      box.append(el('h2', null, win.includes(Hearts.YOU) ? 'You win!' : `${win.map((i) => NAMES[i]).join(' & ')} wins`));
    } else {
      box.append(el('h2', null, `Round ${roundNo}`));
    }
    if (shooter >= 0) box.append(el('p', 'moon', `${NAMES[shooter]} shot the moon! 🌙`));
    const list = el('ol', 'standings');
    const order = [0, 1, 2, 3].sort((a, b) => scores[a] - scores[b]);
    for (const seat of order) {
      const li = el('li', seat === Hearts.YOU ? 'you' : null);
      li.append(el('span', 'who', NAMES[seat]), el('span', 'plus', pts[seat] ? `+${pts[seat]}` : '–'),
        el('span', 'sum', String(scores[seat])));
      list.append(li);
    }
    box.append(list);
    const btn = el('button', 'btn', over ? 'New game' : 'Next round');
    btn.type = 'button';
    btn.addEventListener('click', over ? newGame : startRound);
    box.append(btn);
    return box;
  }

  function renderHand() {
    els.hand.innerHTML = '';
    const myTurn = st.phase === 'play' && st.turn === Hearts.YOU && !sweeping;
    const legal = myTurn ? Hearts.legalCards(st, Hearts.YOU) : [];
    const passing = st.phase === 'pass';
    els.hand.classList.toggle('my-turn', myTurn);
    for (const card of st.hands[Hearts.YOU]) {
      const slot = el('div', 'slot');
      const c = cardFace(card, 'button');
      c.type = 'button';
      const playable = passing || legal.some((x) => same(x, card));
      c.disabled = !playable;
      if (playable) c.classList.add('playable');
      if (myTurn && !playable) c.classList.add('dim');
      if (selected.some((x) => same(x, card))) c.classList.add('selected');
      if (received.some((x) => same(x, card))) c.classList.add('received');
      c.addEventListener('click', () => onCardClick(card));
      slot.append(c);
      els.hand.append(slot);
    }
  }

  function statusText() {
    if (st.phase === 'pass') return 'Choose three cards to pass.';
    if (st.phase === 'done') return '';
    if (sweeping || st.trick.length === 4) {
      const w = Hearts.trickWinner(st.trick);
      return w === Hearts.YOU ? 'You take the trick.' : `${NAMES[w]} takes the trick.`;
    }
    if (st.turn === Hearts.YOU) {
      if (st.firstTrick && st.trick.length === 0) return 'Your lead: play the 2♣.';
      if (st.trick.length === 0) return st.heartsBroken ? 'Your lead.' : 'Your lead. Hearts are not broken yet.';
      return 'Your turn.';
    }
    return `${NAMES[st.turn]} is thinking…`;
  }

  function render() {
    els.table.innerHTML = '';
    for (const seat of [2, 1, 3, 0]) els.table.append(seatBadge(seat));
    els.table.append(renderCenter());
    if (st.heartsBroken && st.phase === 'play') els.table.append(el('div', 'broken', '♥ broken'));
    renderHand();
    els.status.textContent = statusText();
  }

  function startRound() {
    const deal = Hearts.deal(Math.random, roundNo);
    selected = [];
    received = [];
    fresh = null;
    if (deal.passDir === 'none') {
      st = Hearts.startPlay(deal.hands, 'none', null, scores, roundNo);
    } else {
      st = { hands: deal.hands, passDir: deal.passDir, captured: null, trick: [], phase: 'pass', scores, roundNo };
    }
    render();
    schedule();
  }

  function confirmPass() {
    if (st.phase !== 'pass' || selected.length !== 3) return;
    const picks = [selected.slice()];
    for (let seat = 1; seat < 4; seat++) picks.push(Hearts.botPickPass(st.hands[seat]));
    // Remember the three cards passed to you, so they stand out until you play.
    const from = [1, 2, 3].find((s) => Hearts.passTarget(s, st.passDir) === Hearts.YOU);
    received = picks[from].slice();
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
    if (st.phase !== 'play' || st.turn !== Hearts.YOU || sweeping) return;
    if (!Hearts.legalCards(st, Hearts.YOU).some((c) => same(c, card))) return;
    st = Hearts.play(st, Hearts.YOU, card);
    fresh = card;
    received = [];
    render();
    schedule();
  }

  function later(fn, ms) {
    timer = setTimeout(() => { timer = null; fn(); }, ms);
  }

  /** Next step of the round: collect a finished trick, let a computer play, or wait for you. */
  function schedule() {
    if (timer || st.phase !== 'play') return;
    if (st.trick.length === 4) {
      later(() => {
        sweeping = true;
        render();
        later(() => {
          sweeping = false;
          fresh = null;
          st = Hearts.collect(st);
          if (st.phase === 'done') {
            scores = Hearts.addRound(scores, Hearts.roundScores(st.captured));
            roundNo++;
          }
          render();
          schedule();
        }, SWEEP);
      }, SHOW_TRICK);
      return;
    }
    if (st.turn === Hearts.YOU) return;
    later(() => {
      const seat = st.turn;
      const card = Hearts.botPlay(st, seat);
      st = Hearts.play(st, seat, card);
      fresh = card;
      render();
      schedule();
    }, PLAY_DELAY);
  }

  function newGame() {
    if (timer) clearTimeout(timer);
    timer = null;
    sweeping = false;
    scores = [0, 0, 0, 0];
    roundNo = 0;
    startRound();
  }

  els.newGame.addEventListener('click', newGame);

  newGame();
})();
