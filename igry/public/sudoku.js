// «Судоку»: a new board every game, proven to have exactly one solution.
(function (root) {
  const PEERS = [], UNITS = [];
  for (let k = 0; k < 9; k++) {
    UNITS.push(Array.from({ length: 9 }, (_, i) => k * 9 + i), Array.from({ length: 9 }, (_, i) => i * 9 + k),
      Array.from({ length: 9 }, (_, i) => (Math.floor(k / 3) * 3 + Math.floor(i / 3)) * 9 + (k % 3) * 3 + i % 3));
  }
  for (let i = 0; i < 81; i++) PEERS.push([...new Set(UNITS.filter((u) => u.includes(i)).flat())].filter((j) => j !== i));
  const BC = Array.from({ length: 512 }, (_, m) => { let c = 0; while (m) { c += m & 1; m >>= 1; } return c; });
  const box = (i) => Math.floor(i / 27) * 3 + Math.floor((i % 9) / 3);
  function solve(g, limit, rng) { // how many solutions, up to limit; the last found stays in solve.found
    const R = new Array(9).fill(0), C = new Array(9).fill(0), B = new Array(9).fill(0); let n = 0;
    for (let i = 0; i < 81; i++) if (g[i]) { const b = 1 << (g[i] - 1); R[(i / 9) | 0] |= b; C[i % 9] |= b; B[box(i)] |= b; }
    (function go() {
      let best = -1, bm = 0, bc = 10;
      for (let i = 0; i < 81; i++) if (!g[i]) { const m = 511 & ~(R[(i / 9) | 0] | C[i % 9] | B[box(i)]), c = BC[m]; if (c < bc) { best = i; bm = m; bc = c; if (c < 2) break; } }
      if (best < 0) { n++; solve.found = g.slice(); return; }
      if (!bc) return;
      const ds = []; for (let d = 0; d < 9; d++) if (bm >> d & 1) ds.push(d);
      if (rng) shuffle(ds, rng);
      const r = (best / 9) | 0, c = best % 9, x = box(best);
      for (const d of ds) {
        const b = 1 << d; g[best] = d + 1; R[r] |= b; C[c] |= b; B[x] |= b;
        go();
        g[best] = 0; R[r] &= ~b; C[c] &= ~b; B[x] &= ~b;
        if (n >= limit) return;
      }
    })();
    return n;
  }
  function singles(given) { // can it be solved by single candidates alone
    const g = given.slice(); let left = g.filter((x) => !x).length, moved = true;
    const can = (i, d) => !g[i] && PEERS[i].every((j) => g[j] !== d);
    while (left && moved) {
      moved = false;
      for (let i = 0; i < 81; i++) if (!g[i]) { const c = []; for (let d = 1; d < 10; d++) if (can(i, d)) c.push(d); if (c.length === 1) { g[i] = c[0]; left--; moved = true; } }
      for (const u of UNITS) for (let d = 1; d < 10; d++) { const p = u.filter((i) => can(i, d)); if (p.length === 1 && !u.some((i) => g[i] === d)) { g[p[0]] = d; left--; moved = true; } }
    }
    return !left;
  }
  function make(open, easy, rng, ms = 1500) {
    const t0 = Date.now(); let best = null;
    do {
      solve(new Array(81).fill(0), 1, rng); const sol = solve.found, g = sol.slice(); let n = 81;
      for (const i of shuffle([...g.keys()], rng)) {
        if (n <= open) break;
        const v = g[i]; g[i] = 0;
        if (easy ? !singles(g) : solve(g.slice(), 2) !== 1) g[i] = v; else n--;
      }
      if (!best || n < best.n) best = { given: g, sol, n };
    } while (best.n > open && Date.now() - t0 < ms);
    return best;
  }
  const create = (o, rng) => { const b = make(tune['sudoku_' + (o.level + 1)], o.level < 3, rng); return { level: o.level, check: o.check, hints: [0, 3, 99][o.hints], given: b.given, sol: b.sol, open: b.n, v: b.given.slice(), notes: {}, sel: b.given.indexOf(0), err: 0, t: 0, note: false, hist: [], over: null, bad: 0 }; };
  const snap = (s) => { s.hist.push({ v: s.v.slice(), notes: JSON.parse(JSON.stringify(s.notes)) }); if (s.hist.length > 200) s.hist.shift(); };
  function put(s, d, hinted) { // 'given' | 'note' | 'bad' | 'ok' | 'erase' | 'win' | 'lose' | 'full' | ''
    const i = s.sel; if (s.over) return '';
    if (s.given[i]) return 'given';
    if (s.note && d && !hinted) { if (s.v[i]) return ''; snap(s); const a = s.notes[i] || []; s.notes[i] = a.includes(d) ? a.filter((x) => x !== d) : [...a, d].sort(); return 'note'; }
    if (s.v[i] === d) return '';
    snap(s); s.v[i] = d; delete s.notes[i];
    if (!d) return 'erase';
    for (const j of PEERS[i]) if (s.notes[j]) s.notes[j] = s.notes[j].filter((x) => x !== d);
    if (s.v.every((x, k) => x === s.sol[k])) { s.over = 'win'; return 'win'; }
    if (d !== s.sol[i]) { s.err++; if (s.check === 1 && s.err >= tune.sudoku_lives) { s.over = 'lose'; return 'lose'; } if (s.check < 2) return 'bad'; }
    return s.v.every(Boolean) ? 'full' : 'ok';
  }
  function hint(s) { if (!s.hints || s.over) return ''; if (s.v[s.sel] === s.sol[s.sel]) { const k = s.v.findIndex((x, i) => x !== s.sol[i]); if (k < 0) return ''; s.sel = k; } s.hints--; return put(s, s.sol[s.sel], true); }
  function undo(s) { const h = s.hist.pop(); if (!h || s.over) return false; s.v = h.v; s.notes = h.notes; return true; }
  root.Sudoku = { create, put, hint, undo, solve, singles, make, PEERS };
})(globalThis);
