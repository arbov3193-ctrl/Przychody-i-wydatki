// node test/rules.mjs — checks the wheel, the sudoku and «Дурак» by playing them
import '../public/config.js'; import '../public/wheel.js'; import '../public/sudoku.js'; import '../public/durak.js';
import assert from 'node:assert';
const only = process.argv[2];
if (!only || only === 'wheel') for (const level of [0, 1, 2, 3]) {
  const t = Date.now(), s = Wheel.create({ level, time: 0 }, makeRng(level + 5)); assert.equal(new Set(s.cells.map((c) => c.n)).size, s.n);
  assert(s.cells.every((c) => c.P.length > 2)); assert.equal(Wheel.hit(s, 2), 'miss'); for (let k = 1; k < s.n; k++) assert.equal(Wheel.hit(s, k), 'ok'); assert.equal(Wheel.hit(s, s.n), 'win');
  console.log('wheel', s.n, Date.now() - t, 'ms');
}
if (!only || only === 'sudoku') for (let level = 0; level < 5; level++) {
  const N = 12, open = [], ms = [];
  for (let k = 0; k < N; k++) { const t = Date.now(), s = Sudoku.create({ level, check: 1, hints: 1 }, makeRng(k * 7 + level)); ms.push(Date.now() - t); open.push(s.open);
    assert.equal(Sudoku.solve(s.given.slice(), 2), 1); assert.equal(s.given.filter(Boolean).length, s.open); assert(s.given.every((x, i) => !x || x === s.sol[i]));
    s.v.forEach((x, i) => { if (!x) { s.sel = i; const r = Sudoku.put(s, s.sol[i]); assert(['ok', 'win'].includes(r)); } }); assert.equal(s.over, 'win'); }
  console.log('sudoku', level, 'open', open.join(' '), 'max ms', Math.max(...ms));
}
if (!only || only === 'durak') {
  for (let kind = 0; kind < 6; kind++) for (const deck of [0, 1, 2]) for (const players of [2, 3, 4, 6]) for (let k = 0; k < 40; k++) {
    const rng = makeRng(k * 31 + kind * 7 + deck), s = Durak.create({ kind, deck, players, level: k % 2 }, rng), total = [24, 36, 52][deck]; let n = 0;
    while (!s.over) {
      assert(++n < 3000, 'endless game ' + [kind, deck, players, k]);
      const all = [...s.hands.flat(), ...s.deck, ...s.seen, ...s.table.flatMap((t) => (t.d === null ? [t.a] : [t.a, t.d]))]; assert.equal(new Set(all).size, total); assert.equal(all.length, total);
      if (s.table.length) assert(s.table.length <= 6);
      if (Durak.actor(s) === -1) Durak.end(s); else { const m = Durak.choose(s, rng); assert(Durak.legal(s).some((x) => x.t === m.t && x.c === m.c && x.i === m.i)); Durak.apply(s, m); if (kind === 5 && s.table.length && rng() < 0.1) Durak.accuse(s, 0, s.table.length - 1); }
    }
  }
  console.log('durak: every kind, deck and table size played to the end');
}
if (only === 'levels') { // does a higher level beat a lower one, two players
  const [hi, lo, N] = process.argv.slice(3).map(Number); let w = 0, d = 0;
  for (let k = 0; k < N; k++) { const rng = makeRng(k * 97 + 3), s = Durak.create({ kind: k % 2, deck: 1, players: 2, level: 0 }, rng), me = k >> 1 & 1;
    while (!s.over) { const p = Durak.actor(s); if (p === -1) Durak.end(s); else { s.level = p === me ? hi : lo; Durak.apply(s, Durak.choose(s, rng, 60)); } }
    if (!s.over.lost.length) d++; else if (!s.over.lost.includes(me)) w++; }
  console.log(`durak level ${hi} v ${lo}: won ${w}, drawn ${d} of ${N}`);
}
