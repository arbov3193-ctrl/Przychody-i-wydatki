// node test/kozel.mjs — the house rules and whole games; node test/kozel.mjs levels <hi> <lo> <N>
import '../public/config.js'; import '../public/kozel.js'; import assert from 'node:assert';
const K = Kozel, c = (s, r) => s * 13 + { 6: 4, 7: 5, 8: 6, 9: 7, 10: 8, В: 9, Д: 10, К: 11, Т: 12 }[r];
if (process.argv[2] === 'levels') {
  const [hi, lo, N, from = 0] = process.argv.slice(3).map(Number); let w = 0, d = 0;
  for (let i = from; i < from + N; i++) for (const me of [0, 1]) { const rng = makeRng(i * 31 + 7), s = K.create({ level: 0, trump: 0, goal: 0 }, rng); while (!K.over(s)) { s.level = s.turn % 2 === me ? hi : lo; if (K.play(s, K.choose(s, rng, 60))) K.sweep(s); } if (s.pts[me] > 60) w++; else if (s.pts[me] === 60) d++; }
  console.log(`kozel level ${hi} v ${lo}: won ${w}, drawn ${d} of ${2 * N}`);
} else {
  const st = (trump) => ({ trump }), take = (trump, ...cs) => K.winner(st(trump), cs.map((x, p) => ({ p, c: x }))).p;
  const order = (t) => [c(3, 7), c(t, 6), c(0, 'В'), c(3, 'В'), c(2, 'В'), c(1, 'В'), ...['Т', 10, 'К', 'Д', 9, 8, 7].map((r) => c(t, r))].filter((x, i, a) => a.indexOf(x) === i);
  for (let t = 0; t < 4; t++) { // the whole ladder of trumps, whichever suit leads; every one of them beats every plain ace
    const o = order(t); assert.equal(o.length, t === 3 ? 12 : 13); for (let i = 0; i < o.length; i++) { assert(K.isTrump(st(t), o[i])); for (let j = i + 1; j < o.length; j++) { assert.equal(take(t, o[j], o[i]), 1); assert.equal(take(t, o[i], o[j]), 0); } for (let q = 0; q < 4; q++) if (q !== t) assert.equal(take(t, c(q, 'Т'), o[i]), 1); }
    for (let q = 0; q < 4; q++) if (q !== t) { const p = ['Т', 10, 'К', 'Д', 9, 8, 7, 6].map((r) => c(q, r)).filter((x) => x !== c(3, 7)); for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) { assert.equal(take(t, p[j], p[i]), 1); assert.equal(take(t, p[i], p[j]), 0); } }
  }
  // the player's example: an ace of hearts, 8 of hearts, the partner has no hearts and gives a plain 10 of spades, 6 of hearts
  assert.equal(take(1, c(2, 'Т'), c(2, 8), c(3, 10), c(2, 6)), 0);
  const ex = { ...K.create({ level: 1, trump: 0, goal: 0 }, makeRng(1)), trump: 1, turn: 2, trick: [{ p: 0, c: c(2, 'Т') }, { p: 1, c: c(2, 8) }], hands: [[], [], [c(3, 10), c(1, 8), c(0, 6), c(3, 9)], []] };
  assert.equal(K.legal(ex).length, 4, 'with no hearts any card may go, a trump is not forced'); assert.equal(K.policy(ex, makeRng(1)), c(3, 10), 'the partner gives points to the ace');
  // the same for every suit, trump and level: plain points first, else the trump ace, 10, king, queen; never the top trumps; nothing when they hold the trick
  for (let t = 0; t < 4; t++) for (let q = 0; q < 4; q++) if (q !== t) for (let level = 0; level < 4; level++) {
    const z = [0, 1, 2, 3].find((x) => x !== t && x !== q), low = z === 3 ? 6 : 8, go = (h, a = 'Т', b = 8) => K.choose({ ...ex, level, trump: t, trick: [{ p: 0, c: c(q, a) }, { p: 1, c: c(q, b) }], hands: [[c(q, 6)], [c(q, 9)], h, [c(q, 'К'), c(q, 10)]] }, makeRng(t * 9 + q), 20);
    assert.equal(go([c(z, 10), c(t, 'Т'), c(z, low)]), c(z, 10)); let h = [c(z, low), c(t, 8), c(t, 'Д'), c(t, 'К'), c(t, 10), c(t, 'Т'), c(0, 'В'), c(t, 6)]; for (const r of ['Т', 10, 'К', 'Д']) { assert.equal(go(h), c(t, r)); h = h.filter((x) => x !== c(t, r)); }
    assert.equal(K.feed({ ...ex, trump: t, trick: [{ p: 0, c: c(q, 'К') }, { p: 1, c: c(q, 'Т') }], hands: [[], [], [c(t, 'Т')], []] }), -1);
  }
  // hearts led with the ace, clubs are trumps; the partner has no hearts
  for (let level = 0; level < 4; level++) for (let i = 0; i < 6; i++) {
    const go = (h, opp, more = {}) => K.choose({ ...ex, level, trump: 0, played: [], voids: [0, 0, 0, 0], trick: [{ p: 0, c: c(2, 'Т') }, { p: 1, c: opp }], hands: [[c(1, 6), c(1, 7)].slice(0, h.length - 1), [c(1, 8), c(1, 'К')].slice(0, h.length - 1), h, [c(1, 'Т'), c(2, 'К'), c(2, 7), c(2, 9)].slice(0, h.length)], ...more }, makeRng(i), 20);
    assert.equal(go([c(0, 'К'), c(0, 'В'), c(3, 10)], c(0, 8)), c(0, 'К'), 'the opponent trumped: beat it, with points');
    assert.equal(go([c(0, 9), c(0, 7), c(3, 10)], c(0, 8)), c(0, 9)); assert.equal(go([c(1, 'В'), c(0, 7), c(3, 10)], c(0, 'Т')), c(1, 'В'), 'a jack over the trump ace');
    assert.equal(go([c(0, 6), c(0, 7), c(3, 10)], c(3, 'В')), c(0, 6)); assert.equal(go([c(3, 7), c(0, 7), c(3, 10)], c(0, 6)), c(3, 7));
    assert(![c(3, 10)].includes(go([c(0, 7), c(3, 10), c(3, 6)], c(0, 8))), 'cannot beat it: no gift of points');
    const later = { voids: [0, 0, 0, 1 << 2] }; assert.equal(go([c(0, 'Т'), c(3, 10), c(1, 9)], c(2, 8), later), c(0, 'Т'), 'the last one is out of hearts: guard the ace'); assert.equal(go([c(0, 'Т'), c(3, 10), c(1, 9)], c(2, 8)), c(3, 10), 'a first round: add points');
  }
  // the opponents help each other in just the same way: the same table seen from every seat gives the same card
  for (let turn = 0; turn < 4; turn++) for (let level = 0; level < 4; level++) {
    const at = (k) => (turn + 2 + k) % 4, go = (h, opp, out) => { const hands = [], voids = [0, 0, 0, 0]; hands[at(0)] = [c(1, 6), c(1, 7)]; hands[at(1)] = [c(1, 8), c(1, 'К')]; hands[at(2)] = h; hands[at(3)] = [c(1, 'Т'), c(2, 'К'), c(2, 7)]; if (out) voids[at(3)] = 1 << 2; return K.choose({ ...ex, level, trump: 0, turn, played: [], voids, trick: [{ p: at(0), c: c(2, 'Т') }, { p: at(1), c: opp }], hands }, makeRng(turn), 20); };
    assert.equal(go([c(0, 'К'), c(0, 'В'), c(3, 10)], c(0, 8)), c(0, 'К')); assert.equal(go([c(0, 'Т'), c(3, 10), c(1, 9)], c(2, 8)), c(3, 10)); assert.equal(go([c(0, 10), c(0, 'В'), c(1, 9)], c(2, 8)), c(0, 10)); assert.equal(go([c(0, 'Т'), c(3, 10), c(1, 9)], c(2, 8), true), c(0, 'Т'));
  }
  // enough points on the table: the jacks, the trump six and the seven of spades are spent; with few points they are kept
  for (let turn = 0; turn < 4; turn++) for (let level = 1; level < 4; level++) {
    const at = (k) => (turn + 4 - k) % 4, go = (h, tr, more = {}) => { const n = tr.length, hands = [[], [], [], []], pool = [c(1, 6), c(1, 7), c(1, 8), c(1, 9), c(1, 10), c(1, 'Д'), c(1, 'К'), c(1, 'Т')], voids = [0, 0, 0, 0]; for (let q = 1; q < 4; q++) for (let k = 0; k < h.length - (q <= n ? 1 : 0); k++) hands[at(q)].push(pool.pop()); hands[turn] = h; if (more.out) voids[at(3 - 0) === turn ? 0 : (turn + 1) % 4] = 1 << 2; return K.choose({ ...ex, level, trump: 0, turn, played: tr.slice(), voids, trick: tr.map((x, k) => ({ p: at(n - k), c: x })), hands }, makeRng(turn), 20); };
    for (const top of [c(1, 'В'), c(0, 6), c(3, 7)]) {
      assert.equal(go([top, c(3, 6), c(3, 8)], [c(2, 'Т'), c(2, 6), c(2, 10)]), top, 'last, 21 points with the opponents');
      assert.equal(go([top, c(3, 6), c(3, 8)], [c(2, 'Т'), c(0, 'Т')]), top, 'our ace was trumped');
      assert.equal(go([top, c(3, 6), c(3, 8)], [c(2, 'Т'), c(2, 6)], { out: 1 }), top, 'guard our ace'); assert.equal(go([top, c(3, 6), c(3, 8)], [c(2, 10), c(2, 6)]), top, 'our ten can be beaten by the ace');
      assert.notEqual(K.policy({ ...ex, level, trump: 0, turn, played: [], voids: [0, 0, 0, 0], trick: [{ p: at(3), c: c(2, 6) }, { p: at(2), c: c(2, 8) }, { p: at(1), c: c(2, 7) }], hands: Array(4).fill([top, c(3, 6)]) }, makeRng(1)), top, 'no points: keep it');
    }
    assert.equal(go([c(0, 'В'), c(0, 9), c(0, 10)], [c(0, 'Т'), c(0, 7), c(1, 10)]), c(0, 'В'), 'following trumps, last, 21 points');
  }
  // the opponent holds the trick and there is nothing to beat it with: the fewest points go, at every level and seat
  for (let turn = 0; turn < 4; turn++) for (let level = 0; level < 4; level++) for (let i = 0; i < 5; i++) {
    const go = (h, a, b) => K.choose({ ...ex, level, trump: 0, turn, played: [], voids: [0, 0, 0, 0], trick: [{ p: (turn + 2) % 4, c: a }, { p: (turn + 3) % 4, c: b }], hands: [0, 1, 2, 3].map((q) => (q === turn ? h : [c(1, 6), c(1, 7), c(1, 8)].slice(0, h.length - (q === (turn + 1) % 4 ? 0 : 1)))) }, makeRng(i), 20);
    assert.equal(go([c(3, 10), c(3, 'Д'), c(3, 8)], c(2, 'Т'), c(0, 'В')), c(3, 8)); assert.equal(go([c(3, 10), c(3, 'Д'), c(3, 'К')], c(2, 'Т'), c(0, 'В')), c(3, 'Д'), 'only points: the fewest');
    assert.equal(go([c(1, 'В'), c(3, 'К')], c(2, 'Т'), c(0, 'В')), c(3, 'К'), 'a jack is kept'); assert.equal(go([c(2, 10), c(2, 6), c(3, 9)], c(2, 9), c(2, 'Т')), c(2, 6), 'the same when following suit');
  }
  // a small trump or a plain queen? It depends on whether that trump can still take something. Clubs are trumps, a jack holds the trick
  { const high = [c(3, 7), c(0, 6), c(3, 'В'), c(2, 'В'), c(1, 'В'), c(0, 'Т'), c(0, 'К'), c(0, 'Д'), c(0, 10)], tr = [{ p: 0, c: c(2, 'Т') }, { p: 1, c: c(0, 'В') }];
    const go = (level, played, h, rest) => K.choose({ ...ex, level, trump: 0, turn: 2, trick: tr.slice(), played: [...played, c(2, 'Т'), c(0, 'В')], voids: [0, 0, 0, 0], hands: [rest[0], rest[1], h, rest[2]] }, makeRng(5), 60);
    for (let level = 0; level < 4; level++) assert.equal(go(level, high, [c(0, 9), c(3, 'Д')], [[c(1, 10)], [c(1, 'Т')], [c(1, 7), c(1, 8)]]), c(3, 'Д'), 'the trump 9 is the top one now: keep it, 21 points to come');
    assert.equal(go(1, [], [c(0, 7), c(3, 'Д')], [[c(0, 'Т')], [c(0, 'К')], [c(0, 10), c(0, 'Д')]]), c(0, 7), 'all the high trumps are out there: the small one goes'); }
  // the trump six is not thrown away while a jack does the same job. Clubs are trumps; every seat and level
  for (let turn = 0; turn < 4; turn++) for (let level = 0; level < 4; level++) for (let i = 0; i < 6; i++) {
    const go = (h, tr) => K.choose({ ...ex, level, trump: 0, turn, played: tr.slice(), voids: [0, 0, 0, 0], trick: tr.map((x, k) => ({ p: (turn + 4 - tr.length + k) % 4, c: x })), hands: [1, 2, 3, 4].map((q, k) => (k === turn ? h : [c(1, 6), c(1, 7), c(1, 8)].slice(0, h.length))) }, makeRng(i + 1), 20), six = c(0, 6), jack = c(1, 'В');
    assert.equal(go([six, jack], [c(3, 7)]), jack, 'the seven of spades cannot be beaten'); assert.equal(go([six, jack, c(0, 7)], [c(0, 9), c(3, 7)]) === six, false);
    assert.equal(go([six, jack], [c(2, 'Т'), c(2, 6), c(2, 10)]), jack, 'last: a jack is enough'); assert.equal(go([six, jack], [c(0, 9), c(0, 'Т'), c(0, 8)]), jack, 'the partner has it already');
    assert.equal(go([six, jack], [c(0, 7), c(0, 8)]), jack, 'few points: a jack will do'); assert.equal(go([six, jack], [c(2, 'Т'), c(0, 10), c(3, 'В')]), six, 'only the six beats that jack: 23 points');
  }
  // the seven of spades: every seat and level. Clubs are trumps
  for (let turn = 0; turn < 4; turn++) for (let level = 0; level < 4; level++) for (let i = 0; i < 6; i++) {
    const S7 = c(3, 7), go = (h, tr) => K.choose({ ...ex, level, trump: 0, turn, played: tr.slice(), voids: [0, 0, 0, 0], trick: tr.map((x, k) => ({ p: (turn + 4 - tr.length + k) % 4, c: x })), hands: (() => { const pool = [c(3, 6), c(3, 8), c(3, 9), c(3, 10), c(2, 6), c(2, 7), c(2, 'Д'), c(2, 'К'), c(1, 'Д'), c(1, 'К'), c(1, 7), c(0, 7)]; return [0, 1, 2, 3].map((k) => (k === turn ? h : pool.splice(0, h.length - ((turn + 4 - k) % 4 <= tr.length ? 1 : 0)))); })() }, makeRng(i + 1), 20);
    assert.equal(go([c(0, 'К'), c(0, 8), c(0, 6)], [S7, c(0, 9)]), c(0, 'К'), 'the partner led it: points, though following with trumps'); assert.equal(go([c(2, 10), c(2, 8), c(1, 'В')], [c(3, 'Т'), S7, c(3, 8)].slice(0, 2)) === c(2, 10), false, 'an opponent has it: no points');
    assert.notEqual(go([S7, c(2, 8), c(2, 9)], [c(1, 'Т'), c(0, 'В'), c(1, 8)]), S7, 'last, and the partner has the trick'); assert.equal(go([S7, c(0, 8), c(2, 9)], [c(1, 'Т'), c(1, 10), c(1, 8)]) === S7, false);
    assert.notEqual(go([S7, c(0, 8), c(2, 9)], [c(1, 9), c(1, 6)]), S7, 'nothing on the table: it waits'); assert.notEqual(go([S7, c(0, 8), c(2, 9), c(2, 8)], []), S7, 'not led early');
    assert.equal(go([S7, c(2, 8), c(2, 9)], [c(1, 'Т'), c(1, 10), c(0, 6)]), S7, '21 points under the trump six: it takes them');
  }
  // a lead of the seven of spades asks for trumps
  const lead = (h) => K.legal({ trump: 1, turn: 1, trick: [{ p: 0, c: c(3, 7) }], hands: [[], h] }); assert.deepEqual(lead([c(1, 8), c(3, 'К'), c(0, 'В'), c(2, 6)]), [c(1, 8), c(0, 'В')]); assert.equal(lead([c(3, 'К'), c(2, 6)]).length, 2);
  assert.deepEqual(K.legal({ trump: 1, turn: 1, trick: [{ p: 0, c: c(3, 'Т') }], hands: [[], [c(3, 7), c(3, 6), c(1, 9)]] }), [c(3, 6)], 'on a plain spade the seven of spades is not asked for');
  for (let trump = 0; trump < 2; trump++) for (let goal = 0; goal < 2; goal++) for (let level = 0; level < 4; level++) for (let i = 0; i < (level < 2 ? 40 : 1); i++) {
    const rng = makeRng(i + level * 100), s = K.create({ level, trump, goal }, rng); let deals = 0;
    for (;;) { assert.equal(new Set(s.hands.flat()).size, 36); while (!K.over(s)) { const m = K.choose(s, rng, 5); assert(K.legal(s).includes(m)); if (K.play(s, m)) K.sweep(s); } assert.equal(s.pts[0] + s.pts[1], 120); assert.equal(s.taken[0] + s.taken[1], 9); K.settle(s); if (K.done(s)) break; assert(++deals < 200); K.deal(s, rng); }
  }
  console.log('kozel: house rules and whole games ok');
}
