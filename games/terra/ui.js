/* Terra: the page. Input, drawing each frame, saving. The rules are in terra.js. */
(function () {
  'use strict';

  const T = window.Terra;
  const A = window.TerraArt;
  const { WIDTH, HEIGHT, SEAS, LEVELS } = T;
  const STEP = 1 / 60;
  const REVEAL = 0.9; // seconds until a new piece of land is out of the fog
  const LIFT = 1.6; // seconds until the fog is gone from a finished chart
  const reduced = Gamebox.reducedMotion;

  const store = Gamebox.init({
    id: 'terra',
    title: 'Terra',
    metric: { label: 'Best score', better: 'high', format: (v) => v.toLocaleString('en-US') },
    modes: (id) => (SEAS.find((s) => s.id === id) || { name: id }).name,
    onReset: () => store.remove('charts'),
  });

  const $ = (id) => document.getElementById(id);
  const els = {
    stage: $('stage'), canvas: $('map'), charts: $('charts'), result: $('result'), hint: $('hint'), hud: document.querySelector('.hud'),
    lines: $('lines'), charted: $('charted'), score: $('score'), fill: $('fill'), goal: $('goal'),
    pause: $('pause'), restart: $('restart'), open: $('open-charts'),
  };
  const ctx = els.canvas.getContext('2d');

  let game = null;
  let paused = false;
  let waiting = false; // a fresh chart stands still until the first touch
  let clock = 0;
  let acc = 0;
  let last = 0;
  let scale = 1;
  let titleAway = false;
  let hideResult = null;
  let shown = 0;

  // pictures
  let px = 2;
  let land = null; // the full land of this chart
  let chart = null; // what is charted now
  let before = null; // what was charted before the piece that is coming out of the fog
  let reefs = null;
  let fogs = null;
  let sprite = null;
  let reveal = null; // { x, y, t }
  let calm = null; // the open sea of a finished chart
  let lift = 0; // how far the fog is gone from it

  // effects
  let burn = null; // a torn line: { line, x, y, t }
  let pops = [];
  let sparks = [];
  let faces = [];

  const held = new Set(); // arrow keys
  let finger = null;

  // ---------- progress: charts: { [level id]: { stars, best, map: the coast of the best game } }

  const progress = () => store.get('charts', {}) || {};
  const starsOf = (i) => (progress()[LEVELS[i].id] || {}).stars || 0;
  const bestOf = (i) => (progress()[LEVELS[i].id] || {}).best || 0;
  /** One chart more than the next one is open, so a hard one can be put aside. */
  const unlocked = (i) => i <= LEVELS.filter((l, k) => starsOf(k)).length + 1;
  const starText = (n) => '★'.repeat(n) + '☆'.repeat(3 - n);

  // ---------- sizes

  function fit() {
    const parent = els.stage.parentElement.clientWidth;
    const above = els.stage.getBoundingClientRect().top + window.scrollY;
    const hud = els.hud.getBoundingClientRect().height + 9;
    const below = 20 + 44 + 9 * 2 + 10;
    let h = window.innerHeight - above - below;
    // On a short screen the page title scrolls away instead of squeezing the map.
    titleAway = h < 480;
    if (titleAway) h = Math.min(500, window.innerHeight - hud - below - 6);
    h = Math.max(330, Math.min(760, h));
    const w = Math.floor(Math.min(parent, (h * WIDTH) / HEIGHT));
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    els.stage.style.width = `${w}px`;
    els.stage.style.height = `${Math.round((w * HEIGHT) / WIDTH)}px`;
    scale = (w / WIDTH) * dpr;
    els.canvas.width = Math.round(WIDTH * scale);
    els.canvas.height = Math.round(HEIGHT * scale);
    const want = Math.max(2, Math.min(3, Math.round(scale)));
    if (want !== px || !sprite) {
      px = want;
      sprite = A.paintShip(px * 1.5);
      if (game) paintAll();
    }
  }

  function bringIntoView() {
    if (!titleAway) return;
    window.scrollTo({ top: els.hud.getBoundingClientRect().top + window.scrollY - 6, behavior: reduced ? 'auto' : 'smooth' });
  }

  function paintAll() {
    const sea = LEVELS[game.level].sea;
    land = A.paintLand(game.level, px);
    chart = A.canvas(WIDTH * px, HEIGHT * px);
    before = A.canvas(WIDTH * px, HEIGHT * px);
    reefs = null;
    if (LEVELS[game.level].reefs.length) {
      reefs = A.canvas(WIDTH * px, HEIGHT * px);
      A.paintReefs(reefs, game.grid, px);
    }
    fogs = [A.paintFog(sea, 31 + sea), A.paintFog(sea, 77 + sea)];
    A.paintChart(chart, land, game.grid, game.level, px);
    reveal = null;
    calm = null;
    lift = 0;
  }

  /** Bring the newest land out of the fog, from (x, y) outwards. */
  function uncover(x, y, grid) {
    [before, chart] = [chart, before];
    A.paintChart(chart, land, grid, game.level, px);
    reveal = reduced ? null : { x, y, t: 0 };
  }

  // ---------- text around the map

  function setText(el, text) { if (el.textContent !== text) el.textContent = text; }

  function showHud() {
    const L = LEVELS[game.level];
    const p = Math.floor(T.percent(game));
    setText(els.lines, String(game.lines));
    els.lines.classList.toggle('low', game.phase === 'play' && game.lines <= 2);
    setText(els.charted, `${p}/${L.target}%`);
    setText(els.score, game.score.toLocaleString('en-US'));
    els.fill.style.width = `${Math.min(100, p)}%`;
    els.goal.style.left = `${L.target}%`;
    const choosing = !els.charts.hidden;
    const ended = game.phase !== 'play';
    els.pause.disabled = choosing || ended || waiting;
    els.restart.disabled = choosing || ended;
    setText(els.pause, paused ? 'Resume' : 'Pause');
    els.hint.style.visibility = choosing ? 'hidden' : '';
  }

  /** What is special about a chart, in one line. */
  function news(i) {
    const L = LEVELS[i];
    const first = (test) => test(L) && !LEVELS.slice(0, i).some(test);
    if (i === 0) return 'Draw a line from one coast to another.';
    if (first((l) => l.hunt)) return 'This ship turns towards an open line. Be quick!';
    if (first((l) => l.isles.length)) return 'An isle ends your line, and the next one costs another.';
    if (first((l) => l.rage >= 0.5)) return 'This ship gets faster quickly. Do not wait too long.';
    if (first((l) => l.ships > 1)) return 'Two ships: a line that parts them wins at once.';
    if (first((l) => l.reefs.length)) return 'Reefs slow your boat down. The ship does not mind them.';
    if (first((l) => l.fade)) return 'This ship slips into the fog. Watch for its lantern.';
    return '';
  }

  function facts(L) {
    return [
      L.ships > 1 ? 'two ships' : null,
      L.fade ? 'hides in the fog' : null,
      L.rage ? 'gets faster' : null,
      L.reefs.length ? 'reefs' : null,
    ].filter(Boolean).join(', ');
  }

  function showHint() {
    const L = LEVELS[game.level];
    setText(els.hint, game.phase === 'won' ? `${L.name} is charted.` : game.phase === 'over' ? 'Out of lines.'
      : paused ? 'Paused. Touch the map to go on.'
        : waiting ? news(game.level) || `Chart ${L.target}% with ${L.lines} lines.`
          : game.line ? 'Reach a coast before the ship reaches your line.'
            : game.lines === 1 ? 'Your last line!' : `${Math.max(1, Math.ceil(L.target - T.percent(game)))}% to go with ${game.lines} lines.`);
  }

  function refresh() { showHud(); showHint(); }

  // ---------- what happens

  function pop(x, y, text) { pops.push({ x: Math.max(40, Math.min(WIDTH - 40, x)), y: Math.max(30, y), text, t: 0 }); }

  function spray(x, y, n, color) {
    for (let i = 0; i < (reduced ? 0 : n); i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 25 + Math.random() * 70;
      sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: 0, max: 0.4 + Math.random() * 0.4, color });
    }
  }

  function handle(events) {
    for (const ev of events) {
      if (ev.type === 'launch') {
        Gamebox.sound('tap');
      } else if (ev.type === 'back') {
        Gamebox.sound('move');
      } else if (ev.type === 'claim') {
        const big = ev.percent >= 15;
        uncover(ev.x, ev.y, game.grid);
        pop(ev.x, ev.y - 10, ev.percent < 1 ? '<1%' : `+${Math.round(ev.percent)}%`);
        spray(ev.x, ev.y, big ? 22 : 10, '#ffe2a6');
        Gamebox.sound(big ? 'clear' : 'place');
      } else if (ev.type === 'torn') {
        burn = { line: ev.line, x: ev.x, y: ev.y, t: 0 };
        spray(ev.x, ev.y, 20, '#c9fbe6');
        pop(ev.x, ev.y - 14, 'Line lost');
        Gamebox.sound('boom');
        if (navigator.vibrate) navigator.vibrate(60);
      } else if (ev.type === 'won' || ev.type === 'over') {
        finish(ev.type === 'won');
      }
      if (ev.type !== 'launch') finger = null; // a new line needs a new touch
    }
    if (events.length) { refresh(); if (!game.line) save(); }
  }

  function finish(won) {
    const i = game.level;
    const n = T.stars(game);
    const old = bestOf(i);
    Gamebox.record({ mode: SEAS[LEVELS[i].sea].id, won, value: won ? game.score : null });
    if (won) {
      // The fog lifts, and what is not charted turns out to be sea.
      calm = A.paintSea(game.grid, LEVELS[i].sea);
      lift = reduced ? 1 : 0;
      const all = progress();
      const was = all[LEVELS[i].id] || {};
      const map = game.score >= old || !was.map ? T.sketch(game.grid) : was.map;
      all[LEVELS[i].id] = { stars: Math.max(starsOf(i), n), best: Math.max(old, game.score), map };
      thumbs.delete(`${i}done`);
      store.set('charts', all);
    }
    store.remove('game');
    Gamebox.sound(won ? 'win' : 'lose');
    const stars = document.createElement('p');
    stars.className = 'result-stars';
    stars.textContent = starText(n);
    stars.setAttribute('aria-label', `${n} of 3 stars`);
    const next = i + 1 < LEVELS.length;
    const short = Math.max(1, Math.ceil(LEVELS[i].target - T.percent(game)));
    hideResult = Gamebox.showResult(els.result, {
      tone: won ? 'win' : 'lose',
      title: won ? (game.parted ? 'Ships parted!' : next ? 'Charted!' : 'All of Terra!') : 'Out of lines',
      lines: won
        ? [`${game.score.toLocaleString('en-US')} points · ${game.lines || 'no'} ${game.lines === 1 ? 'line' : 'lines'} left`]
        : [`${short}% short of the goal.`, 'Bigger pieces need fewer lines.'],
      newBest: won && old > 0 && game.score > old,
      content: won ? stars : null,
      actions: [
        won && next ? { label: 'Next chart', primary: true, onClick: () => start(i + 1) } : null,
        { label: won ? 'Play again' : 'Try again', primary: !won || !next, onClick: () => start(i) },
        { label: 'Charts', onClick: openCharts },
      ].filter(Boolean),
      delay: won ? 2300 : 1000,
    });
  }

  // ---------- starting, pausing, saving

  function begin(state) {
    if (hideResult) hideResult();
    hideResult = null;
    game = state;
    paused = false;
    waiting = true;
    acc = 0;
    burn = null;
    pops = [];
    sparks = [];
    finger = null;
    held.clear();
    faces = game.ships.map((g) => (Math.cos(g.a) < 0 ? -1 : 1));
    shown = game.level;
    els.charts.hidden = true;
    paintAll();
    refresh();
  }

  function start(i) {
    begin(T.create(i, 1 + Math.floor(Math.random() * 1e6)));
    save();
    bringIntoView();
  }

  function save() {
    if (game && game.phase === 'play') store.set('game', T.pack(game));
  }

  function setPaused(on) {
    if (game.phase !== 'play' || waiting || paused === on) return;
    paused = on;
    finger = null;
    refresh();
  }

  async function restart() {
    if (game.charted && !(await Gamebox.confirm({ title: 'Start this chart again?', message: 'The land you have charted goes back into the fog.', ok: 'Restart' }))) return;
    start(game.level);
  }

  // ---------- the list of charts

  const thumbs = new Map();

  function openCharts() {
    const ended = game.phase !== 'play';
    if (!ended) setPaused(true);
    if (ended || waiting) {
      const first = LEVELS.findIndex((l, i) => !starsOf(i));
      shown = first < 0 ? game.level : first;
    } else {
      shown = game.level;
    }
    const list = document.createElement('div');
    list.className = 'chart-list';
    SEAS.forEach((sea, k) => {
      const own = LEVELS.map((l, i) => i).filter((i) => LEVELS[i].sea === k);
      const h = document.createElement('h3');
      const sum = document.createElement('span');
      sum.textContent = `★ ${own.reduce((a, i) => a + starsOf(i), 0)}/${own.length * 3}`;
      h.append(sea.name, sum);
      const row = document.createElement('div');
      row.className = 'chart-row';
      for (const i of own) {
        const b = document.createElement('button');
        const can = unlocked(i);
        b.type = 'button';
        b.className = 'chart';
        b.dataset.level = i;
        b.disabled = !can;
        b.setAttribute('aria-label', `Chart ${i + 1}, ${LEVELS[i].name}, ${can ? `${starsOf(i)} of 3 stars` : 'locked'}`);
        const key = `${i}${starsOf(i) ? 'done' : ''}`;
        if (!thumbs.has(key)) thumbs.set(key, A.thumbnail(i, T.unsketch((progress()[LEVELS[i].id] || {}).map)));
        const n = document.createElement('span');
        n.className = 'number';
        n.textContent = i + 1;
        const st = document.createElement('span');
        st.className = 'stars';
        st.textContent = can ? starText(starsOf(i)) : 'locked';
        b.append(thumbs.get(key), n, st);
        b.addEventListener('click', () => { shown = i; showChart(); });
        row.append(b);
      }
      list.append(h, row);
    });
    const info = document.createElement('div');
    info.className = 'chart-info';
    els.charts.replaceChildren(list, info);
    els.result.hidden = true;
    els.charts.hidden = false;
    showChart();
    refresh();
    const at = list.querySelector(`[data-level="${shown}"]`);
    if (at && shown > 5) list.scrollTop = Math.max(0, at.offsetTop - list.clientHeight / 2);
  }

  function showChart() {
    for (const b of els.charts.querySelectorAll('.chart')) b.setAttribute('aria-pressed', String(Number(b.dataset.level) === shown));
    const L = LEVELS[shown];
    const info = els.charts.querySelector('.chart-info');
    const text = document.createElement('p');
    const name = document.createElement('strong');
    name.textContent = `${shown + 1} · ${L.name}`;
    const best = bestOf(shown);
    const more = facts(L);
    text.append(name, `${L.target}% with ${L.lines} lines${best ? ` · best ${best.toLocaleString('en-US')}` : ''}${more ? ` · ${more}` : ''}`);
    const row = document.createElement('div');
    row.className = 'chart-actions';
    const button = (label, cls, onClick) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.textContent = label;
      b.addEventListener('click', onClick);
      row.append(b);
    };
    if (game.phase !== 'play' || !waiting || game.charted) {
      button('Back', 'btn ghost', () => {
        els.charts.hidden = true;
        if (game.phase !== 'play') els.result.hidden = false;
        refresh();
        bringIntoView();
      });
    }
    button('Play', 'btn', async () => {
      const busy = game.phase === 'play' && game.charted;
      if (busy && !(await Gamebox.confirm({ title: 'Start a new chart?', message: 'Your current chart will end.', ok: 'Start' }))) return;
      start(shown);
    });
    info.replaceChildren(text, row);
  }

  // ---------- drawing

  function render() {
    const L = LEVELS[game.level];
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    A.drawFog(ctx, fogs, L.sea, reduced ? 0 : clock, calm, lift);
    if (reefs) ctx.drawImage(reefs, 0, 0, WIDTH, HEIGHT);

    if (reveal) {
      const k = Math.min(1, reveal.t / REVEAL);
      const r = (1 - (1 - k) ** 2) * 640;
      ctx.drawImage(before, 0, 0, WIDTH, HEIGHT);
      ctx.save();
      ctx.beginPath();
      ctx.arc(reveal.x, reveal.y, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(chart, 0, 0, WIDTH, HEIGHT);
      ctx.restore();
    } else {
      ctx.drawImage(chart, 0, 0, WIDTH, HEIGHT);
    }

    // The way the finger has drawn and the boat has still to go.
    if (game.route.length && game.phase === 'play') {
      const from = game.hop || game.boat;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      for (const p of game.route) ctx.lineTo(p.x, p.y);
      ctx.setLineDash([1, 6]);
      ctx.lineCap = 'round';
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = 'rgba(255,243,208,0.8)';
      ctx.stroke();
      ctx.setLineDash([]);
    }
    A.drawLine(ctx, game.line);

    if (burn) {
      ctx.globalAlpha = Math.max(0, 1 - burn.t / 0.7);
      const reach = burn.t * 420;
      const near = (p) => Math.hypot(p.x - burn.x, p.y - burn.y) < reach;
      const cut = burn.line.findIndex((p) => p.x === burn.x && p.y === burn.y);
      A.drawLine(ctx, burn.line.slice(0, cut).filter((p) => !near(p)), '#ff8f6a');
      A.drawLine(ctx, burn.line.slice(cut).filter((p) => !near(p)), '#ff8f6a');
      ctx.globalAlpha = 1;
      A.glow(ctx, burn.x, burn.y, 46, '170,255,225', Math.max(0, 1 - burn.t / 0.5));
    }

    if (lift < 1) {
      const gone = 1 - lift;
      const calm = T.LEVELS[game.level].speed;
      const anger = Math.max(0, Math.min(1, (T.shipSpeed(game) / calm - 1) / 0.6));
      game.ships.forEach((g, i) => {
        A.drawShip(ctx, sprite, px * 1.5, g.x, g.y, faces[i], T.visible(game, g) * gone, anger, reduced ? 0 : Math.sin(clock * 1.7 + i * 2) * 1.3, gone);
      });
    }
    A.drawBoat(ctx, game.boat, waiting && !reduced ? 1.15 + Math.sin(clock * 4) * 0.15 : 1);

    for (const s of sparks) {
      ctx.globalAlpha = 1 - s.t / s.max;
      ctx.fillStyle = s.color;
      ctx.fillRect(s.x - 1.2, s.y - 1.2, 2.4, 2.4);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    for (const p of pops) {
      const k = p.t / 1.3;
      ctx.globalAlpha = Math.min(1, (1 - k) * 2.5);
      ctx.font = '800 19px system-ui, -apple-system, sans-serif';
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(10,16,38,0.85)';
      const y = p.y - (reduced ? 0 : k * 22);
      ctx.strokeText(p.text, p.x, y);
      ctx.fillStyle = '#fff6dc';
      ctx.fillText(p.text, p.x, y);
    }
    ctx.globalAlpha = 1;
  }

  function effects(dt) {
    if (reveal) { reveal.t += dt; if (reveal.t > REVEAL) reveal = null; }
    if (calm) lift = Math.min(1, lift + dt / LIFT);
    if (burn) { burn.t += dt; if (burn.t > 0.7) burn = null; }
    for (const p of pops) p.t += dt;
    pops = pops.filter((p) => p.t < 1.3);
    for (const s of sparks) { s.t += dt; s.x += s.vx * dt; s.y += s.vy * dt; }
    sparks = sparks.filter((s) => s.t < s.max);
    game.ships.forEach((g, i) => {
      const c = Math.cos(g.a);
      const to = Math.abs(c) < 0.2 ? Math.sign(faces[i]) || 1 : Math.sign(c);
      faces[i] += Math.max(-dt * 5, Math.min(dt * 5, to - faces[i]));
    });
  }

  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

  function steer() {
    if (!held.size) return;
    let x = 0;
    let y = 0;
    for (const k of held) { x += ARROWS[k][0]; y += ARROWS[k][1]; }
    const n = Math.hypot(x, y);
    game.route = n ? [{ x: Math.max(1, Math.min(WIDTH - 1, game.boat.x + (x / n) * 8)), y: Math.max(1, Math.min(HEIGHT - 1, game.boat.y + (y / n) * 8)) }] : [];
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!els.charts.hidden) return;
    if (paused) { render(); return; }
    clock += dt;
    if (game.phase === 'play' && !waiting && !paused && !Gamebox.modalOpen()) {
      acc += dt;
      while (acc >= STEP && game.phase === 'play') {
        acc -= STEP;
        steer();
        handle(T.step(game, STEP));
      }
    }
    effects(dt);
    render();
  }

  // ---------- input

  function at(e) {
    const r = els.canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * WIDTH, ((e.clientY - r.top) / r.height) * HEIGHT];
  }

  function wake() {
    if (waiting || paused) { waiting = false; paused = false; refresh(); }
  }

  els.canvas.addEventListener('pointerdown', (e) => {
    if (e.button || finger !== null || game.phase !== 'play' || !els.charts.hidden) return;
    wake();
    finger = e.pointerId;
    try { els.canvas.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    T.press(game, ...at(e));
  });
  els.canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== finger) return;
    const all = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const p of all.length ? all : [e]) T.drag(game, ...at(p));
  });
  els.canvas.addEventListener('pointerup', (e) => {
    if (e.pointerId !== finger) return;
    finger = null;
    T.release(game);
  });
  els.canvas.addEventListener('pointercancel', (e) => { if (e.pointerId === finger) finger = null; });

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e) || !els.charts.hidden || !els.result.hidden || game.phase !== 'play') return;
    if (ARROWS[e.key] && document.activeElement === els.canvas) {
      e.preventDefault();
      wake();
      held.add(e.key);
    } else if (e.key === ' ' && !(e.target.closest && e.target.closest('button, a, summary'))) {
      e.preventDefault();
      if (!e.repeat) setPaused(!paused);
    }
  });
  document.addEventListener('keyup', (e) => {
    if (held.delete(e.key) && !held.size && game) game.route = [];
  });
  window.addEventListener('blur', () => held.clear());

  els.pause.addEventListener('click', () => setPaused(!paused));
  els.restart.addEventListener('click', restart);
  els.open.addEventListener('click', openCharts);

  document.addEventListener('visibilitychange', () => { if (document.hidden) { held.clear(); setPaused(true); save(); } });
  window.addEventListener('pagehide', save);
  // Phone browsers resize the page when their bars slide away; only a new width counts there.
  let width = window.innerWidth;
  window.addEventListener('resize', () => {
    if (window.innerWidth === width && window.matchMedia('(pointer: coarse)').matches) return;
    width = window.innerWidth;
    fit();
  });

  const saved = T.unpack(store.get('game'));
  fit();
  if (saved && saved.phase === 'play') {
    begin(saved);
  } else {
    begin(T.create(0));
    if (LEVELS.some((l, i) => starsOf(i))) openCharts();
  }
  fit();
  if (els.charts.hidden) bringIntoView();
  requestAnimationFrame((t) => { last = t; frame(t); });
})();
