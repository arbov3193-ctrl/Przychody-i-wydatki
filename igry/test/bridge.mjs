// node test/bridge.mjs — thousands of auctions and whole deals played by the computer
import '../public/config.js'; import '../public/bridge.js'; import assert from 'node:assert';
const B = Bridge, NM = ['♣', '♦', '♥', '♠', 'БК'], show = (b) => (b === 0 ? '–' : b === 36 ? 'X' : b === 37 ? 'XX' : B.lev(b) + NM[B.str(b)]);
const what = process.argv[2] || 'all';
if (what === 'all') {
  const k = (level, strain, dbl = 1) => ({ level, strain, dbl, decl: 0 });
  assert.equal(B.score(k(4, 3), 10, false).total, 420); assert.equal(B.score(k(4, 3), 10, true).total, 620); assert.equal(B.score(k(3, 4), 9, false).total, 400); assert.equal(B.score(k(2, 2), 8, false).total, 110);
  assert.equal(B.score(k(6, 4), 12, true).total, 1440); assert.equal(B.score(k(7, 3), 13, true).total, 2210); assert.equal(B.score(k(4, 2, 2), 10, false).total, 590); assert.equal(B.score(k(3, 4, 2), 6, true).total, -800); assert.equal(B.score(k(3, 4, 2), 5, false).total, -800); assert.equal(B.score(k(2, 1, 4), 9, false).total, 760); assert.equal(B.imps(-430), -10); assert.equal(B.imps(10), 0);
  console.log('scores ok');
}
if (what === 'all' || what === 'bid') for (let sys = 0; sys < 4; sys++) {
  let N = 1500, made = 0, played = 0, passed = 0, game = 0, should = 0, silly = 0, slam = 0, long = 0; const odd = [];
  for (let i = 0; i < N; i++) {
    const rng = makeRng(i * 13 + sys), h = B.deal(rng), a = { dealer: i % 4, calls: [], sys };
    while (!B.status(a).done) { const c = B.call(a, h[B.status(a).turn], 2, rng); assert(B.allowed(a, c.b)); a.calls.push(c.b); assert(a.calls.length < 60); }
    assert.equal(B.read(a).notes.length, a.calls.length); long = Math.max(long, a.calls.length);
    const k = B.status(a).contract, pts = h.map((x) => B.measure(x).hcp), ns = pts[0] + pts[2]; if (Math.abs(ns - 20) >= 7) should++;
    if (!k) { passed++; if (Math.abs(ns - 20) > 5 && odd.length < 6) odd.push(a.calls.map(show).join(' ') + ' pts ' + pts); continue; }
    const mine = k.decl % 2 ? 40 - ns : ns, isGame = B.score(k, k.level + 6, false).below / k.dbl >= 100, fit = k.strain < 4 ? B.measure(h[k.decl]).len[k.strain] + B.measure(h[(k.decl + 2) % 4]).len[k.strain] : 9;
    if (isGame && mine >= 27) game++; if (k.level > 5) slam++;
    if ((isGame && mine < 21 && k.level < 6) || fit < 6 || (k.level > 5 && mine < 30)) { silly++; if (odd.length < 10) odd.push(a.calls.map(show).join(' ') + ' pts ' + pts + ' fit ' + fit + ' d' + a.dealer); }
  }
  console.log(`system ${sys}: passed out ${passed}, games with 27+ ${game}/${should}, slams ${slam}, silly ${silly}/${N}, longest ${long}`); if (what === 'bid') console.log(odd.join('\n'));
}
if (what === 'all' || what === 'play') { let t = Date.now(), n = 0, made = 0; for (let i = 0; i < 150; i++) { const rng = makeRng(i + 99), r = B.table(B.deal(rng), i % 4, i % 4, [false, false], rng); if (r.k) { n++; if (r.tricks >= r.k.level + 6) made++; } } console.log(`whole deals: contracts made ${made}/${n}, ${((Date.now() - t) / 150).toFixed(1)} ms each`); }
if (what === 'levels') { // the same deals and contracts, the defence and declarer at two levels, swapped
  const [hi, lo, N, ms = 40, from = 0] = process.argv.slice(3).map(Number); let d = 0, used = 0; const t0 = Date.now();
  for (let i = from; i < from + N; i++) { const rng = makeRng(i * 5 + 1), h = B.deal(rng), a = { dealer: i % 4, calls: [], sys: 1 }; while (!B.status(a).done) a.calls.push(B.call(a, h[B.status(a).turn], 2, rng).b); const k = B.status(a).contract; if (!k) continue; const info = B.read(a).I;
    const run = (dl, df) => { const g = B.start(h, k); while (!B.over(g)) if (B.play(g, B.choose(g, B.side(g.turn) === B.side(k.decl) ? dl : df, rng, info, ms)) >= 0) B.sweep(g); return g.won[B.side(k.decl)]; };
    d += run(hi, lo) - run(lo, hi); used++; }
  console.log(`bridge play ${hi} v ${lo}: ${(d / used / 2).toFixed(2)} tricks better a deal (${used} deals, ${Date.now() - t0} ms)`);
}
