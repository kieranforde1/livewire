'use strict';
(function () {
  // ---------------------------------------------------------------- constants
  const CACHE_PREFIX = 'livewire-';
  const OFFLINE_ASSETS = 7;

  const PAL = {
    bg: '#0b0f18',
    land: '#151c2b',
    landOut: '#0e1320',
    grid: 'rgba(120,170,255,0.06)',
    water: '#0c2d4d',
    waterEdge: '#12426b',
    tree: '#1b2438',
    mount: '#26314a',
    mountDark: '#1d2740',
    mountLight: '#33405f',
    link: '#ffd45e',
    lit: '#ffd76a',
    unlit: '#0d1220',
    hot: '#ff5a3c',
  };

  const DAY_LEN = 70;           // seconds in one day
  const MAX_SPAN = 6;           // longest sea or underground cable, in tiles
  const LINK_RANGE = 8;         // longest interconnector, in tiles
  const STRAND_CAP = 5;         // MW one strand of cable carries
  const MAX_STRANDS = 3;
  const LINK_CAP = 20;
  const HEAT_RATE = 0.57;       // at 150% load a cable trips in about 3.5 s, at 110% in about 17 s
  const COOL_RATE = 0.25;
  const TRIP_RESET = 15;        // seconds before a tripped cable comes back by itself, after its lockout
  const LOCK_BASE = 4;          // seconds a tripped breaker can't be reset by hand
  const LOCK_STEP = 5;          // and this much longer each time the same cable trips again
  const TRIP_MEMORY = 40;       // a cable that hasn't tripped for this long starts its count again
  const BURN_LOAD = 1.75;       // tripping at this load or more burns the cable out
  const NEW_CABLE_GRACE = 12;  // a cable laid this recently trips instead of burning out
  const BURN_TRIPS = 3;         // and so does a third trip in a row
  const LOSS_RATE = 0.03;       // share of its power a full cable loses as heat, per tile
  const LINK_LOSS = 0.01;
  const CASCADE_GAP = 0.7;      // seconds between one trip and the next, so a cascade can be followed
  const DARK_FILL = 1 / 25;     // a town with no power at all goes dark in 25 s
  const DARK_DRAIN = 1 / 20;
  const CUT_FILL = 1 / 60;       // a town cut off by a broken cable gets longer: 60 s
  const BROWNOUT_OK = 0.9;      // towns getting at least this share of their power just flicker
  const GRACE = 30;             // seconds a new town waits before its timer starts
  const HOME_GRACE = 22;       // and a new home
  const HOLD_MS = 450;          // press and hold a cable this long to see what happens if it fails
  const AUTO_WIRE_MAX = 9;     // a new power station is cabled to a grid this close, by itself
  const HOME_MW = 0.7;
  const MAX_HOMES = 8;          // homes one town can grow
  const HOME_STRIKE = 0.3;      // how far a town's timer jumps when one of its homes gives up
  const PEAK_HELD = 0.97;       // the peak counts as held if connected towns never drop below this share
  const PEAK_BONUS = 6;         // cable for holding it, plus one more for each night in a row
  const SOLVE_EVERY = 0.2;
  const COAL_CLEAR = 2;         // coal plants stay more than this many tiles from a town
  const START_CABLE = 40;
  const DAILY_CABLE = 24;
  const GEN = {
    coal: { max: 8, name: 'coal plant', plural: 'coal plants' },
    solar: { max: 7, name: 'solar farm', plural: 'solar farms' },
    wind: { max: 8, name: 'wind farm', plural: 'wind farms' },
    battery: { max: 5, name: 'battery', plural: 'batteries', store: 120 },
  };
  const GEN_TYPES = ['coal', 'solar', 'wind', 'battery'];

  // Money budget (a prototype you switch on in the menu): power delivered
  // earns money, and cable, strands and power stations all cost money, so
  // building out and strengthening the grid compete for the same pot.
  const BUDGET_KEY = 'livewire-budget';
  const PRICE = { land: 4, sea: 12, under: 12, coal: 90, solar: 60, wind: 70, battery: 80 };
  const MONEY_START = 260;
  const INCOME = 0.6;           // £ per MWh delivered
  const FUEL = 0.15;            // £ per MWh a coal plant makes
  const SALVAGE = 0.5;          // share you get back for erasing cable or selling a station
  const GRANT = 150;
  let budgetOn = false;
  try { budgetOn = localStorage.getItem(BUDGET_KEY) === '1'; } catch (e) { /* storage unavailable */ }
  const money = (n) => `£${Math.floor(n).toLocaleString('en-GB')}`;
  const tileCost = (kind) => PRICE[kind] || PRICE.land;
  function canPayTile(kind) { return G.budget ? G.money >= tileCost(kind) : G.res.cable >= 1; }
  function spend(n) { G.money -= n; G.spent += n; }
  function payTile(kind) { if (G.budget) spend(tileCost(kind)); else G.res.cable--; }
  function refundTiles(kind, n, share) { if (G.budget) spend(-tileCost(kind) * n * share); else G.res.cable += n; }
  function unlocked(type) {
    const d = G.day, m = G.map;
    return type === 'coal' || (type === 'solar' && d >= m.solarDay) || (type === 'wind' && d >= m.windDay) || (type === 'battery' && d > m.solarDay);
  }
  function hasStation(type) { return G.budget ? unlocked(type) && G.money >= PRICE[type] : G.res[type] >= 1; }
  const SAVE_KEY = 'livewire-save-v4';
  const PROGRESS_KEY = 'livewire-progress-v2';
  const SEEN_HELP_KEY = 'livewire-seen-help-v2';
  const TUT_KEY = 'livewire-tutorial-v2';
  const MECH_KEY = 'livewire-mech-v2';

  // Maps are drawn in landscape (28 x 18) and turned on their side for portrait.
  // Each has fixed terrain, so it feels like a place; towns appear in different spots every game.
  const MAPS = [
    {
      id: 'ampton', name: 'Ampton', seed: 7193, target: 1500, demand: 1, swing: 0.3, solarDay: 3, windDay: 5,
      blurb: 'One river runs through town.',
      rivers: [{ axis: 'v', pos: 0.42 }], lakes: 1, hills: 0, sea: 1, under: 0,
    },
    {
      id: 'wattford', name: 'Wattford', seed: 4410, target: 2000, demand: 1.1, swing: 0.33, solarDay: 2, windDay: 4,
      blurb: 'Two rivers cross in the middle. You only get a few sea cables.',
      rivers: [{ axis: 'v', pos: 0.4 }, { axis: 'h', pos: 0.58 }], lakes: 0, hills: 0, sea: 2, under: 0,
    },
    {
      id: 'ohmstone', name: 'Ohmstone', seed: 2231, target: 2000, demand: 1, swing: 0.36, solarDay: 2, windDay: 3,
      blurb: 'Hills get in the way. Go round them or under them.',
      rivers: [{ axis: 'v', pos: 0.66 }], lakes: 0, hills: 6, sea: 1, under: 2,
    },
    {
      id: 'faradale', name: 'Faradale', seed: 9067, target: 2500, demand: 1.15, swing: 0.4, solarDay: 2, windDay: 3,
      blurb: 'Rivers, lakes and hills, and not much open ground.',
      rivers: [{ axis: 'v', pos: 0.32 }, { axis: 'v', pos: 0.7 }], lakes: 2, hills: 7, sea: 2, under: 1,
    },
    {
      id: 'voltmere', name: 'Voltmere', seed: 5521, target: 3500, demand: 1.2, swing: 0.45, solarDay: 1, windDay: 2,
      blurb: 'A row of islands. Wind farms by the water do well here.',
      rivers: [{ axis: 'h', pos: 0.5 }], lakes: 4, hills: 3, sea: 3, under: 1,
    },
  ];

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const $ = (s) => document.querySelector(s);
  const canvas = $('#c');
  const ctx = canvas.getContext('2d');

  let G = null;
  const REDUCED_MOTION = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const view = { w: 0, h: 0, dpr: 1, top: 0, bottom: 0, right: 0 };
  const cam = { x: 0, y: 0, s: 30 };
  const user = { zoom: 1, px: 0, py: 0 };
  let camSnap = true;
  let tool = 'cable';
  let modal = null;
  let linkStart = -1;
  let hoverTile = -1;

  const rnd = (a, b) => a + Math.random() * (b - a);
  const rint = (a, b) => Math.floor(rnd(a, b + 1));
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const fmt = (n) => Math.floor(n).toLocaleString('en-GB');
  const mw = (n) => (Math.round(n * 10) / 10).toLocaleString('en-GB');

  // ---------------------------------------------------------------- grid helpers
  const idx = (x, y) => y * G.W + x;
  const tx = (i) => i % G.W;
  const ty = (i) => (i / G.W) | 0;
  const inMap = (x, y) => x >= 0 && y >= 0 && x < G.W && y < G.H;
  const inB = (x, y) => x >= G.bounds.x0 && x <= G.bounds.x1 && y >= G.bounds.y0 && y <= G.bounds.y1;
  const inBi = (i) => inB(tx(i), ty(i));
  const ekey = (a, b) => (a < b ? a * 65536 + b : b * 65536 + a);
  const cheb = (a, b) => Math.max(Math.abs(tx(a) - tx(b)), Math.abs(ty(a) - ty(b)));
  const DIR4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  // water and hills can't be built on without a sea or underground cable
  const rough = (i) => G.water[i] || G.mount[i];
  const terrainOf = (i) => (G.water[i] ? 'sea' : G.mount[i] ? 'under' : null);

  // ---------------------------------------------------------------- new game
  function newGame(map) {
    undoStack = [];
    pendingSnap = null;
    const portrait = window.innerHeight >= window.innerWidth;
    const W = portrait ? 18 : 28;
    const H = portrait ? 28 : 18;
    G = blankState(W, H);
    G.map = map;
    G.res.sea = map.sea;
    G.res.under = map.under;
    G.res.coal = 2;
    G.budget = budgetOn;
    if (G.budget) { G.money = MONEY_START; G.res.cable = 0; G.res.coal = 0; }
    genTerrain(map, portrait);
    const bw = portrait ? 10 : 15;
    const bh = portrait ? 15 : 10;
    const x0 = Math.floor((W - bw) / 2);
    const y0 = Math.floor((H - bh) / 2);
    G.bounds = { x0, y0, x1: x0 + bw - 1, y1: y0 + bh - 1 };
    fitBoundsToScreen();
    spawnTown(true);
    user.zoom = 1; user.px = 0; user.py = 0;
    camSnap = true;
    tool = 'cable';
    linkStart = -1;
    graphChanged();
  }

  function blankState(W, H) {
    const N = W * H;
    return {
      W, H, N,
      map: MAPS[0],
      water: new Uint8Array(N),
      mount: new Uint8Array(N),
      deco: new Uint8Array(N),
      guard: new Uint8Array(N),
      occ: new Array(N).fill(null),
      adj: Array.from({ length: N }, () => new Map()),
      edges: new Map(),
      runs: new Map(),   // sea and underground runs, so erasing one gives the token back
      trips: [],         // cables whose breaker has tripped: { e, left }
      theta: new Float64Array(N),
      towns: [],
      gens: [],
      comps: [],
      comp: new Int32Array(N).fill(-1),
      fx: [],
      res: { cable: START_CABLE, sea: 0, under: 0, link: 0, guard: 0, coal: 0, solar: 0, wind: 0, battery: 0 },
      owned: {},
      time: 0, day: 1, dayT: 0, score: 0,
      speed: 1, paused: false, over: false, targetHit: false,
      bounds: { x0: 0, y0: 0, x1: W - 1, y1: H - 1 },
      wave: newWave(1, 12),
      peak: null,      // tonight's evening peak: { day, min } while it's on
      lastPeak: null,  // how the last one went, for the day summary
      peakStreak: 0,
      shake: 0,
      solveT: 0, tripCD: 0, gver: 0, fver: -1, uver: 0,
      chain: 0, chainT: -99, trips_total: 0, burnt_total: 0, longestChain: 0,
      scorch: [],      // burned-out cables, drawn as scorch marks for a while
      losses: 0,
      budget: false, money: 0, spent: 0,
      wind: 0.6, windTarget: 0.6, windT: 15,
      supply: 0, demand: 0, delivered: 0,
      saveT: 0,
      nextId: 1,
    };
  }

  function genTerrain(map, portrait) {
    const R = mulberry32(map.seed);
    const ri = (a, b) => a + Math.floor(R() * (b - a + 1));
    const CW = 28, CH = 18;
    const T = new Uint8Array(CW * CH); // 0 land, 1 water, 2 hill
    const at = (x, y) => (x >= 0 && y >= 0 && x < CW && y < CH ? T[y * CW + x] : -1);
    const put = (x, y, v) => { if (x >= 0 && y >= 0 && x < CW && y < CH) T[y * CW + x] = v; };

    for (const rv of map.rivers) {
      const along = rv.axis === 'v' ? CH : CW;
      const across = rv.axis === 'v' ? CW : CH;
      const home = Math.floor(across * rv.pos);
      let c = home;
      let width = 2;
      const set = (a, b) => (rv.axis === 'v' ? put(b, a, 1) : put(a, b, 1));
      for (let a = 0; a < along; a++) {
        if (a > 0 && R() < 0.35) {
          const nc = c + (R() < 0.5 ? -1 : 1);
          if (Math.abs(nc - home) <= 3) {
            for (let w = 0; w < width; w++) set(a, nc + w);
            c = nc;
          }
        }
        if (R() < 0.15) width = width === 2 ? 3 : 2;
        for (let w = 0; w < width; w++) set(a, c + w);
      }
    }
    for (let k = 0; k < map.lakes; k++) {
      for (let tries = 0; tries < 50; tries++) {
        const x = ri(2, CW - 5), y = ri(2, CH - 4);
        let clear = true;
        for (let yy = y - 1; yy <= y + 2; yy++) for (let xx = x - 1; xx <= x + 3; xx++) if (at(xx, yy) !== 0) clear = false;
        if (!clear) continue;
        for (let yy = y; yy < y + 2; yy++) for (let xx = x; xx < x + 3; xx++) put(xx, yy, 1);
        if (R() < 0.5) put(x + 1, y + 2, 1);
        break;
      }
    }
    for (let k = 0; k < map.hills; k++) {
      for (let tries = 0; tries < 50; tries++) {
        const x = ri(1, CW - 2), y = ri(1, CH - 2);
        if (at(x, y) !== 0) continue;
        const cells = [[x, y]];
        put(x, y, 2);
        const size = ri(6, 12);
        for (let g = 0; g < 80 && cells.length < size; g++) {
          const [cx, cy] = cells[Math.floor(R() * cells.length)];
          const [dx, dy] = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(R() * 4)];
          const nx = cx + dx, ny = cy + dy;
          if (at(nx, ny) !== 0 || nx < 1 || ny < 1 || nx > CW - 2 || ny > CH - 2) continue;
          put(nx, ny, 2);
          cells.push([nx, ny]);
        }
        break;
      }
    }
    for (let cy = 0; cy < CH; cy++) {
      for (let cx = 0; cx < CW; cx++) {
        const v = T[cy * CW + cx];
        const i = portrait ? idx(cy, cx) : idx(cx, cy);
        if (v === 1) G.water[i] = 1;
        else if (v === 2) G.mount[i] = 1;
        else if (R() < 0.08) G.deco[i] = 1 + Math.floor(R() * 3);
      }
    }
  }

  // ---------------------------------------------------------------- towns
  function nearOcc(i, r, pred) {
    for (let yy = ty(i) - r; yy <= ty(i) + r; yy++) {
      for (let xx = tx(i) - r; xx <= tx(i) + r; xx++) {
        if (!inMap(xx, yy)) continue;
        const o = G.occ[idx(xx, yy)];
        if (o && (!pred || pred(o))) return true;
      }
    }
    return false;
  }

  // Land you can reach from what's already built without crossing water or hills.
  function reachableLand() {
    const seen = new Uint8Array(G.N);
    const stack = [];
    const add = (i) => { if (!seen[i]) { seen[i] = 1; stack.push(i); } };
    for (const t of G.towns) add(t.i);
    for (const g of G.gens) add(g.i);
    for (const e of G.edges.values()) { add(e.a); add(e.b); }
    while (stack.length) {
      const u = stack.pop();
      if (rough(u)) continue;
      for (const [dx, dy] of DIR4) {
        const x = tx(u) + dx, y = ty(u) + dy;
        if (!inB(x, y)) continue;
        const v = idx(x, y);
        if (!rough(v)) add(v);
      }
    }
    return seen;
  }

  function siteOk(i) { return i >= 0 && !rough(i) && !G.occ[i]; }
  function spawnTown(first, at) {
    const B = G.bounds;
    if (at !== undefined && at !== null && siteOk(at)) return placeTown(at);
    const spare = G.res.sea + G.res.under > 0;
    const reach = first || spare ? null : reachableLand();
    const mx = (B.x0 + B.x1) / 2, my = (B.y0 + B.y1) / 2;
    let best = -1, bestScore = -Infinity;
    for (let tries = 0; tries < 500; tries++) {
      const x = rint(B.x0 + 1, B.x1 - 1), y = rint(B.y0 + 1, B.y1 - 1);
      const i = idx(x, y);
      if (rough(i) || G.occ[i] || G.adj[i].size) continue;
      if (reach && !reach[i]) continue;
      if (nearOcc(i, 1)) continue;
      if (nearOcc(i, COAL_CLEAR, (o) => o.kind === 'gen' && o.g.type === 'coal')) continue;
      let open = 0;
      for (const [dx, dy] of DIR4) { const j = idx(x + dx, y + dy); if (!rough(j) && !G.occ[j]) open++; }
      if (open < 3) continue;
      let near = 99;
      for (const t of G.towns) near = Math.min(near, cheb(i, t.i));
      const score = first ? -Math.hypot(x - mx, y - my) + rnd(0, 2) : rnd(0, 3) - Math.abs(Math.min(near, 12) - 5);
      if (score > bestScore) { bestScore = score; best = i; }
    }
    if (best < 0) return null;
    return placeTown(best);
  }
  // pick a site without building, for tomorrow's town
  function planTown() {
    const t = spawnTown(false);
    if (!t) return null;
    G.towns = G.towns.filter((x) => x !== t);
    G.occ[t.i] = null;
    G.nextId--;
    graphChanged();
    return t.i;
  }
  function placeTown(best) {
    const t = { id: G.nextId++, i: best, bornDay: G.day, born: G.time, need: 0, served: 0, draw: 0, lit: 0, dark: 0, grid: -1 };
    G.occ[best] = { kind: 'town', t };
    G.deco[best] = 0;
    G.towns.push(t);
    graphChanged();
    return t;
  }

  // Towns grow: every few seconds a new home appears next to a connected town,
  // or next to one of its homes, and needs a short cable. Whole new towns are rarer.
  function spawnHome() {
    const parents = G.towns.filter((t) => !t.home && t.grid >= 0 && G.towns.filter((h) => h.parent === t).length < MAX_HOMES);
    if (!parents.length) return null;
    const par = pick(parents);
    const cluster = [par, ...G.towns.filter((h) => h.parent === par)];
    for (let tries = 0; tries < 80; tries++) {
      const from = pick(cluster);
      const x = tx(from.i) + rint(-2, 2), y = ty(from.i) + rint(-2, 2);
      if (!inB(x, y)) continue;
      const i = idx(x, y);
      if (rough(i) || G.occ[i] || G.adj[i].size) continue;
      if (nearOcc(i, 1, (o) => o.kind === 'gen')) continue;
      if (nearOcc(i, COAL_CLEAR, (o) => o.kind === 'gen' && o.g.type === 'coal')) continue;
      let open = 0;
      for (const [dx, dy] of DIR4) {
        if (!inB(x + dx, y + dy)) continue;
        const j = idx(x + dx, y + dy);
        if (!rough(j) && !G.occ[j]) open++;
      }
      if (open < 2) continue;
      const h = { id: G.nextId++, i, home: true, parent: par, bornDay: G.day, born: G.time, need: 0, served: 0, draw: 0, lit: 0, dark: 0, grid: -1 };
      G.occ[i] = { kind: 'town', t: h };
      G.deco[i] = 0;
      G.towns.push(h);
      graphChanged();
      if (!mechTip('homes', 'Towns grow. New homes appear next to them and each needs a short cable. A home left without power gives up.')) {
        if (G.towns.filter((t) => t.home).length <= 2) toast('A new home needs a cable.');
      }
      return h;
    }
    return null;
  }

  // A home that waits too long gives up and goes, and its town's timer jumps.
  function abandonHome(h) {
    G.homesLost = (G.homesLost || 0) + 1;
    G.occ[h.i] = null;
    G.towns = G.towns.filter((t) => t !== h);
    for (const t of G.towns) if (t.parent === h) t.parent = h.parent;
    G.fx.push({ type: 'gone', x: tx(h.i) + 0.5, y: ty(h.i) + 0.5, t: 0 });
    graphChanged();
    sfx('dusk');
    const par = h.parent && G.towns.includes(h.parent) ? h.parent : null;
    if (par) {
      par.dark = Math.min(1, par.dark + HOME_STRIKE);
      par.strikes = (par.strikes || 0) + 1;
      if (par.dark >= 1) { gameOver(par); return; }
      toast(par.dark > 0.6 ? 'A home gave up waiting for power. Its town is close to going dark.' : 'A home gave up waiting for power.');
    }
  }

  // Growth comes in a wave at the start of each day, then stops. The rest of the
  // day is for planning, strengthening the grid and getting through the peak.
  const WAVE_LEN = 26;          // seconds a day's growth takes to arrive
  function newWave(day, delay) {
    const towns = day < 2 ? 0 : day < 5 ? (day % 2 === 0 ? 1 : 0) : 1;
    return { homes: Math.min(8, 3 + Math.floor(day / 2)), towns, gap: delay, left: WAVE_LEN + delay };
  }
  function growthStep(dt) {
    // after the evening peak, mark where tomorrow's town will go
    if (G.plan === undefined) G.plan = null;
    if (G.plan === null && G.dayT > 46 && newWave(G.day + 1, 0).towns > 0) {
      G.plan = planTown();
      if (G.plan !== null) toast('A new town will appear at the marked spot tomorrow.');
    }
    const w = G.wave;
    if (!w || w.left <= 0) return;
    w.left -= dt;
    if (w.homes + w.towns <= 0) return;
    w.gap -= dt;
    if (w.gap > 0) return;
    const n = w.homes + w.towns;
    // a town lands first, then homes; if nothing can grow yet, try again shortly
    const made = w.towns > 0 ? spawnTown(false, G.plan) : spawnHome();
    if (made && w.towns > 0) G.plan = null;
    if (made) {
      if (w.towns > 0) w.towns--; else w.homes--;

      w.gap = (WAVE_LEN / (n + 1)) * rnd(0.6, 1.2);
    } else {
      if (w.towns > 0) w.towns--; // no room for a town: drop it rather than stall
      w.gap = 3;
    }
  }

  function expandBounds() {
    const B = G.bounds;
    B.x0 = Math.max(0, B.x0 - 1);
    B.x1 = Math.min(G.W - 1, B.x1 + 1);
    B.y0 = Math.max(0, B.y0 - 1);
    B.y1 = Math.min(G.H - 1, B.y1 + 1);
    fitBoundsToScreen();
  }

  // Grow the open land along its shorter side until it has the same shape as
  // the space on screen, so none of the screen is wasted on locked land.
  function fitBoundsToScreen() {
    const B = G.bounds;
    const availW = Math.max(100, view.w - view.right);
    const availH = Math.max(100, view.h - view.top - view.bottom);
    const ratio = availH / availW;
    for (let guard = 0; guard < 40; guard++) {
      const bw = B.x1 - B.x0 + 1.6, bh = B.y1 - B.y0 + 1.6;
      if (bh / bw < ratio - 0.04) {
        if (B.y0 === 0 && B.y1 === G.H - 1) break;
        if ((guard % 2 === 0 && B.y0 > 0) || B.y1 === G.H - 1) B.y0--; else B.y1++;
      } else if (bw / bh < 1 / ratio - 0.04) {
        if (B.x0 === 0 && B.x1 === G.W - 1) break;
        if ((guard % 2 === 0 && B.x0 > 0) || B.x1 === G.W - 1) B.x0--; else B.x1++;
      } else break;
    }
  }

  // ---------------------------------------------------------------- power stations
  function coastal(i) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = tx(i) + dx, y = ty(i) + dy;
        if (inMap(x, y) && G.water[idx(x, y)]) return true;
      }
    }
    return false;
  }

  // Each kind of power station has places it does best. Coal needs water beside
  // it for cooling. Wind does best by hills or on the coast, and poorly on flat
  // land inland. Solar wants open land, away from hills and buildings.
  function countNear(i, r, test) {
    let n = 0;
    for (let y = ty(i) - r; y <= ty(i) + r; y++) {
      for (let x = tx(i) - r; x <= tx(i) + r; x++) {
        if (!inMap(x, y)) continue;
        const j = idx(x, y);
        if (j !== i && test(j)) n++;
      }
    }
    return n;
  }
  function siteFactor(type, i) {
    if (type === 'wind') {
      const water = countNear(i, 1, (j) => G.water[j]) > 0, hill = countNear(i, 1, (j) => G.mount[j]) > 0;
      return water && hill ? 1.5 : hill ? 1.4 : water ? 1.3 : 0.65;
    }
    if (type === 'solar') {
      const hill = countNear(i, 1, (j) => G.mount[j]) > 0;
      const built = countNear(i, 2, (j) => G.occ[j] && G.occ[j].kind === 'town');
      return Math.max(0.4, 1.2 - (hill ? 0.45 : 0) - 0.15 * Math.min(3, built));
    }
    return 1;
  }
  function siteNote(type, i) {
    if (type === 'wind') {
      const water = countNear(i, 1, (j) => G.water[j]) > 0, hill = countNear(i, 1, (j) => G.mount[j]) > 0;
      return water && hill ? 'by hills and water' : hill ? 'by the hills' : water ? 'on the coast' : 'flat land inland';
    }
    if (type === 'solar') {
      const hill = countNear(i, 1, (j) => G.mount[j]) > 0;
      const built = countNear(i, 2, (j) => G.occ[j] && G.occ[j].kind === 'town');
      return hill ? 'shaded by hills' : built ? 'crowded by buildings' : 'open land';
    }
    if (type === 'coal') return 'cooled by water';
    return '';
  }

  function placeCheck(type, i) {
    if (i < 0 || !inBi(i)) return 'bounds';
    if (rough(i)) return 'rough';
    if (G.occ[i]) return 'occ';
    if (type === 'coal' && nearOcc(i, COAL_CLEAR, (o) => o.kind === 'town')) return 'coal-near';
    if (type === 'coal' && !coastal(i)) return 'coal-water';
    return 'ok';
  }

  function placeGen(type, i) {
    if (G.budget && !unlocked(type)) return 'unavailable';
    if (!hasStation(type)) return G.budget ? 'money' : 'none';
    const r = placeCheck(type, i);
    if (r !== 'ok') return r;
    const g = {
      id: G.nextId++, type, i, born: G.time, out: 0, rate: 0, ang: Math.random() * 6,
      soc: type === 'battery' ? GEN.battery.store * 0.5 : 0, site: siteFactor(type, i),
    };
    G.occ[i] = { kind: 'gen', g };
    G.deco[i] = 0;
    G.gens.push(g);
    if (G.budget) spend(PRICE[type]); else G.res[type]--;
    G.owned[type] = true;
    G.uver++;
    graphChanged();
    sfx('place');
    return 'ok';
  }

  function removeGen(g) {
    G.occ[g.i] = null;
    G.gens = G.gens.filter((x) => x !== g);
    if (G.budget) spend(-PRICE[g.type] * SALVAGE); else G.res[g.type]++;
    G.uver++;
    graphChanged();
  }

  function sun() {
    const p = dayPhase();
    return p < 0.25 || p > 0.75 ? 0 : Math.sin(Math.PI * (p - 0.25) / 0.5);
  }
  const siteOf = (g) => (g.site === undefined ? (g.site = siteFactor(g.type, g.i)) : g.site);
  function avail(g) {
    if (g.type === 'coal') return GEN.coal.max;
    if (g.type === 'solar') return GEN.solar.max * siteOf(g) * sun();
    if (g.type === 'wind') return GEN.wind.max * siteOf(g) * G.wind;
    return 0;
  }
  function genMax(g) { return g.type === 'wind' || g.type === 'solar' ? GEN[g.type].max * siteOf(g) : GEN[g.type].max; }

  function updateWind(dt) {
    G.windT -= dt;
    if (G.windT <= 0) {
      G.windTarget = Math.random() < 0.25 ? rnd(0, 0.15) : rnd(0.35, 1);
      G.windT = rnd(10, 22);
    }
    G.wind += (G.windTarget - G.wind) * Math.min(1, dt * 0.25);
  }

  // ---------------------------------------------------------------- day and night
  // dayPhase is the clock: 0 midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset. Each day starts at sunrise.
  function dayPhase() { return (G.dayT / DAY_LEN + 0.25) % 1; }
  // Low overnight, steady through the day, and a sharp peak just after sunset.
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  function demandShape(p) {
    const day = smooth(0.22, 0.35, p) * (1 - smooth(0.86, 0.95, p));
    const peak = Math.exp(-(((p - 0.8) / 0.05) ** 2));
    return -1 + day + peak;
  }
  function demandMult() { return 1 + G.map.swing * demandShape(dayPhase()); }
  // A sun by day, a setting sun for the evening peak and a moon at night, so
  // the time of day still shows on phones, where the words are hidden.
  function todIcon() {
    const label = dayLabel();
    const svg = (body) => `<svg class="todi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">${body}</svg>`;
    if (label === 'Night') return svg('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" fill="#c9d6ee" stroke="none"/>');
    if (label === 'Evening peak') return svg('<path d="M3 18h18M7 18a5 5 0 0 1 10 0" stroke="#ffb86b"/><path d="M12 6v3M5.6 10.6l2 2M18.4 10.6l-2 2" stroke="#ffb86b"/>');
    return svg('<circle cx="12" cy="12" r="4.2" fill="#ffd45e" stroke="none"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" stroke="#ffd45e"/>');
  }
  function dayLabel() {
    const p = dayPhase();
    return p < 0.25 || p >= 0.9 ? 'Night' : p < 0.5 ? 'Morning' : p < 0.7 ? 'Afternoon' : 'Evening peak';
  }
  function townBase(t) {
    if (t.home) return Math.min(1, HOME_MW + 0.05 * (G.day - t.bornDay));
    return Math.min(5, 2 + 0.2 * (G.day - t.bornDay));
  }
  function townDemand(t) { return townBase(t) * G.map.demand * demandMult(); }

  // ---------------------------------------------------------------- graph
  function edgeLen(a, b) { return Math.hypot(tx(a) - tx(b), ty(a) - ty(b)); }
  function addEdge(a, b, kind, lvl = 1, run = 0) {
    const e = { a, b, kind, lvl, run, len: edgeLen(a, b), flow: 0, load: 0, heat: 0, born: G.time };
    linkEdge(e);
    return e;
  }
  function linkEdge(e) {
    G.adj[e.a].set(e.b, e);
    G.adj[e.b].set(e.a, e);
    G.edges.set(ekey(e.a, e.b), e);
  }
  function removeEdge(e) {
    G.adj[e.a].delete(e.b);
    G.adj[e.b].delete(e.a);
    G.edges.delete(ekey(e.a, e.b));
  }
  const capOf = (e) => (e.kind === 'link' ? LINK_CAP : STRAND_CAP * e.lvl);
  const condOf = (e) => (e.kind === 'link' ? 4 / e.len : e.lvl / e.len);
  const allEdges = () => [...G.edges.values(), ...G.trips.map((t) => t.e)];
  function graphChanged() { G.gver++; }

  // two diagonal cables can't cross in the middle of a square
  function crosses(a, b) {
    const ax = tx(a), ay = ty(a), bx = tx(b), by = ty(b);
    if (ax === bx || ay === by) return false;
    const other = G.edges.get(ekey(idx(ax, by), idx(bx, ay)));
    return !!other && other.kind !== 'link';
  }

  function newStroke() { return { run: null, touched: new Set(), warned: false, res0: G ? { ...G.res } : null, spent0: G ? G.spent : 0, strands: 0 }; }

  // Lay one step of cable from a to b. Drawing along a cable that's already
  // there adds a strand to it instead.
  function tryConnect(a, b, st) {
    if (a === b) return 'ok';
    if (!inBi(a) || !inBi(b)) return 'bounds';
    if (cheb(a, b) !== 1) return 'bad';
    const k = ekey(a, b);
    const ex = G.edges.get(k);
    if (ex) {
      if (ex.kind === 'link' || st.touched.has(ex)) return 'ok';
      st.touched.add(ex);
      if (ex.lvl >= MAX_STRANDS) return 'max';
      if (!canPayTile(ex.kind)) return G.budget ? 'money' : 'cable';
      ex.lvl++;
      st.strands++;
      payTile(ex.kind);
      G.uver++;
      G.fx.push({ type: 'strand', x: (tx(a) + tx(b)) / 2 + 0.5, y: (ty(a) + ty(b)) / 2 + 0.5, t: 0 });
      graphChanged();
      sfx('strand');
      return 'ok';
    }
    const trip = G.trips.find((t) => ekey(t.e.a, t.e.b) === k);
    if (trip) {
      if (trip.lock > 0) { st.lockedTrip = trip; return 'locked'; }
      st.touched.add(trip.e);
      restoreTrip(trip);
      return 'ok';
    }
    if (crosses(a, b)) return 'cross';
    const ra = rough(a), rb = rough(b);
    let kind = 'land', run = 0;
    if (ra || rb) {
      if (!ra) {
        const tk = terrainOf(b);
        if (!G.budget && G.res[tk] < 1) return tk;
        if (!canPayTile(tk)) return G.budget ? 'money' : 'cable';
        st.run = { id: G.nextId++, kind: tk, len: 1, edges: [], open: true, last: a };
      } else {
        if (!st.run || !st.run.open || st.run.last !== a) return 'bad';
        if (rb) {
          if (terrainOf(b) !== st.run.kind) return 'bad';
          if (st.run.len >= MAX_SPAN) return 'long';
          st.run.len++;
        }
      }
      kind = st.run.kind;
      run = st.run.id;
    }
    if (!canPayTile(kind)) return G.budget ? 'money' : 'cable';
    const e = addEdge(a, b, kind, 1, run);
    payTile(kind);
    G.uver++;
    st.touched.add(e);
    if (run) {
      st.run.edges.push(e);
      st.run.last = b;
      if (!rb) {
        st.run.open = false;
        if (!G.budget) G.res[st.run.kind]--;
        G.runs.set(run, st.run.kind);
        st.run = null;
      }
    }
    graphChanged();
    return 'ok';
  }

  // A sea or underground cable left unfinished at the end of a drag is taken back up.
  function endStroke(st) {
    if (st && st.run && st.run.open) {
      for (const e of st.run.edges) { removeEdge(e); refundTiles(e.kind, e.lvl, 1); }
      st.run = null;
      graphChanged();
    }
  }

  function eraseEdge(e) {
    const drop = (x) => {
      if (G.edges.get(ekey(x.a, x.b)) === x) removeEdge(x);
      G.trips = G.trips.filter((t) => t.e !== x);
      if (x.kind === 'link') G.res.link++;
      else refundTiles(x.kind, x.lvl, SALVAGE);
    };
    if (e.run) {
      for (const x of allEdges().filter((y) => y.run === e.run)) drop(x);
      const kind = G.runs.get(e.run);
      if (kind) { if (!G.budget) G.res[kind]++; G.runs.delete(e.run); }
    } else drop(e);
  }

  function eraseAt(i) {
    let any = false;
    for (const e of allEdges().filter((x) => x.a === i || x.b === i)) {
      if (G.edges.get(ekey(e.a, e.b)) === e || G.trips.some((t) => t.e === e)) { eraseEdge(e); any = true; }
    }
    if (G.guard[i]) { G.guard[i] = 0; G.res.guard++; any = true; }
    if (any) { G.uver++; graphChanged(); }
    return any;
  }

  // The shortest new cable from a tile to the nearest part of a grid, or to a
  // town, over open land. Used to connect a power station as soon as it's built.
  function autoWirePath(from) {
    const dist = new Map([[from, 0]]), prev = new Map(), done = new Set();
    const Q = [from];
    const isTarget = (i) => i !== from && (G.adj[i].size > 0 || (G.occ[i] && G.occ[i].kind === 'town'));
    while (Q.length) {
      let bi = 0;
      for (let k = 1; k < Q.length; k++) if (dist.get(Q[k]) < dist.get(Q[bi])) bi = k;
      const u = Q.splice(bi, 1)[0];
      if (done.has(u)) continue;
      done.add(u);
      if (isTarget(u)) {
        const p = [];
        for (let n = u; n !== undefined; n = prev.get(n)) p.push(n);
        return p.reverse();
      }
      const du = dist.get(u);
      if (du >= AUTO_WIRE_MAX) continue;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const x = tx(u) + dx, y = ty(u) + dy;
          if (!inB(x, y)) continue;
          const v = idx(x, y);
          if (rough(v) || done.has(v)) continue;
          if (G.occ[v] && !isTarget(v)) continue;
          if (dx && dy && crosses(u, v)) continue;
          const nd = du + (dx && dy ? 1.42 : 1);
          if (nd < (dist.has(v) ? dist.get(v) : Infinity)) { dist.set(v, nd); prev.set(v, u); Q.push(v); }
        }
      }
    }
    return null;
  }

  function autoWire(i) {
    const p = autoWirePath(i);
    if (!p) return 'none';
    if (G.budget ? (p.length - 1) * PRICE.land > G.money : p.length - 1 > G.res.cable) return 'cable';
    const st = newStroke();
    for (let k = 0; k < p.length - 1; k++) if (tryConnect(p[k], p[k + 1], st) !== 'ok') break;
    endStroke(st);
    return 'ok';
  }

  function buildStation(type, i) {
    const r = placeGen(type, i);
    if (r !== 'ok') return r;
    const w = autoWire(i);
    return w === 'ok' ? 'ok' : `ok-${w}`;
  }

  function buildWithFeedback(type, c) {
    const r = buildStation(type, c);
    if (r === 'ok-cable') toast('Built, but you have no cable left to connect it.');
    else if (r === 'ok-none') toast('Built. Drag a cable from it to a grid.');
    else if (r !== 'ok') { feedback(r); return false; }
    if (!hasStation(type) && tool === type) setTool("cable");
    return true;
  }

  function placeLink(a, b) {
    if (G.res.link < 1) return 'none';
    for (const i of [a, b]) if (!inBi(i) || rough(i)) return 'rough';
    const d = edgeLen(a, b);
    if (d > LINK_RANGE) return 'far';
    if (d < 2) return 'short';
    if (G.edges.has(ekey(a, b))) return 'exists';
    addEdge(a, b, 'link');
    G.res.link--;
    G.owned.link = true;
    G.uver++;
    graphChanged();
    sfx('strand');
    return 'ok';
  }

  function placeGuard(i) {
    if (G.res.guard < 1) return 'none';
    if (!G.adj[i].size && !G.trips.some((t) => t.e.a === i || t.e.b === i)) return 'nocable';
    if (G.guard[i]) return 'already';
    G.guard[i] = 1;
    G.res.guard--;
    G.owned.guard = true;
    G.uver++;
    for (const e of G.adj[i].values()) e.heat = 0;
    sfx('strand');
    return 'ok';
  }

  // ---------------------------------------------------------------- power flow
  // Every tile with a cable is a node. Each separate grid shares its power out:
  // solar and wind first, then coal, with batteries soaking up spare power or
  // covering a shortfall. If a grid is still short, every town on it gets the
  // same share. Then the flow along each cable is worked out the way current
  // really splits: more strands and shorter routes carry more.
  function solveFlow() {
    const N = G.N;
    const comp = G.comp;
    comp.fill(-1);
    const comps = [];
    for (const g of G.gens) { g.out = 0; g.rate = 0; }
    for (const t of G.towns) { t.need = townDemand(t); t.draw = 0; t.served = 0; t.grid = -1; }
    for (const e of G.edges.values()) e.flow = 0;
    for (let s = 0; s < N; s++) {
      if (comp[s] >= 0 || !G.adj[s].size) continue;
      const id = comps.length;
      const nodes = [s];
      comp[s] = id;
      for (let k = 0; k < nodes.length; k++) {
        for (const v of G.adj[nodes[k]].keys()) if (comp[v] < 0) { comp[v] = id; nodes.push(v); }
      }
      comps.push({ id, nodes, towns: [], gens: [], supply: 0, demand: 0, served: 0 });
    }
    for (const t of G.towns) if (comp[t.i] >= 0) { comps[comp[t.i]].towns.push(t); t.grid = comp[t.i]; }
    for (const g of G.gens) if (comp[g.i] >= 0) comps[comp[g.i]].gens.push(g);
    const P = new Float64Array(N);
    let supply = 0, demand = 0, losses = 0;
    for (const t of G.towns) demand += t.need;
    for (const c of comps) {
      c.loss = 0;
      dispatch(c, P);
      solveComp(c, P);
      // Busy cables lose some of their power as heat, so the grid has to make
      // extra to cover it. Work out the loss, then share the power out again.
      let L = 0;
      for (const v of c.nodes) for (const e of G.adj[v].values()) if (v === e.a) L += edgeLoss(e);
      c.loss = Math.min(L, 0.6 * c.demand);
      if (c.loss > 0.01) {
        for (const v of c.nodes) P[v] = 0;
        dispatch(c, P);
        solveComp(c, P);
      }
      supply += c.supply;
      losses += c.loss;
    }
    for (const e of G.edges.values()) { e.load = Math.abs(e.flow) / capOf(e); e.loss = edgeLoss(e); }
    G.comps = comps;
    G.supply = supply;
    G.demand = demand;
    G.losses = losses;
    let maxLoad = 0;
    for (const e of G.edges.values()) if (e.load > maxLoad) maxLoad = e.load;
    G.maxLoad = maxLoad;
  }

  // Heat loss grows with how full a cable is and how long it is, so a busy
  // line wastes far more than a quiet one, and extra strands cut the waste.
  function edgeLoss(e) {
    const f = Math.abs(e.flow);
    const load = f / capOf(e);
    return f * load * e.len * (e.kind === 'link' ? LINK_LOSS : LOSS_RATE);
  }

  function dispatch(c, P) {
    let towns = 0;
    for (const t of c.towns) towns += t.need;
    const D = towns + c.loss;
    let R = 0, C = 0, chargeRoom = 0, dischargeRoom = 0;
    for (const g of c.gens) {
      if (g.type === 'battery') {
        g.cIn = g.soc < GEN.battery.store - 0.01 ? GEN.battery.max : 0;
        g.cOut = g.soc > 0.01 ? GEN.battery.max : 0;
        chargeRoom += g.cIn;
        dischargeRoom += g.cOut;
      } else if (g.type === 'coal') C += avail(g);
      else R += avail(g);
    }
    const A = R + C;
    let total, served, batt;
    if (A >= D) {
      const charge = Math.min(A - D, chargeRoom);
      batt = -charge;
      total = D + charge;
      served = D > 0 ? 1 : 0;
    } else {
      const dis = Math.min(D - A, dischargeRoom);
      batt = dis;
      total = A;
      served = D > 0 ? (A + dis) / D : 0;
    }
    const rOut = Math.min(R, total), cOut = total - rOut;
    for (const g of c.gens) {
      if (g.type === 'battery') {
        g.rate = batt > 0 ? (dischargeRoom ? (batt * g.cOut) / dischargeRoom : 0) : (chargeRoom ? (batt * g.cIn) / chargeRoom : 0);
        g.out = g.rate;
      } else {
        const a = avail(g);
        g.out = g.type === 'coal' ? (C ? (a * cOut) / C : 0) : (R ? (a * rOut) / R : 0);
      }
      P[g.i] += g.out;
    }
    shareOut(c, served);
    let drawSum = 0;
    for (const t of c.towns) drawSum += t.draw;
    const lossTake = c.loss * served;
    for (const t of c.towns) P[t.i] -= t.draw + (drawSum > 0 ? (lossTake * t.draw) / drawSum : 0);
    c.supply = A + dischargeRoom;
    c.avail = A;
    c.demand = towns;
    c.served = served;
  }

  // When a grid is short, the towns at the far end of its weakest lines dim
  // first, the way voltage sags at the end of a long line, while towns close to
  // the power stay lit. "Far" is measured electrically, from the last solve.
  function shareOut(c, served) {
    const ts = c.towns;
    for (const t of ts) { t.served = served; t.draw = t.need * served; }
    if (served >= 0.999 || served <= 0.001 || ts.length < 2) return;
    let hi = -Infinity, lo = Infinity;
    for (const t of ts) { const v = G.theta[t.i]; if (v > hi) hi = v; if (v < lo) lo = v; }
    if (hi - lo < 1e-6) return;
    let left = 0;
    for (const t of ts) left += t.need * (1 - served);
    const w = ts.map((t) => { const d = (hi - G.theta[t.i]) / (hi - lo); return t.need * (0.3 + d * d); });
    const cut = new Float64Array(ts.length);
    for (let pass = 0; pass < 8 && left > 1e-6; pass++) {
      let ws = 0;
      for (let k = 0; k < ts.length; k++) if (cut[k] < ts[k].need - 1e-9) ws += w[k];
      if (ws <= 0) break;
      let used = 0;
      for (let k = 0; k < ts.length; k++) {
        if (cut[k] >= ts[k].need - 1e-9) continue;
        const add = Math.min(ts[k].need - cut[k], (left * w[k]) / ws);
        cut[k] += add;
        used += add;
      }
      left -= used;
    }
    ts.forEach((t, k) => { t.draw = t.need - cut[k]; t.served = t.need > 0 ? t.draw / t.need : 1; });
  }

  // Conjugate gradient on the grid's network, with one node held at zero.
  function solveComp(c, P) {
    const nodes = c.nodes, n = nodes.length;
    if (n < 2) return;
    let any = false;
    for (const v of nodes) if (Math.abs(P[v]) > 1e-9) { any = true; break; }
    const th = G.theta;
    if (!any) { for (const v of nodes) th[v] = 0; return; }
    const loc = new Map();
    nodes.forEach((v, k) => loc.set(v, k));
    const nbJ = [], nbG = [];
    for (let k = 0; k < n; k++) {
      const js = [], gs = [];
      for (const [w, e] of G.adj[nodes[k]]) { js.push(loc.get(w)); gs.push(condOf(e)); }
      nbJ.push(js); nbG.push(gs);
    }
    const x = new Float64Array(n), b = new Float64Array(n), r = new Float64Array(n), p = new Float64Array(n), Ap = new Float64Array(n);
    const t0 = th[nodes[0]];
    let bn = 0;
    for (let k = 1; k < n; k++) { x[k] = th[nodes[k]] - t0; b[k] = P[nodes[k]]; bn += b[k] * b[k]; }
    const mul = (v, out) => {
      for (let k = 1; k < n; k++) {
        let s = 0;
        const js = nbJ[k], gs = nbG[k];
        for (let q = 0; q < js.length; q++) s += gs[q] * (v[k] - (js[q] === 0 ? 0 : v[js[q]]));
        out[k] = s;
      }
    };
    mul(x, Ap);
    let rs = 0;
    for (let k = 1; k < n; k++) { r[k] = b[k] - Ap[k]; p[k] = r[k]; rs += r[k] * r[k]; }
    const tol = 1e-10 * (1 + bn);
    for (let it = 0; it < 4 * n + 20 && rs > tol; it++) {
      mul(p, Ap);
      let pAp = 0;
      for (let k = 1; k < n; k++) pAp += p[k] * Ap[k];
      if (pAp <= 0) break;
      const alpha = rs / pAp;
      let rsn = 0;
      for (let k = 1; k < n; k++) { x[k] += alpha * p[k]; r[k] -= alpha * Ap[k]; rsn += r[k] * r[k]; }
      const beta = rsn / rs;
      rs = rsn;
      for (let k = 1; k < n; k++) p[k] = r[k] + beta * p[k];
    }
    th[nodes[0]] = 0;
    for (let k = 1; k < n; k++) th[nodes[k]] = x[k];
    for (const v of nodes) {
      for (const e of G.adj[v].values()) if (v === e.a) e.flow = condOf(e) * (th[e.a] - th[e.b]);
    }
  }

  // ---------------------------------------------------------------- overload and trips
  // A cable that carries more than it's rated for heats up and trips. Its power
  // moves straight onto the other cables, which may then overload too.
  function updateHeat(dt) {
    G.tripCD = Math.max(0, G.tripCD - dt);
    let worst = null;
    for (const e of G.edges.values()) {
      const guarded = G.guard[e.a] || G.guard[e.b];
      if (e.load > 1 && !guarded) e.heat += HEAT_RATE * (e.load - 1) * dt;
      else e.heat = Math.max(0, e.heat - COOL_RATE * dt);
      if (e.heat >= 1 && (!worst || e.heat > worst.heat)) worst = e;
    }
    if (worst && G.tripCD <= 0) tripEdge(worst);
  }

  // A breaker that trips is locked for a few seconds, longer each time the same
  // cable trips again. A cable that trips while badly overloaded, or trips a
  // third time in a row, burns out: it's gone, strands and all.
  function tripEdge(e) {
    const loadNow = e.load;
    e.trips = G.time - (e.lastTrip === undefined ? -999 : e.lastTrip) < TRIP_MEMORY ? (e.trips || 0) + 1 : 1;
    e.lastTrip = G.time;
    const fresh = G.time - (e.born === undefined ? -999 : e.born) < NEW_CABLE_GRACE;
    const burn = e.kind === 'land' && ((loadNow >= BURN_LOAD && !fresh) || e.trips >= BURN_TRIPS);
    removeEdge(e);
    e.heat = 0; e.flow = 0; e.load = 0;
    const mx = (tx(e.a) + tx(e.b)) / 2 + 0.5, my = (ty(e.a) + ty(e.b)) / 2 + 0.5;
    if (burn) {
      G.scorch.push({ a: e.a, b: e.b, left: 10 });
      G.burnt_total++;
      undoStack = [];
      pendingSnap = null;
      hudCache = '';
      G.tripCD = CASCADE_GAP;
      G.chain = G.time - G.chainT < 4 ? G.chain + 1 : 1;
      G.chainT = G.time;
      G.longestChain = Math.max(G.longestChain, G.chain);
      G.shake = 0.5;
      G.fx.push({ type: 'spark', x: mx, y: my, t: 0 });
      graphChanged();
      solveFlow();
      G.fver = G.gver;
      sfx('cascade');
      const why = loadNow >= BURN_LOAD ? `It was carrying ${Math.round(loadNow * 100)}% of what it’s rated for.` : 'It tripped three times in a row.';
      if (!mechTip('burn', `A cable burned out and is gone. ${why} Lay it again with more strands, or take another route.`)) toast(`A cable burned out. ${why}`);
      return;
    }
    const lock = LOCK_BASE + LOCK_STEP * (e.trips - 1);
    G.trips.push({ e, left: TRIP_RESET + lock, lock, lockMax: lock });
    G.tripCD = CASCADE_GAP;
    G.trips_total++;
    G.chain = G.time - G.chainT < 4 ? G.chain + 1 : 1;
    G.chainT = G.time;
    G.longestChain = Math.max(G.longestChain, G.chain);
    G.fx.push({ type: 'spark', x: mx, y: my, t: 0 });
    graphChanged();
    solveFlow();
    G.fver = G.gver;
    sfx(G.chain >= 2 ? 'cascade' : 'trip');
    if (G.chain === 3) { G.shake = 0.35; toast('The overload is spreading to other cables.'); }
    else if (!mechTip('trip', `A cable was overloaded and tripped. Its power moved onto other cables, which can trip too. Tap the gap to reset it after ${LOCK_BASE} seconds. A third trip burns it out.`)) {
      if (G.chain < 2) toast(e.trips > 1 ? `Tripped again. Locked for ${lock} seconds. One more trip and it burns out.` : 'A cable tripped. Tap the gap to reset it when the lock ends.');
    }
  }

  // A reset by hand only works once the lockout is over.
  function resetTrip(t) {
    if (t.lock > 0) return false;
    restoreTrip(t);
    return true;
  }

  function restoreTrip(t, quiet) {
    G.trips = G.trips.filter((x) => x !== t);
    const e = t.e;
    if (G.edges.has(ekey(e.a, e.b))) return;
    e.heat = 0;
    linkEdge(e);
    graphChanged();
    if (!quiet) sfx('reset');
  }

  // ---------------------------------------------------------------- simulation
  function step(dt) {
    G.time += dt;
    G.dayT += dt;
    updateWind(dt);
    for (const g of G.gens) if (g.type === 'wind') g.ang += dt * G.wind * 7;
    G.solveT -= dt;
    if (G.solveT <= 0 || G.fver !== G.gver) { solveFlow(); G.solveT = SOLVE_EVERY; G.fver = G.gver; }
    for (const g of G.gens) if (g.type === 'battery') g.soc = clamp(g.soc - g.rate * dt, 0, GEN.battery.store);

    let delivered = 0;
    for (const t of G.towns.slice()) {
      delivered += t.draw;
      t.lit += (t.served - t.lit) * Math.min(1, dt * 3);
      if (!t.wasLit && t.served > 0.05) {
        t.wasLit = true;
        G.fx.push({ type: 'lights', x: tx(t.i) + 0.5, y: ty(t.i) + 0.5, t: 0, big: !t.home });
        sfx(t.home ? 'connectSmall' : 'connect');
      }
      const graced = G.time - t.born < (t.home ? HOME_GRACE : GRACE);
      // a slight dimming is tolerated; the timer runs once a town drops below BROWNOUT_OK
      // a town that had power and lost its link to every station gets longer, and a warning
      const cut = t.wasLit && (t.grid < 0 || !G.comps[t.grid] || !G.comps[t.grid].gens.length);
      if (cut && !t.cutWarned && !t.home) {
        t.cutWarned = true;
        toast('A town has been cut off from its power. Reconnect it.');
        sfx('dusk');
      }
      if (!cut && t.served > 0.5) t.cutWarned = false;
      if (t.served < BROWNOUT_OK && !graced) t.dark += ((cut ? CUT_FILL : DARK_FILL) * (BROWNOUT_OK - t.served) * dt) / BROWNOUT_OK;
      else t.dark = Math.max(0, t.dark - DARK_DRAIN * dt);
      if (t.dark >= 1) {
        if (t.home) { abandonHome(t); if (G.over) return; continue; }
        gameOver(t);
        return;
      }
    }
    G.delivered = delivered;
    updatePeak();
    const mwh = (delivered * dt * 24) / DAY_LEN;
    G.score += mwh;
    if (G.budget) {
      let coal = 0;
      for (const g of G.gens) if (g.type === 'coal') coal += g.out;
      G.money += mwh * INCOME - ((coal * dt * 24) / DAY_LEN) * FUEL;
    }
    if (!G.targetHit && !modal && G.score >= G.map.target) {
      G.targetHit = true;
      onTargetReached();
      return;
    }

    updateHeat(dt);
    for (const t of G.trips) { t.left -= dt; t.lock = Math.max(0, (t.lock || 0) - dt); }
    for (const t of G.trips.filter((x) => x.left <= 0)) restoreTrip(t);
    for (const sc of G.scorch) sc.left -= dt;
    if (G.scorch.length) G.scorch = G.scorch.filter((sc) => sc.left > 0);
    if (G.day >= 2 && G.losses > 0.12 * (G.delivered + G.losses) && G.losses > 1.5) {
      mechTip('loss', 'Busy cables lose power as heat. Long, full cables lose the most. Extra strands or shorter routes cut the loss. Tap the gauge to see it.');
    }

    growthStep(dt);

    for (const f of G.fx) f.t += dt;
    G.fx = G.fx.filter((f) => f.t < (f.life || 0.8));

    const p = dayPhase();
    const sunNow = sun() > 0;
    if (G.lastSun !== undefined && sunNow !== G.lastSun && G.gens.some((g) => g.type === 'solar')) sfx(sunNow ? 'dawn' : 'dusk');
    G.lastSun = sunNow;
    if (p > 0.68 && p < 0.75 && G.duskWarn !== G.day) {
      const n = G.gens.filter((g) => g.type === 'solar' && G.adj[g.i].size).length;
      if (n) { G.duskWarn = G.day; toast(`Sunset soon. ${n} solar ${n === 1 ? 'farm stops' : 'farms stop'} just as the evening peak arrives.`); }
    }
    if (G.budget && G.time > 2) mechTip('budget', `Money budget is on. Delivered power earns ${money(INCOME * 10)} per 10 MWh, and coal burns some of it as fuel. Cable costs ${money(PRICE.land)} a tile, more over water or hills. Station prices are on the toolbar. Erasing gives back half.`);
    if (p > PEAK_FROM + 0.02 && p < PEAK_START && G.towns.some((t) => t.grid >= 0)) mechTip('peak', `Demand peaks every evening after sunset. The bar at the top compares tonight’s peak with what your grid can make. Keep every town lit through it to earn ${PEAK_BONUS} bonus cable.`);
    if (p > PEAK_START && p < 0.8) mechTip('evening', 'Evening peak. Towns need the most power now and solar has stopped. Batteries help here.');

    if (G.dayT >= DAY_LEN) {
      G.dayT -= DAY_LEN;
      G.day++;
      newDay();
    }

    G.saveT += dt;
    if (G.saveT > 15) { G.saveT = 0; save(); }
  }

  function deliveries() {
    const d = G.day, m = G.map, out = [];
    const n = 1 + Math.floor(d / 3);
    for (let k = 0; k < n; k++) {
      const opts = [['coal', Math.max(0.12, 0.75 - 0.09 * (d - 1))]];
      if (d >= m.solarDay) opts.push(['solar', 0.5]);
      if (d >= m.windDay) opts.push(['wind', 0.45]);
      let r = Math.random() * opts.reduce((s, o) => s + o[1], 0);
      let got = opts[0][0];
      for (const [type, w] of opts) { r -= w; if (r <= 0) { got = type; break; } }
      out.push(got);
    }
    if (d > m.solarDay && (d % 2 === 0 || Math.random() < 0.5)) out.push('battery');
    return out;
  }

  // ---------------------------------------------------------------- the evening peak
  // From mid-afternoon, a forecast shows tonight's peak demand against what the
  // grid could make then. Get through the peak with every connected town lit
  // and you earn bonus cable.
  const PEAK_FROM = 0.5, PEAK_START = 0.74, PEAK_END = 0.88;
  function peakForecast() {
    const mult = 1 + G.map.swing;
    let need = 0, make = 0;
    for (const t of G.towns) need += townBase(t) * G.map.demand * mult;
    for (const g of G.gens) {
      if (!G.adj[g.i].size) continue;
      if (g.type === 'coal') make += GEN.coal.max;
      else if (g.type === "wind") make += GEN.wind.max * siteOf(g) * G.wind;
      else if (g.type === 'battery') make += Math.min(GEN.battery.max, g.soc / 20);
    }
    return { need, make };
  }

  function connectedRatio() {
    let need = 0, got = 0;
    for (const t of G.towns) if (t.grid >= 0) { need += t.need; got += t.draw; }
    return need > 0 ? got / need : 1;
  }

  function updatePeak() {
    const p = dayPhase();
    if (p >= PEAK_START && p < PEAK_END) {
      if (!G.peak || G.peak.day !== G.day) G.peak = { day: G.day, min: 1 };
      G.peak.min = Math.min(G.peak.min, connectedRatio());
      return;
    }
    if (G.peak && G.peak.day === G.day && p >= PEAK_END) {
      const held = G.peak.min >= PEAK_HELD;
      G.peakStreak = held ? G.peakStreak + 1 : 0;
      G.peaksHeld = (G.peaksHeld || 0) + (held ? 1 : 0);
      const bonus = held ? (G.budget ? 40 + 10 * Math.min(4, G.peakStreak - 1) : PEAK_BONUS + Math.min(4, G.peakStreak - 1)) : 0;
      if (G.budget) G.money += bonus; else gain('cable', bonus);
      G.lastPeak = { held, min: G.peak.min, bonus, streak: G.peakStreak };
      G.peak = null;
      hudCache = '';
      if (held) {
        sfx('held');
        const prize = G.budget ? money(bonus) : `${bonus} cable`;
        toast(G.peakStreak > 1 ? `Peak held, ${G.peakStreak} nights running. +${prize}.` : `Peak held. +${prize}.`);
        G.fx.push({ type: 'held', x: 0, y: 0, t: 0, life: 1.6 });
      } else {
        toast(`Peak too much: some towns got only ${Math.round(G.lastPeak.min * 100)}% of the power they needed.`);
      }
    }
  }

  function newDay() {
    G.offer = null;
    expandBounds();
    G.wave = newWave(G.day, 4);
    if (G.budget) { showUpgrade([]); return; }
    gain('cable', DAILY_CABLE);
    const cards = deliveries();
    for (const k of cards) gain(k, 1);
    showUpgrade(cards);
  }

  // ---------------------------------------------------------------- progress
  function getProgress() {
    let p = null;
    try { p = JSON.parse(localStorage.getItem(PROGRESS_KEY) || 'null'); } catch (e) { p = null; }
    return p || { unlocked: 1, best: {} };
  }
  function setProgress(p) {
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(p)); } catch (e) { /* storage unavailable */ }
  }

  function onTargetReached() {
    const i = MAPS.indexOf(G.map);
    const next = MAPS[i + 1];
    const p = getProgress();
    const isNew = !!next && p.unlocked < i + 2;
    if (next) p.unlocked = Math.max(p.unlocked, i + 2);
    setProgress(p);
    if (!isNew) {
      toast(`Target reached. Play on for a best score.`);
      return;
    }
    $('#tgTitle').textContent = `${next.name} unlocked`;
    $('#tgText').textContent = `You delivered ${fmt(G.map.target)} MWh in ${G.map.name}. Next up: ${next.name}. ${next.blurb}`;
    const go = $('#btnTgNext');
    go.textContent = `Play ${next.name}`;
    go.onclick = () => { save(); askNew(next); };
    openScreen('sTarget');
  }

  function gameOver(t) {
    G.over = true;
    const p = getProgress();
    const prev = p.best[G.map.id] || 0;
    const score = Math.floor(G.score);
    p.best[G.map.id] = Math.max(prev, score);
    setProgress(p);
    try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* storage unavailable */ }
    G.overTown = t;
    G.shake = 0.7;
    user.zoom = 1; user.px = 0; user.py = 0;
    const game = G;
    sfx('cascade');
    setTimeout(() => {
      if (G !== game) return;
      $('#overWhy').textContent = t.grid < 0 && !t.wasLit
        ? `A town was never connected.`
        : `A town went without power for too long.`;
      $('#overScore').textContent = fmt(score);
      $('#overSub').textContent = `MWh delivered in ${game.day} ${game.day === 1 ? 'day' : 'days'}`;
      $('#overBest').textContent = !prev ? '' : score > prev ? `New best for ${game.map.name}.` : `Best in ${game.map.name}: ${fmt(prev)} MWh`;
      openScreen('sOver');
    }, 1400);
  }

  // ---------------------------------------------------------------- upgrades
  const ICON = {
    grant: '<svg viewBox="0 0 48 48" fill="none"><circle cx="24" cy="24" r="16" fill="#ffc83d" stroke="#a67a0c" stroke-width="3"/><path d="M28.5 17.5a6 6 0 0 0-9.5 4.8V32M16 26h9M16 32h14" stroke="#7a560a" stroke-width="3" stroke-linecap="round"/></svg>',
    cable: '<svg viewBox="0 0 48 48" fill="none" stroke-linecap="round"><path d="M6 36C14 36 16 12 24 12s10 24 18 24" stroke="#7fb0ff" stroke-width="3"/><path d="M6 31C14 31 16 7 24 7s10 24 18 24" stroke="#7fb0ff" stroke-width="3" opacity=".6"/></svg>',
    sea: '<svg viewBox="0 0 48 48" fill="none" stroke-linecap="round"><path d="M4 30c4-3 8-3 12 0s8 3 12 0 8-3 12 0" stroke="#2f7fd1" stroke-width="4"/><path d="M6 22h36" stroke="#7fb0ff" stroke-width="3"/><circle cx="6" cy="22" r="3" fill="#7fb0ff"/><circle cx="42" cy="22" r="3" fill="#7fb0ff"/></svg>',
    under: '<svg viewBox="0 0 48 48" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M3 38 18 12l7 10 5-6 15 22z" fill="#33405f"/><path d="M4 32h40" stroke="#7fb0ff" stroke-width="3" stroke-dasharray="4 4"/></svg>',
    link: '<svg viewBox="0 0 48 48" fill="none" stroke-linecap="round"><path d="M6 34Q24 4 42 34" stroke="#ffd45e" stroke-width="4"/><circle cx="6" cy="34" r="4" fill="#ffd45e"/><circle cx="42" cy="34" r="4" fill="#ffd45e"/></svg>',
    guard: '<svg viewBox="0 0 48 48" fill="none" stroke-linejoin="round"><path d="M24 6 39 12v11c0 9-6 16-15 19-9-3-15-10-15-19V12z" fill="#2fe0c0" opacity=".25" stroke="#2fe0c0" stroke-width="3"/><path d="m26 14-6 10h5l-3 9 8-12h-5z" fill="#2fe0c0"/></svg>',
    battery: '<svg viewBox="0 0 48 48" fill="none" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="14" width="30" height="20" rx="4" stroke="#2fe0c0" stroke-width="3"/><rect x="12" y="18" width="14" height="12" rx="2" fill="#2fe0c0"/><rect x="38" y="20" width="4" height="8" rx="1.5" fill="#2fe0c0"/></svg>',
    coal: '<svg viewBox="0 0 48 48" fill="none" stroke-linejoin="round"><rect x="8" y="22" width="32" height="18" rx="3" fill="#56658a"/><rect x="28" y="8" width="7" height="16" fill="#56658a"/><circle cx="34" cy="6" r="3" fill="#8b93a7"/><rect x="13" y="28" width="5" height="5" fill="#ffd76a"/><rect x="22" y="28" width="5" height="5" fill="#ffd76a"/></svg>',
    solar: '<svg viewBox="0 0 48 48" fill="none"><rect x="8" y="12" width="32" height="24" rx="3" fill="#1f61a8"/><path d="M24 12v24M8 24h32" stroke="#7fb0ff" stroke-width="2"/><circle cx="38" cy="10" r="5" fill="#ffc83d"/></svg>',
    wind: '<svg viewBox="0 0 48 48" fill="none" stroke-linecap="round"><path d="M24 24v18" stroke="#c9d6ee" stroke-width="3"/><path d="M24 24 24 6M24 24 39 32M24 24 9 32" stroke="#c9d6ee" stroke-width="4"/><circle cx="24" cy="24" r="3" fill="#fff"/></svg>',
  };
  const UPGRADES = {
    cable: { label: '20 cable', note: 'More to lay, or to re-lay busy lines', n: 20 },
    sea: { label: 'Sea cable', note: 'Cross water', n: 1 },
    under: { label: 'Underground', note: 'Go through a hill', n: 1 },
    link: { label: 'Interconnector', note: `A strong link up to ${LINK_RANGE} tiles long, over anything`, n: 1 },
    guard: { label: '2 surge guards', note: 'Cables joined at a guard never trip', n: 2 },
    battery: { label: 'Battery', note: 'Stores spare power for later', n: 1 },
    coal: { label: 'Coal plant', note: 'Steady power, day and night', n: 1 },
    grant: { label: `${money(GRANT)} grant`, note: 'Money to build with', n: GRANT },
  };

  // In budget games, cable, stations, sea and underground cables are bought with
  // money, so the day's choice is between a grant and the special tools.
  function upgradeKeys() {
    const bought = ['cable', 'sea', 'under', 'battery', 'coal'];
    return Object.keys(UPGRADES).filter((k) =>
      (G.budget ? !bought.includes(k) : k !== 'grant') &&
      (k !== 'sea' || G.water.some((v) => v)) &&
      (k !== 'under' || G.map.hills > 0) &&
      (k !== 'battery' || G.day > G.map.solarDay));
  }

  // Three different choices: always one way to build further, one way to
  // protect or strengthen the grid, then one more from anything left.
  function pickUpgrades() {
    const keys = upgradeKeys();
    const out = [];
    const take = (list) => {
      const pool = list.filter((k) => keys.includes(k) && !out.includes(k));
      if (pool.length) out.push(pick(pool));
    };
    take(G.budget ? ['grant'] : ['cable', 'sea', 'under']);
    take(['link', 'guard']);
    take(keys);
    return out;
  }

  function listCards(cards) {
    const counts = {};
    for (const c of cards) counts[c] = (counts[c] || 0) + 1;
    const parts = Object.entries(counts).map(([k, n]) => `${n} ${n === 1 ? GEN[k].name : GEN[k].plural}`);
    return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] || '';
  }

  function upgradeText(cards) {
    const lp = G.lastPeak;
    const peakLine = !lp ? '' : lp.held
      ? `Last night’s peak held${lp.streak > 1 ? ` (${lp.streak} nights running)` : ''}: +${G.budget ? money(lp.bonus) : `${lp.bonus} cable`}. `
      : `Last night’s peak was too much: some towns got ${Math.round(lp.min * 100)}%. `;
    if (G.budget) {
      const earned = G.money - (G.dayStartMoney === undefined ? MONEY_START : G.dayStartMoney) + (G.spent - (G.dayStartSpent || 0));
      G.dayStartMoney = G.money;
      G.dayStartSpent = G.spent;
      return `${peakLine}You earned ${money(earned)} after fuel and have ${money(G.money)}. Pick one upgrade.`;
    }
    return `${peakLine}You get ${DAILY_CABLE} more cable${cards && cards.length ? ` and ${listCards(cards)}` : ''}. Pick one upgrade.`;
  }

  // Kept in the save until you pick, so closing the game here doesn't lose the upgrade.
  function showUpgrade(cards) {
    if (!G.offer) G.offer = { keys: pickUpgrades(), cards: cards || [], text: upgradeText(cards) };
    cards = G.offer.cards;
    $('#upTitle').textContent = `Day ${G.day}`;
    $('#upText').textContent = G.offer.text;
    const box = $('#choices');
    box.innerHTML = '';
    for (const k of G.offer.keys) {
      const u = UPGRADES[k];
      const btn = document.createElement('button');
      btn.className = 'choice';
      btn.innerHTML = `${ICON[k]}<span>${u.label}</span><small>${u.note}</small>`;
      btn.addEventListener('click', () => {
        if (k === 'grant') G.money += u.n; else gain(k, u.n);
        G.owned[k] = true;
        G.offer = null;
        hudCache = '';
        closeScreen();
        measure();
        save();
        if (k === 'link') mechTip('link', `Interconnector: tap the Link tool, then tap two points up to ${LINK_RANGE} tiles apart. It crosses anything and carries ${LINK_CAP} MW.`);
        if (k === 'guard') mechTip('guard', 'Surge guard: tap a cable joint. Cables joined there never trip.');
      });
      box.appendChild(btn);
    }
    openScreen('sUpgrade');
    if (cards && cards.includes('solar')) mechTip('solar', 'Solar only works in daylight, but demand peaks after sunset. A battery stores spare daytime power.', true);
    else if (cards && cards.includes('wind')) mechTip('wind', 'Wind farms make power when the wind blows. They do best by water.', true);
    else if (cards && cards.includes('battery')) mechTip('battery', 'A battery charges from spare power on its grid and gives it back when the grid is short.', true);
  }

  // ---------------------------------------------------------------- save / load
  function save() {
    if (!G || G.over || G.demo) return;
    const water = [], mount = [], deco = [], guard = [];
    for (let i = 0; i < G.N; i++) {
      if (G.water[i]) water.push(i);
      if (G.mount[i]) mount.push(i);
      if (G.deco[i]) deco.push(i, G.deco[i]);
      if (G.guard[i]) guard.push(i);
    }
    const tripOf = new Map(G.trips.map((t) => [t.e, t]));
    const data = {
      v: 4, map: G.map.id, W: G.W, H: G.H, water, mount, deco, guard, targetHit: G.targetHit,
      edges: allEdges().map((e) => { const t = tripOf.get(e); return [e.a, e.b, e.kind, e.lvl, e.run, t ? t.left : -1, t ? t.lock : 0, e.trips || 0]; }),
      runs: [...G.runs],
      towns: G.towns.map((t) => [t.i, t.bornDay, t.dark, t.home ? 1 : 0, t.parent ? G.towns.indexOf(t.parent) : -1]), wave: G.wave, plan: G.plan, peakStreak: G.peakStreak, lastPeak: G.lastPeak, budget: G.budget, money: G.money, spent: G.spent, dayStartMoney: G.dayStartMoney, dayStartSpent: G.dayStartSpent,
      gens: G.gens.map((g) => [g.type, g.i, g.soc]),
      res: G.res, owned: G.owned, time: G.time, day: G.day, dayT: G.dayT, score: G.score,
      bounds: G.bounds, wind: G.wind, windTarget: G.windTarget, speed: G.speed, nextId: G.nextId, offer: G.offer,
    };
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); } catch (e) { /* storage unavailable */ }
  }

  function load() {
    let data;
    try { data = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch (e) { data = null; }
    if (!data || data.v !== 4) return false;
    G = blankState(data.W, data.H);
    G.map = MAPS.find((m) => m.id === data.map) || MAPS[0];
    for (const i of data.water) G.water[i] = 1;
    for (const i of data.mount) G.mount[i] = 1;
    for (let k = 0; k < data.deco.length; k += 2) G.deco[data.deco[k]] = data.deco[k + 1];
    for (const i of data.guard) G.guard[i] = 1;
    Object.assign(G, {
      targetHit: !!data.targetHit, time: data.time, day: data.day, dayT: data.dayT, score: data.score, bounds: data.bounds,
      wind: data.wind, windTarget: data.windTarget, speed: data.speed || 1, nextId: data.nextId, offer: data.offer || null,
    });
    Object.assign(G.res, data.res);
    G.owned = data.owned || {};
    for (const [a, b, kind, lvl, run, left, lock, trips] of data.edges) {
      const e = { a, b, kind, lvl, run, len: edgeLen(a, b), flow: 0, load: 0, heat: 0 };
      if (trips) { e.trips = trips; e.lastTrip = data.time; }
      if (left >= 0) G.trips.push({ e, left, lock: lock || 0, lockMax: Math.max(1, lock || 0) }); else linkEdge(e);
    }
    G.runs = new Map(data.runs);
    for (const [i, bornDay, dark, home] of data.towns) {
      const t = { id: G.nextId++, i, bornDay, born: -99, need: 0, served: 0, draw: 0, lit: 1, dark, grid: -1, wasLit: true };
      if (home) t.home = true;
      G.occ[i] = { kind: 'town', t };
      G.towns.push(t);
    }
    data.towns.forEach((row, k) => { if (row[4] >= 0 && G.towns[row[4]]) G.towns[k].parent = G.towns[row[4]]; });
    Object.assign(G, { wave: data.wave || newWave(data.day || 1, 4), plan: data.plan ?? null, peakStreak: data.peakStreak || 0, lastPeak: data.lastPeak || null, budget: !!data.budget, money: data.money || 0, spent: data.spent || 0, dayStartMoney: data.dayStartMoney, dayStartSpent: data.dayStartSpent || 0 });
    for (const [type, i, soc] of data.gens) {
      const g = { id: G.nextId++, type, i, born: -99, out: 0, rate: 0, ang: 0, soc, site: siteFactor(type, i) };
      G.occ[i] = { kind: 'gen', g };
      G.gens.push(g);
    }
    undoStack = [];
    pendingSnap = null;
    user.zoom = 1; user.px = 0; user.py = 0;
    camSnap = true;
    graphChanged();
    return true;
  }

  // ---------------------------------------------------------------- undo
  // Covers cables, power stations and guards. Each undo puts them back and
  // returns what they cost.
  let undoStack = [];
  let pendingSnap = null;
  function snapNet() {
    return {
      uver: G.uver,
      edges: allEdges().map((e) => [e, e.lvl]),
      runs: [...G.runs], res: { ...G.res }, spent: G.spent, gens: G.gens.slice(), guard: G.guard.slice(),
    };
  }
  // Anything given to the player also goes into the undo snapshots, so undoing
  // something from before a delivery doesn't take the delivery away.
  function gain(k, n) {
    G.res[k] += n;
    for (const s of undoStack) s.res[k] += n;
    if (pendingSnap) pendingSnap.res[k] += n;
  }
  function commitUndo() {
    if (pendingSnap && pendingSnap.uver !== G.uver) {
      undoStack.push(pendingSnap);
      if (undoStack.length > 30) undoStack.shift();
    }
    pendingSnap = null;
    hudCache = '';
  }
  function undo() {
    commitUndo();
    const s = undoStack.pop();
    if (!s) return;
    // Undo puts cables back but never resets a breaker: anything tripped now stays tripped.
    const tripped = new Map(G.trips.map((t) => [t.e, t]));
    for (const e of [...G.edges.values()]) removeEdge(e);
    G.trips = [];
    for (const [e, lvl] of s.edges) {
      e.lvl = lvl;
      if (tripped.has(e)) G.trips.push(tripped.get(e)); else { e.heat = 0; linkEdge(e); }
    }
    G.runs = new Map(s.runs);
    Object.assign(G.res, s.res);
    if (G.budget) spend(s.spent - G.spent);
    for (const g of G.gens) if (G.occ[g.i] && G.occ[g.i].g === g) G.occ[g.i] = null;
    G.gens = [];
    for (const g of s.gens) {
      if (G.occ[g.i]) { G.res[g.type]++; continue; }
      G.occ[g.i] = { kind: 'gen', g };
      G.gens.push(g);
    }
    G.guard.set(s.guard);
    G.uver++;
    graphChanged();
    hudCache = '';
  }

  // ---------------------------------------------------------------- camera
  function baseCam() {
    const B = G.bounds;
    const bw = B.x1 - B.x0 + 1.6;
    const bh = B.y1 - B.y0 + 1.6;
    const availH = Math.max(100, view.h - view.top - view.bottom);
    const availW = Math.max(100, view.w - view.right);
    const s = Math.min(availW / bw, availH / bh);
    return { x: (B.x0 + B.x1 + 1) / 2, y: (B.y0 + B.y1 + 1) / 2, s };
  }
  function targetCam() {
    const b = baseCam();
    const B = G.bounds;
    const s = b.s * user.zoom;
    // Only allow panning as far as zoom makes room for, so the map stays on screen.
    const slack = 1 - 1 / user.zoom;
    const hx = ((B.x1 - B.x0 + 1.6) / 2) * slack;
    const hy = ((B.y1 - B.y0 + 1.6) / 2) * slack;
    user.px = clamp(user.px, -hx, hx);
    user.py = clamp(user.py, -hy, hy);
    return { x: b.x + user.px, y: b.y + user.py, s };
  }
  function updateCamera(dt) {
    if (!G) return;
    const t = targetCam();
    if (camSnap) { cam.x = t.x; cam.y = t.y; cam.s = t.s; camSnap = false; return; }
    const k = 1 - Math.exp(-dt * 6);
    cam.x += (t.x - cam.x) * k;
    cam.y += (t.y - cam.y) * k;
    cam.s += (t.s - cam.s) * k;
  }
  function screenCenterY() { return view.top + (view.h - view.top - view.bottom) / 2; }
  function screenCenterX() { return (view.w - view.right) / 2; }
  const sx = (wx) => (wx - cam.x) * cam.s + screenCenterX();
  const sy = (wy) => (wy - cam.y) * cam.s + screenCenterY();
  const wxOf = (px) => (px - screenCenterX()) / cam.s + cam.x;
  const wyOf = (py) => (py - screenCenterY()) / cam.s + cam.y;

  // ---------------------------------------------------------------- input
  const pointers = new Map();
  let action = null;
  let pinch = null;
  let gestureLock = false;
  const EDIT_TOOLS = new Set(['cable', 'erase', 'coal', 'solar', 'wind', 'battery', 'link', 'guard']);

  function tileAtWorld(wx, wy) {
    const x = Math.floor(wx), y = Math.floor(wy);
    if (!inMap(x, y)) return -1;
    return idx(x, y);
  }

  function stepToward(from, to) {
    const fx = tx(from), fy = ty(from), gx = tx(to), gy = ty(to);
    const dx = gx - fx, dy = gy - fy;
    const ax = Math.abs(dx), ay = Math.abs(dy);
    let sxv = Math.sign(dx), syv = Math.sign(dy);
    if (ax > ay * 2) syv = 0;
    else if (ay > ax * 2) sxv = 0;
    return idx(fx + sxv, fy + syv);
  }

  function feedback(res, trip) {
    const msg = {
      locked: trip ? `That breaker is locked for ${Math.ceil(trip.lock)} more ${Math.ceil(trip.lock) === 1 ? 'second' : 'seconds'}.` : 'That breaker is still locked.',
      cable: G.budget ? 'Not enough money to lay that. Power you deliver earns more.' : 'Out of cable. Erase some, or wait for the next day.',
      money: 'Not enough money. Power you deliver earns more.',
      unavailable: 'That isn’t available yet.',
      sea: 'You need a sea cable to cross water.',
      under: G.map.hills ? 'You need an underground cable to go through a hill.' : 'Hills block cables.',
      long: `That's too long. Sea and underground cables can be up to ${MAX_SPAN} tiles.`,
      cross: 'Cables can’t cross diagonally in the middle of a square.',
      max: `That cable already has ${MAX_STRANDS} strands, the most it can take.`,
      'coal-near': `Coal plants have to be more than ${COAL_CLEAR} tiles from a town.`,
      'coal-water': 'Coal plants need water next to them for cooling. Build one beside a river or lake.',
      occ: 'Something is already there.',
      rough: 'Build on open land.',
      bounds: 'That land isn’t open yet. The map grows each day.',
      far: `Interconnectors can be up to ${LINK_RANGE} tiles long.`,
      short: 'Interconnectors are for longer jumps. Use cable for short ones.',
      exists: 'Those two points are already joined.',
      nocable: 'Tap a cable joint to put a surge guard on it.',
      already: 'That joint already has a surge guard.',
    }[res];
    if (msg) toast(msg);
    if (res === 'cable') flashCount('cable');
    else if (res === 'sea' || res === 'under') flashCount(res);
  }

  const canStart = (c) => c >= 0 && inBi(c) && !rough(c);

  function cableMove(wx, wy, a) {
    const c = tileAtWorld(wx, wy);
    if (c < 0 || c === a.last) return;
    if (a.last < 0) {
      if (canStart(c)) a.last = c;
      return;
    }
    const cx = tx(c) + 0.5, cy = ty(c) + 0.5;
    const near = Math.hypot(wx - cx, wy - cy) < 0.46;
    const cheb1 = cheb(c, a.last);
    if (!near && cheb1 <= 1) return;
    let cur = a.last;
    let guard = 0;
    while (cur !== c && guard++ < 64) {
      const nx = stepToward(cur, c);
      const r = tryConnect(cur, nx, a.st);
      if (r === 'max') { if (!a.st.warned) { feedback(r); a.st.warned = true; } cur = nx; continue; }
      if (r !== 'ok') {
        if (!a.st.warned && r !== 'bad') { feedback(r, a.st.lockedTrip); a.st.warned = true; }
        if ((r === 'bad' || r === 'cross') && canStart(nx) && !(a.st.run && a.st.run.open)) { cur = nx; continue; }
        break;
      }
      cur = nx;
    }
    a.last = cur;
  }

  function eraseMove(wx, wy, a) {
    const c = tileAtWorld(wx, wy);
    if (c < 0) return;
    if (a.last < 0 || a.last === c) { if (a.last !== c) eraseAt(c); a.last = c; return; }
    let cur = a.last, guard = 0;
    while (cur !== c && guard++ < 64) { cur = stepToward(cur, c); eraseAt(cur); }
    a.last = c;
  }

  function tappedTrip(c, wx, wy) {
    let best = null, bd = 0.9;
    for (const t of G.trips) {
      const mx = (tx(t.e.a) + tx(t.e.b)) / 2 + 0.5, my = (ty(t.e.a) + ty(t.e.b)) / 2 + 0.5;
      const d = Math.hypot(wx - mx, wy - my);
      if (d < bd) { bd = d; best = t; }
    }
    if (best) return best;
    return G.trips.find((t) => t.e.a === c || t.e.b === c) || null;
  }

  function tapAt(a, c, wx, wy) {
    const trip = tappedTrip(c, wx, wy);
    if (trip && (a.tool === 'cable' || a.tool === 'erase')) {
      if (a.tool === 'erase') { eraseEdge(trip.e); G.uver++; graphChanged(); return; }
      if (resetTrip(trip)) toast(trip.e.trips > 1 ? `Breaker reset. It has tripped ${trip.e.trips} times; one more and it burns out.` : 'Breaker reset.');
      else feedback('locked', trip);
      return;
    }
    if (c < 0) return;
    const o = G.occ[c];
    if (a.tool === 'cable') {
      if (o && o.kind === 'town' && !G.over) { openInspect(o.t); return; }
      if (o && o.kind === 'gen') { toast(genInfo(o.g)); return; }
      if (G.adj[c].size) toast(cableInfo(c));
      return;
    }
    if (a.tool === 'erase') {
      if (o && o.kind === 'gen') { removeGen(o.g); toast(`${cap1(GEN[o.g.type].name)} removed. You can build it again somewhere else.`); }
      else eraseAt(c);
      return;
    }
    if (GEN[a.tool]) {
      buildWithFeedback(a.tool, c);
      return;
    }
    if (a.tool === 'link') {
      if (linkStart < 0) {
        if (!inBi(c) || rough(c)) { feedback('rough'); return; }
        linkStart = c;
        toast('Now tap the other end.');
      } else if (c === linkStart) {
        linkStart = -1;
      } else {
        const r = placeLink(linkStart, c);
        if (r !== 'ok') { feedback(r); return; }
        linkStart = -1;
        setTool('cable');
      }
      return;
    }
    if (a.tool === 'guard') {
      const r = placeGuard(c);
      if (r !== 'ok') { feedback(r); return; }
      if (G.res.guard <= 0) setTool('cable');
    }
  }

  const cap1 = (s) => s[0].toUpperCase() + s.slice(1);
  function genInfo(g) {
    const name = cap1(GEN[g.type].name);
    if (!G.adj[g.i].size) return `${name}. It has no cable yet.`;
    if (g.type === 'battery') {
      const pct = Math.round((g.soc / GEN.battery.store) * 100);
      const doing = g.rate > 0.05 ? `giving ${mw(g.rate)} MW` : g.rate < -0.05 ? `charging at ${mw(-g.rate)} MW` : 'idle';
      return `Battery, ${pct}% full, ${doing}.`;
    }
    let text = `${name}: making ${mw(g.out)} of ${mw(genMax(g))} MW.`;
    if (g.type === 'solar' && sun() <= 0) text += ' The sun is down.';
    if (g.type === 'wind' || g.type === 'solar') text += ` Its site (${siteNote(g.type, g.i)}) gives ${Math.round(siteOf(g) * 100)}% of normal output.`;
    if (g.type === 'wind') text += ` Wind is at ${Math.round(G.wind * 100)}%.`;
    if (g.type === 'coal' && g.out < avail(g) - 0.1) text += ' Running below full because the grid doesn’t need more.';
    return text;
  }
  function cableInfo(c) {
    let e = null;
    for (const x of G.adj[c].values()) if (!e || x.load > e.load) e = x;
    if (!e) return '';
    if (e.kind === 'link') return `Interconnector: carrying ${mw(Math.abs(e.flow))} of ${LINK_CAP} MW.`;
    const strands = `${e.lvl} ${e.lvl === 1 ? 'strand' : 'strands'}`;
    const more = e.lvl < MAX_STRANDS ? ' Draw along it again to add a strand.' : '';
    const loss = e.loss > 0.05 ? `, losing ${mw(e.loss)} MW as heat` : '';
    return `Carrying ${mw(Math.abs(e.flow))} of ${capOf(e)} MW on ${strands}${loss}.${more} Press and hold it to see what happens if it fails.`;
  }

  function resetTouches() {
    pointers.clear();
    if (action) endStroke(action.st);
    action = null;
    pinch = null;
    gestureLock = false;
  }

  function onDown(e) {
    if (!G || modal) return;
    if (inspect) { closeInspect(); return; }
    const arrow = e.isPrimary && edgeArrows.find((a) => Math.hypot(a.x - e.clientX, a.y - e.clientY) < 26);
    if (arrow) { lookAt(arrow.t); return; }
    if (e.isPrimary) resetTouches();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1 && !gestureLock) {
      const wx = wxOf(e.clientX), wy = wyOf(e.clientY);
      commitUndo();
      if (EDIT_TOOLS.has(tool)) pendingSnap = snapNet();
      action = { tool, sx: e.clientX, sy: e.clientY, px: e.clientX, py: e.clientY, moved: false, last: -1, st: newStroke() };
      if (tool === 'cable') {
        const c = tileAtWorld(wx, wy);
        if (canStart(c)) action.last = c;
        if (c >= 0 && G.adj[c].size) {
          const a = action;
          a.holdTimer = setTimeout(() => { if (action === a && !a.moved && pointers.size === 1) openWhatIf(a, c, wx, wy); }, HOLD_MS);
        }
      } else if (tool === 'erase') {
        action.startTile = tileAtWorld(wx, wy);
      }
    } else if (pointers.size === 2) {
      if (action) endStroke(action.st);
      action = null;
      gestureLock = true;
      startPinch();
    }
  }

  function startPinch() {
    const [p1, p2] = [...pointers.values()];
    const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
    pinch = { d0: Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1, z0: user.zoom, wx: wxOf(mx), wy: wyOf(my) };
  }

  function onMove(e) {
    if (!pointers.has(e.pointerId)) {
      if (G && !modal && e.pointerType === 'mouse') hoverTile = tileAtWorld(wxOf(e.clientX), wyOf(e.clientY));
      return;
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size >= 2) {
      const [p1, p2] = [...pointers.values()];
      const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
      const d = Math.hypot(p1.x - p2.x, p1.y - p2.y);
      user.zoom = clamp((pinch.z0 * d) / pinch.d0, 1, 3.2);
      const b = baseCam();
      const s = b.s * user.zoom;
      user.px = pinch.wx - (mx - screenCenterX()) / s - b.x;
      user.py = pinch.wy - (my - screenCenterY()) / s - b.y;
      camSnap = true;
      return;
    }
    if (!action) return;
    action.px = e.clientX;
    action.py = e.clientY;
    if (action.tool === 'whatif') return;
    if (Math.hypot(e.clientX - action.sx, e.clientY - action.sy) > 6) {
      if (!action.moved && action.tool === 'erase') { action.last = action.startTile; if (action.last >= 0) eraseAt(action.last); }
      action.moved = true;
      clearTimeout(action.holdTimer);
    }
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of (events.length ? events : [e])) {
      const wx = wxOf(ev.clientX), wy = wyOf(ev.clientY);
      if (action.tool === 'cable') cableMove(wx, wy, action);
      else if (action.tool === 'erase' && action.moved) eraseMove(wx, wy, action);
    }
  }

  function onUp(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) gestureLock = false;
    if (!action) return;
    const a = action;
    action = null;
    clearTimeout(a.holdTimer);
    if (a.tool === 'whatif') { closeWhatIf(); pendingSnap = null; return; }
    endStroke(a.st);
    setTimeout(commitUndo, 0);
    if (a.moved || e.type === 'pointercancel') return;
    const wx = wxOf(e.clientX), wy = wyOf(e.clientY);
    tapAt(a, tileAtWorld(wx, wy), wx, wy);
  }

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  canvas.addEventListener('lostpointercapture', (e) => {
    if (pointers.has(e.pointerId)) onUp(new PointerEvent('pointercancel', { pointerId: e.pointerId }));
  });
  // Belt and braces: when the last finger leaves the glass, forget everything.
  window.addEventListener('touchend', (e) => {
    if (e.touches.length) return;
    setTimeout(() => { if (pointers.size) resetTouches(); }, 60);
  });
  window.addEventListener('touchcancel', (e) => {
    if (e.touches.length) return;
    setTimeout(() => { if (pointers.size) resetTouches(); }, 60);
  });
  canvas.addEventListener('pointerleave', () => { hoverTile = -1; });
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => {
    if (!G || modal) return;
    e.preventDefault();
    const before = { x: wxOf(e.clientX), y: wyOf(e.clientY) };
    user.zoom = clamp(user.zoom * Math.exp(-e.deltaY * 0.0015), 1, 3.2);
    const b = baseCam();
    const s = b.s * user.zoom;
    user.px = before.x - (e.clientX - screenCenterX()) / s - b.x;
    user.py = before.y - (e.clientY - screenCenterY()) / s - b.y;
    camSnap = true;
  }, { passive: false });

  // ---------------------------------------------------------------- rendering
  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function popScale(born) {
    const t = (G.time - born) / 0.45;
    if (t >= 1) return 1;
    if (t <= 0) return 0;
    return 1 + Math.sin(t * Math.PI) * 0.25 - (1 - t) * (1 - t) * 0.9;
  }

  const hexRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const COOL = hexRgb('#7fb0ff'), WARM = hexRgb('#ffc83d'), HOT = hexRgb(PAL.hot);
  function loadRgb(L) {
    const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
    if (L < 0.6) return COOL;
    if (L < 0.9) return mix(COOL, WARM, (L - 0.6) / 0.3);
    if (L < 1) return mix(WARM, HOT, (L - 0.9) / 0.1);
    return HOT;
  }
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a.toFixed(3)})`;

  function render() {
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.fillStyle = PAL.bg;
    ctx.fillRect(0, 0, view.w, view.h);
    if (!G) return;
    const s = cam.s;
    const B = G.bounds;
    if (G.shake > 0 && !REDUCED_MOTION) {
      const amp = s * 0.14 * Math.min(1, G.shake * 2);
      ctx.translate(rnd(-amp, amp), rnd(-amp, amp));
    }

    const vx0 = Math.max(0, Math.floor(wxOf(0)) - 1);
    const vx1 = Math.min(G.W - 1, Math.ceil(wxOf(view.w)) + 1);
    const vy0 = Math.max(0, Math.floor(wyOf(0)) - 1);
    const vy1 = Math.min(G.H - 1, Math.ceil(wyOf(view.h)) + 1);

    // land
    ctx.fillStyle = PAL.landOut;
    ctx.fillRect(sx(0), sy(0), G.W * s, G.H * s);
    ctx.fillStyle = PAL.land;
    ctx.fillRect(sx(B.x0), sy(B.y0), (B.x1 - B.x0 + 1) * s, (B.y1 - B.y0 + 1) * s);

    // decoration + grid
    for (let y = vy0; y <= vy1; y++) {
      for (let x = vx0; x <= vx1; x++) {
        const i = idx(x, y);
        if (rough(i) || G.adj[i].size || G.occ[i]) continue;
        const cx = sx(x + 0.5), cy = sy(y + 0.5);
        if (G.deco[i]) {
          ctx.fillStyle = inB(x, y) ? PAL.tree : 'rgba(0,0,0,0.06)';
          const r = s * (0.12 + G.deco[i] * 0.04);
          ctx.beginPath(); ctx.arc(cx + (G.deco[i] - 2) * s * 0.12, cy, r, 0, Math.PI * 2); ctx.fill();
        } else if (inB(x, y)) {
          ctx.fillStyle = PAL.grid;
          ctx.fillRect(cx - 1, cy - 1, 2, 2);
        }
      }
    }

    // water
    ctx.fillStyle = PAL.water;
    for (let y = vy0; y <= vy1; y++) {
      for (let x = vx0; x <= vx1; x++) {
        if (G.water[idx(x, y)]) ctx.fillRect(sx(x) - 0.5, sy(y) - 0.5, s + 1, s + 1);
      }
    }
    // soft shoreline
    ctx.strokeStyle = PAL.waterEdge;
    ctx.lineWidth = Math.max(1, s * 0.06);
    ctx.beginPath();
    for (let y = vy0; y <= vy1; y++) {
      for (let x = vx0; x <= vx1; x++) {
        if (!G.water[idx(x, y)]) continue;
        if (y > 0 && !G.water[idx(x, y - 1)]) { ctx.moveTo(sx(x), sy(y)); ctx.lineTo(sx(x + 1), sy(y)); }
        if (y < G.H - 1 && !G.water[idx(x, y + 1)]) { ctx.moveTo(sx(x), sy(y + 1)); ctx.lineTo(sx(x + 1), sy(y + 1)); }
        if (x > 0 && !G.water[idx(x - 1, y)]) { ctx.moveTo(sx(x), sy(y)); ctx.lineTo(sx(x), sy(y + 1)); }
        if (x < G.W - 1 && !G.water[idx(x + 1, y)]) { ctx.moveTo(sx(x + 1), sy(y)); ctx.lineTo(sx(x + 1), sy(y + 1)); }
      }
    }
    ctx.stroke();

    // hills
    ctx.fillStyle = PAL.mount;
    for (let y = vy0; y <= vy1; y++) {
      for (let x = vx0; x <= vx1; x++) {
        if (G.mount[idx(x, y)]) ctx.fillRect(sx(x) - 0.5, sy(y) - 0.5, s + 1, s + 1);
      }
    }
    for (let y = vy0; y <= vy1; y++) {
      for (let x = vx0; x <= vx1; x++) {
        const i = idx(x, y);
        if (!G.mount[i] || G.adj[i].size) continue;
        const cx = sx(x + 0.5), base = sy(y + 0.85);
        const h = s * (0.5 + ((x * 7 + y * 13) % 3) * 0.08);
        const w = s * 0.42;
        ctx.fillStyle = PAL.mountDark;
        ctx.beginPath(); ctx.moveTo(cx - w, base); ctx.lineTo(cx, base - h); ctx.lineTo(cx + w, base); ctx.closePath(); ctx.fill();
        ctx.fillStyle = PAL.mountLight;
        ctx.beginPath(); ctx.moveTo(cx - w, base); ctx.lineTo(cx, base - h); ctx.lineTo(cx - w * 0.1, base); ctx.closePath(); ctx.fill();
      }
    }

    // dim outside bounds
    ctx.fillStyle = 'rgba(2,4,10,0.45)';
    const bx0 = sx(B.x0), by0 = sy(B.y0), bx1 = sx(B.x1 + 1), by1 = sy(B.y1 + 1);
    ctx.fillRect(sx(0), sy(0), G.W * s, by0 - sy(0));
    ctx.fillRect(sx(0), by1, G.W * s, sy(G.H) - by1);
    ctx.fillRect(sx(0), by0, bx0 - sx(0), by1 - by0);
    ctx.fillRect(bx1, by0, sx(G.W) - bx1, by1 - by0);

    drawNight();
    drawCables();
    drawScorch();
    for (const g of G.gens) drawGen(g);
    for (const t of G.towns) if (!t.home) drawTown(t);
    for (const t of G.towns) if (t.home) drawTown(t);
    drawPlan();
    drawTrips();

    // effects
    for (const f of G.fx) {
      const k = f.t / 0.8;
      if (f.type === 'spark') {
        ctx.strokeStyle = rgba(HOT, 1 - k);
        ctx.lineWidth = s * 0.08;
        for (let r = 0; r < 6; r++) {
          const a = r * 1.05 + f.x;
          ctx.beginPath();
          ctx.moveTo(sx(f.x) + Math.cos(a) * s * 0.2 * k, sy(f.y) + Math.sin(a) * s * 0.2 * k);
          ctx.lineTo(sx(f.x) + Math.cos(a) * s * (0.3 + k * 0.7), sy(f.y) + Math.sin(a) * s * (0.3 + k * 0.7));
          ctx.stroke();
        }
      } else if (f.type === 'strand') {
        ctx.strokeStyle = `rgba(200,225,255,${(0.8 * (1 - k)).toFixed(3)})`;
        ctx.lineWidth = s * 0.06;
        ctx.beginPath(); ctx.arc(sx(f.x), sy(f.y), s * (0.15 + k * 0.4), 0, Math.PI * 2); ctx.stroke();
      } else if (f.type === 'lights') {
        // lights on: a warm ripple spreading out from the town
        const r0 = f.big ? 0.7 : 0.35, r1 = f.big ? 2.2 : 1.1;
        for (const off of [0, 0.25]) {
          const q = clamp(k - off, 0, 1);
          if (q <= 0 || q >= 1) continue;
          ctx.strokeStyle = `rgba(255,215,106,${(0.8 * (1 - q)).toFixed(3)})`;
          ctx.lineWidth = s * (f.big ? 0.12 : 0.08) * (1 - q * 0.6);
          ctx.beginPath(); ctx.arc(sx(f.x), sy(f.y), s * (r0 + (r1 - r0) * q), 0, Math.PI * 2); ctx.stroke();
        }
      } else if (f.type === 'gone') {
        ctx.fillStyle = `rgba(140,150,170,${(0.5 * (1 - k)).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(sx(f.x), sy(f.y) - s * k * 0.4, s * (0.2 + k * 0.5), 0, Math.PI * 2); ctx.fill();
      }
    }
    for (const f of G.fx) {
      if (f.type !== 'held') continue;
      // the grid held: a soft glow round the edge of the screen
      const a = 0.35 * Math.sin(Math.PI * clamp(f.t / f.life, 0, 1));
      const g1 = ctx.createRadialGradient(view.w / 2, view.h / 2, Math.min(view.w, view.h) * 0.35, view.w / 2, view.h / 2, Math.max(view.w, view.h) * 0.75);
      g1.addColorStop(0, 'rgba(47,224,192,0)');
      g1.addColorStop(1, `rgba(47,224,192,${a.toFixed(3)})`);
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, view.w, view.h);
    }

    // tool hints
    if (tool === 'link' && linkStart >= 0) {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 180);
      ctx.strokeStyle = PAL.link;
      ctx.lineWidth = s * 0.1;
      ctx.beginPath(); ctx.arc(sx(tx(linkStart) + 0.5), sy(ty(linkStart) + 0.5), s * (0.42 + pulse * 0.1), 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([s * 0.1, s * 0.15]);
      ctx.lineWidth = Math.max(1, s * 0.04);
      ctx.beginPath(); ctx.arc(sx(tx(linkStart) + 0.5), sy(ty(linkStart) + 0.5), s * LINK_RANGE, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    if (action && action.tool === 'cable' && action.last >= 0) {
      ctx.strokeStyle = 'rgba(220,235,255,0.45)';
      ctx.lineWidth = Math.max(1.5, s * 0.06);
      ctx.beginPath(); ctx.arc(sx(tx(action.last) + 0.5), sy(ty(action.last) + 0.5), s * 0.46, 0, Math.PI * 2); ctx.stroke();
    }
    drawStrokeCost();
    if (hoverTile >= 0 && !action && tool !== 'cable') {
      const ok = GEN[tool] ? placeCheck(tool, hoverTile) === 'ok' : true;
      ctx.strokeStyle = ok ? 'rgba(220,235,255,0.35)' : 'rgba(255,90,60,0.6)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(sx(tx(hoverTile)) + 1, sy(ty(hoverTile)) + 1, s - 2, s - 2);
    }
    const dragging = dragGen && dragGen.started;
    const ghostType = dragging ? dragGen.type : tool;
    if (GEN[ghostType] && ghostType !== 'battery' && (dragging || hasStation(ghostType))) drawSites(ghostType, vx0, vx1, vy0, vy1);
    const ghostTile = dragging ? dragGen.tile : GEN[tool] && !action && hasStation(tool) ? hoverTile : -1;
    if (ghostTile >= 0 && GEN[ghostType]) drawGhost(ghostType, ghostTile);

    if (G.over && G.overTown) {
      const t = G.overTown;
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 150);
      ctx.strokeStyle = PAL.hot;
      ctx.lineWidth = s * 0.15;
      ctx.globalAlpha = 0.5 + pulse * 0.5;
      ctx.beginPath(); ctx.arc(sx(tx(t.i) + 0.5), sy(ty(t.i) + 0.5), s * (1.3 + pulse * 0.3), 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    drawTipHighlights();
    drawInspect();
    drawWhatIf();
    drawEdgeArrows();
  }

  // While you're placing a station, tint the land by how good a site it is:
  // green where it does well, red where it can't go or does badly.
  function drawSites(type, vx0, vx1, vy0, vy1) {
    const s = cam.s;
    for (let y = vy0; y <= vy1; y++) {
      for (let x = vx0; x <= vx1; x++) {
        if (!inB(x, y)) continue;
        const i = idx(x, y);
        if (rough(i) || G.occ[i]) continue;
        let good;
        if (type === 'coal') good = placeCheck('coal', i) === 'ok' ? 1 : -1;
        else { const f = siteFactor(type, i); good = f >= 1.25 ? 1 : f >= 1 ? 0.4 : f >= 0.8 ? 0 : -0.6; }
        if (!good) continue;
        ctx.fillStyle = good > 0 ? `rgba(47,224,192,${(0.16 * good).toFixed(3)})` : `rgba(255,90,60,${(0.1 * -good).toFixed(3)})`;
        ctx.fillRect(sx(x) + 1, sy(y) + 1, s - 2, s - 2);
      }
    }
  }

  // Where a power station would go, and the cable that would be laid to connect it.
  let ghostCache = { tile: -1, ver: -1, path: null };
  function drawGhost(type, i) {
    const s = cam.s;
    const ok = placeCheck(type, i) === 'ok';
    const cx = sx(tx(i) + 0.5), cy = sy(ty(i) + 0.5);
    if (!ok) {
      ctx.strokeStyle = 'rgba(255,90,60,0.85)';
      ctx.lineWidth = Math.max(2, s * 0.08);
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.25, cy - s * 0.25); ctx.lineTo(cx + s * 0.25, cy + s * 0.25);
      ctx.moveTo(cx + s * 0.25, cy - s * 0.25); ctx.lineTo(cx - s * 0.25, cy + s * 0.25);
      ctx.stroke();
      return;
    }
    if (ghostCache.tile !== i || ghostCache.ver !== G.gver) ghostCache = { tile: i, ver: G.gver, path: autoWirePath(i) };
    const p = ghostCache.path;
    if (p) {
      const enough = p.length - 1 <= G.res.cable;
      ctx.save();
      ctx.strokeStyle = enough ? 'rgba(127,176,255,0.85)' : 'rgba(255,90,60,0.7)';
      ctx.lineWidth = Math.max(2, s * 0.09);
      ctx.lineCap = 'round';
      ctx.setLineDash([s * 0.15, s * 0.12]);
      ctx.lineDashOffset = -performance.now() / 40;
      ctx.beginPath();
      p.forEach((n, k) => { const x = sx(tx(n) + 0.5), y = sy(ty(n) + 0.5); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.stroke();
      ctx.restore();
    }
    ctx.globalAlpha = 0.6;
    drawGen({ id: 0, type, i, born: -99, out: 0, rate: 0, ang: performance.now() / 400, soc: GEN.battery.store * 0.5, site: siteFactor(type, i) });
    ctx.globalAlpha = 1;
    const parts = [];
    if (type === 'wind' || type === 'solar') parts.push(`${Math.round(siteFactor(type, i) * 100)}% · ${siteNote(type, i)}`);
    if (G.budget) parts.push(p ? `${money(PRICE[type] + (p.length - 1) * PRICE.land)} with cable` : money(PRICE[type]));
    else if (p) parts.push(p.length - 1 <= G.res.cable ? `−${p.length - 1} cable` : `needs ${p.length - 1} cable`);
    if (!p) parts.push('no grid in reach');
    const f = type === 'wind' || type === 'solar' ? siteFactor(type, i) : 1;
    drawLabel(cx, cy - s * 0.85, parts.join(' · '), f >= 1.25 ? '#2fe0c0' : f < 0.8 ? '#ff8a6b' : '#e6eefc');
  }

  // What the drag in progress has cost so far, shown above your finger.
  function drawStrokeCost() {
    if (!action || !action.moved || !action.st || !action.st.res0) return;
    if (action.tool !== 'cable' && action.tool !== 'erase') return;
    const r0 = action.st.res0;
    const parts = [];
    if (G.budget) {
      const spent = G.spent - action.st.spent0;
      if (Math.abs(spent) < 0.5 && !action.st.strands) return;
      parts.push(spent >= 0 ? `−${money(spent)}` : `+${money(-spent)} back`);
      if (action.st.strands) parts.push(`+${action.st.strands} ${action.st.strands === 1 ? 'strand' : 'strands'}`);
      parts.push(`${money(G.money)} left`);
      drawLabel(action.px, action.py - 58, parts.join(' · '), G.money < PRICE.land ? '#ff8a6b' : '#e6eefc');
      return;
    }
    const used = r0.cable - G.res.cable;
    if (action.tool === 'erase') {
      if (used >= 0) return;
      parts.push(`+${-used} cable back`);
    } else {
      if (!used && !action.st.strands) return;
      const laid = used - action.st.strands;
      if (laid > 0) parts.push(`−${laid} cable`);
      if (action.st.strands) parts.push(`+${action.st.strands} ${action.st.strands === 1 ? 'strand' : 'strands'}`);
      for (const k of ['sea', 'under']) if (r0[k] > G.res[k]) parts.push(`${k === 'sea' ? 'sea cable' : 'underground'} used`);
      if (action.st.run && action.st.run.open) parts.push(`${action.st.run.kind === 'sea' ? 'sea cable' : 'underground'} ${action.st.run.len}/${MAX_SPAN}`);
    }
    parts.push(`${G.res.cable} left`);
    drawLabel(action.px, action.py - 58, parts.join(' · '), G.res.cable === 0 ? '#ff8a6b' : '#e6eefc');
  }

  // A small pill of text on the map, kept on screen.
  function drawLabel(x, y, text, color) {
    ctx.save();
    ctx.font = '600 12.5px ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif';
    const w = ctx.measureText(text).width + 16, h = 22;
    const lx = clamp(x - w / 2, 6, view.w - w - 6), ly = clamp(y - h, view.top + 4, view.h - h - 6);
    ctx.fillStyle = 'rgba(11,15,24,0.9)';
    rr(lx, ly, w, h, 11);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, lx + 8, ly + h / 2 + 0.5);
    ctx.restore();
  }

  function seg(e) {
    ctx.moveTo(sx(tx(e.a) + 0.5), sy(ty(e.a) + 0.5));
    ctx.lineTo(sx(tx(e.b) + 0.5), sy(ty(e.b) + 0.5));
  }
  function linkPath(e) {
    const x1 = sx(tx(e.a) + 0.5), y1 = sy(ty(e.a) + 0.5), x2 = sx(tx(e.b) + 0.5), y2 = sy(ty(e.b) + 0.5);
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    const dx = x2 - x1, dy = y2 - y1;
    const cx = mx - dy * 0.22, cy = my + dx * 0.22;
    ctx.moveTo(x1, y1);
    ctx.quadraticCurveTo(cx, cy, x2, y2);
  }

  function drawCables() {
    const s = cam.s;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const edges = [...G.edges.values()];
    // channels under sea and underground cables
    for (const e of edges) {
      if (e.kind !== 'sea' && e.kind !== 'under') continue;
      ctx.strokeStyle = e.kind === 'sea' ? 'rgba(74,168,255,0.28)' : 'rgba(5,8,16,0.6)';
      ctx.lineWidth = s * 0.55;
      ctx.beginPath(); seg(e); ctx.stroke();
    }
    for (const e of edges) {
      const col = loadRgb(e.load);
      const isLink = e.kind === 'link';
      const path = () => { ctx.beginPath(); if (isLink) linkPath(e); else seg(e); };
      // glow
      ctx.strokeStyle = rgba(col, 0.14 + Math.min(0.25, e.load * 0.18));
      ctx.lineWidth = s * (isLink ? 0.5 : 0.3 + 0.12 * e.lvl);
      path(); ctx.stroke();
      if (e.heat > 0.05) {
        const pulse = 0.5 + 0.5 * Math.sin(G.time * (6 + e.heat * 14));
        ctx.strokeStyle = rgba(HOT, Math.min(0.85, e.heat * (0.4 + 0.5 * pulse)));
        ctx.lineWidth = s * (0.45 + 0.25 * e.heat);
        path(); ctx.stroke();
      }
      // strands, side by side
      if (isLink) {
        ctx.strokeStyle = PAL.link;
        ctx.lineWidth = Math.max(2, s * 0.12);
        path(); ctx.stroke();
      } else {
        const x1 = sx(tx(e.a) + 0.5), y1 = sy(ty(e.a) + 0.5), x2 = sx(tx(e.b) + 0.5), y2 = sy(ty(e.b) + 0.5);
        const L = Math.hypot(x2 - x1, y2 - y1) || 1;
        const nx = -(y2 - y1) / L, ny = (x2 - x1) / L;
        ctx.strokeStyle = rgba(col, e.kind === 'under' ? 0.6 : 1);
        ctx.lineWidth = Math.max(1.2, s * 0.075);
        if (e.kind === 'under') ctx.setLineDash([s * 0.16, s * 0.1]);
        for (let k = 0; k < e.lvl; k++) {
          const off = (k - (e.lvl - 1) / 2) * s * 0.14;
          ctx.beginPath();
          ctx.moveTo(x1 + nx * off, y1 + ny * off);
          ctx.lineTo(x2 + nx * off, y2 + ny * off);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
      // current flowing along it, in the direction it really flows
      const f = Math.abs(e.flow);
      if (f > 0.05) {
        const speed = s * (0.5 + 0.22 * Math.min(10, f));
        const period = s * 0.42;
        ctx.save();
        ctx.strokeStyle = `rgba(235,245,255,${(0.35 + 0.5 * Math.min(1, e.load)).toFixed(3)})`;
        ctx.lineWidth = Math.max(1.5, s * 0.07);
        ctx.setLineDash([s * 0.08, period - s * 0.08]);
        ctx.lineDashOffset = -((G.time * speed) % period);
        ctx.beginPath();
        const fwd = e.flow > 0;
        const a = fwd ? e.a : e.b, b = fwd ? e.b : e.a;
        if (isLink) {
          const x1 = sx(tx(a) + 0.5), y1 = sy(ty(a) + 0.5), x2 = sx(tx(b) + 0.5), y2 = sy(ty(b) + 0.5);
          const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1;
          const sign = fwd ? 1 : -1;
          ctx.moveTo(x1, y1);
          ctx.quadraticCurveTo(mx - dy * 0.22 * sign, my + dx * 0.22 * sign, x2, y2);
        } else {
          ctx.moveTo(sx(tx(a) + 0.5), sy(ty(a) + 0.5));
          ctx.lineTo(sx(tx(b) + 0.5), sy(ty(b) + 0.5));
        }
        ctx.stroke();
        ctx.restore();
      }
    }
    // joints
    const seen = new Set();
    for (const e of edges) {
      for (const n of [e.a, e.b]) {
        if (seen.has(n) || G.occ[n]) continue;
        seen.add(n);
        const deg = G.adj[n].size;
        let worst = 0, lvl = 1;
        for (const x of G.adj[n].values()) { worst = Math.max(worst, x.load); lvl = Math.max(lvl, x.kind === 'link' ? 2 : x.lvl); }
        const cx = sx(tx(n) + 0.5), cy = sy(ty(n) + 0.5);
        ctx.fillStyle = rgba(loadRgb(worst), 1);
        const r = s * (deg >= 3 ? 0.13 + 0.03 * lvl : 0.06 + 0.035 * lvl);
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
        if (G.guard[n]) drawGuard(cx, cy);
      }
    }
    for (const t of G.trips) {
      for (const n of [t.e.a, t.e.b]) if (G.guard[n] && !seen.has(n)) { seen.add(n); drawGuard(sx(tx(n) + 0.5), sy(ty(n) + 0.5)); }
    }
  }

  function drawGuard(cx, cy) {
    const s = cam.s, r = s * 0.3;
    ctx.fillStyle = 'rgba(47,224,192,0.22)';
    ctx.strokeStyle = '#2fe0c0';
    ctx.lineWidth = Math.max(1.5, s * 0.06);
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r * 0.85, cy - r * 0.6);
    ctx.lineTo(cx + r * 0.85, cy + r * 0.05);
    ctx.quadraticCurveTo(cx + r * 0.7, cy + r * 0.8, cx, cy + r);
    ctx.quadraticCurveTo(cx - r * 0.7, cy + r * 0.8, cx - r * 0.85, cy + r * 0.05);
    ctx.lineTo(cx - r * 0.85, cy - r * 0.6);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
  }

  function drawScorch() {
    const s = cam.s;
    for (const sc of G.scorch) {
      const k = Math.min(1, sc.left / 3);
      const x1 = sx(tx(sc.a) + 0.5), y1 = sy(ty(sc.a) + 0.5), x2 = sx(tx(sc.b) + 0.5), y2 = sy(ty(sc.b) + 0.5);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = `rgba(0,0,0,${(0.55 * k).toFixed(3)})`;
      ctx.lineWidth = s * 0.4;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.strokeStyle = `rgba(255,120,60,${(0.5 * k * (0.6 + 0.4 * Math.sin(G.time * 9 + sc.a))).toFixed(3)})`;
      ctx.lineWidth = Math.max(1, s * 0.05);
      ctx.setLineDash([s * 0.05, s * 0.12]);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.restore();
    }
  }

  function drawTrips() {
    const s = cam.s;
    for (const t of G.trips) {
      const a = t.e.a, b = t.e.b;
      const x1 = sx(tx(a) + 0.5), y1 = sy(ty(a) + 0.5), x2 = sx(tx(b) + 0.5), y2 = sy(ty(b) + 0.5);
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 160);
      // dashed ghost of the missing cable, with a flashing bolt in the gap
      ctx.save();
      ctx.strokeStyle = `rgba(255,106,77,${(0.35 + 0.3 * pulse).toFixed(3)})`;
      ctx.lineWidth = s * 0.22;
      ctx.setLineDash([s * 0.14, s * 0.16]);
      ctx.beginPath();
      if (t.e.kind === 'link') linkPath(t.e); else { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
      ctx.stroke();
      ctx.setLineDash([]);
      // While locked, a red ring empties and the bolt is grey. After that, a white
      // ring counts down to the breaker resetting itself, and a tap resets it now.
      const locked = t.lock > 0;
      ctx.strokeStyle = locked ? PAL.hot : 'rgba(255,255,255,0.75)';
      ctx.lineWidth = Math.max(2, s * 0.07);
      const frac = locked ? t.lock / (t.lockMax || 1) : Math.min(1, t.left / TRIP_RESET);
      ctx.beginPath(); ctx.arc(mx, my, s * 0.44, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac); ctx.stroke();
      ctx.fillStyle = locked ? '#5a6275' : `rgba(255,106,77,${(0.8 + 0.2 * pulse).toFixed(3)})`;
      ctx.beginPath(); ctx.arc(mx, my, s * (locked ? 0.34 : 0.34 + 0.04 * pulse), 0, Math.PI * 2); ctx.fill();
      if (t.e.trips > 1) {
        // one dot per repeat trip, so you can see a cable is close to burning out
        ctx.fillStyle = PAL.hot;
        for (let k = 0; k < t.e.trips - 1; k++) {
          ctx.beginPath(); ctx.arc(mx + s * (0.5 + k * 0.16), my - s * 0.38, s * 0.06, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.fillStyle = '#fff';
      const r = s * 0.19;
      ctx.beginPath();
      ctx.moveTo(mx + r * 0.25, my - r); ctx.lineTo(mx - r * 0.6, my + r * 0.1); ctx.lineTo(mx - r * 0.05, my + r * 0.1);
      ctx.lineTo(mx - r * 0.25, my + r); ctx.lineTo(mx + r * 0.6, my - r * 0.1); ctx.lineTo(mx + r * 0.05, my - r * 0.1);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }

  function drawGen(g) {
    const s = cam.s;
    const k = popScale(g.born);
    if (k <= 0) return;
    const cx = sx(tx(g.i) + 0.5), cy = sy(ty(g.i) + 0.5);
    const w = s * 0.86 * k;
    const wired = G.adj[g.i].size > 0;
    const active = g.type === 'battery' ? Math.abs(g.rate) > 0.05 || g.soc > 1 : g.out > 0.05 || (g.type === 'coal' && wired);
    const bodies = { coal: '#2a2f3c', solar: '#122a4d', wind: '#163634', battery: '#14302b' };
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    rr(cx - w / 2 + s * 0.05, cy - w / 2 + s * 0.08, w, w, s * 0.18);
    ctx.fill();
    ctx.fillStyle = bodies[g.type];
    rr(cx - w / 2, cy - w / 2, w, w, s * 0.18);
    ctx.fill();
    ctx.strokeStyle = active ? 'rgba(220,235,255,0.75)' : 'rgba(220,235,255,0.25)';
    ctx.lineWidth = Math.max(1, s * 0.04);
    ctx.stroke();
    const u = w / 2;
    if (g.type === 'coal') {
      ctx.fillStyle = '#56658a';
      ctx.fillRect(cx - u * 0.7, cy - u * 0.05, u * 1.4, u * 0.7);
      ctx.fillRect(cx + u * 0.15, cy - u * 0.7, u * 0.35, u * 0.7);
      ctx.fillStyle = active ? PAL.lit : '#34405a';
      ctx.fillRect(cx - u * 0.5, cy + u * 0.15, u * 0.25, u * 0.25);
      ctx.fillRect(cx - u * 0.1, cy + u * 0.15, u * 0.25, u * 0.25);
      if (active) {
        for (let n = 0; n < 3; n++) {
          const p = ((G.time * 0.5 + n / 3) % 1);
          ctx.fillStyle = `rgba(150,160,180,${(0.5 * (1 - p)).toFixed(3)})`;
          ctx.beginPath(); ctx.arc(cx + u * 0.32 + p * u * 0.4, cy - u * 0.8 - p * u * 0.6, u * (0.12 + p * 0.2), 0, Math.PI * 2); ctx.fill();
        }
      }
    } else if (g.type === 'solar') {
      const b = sun();
      ctx.fillStyle = b > 0 ? `rgb(${Math.round(40 + 40 * b)},${Math.round(100 + 80 * b)},${Math.round(180 + 60 * b)})` : '#1a2a44';
      for (let r = 0; r < 2; r++) for (let q = 0; q < 2; q++) ctx.fillRect(cx - u * 0.68 + q * u * 0.7, cy - u * 0.55 + r * u * 0.6, u * 0.62, u * 0.52);
    } else if (g.type === 'wind') {
      ctx.strokeStyle = '#c9d6ee';
      ctx.lineWidth = Math.max(1, s * 0.05);
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy + u * 0.8); ctx.stroke();
      ctx.lineWidth = Math.max(1.5, s * 0.07);
      for (let n = 0; n < 3; n++) {
        const a = g.ang + (n * Math.PI * 2) / 3;
        ctx.beginPath(); ctx.moveTo(cx, cy - u * 0.1); ctx.lineTo(cx + Math.cos(a) * u * 0.72, cy - u * 0.1 + Math.sin(a) * u * 0.72); ctx.stroke();
      }
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(cx, cy - u * 0.1, u * 0.1, 0, Math.PI * 2); ctx.fill();
    } else {
      const frac = g.soc / GEN.battery.store;
      ctx.strokeStyle = '#2fe0c0';
      ctx.lineWidth = Math.max(1, s * 0.05);
      ctx.strokeRect(cx - u * 0.6, cy - u * 0.4, u * 1.1, u * 0.8);
      ctx.fillStyle = '#2fe0c0';
      ctx.fillRect(cx + u * 0.5, cy - u * 0.15, u * 0.15, u * 0.3);
      ctx.fillRect(cx - u * 0.5, cy - u * 0.3, u * 0.9 * frac, u * 0.6);
      if (Math.abs(g.rate) > 0.05) {
        ctx.fillStyle = '#fff';
        const up = g.rate < 0;
        const ay = cy + (up ? -1 : 1) * Math.sin(G.time * 5) * u * 0.05;
        ctx.beginPath();
        ctx.moveTo(cx - u * 0.05, ay + (up ? -u * 0.2 : u * 0.2));
        ctx.lineTo(cx - u * 0.25, ay + (up ? u * 0.1 : -u * 0.1));
        ctx.lineTo(cx + u * 0.15, ay + (up ? u * 0.1 : -u * 0.1));
        ctx.closePath(); ctx.fill();
      }
    }
    // output bar
    const frac = g.type === 'battery' ? Math.abs(g.rate) / GEN.battery.max : g.out / genMax(g);
    const bw = w * 0.8, by = cy + w / 2 + s * 0.06;
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(cx - bw / 2, by, bw, Math.max(2, s * 0.07));
    ctx.fillStyle = g.type === 'battery' && g.rate < 0 ? '#2fe0c0' : PAL.lit;
    ctx.fillRect(cx - bw / 2, by, bw * clamp(frac, 0, 1), Math.max(2, s * 0.07));
    if (!wired) {
      const pulse = 0.5 + 0.5 * Math.sin(G.time * 4 + g.id);
      ctx.strokeStyle = `rgba(220,235,255,${(0.2 + 0.35 * pulse).toFixed(3)})`;
      ctx.lineWidth = Math.max(1, s * 0.05);
      ctx.beginPath(); ctx.arc(cx, cy, s * 0.62, 0, Math.PI * 2); ctx.stroke();
    }
  }

  // A town is a block of windows. As it loses power its lights go out a few
  // at a time, in a scattered order, until the whole block is dark.
  function drawHome(h) {
    const s = cam.s;
    const k = popScale(h.born);
    if (k <= 0) return;
    const cx = sx(tx(h.i) + 0.5), cy = sy(ty(h.i) + 0.5);
    const w = s * 0.56 * k;
    const graced = G.time - h.born < HOME_GRACE;
    if (h.dark > 0.01) {
      ctx.strokeStyle = PAL.hot;
      ctx.lineWidth = Math.max(1.5, s * 0.07);
      ctx.beginPath(); ctx.arc(cx, cy, w * 0.95, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * h.dark); ctx.stroke();
    } else if (graced && h.grid < 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(220,235,255,0.55)';
      ctx.lineWidth = Math.max(1, s * 0.045);
      ctx.setLineDash([s * 0.12, s * 0.1]);
      ctx.lineDashOffset = -G.time * s * 0.5;
      ctx.beginPath(); ctx.arc(cx, cy, w * 0.95, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
    if (h.lit > 0.05) {
      const glow = ctx.createRadialGradient(cx, cy, w * 0.1, cx, cy, w * 1.05);
      glow.addColorStop(0, `rgba(255,200,90,${(0.2 * h.lit).toFixed(3)})`);
      glow.addColorStop(1, 'rgba(255,200,90,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(cx - w * 1.05, cy - w * 1.05, w * 2.1, w * 2.1);
    }
    // a little house: walls, roof, one window
    ctx.fillStyle = '#273250';
    ctx.fillRect(cx - w / 2, cy - w * 0.1, w, w * 0.6);
    ctx.beginPath();
    ctx.moveTo(cx - w * 0.62, cy - w * 0.08); ctx.lineTo(cx, cy - w * 0.58); ctx.lineTo(cx + w * 0.62, cy - w * 0.08);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(220,235,255,0.35)';
    ctx.lineWidth = Math.max(1, s * 0.03);
    ctx.stroke();
    const flicker = h.served < 0.995 && h.lit > 0.2 && Math.sin(G.time * 11 + h.id) > 0.9;
    ctx.fillStyle = h.lit > 0.5 && !flicker ? PAL.lit : PAL.unlit;
    ctx.fillRect(cx - w * 0.17, cy + w * 0.05, w * 0.34, w * 0.3);
  }

  // where tomorrow's town will appear
  function drawPlan() {
    if (G.plan === null || G.plan === undefined || G.occ[G.plan]) return;
    const s = cam.s;
    const cx = sx(tx(G.plan) + 0.5), cy = sy(ty(G.plan) + 0.5);
    const pulse = 0.5 + 0.5 * Math.sin(G.time * 2.5);
    ctx.save();
    ctx.setLineDash([s * 0.18, s * 0.14]);
    ctx.lineDashOffset = -G.time * s * 0.3;
    ctx.strokeStyle = rgba(WARM, 0.45 + 0.4 * pulse);
    ctx.lineWidth = Math.max(1.5, s * 0.07);
    ctx.beginPath(); ctx.arc(cx, cy, s * 0.62, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    if (s > 14) drawLabel(cx, cy - s * 0.7, 'Town tomorrow', PAL.lit);
  }

  function drawTown(t) {
    if (t.home) { drawHome(t); return; }
    const s = cam.s;
    const k = popScale(t.born);
    if (k <= 0) return;
    const cx = sx(tx(t.i) + 0.5), cy = sy(ty(t.i) + 0.5);
    const base = townBase(t);
    const n = base < 3 ? 2 : base < 4.5 ? 3 : 4;
    const w = s * (1.1 + 0.08 * n) * k;
    const graced = G.time - t.born < GRACE;
    const short = t.served < 0.995 && !graced;
    if (t.dark > 0.01) {
      const pulse = 0.5 + 0.5 * Math.sin(G.time * (3 + 8 * t.dark));
      ctx.strokeStyle = rgba(HOT, 0.25 + 0.3 * pulse * (short ? 1 : 0.3));
      ctx.lineWidth = s * 0.1;
      ctx.beginPath(); ctx.arc(cx, cy, w * 0.82, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = PAL.hot;
      ctx.lineWidth = s * 0.12;
      ctx.beginPath(); ctx.arc(cx, cy, w * 0.82, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * t.dark); ctx.stroke();
    } else if (graced && t.grid < 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(220,235,255,0.55)';
      ctx.lineWidth = Math.max(1.5, s * 0.06);
      ctx.setLineDash([s * 0.2, s * 0.16]);
      ctx.lineDashOffset = -G.time * s * 0.5;
      ctx.beginPath(); ctx.arc(cx, cy, w * 0.8, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
    if (t.lit > 0.05) {
      const glow = ctx.createRadialGradient(cx, cy, w * 0.2, cx, cy, w * 1.1);
      glow.addColorStop(0, `rgba(255,200,90,${(0.22 * t.lit).toFixed(3)})`);
      glow.addColorStop(1, 'rgba(255,200,90,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(cx - w * 1.1, cy - w * 1.1, w * 2.2, w * 2.2);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    rr(cx - w / 2 + s * 0.06, cy - w / 2 + s * 0.1, w, w, s * 0.16);
    ctx.fill();
    ctx.fillStyle = '#273250';
    rr(cx - w / 2, cy - w / 2, w, w, s * 0.16);
    ctx.fill();
    ctx.strokeStyle = 'rgba(220,235,255,0.35)';
    ctx.lineWidth = Math.max(1, s * 0.03);
    ctx.stroke();
    const total = n * n;
    const on = Math.round(t.lit * total);
    const pad = w * 0.14, cell = (w - pad * 2) / n, win = cell * 0.62;
    for (let q = 0; q < total; q++) {
      const order = (q * 7 + t.id * 3) % total; // scattered: windows go dark in a mixed-up order
      const r = Math.floor(q / n), c = q % n;
      const x = cx - w / 2 + pad + c * cell + (cell - win) / 2;
      const y = cy - w / 2 + pad + r * cell + (cell - win) / 2;
      const lit = order < on;
      const flicker = lit && short && Math.sin(G.time * 13 + q * 2.1) > 0.92;
      ctx.fillStyle = lit && !flicker ? PAL.lit : PAL.unlit;
      ctx.fillRect(x, y, win, win);
    }
  }

  // Overnight the board dims; in the evening peak it warms up slightly.
  function drawNight() {
    const p = dayPhase();
    const night = Math.min(1, Math.max(0, -Math.sin(2 * Math.PI * (p - 0.25)) * 1.5));
    const dusk = Math.min(1, Math.max(0, 1 - Math.abs(p - 0.78) / 0.1));
    const dark = night * 0.38, warm = dusk * 0.07;
    if (dark <= 0 && warm <= 0) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = dark > 0 ? `rgba(2,4,16,${dark.toFixed(3)})` : `rgba(255,170,60,${warm.toFixed(3)})`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  }

  // ---------------------------------------------------------------- HUD + screens
  const el = {
    top: $('#top'), bottom: $('#bottom'), score: $('#score'), scoreSub: $('#scoreSub'), weekLabel: $('#weekLabel'), weekBar: $('#weekBar'),
    gauge: $('#gauge'), gDel: $('#gDel'), gDem: $('#gDem'), gFill: $('#gFill'), gSpare: $('#gSpare'),
    cCable: $('#cCable'), cSea: $('#cSea'), cUnder: $('#cUnder'), underTool: $('#underTool'), seaTool: $('#seaTool'),
    btnFit: $('#btnFit'), btnUndo: $('#btnUndo'), btnPause: $('#btnPause'), btnSpeed: $('#btnSpeed'), toast: $('#toast'),
  };
  const ICON_PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>';
  const ICON_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.2-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>';

  let hudCache = '';
  function updateHud() {
    if (!G) return;
    const zoomed = user.zoom > 1.02;
    el.weekBar.style.width = ((G.dayT / DAY_LEN) * 100).toFixed(1) + '%';
    updateForecast();
    const ratio = G.demand > 0 ? G.delivered / G.demand : 1;
    el.gFill.style.width = (clamp(ratio, 0, 1) * 100).toFixed(1) + '%';
    el.gSpare.style.left = (clamp(G.demand > 0 ? G.supply / G.demand : 1, 0, 1.5) / 1.5 * 100).toFixed(1) + '%';
    const key = [Math.floor(G.score), Math.floor(G.money), G.budget, G.day, dayLabel(), JSON.stringify(G.res), Object.keys(G.owned).join(), G.targetHit, zoomed,
      undoStack.length, !!(pendingSnap && pendingSnap.uver !== G.uver), G.map.id, G.paused, G.speed, tool,
      Math.round(G.delivered), Math.round(G.demand), Math.round(ratio * 50)].join('|');
    if (key === hudCache) return;
    hudCache = key;
    el.score.textContent = G.budget ? money(G.money) : fmt(G.score);
    el.score.parentElement.classList.toggle("budget", !!G.budget);
    el.scoreSub.innerHTML = G.budget ? `${fmt(G.score)}${G.targetHit ? "" : ` / ${fmt(G.map.target)}`}<span class="unit"> MWh</span>` : G.targetHit ? "MWh" : `/ ${fmt(G.map.target)}<span class="unit"> MWh</span>`;
    el.gDel.textContent = Math.round(G.delivered);
    el.gDem.textContent = `/ ${Math.round(G.demand)} MW`;
    el.gauge.classList.toggle('short', ratio < 0.995 && ratio >= 0.85);
    el.gauge.classList.toggle('dark', ratio < 0.85);
    el.btnFit.hidden = !zoomed;
    el.btnUndo.hidden = !undoStack.length && !(pendingSnap && pendingSnap.uver !== G.uver);
    el.weekLabel.innerHTML = `${todIcon()}Day ${G.day}<span class="tod"> · ${dayLabel()}</span>`;
    el.weekLabel.parentElement.setAttribute('aria-label', `Day ${G.day}, ${dayLabel()}`);
    el.cCable.textContent = G.budget ? money(PRICE.land) : G.res.cable;
    el.cCable.classList.toggle("zero", G.budget ? G.money < PRICE.land : G.res.cable === 0);
    let shown = 2;
    document.querySelectorAll('.tool[data-res]').forEach((b) => {
      const k = b.dataset.res;
      const priced = G.budget && PRICE[k];
      const n = priced ? PRICE[k] : G.res[k];
      const count = b.querySelector(".count");
      count.textContent = priced ? money(n) : n;
      count.classList.toggle("zero", priced ? G.money < n : n === 0);
      b.hidden = priced ? !unlocked(k) : !(G.owned[k] || n > 0);
      if (!b.hidden) shown++;
    });
    el.cSea.textContent = G.budget ? money(PRICE.sea) : G.res.sea;
    el.cSea.classList.toggle("zero", G.budget ? G.money < PRICE.sea : G.res.sea === 0);
    el.cUnder.textContent = G.budget ? money(PRICE.under) : G.res.under;
    el.cUnder.classList.toggle("zero", G.budget ? G.money < PRICE.under : G.res.under === 0);
    el.seaTool.hidden = !G.water.some((v) => v);
    el.underTool.hidden = !G.map.hills;
    if (!el.seaTool.hidden) shown++;
    if (!el.underTool.hidden) shown++;
    const bar = el.bottom.querySelector('.toolbar');
    const wasCompact = bar.classList.contains('six');
    bar.classList.toggle('six', shown > 5);
    if (wasCompact !== shown > 5 || bar.dataset.shown !== String(shown)) { bar.dataset.shown = shown; measure(); }
    scrollHint();
    el.btnPause.innerHTML = G.paused ? ICON_PLAY : ICON_PAUSE;
    el.btnPause.setAttribute('aria-label', G.paused ? 'Play' : 'Pause');
    el.btnSpeed.textContent = `${G.speed}×`;
    document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
  }

  let fcCache = '';
  function updateForecast() {
    const box = $('#forecast');
    const p = dayPhase();
    let text = '', cls = '';
    if (!G.demo && !G.over && p >= PEAK_FROM && p < PEAK_END && G.towns.some((t) => t.grid >= 0)) {
      if (p < PEAK_START) {
        const f = peakForecast();
        text = `Tonight’s peak: ${Math.round(f.need)} MW · you could make ${Math.round(f.make)}`;
        cls = f.make >= f.need ? 'ok' : 'short';
      } else {
        const min = G.peak ? G.peak.min : 1;
        text = min >= PEAK_HELD ? 'Evening peak · every town lit so far' : `Evening peak · towns down to ${Math.round(min * 100)}%`;
        cls = min >= PEAK_HELD ? 'live' : 'live short';
      }
    }
    const key = text + cls;
    if (key === fcCache) return;
    fcCache = key;
    box.hidden = !text;
    box.className = `forecast ${cls}`;
    $('#fcText').textContent = text;
    document.body.classList.toggle('forecasting', !!text);
  }

  // Fade the toolbar's edge when there are more tools to scroll to.
  function scrollHint() {
    const bar = el.bottom.querySelector('.toolbar');
    const sideways = getComputedStyle(bar).flexDirection === 'row';
    bar.classList.toggle('more-start', sideways && bar.scrollLeft > 2);
    bar.classList.toggle('more-end', sideways && bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 2);
  }
  el.bottom.querySelector('.toolbar').addEventListener('scroll', scrollHint, { passive: true });

  let toastTimer = 0;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2600);
  }
  function flashCount(which) {
    const target = which === 'sea' ? el.seaTool : which === 'under' ? el.underTool : document.querySelector('.tool[data-tool="cable"]');
    target.classList.remove('flash');
    void target.offsetWidth;
    target.classList.add('flash');
  }

  function setTool(t) {
    tool = t;
    linkStart = -1;
    hudCache = '';
  }

  // Drag a power station from the toolbar straight onto the map. A tap still
  // picks the tool, for tapping where to build instead.
  let dragGen = null;
  let suppressClick = false;
  document.querySelectorAll('.tool[data-res]').forEach((b) => {
    const type = b.dataset.tool;
    if (!GEN[type]) return;
    b.addEventListener('pointerdown', (e) => {
      if (!G || modal || !hasStation(type)) return;
      dragGen = { type, id: e.pointerId, sx: e.clientX, sy: e.clientY, started: false, tile: -1 };
    });
  });
  window.addEventListener('pointermove', (e) => {
    if (!dragGen || e.pointerId !== dragGen.id) return;
    if (!dragGen.started && Math.hypot(e.clientX - dragGen.sx, e.clientY - dragGen.sy) > 14) {
      dragGen.started = true;
      commitUndo();
      pendingSnap = snapNet();
    }
    if (dragGen.started) {
      const over = document.elementFromPoint(e.clientX, e.clientY);
      dragGen.tile = over === canvas ? tileAtWorld(wxOf(e.clientX), wyOf(e.clientY)) : -1;
    }
  });
  window.addEventListener('pointerup', (e) => {
    if (!dragGen || e.pointerId !== dragGen.id) return;
    const d = dragGen;
    dragGen = null;
    if (!d.started) return;
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 80);
    if (d.tile >= 0) buildWithFeedback(d.type, d.tile);
    setTimeout(commitUndo, 0);
  });
  window.addEventListener('pointercancel', (e) => { if (dragGen && e.pointerId === dragGen.id) { dragGen = null; pendingSnap = null; } });

  document.querySelectorAll('.tool').forEach((b) => b.addEventListener('click', () => {
    if (suppressClick) return;
    if (b.dataset.info === 'sea') { toast('Just draw a cable across water to use a sea cable.'); return; }
    if (b.dataset.info === 'under') { toast('Just draw a cable through a hill to use an underground cable.'); return; }
    const t = b.dataset.tool;
    const k = b.dataset.res;
    if (k && G.budget && PRICE[k] && !hasStation(k)) {
      const days = { solar: G.map.solarDay, wind: G.map.windDay, battery: G.map.solarDay + 1 };
      toast(!unlocked(k) ? `${cap1(GEN[k].plural)} become available on day ${days[k]}.` : `A ${GEN[k].name} costs ${money(PRICE[k])}. You have ${money(G.money)}.`);
      return;
    }
    if (k && !(G.budget && PRICE[k]) && G.res[k] <= 0) {
      const names = { coal: 'coal plants', solar: 'solar farms', wind: 'wind farms', battery: 'batteries', link: 'interconnectors', guard: 'surge guards' };
      toast(`No ${names[k]} left. More arrive each day.`);
      return;
    }
    setTool(t);
    const hints = {
      cable: 'Drag to lay cable. Drag along a cable again to add a strand.',
      erase: 'Drag over cables to remove them. Tap a power station to pick it back up.',
      coal: `Tap a green tile to build coal. It needs water beside it and must be over ${COAL_CLEAR} tiles from a town.`,
      solar: 'Tap a green tile to build solar. It needs open land, away from hills and buildings.',
      wind: 'Tap a green tile to build wind. It does best by hills or on the coast.',
      battery: 'Tap open land to build a battery.',
      link: 'Tap where the interconnector starts.',
      guard: 'Tap a cable joint to protect it.',
    };
    if (hints[t]) toast(hints[t]);
  }));

  el.btnPause.addEventListener('click', () => { if (!G) return; G.paused = !G.paused; hudCache = ''; if (G.paused) toast('Paused. You can still build.'); });
  el.btnSpeed.addEventListener('click', () => { if (!G) return; G.speed = G.speed >= 3 ? 1 : G.speed + 1; hudCache = ''; });
  $('#btnMenu').addEventListener('click', () => { if (!G) return; save(); openScreen('sMenu'); });
  $('#btnResume').addEventListener('click', () => closeScreen());
  $('#btnRestart').addEventListener('click', () => askNew(G.map));
  $('#btnMenuMaps').addEventListener('click', () => { save(); showMaps('sMenu'); });
  el.btnFit.addEventListener('click', () => { user.zoom = 1; user.px = 0; user.py = 0; hudCache = ''; });
  el.btnUndo.addEventListener('click', () => { if (G) undo(); });
  el.gauge.addEventListener('click', () => {
    if (!G) return;
    const spare = G.supply - G.demand;
    toast(`Towns need ${mw(G.demand)} MW and are getting ${mw(G.delivered)} MW. ` +
      (G.losses > 0.1 ? `${mw(G.losses)} MW is lost as heat in busy cables. ` : '') +
      (G.delivered < G.demand - 0.05
        ? (spare > 0 ? 'There is enough power, but it isn’t reaching every town. Join your grids.' : 'Build more power stations or batteries.')
        : `Spare: ${mw(Math.max(0, spare))} MW.`));
  });
  $('#btnTgStay').addEventListener('click', () => closeScreen());
  $('#btnMapsBack').addEventListener('click', () => openScreen(mapsReturn || 'sTitle'));
  $('#btnOverMaps').addEventListener('click', () => showMaps('sOver'));
  $('#btnHowMenu').addEventListener('click', () => openScreen('sHelp', 'sMenu'));
  $('#btnHowTitle').addEventListener('click', () => openScreen('sHelp', 'sTitle'));
  $('#btnHelpDone').addEventListener('click', () => {
    try { localStorage.setItem(SEEN_HELP_KEY, '1'); } catch (e) { /* storage unavailable */ }
    if (helpReturn) openScreen(helpReturn); else closeScreen();
  });
  // First time through there's only one map, so skip the chooser and go straight in.
  $('#btnNew').addEventListener('click', () => { if (getProgress().unlocked <= 1) askNew(MAPS[0]); else showMaps('sTitle'); });
  $('#btnContinue').addEventListener('click', () => { if (load()) { tut = null; inspect = null; mechCur = null; coach(null); closeScreen(); showHud(true); if (G.offer) showUpgrade(); } else showMaps('sTitle'); });
  $('#btnAgain').addEventListener('click', () => { closeScreen(); startNew(G.map); });

  let mapsReturn = null;
  function showMaps(returnTo) {
    mapsReturn = returnTo;
    const p = getProgress();
    const list = $('#mapList');
    list.innerHTML = '';
    MAPS.forEach((m, i) => {
      const locked = i >= p.unlocked;
      const best = p.best[m.id] || 0;
      const btn = document.createElement('button');
      btn.className = 'mapcard';
      btn.disabled = locked;
      const status = locked
        ? `Deliver ${fmt(MAPS[i - 1].target)} MWh in ${MAPS[i - 1].name} to unlock`
        : `Target ${fmt(m.target)} MWh${best ? ` · Best ${fmt(best)}` : ''}`;
      btn.innerHTML = `<span class="mapnum">${locked ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>' : i + 1}</span>`
        + `<span class="maptext"><b>${m.name}</b><small>${m.blurb}</small><em>${status}</em></span>`;
      if (!locked) btn.addEventListener('click', () => askNew(m));
      list.appendChild(btn);
    });
    openScreen('sMaps');
  }

  let helpReturn = null;
  function openScreen(id, returnTo) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('show'));
    $('#' + id).classList.add('show');
    modal = id;
    helpReturn = id === 'sHelp' ? (returnTo || null) : helpReturn;
    if (id === 'sTitle' || id === 'sMenu') refreshOffline();
    pointers.clear(); action = null; pinch = null; gestureLock = false;
  }
  function closeScreen() {
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('show'));
    modal = null;
    if (pendingMech) { const m = pendingMech; pendingMech = null; mechTip(m.id, m.text); }
  }
  function showHud(on) {
    el.top.hidden = !on;
    el.bottom.hidden = !on;
    measure();
    camSnap = true;
  }

  // Starting a game replaces the saved one, so check first if there's one to lose.
  function askNew(map) {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch (e) { /* storage unavailable */ }
    const start = () => { closeScreen(); startNew(map); };
    if (!s || s.v !== 4 || !(s.score >= 1)) { start(); return; }
    const saved = MAPS.find((m) => m.id === s.map) || MAPS[0];
    const back = modal;
    $('#newText').textContent = `This will replace your saved game in ${saved.name}. You’re on day ${s.day}, with ${fmt(s.score)} MWh delivered. Your best score is kept.`;
    $('#btnNewYes').onclick = start;
    $('#btnNewNo').onclick = () => openScreen(back);
    openScreen('sNew');
  }

  // Leaving a game early still counts towards that map's best score.
  function keepBest() {
    try {
      const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (!s || s.v !== 4 || !(s.score >= 1)) return;
      const p = getProgress();
      const id = s.map || MAPS[0].id;
      p.best[id] = Math.max(p.best[id] || 0, Math.floor(s.score));
      setProgress(p);
    } catch (e) { /* storage unavailable */ }
  }

  function startNew(map) {
    keepBest();
    try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* storage unavailable */ }
    showHud(true);
    newGame(map || MAPS[0]);
    save();
    inspect = null;
    mechCur = null;
    coach(null);
    if (startTutorial()) return;
    let seen = false;
    try { seen = !!localStorage.getItem(SEEN_HELP_KEY); } catch (e) { /* storage unavailable */ }
    if (!seen) openScreen('sHelp');
  }

  function showTitle() {
    let hasSave = false;
    try { hasSave = !!localStorage.getItem(SAVE_KEY); } catch (e) { /* storage unavailable */ }
    $('#btnContinue').hidden = !hasSave;
    $('#btnNew').className = hasSave ? 'btn secondary' : 'btn';
    $('#btnNew').textContent = hasSave ? 'New game' : 'Play';
    const p = getProgress();
    setProgress(p);
    $('#bestLine').textContent = `${Math.min(p.unlocked, MAPS.length)} of ${MAPS.length} maps unlocked`;
    openScreen('sTitle');
  }

  // ---------------------------------------------------------------- offline status
  let offlineReady = false;
  function setOffline(state, text) {
    for (const id of ['#offline', '#offline2']) {
      const box = $(id);
      box.classList.toggle('ready', state === 'ready');
      box.querySelector('span').textContent = text;
    }
  }
  async function refreshOffline() {
    if (!('serviceWorker' in navigator) || !window.caches) {
      setOffline('no', 'Offline play needs Safari and a secure (https) address.');
      return;
    }
    try {
      offlineReady = false;
      for (const name of await caches.keys()) {
        if (!name.startsWith(CACHE_PREFIX)) continue;
        const keys = await (await caches.open(name)).keys();
        if (keys.length >= OFFLINE_ASSETS) offlineReady = true;
      }
      if (offlineReady) setOffline('ready', 'Saved for offline play');
      else setOffline('wait', 'Saving for offline play…');
    } catch (e) {
      setOffline('no', 'Offline play isn’t available here.');
    }
  }
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => {
        let tries = 0;
        const poll = () => { refreshOffline(); if (!offlineReady && tries++ < 20) setTimeout(poll, 700); };
        poll();
      }).catch(() => setOffline('no', 'Offline play couldn’t be set up.'));
    });
  }

  // ---------------------------------------------------------------- coach card
  // One small card under the top bar, used by the first-game tips and by the
  // "what's on this town's grid" view.
  let coachCb = null;
  function coach(text, btnLabel, onBtn, showSkip) {
    $('#coachText').textContent = text || '';
    const b = $('#coachBtn');
    b.hidden = !btnLabel;
    b.textContent = btnLabel || '';
    $('#coachSkip').hidden = !showSkip;
    coachCb = onBtn || null;
    $('#coach').hidden = !text;
    document.body.classList.toggle('coaching', !!text);
    measure();
  }
  $('#coachBtn').addEventListener('click', () => { const cb = coachCb; coachCb = null; if (cb) cb(); });
  $('#coachSkip').addEventListener('click', () => endTutorial());

  // ---------------------------------------------------------------- trouble off screen
  // When you're zoomed in, a town losing power out of view gets an arrow at
  // the edge of the screen, pulsing in time with the warning sound. Tap it to look.
  const urgencyOf = (t) => (t.served < BROWNOUT_OK && t.dark > 0.02 && G.time - t.born >= GRACE ? clamp(0.25 + 0.75 * t.dark, 0, 1) : 0);
  const pulsePeriod = (u) => 1.4 - 0.95 * u;
  let edgeArrows = [];
  function drawEdgeArrows() {
    edgeArrows = [];
    if (!G || G.over || inspect) return;
    const pad = 28;
    const L = pad, R = view.w - view.right - pad, T = view.top + pad, Bt = view.h - view.bottom - pad;
    const cx0 = (L + R) / 2, cy0 = (T + Bt) / 2;
    for (const t of G.towns) {
      const u = urgencyOf(t);
      if (u <= 0) continue;
      const px = sx(tx(t.i) + 0.5), py = sy(ty(t.i) + 0.5);
      if (px > L - pad && px < R + pad && py > T - pad && py < Bt + pad) continue;
      const dx = px - cx0, dy = py - cy0;
      const kx = dx > 0 ? (R - cx0) / dx : dx < 0 ? (L - cx0) / dx : Infinity;
      const ky = dy > 0 ? (Bt - cy0) / dy : dy < 0 ? (T - cy0) / dy : Infinity;
      const k = Math.min(kx, ky);
      const ax = cx0 + dx * k, ay = cy0 + dy * k;
      const phase = (G.time % pulsePeriod(u)) / pulsePeriod(u);
      ctx.save();
      ctx.translate(ax, ay);
      ctx.globalAlpha = (1 - phase) * (0.4 + 0.5 * u);
      ctx.strokeStyle = PAL.hot;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, 16 + phase * 14, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = PAL.hot;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(0, 0, 16, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.rotate(Math.atan2(dy, dx));
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(-7, 0); ctx.lineTo(7, 0); ctx.moveTo(1, -6); ctx.lineTo(7, 0); ctx.lineTo(1, 6); ctx.stroke();
      ctx.restore();
      edgeArrows.push({ x: ax, y: ay, t });
    }
  }
  function lookAt(t) {
    const b = baseCam();
    user.px = tx(t.i) + 0.5 - b.x;
    user.py = ty(t.i) + 0.5 - b.y;
    hudCache = '';
  }

  // ---------------------------------------------------------------- what if this cable fails?
  // Press and hold a cable: the game pauses and shows what every other cable
  // would carry if it tripped, and how far a cascade would spread from there.
  let whatIf = null;

  function predictFailure(e0) {
    const removed = [e0];
    removeEdge(e0);
    solveFlow();
    const first = new Map();
    for (const e of G.edges.values()) first.set(e, e.load);
    const chain = [];
    for (let k = 0; k < 12; k++) {
      let worst = null;
      for (const e of G.edges.values()) {
        if (e.load > 1 && !G.guard[e.a] && !G.guard[e.b] && (!worst || e.load > worst.load)) worst = e;
      }
      if (!worst) break;
      chain.push({ e: worst, load: worst.load, burn: worst.kind === 'land' && worst.load >= BURN_LOAD && !(G.time - (worst.born ?? -999) < NEW_CABLE_GRACE) });
      removeEdge(worst);
      removed.push(worst);
      solveFlow();
    }
    const after = new Map(G.towns.map((t) => [t, t.served]));
    for (const e of removed) linkEdge(e);
    solveFlow();
    G.fver = G.gver;
    return { e: e0, first, chain, after };
  }

  function openWhatIf(a, c, wx, wy) {
    let e0 = null, bd = Infinity;
    for (const e of G.adj[c].values()) {
      const d = Math.hypot((tx(e.a) + tx(e.b)) / 2 + 0.5 - wx, (ty(e.a) + ty(e.b)) / 2 + 0.5 - wy);
      if (d < bd) { bd = d; e0 = e; }
    }
    if (!e0) return;
    solveFlow();
    const flow = Math.abs(e0.flow);
    whatIf = { ...predictFailure(e0), wasPaused: G.paused, flow };
    a.tool = 'whatif';
    endStroke(a.st);
    G.paused = true;
    hudCache = '';
    if (navigator.vibrate) { try { navigator.vibrate(15); } catch (err) { /* not allowed */ } }
    const over = [...whatIf.first.values()].filter((l) => l > 1).length;
    const burns = whatIf.chain.filter((x) => x.burn).length;
    const hit = G.towns.filter((t) => whatIf.after.get(t) < BROWNOUT_OK && whatIf.after.get(t) < t.served - 0.05);
    const dimmed = hit.length;
    const worst = hit.reduce((m, t) => Math.min(m, whatIf.after.get(t)), 1);
    const towns = (n) => `${n} ${n === 1 ? 'town' : 'towns'}`;
    let text = `This cable carries ${mw(flow)} MW. `;
    if (!over && !dimmed) text += 'If it failed, the rest of the grid would cope.';
    else if (!over) text += `If it failed, ${towns(dimmed)} would drop below ${Math.round(BROWNOUT_OK * 100)}% power, some to ${Math.round(worst * 100)}%, because nothing else carries this power to them. A second route would protect them.`;
    else {
      text += `If it failed, ${over} other ${over === 1 ? 'cable' : 'cables'} would overload`;
      if (whatIf.chain.length > 1) text += `, setting off a cascade of ${whatIf.chain.length} trips${burns ? `, ${burns} of them burnouts` : ''}`;
      else if (whatIf.chain.length === 1) text += whatIf.chain[0].burn ? ', and one would burn out' : ', and one would trip';
      text += dimmed ? `, and ${towns(dimmed)} would drop below ${Math.round(BROWNOUT_OK * 100)}% power, some to ${Math.round(worst * 100)}%.` : '.';
      text += ' More strands on the cables marked in red, or a second route, would protect it.';
    }
    coach(text);
    if (tut && tut.cur && tut.cur.id === 'whatif') tut.held = true;
  }

  function closeWhatIf() {
    if (!whatIf) return;
    G.paused = whatIf.wasPaused;
    whatIf = null;
    hudCache = '';
    restoreCard();
  }

  function drawWhatIf() {
    if (!whatIf) return;
    const s = cam.s;
    const { e, first, chain, after } = whatIf;
    ctx.fillStyle = 'rgba(8,10,18,0.62)';
    ctx.fillRect(0, 0, view.w, view.h);
    ctx.lineCap = 'round';
    const inChain = new Set(chain.map((x) => x.e));
    for (const x of G.edges.values()) {
      if (x === e || inChain.has(x)) continue;
      const L = first.has(x) ? first.get(x) : x.load;
      ctx.strokeStyle = rgba(loadRgb(L), L > 1 ? 1 : 0.75);
      ctx.lineWidth = s * (0.1 + 0.06 * (x.kind === 'link' ? 2 : x.lvl));
      ctx.beginPath(); if (x.kind === 'link') linkPath(x); else seg(x); ctx.stroke();
    }
    // the cable that fails
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = s * 0.16;
    ctx.setLineDash([s * 0.12, s * 0.12]);
    ctx.beginPath(); if (e.kind === 'link') linkPath(e); else seg(e); ctx.stroke();
    ctx.restore();
    // each cable the cascade would take out, numbered in order
    chain.forEach((x, k) => {
      ctx.save();
      ctx.strokeStyle = x.burn ? '#ff3b2f' : PAL.hot;
      ctx.lineWidth = s * 0.16;
      ctx.setLineDash([s * 0.1, s * 0.1]);
      ctx.beginPath(); if (x.e.kind === 'link') linkPath(x.e); else seg(x.e); ctx.stroke();
      ctx.restore();
      const mx = sx((tx(x.e.a) + tx(x.e.b)) / 2 + 0.5), my = sy((ty(x.e.a) + ty(x.e.b)) / 2 + 0.5);
      ctx.fillStyle = PAL.hot;
      ctx.beginPath(); ctx.arc(mx, my, Math.max(9, s * 0.28), 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = `700 ${Math.round(Math.max(11, s * 0.3))}px ui-rounded, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(k + 1), mx, my + 0.5);
      ctx.textAlign = 'start';
    });
    for (const [x, L] of first) {
      if (L <= 1 || inChain.has(x)) continue;
      drawLabel(sx((tx(x.a) + tx(x.b)) / 2 + 0.5), sy((ty(x.a) + ty(x.b)) / 2 + 0.5) - s * 0.2, `${Math.round(L * 100)}%`, '#ff8a6b');
    }
    const ex = sx((tx(e.a) + tx(e.b)) / 2 + 0.5), ey = sy((ty(e.a) + ty(e.b)) / 2 + 0.5);
    drawLabel(ex, ey - s * 0.3, 'if this fails', '#ffffff');
    for (const g of G.gens) drawGen(g);
    for (const t of G.towns) {
      const real = t.lit;
      const will = after.has(t) ? after.get(t) : t.lit;
      t.lit = will;
      drawTown(t);
      t.lit = real;
      if (will < BROWNOUT_OK && will < t.served - 0.05) {
        // ring the towns this failure would hurt, thicker the worse it gets
        ctx.strokeStyle = PAL.hot;
        ctx.lineWidth = Math.max(1.5, s * (0.05 + 0.1 * (1 - will)));
        ctx.beginPath(); ctx.arc(sx(tx(t.i) + 0.5), sy(ty(t.i) + 0.5), s * (t.home ? 0.45 : 0.85), 0, Math.PI * 2); ctx.stroke();
      }
    }
  }

  // ---------------------------------------------------------------- what's on this town's grid
  // Tap a town: the game pauses, everything else fades, and its grid lights up.
  let inspect = null;
  function openInspect(t) {
    solveFlow();
    G.fver = G.gver;
    const c = t.grid >= 0 ? G.comps[t.grid] : null;
    inspect = { t, c, wasPaused: G.paused };
    G.paused = true;
    hudCache = '';
    const pct = Math.round(t.served * 100);
    const what = t.home ? "home" : "town";
    let text = `This ${what} needs ${mw(t.need)} MW and is getting ${mw(t.draw)} MW (${pct}%). `;
    if (!c) text += 'It has no cable yet. Connect it to a power station.';
    else {
      const stations = c.gens.filter((g) => g.type !== 'battery').length;
      text += `Its grid has ${stations} power ${stations === 1 ? 'station' : 'stations'} able to make ${mw(c.avail)} MW` +
        `${c.gens.some((g) => g.type === 'battery') ? `, plus batteries,` : ''} for ${c.towns.length} ${c.towns.length === 1 ? 'town' : 'towns'} needing ${mw(c.demand)} MW. `;
      const hot = [...G.edges.values()].filter((e) => G.comp[e.a] === c.id && e.load > 0.9).length;
      if (!c.gens.length) text += 'Nothing on this grid makes power. Connect a power station to it.';
      else if (c.served < 0.995) {
        const off = c.gens.filter((g) => g.type !== 'battery' && g.type !== 'coal' && avail(g) < 0.1).length;
        text += off ? `${off} of its solar or wind ${off === 1 ? 'farm is' : 'farms are'} making nothing right now. Add coal or a battery, or join this grid to another.` : 'It’s short. Add a power station, or join this grid to another one.';
      } else if (hot) text += `${hot} ${hot === 1 ? 'cable is' : 'cables are'} close to tripping. Add a strand, or another route.`;
      else text += 'It’s coping fine.';
    }
    coach(text, 'Carry on', closeInspect);
    if (tut && tut.cur && tut.cur.id === 'inspect') tut.inspected = true;
  }
  function closeInspect() {
    if (!inspect) return;
    G.paused = inspect.wasPaused;
    inspect = null;
    hudCache = '';
    restoreCard();
  }
  function drawInspect() {
    if (!inspect) return;
    const { t, c } = inspect;
    ctx.fillStyle = 'rgba(8,10,18,0.6)';
    ctx.fillRect(0, 0, view.w, view.h);
    if (c) {
      const s = cam.s;
      ctx.lineCap = 'round';
      for (const e of G.edges.values()) {
        if (G.comp[e.a] !== c.id) continue;
        ctx.strokeStyle = rgba(loadRgb(e.load), 1);
        ctx.lineWidth = s * (0.12 + 0.07 * e.lvl);
        ctx.beginPath(); if (e.kind === 'link') linkPath(e); else seg(e); ctx.stroke();
      }
      for (const g of c.gens) drawGen(g);
      for (const x of c.towns) drawTown(x);
    } else drawTown(t);
  }

  // ---------------------------------------------------------------- first game tips
  // The first time you play Ampton, tips appear one at a time as each idea
  // comes up, instead of everything at once before you've played.
  let tut = null;
  const hottest = () => [...G.edges.values()].reduce((a, e) => (!a || e.load > a.load ? e : a), null);
  const TIPS = [
    {
      id: 'place', pause: true,
      text: `This town needs power. Drag Coal from the toolbar onto the map. Drop it on a green tile: by water, over ${COAL_CLEAR} tiles from the town.`,
      ready: () => G.time > 0.3 || G.paused,
      until: () => G.gens.length > 0,
      hl: () => G.towns.slice(0, 1).map((t) => ({ x: tx(t.i) + 0.5, y: ty(t.i) + 0.5, r: 1 })),
    },
    {
      id: 'wire', pause: true,
      text: 'Now drag a cable from the coal plant to the town.',
      ready: (done) => done.has('place') && !G.towns.some((t) => t.served > 0),
      until: () => G.towns.some((t) => t.served > 0),
      hl: () => G.gens.slice(0, 1).map((g) => ({ x: tx(g.i) + 0.5, y: ty(g.i) + 0.5, r: 0.7 })),
    },
    {
      id: 'flow', btn: 'Got it',
      text: `The lights are on. A strand of cable carries ${STRAND_CAP} MW. Draw along a cable again to add a strand, up to ${MAX_STRANDS}.`,
      ready: (done) => done.has('place') && G.towns.some((t) => t.served > 0),
    },
    {
      id: 'hot', pause: true, btn: 'Got it',
      text: 'This cable is near its limit. If it stays red it trips and its power moves onto other cables. Add a strand or another route.',
      ready: (done) => done.has('flow') && [...G.edges.values()].some((e) => e.load > 0.85),
      hl: () => { const e = hottest(); return e ? [{ x: (tx(e.a) + tx(e.b)) / 2 + 0.5, y: (ty(e.a) + ty(e.b)) / 2 + 0.5, r: 0.8 }] : []; },
    },
    {
      id: 'whatif', pause: true, btn: 'Later',
      text: 'Press and hold that cable to see what would happen if it failed.',
      ready: (done) => done.has('hot'),
      until: () => tut.held && !whatIf,
      hl: () => { const e = hottest(); return e ? [{ x: (tx(e.a) + tx(e.b)) / 2 + 0.5, y: (ty(e.a) + ty(e.b)) / 2 + 0.5, r: 0.8 }] : []; },
    },
    {
      id: 'gauge', btn: 'Got it',
      text: 'The gauge shows power delivered against power needed. A short grid dims its towns and starts a timer. A town that goes dark ends the game.',
      ready: (done) => done.has('flow') && G.time > 20 && G.delivered < G.demand * 0.98,
    },
    {
      id: 'inspect', pause: true,
      text: 'Tap a town to see its grid and what it needs.',
      ready: (done) => done.has('gauge') && G.towns.some((t) => t.served < 0.995 && G.time - t.born > GRACE),
      until: () => tut.inspected && !inspect,
      hl: () => G.towns.filter((t) => t.served < 0.995).slice(0, 1).map((t) => ({ x: tx(t.i) + 0.5, y: ty(t.i) + 0.5, r: 1.2 })),
    },
    {
      id: 'end', btn: 'Play on',
      get text() { return `Deliver ${fmt(G.map.target)} MWh to unlock the next map. These tips are under How to play in the menu.`; },
      ready: (done) => done.has('flow') && ((done.has('hot') && done.has('gauge')) || G.day >= 4),
    },
  ];
  // One-off cards the first time each new mechanic shows up, on any map.
  let mechCur = null; // the card showing now: { id, text }
  let pendingMech = null;
  let mechSeen = {};
  try { mechSeen = JSON.parse(localStorage.getItem(MECH_KEY) || '{}'); } catch (e) { /* storage unavailable */ }
  function mechTip(id, text, afterModal) {
    if (mechSeen[id] || mechCur || G.demo) return false;
    if (afterModal && modal) { if (!pendingMech) pendingMech = { id, text }; return false; }
    if (inspect || modal || (tut && (tut.cur || !tut.done.has('flow')))) return false;
    mechSeen[id] = 1;
    try { localStorage.setItem(MECH_KEY, JSON.stringify(mechSeen)); } catch (e) { /* storage unavailable */ }
    mechCur = { id, text };
    G.paused = true;
    hudCache = '';
    showMechCard();
    return true;
  }
  function showMechCard() {
    coach(mechCur.text, 'Got it', () => { mechCur = null; G.paused = false; hudCache = ''; coach(null); });
  }
  // Looking at a town or a cable borrows the card, so put back what it covered.
  function restoreCard() {
    if (tut && tut.cur) showTipCard(tut.cur);
    else if (mechCur) showMechCard();
    else coach(null);
  }
  function startTutorial() {
    let finished = false;
    try { finished = !!localStorage.getItem(TUT_KEY); } catch (e) { /* storage unavailable */ }
    tut = finished || G.map.id !== MAPS[0].id ? null : { done: new Set(), cur: null, inspected: false };
    return !!tut;
  }
  function showTipCard(t) { coach(t.text, t.btn, finishTip, true); }
  function showTip(t) {
    tut.cur = t;
    if (t.pause) { G.paused = true; hudCache = ''; }
    showTipCard(t);
  }
  function finishTip() {
    if (!tut || !tut.cur) return;
    const t = tut.cur;
    tut.done.add(t.id);
    tut.cur = null;
    if (t.pause) { G.paused = false; hudCache = ''; }
    coach(null);
    if (t.id === 'end') endTutorial();
  }
  function endTutorial() {
    if (tut && tut.cur && tut.cur.pause) { G.paused = false; hudCache = ''; }
    tut = null;
    try { localStorage.setItem(TUT_KEY, '1'); localStorage.setItem(SEEN_HELP_KEY, '1'); } catch (e) { /* storage unavailable */ }
    if (!inspect) coach(null);
  }
  function tutTick() {
    if (!tut || !G || G.demo || G.over || modal || inspect || whatIf) return;
    if (tut.cur) {
      if (tut.cur.until && tut.cur.until()) finishTip();
      return;
    }
    const next = TIPS.find((t) => !tut.done.has(t.id) && t.ready(tut.done));
    if (next) showTip(next);
  }
  function drawTipHighlights() {
    if (!tut || !tut.cur || !tut.cur.hl || inspect || modal) return;
    const s = cam.s;
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 220);
    ctx.strokeStyle = '#e6eefc';
    ctx.lineWidth = Math.max(2, s * 0.08);
    for (const p of tut.cur.hl()) {
      ctx.globalAlpha = 0.35 + 0.45 * pulse;
      ctx.beginPath(); ctx.arc(sx(p.x), sy(p.y), s * (p.r + 0.12 * pulse), 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- lifecycle
  function measure() {
    view.dpr = Math.min(3, window.devicePixelRatio || 1);
    // size from the canvas's real on-screen box, not window.innerWidth/Height:
    // on iPad Safari/PWA those can differ from the fixed layout box, which
    // stretches the drawing and shifts taps away from what's shown
    const box = canvas.getBoundingClientRect();
    view.w = box.width || window.innerWidth;
    view.h = box.height || window.innerHeight;
    canvas.width = Math.round(view.w * view.dpr);
    canvas.height = Math.round(view.h * view.dpr);
    view.top = el.top.hidden ? 0 : el.top.getBoundingClientRect().bottom;
    // keep the map clear of the tip card while it's showing
    const card = $('#coach');
    if (!card.hidden) view.top = Math.max(view.top, card.getBoundingClientRect().bottom + 6);
    view.bottom = 0;
    view.right = 0;
    if (!el.bottom.hidden) {
      const bar = el.bottom.querySelector('.toolbar').getBoundingClientRect();
      const sideways = getComputedStyle(el.bottom).flexDirection === 'column';
      if (sideways) view.right = view.w - bar.left + 6;
      else view.bottom = view.h - bar.top + 6;
    }
  }
  const remeasure = () => { measure(); camSnap = true; };
  window.addEventListener('resize', remeasure);
  window.addEventListener('orientationchange', () => setTimeout(remeasure, 250));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', remeasure);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && G && !G.over) {
      save();
      if (!modal) { G.paused = true; hudCache = ''; }
    }
  });
  window.addEventListener('pagehide', () => save());

  // ---------------------------------------------------------------- sound
  // Lo-fi music made live in the browser, so there are no audio files to
  // download and it works offline: a slow four-chord loop, a soft beat and
  // gentle rain. When a town is losing power, a low pulse fades in from its
  // side of the screen and speeds up as its timer runs down.
  const SOUND_KEY = 'livewire-sound';
  let soundOn = true;
  try { soundOn = localStorage.getItem(SOUND_KEY) !== '0'; } catch (e) { /* storage unavailable */ }
  const BEAT = 60 / 72;
  // Fmaj7, Em7, Dm7, Cmaj7 as MIDI note numbers
  const CHORDS = [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [48, 52, 55, 59]];
  const hz = (m) => 440 * 2 ** ((m - 69) / 12);
  const snd = { ctx: null, master: null, music: null, melody: null, tone: null, noise: null, next: 0, step: 0, pulseAt: 0 };

  function audioStart() {
    if (!soundOn) return;
    if (!snd.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      // "ambient" respects the silent switch and plays alongside your own music or podcasts
      try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch (e) { /* not supported */ }
      const ctx = new AC();
      snd.ctx = ctx;
      snd.master = ctx.createGain();
      snd.master.gain.value = 0;
      snd.master.connect(ctx.destination);
      // the music runs through a warm low-pass filter, which opens up a little when things get tense
      snd.tone = ctx.createBiquadFilter();
      snd.tone.type = 'lowpass';
      snd.tone.frequency.value = 1300;
      snd.tone.Q.value = 0.4;
      snd.tone.connect(snd.master);
      snd.music = ctx.createGain();
      snd.music.connect(snd.tone);
      // melody notes also go into a soft echo
      const echo = ctx.createDelay(1);
      echo.delayTime.value = BEAT * 0.75;
      const feedbackGain = ctx.createGain();
      feedbackGain.gain.value = 0.35;
      const wet = ctx.createGain();
      wet.gain.value = 0.45;
      echo.connect(feedbackGain); feedbackGain.connect(echo); echo.connect(wet); wet.connect(snd.tone);
      snd.melody = ctx.createGain();
      snd.melody.connect(snd.music); snd.melody.connect(echo);
      // white noise for the brushes and hi-hat
      snd.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const nd = snd.noise.getChannelData(0);
      for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
      // gentle rain: soft, slowly swelling hiss with the odd quiet droplet, on a loop
      const sr = ctx.sampleRate;
      const rainBuf = ctx.createBuffer(1, sr * 7, sr);
      const rd = rainBuf.getChannelData(0);
      let soft = 0;
      for (let i = 0; i < rd.length; i++) {
        soft = soft * 0.92 + (Math.random() * 2 - 1) * 0.08;
        const swell = 0.75 + 0.25 * Math.sin((i / rd.length) * Math.PI * 2);
        rd[i] = soft * 0.5 * swell;
      }
      for (let k = 0; k < 160; k++) {
        const at = Math.floor(Math.random() * (rd.length - sr * 0.05));
        const f = 1800 + Math.random() * 2600;
        const amp = 0.02 + Math.random() * 0.05;
        const len = Math.floor(sr * (0.015 + Math.random() * 0.02));
        for (let n = 0; n < len; n++) rd[at + n] += amp * Math.exp(-n / (len * 0.25)) * Math.sin((2 * Math.PI * f * n) / sr);
      }
      const rain = ctx.createBufferSource();
      rain.buffer = rainBuf;
      rain.loop = true;
      const rainHi = ctx.createBiquadFilter();
      rainHi.type = 'highpass';
      rainHi.frequency.value = 350;
      const rainLo = ctx.createBiquadFilter();
      rainLo.type = 'lowpass';
      rainLo.frequency.value = 3200;
      const rg = ctx.createGain();
      rg.gain.value = 0.15;
      rain.connect(rainHi); rainHi.connect(rainLo); rainLo.connect(rg); rg.connect(snd.master);
      rain.start();
      // mains hum: a low buzz that grows as the busiest cable nears its limit
      const hum = ctx.createOscillator();
      hum.type = 'sawtooth';
      hum.frequency.value = 100;
      const humLo = ctx.createBiquadFilter();
      humLo.type = 'lowpass';
      humLo.frequency.value = 420;
      snd.hum = ctx.createGain();
      snd.hum.gain.value = 0;
      hum.connect(humLo); humLo.connect(snd.hum); snd.hum.connect(snd.master);
      hum.start();
      snd.next = ctx.currentTime + 0.1;
    }
    if (snd.ctx.state !== 'running') snd.ctx.resume().catch(() => {});
  }

  function voice(type, freq, t, len, peak, attack, out, detune = 0) {
    const o = snd.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.detune.value = detune;
    const g = snd.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g); g.connect(out || snd.music);
    o.start(t);
    o.stop(t + len + 0.05);
  }

  function noiseHit(t, type, freq, peak, len, out) {
    const src = snd.ctx.createBufferSource();
    src.buffer = snd.noise;
    const f = snd.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = snd.ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    src.connect(f); f.connect(g); g.connect(out || snd.music);
    src.start(t, Math.random() * 1.5);
    src.stop(t + len + 0.05);
  }

  function kick(t, peak, out) {
    const o = snd.ctx.createOscillator();
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.18);
    const g = snd.ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    o.connect(g); g.connect(out || snd.music);
    o.start(t);
    o.stop(t + 0.45);
  }

  // One half-beat of music. Off-beats are pushed slightly late for a lazy swing.
  function playStep(t, stepN) {
    const off = stepN % 2 === 1;
    const beat = (stepN >> 1) % 4;
    const chord = CHORDS[(stepN >> 3) % 4];
    const tt = off ? t + BEAT * 0.08 : t;
    if (!off && beat === 0) {
      for (const n of chord) {
        voice('triangle', hz(n), t, BEAT * 4.3, 0.028, 1.1, null, -6);
        voice('triangle', hz(n), t, BEAT * 4.3, 0.028, 1.1, null, 6);
      }
    }
    if (!off && (beat === 0 || beat === 2)) {
      kick(t, 0.2);
      voice('sine', hz(chord[0] - 12 + (beat === 2 ? 7 : 0)), t, BEAT * 1.7, 0.13, 0.03);
    }
    if (!off && (beat === 1 || beat === 3)) noiseHit(t, 'bandpass', 1800, 0.05, 0.2);
    if (off) noiseHit(tt, 'highpass', 6500, 0.006, 0.05, snd.master);
    if (Math.random() < 0.2) {
      const n = chord[(Math.random() * 4) | 0] + (Math.random() < 0.5 ? 12 : 24);
      voice('sine', hz(n), tt, BEAT * 1.6, 0.04, 0.02, snd.melody);
    }
  }

  // Grid sound effects: a zap when a breaker trips, a harsher one in a cascade,
  // a chime on reset, a click when building, and soft tones at dusk and dawn.
  function sfx(kind) {
    if (!soundOn || !snd.ctx || snd.ctx.state !== 'running' || !snd.master) return;
    const t = snd.ctx.currentTime + 0.02;
    const out = snd.master;
    if (kind === 'trip' || kind === 'cascade') {
      noiseHit(t, 'highpass', 2500, kind === 'cascade' ? 0.3 : 0.22, 0.18, out);
      const o = snd.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(kind === 'cascade' ? 380 : 520, t);
      o.frequency.exponentialRampToValueAtTime(kind === 'cascade' ? 40 : 70, t + 0.35);
      const g = snd.ctx.createGain();
      g.gain.setValueAtTime(kind === 'cascade' ? 0.12 : 0.09, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      o.connect(g); g.connect(out);
      o.start(t); o.stop(t + 0.45);
    } else if (kind === 'reset') {
      voice('sine', hz(60), t, 0.35, 0.09, 0.01, out);
      voice('sine', hz(67), t + 0.09, 0.5, 0.09, 0.01, out);
    } else if (kind === 'place') {
      voice('triangle', hz(57), t, 0.25, 0.08, 0.005, out);
      voice('sine', hz(69), t + 0.05, 0.3, 0.05, 0.005, out);
    } else if (kind === 'connect') {
      voice('sine', hz(72), t, 0.4, 0.07, 0.01, out);
      voice('sine', hz(76), t + 0.08, 0.4, 0.07, 0.01, out);
      voice('sine', hz(79), t + 0.16, 0.6, 0.07, 0.01, out);
    } else if (kind === 'connectSmall') {
      voice('sine', hz(84), t, 0.25, 0.035, 0.005, out);
    } else if (kind === 'held') {
      [60, 64, 67, 72, 76].forEach((n, k) => voice('triangle', hz(n), t + k * 0.09, 0.7, 0.06, 0.01, out));
    } else if (kind === 'strand') {
      voice('sine', hz(76), t, 0.18, 0.05, 0.005, out);
    } else if (kind === 'dusk') {
      voice('sine', hz(72), t, 0.9, 0.06, 0.05, out);
      voice('sine', hz(65), t + 0.25, 1.2, 0.06, 0.05, out);
    } else if (kind === 'dawn') {
      voice('sine', hz(65), t, 0.9, 0.06, 0.05, out);
      voice('sine', hz(72), t + 0.25, 1.2, 0.06, 0.05, out);
    }
  }

  // A soft low thump and a chime, panned towards the town that's losing power.
  function pulse(t, u, pan) {
    let out = snd.master;
    if (snd.ctx.createStereoPanner) {
      const p = snd.ctx.createStereoPanner();
      p.pan.value = pan;
      p.connect(snd.master);
      out = p;
    }
    kick(t, 0.05 + 0.4 * u, out);
    const chord = CHORDS[(snd.step >> 3) % 4];
    voice('sine', hz(chord[0] + 24), t, 0.7, 0.03 + 0.07 * u, 0.01, out);
    if (u >= 0.4) {
      voice('sine', hz(chord[0] + 31), t + 0.09, 0.6, 0.02 + 0.06 * u, 0.01, out);
      snd.music.gain.setTargetAtTime(0.7, t, 0.03);
      snd.music.gain.setTargetAtTime(1, t + 0.25, 0.3);
    }
    if (u >= 0.7) kick(t + 0.2, 0.3 * u, out);
  }

  function audioTick() {
    const actx = snd.ctx;
    if (!actx || actx.state !== 'running') return;
    const now = actx.currentTime;
    const live = G && !G.over && !modal && !G.paused;
    snd.master.gain.setTargetAtTime(!soundOn ? 0 : live ? 0.55 : 0.22, now, 0.4);
    if (snd.next < now) snd.next = now + 0.05;
    while (snd.next < now + 0.25) {
      playStep(snd.next, snd.step);
      snd.step = (snd.step + 1) % 32;
      snd.next += BEAT / 2;
    }
    let u = 0, pan = 0;
    if (live) {
      for (const t of G.towns) {
        const v = urgencyOf(t);
        if (v > u) { u = v; pan = clamp((sx(tx(t.i) + 0.5) / view.w) * 2 - 1, -1, 1) * 0.6; }
      }
    }
    if (u > 0.01 && now >= snd.pulseAt) {
      pulse(now + 0.02, u, pan);
      snd.pulseAt = now + pulsePeriod(u);
    }
    snd.tone.frequency.setTargetAtTime(1300 + 1500 * u, now, 0.5);
    if (snd.hum) snd.hum.gain.setTargetAtTime(live ? 0.06 * clamp(((G.maxLoad || 0) - 0.75) / 0.5, 0, 1) : 0, now, 0.3);
  }

  for (const type of ['pointerdown', 'touchend', 'click', 'keydown']) {
    document.addEventListener(type, audioStart, { capture: true, passive: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (!snd.ctx) return;
    if (document.hidden) snd.ctx.suspend().catch(() => {});
    else if (soundOn) snd.ctx.resume().catch(() => {});
  });
  $('#btnSound').addEventListener('click', () => {
    soundOn = !soundOn;
    try { localStorage.setItem(SOUND_KEY, soundOn ? '1' : '0'); } catch (e) { /* storage unavailable */ }
    soundLabel();
    if (soundOn) audioStart();
    else if (snd.ctx) {
      snd.master.gain.setTargetAtTime(0, snd.ctx.currentTime, 0.1);
      setTimeout(() => { if (!soundOn) snd.ctx.suspend().catch(() => {}); }, 600);
    }
  });
  function soundLabel() { $('#btnSound').textContent = `Sound: ${soundOn ? 'on' : 'off'}`; }
  function budgetLabel() {
    document.querySelectorAll('.budget-toggle').forEach((b) => {
      b.textContent = `Money budget: ${budgetOn ? 'on' : 'off'}`;
      b.setAttribute('aria-pressed', budgetOn ? 'true' : 'false');
    });
  }
  document.querySelectorAll('.budget-toggle').forEach((b) => b.addEventListener('click', () => {
    budgetOn = !budgetOn;
    try { localStorage.setItem(BUDGET_KEY, budgetOn ? '1' : '0'); } catch (e) { /* storage unavailable */ }
    budgetLabel();
    toast(budgetOn ? 'Money budget is on for your next new game.' : 'Money budget is off for your next new game.');
  }));
  budgetLabel();
  soundLabel();

  let last = performance.now();
  let acc = 0;
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (G && !G.paused && !G.over && !modal) {
      acc += dt * G.speed;
      const h = 1 / 60;
      let n = 0;
      while (acc >= h && n++ < 12) {
        step(h);
        acc -= h;
        if (G.over || modal) { acc = 0; break; }
      }
    } else {
      acc = 0;
    }
    if (G && G.fver !== G.gver) { solveFlow(); G.fver = G.gver; }
    if (G && G.shake > 0) G.shake = Math.max(0, G.shake - dt);
    updateCamera(dt);
    render();
    updateHud();
    tutTick();
    audioTick();
    requestAnimationFrame(frame);
  }

  // A small working grid behind the title screen.
  function demoGrid() {
    const t = G.towns[0];
    if (!t) return;
    const spots = [];
    for (let dy = -4; dy <= 4; dy++) for (let dx = -5; dx <= 5; dx++) {
      const x = tx(t.i) + dx, y = ty(t.i) + dy;
      if (!inB(x, y)) continue;
      const i = idx(x, y);
      if (cheb(i, t.i) >= 3 && placeCheck('coal', i) === 'ok') spots.push(i);
    }
    if (!spots.length) return;
    const g = spots[Math.floor(spots.length / 2)];
    G.res.coal = 1;
    placeGen('coal', g);
    const st = newStroke();
    let cur = g, guard = 0;
    while (cur !== t.i && guard++ < 20) { const nx = stepToward(cur, t.i); if (tryConnect(cur, nx, st) !== 'ok') break; cur = nx; }
    for (const x of G.gens) x.born = -10;
    for (const x of G.towns) { x.born = -99; x.lit = 1; }
    G.dayT = DAY_LEN * 0.6;
    solveFlow();
  }

  measure();
  newGame(MAPS[0]);
  G.demo = true;
  demoGrid();
  showTitle();
  requestAnimationFrame(frame);

  // exposed for testing in the browser console
  window.__livewire = {
    get G() { return G; }, get tut() { return tut; }, get inspect() { return inspect; }, get whatIf() { return whatIf; }, MAPS, GEN,
    step, render, solveFlow, tryConnect, endStroke, newStroke, placeGen, placeCheck, placeLink, placeGuard, eraseAt,
    restoreTrip, resetTrip, buildStation, autoWirePath, siteFactor, hasStation, PRICE, setBudget: (on) => { budgetOn = !!on; budgetLabel(); }, startNew, save, load, undo, showUpgrade, openInspect, closeInspect, idx, tx, ty, cheb, rough, capOf,
    getProgress, sx, sy, cam, user, dayPhase, sun,
  };
})();
