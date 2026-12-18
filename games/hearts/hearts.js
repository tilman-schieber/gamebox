/* Hearts — the card game, for you and three computer opponents.
 *
 * Standard rules:
 * - Each round, cards are passed left, right, across, then not at all.
 * - The holder of the 2 of clubs leads the first trick.
 * - Hearts cannot be led until a heart has been played (broken), unless a player has only hearts.
 * - Players must follow suit. Without the led suit, the first trick cannot take points.
 * - Hearts are 1 point each, the Queen of Spades is 13. The lowest score after someone reaches 100 wins;
 *   if the lowest score is shared, more rounds are played until one player is lowest (a common house rule).
 * - Taking all 26 points "shoots the moon": that player scores 0 and everyone else 26.
 *
 * The rules live in `Hearts` (pure functions, no DOM) so they can be tested.
 */
(function () {
  'use strict';

  // The shared helpers (seeded rng, daily seeds): a global in the browser, a module in Node tests.
  const Gamebox = (typeof window !== 'undefined' && window.Gamebox) ||
    (typeof require === 'function' ? require('../shared/gamebox.js') : null);

  const SUITS = ['C', 'D', 'S', 'H'];
  const SUIT_SYMBOL = { C: '♣', D: '♦', S: '♠', H: '♥' };
  const RANK_NAME = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  const PASS_DIRS = ['left', 'right', 'across', 'none'];
  const TARGET = 100;
  const YOU = 0;

  const same = (a, b) => a.s === b.s && a.r === b.r;
  const isQueen = (c) => c.s === 'S' && c.r === 12;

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

    /**
     * The deal of round `roundNo` in a match with seed `seed`. Every round has its own seed, so a
     * saved match needs no random state, and the daily match deals the same cards for everyone.
     */
    matchDeal(seed, roundNo) {
      return Hearts.deal(Gamebox.rng(Gamebox.hash(`hearts:${seed}:${roundNo}`)), roundNo);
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
        lastTrick: null,    // { trick, winner } of the trick taken last, for the "Last trick" view
        voids: ['', '', '', ''], // suits each seat has shown it does not hold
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
      // Anyone who did not follow suit has none of it left: careful players remember that.
      const led = st.trick[0].card.s;
      const voids = (st.voids || ['', '', '', '']).map((v, seat) =>
        (st.trick.some((t) => t.seat === seat && t.card.s !== led) && !v.includes(led) ? v + led : v));
      const roundOver = st.hands.every((h) => h.length === 0);
      return {
        ...st,
        captured,
        trick: [],
        lastTrick: { trick: st.trick, winner },
        voids,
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

    /**
     * The match ends once someone reaches 100 and exactly one player has the lowest score;
     * with a shared lowest score another round is played.
     */
    gameOver(scores) {
      return Math.max(...scores) >= TARGET && Hearts.winners(scores).length === 1;
    },

    winners(scores) {
      const best = Math.min(...scores);
      return scores.map((s, i) => (s === best ? i : -1)).filter((i) => i >= 0);
    },

    /** "You win!", "Ada wins", "Ada and Bo win", "Ada, Bo and Cy win". */
    winnerText(seats, names) {
      if (seats.length === 1) return seats[0] === YOU ? 'You win!' : `${names[seats[0]]} wins`;
      const list = seats.map((s) => (s === YOU ? 'You' : names[s]));
      return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]} win`;
    },

    /** Computer strength: Easy plays the obvious card; Normal plays sensibly; Hard also remembers the cards. */
    LEVELS: ['easy', 'normal', 'hard'],

    /**
     * Three cards a computer opponent passes. Easy: the Queen of Spades, then high spades and hearts.
     * Normal/Hard also pass an Ace or King of spades that has too few small spades to hide behind,
     * and the cards of a short side suit, to be able to throw points on it later. Hard keeps the Queen
     * when it has plenty of small spades to protect her.
     */
    botPickPass(hand, level = 'normal') {
      if (level === 'easy') {
        const score = (c) => {
          if (c.s === 'S' && c.r === 12) return 100;
          if (c.s === 'S' && c.r >= 13) return 60 + c.r;
          if (c.s === 'H') return 30 + c.r;
          return c.r;
        };
        return hand.slice().sort((a, b) => score(b) - score(a)).slice(0, 3);
      }
      const count = (suit) => hand.filter((c) => c.s === suit).length;
      const lowSpades = hand.filter((c) => c.s === 'S' && c.r < 12).length;
      const hasQueen = hand.some(isQueen);
      const keepQueen = level === 'hard' && lowSpades >= 4;
      const score = (c) => {
        if (isQueen(c)) return keepQueen ? 0 : 100;
        if (c.s === 'S' && c.r > 12) return hasQueen && keepQueen ? c.r : lowSpades < 3 || hasQueen ? 80 + c.r : 30 + c.r;
        if (c.s === 'H') return c.r >= 10 ? 40 + c.r : c.r;
        // A short club or diamond suit: passing it leaves a void.
        if (c.s !== 'S' && count(c.s) <= 2) return 25 + c.r;
        return c.r;
      };
      return hand.slice().sort((a, b) => score(b) - score(a)).slice(0, 3);
    },

    /** The card a computer opponent plays; always one of `legalCards`. */
    botPlay(st, seat, level = 'normal') {
      const legal = Hearts.legalCards(st, seat);
      if (legal.length === 1) return legal[0];
      const highest = (cards) => cards.reduce((best, c) => (c.r > best.r ? c : best));
      const lowest = (cards) => cards.reduce((best, c) => (c.r < best.r ? c : best));

      if (level === 'easy') {
        if (st.trick.length === 0) return lowest(legal);
        let high = 0;
        for (const t of st.trick) if (t.card.s === st.ledSuit && t.card.r > high) high = t.card.r;
        const follow = legal.filter((c) => c.s === st.ledSuit);
        if (follow.length) {
          const under = follow.filter((c) => c.r < high);
          return under.length ? highest(under) : lowest(follow);
        }
        const qs = legal.find(isQueen);
        if (qs) return qs;
        const hearts = legal.filter((c) => c.s === 'H');
        return hearts.length ? highest(hearts) : highest(legal);
      }

      const hard = level === 'hard';
      const hand = st.hands[seat];
      // Cards known to be gone: Normal only sees the trick on the table, Hard remembers every trick.
      const gone = [...st.trick.map((t) => t.card), ...(hard ? (st.captured || []).flat() : [])];
      const isOut = (c) => !hand.some((h) => same(h, c)) && !gone.some((g) => same(g, c));
      const queenOut = isOut({ s: 'S', r: 12 });
      const holdQueen = hand.some(isQueen);
      const count = (suit) => hand.filter((c) => c.s === suit).length;

      // A moon shot in the making: one other player has taken every point so far, and plenty of them.
      const taken = st.captured ? Hearts.roundPoints(st.captured) : [0, 0, 0, 0];
      const takers = taken.filter((p) => p > 0).length;
      const total = taken.reduce((a, b) => a + b, 0);
      const shooter = takers === 1 && total >= 10 && taken.indexOf(total) !== seat ? taken.indexOf(total) : -1;

      if (st.trick.length === 0) {
        // Leading: a low card that others will have to beat, ideally from a short suit,
        // never the Queen or a spade above her while she is still out; small spades smoke her out.
        const risk = (c) => {
          let r = c.r;
          if (isQueen(c)) r += 100;
          if (c.s === 'S' && c.r > 12 && queenOut) r += 60;
          if (c.s === 'S' && c.r < 12 && queenOut && !holdQueen) r -= 6;
          if (c.s === 'H') r += 3;
          r += count(c.s) * 0.5;
          if (hard) {
            const higher = Hearts.deck().filter((x) => x.s === c.s && x.r > c.r && isOut(x)).length;
            if (higher === 0) r += 30; // it would surely win the trick
            // Someone with no cards of this suit could throw points on it.
            if ([1, 2, 3].some((k) => (st.voids || [])[(seat + k) % 4] && st.voids[(seat + k) % 4].includes(c.s))) r += 8;
          } else if (c.r >= 11) {
            r += 8;
          }
          return r;
        };
        return legal.reduce((best, c) => (risk(c) < risk(best) ? c : best));
      }

      const led = st.ledSuit;
      let high = 0;
      let winnerSeat = -1;
      for (const t of st.trick) {
        if (t.card.s === led && t.card.r > high) { high = t.card.r; winnerSeat = t.seat; }
      }
      const trickPoints = st.trick.reduce((sum, t) => sum + Hearts.points(t.card), 0);
      const last = st.trick.length === 3;
      const follow = legal.filter((c) => c.s === led);

      if (follow.length) {
        // Stop a moon shot: take a trick with points off the shooter, as cheaply as possible.
        if (shooter >= 0 && winnerSeat === shooter && trickPoints > 0) {
          const over = follow.filter((c) => c.r > high && !isQueen(c));
          if (over.length) return lowest(over);
        }
        // Duck: the highest card that still loses (this also drops the Queen under a King or Ace).
        const under = follow.filter((c) => c.r < high);
        if (under.length) return highest(under);
        const noQueen = follow.filter((c) => !isQueen(c));
        const pool = noQueen.length ? noQueen : follow;
        // Last to play and winning anyway: get rid of the highest card, if the trick is clean or not.
        if (last) return highest(pool);
        // Others still play: the lowest, and not the Ace or King of spades while the Queen is out.
        const safe = led === 'S' && queenOut ? pool.filter((c) => c.r < 12) : [];
        return lowest(safe.length ? safe : pool);
      }

      // Cannot follow: a chance to throw away trouble, unless that feeds a moon shot.
      if (shooter >= 0 && winnerSeat === shooter) {
        const clean = legal.filter((c) => Hearts.points(c) === 0);
        if (clean.length) return highest(clean);
        return lowest(legal);
      }
      const queen = legal.find(isQueen);
      if (queen) return queen;
      const bigSpade = legal.filter((c) => c.s === 'S' && c.r > 12);
      if (bigSpade.length && queenOut) return highest(bigSpade);
      const hearts = legal.filter((c) => c.s === 'H');
      if (hearts.length && (hearts.some((c) => c.r >= 10) || count('H') >= count('C') + count('D'))) return highest(hearts);
      // Otherwise a high card from a short suit, to empty it.
      const value = (c) => c.r - count(c.s) * 0.8 + (c.s === 'H' ? 2 : 0);
      return legal.reduce((best, c) => (value(c) > value(best) ? c : best));
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Hearts;
  }

  if (typeof document === 'undefined') return;

  // ---------------------------------------------------------------- UI

  const store = Gamebox.init({
    id: 'hearts',
    title: 'Hearts',
    metric: { label: 'Best final score', better: 'low', format: String },
    modes: { match: 'Match', daily: 'Daily' },
    daily: true,
    onReset: () => renderInfo(),
  });

  const $ = (id) => document.getElementById(id);
  const els = {
    table: $('table'),
    hand: $('hand'),
    status: $('status'),
    newGame: $('new-game'),
    tabs: [...document.querySelectorAll('.tab[data-mode]')],
    level: $('level'),
    levelLabel: $('level-label'),
    speed: $('speed'),
    modeName: $('mode-name'),
    round: $('round'),
    best: $('best'),
    bestStat: $('best-stat'),
    moons: $('moons'),
    moonsStat: $('moons-stat'),
    result: $('result'),
    wrap: $('table-wrap'),
  };
  const NAMES = ['You', 'Ada', 'Bo', 'Cy'];
  // Seats around the table: 0 bottom (you), 1 left, 2 top, 3 right.
  const POS = ['bottom', 'left', 'top', 'right'];
  const PASS_ARROW = { left: '←', right: '→', across: '↑' };
  const PLAY_DELAY = 600;   // a computer's thinking time
  const SHOW_TRICK = 900;   // how long a full trick stays before it is collected
  const SWEEP = 350;        // the trick sliding to its winner; matches the CSS
  const DAILY_LEVEL = 'normal'; // everyone plays the daily against the same opponents

  let mode = 'free';    // 'free' or 'daily'
  let dailyKey = null;
  let seed = 0;         // the match's seed: every round's deal comes from it
  let scores = [0, 0, 0, 0];
  let roundNo = 0;
  let st = null;        // round state
  let selected = [];    // cards you have chosen to pass
  let received = [];    // cards passed to you this round, shown until you play
  let timer = null;     // scheduled computer move or trick collection
  let fresh = null;     // the card just played, which flies in
  let sweeping = false; // the full trick is sliding to its winner
  let over = false;     // the match has ended
  let showLast = false; // the last trick is shown
  let handFocus = 0;    // index of the hand card in the Tab order
  let hideResult = () => { els.result.hidden = true; };

  const key = (c) => c.s + c.r;
  const level = () => (mode === 'daily' ? DAILY_LEVEL : els.level.value);
  const speed = () => (els.speed.value === 'fast' ? 0.4 : 1);
  const saveName = () => (mode === 'daily' ? 'match-daily' : 'match-free');
  const modeId = () => (mode === 'daily' ? 'daily' : 'match');
  const started = () => !over && !!st && (roundNo > 0 || (st.phase === 'play' && (st.trick.length > 0 || st.captured.some((c) => c.length))));

  // ---------- saving

  function saveMatch() {
    if (!st) return;
    store.set(saveName(), { seed, scores, roundNo, st, selected, received, over, date: mode === 'daily' ? dailyKey : null });
  }

  function restore(saved) {
    if (!saved || !saved.st || !Array.isArray(saved.scores)) return false;
    seed = saved.seed;
    scores = saved.scores;
    roundNo = saved.roundNo || 0;
    st = saved.st;
    selected = saved.selected || [];
    received = saved.received || [];
    over = !!saved.over;
    return true;
  }

  // ---------- drawing

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  const SPOKEN_RANK = { 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace' };
  const SPOKEN_SUIT = { C: 'clubs', D: 'diamonds', S: 'spades', H: 'hearts' };
  const cardName = (c) => `${SPOKEN_RANK[c.r] || c.r} of ${SPOKEN_SUIT[c.s]}`;

  /** A card face: rank and suit in the corner, a large suit in the middle. */
  function cardFace(card, tag = 'div') {
    const c = el(tag, 'card' + (card.s === 'H' || card.s === 'D' ? ' red' : ''));
    const rank = Hearts.label(card).slice(0, -1);
    const suit = Hearts.SUIT_SYMBOL[card.s];
    const corner = el('span', 'corner');
    corner.append(el('span', 'rank', rank), el('span', 'suit', suit));
    c.append(corner, el('span', 'pip', suit));
    c.setAttribute('aria-label', cardName(card));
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
    if (st.phase === 'play') {
      const taken = el('span', 'taken' + (pts ? '' : ' none'), ` +${pts}`);
      taken.title = 'Points taken this round';
      score.append(taken);
    }
    meta.append(score);
    badge.append(avatar, meta);
    badge.setAttribute('aria-label', `${NAMES[seat]}: ${scores[seat]} points${st.phase === 'play' ? `, ${pts} taken this round` : ''}`);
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
      btn.disabled = selected.length !== 3 || over;
      btn.addEventListener('click', confirmPass);
      box.append(btn);
      center.append(box);
      return center;
    }

    if (st.phase === 'done') {
      if (!over) center.append(roundPanel());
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

  /** The standings: everyone's score, lowest first, with the points of the round just played. */
  function standings(pts) {
    const list = el('ol', 'standings');
    const order = [0, 1, 2, 3].sort((a, b) => scores[a] - scores[b]);
    for (const seat of order) {
      const li = el('li', seat === Hearts.YOU ? 'you' : null);
      li.append(el('span', 'who', NAMES[seat]), el('span', 'plus', pts && pts[seat] ? `+${pts[seat]}` : '–'),
        el('span', 'sum', String(scores[seat])));
      list.append(li);
    }
    return list;
  }

  /** Points for the round just played, and the button to go on. */
  function roundPanel() {
    const box = el('div', 'panel summary');
    const shooter = Hearts.moonShooter(st.captured);
    box.append(el('h2', null, `Round ${roundNo}`));
    if (shooter >= 0) box.append(el('p', 'moon', `${shooter === Hearts.YOU ? 'You' : NAMES[shooter]} shot the moon! 🌙`));
    if (Math.max(...scores) >= Hearts.TARGET) box.append(el('p', 'tie', 'The lowest score is shared: one more round.'));
    box.append(standings(Hearts.roundScores(st.captured)));
    const btn = el('button', 'btn', 'Next round');
    btn.type = 'button';
    btn.addEventListener('click', startRound);
    box.append(btn);
    return box;
  }

  /** The small view of the trick taken last. */
  function lastTrickView() {
    const box = el('div', 'last-trick');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Last trick');
    const lt = st.lastTrick;
    box.append(el('p', 'last-title', `Last trick: ${lt.winner === Hearts.YOU ? 'you' : NAMES[lt.winner]} took it`));
    const row = el('div', 'last-cards');
    for (const { seat, card } of lt.trick) {
      const cell = el('div', 'last-cell' + (seat === lt.winner ? ' won' : ''));
      cell.append(cardFace(card), el('span', null, NAMES[seat]));
      row.append(cell);
    }
    box.append(row);
    return box;
  }

  function renderTable() {
    els.table.innerHTML = '';
    for (const seat of [2, 1, 3, 0]) els.table.append(seatBadge(seat));
    els.table.append(renderCenter());
    if (st.heartsBroken && st.phase === 'play') els.table.append(el('div', 'broken', '♥ broken'));
    if (st.phase === 'play' && st.lastTrick) {
      const b = el('button', 'last-btn', showLast ? 'Hide trick' : 'Last trick');
      b.type = 'button';
      b.title = 'Show the last trick (L)';
      b.setAttribute('aria-expanded', String(showLast));
      b.addEventListener('click', () => { showLast = !showLast; renderTable(); });
      els.table.append(b);
      if (showLast) els.table.append(lastTrickView());
    }
  }

  /** Why you cannot play a card now, or '' if you can. */
  function whyNot(card) {
    if (st.phase !== 'play') return '';
    if (st.turn !== Hearts.YOU || sweeping || st.trick.length === 4) return 'wait for your turn';
    if (Hearts.legalCards(st, Hearts.YOU).some((c) => same(c, card))) return '';
    if (st.trick.length === 0) {
      if (st.firstTrick) return 'lead the 2 of clubs first';
      return 'hearts are not broken yet';
    }
    if (st.hands[Hearts.YOU].some((c) => c.s === st.ledSuit)) return `you must follow ${SPOKEN_SUIT[st.ledSuit]}`;
    return 'no points on the first trick';
  }

  /**
   * Your hand. It is rebuilt after every play; the focus stays on the same card, or on its
   * neighbour once it has been played. Only one card is in the Tab order (arrows move along).
   */
  function renderHand() {
    const active = document.activeElement;
    const hadFocus = !!(active && els.hand.contains(active));
    const focusKey = hadFocus ? active.dataset.key : null;
    els.hand.innerHTML = '';
    const myTurn = st.phase === 'play' && st.turn === Hearts.YOU && !sweeping && st.trick.length < 4 && !over;
    const passing = st.phase === 'pass' && !over;
    els.hand.classList.toggle('my-turn', myTurn);
    const hand = st.hands[Hearts.YOU];
    const keys = hand.map(key);
    if (focusKey && keys.includes(focusKey)) handFocus = keys.indexOf(focusKey);
    handFocus = Math.max(0, Math.min(handFocus, hand.length - 1));
    hand.forEach((card, i) => {
      const slot = el('div', 'slot');
      const c = cardFace(card, 'button');
      c.type = 'button';
      c.dataset.key = key(card);
      c.tabIndex = i === handFocus ? 0 : -1;
      const reason = passing ? '' : whyNot(card);
      const playable = passing || (myTurn && !reason);
      if (!playable) c.setAttribute('aria-disabled', 'true');
      if (playable) c.classList.add('playable');
      if (myTurn && !playable) c.classList.add('dim');
      let label = cardName(card);
      if (selected.some((x) => same(x, card))) { c.classList.add('selected'); label += ', chosen to pass'; }
      if (received.some((x) => same(x, card))) { c.classList.add('received'); label += ', passed to you'; }
      if (reason && myTurn) label += `: can't be played, ${reason}`;
      c.setAttribute('aria-label', label);
      c.addEventListener('click', () => onCardClick(card));
      c.addEventListener('focus', () => { handFocus = i; });
      slot.append(c);
      els.hand.append(slot);
    });
    if (hadFocus && hand.length) els.hand.children[handFocus].firstChild.focus({ preventScroll: true });
  }

  function statusText() {
    if (over) return '';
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

  function renderInfo() {
    els.modeName.hidden = mode !== 'daily';
    els.modeName.textContent = `Daily #${Gamebox.dayNumber(dailyKey || Gamebox.today())}`;
    els.round.textContent = String(st && st.phase === 'done' ? roundNo : roundNo + 1);
    const best = Gamebox.best(modeId());
    els.bestStat.hidden = best == null;
    if (best != null) els.best.textContent = String(best);
    const moons = store.get('moons', 0);
    els.moonsStat.hidden = !moons;
    els.moons.textContent = String(moons);
    els.newGame.hidden = mode === 'daily';
  }

  function render() {
    renderTable();
    renderHand();
    renderInfo();
    els.status.textContent = statusText();
    saveMatch();
  }

  // ---------- playing

  function startRound() {
    const deal = Hearts.matchDeal(seed, roundNo);
    selected = [];
    received = [];
    fresh = null;
    showLast = false;
    if (deal.passDir === 'none') {
      st = Hearts.startPlay(deal.hands, 'none', null, scores, roundNo);
    } else {
      st = { hands: deal.hands, passDir: deal.passDir, captured: null, trick: [], phase: 'pass', scores, roundNo };
    }
    Gamebox.sound('deal');
    render();
    schedule();
  }

  function confirmPass() {
    if (over || st.phase !== 'pass' || selected.length !== 3) return;
    const picks = [selected.slice()];
    for (let seat = 1; seat < 4; seat++) picks.push(Hearts.botPickPass(st.hands[seat], level()));
    // Remember the three cards passed to you, so they stand out until you play.
    const from = [1, 2, 3].find((s) => Hearts.passTarget(s, st.passDir) === Hearts.YOU);
    received = picks[from].slice();
    st = Hearts.startPlay(st.hands, st.passDir, picks, scores, roundNo);
    selected = [];
    Gamebox.sound('deal');
    render();
    schedule();
  }

  function onCardClick(card) {
    if (over) return;
    if (st.phase === 'pass') {
      const i = selected.findIndex((c) => same(c, card));
      if (i >= 0) selected.splice(i, 1);
      else if (selected.length < 3) selected.push(card);
      Gamebox.sound('tap');
      render();
      return;
    }
    const reason = whyNot(card);
    if (reason) {
      if (reason !== 'wait for your turn') Gamebox.sound('error');
      const text = reason[0].toUpperCase() + reason.slice(1);
      els.status.textContent = `${text}.`;
      return;
    }
    st = Hearts.play(st, Hearts.YOU, card);
    fresh = card;
    received = [];
    showLast = false;
    Gamebox.sound('place');
    render();
    schedule();
  }

  function later(fn, ms) {
    timer = setTimeout(() => { timer = null; fn(); }, Gamebox.reducedMotion ? Math.min(ms, 300) : ms * speed());
  }

  /** Next step of the round: collect a finished trick, let a computer play, or wait for you. */
  function schedule() {
    if (timer || over || st.phase !== 'play') return;
    if (st.trick.length === 4) {
      later(() => {
        sweeping = true;
        render();
        later(() => {
          sweeping = false;
          fresh = null;
          st = Hearts.collect(st);
          Gamebox.sound('pop');
          if (st.phase === 'done') endRound();
          else {
            render();
            schedule();
          }
        }, SWEEP);
      }, SHOW_TRICK);
      return;
    }
    if (st.turn === Hearts.YOU) return;
    later(() => {
      const seat = st.turn;
      const card = Hearts.botPlay(st, seat, level());
      st = Hearts.play(st, seat, card);
      fresh = card;
      Gamebox.sound('place');
      render();
      schedule();
    }, PLAY_DELAY);
  }

  function endRound() {
    scores = Hearts.addRound(scores, Hearts.roundScores(st.captured));
    if (Hearts.moonShooter(st.captured) === Hearts.YOU) store.set('moons', store.get('moons', 0) + 1);
    roundNo++;
    if (Hearts.gameOver(scores)) finishMatch();
    else render();
  }

  // ---------- the end of a match

  function finishMatch() {
    over = true;
    const win = Hearts.winners(scores);
    const youWon = win.length === 1 && win[0] === Hearts.YOU;
    const daily = mode === 'daily';
    const text = `Hearts #${Gamebox.dayNumber(dailyKey || Gamebox.today())} ♥ ${scores[Hearts.YOU]} pts`;
    // A daily counts once, even if it was somehow finished twice.
    const res = daily && Gamebox.dailyToday()
      ? { newBest: false, dailyStreak: Gamebox.currentDailyStreak(Gamebox.loadStats()) }
      : Gamebox.record({ mode: modeId(), won: youWon, value: scores[Hearts.YOU], daily: daily ? dailyKey : null, text: daily ? text : null });
    render();
    Gamebox.sound(youWon ? 'win' : 'lose');
    if (youWon) celebrate();
    showMatchCard(res, text);
  }

  function showMatchCard(res, text) {
    const win = Hearts.winners(scores);
    const youWon = win.length === 1 && win[0] === Hearts.YOU;
    const daily = mode === 'daily';
    const content = standings(st && st.phase === 'done' && st.captured ? Hearts.roundScores(st.captured) : null);
    const streak = res && res.dailyStreak > 1 ? ` 🔥${res.dailyStreak}` : '';
    hideResult = Gamebox.showResult(els.result, {
      badge: youWon ? '🏆' : null,
      title: Hearts.winnerText(win, NAMES),
      tone: youWon ? 'win' : 'lose',
      lines: [`Your final score: ${scores[Hearts.YOU]}`, daily ? 'A new daily deal comes at midnight.' : null],
      newBest: res && res.newBest,
      newBestText: 'Your best final score!',
      content,
      share: daily ? `${text}${streak}` : null,
      actions: daily
        ? [{ label: 'Free play', primary: true, onClick: () => switchMode('free') }]
        : [{ label: 'New game', primary: true, onClick: newMatch }],
      delay: 500,
    });
  }

  /** Suits falling over the table when you win. */
  function celebrate() {
    if (Gamebox.reducedMotion) return;
    const layer = el('div', 'confetti');
    layer.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 28; i++) {
      const s = el('span', i % 2 ? 'red' : null, '♥♦♣♠'[i % 4]);
      s.style.left = `${Math.random() * 100}%`;
      s.style.animationDelay = `${Math.random() * 0.8}s`;
      s.style.fontSize = `${16 + Math.random() * 18}px`;
      layer.append(s);
    }
    els.wrap.append(layer);
    setTimeout(() => layer.remove(), 3200);
  }

  // ---------- matches and modes

  function stopTimers() {
    if (timer) clearTimeout(timer);
    timer = null;
    sweeping = false;
  }

  function beginMatch(matchSeed) {
    stopTimers();
    hideResult();
    seed = matchSeed;
    scores = [0, 0, 0, 0];
    roundNo = 0;
    over = false;
    startRound();
  }

  function newMatch() {
    beginMatch(Math.floor(Math.random() * 2 ** 31));
  }

  /** Show a saved match where it was, and carry on. */
  function resume() {
    stopTimers();
    hideResult();
    fresh = null;
    showLast = false;
    render();
    if (over) showMatchCard(null, `Hearts #${Gamebox.dayNumber(dailyKey || Gamebox.today())} ♥ ${scores[Hearts.YOU]} pts`);
    else schedule();
  }

  function loadDaily() {
    dailyKey = Gamebox.today();
    const saved = store.get('match-daily');
    if (saved && saved.date === dailyKey && restore(saved)) {
      resume();
      return;
    }
    if (Gamebox.dailyToday()) {
      // Played today, but the table was not saved: show the result only.
      stopTimers();
      seed = Gamebox.dailySeed('hearts', dailyKey);
      scores = [0, 0, 0, 0];
      roundNo = 0;
      over = true;
      startRound();
      const r = Gamebox.dailyToday();
      hideResult = Gamebox.showResult(els.result, {
        title: r.won ? 'You won today’s daily' : 'Today’s daily is done',
        lines: [r.value != null ? `Your final score: ${r.value}` : null, 'A new daily deal comes at midnight.'],
        share: r.text,
        actions: [{ label: 'Free play', primary: true, onClick: () => switchMode('free') }],
      });
      return;
    }
    beginMatch(Gamebox.dailySeed('hearts', dailyKey));
  }

  function loadFree() {
    const saved = store.get('match-free');
    if (saved && !saved.over && restore(saved)) resume();
    else newMatch();
  }

  function switchMode(m) {
    if (st) saveMatch(); // each mode keeps its own match
    stopTimers();
    mode = m;
    store.set('mode', m);
    els.tabs.forEach((t) => t.setAttribute('aria-pressed', String(t.dataset.mode === m)));
    els.levelLabel.hidden = m === 'daily';
    if (m === 'daily') loadDaily();
    else loadFree();
  }

  async function onNewGame() {
    if (mode === 'daily') return;
    if (started()) {
      const ok = await Gamebox.confirm({ title: 'Start a new game?', message: 'Your current match will be lost and counts as a loss.', ok: 'New game' });
      if (!ok) return;
      Gamebox.record({ mode: modeId(), won: false });
    }
    newMatch();
  }

  // ---------- wiring

  els.level.value = Hearts.LEVELS.includes(store.get('level')) ? store.get('level') : 'normal';
  els.speed.value = store.get('speed') === 'fast' ? 'fast' : 'normal';
  els.level.addEventListener('change', () => { store.set('level', els.level.value); });
  els.speed.addEventListener('change', () => { store.set('speed', els.speed.value); });
  els.newGame.addEventListener('click', onNewGame);
  els.tabs.forEach((t) => t.addEventListener('click', () => { if (t.dataset.mode !== mode) switchMode(t.dataset.mode); }));

  // Arrow keys move along your hand; Enter or Space plays (the cards are buttons).
  els.hand.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e)) return;
    const cards = [...els.hand.querySelectorAll('.card')];
    const i = cards.indexOf(document.activeElement);
    if (i < 0) return;
    let j = null;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = Math.max(0, i - 1);
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = Math.min(cards.length - 1, i + 1);
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = cards.length - 1;
    if (j == null) return;
    e.preventDefault();
    cards[i].tabIndex = -1;
    cards[j].tabIndex = 0;
    cards[j].focus();
  });

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e)) return;
    const k = e.key.toLowerCase();
    if (k === 'n') onNewGame();
    else if (k === 'l' && st && st.phase === 'play' && st.lastTrick) { showLast = !showLast; renderTable(); }
    else if (k === 'escape' && showLast) { showLast = false; renderTable(); }
    else if (k === 'enter' && st && st.phase === 'pass' && selected.length === 3 && !els.hand.contains(document.activeElement)) confirmPass();
  });

  // A new day brings a new daily, unless one is being played.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && mode === 'daily' && dailyKey !== Gamebox.today() && (!started() || over)) loadDaily();
  });

  const asked = Gamebox.param('mode');
  switchMode(asked === 'daily' ? 'daily' : asked ? 'free' : store.get('mode', 'free') === 'daily' ? 'daily' : 'free');
})();
