/* Meltdown: the page. Input, drawing each frame, saving. The rules are in meltdown.js. */
(function () {
  'use strict';

  const M = window.Meltdown;
  const A = window.MeltdownArt;
  const { TILE, WIDTH, HEIGHT, TOWERS, TOWER_IDS, ICE, REGIONS, LEVELS } = M;
  const STEP = 1 / 60;
  const SAVE_EVERY = 2;
  const reduced = Gamebox.reducedMotion;
  const PAUSE_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 3h3.5v14H5zM11.5 3H15v14h-3.5z"/></svg>';
  const PLAY_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 2.5v15L17 10z"/></svg>';

  // The three maps of the first version keep their place in the statistics.
  const OLD_MAPS = { pass: 'Pine Pass (first version)', lake: 'Mirror Lake (first version)', forks: 'Twin Rivers (first version)' };

  const store = Gamebox.init({
    id: 'meltdown',
    title: 'Meltdown',
    metric: { label: 'Best wave', better: 'high', format: String },
    modes: (id) => (REGIONS.find((g) => g.id === id) || { name: OLD_MAPS[id] || id }).name,
    onReset: () => store.remove('levels'),
  });

  let titleAway = false; // the map fits only with the page title scrolled off

  const $ = (id) => document.getElementById(id);
  const els = {
    stage: $('stage'), canvas: $('map'), maps: $('maps'), dock: document.querySelector('.dock'), result: $('result'), hint: $('hint'), shop: $('shop'),
    panel: $('panel'), main: $('main'), pause: $('pause'), speed: $('speed'), openMaps: $('open-maps'),
    hud: document.querySelector('.hud'), heat: $('heat'), wave: $('wave'), fire: $('fire'),
  };
  const ctx = els.canvas.getContext('2d');
  const ground = document.createElement('canvas'); // the land, redrawn only when it changes

  let game = null;
  let recorded = false; // this run is in the statistics
  let paused = false;
  let fast = !!store.get('fast', false);
  let armed = null; // kind of tower picked in the shop
  let picked = null; // id of the selected tower
  let spot = null; // tile picked before a tower: { c, r }
  let hover = null; // tile under the pointer or the keyboard cursor
  let pressing = false;
  let keyboard = false; // show the cursor for arrow keys
  let hideResult = null;

  let theme = 'light';
  let scale = 1;
  let dpr = 1;
  let clock = 0;
  let acc = 0;
  let last = 0;
  let sinceSave = 0;
  let groundDirty = true;
  let spring = 0;
  let firePower = 1; // follows the real fire, smoothly
  let bits = [];
  let rings = [];
  let pops = [];
  let puddles = [];
  let banner = null;
  const looks = new Map(); // tower id -> { thaw, spin, kick }

  // Falling snow is decoration only; it does not touch the rules.
  const flakes = Array.from({ length: 40 }, () => ({
    x: Math.random() * WIDTH, y: Math.random() * HEIGHT, v: 9 + Math.random() * 14, r: 0.7 + Math.random() * 0.9, p: Math.random() * 6,
  }));

  const pickedTower = () => (game && picked ? game.towers.find((t) => t.id === picked) || null : null);

  // ---------- progress
  // levels: { [level id]: { stars, best } }; the stars of the first version are gone with its maps.
  store.remove('stars');

  const progress = () => store.get('levels', {}) || {};
  const starsOf = (i) => (progress()[LEVELS[i].id] || {}).stars || 0;
  const bestOf = (i) => (progress()[LEVELS[i].id] || {}).best || 0;

  /** One level more than the next unsolved one is open, so a hard one can be put aside. */
  function unlocked(i) {
    return i <= LEVELS.filter((l, k) => starsOf(k)).length + 1;
  }

  function keepResult(i, stars, best) {
    const all = progress();
    all[LEVELS[i].id] = { stars: Math.max(starsOf(i), stars), best: Math.max(bestOf(i), best) };
    store.set('levels', all);
  }

  /** The special rules of a level in words, or null. */
  function orders(level) {
    const { towers, ban, fire, rush } = level.rules;
    if (towers) return `At most ${towers} towers at once.`;
    if (ban) return `No ${ban.map((k) => TOWERS[k].name.toLowerCase()).join(', ')} here.`;
    if (fire) return `The fire only stands ${fire} bites.`;
    if (rush) return `Waves follow each other after ${rush} seconds.`;
    return null;
  }

  // ---------- sizes

  function fit() {
    const parent = els.stage.parentElement.clientWidth;
    // Everything from the map to the buttons should fit on one phone screen.
    const above = els.stage.getBoundingClientRect().top + window.scrollY;
    const hud = els.hud.getBoundingClientRect().height + 9;
    const below = 22 + 92 + 44 + 9 * 3 + 10;
    let h = window.innerHeight - above - below;
    // On a short screen the page title scrolls away instead of squeezing the map.
    titleAway = h < 480;
    if (titleAway) h = Math.min(480, window.innerHeight - hud - below - 6);
    h = Math.max(330, Math.min(760, h));
    const w = Math.floor(Math.min(parent, (h * WIDTH) / HEIGHT));
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    els.stage.style.width = `${w}px`;
    els.stage.style.height = `${Math.round((w * HEIGHT) / WIDTH)}px`;
    scale = (w / WIDTH) * dpr;
    for (const c of [els.canvas, ground]) {
      c.width = Math.round(WIDTH * scale);
      c.height = Math.round(HEIGHT * scale);
    }
    groundDirty = true;
    if (game) render();
  }

  function readTheme() {
    theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    groundDirty = true;
  }

  function bringIntoView() {
    if (!titleAway) return;
    const y = els.hud.getBoundingClientRect().top + window.scrollY - 6;
    window.scrollTo({ top: y, behavior: reduced ? 'auto' : 'smooth' });
  }

  // ---------- heads-up display

  function setText(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }

  function showHud() {
    setText(els.heat, String(game.heat));
    setText(els.wave, game.endless ? String(game.wave) : `${game.wave}/${M.lastWave(game)}`);
    setText(els.fire, `${game.fire}/${M.fireMax(game)}`);
    els.fire.classList.toggle('low', game.fire <= M.fireMax(game) * 0.34);

    const call = M.canCall(game);
    const next = game.wave + 1;
    const early = M.earlyBonus(game);
    const counting = M.counting(game);
    setText(els.main, counting ? `Wave ${next} in ${Math.ceil(game.rest)} s`
      : game.phase === 'build' ? `Start wave ${next}`
      : game.phase === 'wave' ? (call ? `Call wave ${next} · +${early}` : `Wave ${game.wave} running`)
        : game.phase === 'won' ? 'Level won' : 'The fire is out');
    // Nothing can be built or started behind the list of maps.
    const choosing = !els.maps.hidden;
    if (choosing) setText(els.main, 'Choose a level');
    els.main.disabled = choosing || !call;
    els.pause.disabled = choosing || !(game.phase === 'wave' || counting);
    els.dock.inert = choosing;
    els.hint.style.visibility = choosing ? 'hidden' : '';
    if (els.pause.dataset.paused !== String(paused)) {
      els.pause.dataset.paused = String(paused);
      els.pause.innerHTML = paused ? PLAY_ICON : PAUSE_ICON;
      els.pause.setAttribute('aria-label', paused ? 'Resume' : 'Pause');
      els.pause.title = paused ? 'Resume (Space)' : 'Pause (Space)';
    }
    els.speed.setAttribute('aria-pressed', String(fast));

    for (const b of els.shop.children) {
      const kind = b.dataset.kind;
      const price = M.price(game, kind);
      const no = M.forbidden(game, kind);
      setText(b.lastChild, no === 'ban' ? '–' : String(price));
      b.disabled = !!no;
      b.classList.toggle('poor', price > game.heat);
      b.setAttribute('aria-pressed', String(armed === kind));
    }
    for (const b of els.panel.querySelectorAll('[data-cost]')) b.disabled = Number(b.dataset.cost) > game.heat;
  }

  /** Counts of each kind of ice in a wave, in order of appearance. */
  function waveKinds(n) {
    const list = new Map();
    for (const { kind, count } of M.waveGroups(game.map, n)) list.set(kind, (list.get(kind) || 0) + count);
    return [...list];
  }

  /** The kind of ice that appears in wave n for the first time, if any. */
  function firstSeen(n) {
    if (n > M.lastWave(game)) return null;
    const before = new Set();
    for (let i = 1; i < n; i++) for (const [kind] of waveKinds(i)) before.add(kind);
    const fresh = waveKinds(n).find(([kind]) => !before.has(kind));
    return fresh ? fresh[0] : null;
  }

  function iconCanvas(size, draw) {
    const c = document.createElement('canvas');
    c.width = c.height = Math.round(size * dpr);
    const k = c.getContext('2d');
    k.scale(dpr, dpr);
    draw(k);
    return c;
  }

  function showHint() {
    els.hint.textContent = '';
    if (!game) return;
    if (armed) {
      els.hint.textContent = TOWERS[armed].text;
    } else if (spot) {
      els.hint.textContent = 'Now pick a tower for this tile.';
    } else if (game.phase === 'build' || M.canCall(game)) {
      els.hint.append('Next:');
      for (const [kind, count] of waveKinds(game.wave + 1)) {
        const g = document.createElement('span');
        g.className = 'group';
        g.title = `${count} × ${ICE[kind].name}`;
        g.setAttribute('role', 'img');
        g.setAttribute('aria-label', g.title);
        const r = Math.min(8, ICE[kind].r * 0.62);
        g.append(iconCanvas(22, (k) => A.ice(k, kind, 11, 12 + r * 0.3, r)), `×${count}`);
        els.hint.append(g);
      }
      if (game.phase === 'build') {
        const note = document.createElement('span');
        note.className = 'note';
        const fresh = firstSeen(game.wave + 1);
        const { towers } = LEVELS[game.map].rules;
        note.textContent = M.breaksOpen(game.map, game.wave + 1) ? 'The cracked ice will break open!'
          : fresh && game.wave ? ICE[fresh].text
            : towers ? `${game.towers.length} of ${towers} towers`
              : game.wave ? '' : orders(LEVELS[game.map]) || '';
        if (note.textContent) els.hint.append(note);
      }
    } else if (game.phase === 'wave') {
      const fresh = firstSeen(game.wave);
      els.hint.textContent = fresh ? `${ICE[fresh].name}: ${ICE[fresh].text}` : 'Tap a tower to upgrade it.';
    }
  }

  function buildShop() {
    els.shop.textContent = '';
    TOWER_IDS.forEach((kind, i) => {
      const T = TOWERS[kind];
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.kind = kind;
      b.title = `${T.name}: ${T.text} (${i + 1})`;
      b.setAttribute('aria-label', `${T.name}. ${T.text}`);
      const cost = document.createElement('strong');
      cost.textContent = T.levels[0].cost;
      b.append(iconCanvas(40, (k) => A.tower(k, kind, 20, 23, { level: 1 })), T.short, cost);
      b.addEventListener('click', () => pickKind(kind));
      els.shop.append(b);
    });
  }

  // ---------- tower panel

  const round = (v) => String(Math.round(v));

  /** What a tower does right now, in a few words. */
  function describe(t) {
    const p = M.spec(t);
    const { power } = M.boost(game, t);
    const k = 1 + power;
    const plus = power ? ` · furnace +${round(power * 100)}%` : '';
    if (t.kind === 'brazier') return `${round(p.heat * k)} heat/s to all${plus}`;
    if (t.kind === 'lens') return `${round(p.heat * k)}–${round(p.peak * k)} heat/s${p.beams > 1 ? `, ${p.beams} beams` : ''}${plus}`;
    if (t.kind === 'steam') return `${round(p.heat * k)} heat every ${p.every} s${plus}`;
    if (t.kind === 'salt') return `+${round(p.brittle * k * 100)}% heat taken${p.slow ? `, ${round(p.slow * 100)}% slower` : ''}${plus}`;
    if (t.kind === 'wind') return `gust every ${p.every} s${p.heat ? `, ${round(p.heat * k)} heat` : ''}${plus}`;
    return `+${round(p.boost * 100)}% to neighbours${p.reach ? `, +${round(p.reach * 100)}% range` : ''}`;
  }

  function panelButton(label, small, onClick, cls) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (small) {
      const s = document.createElement('small');
      s.textContent = small;
      b.append(s);
    }
    if (cls) b.className = cls;
    b.addEventListener('click', onClick);
    return b;
  }

  function showPanel() {
    const t = pickedTower();
    els.panel.hidden = !t;
    els.shop.hidden = !!t;
    // Hidden parts keep their room but must not be reachable.
    els.panel.inert = !t;
    els.shop.inert = !!t;
    if (!t) return;
    const T = TOWERS[t.kind];
    els.panel.textContent = '';
    const head = document.createElement('div');
    head.className = 'panel-head';
    const info = document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = t.level === 3 ? T.forms[t.form].name : `${T.name} ${t.level}`;
    info.append(name, ` ${describe(t)}`);
    head.append(info);
    if (t.kind === 'lens' || t.kind === 'steam') {
      const aim = panelButton(t.aim === 'strong' ? 'Aim: biggest' : 'Aim: first', null, () => {
        t.aim = t.aim === 'strong' ? 'first' : 'strong';
        t.targets = [];
        showPanel();
      });
      head.append(aim);
    }
    const close = panelButton('✕', null, deselect);
    close.setAttribute('aria-label', 'Close');
    head.append(close);

    const row = document.createElement('div');
    row.className = 'panel-row';
    const cost = M.upgradeCost(t);
    if (t.level === 1) {
      const b = panelButton(`Upgrade · ${cost}`, 'to level 2', () => upgrade(0), 'up');
      b.dataset.cost = cost;
      row.append(b);
    } else if (t.level === 2) {
      T.forms.forEach((f, i) => {
        const b = panelButton(`${f.name} · ${cost}`, f.text, () => upgrade(i), 'up');
        b.dataset.cost = cost;
        row.append(b);
      });
    }
    row.append(panelButton(`Sell · ${M.sellValue(t)}`, t.fresh ? 'full price' : null, sell));
    els.panel.append(head, row);
    showHud();
  }

  // ---------- choosing and building

  function refresh() {
    showPanel();
    showHud();
    showHint();
  }

  function deselect() {
    armed = null;
    picked = null;
    spot = null;
    refresh();
  }

  function pickKind(kind) {
    if (!game || game.phase === 'over' || game.phase === 'won' || M.forbidden(game, kind)) return;
    if (spot) {
      const at = spot;
      spot = null;
      if (!place(kind, at.c, at.r)) { armed = kind; refresh(); }
      return;
    }
    armed = armed === kind ? null : kind;
    picked = null;
    refresh();
  }

  function place(kind, c, r) {
    if (M.price(game, kind) > game.heat) {
      Gamebox.toast('Not enough heat yet');
      Gamebox.sound('error');
      return false;
    }
    const t = M.build(game, kind, c, r);
    if (!t) { Gamebox.sound('error'); return false; }
    armed = null;
    spot = null;
    Gamebox.sound('place');
    refresh();
    saveGame();
    return true;
  }

  function upgrade(form) {
    const t = pickedTower();
    if (!t || !M.upgrade(game, t, form)) return;
    const look = lookOf(t);
    look.kick = 1;
    rings.push({ x: t.x, y: t.y, r: 30, life: 0, max: 0.5, color: 'rgba(255,190,80,' });
    Gamebox.sound('merge');
    refresh();
    saveGame();
  }

  function sell() {
    const t = pickedTower();
    if (!t) return;
    const value = M.sell(game, t);
    pop(t.x, t.y, `+${value}`);
    looks.delete(t.id);
    groundDirty = true;
    picked = null;
    Gamebox.sound('move');
    refresh();
    saveGame();
  }

  /** A tap (or Enter) on a tile. */
  function tap(c, r) {
    if (!game || game.phase === 'over' || game.phase === 'won') return;
    const t = M.towerAt(game, c, r);
    if (t) {
      picked = picked === t.id ? null : t.id;
      armed = null;
      spot = null;
      Gamebox.sound('tap');
      refresh();
      return;
    }
    const why = M.blocked(game, c, r);
    if (armed) {
      if (why) Gamebox.sound('error'); else place(armed, c, r);
      return;
    }
    picked = null;
    spot = why || (spot && spot.c === c && spot.r === r) ? null : { c, r };
    refresh();
  }

  // ---------- effects

  function pop(x, y, text) {
    pops.push({ x, y, text, life: 0, max: 0.9 });
  }

  function splash(x, y, n, colors, speed) {
    for (let i = 0; i < (reduced ? Math.ceil(n / 3) : n); i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.4 + Math.random() * 0.7);
      bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.6, life: 0, max: 0.35 + Math.random() * 0.3, size: 1.5 + Math.random() * 2, color: colors[i % colors.length] });
    }
  }

  function handle(events) {
    for (const ev of events) {
      if (ev.type === 'melt') {
        const r = ICE[ev.kind].r;
        puddles.push({ x: ev.x, y: ev.y, r: r * 1.1, life: 0, max: 3 });
        if (puddles.length > 40) puddles.shift();
        splash(ev.x, ev.y, 4 + Math.round(r / 2), ['#f2fbff', '#8cc4de', '#bfe3f2'], 60);
        if (ev.pay > 1) pop(ev.x, ev.y - r, `+${ev.pay}`);
        Gamebox.sound(ev.kind === 'iceberg' ? 'boom' : 'pop');
      } else if (ev.type === 'blast') {
        rings.push({ x: ev.x, y: ev.y, r: ev.blast, life: 0, max: 0.4, color: 'rgba(255,255,255,', fill: true });
      } else if (ev.type === 'gust') {
        rings.push({ x: ev.x, y: ev.y, r: ev.range, life: 0, max: 0.6, color: 'rgba(235,248,255,' });
        const t = game.towers.find((o) => o.x === ev.x && o.y === ev.y);
        if (t) lookOf(t).kick = 1;
      } else if (ev.type === 'bite') {
        splash(ev.x, ev.y, 14, ['#f2fbff', '#d8e2e8', '#9fb4bf'], 90);
        pop(ev.x, ev.y - 22, `−${ev.bite} fire`);
        Gamebox.sound('push');
      } else if (ev.type === 'called') {
        waveStarted();
      } else if (ev.type === 'cleared') {
        banner = { text: `Wave ${ev.wave} melted`, small: `+${ev.bonus} heat`, life: 0, max: 1.8 };
        Gamebox.sound('clear');
        refresh();
        saveGame();
      } else if (ev.type === 'won' || ev.type === 'over') {
        finish(ev.type === 'won');
      }
    }
  }

  // ---------- drawing

  function lookOf(t) {
    let l = looks.get(t.id);
    if (!l) { l = { thaw: 0, spin: Math.random() * 2, kick: 0 }; looks.set(t.id, l); }
    return l;
  }

  function drawGround() {
    const c = ground.getContext('2d');
    c.setTransform(scale, 0, 0, scale, 0, 0);
    const patches = game.towers.map((t) => ({ x: t.x, y: t.y, r: lookOf(t).thaw, seed: t.c * 13 + t.r + 1 })).filter((p) => p.r > 1);
    const fire = M.geometry[game.map].fire;
    patches.push({ x: fire.x, y: fire.y + 4, r: 22 + firePower * 36, seed: 3 });
    A.land(c, game.map, theme, patches, { spring, wave: Math.max(1, game.wave) });
    groundDirty = false;
  }

  function dashedRange(x, y, r) {
    if (!r) return;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(247,141,45,0.13)';
    ctx.fill();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = A.EMBER;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /** The eight tiles a furnace reaches. */
  function furnaceTiles(x, y) {
    ctx.fillStyle = 'rgba(247,141,45,0.16)';
    ctx.strokeStyle = A.EMBER;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.roundRect(x - TILE * 1.5, y - TILE * 1.5, TILE * 3, TILE * 3, 8);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function frameTile(c, r, color, width = 2) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.roundRect(c * TILE + 3, r * TILE + 3, TILE - 6, TILE - 6, 7);
    ctx.stroke();
  }

  function drawIce(e) {
    const r = M.radius(e);
    const wobble = reduced ? 0 : Math.sin(clock * 4 + e.id) * 0.6;
    const y = e.y + 3 + wobble * 0.4;
    if (e.kind === 'fog') A.fog(ctx, e.x, e.y, M.FOG_REACH, reduced ? 0 : clock + e.id);
    if (e.kind === 'core') A.coreRing(ctx, e.x, e.y, M.CORE_REACH, reduced ? 0.5 : (clock * 0.6 + e.id * 0.3) % 1);
    A.ice(ctx, e.kind, e.x, y, r, e.d / Math.max(6, r));
    if (e.brittle > 0) {
      // Salt shows as white grains on the ice.
      for (let i = 0; i < 4; i++) A.box(ctx, e.x + Math.cos(i * 2.1 + e.id) * r * 0.6 - 1, y - r * 0.3 + Math.sin(i * 1.7 + e.id) * r * 0.5 - 1, 2, 2, '#ffffff');
    }
    if (e.mended > 0) {
      A.line(ctx, [[e.x + r + 2, y - 4], [e.x + r + 2, y + 2]], 1.8, '#ffffff');
      A.line(ctx, [[e.x + r - 1, y - 1], [e.x + r + 5, y - 1]], 1.8, '#ffffff');
    }
    if (e.hot > 0 && !reduced) {
      const k = (clock * 1.6 + e.id * 0.37) % 1;
      A.oval(ctx, e.x + Math.sin(k * 6 + e.id) * 3, y - r * 1.2 - k * 10, 1.5 + k * 3, 1.3 + k * 2.4, `rgba(255,255,255,${0.55 * (1 - k)})`);
    }
    if (e.mass < e.full * 0.995) {
      const w = e.kind === 'iceberg' ? 40 : 22;
      const share = Math.max(0, e.mass / e.full);
      const top = y - r * (e.kind === 'iceberg' ? 1.75 : 1.6) - 7;
      A.box(ctx, e.x - w / 2, top, w, 3.5, 'rgba(20,40,60,0.6)');
      A.box(ctx, e.x - w / 2, top, w * share, 3.5, share < 0.35 ? '#f78d2d' : '#dff5ff');
    }
  }

  function drawTower(t) {
    const l = lookOf(t);
    A.oval(ctx, t.x, t.y + 14, 15, 4.5, 'rgba(30,45,25,0.35)');
    const grow = Math.min(1, l.thaw / 20);
    A.tower(ctx, t.kind, t.x, t.y, {
      t: reduced ? t.id : clock + t.id * 0.7, level: t.level, form: t.form, spin: l.spin,
      scale: (0.6 + 0.45 * grow) * (1 + l.kick * 0.12),
    });
    if (t.chill) {
      // Frost on a tower that stands in the fog.
      A.oval(ctx, t.x, t.y, 17, 17, 'rgba(205,232,250,0.45)');
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + t.id;
        A.line(ctx, [[t.x + Math.cos(a) * 11, t.y + Math.sin(a) * 11], [t.x + Math.cos(a) * 17, t.y + Math.sin(a) * 17]], 1.6, '#ffffff');
      }
    }
    for (let i = 0; i < t.level; i++) A.box(ctx, t.x + (i - (t.level - 1) / 2) * 6 - 2, t.y + 16.5, 4, 3, A.EMBER);
  }

  function drawBeams() {
    for (const t of game.towers) {
      if (t.kind !== 'lens') continue;
      for (const b of t.targets) {
        const e = game.ice.find((i) => i.id === b.id);
        if (!e) continue;
        const k = Math.min(1, b.held / 3);
        const from = [t.x, t.y - 6];
        const to = [e.x, e.y - 2];
        A.line(ctx, [from, to], 3 + k * 4, 'rgba(255,200,80,0.35)');
        A.line(ctx, [from, to], 1.4 + k * 1.8, '#ffc94a');
        A.line(ctx, [from, to], 0.8, '#fff8dc');
        A.oval(ctx, e.x, e.y - 2, 3 + k * 3, 3 + k * 3, 'rgba(255,230,150,0.75)');
      }
    }
  }

  function render() {
    if (groundDirty) drawGround();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(ground, 0, 0);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);

    for (const p of puddles) {
      const k = 1 - p.life / p.max;
      ctx.globalAlpha = Math.min(1, k * 1.6);
      A.oval(ctx, p.x, p.y + 5, p.r * (1.3 - k * 0.3), p.r * 0.42, '#5d9cba');
      A.oval(ctx, p.x - p.r * 0.25, p.y + 4, p.r * 0.4, p.r * 0.13, '#a9d8ea');
      ctx.globalAlpha = 1;
    }

    if (armed || spot) {
      // Show where a tower can stand.
      const L = A.LAND[theme];
      for (let c = 0; c < M.COLS; c++) {
        for (let r = 0; r < M.ROWS; r++) {
          if (M.blocked(game, c, r)) continue;
          ctx.beginPath();
          ctx.roundRect(c * TILE + 4, r * TILE + 4, TILE - 8, TILE - 8, 6);
          ctx.fillStyle = L.spot;
          ctx.fill();
          ctx.strokeStyle = L.spotLine;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
    }
    const chosen = pickedTower();
    if (chosen) {
      if (chosen.kind === 'furnace') furnaceTiles(chosen.x, chosen.y);
      else dashedRange(chosen.x, chosen.y, M.range(game, chosen));
      frameTile(chosen.c, chosen.r, A.EMBER);
    }

    const fire = M.geometry[game.map].fire;
    const things = [
      ...game.ice.map((e) => ({ y: e.y, draw: () => drawIce(e) })),
      ...game.towers.map((t) => ({ y: t.y, draw: () => drawTower(t) })),
      { y: fire.y + 6, draw: () => A.bonfire(ctx, fire.x, fire.y + 4, firePower, reduced ? 0 : clock, theme) },
    ].sort((a, b) => a.y - b.y);
    for (const t of things) t.draw();
    drawBeams();

    for (const p of game.puffs) {
      for (let i = 0; i < 3; i++) {
        const k = Math.max(0, p.t - i * 0.12);
        const x = p.x0 + (p.x - p.x0) * k;
        const y = p.y0 + (p.y - p.y0) * k - Math.sin(k * Math.PI) * 26;
        A.oval(ctx, x, y, 6.5 - i * 1.5, 5.5 - i * 1.3, `rgba(255,255,255,${0.9 - i * 0.25})`);
      }
    }
    for (const r of rings) {
      const k = r.life / r.max;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r * (0.35 + 0.65 * k), 0, Math.PI * 2);
      if (r.fill) { ctx.fillStyle = `${r.color}${0.5 * (1 - k)})`; ctx.fill(); }
      ctx.strokeStyle = `${r.color}${0.85 * (1 - k)})`;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    for (const b of bits) {
      ctx.globalAlpha = 1 - b.life / b.max;
      A.box(ctx, b.x - b.size / 2, b.y - b.size / 2, b.size, b.size, b.color);
    }
    ctx.globalAlpha = 1;

    // The tile under the finger: a preview of the tower that would stand there.
    const at = spot || ((pressing || keyboard || armed) && hover);
    if (at) {
      const why = M.blocked(game, at.c, at.r);
      if (armed && !why) {
        const x = M.mid(at.c);
        const y = M.mid(at.r);
        if (armed === 'furnace') furnaceTiles(x, y); else dashedRange(x, y, TOWERS[armed].levels[0].range);
        ctx.globalAlpha = 0.75;
        A.tower(ctx, armed, x, y, { scale: 1.05 });
        ctx.globalAlpha = 1;
      }
      if (spot || keyboard || armed) frameTile(at.c, at.r, armed && why ? '#c0392b' : A.EMBER);
    }

    if (!reduced && spring < 1) {
      for (const f of flakes) A.oval(ctx, f.x + Math.sin(clock + f.p) * 4, f.y, f.r, f.r, A.LAND[theme].flake);
    }
    ctx.textAlign = 'center';
    for (const p of pops) {
      const k = p.life / p.max;
      ctx.globalAlpha = Math.min(1, 2 * (1 - k));
      const x = Math.max(28, Math.min(WIDTH - 28, p.x));
      label(p.text, x, p.y - 6 - k * 16, 13);
    }
    ctx.globalAlpha = 1;
    if (paused) label('Paused', WIDTH / 2, HEIGHT * 0.42, 26);
    else if (banner) {
      const k = banner.life / banner.max;
      ctx.globalAlpha = Math.min(1, k * 8, (1 - k) * 4);
      label(banner.text, WIDTH / 2, HEIGHT * 0.42, 26);
      if (banner.small) label(banner.small, WIDTH / 2, HEIGHT * 0.42 + 22, 14);
      ctx.globalAlpha = 1;
    }
  }

  function label(text, x, y, size) {
    ctx.font = `800 ${size}px system-ui, -apple-system, sans-serif`;
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, size / 5);
    ctx.strokeStyle = 'rgba(20,36,50,0.8)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, x, y);
  }

  // ---------- the loop

  /** Things that move on screen whether or not the game is running. */
  function animate(dt) {
    clock += dt;
    const ease = 1 - Math.pow(0.02, dt);
    for (const t of game.towers) {
      const l = lookOf(t);
      const want = 24 + t.level * 6;
      if (Math.abs(want - l.thaw) > 0.4) {
        l.thaw += (want - l.thaw) * (reduced ? 1 : ease);
        groundDirty = true;
      }
      l.kick = Math.max(0, l.kick - dt * 2.5);
      if (t.kind === 'wind' && !reduced) l.spin += dt * (0.8 + l.kick * 9);
    }
    const power = game.fire / M.fireMax(game);
    if (Math.abs(power - firePower) > 0.01) {
      firePower += (power - firePower) * (reduced ? 1 : ease);
      groundDirty = true;
    }
    if (game.phase === 'won' && spring < 1) {
      spring = reduced ? 1 : Math.min(1, spring + dt / 2.2);
      groundDirty = true;
    }
    for (const f of flakes) {
      f.y += f.v * dt;
      if (f.y > HEIGHT + 4) { f.y = -4; f.x = Math.random() * WIDTH; }
    }
  }

  function age(list, dt) {
    for (const o of list) o.life += dt;
    return list.filter((o) => o.life < o.max);
  }

  function effects(dt) {
    for (const b of bits) { b.vy += 260 * dt; b.x += b.vx * dt; b.y += b.vy * dt; }
    bits = age(bits, dt);
    rings = age(rings, dt);
    pops = age(pops, dt);
    puddles = age(puddles, dt);
    if (banner) {
      banner.life += dt;
      if (banner.life >= banner.max) banner = null;
    }
  }

  const running = () => (game.phase === 'wave' || M.counting(game)) && !paused && els.maps.hidden && !Gamebox.modalOpen();

  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden || !game) { last = 0; return; }
    const dt = last ? Math.min(0.1, (now - last) / 1000) : STEP;
    last = now;
    animate(dt);
    if (running()) {
      const couldCall = M.canCall(game);
      acc += dt * (fast ? 2 : 1);
      while (acc >= STEP && (game.phase === 'wave' || M.counting(game))) {
        acc -= STEP;
        handle(M.step(game, STEP));
      }
      showHud();
      if (game.phase === 'wave' && couldCall !== M.canCall(game)) showHint();
      sinceSave += dt;
      if (sinceSave > SAVE_EVERY && game.phase === 'wave') saveGame();
    } else {
      acc = 0;
    }
    if (!paused) effects(dt);
    render();
  }

  // ---------- a run

  function saveGame() {
    sinceSave = 0;
    if (!game || game.phase === 'over' || (!game.wave && !game.towers.length)) store.remove('game');
    else store.set('game', { state: game, recorded });
  }

  /** Saved data from another version or a broken save must not stop the page. */
  function validSave(saved) {
    const s = saved && saved.state;
    return !!(s && s.v === M.SAVE_VERSION && LEVELS[s.map] && Array.isArray(s.towers) && Array.isArray(s.ice) && Array.isArray(s.queue) && Array.isArray(s.puffs)
      && Number.isFinite(s.heat) && Number.isFinite(s.fire) && ['build', 'wave', 'won'].includes(s.phase)
      && s.towers.every((t) => TOWERS[t.kind]) && s.ice.every((e) => ICE[e.kind] && Number.isFinite(e.mass)));
  }

  function begin(state, wasRecorded = false) {
    game = state;
    recorded = wasRecorded;
    armed = null;
    picked = null;
    spot = null;
    hover = null;
    keyboard = false;
    looks.clear();
    bits = [];
    rings = [];
    pops = [];
    puddles = [];
    banner = null;
    spring = 0;
    firePower = game.fire / M.fireMax(game);
    acc = 0;
    groundDirty = true;
    if (hideResult) hideResult();
    hideResult = null;
    els.maps.hidden = true;
    refresh();
  }

  function startMap(i) {
    abandon();
    paused = false;
    shown = i;
    begin(M.create(i));
    saveGame();
    bringIntoView();
  }

  /** Put the run into the statistics: once as a game, later waves only raise the best. */
  function record(won) {
    const mode = REGIONS[LEVELS[game.map].region].id;
    const before = bestOf(game.map);
    const value = won || game.phase === 'build' ? game.wave : Math.max(0, game.wave - 1);
    if (recorded) {
      Gamebox.seedBest(mode, value);
    } else {
      recorded = true;
      Gamebox.record({ mode, won, value });
    }
    keepResult(game.map, won ? M.stars(game.fire, M.fireMax(game)) : 0, value);
    return { newBest: before > 0 && value > before, best: bestOf(game.map), value };
  }

  /** A run the player walks away from still counts. */
  function abandon() {
    if (!game || !game.wave || game.phase === 'over' || game.phase === 'won') return;
    record(false);
  }

  const starText = (n) => '★'.repeat(n) + '☆'.repeat(3 - n);

  function finish(won) {
    armed = null;
    picked = null;
    spot = null;
    banner = null;
    const r = record(won);
    saveGame();
    refresh();
    Gamebox.sound(won ? 'win' : 'lose');
    showEnd(won, r, won ? 1700 : 900);
  }

  function showEnd(won, r, delay) {
    const level = LEVELS[game.map];
    const max = M.fireMax(game);
    const n = M.stars(game.fire, max);
    const next = game.map + 1 < LEVELS.length ? game.map + 1 : null;
    const levels = { label: 'Levels', onClick: openMaps };
    const art = document.createElement('div');
    if (won) {
      art.className = 'result-stars';
      art.textContent = starText(n);
      art.setAttribute('role', 'img');
      art.setAttribute('aria-label', `${n} of 3 stars`);
    }
    if (hideResult) hideResult();
    hideResult = Gamebox.showResult(els.result, {
      title: won ? (next == null ? 'Winter is over!' : 'Spring is here!') : 'The fire is out',
      tone: won ? 'win' : 'lose',
      lines: won
        ? [`${level.name} thawed · fire ${game.fire}/${max}`, n < 3 ? 'Keep the fire untouched for three stars.' : null]
        : [`You melted ${r.value} of ${level.waves} waves.`, r.best > r.value ? `Best: ${r.best}` : null],
      newBest: !won && r.newBest,
      newBestText: 'New best wave!',
      actions: won
        ? [
          ...(next == null ? [] : [{ label: 'Next level', primary: true, onClick: () => startMap(next) }]),
          { label: 'Endless', primary: next == null, onClick: goEndless }, levels,
        ]
        : [{ label: 'Try again', primary: true, onClick: () => startMap(game.map) }, levels],
      delay,
    });
    if (won) els.result.querySelector('.result-inner').prepend(art);
  }

  function goEndless() {
    if (!M.goEndless(game)) return;
    if (hideResult) hideResult();
    hideResult = null;
    spring = 0;
    groundDirty = true;
    banner = { text: 'Winter strikes back', life: 0, max: 2 };
    refresh();
    saveGame();
  }

  function callWave() {
    if (!M.callWave(game)) return;
    paused = false;
    waveStarted();
  }

  function waveStarted() {
    const fresh = firstSeen(game.wave);
    const breaks = M.breaksOpen(game.map, game.wave);
    banner = {
      text: breaks ? 'The ice breaks open!' : `Wave ${game.wave}`,
      small: breaks ? `Wave ${game.wave}` : fresh && game.wave > 1 ? `New: ${ICE[fresh].name}` : null,
      life: 0, max: breaks ? 2.2 : 1.6,
    };
    if (breaks) groundDirty = true;
    Gamebox.sound(breaks ? 'boom' : 'flag');
    refresh();
    saveGame();
  }

  function togglePause() {
    if (game.phase !== 'wave' && !M.counting(game)) return;
    paused = !paused;
    showHud();
  }

  // ---------- choosing a level

  let shown = 0; // the level whose details are shown

  function thumbnail(i) {
    const c = document.createElement('canvas');
    const k = (dpr * 52) / WIDTH;
    c.width = Math.round(WIDTH * k);
    c.height = Math.round(HEIGHT * k);
    const cc = c.getContext('2d');
    cc.scale(k, k);
    const fire = M.geometry[i].fire;
    A.land(cc, i, theme, [{ x: fire.x, y: fire.y, r: 58, seed: 3 }], { wave: 1, plain: true });
    A.bonfire(cc, fire.x, fire.y + 8, 1.6, 0, theme);
    return c;
  }

  const thumbs = new Map(); // theme and level -> canvas, drawn once

  function openMaps() {
    const ended = game && (game.phase === 'won' || game.phase === 'over');
    const list = document.createElement('div');
    list.className = 'level-list';
    const solved = LEVELS.filter((l, i) => starsOf(i)).length;
    if (!game || ended || !(game.wave || game.towers.length)) shown = Math.min(LEVELS.length - 1, LEVELS.findIndex((l, i) => !starsOf(i)) >= 0 ? LEVELS.findIndex((l, i) => !starsOf(i)) : 0);
    REGIONS.forEach((region, g) => {
      const h = document.createElement('h3');
      const own = LEVELS.map((l, i) => i).filter((i) => LEVELS[i].region === g);
      h.textContent = region.name;
      const sum = document.createElement('span');
      sum.textContent = `★ ${own.reduce((a, i) => a + starsOf(i), 0)}/${own.length * 3}`;
      h.append(sum);
      const row = document.createElement('div');
      row.className = 'level-row';
      for (const i of own) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'level';
        b.dataset.level = i;
        const open = unlocked(i);
        b.disabled = !open;
        b.setAttribute('aria-label', `Level ${i + 1}, ${LEVELS[i].name}, ${open ? `${starsOf(i)} of 3 stars` : 'locked'}`);
        const id = `${theme}${i}`;
        if (!thumbs.has(id)) thumbs.set(id, thumbnail(i));
        const n = document.createElement('span');
        n.className = 'number';
        n.textContent = i + 1;
        const st = document.createElement('span');
        st.className = 'stars';
        st.textContent = open ? starText(starsOf(i)) : 'locked';
        b.append(thumbs.get(id), n, st);
        b.addEventListener('click', () => { shown = i; showLevel(); });
        row.append(b);
      }
      list.append(h, row);
    });
    const info = document.createElement('div');
    info.className = 'level-info';
    els.maps.textContent = '';
    els.maps.append(list, info);
    // The result card makes room, and comes back with the button below.
    if (ended) els.result.hidden = true;
    els.maps.hidden = false;
    showLevel();
    showHud();
    const at = list.querySelector(`[data-level="${shown}"]`);
    if (at && solved) list.scrollTop = Math.max(0, at.offsetTop - list.clientHeight / 2);
  }

  /** Name, rules and the play button of the picked level. */
  function showLevel() {
    for (const b of els.maps.querySelectorAll('.level')) b.setAttribute('aria-pressed', String(Number(b.dataset.level) === shown));
    const L = LEVELS[shown];
    const info = els.maps.querySelector('.level-info');
    info.textContent = '';
    const text = document.createElement('p');
    const name = document.createElement('strong');
    name.textContent = `${shown + 1} · ${L.name}`;
    const order = orders(L);
    const news = L.kinds.find((k) => !LEVELS.slice(0, shown).some((l) => l.kinds.includes(k)) && shown);
    const facts = [
      order,
      L.lanes.some((l) => l.from > 1) ? 'Cracked ice breaks open later.' : null,
      news ? `New: ${ICE[news].name}.` : null,
    ].filter(Boolean);
    const best = bestOf(shown);
    const line = document.createElement('span');
    line.textContent = `${L.waves} waves${best ? ` · best ${best}` : ''}${facts.length ? ` · ${facts.join(' ')}` : ''}`;
    text.append(name, line);
    const row = document.createElement('div');
    row.className = 'level-actions';
    const play = document.createElement('button');
    play.type = 'button';
    play.className = 'btn';
    play.textContent = 'Play';
    play.addEventListener('click', () => chooseMap(shown));
    row.append(play);
    const ended = game && (game.phase === 'won' || game.phase === 'over');
    if (game && (ended || game.wave || game.towers.length)) {
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'btn ghost';
      back.textContent = 'Back';
      back.addEventListener('click', () => {
        els.maps.hidden = true;
        showHud();
        if (ended) els.result.hidden = false; else els.canvas.focus({ preventScroll: true });
        bringIntoView();
      });
      row.prepend(back);
    }
    info.append(text, row);
  }

  async function chooseMap(i) {
    if (game && game.wave && (game.phase === 'build' || game.phase === 'wave')) {
      const ok = await Gamebox.confirm({ title: 'Start a new game?', message: 'Your current game will end.', ok: 'New game' });
      if (!ok) return;
    }
    startMap(i);
  }

  // ---------- input

  function tileAt(e) {
    const rect = els.canvas.getBoundingClientRect();
    const c = Math.floor(((e.clientX - rect.left) / rect.width) * M.COLS);
    const r = Math.floor(((e.clientY - rect.top) / rect.height) * M.ROWS);
    return c >= 0 && r >= 0 && c < M.COLS && r < M.ROWS ? { c, r } : null;
  }

  els.canvas.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    pressing = true;
    keyboard = false;
    hover = tileAt(e);
    try { els.canvas.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
  });
  els.canvas.addEventListener('pointermove', (e) => {
    if (pressing || e.pointerType === 'mouse') { hover = tileAt(e); keyboard = false; }
  });
  els.canvas.addEventListener('pointerup', (e) => {
    if (!pressing) return;
    pressing = false;
    const at = tileAt(e); // sliding off the map cancels
    if (at) tap(at.c, at.r);
    hover = e.pointerType === 'mouse' ? at : null;
  });
  els.canvas.addEventListener('pointercancel', () => { pressing = false; hover = null; });
  els.canvas.addEventListener('pointerleave', () => { if (!pressing && !keyboard) hover = null; });

  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

  document.addEventListener('keydown', (e) => {
    if (Gamebox.ignoreKey(e) || !els.maps.hidden || !els.result.hidden) return;
    const k = e.key;
    const onButton = e.target.closest && e.target.closest('button, a, summary');
    if (onButton && (k === ' ' || k === 'Enter')) return;
    if (ARROWS[k] && document.activeElement === els.canvas) {
      e.preventDefault();
      const from = hover || { c: 4, r: 5 };
      const [dc, dr] = hover ? ARROWS[k] : [0, 0];
      hover = { c: Math.max(0, Math.min(M.COLS - 1, from.c + dc)), r: Math.max(0, Math.min(M.ROWS - 1, from.r + dr)) };
      keyboard = true;
    } else if (k === 'Enter' && keyboard && hover) {
      e.preventDefault();
      tap(hover.c, hover.r);
    } else if (k === ' ') {
      e.preventDefault();
      if (e.repeat) return;
      if (game.phase === 'build' && !M.counting(game)) callWave(); else togglePause();
    } else if (/^[1-6]$/.test(k)) {
      pickKind(TOWER_IDS[k - 1]);
    } else if (k === 'Escape') {
      deselect();
    } else if (k === 'f' || k === 'F') {
      els.speed.click();
    } else if (k === 'u' || k === 'U') {
      const t = pickedTower();
      if (t && t.level === 1) upgrade(0);
    }
  });

  els.main.addEventListener('click', callWave);
  els.pause.addEventListener('click', togglePause);
  els.speed.addEventListener('click', () => {
    fast = !fast;
    store.set('fast', fast);
    showHud();
  });
  els.openMaps.addEventListener('click', openMaps);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { pressing = false; saveGame(); }
  });
  window.addEventListener('pagehide', saveGame);
  // Phone browsers resize the page when their bars slide away; only a new width counts there.
  let width = window.innerWidth;
  window.addEventListener('resize', () => {
    if (window.innerWidth === width && window.matchMedia('(pointer: coarse)').matches) return;
    width = window.innerWidth;
    fit();
  });
  new MutationObserver(readTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  readTheme();
  fit();
  buildShop();
  const saved = store.get('game');
  if (validSave(saved)) {
    begin(saved.state, !!saved.recorded);
    paused = game.phase === 'wave' || M.counting(game); // come back to a standing game, not into the middle of a rush
    showHud();
    if (game.phase === 'won') { spring = 1; showEnd(true, {}, 0); }
  } else {
    begin(M.create(0));
    openMaps();
  }
  fit();
  if (els.maps.hidden) bringIntoView();
  requestAnimationFrame(frame);
})();
