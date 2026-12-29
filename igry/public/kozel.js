// «Козёл»: 36 cards, two against two (seats 0 and 2 against 1 and 3). House rules: the seven of spades beats everything,
// then the six of trumps, the four jacks, then the trump suit; all of these are trumps. In a suit: ace, 10, king, queen, 9, 8, 7, 6.
// A card is suit * 13 + rank, suits ♣0 ♦1 ♥2 ♠3; rank 4 is a six, 5 a seven, 9 a jack, 12 an ace.
(function (root) {
  const suit = (c) => (c / 13) | 0, rank = (c) => c % 13, side = (p) => p % 2;
  const PTS = { 8: 10, 9: 2, 10: 3, 11: 4, 12: 11 }, pts = (c) => PTS[rank(c)] || 0, JACK = [3, 0, 1, 2]; // ♣ ♠ ♥ ♦, high to low
  const ORD = { 4: 0, 5: 1, 6: 2, 7: 3, 10: 4, 11: 5, 8: 6, 12: 7 }, SEVEN = 44;
  const top6 = (s, c) => rank(c) === 4 && suit(c) === s.trump, isTrump = (s, c) => c === SEVEN || suit(c) === s.trump || rank(c) === 9, group = (s, c) => (isTrump(s, c) ? 4 : suit(c));
  function power(s, c, led) { // the greatest power takes the trick; a plain card of another suit never does
    if (c === SEVEN) return 110;
    if (top6(s, c)) return 100;
    if (rank(c) === 9) return 90 + JACK[suit(c)];
    return (suit(c) === s.trump ? 40 : group(s, c) === led ? 10 : -20) + ORD[rank(c)];
  }
  const winner = (s, t = s.trick) => { const led = group(s, t[0].c); return t.reduce((w, x) => (power(s, x.c, led) > power(s, w.c, led) ? x : w)); };
  function create(o, rng) { return deal({ level: o.level, fixed: o.trump, goal: [12, 6][o.goal], fine: [0, 0], n: 0, first: (rng() * 4) | 0, carry: 1 }, rng); }
  function deal(s, rng) {
    const d = []; for (let q = 0; q < 4; q++) for (let r = 4; r < 13; r++) d.push(q * 13 + r); shuffle(d, rng);
    s.n++; s.first = (s.first + 1) % 4; s.trump = s.fixed === 1 ? 0 : (rng() * 4) | 0;
    return Object.assign(s, { hands: [0, 1, 2, 3].map((p) => d.slice(p * 9, p * 9 + 9)), turn: s.first, trick: [], pts: [0, 0], taken: [0, 0], played: [], voids: [0, 0, 0, 0], res: null });
  }
  function legal(s) { const h = s.hands[s.turn]; if (!s.trick.length) return h.slice(); const g = group(s, s.trick[0].c), f = h.filter((c) => group(s, c) === g); return f.length ? f : h.slice(); }
  function play(s, c) { // true when the trick is full: call sweep
    const p = s.turn, h = s.hands[p]; h.splice(h.indexOf(c), 1); if (s.trick.length) { const g = group(s, s.trick[0].c); if (group(s, c) !== g) s.voids[p] |= 1 << g; }
    s.trick.push({ p, c }); s.played.push(c); s.turn = (p + 1) % 4; return s.trick.length === 4;
  }
  function sweep(s) { const w = winner(s).p, v = s.trick.reduce((a, t) => a + pts(t.c), 0); s.pts[side(w)] += v; s.taken[side(w)]++; s.trick = []; s.turn = w; return { w, v }; }
  const over = (s) => !s.trick.length && !s.hands[0].length;
  function settle(s) { // fines: 2, or 4 for under 31; 60 to 60 costs nobody, but the next deal counts double
    if (s.pts[0] === s.pts[1]) { s.res = { lost: -1, fine: 0 }; s.carry *= 2; return s.res; }
    const l = s.pts[0] < s.pts[1] ? 0 : 1, fine = (s.pts[l] < 31 ? 4 : 2) * s.carry; s.fine[l] += fine; s.carry = 1; return (s.res = { lost: l, fine });
  }
  const done = (s) => Math.max(...s.fine) >= s.goal;
  // ---- the opponents
  const keep = (s, c) => (c === SEVEN ? 36 : top6(s, c) ? 30 : rank(c) === 9 ? 18 + JACK[suit(c)] : pts(c) * 1.4 + (isTrump(s, c) ? 5 : 0) + ORD[rank(c)] * 0.1); // what it hurts to throw away
  const least = (a, f) => a.reduce((x, y) => (f(y) < f(x) ? y : x));
  function wise(s) { // the legal cards without a wasted top one: the seven of spades, the trump six or a higher jack stays in the hand when a lower one does the same job
    const L = legal(s), p = s.turn, t = s.trick, led = t.length ? group(s, t[0].c) : 4, P = (c) => power(s, c, led), top = L.filter((c) => P(c) >= 90); if (!top.length || L.length < 2) return L;
    const w = t.length ? winner(s) : null, v = w ? P(w.c) : -99, ours = w && side(w.p) === side(p), foe = [1, 2, 3].slice(0, 3 - t.length).some((k) => side(p + k) !== side(p)), pot = t.reduce((a, x) => a + pts(x.c), 0), out = [], left = s.hands[p].length;
    for (let q = 0; q < 4; q++) for (let k = 4; k < 13; k++) { const x = q * 13 + k; if (isTrump(s, x) && P(x) >= 90 && !s.played.includes(x) && !s.hands[p].includes(x)) out.push(P(x)); }
    const spare = (h) => { // the two highest against any other card
      const rest = L.filter((c) => P(c) < P(h)), blank = rest.some((c) => P(c) < 90 && !pts(c)); if (P(h) < 100 || !rest.length) return false;
      if (P(h) < v) return blank || (ours && rest.some((c) => P(c) < 90)); // it cannot win
      if (!foe && (ours || rest.some((c) => P(c) > v))) return true; // the trick is ours without it
      return h === SEVEN && (w ? pot < 8 && left > 2 && blank : left > 3); // the seven of spades waits for points
    };
    const keepers = L.filter((h) => !spare(h)), high = keepers.filter((c) => P(c) >= 90);
    return keepers.filter((h) => P(h) < 90 || !high.some((j) => P(j) < P(h) && (P(h) < v || (!foe && (ours || P(j) > v)) || (P(j) > v && (!out.some((x) => x > P(j) && x < P(h)) || (P(h) >= 100 && P(j) < 100 && pot < 15))))));
  }
  function risky(s) { // may an opponent who is still to play be out of the led suit and have a trump? The first round of a suit is taken as safe
    const led = group(s, s.trick[0].c), p = s.turn; let left = 0;
    for (let q = 0; q < 4; q++) for (let r = 4; r < 13; r++) { const c = q * 13 + r; if (group(s, c) === led && !s.played.includes(c) && !s.hands[p].includes(c)) left++; }
    for (let k = s.trick.length + 1; k < 4; k++) { const q = (s.trick[0].p + k) % 4; if (side(q) !== side(p) && !(s.voids[q] >> 4 & 1) && ((s.voids[q] >> led & 1) || left < 3)) return true; }
    return false;
  }
  function feed(s) { // our side holds the trick: add points to it. Plain cards first; with none, the trump ace, 10, king or queen
    if (!s.trick.length) return -1; const led = group(s, s.trick[0].c), w = winner(s), v = power(s, w.c, led);
    if (side(w.p) !== side(s.turn) || !(s.trick.length === 3 || v >= 90 || v === 40 + ORD[12] || (v === 10 + ORD[12] && !risky(s)))) return -1;
    const rich = legal(s).filter((c) => pts(c) && power(s, c, led) < 90), plain = rich.filter((c) => !isTrump(s, c)), from = plain.length ? plain : rich;
    return from.length ? least(from, (c) => -pts(c)) : -1;
  }
  function dumps(s) { // the opponents hold the trick and nothing beats it: the card with the fewest points; and, when that one is a trump, the cheapest plain card to give in its place
    if (!s.trick.length) return null; const led = group(s, s.trick[0].c), w = winner(s), v = power(s, w.c, led), L = wise(s); if (side(w.p) === side(s.turn) || L.some((c) => power(s, c, led) > v)) return null;
    const low = L.filter((c) => power(s, c, led) < 90), by = (a) => least(a, (c) => pts(c) * 100 + keep(s, c)), a = by(low.length ? low : L), plain = low.filter((c) => !isTrump(s, c)); return isTrump(s, a) && plain.length ? [a, by(plain)] : [a];
  }
  function trumpWorth(s, c) { // the points a small trump may still bring: more as the higher trumps go out
    let higher = 0; for (let x = 0; x < 52; x++) if (rank(x) > 3 && isTrump(s, x) && power(s, x, 4) > power(s, c, 4) && !s.played.includes(x) && !s.hands[s.turn].includes(x)) higher++;
    const foes = [(s.turn + 1) % 4, (s.turn + 3) % 4]; return foes.every((q) => s.voids[q] >> 4 & 1) ? 9 : 1 + 8 / (1 + higher / 2);
  }
  function help(s) { // what every level does for its side when there are points on the table, or -1. Then even a jack, the trump six and the seven of spades are worth spending
    const L = wise(s); if (!s.trick.length) return -1;
    const led = group(s, s.trick[0].c), out = group(s, L[0]) !== led, w = winner(s), v = power(s, w.c, led), ours = side(w.p) === side(s.turn), last = s.trick.length === 3, P = (c) => power(s, c, led);
    if (out || v === 110 || (v === 100 && (s.played.includes(SEVEN) || s.hands[s.turn].includes(SEVEN)))) { const f = feed(s); if (f >= 0) return f; } // nothing beats our card: points to it even when following with trumps
    const pot = s.trick.reduce((a, t) => a + pts(t.c), 0), up = L.filter((c) => P(c) > v), rich = up.filter((c) => P(c) < 90 && pts(c)), cheap = () => (rich.length ? least(rich, (c) => -pts(c)) : least(up, P));
    const d = dumps(s); if (d) return d.length > 1 && pts(d[1]) < trumpWorth(s, d[0]) ? d[1] : d[0];
    if (!up.length || pot < 8 || (!out && !(last && !ours && pot >= 10))) return -1;
    if (last) return ours ? -1 : cheap();
    const danger = risky(s), strong = up.filter((c) => P(c) >= 40 + ORD[12]);
    if (ours) { // guard our own card only if it can really be beaten
      if (v >= 40) return -1; let over = false; for (let r = 4; r < 13; r++) { const x = led * 13 + r; if (group(s, x) === led && P(x) > v && !s.played.includes(x)) over = true; }
      if (!danger && !over) return -1;
    }
    return danger ? (strong.length ? least(strong, P) : ours ? -1 : least(up, (c) => -P(c))) : cheap();
  }
  function policy(s, rng) {
    const L = wise(s), p = s.turn; if (L.length === 1) return L[0];
    if (!s.trick.length) {
      const h = s.hands[p], gone = (c) => s.played.includes(c) || h.includes(c), boss = L.filter((c) => { const g = group(s, c), v = power(s, c, g); for (let q = 0; q < 4; q++) for (let r = 4; r < 13; r++) { const x = q * 13 + r; if (!gone(x) && power(s, x, g) > v && group(s, x) === g) return false; } return true; });
      const good = boss.filter((c) => pts(c) > 9); if (good.length) return good[0];
      return least(L, (c) => keep(s, c) + rng());
    }
    const led = group(s, s.trick[0].c), w = winner(s), v = power(s, w.c, led), ours = side(w.p) === side(p), lastOne = s.trick.length === 3, pot = s.trick.reduce((a, t) => a + pts(t.c), 0);
    let f = feed(s); if (f < 0) f = help(s); if (f >= 0) return f;
    const up = L.filter((c) => power(s, c, led) > v);
    if (up.length && !ours) { if (lastOne) { const c = least(up, (x) => keep(s, x) - pts(x) * 2.4); if (pot + pts(c) > 3 || keep(s, c) < 6) return c; } else { const c = least(up, (x) => keep(s, x) - power(s, x, led) * 0.12); if (pot >= 8 || keep(s, c) < 10) return c; } }
    return least(L, (c) => keep(s, c));
  }
  const clone = (s, hands) => ({ ...s, hands: hands.map((h) => h.slice()), trick: s.trick.slice(), pts: s.pts.slice(), taken: s.taken.slice(), voids: s.voids.slice(), played: s.played.slice() });
  function guess(s, p, rng) { // hidden hands that fit who has shown to be out of a suit
    const hid = s.hands.flatMap((h, q) => (q === p ? [] : h)); let best = null, bad = 99;
    const can = (q, c) => !(s.voids[q] >> group(s, c) & 1);
    for (let k = 0; k < 12 && bad; k++) {
      const out = s.hands.map((h, q) => (q === p ? h : [])), need = s.hands.map((h, q) => (q === p ? 0 : h.length)); let b = 0;
      const free = (c) => [0, 1, 2, 3].filter((q) => q !== p && can(q, c)).length;
      for (const c of shuffle(hid.slice(), rng).sort((x, y) => free(x) - free(y))) { let o = [0, 1, 2, 3].filter((q) => need[q] && can(q, c)); if (!o.length) { b++; o = [0, 1, 2, 3].filter((q) => need[q]); } let z = rng() * o.reduce((a, q) => a + need[q], 0), q = o[0]; for (q of o) if ((z -= need[q]) <= 0) break; out[q].push(c); need[q]--; }
      if (b < bad) { bad = b; best = out; }
    }
    return best;
  }
  function choose(s, rng, ms = tune.ai_think) {
    let L = wise(s); const p = s.turn, d = dumps(s), weigh = d && d.length > 1 && s.level > 1; if (L.length === 1) return L[0];
    if (weigh) L = d; else { const f = help(s); if (f >= 0) return f; } // «Мастер» and «Гуру» play both ways out in their heads
    if (s.level === 0 && rng() < 0.55) return L[(rng() * L.length) | 0];
    const pref = policy(s, rng); if (s.level < 2) return pref;
    const sc = L.map(() => 0), t0 = Date.now(), most = s.level === 3 ? 200 : weigh ? 40 : 8; let k = 0;
    for (; k < most && (k < 4 || Date.now() - t0 < ms); k++) { const hs = guess(s, p, rng); L.forEach((c, i) => { const q = clone(s, hs); if (play(q, c)) sweep(q); while (!over(q)) if (play(q, policy(q, rng))) sweep(q); const a = q.pts[side(p)]; sc[i] += a + (a > 60 ? 25 : 0) + (a > 30 ? 12 : 0) + (a > 89 ? 12 : 0); }); }
    let b = 0; L.forEach((c, i) => { if (c === pref) sc[i] += 0.5 * k; if (sc[i] > sc[b]) b = i; }); return L[b];
  }
  root.Kozel = { create, deal, legal, play, sweep, over, settle, done, choose, policy, wise, feed, dumps, power, group, isTrump, winner, pts, suit, rank };
})(globalThis);
