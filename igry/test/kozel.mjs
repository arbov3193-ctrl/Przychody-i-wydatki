// node test/kozel.mjs — the house rules and whole games; node test/kozel.mjs levels <hi> <lo> <N>
import '../public/config.js'; import '../public/kozel.js'; import assert from 'node:assert';
const K = Kozel, c = (s, r) => s * 13 + { 6: 4, 7: 5, 8: 6, 9: 7, 10: 8, В: 9, Д: 10, К: 11, Т: 12 }[r];
if (process.argv[2] === 'levels') {
  const [hi, lo, N, from = 0] = process.argv.slice(3).map(Number); let w = 0, d = 0;
  for (let i = from; i < from + N; i++) for (const me of [0, 1]) { const rng = makeRng(i * 31 + 7), s = K.create({ level: 0, ace: 0, trump: 0, goal: 0 }, rng); while (!K.over(s)) { s.level = s.turn % 2 === me ? hi : lo; if (K.play(s, K.choose(s, rng, 60))) K.sweep(s); } if (s.pts[me] > 60) w++; else if (s.pts[me] === 60) d++; }
  console.log(`kozel level ${hi} v ${lo}: won ${w}, drawn ${d} of ${2 * N}`);
} else {
  const T = 2, take = (ace, ...cs) => K.winner({ trump: T, ace }, cs.map((x, p) => ({ p, c: x }))).p;
  assert.equal(take(0, c(0, 'В'), c(2, 6), c(3, 'В'), c(2, 'Т')), 1, 'the trump six beats the top jack');
  assert.equal(take(0, c(2, 'Т'), c(1, 'В'), c(2, 10), c(2, 'К')), 1, 'the lowest jack beats the trump ace');
  assert.equal(take(0, c(1, 'В'), c(2, 'В'), c(3, 'В'), c(0, 'В')), 3, 'jacks: clubs on top');
  assert.equal(take(0, c(0, 'Т'), c(2, 10), c(2, 'К'), c(0, 10)), 0, 'an ace beats the trump suit');
  assert.equal(take(1, c(0, 'Т'), c(2, 7), c(0, 'К'), c(0, 10)), 1, 'the other setting: a trump beats a plain ace');
  assert.equal(take(0, c(0, 'Т'), c(1, 'Т'), c(0, 7), c(0, 8)), 0, 'of two plain aces the first holds'); assert.equal(take(0, c(0, 'Т'), c(2, 'Т'), c(0, 7), c(0, 8)), 1);
  assert.equal(take(0, c(0, 6), c(1, 10), c(0, 7), c(3, 6)), 2, 'other sixes are plain cards'); assert.equal(take(0, c(0, 'К'), c(0, 10), c(0, 'Д'), c(2, 7)), 3);
  for (let ace = 0; ace < 2; ace++) for (let trump = 0; trump < 2; trump++) for (let goal = 0; goal < 2; goal++) for (let level = 0; level < 4; level++) for (let i = 0; i < (level < 2 ? 40 : 1); i++) {
    const rng = makeRng(i + level * 100 + ace * 7), s = K.create({ level, ace, trump, goal }, rng); let deals = 0;
    for (;;) { assert.equal(new Set(s.hands.flat()).size, 36); while (!K.over(s)) { const m = K.choose(s, rng, 5); assert(K.legal(s).includes(m)); if (K.play(s, m)) K.sweep(s); } assert.equal(s.pts[0] + s.pts[1], 120); assert.equal(s.taken[0] + s.taken[1], 9); K.settle(s); if (K.done(s)) break; assert(++deals < 200); K.deal(s, rng); }
  }
  console.log('kozel: house rules and whole games ok');
}
