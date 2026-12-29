// «Бридж»: the auction in four systems, the play, the scores. Seats: 0 South (the player), 1 West, 2 North, 3 East.
// A card is suit * 13 + rank, suits ♣0 ♦1 ♥2 ♠3. A call: 0 pass, 1..35 bids (level, then ♣♦♥♠NT), 36 double, 37 redouble.
(function (root) {
  const PASS = 0, X = 36, XX = 37, S4 = [3, 2, 1, 0];
  const suit = (c) => (c / 13) | 0, rank = (c) => c % 13, bid = (l, s) => (l - 1) * 5 + s + 1, lev = (b) => ((b - 1) / 5 | 0) + 1, str = (b) => (b - 1) % 5, side = (p) => p % 2;
  const NAMES = ['треф', 'бубен', 'червей', 'пик', 'без козыря'];
  const SYS = [{ nt: [12, 14], major: 4, club: 'nat' }, { nt: [15, 17], major: 5, club: 'nat' }, { nt: [15, 17], major: 5, club: 'pol' }, { nt: [13, 15], major: 5, club: 'pre' }];

  function measure(h) {
    const len = [0, 0, 0, 0]; let hcp = 0; for (const c of h) { len[suit(c)]++; hcp += Math.max(0, rank(c) - 8); }
    const shape = len.slice().sort((a, b) => b - a), bal = shape[3] >= 2 && shape[0] <= 5 && shape[1] <= 4;
    return { hcp, len, bal, single: shape[3] < 2, pts: hcp + (bal ? 0 : len.reduce((a, l) => a + Math.max(0, l - 5), 0)), stop: [0, 1, 2, 3].map((s) => { const r = h.filter((c) => suit(c) === s).map(rank); return r.includes(12) || (r.includes(11) && r.length > 1) || (r.includes(10) && r.length > 2) || (r.includes(9) && r.length > 3); }) };
  }
  // ---- the auction
  const last = (calls) => { let b = 0, i = -1; calls.forEach((c, k) => { if (c > 0 && c < X) { b = c; i = k; } }); return { b, i }; };
  function status(a) {
    const n = a.calls.length, L = last(a.calls), tail = a.calls.slice(L.i + 1), dbl = tail.includes(XX) ? 4 : tail.includes(X) ? 2 : 1;
    let passes = 0; for (let k = n - 1; k >= 0 && a.calls[k] === PASS; k--) passes++;
    const done = L.b ? passes >= 3 : passes >= 4, turn = (a.dealer + n) % 4, by = L.b ? (a.dealer + L.i) % 4 : -1;
    let contract = null;
    if (done && L.b) { const s = str(L.b); let decl = by; for (let k = 0; k < n; k++) { const p = (a.dealer + k) % 4, c = a.calls[k]; if (c > 0 && c < X && str(c) === s && side(p) === side(by)) { decl = p; break; } } contract = { level: lev(L.b), strain: s, dbl, decl }; }
    return { done, turn, top: L.b, by, dbl, contract };
  }
  function allowed(a, c) {
    const t = status(a); if (t.done) return false;
    if (c === PASS) return true;
    if (c === X) return t.top > 0 && t.dbl === 1 && side(t.by) !== side(t.turn);
    if (c === XX) return t.top > 0 && t.dbl === 2 && side(t.by) === side(t.turn);
    return c > t.top && c < X;
  }
  const blank = () => ({ lo: 0, hi: 37, len: [0, 0, 0, 0], max: [13, 13, 13, 13] });
  const at = (s, a, b = 13) => { const l = [null, null, null, null]; l[s] = [a, b]; return l; };
  // A rule: b the call, p points [lo, hi], l lengths, bal, t what it tells, f forcing, x a private extra test
  function openings(sys, seat) {
    const o = [], M = sys.major, R = (b, p, l, t, e) => o.push({ b, p, l: l || [], t, ...e });
    const longest = (s) => (h) => h.len[s] >= Math.max(...h.len.filter((_, i) => i !== s));
    if (sys.club === 'nat') R(bid(2, 0), [22, 37], 0, 'очень сильная рука, 22+ очка', { f: 1, conv: 1 });
    if (sys.club === 'pre') R(bid(1, 0), [16, 37], 0, 'сильная рука, 16+ очков', { f: 1, conv: 1 });
    if (sys.club === 'pol') R(bid(1, 0), [18, 37], 0, 'польская трефа: 12–14 ровно, 15+ с трефами или 18+', { f: 1, conv: 1, x: (h) => !(h.bal && h.hcp >= 20 && h.hcp <= 21) });
    R(bid(1, 4), sys.nt, 0, `ровная рука, ${sys.nt[0]}–${sys.nt[1]} очков`, { bal: 1 });
    if (sys.club !== 'pre') R(bid(2, 4), [20, 21], 0, 'ровная рука, 20–21 очко', { bal: 1 });
    const top = sys.club === 'nat' ? 21 : sys.club === 'pol' ? 17 : 15;
    if (sys.club === 'pol') R(bid(1, 0), [12, 14], 0, 'польская трефа: 12–14 ровно, 15+ с трефами или 18+', { f: 1, conv: 1, bal: 1, x: (h) => h.len[2] < 5 && h.len[3] < 5 });
    R(bid(1, 3), [12, top], at(3, M), `от ${M} пик, 12+ очков`, { x: longest(3) });
    R(bid(1, 2), [12, top], at(2, M), `от ${M} червей, 12+ очков`, { x: longest(2) });
    if (sys.club === 'pol') R(bid(1, 0), [15, 17], 0, 'польская трефа: 12–14 ровно, 15+ с трефами или 18+', { f: 1, conv: 1, x: (h) => h.len[0] >= 5 && h.len[0] >= h.len[1] });
    if (sys.club !== 'nat') R(bid(2, 0), [11, sys.club === 'pre' ? 15 : 14], at(0, 5), 'от пяти треф, 11–15 очков', { x: longest(0) });
    if (sys.club === 'pre') R(bid(1, 1), [11, 15], at(1, 1), '11–15 очков без пятёрки в старших');
    else { R(bid(1, 1), [12, top], at(1, sys.club === 'pol' ? 4 : 3), 'бубны, 12+ очков', { x: (h) => h.len[1] >= 4 ? h.len[1] >= h.len[0] || sys.club === 'pol' : h.len[0] < 3 || sys.club === 'pol' }); R(bid(1, 0), [12, top], at(0, 3), 'трефы, 12+ очков'); }
    for (const s of S4) if (s) R(bid(2, s), [6, 10], at(s, 6, 6), 'слабая рука, шесть карт в масти', { x: () => seat < 3 });
    for (const s of S4) R(bid(3, s), [5, 10], at(s, 7), 'слабая рука, семь карт в масти');
    R(PASS, [0, 12], 0, 'меньше 12 очков');
    return o;
  }
  function responses(c, P, conv, top) { // the partner opened c, this is our first call
    const o = [], R = (b, p, l, t, e) => o.push({ b, p, l: l || [], t, ...e }), s = str(c), l = lev(c);
    const long = (k) => (h) => h.len[k] >= Math.max(...h.len);
    if (conv && l === 1) { // a strong or many-sided club
      const gf = P.lo >= 16, neg = 7;
      R(bid(1, 1), [0, neg], 0, `слабая рука, до ${neg} очков`, { conv: 1 });
      for (const k of [3, 2]) R(bid(1, k), [8, 37], at(k, gf ? 5 : 4), `${gf ? 'пять' : 'четыре'} карты в масти, 8+ очков`, { f: 1, x: long(k) });
      for (const k of [3, 2]) if (!gf) R(bid(1, k), [8, 37], at(k, 4), 'четыре карты в масти, 8+ очков', { f: 1 });
      R(bid(1, 4), [8, 10], 0, '8–10 очков, без старшей масти'); R(bid(2, 4), [11, 13], 0, '11–13 очков, ровная рука', { f: 1 });
      for (const k of [1, 0]) R(bid(2, k), [11, 37], at(k, 5), 'пять карт, 11+ очков', { f: 1 });
      R(bid(3, 4), [14, 37], 0, '14+ очков, ровная рука'); return o;
    }
    if (conv) { R(bid(2, 1), [0, 37], 0, 'жду, расскажи о руке', { f: 1, conv: 1 }); return o; }
    if (s === 4) {
      const lo = P.lo, hi = P.hi;
      if (l === 1) {
        for (const k of [3, 2]) R(bid(4, k), [25 - lo, 32 - hi], at(k, 6), 'гейм в длинной старшей');
        for (const k of [3, 2]) R(bid(3, k), [25 - lo, 37], at(k, 5), 'пять карт, сила на гейм', { f: 1 });
        for (const k of [3, 2]) R(bid(2, k), [0, 24 - hi], at(k, 5), 'пять карт, слабая рука');
        R(bid(2, 0), [Math.max(8, 26 - hi), 37], 0, 'вопрос о четырёх картах в старшей', { f: 1, conv: 1, stay: 1, x: (h) => h.len[2] === 4 || h.len[3] === 4 });
        R(bid(6, 4), [33 - lo, 37], 0, 'малый шлем'); R(bid(3, 4), [25 - lo, 32 - lo], 0, 'гейм без козыря'); R(bid(2, 4), [Math.max(1, 25 - hi), 24 - lo], 0, 'приглашение к гейму');
        R(PASS, [0, 24 - hi], 0, 'на гейм не хватает'); R(PASS, [0, 24 - lo], 0, 'на гейм не хватает'); return o;
      }
      for (const k of [3, 2]) R(bid(4, k), [3, 11], at(k, 6), 'гейм в длинной старшей');
      for (const k of [3, 2]) R(bid(3, k), [4, 37], at(k, 5), 'пять карт, сила на гейм', { f: 1 });
      R(bid(6, 4), [33 - lo, 37], 0, 'малый шлем'); R(bid(3, 4), [25 - lo, 37], 0, 'гейм без козыря'); R(PASS, [0, 24 - lo], 0, 'на гейм не хватает'); return o;
    }
    if (P.hi <= 11 && l > 1) { // a weak opening
      const fit = 9 - P.len[s];
      if (s > 1) R(bid(4, s), [15, 37], at(s, Math.max(1, fit - 1)), 'гейм с поддержкой');
      R(bid(3, 4), [17, 37], 0, 'гейм без козыря', { bal: 1 });
      if (l === 2) R(bid(3, s), [5, 14], at(s, fit), 'поддержка, мешаем соперникам');
      R(PASS, [0, 16], 0, 'на гейм не хватает'); R(PASS, [0, 37], 0, 'на гейм не хватает'); return o;
    }
    const need = 8 - P.len[s];
    if (s > 1) {
      if (l === 1) {
        R(bid(2, s), [6, 9], at(s, need), 'поддержка масти, 6–9 очков'); R(bid(3, s), [10, 12], at(s, need), 'поддержка масти, 10–12 очков'); R(bid(4, s), [13, 15], at(s, need), 'поддержка масти, сила на гейм');
      }
    }
    if (l === 1) for (const k of [3, 2, 1]) if (k > s) R(bid(1, k), [6, 37], at(k, 4), 'от четырёх карт, 6+ очков', { f: 1, x: (h) => h.len[k] >= Math.max(...[1, 2, 3].filter((q) => q > s).map((q) => h.len[q])) });
    for (const k of [0, 1, 2]) if (k < s) R(bid(2, k), [11, 37], at(k, k === 2 ? 5 : 4), 'новая масть, 11+ очков', { f: 1, x: long(k) });
    if (s < 2 && l === 1) { R(bid(2, s), [6, 9], at(s, 5 - (s ? 1 : 0)), 'поддержка масти, 6–9 очков'); R(bid(3, s), [10, 12], at(s, 5), 'поддержка масти, 10–12 очков'); }
    if (l === 2) R(bid(3, s), [8, 11], at(s, 3), 'поддержка масти');
    R(bid(6, 4), [33 - P.lo, 37], 0, 'малый шлем', { bal: 1 }); R(bid(3, 4), [13, 37], 0, 'сила на гейм, ровная рука'); R(bid(2, 4), [11, 12], 0, '11–12 очков, приглашение');
    if (l === 1) R(bid(1, 4), [6, 10], 0, '6–10 очков, без поддержки');
    if (top !== c) for (const k of S4) if (k !== s) R(bid(lev(top) + (k > str(top) ? 0 : 1), k), [10, 37], at(k, 5), 'пять карт, 10+ очков', { f: 1 });
    R(PASS, [0, 10], 0, 'слабая рука'); R(PASS, [0, 37], 0, 'нет хорошей заявки'); return o;
  }
  function overcalls(top) {
    const o = [], R = (b, p, l, t, e) => o.push({ b, p, l: l || [], t, ...e }), s = str(top), l = lev(top);
    if (l === 1 && s < 4) R(bid(1, 4), [15, 18], 0, '15–18 очков, ровно, есть задержка', { bal: 1, x: (h) => h.stop[s] });
    for (const k of S4) { const L = l + (k > s ? 0 : 1); if (L <= 3 && k !== s) R(bid(L, k), [L === 1 ? 8 : L === 2 ? 11 : 13, 17], at(k, L === 1 ? 5 : L === 2 ? 5 : 6), 'своя длинная масть', { x: (h) => h.len[k] >= Math.max(...h.len) }); }
    if (s < 4 && l < 4) R(X, [12, 37], 0, 'прошу назвать масть, 12+ очков', { f: 1, conv: 1, x: (h) => h.pts >= 18 || (h.len[s] <= 2 && [0, 1, 2, 3].every((k) => k === s || h.len[k] >= 3)) });
    R(PASS, [0, 16], 0, 'нет хорошей заявки'); R(PASS, [0, 37], 0, 'нет хорошей заявки'); return o;
  }
  function advance(top) { // the partner asked with a double
    const o = [], R = (b, p, l, t, e) => o.push({ b, p, l: l || [], t, ...e }), s = str(top), l = lev(top);
    const best = (k) => (h) => S4.filter((q) => q !== s).every((q) => q === k || h.len[q] < h.len[k] || (h.len[q] === h.len[k] && q < k));
    for (const k of [3, 2]) if (k !== s) R(bid(4, k), [12, 37], at(k, 4), 'гейм в старшей', { x: best(k) });
    R(bid(3, 4), [13, 37], 0, 'гейм без козыря', { x: (h) => h.stop[s] });
    for (const k of S4) if (k !== s) { const L = l + (k > s ? 0 : 1); if (L < 4) R(bid(L + 1, k), [9, 11], at(k, 4), '9–11 очков, четыре карты', { x: best(k) }); R(bid(L, k), [0, 37], at(k, 3), 'лучшая масть, до 8 очков', { x: best(k) }); }
    R(PASS, [0, 37], 0, 'оставляю контру'); return o;
  }
  function rebids(open, resp, M, P, stay, strongClub) { // we opened, the partner showed a new suit or answered a question
    const o = [], R = (b, p, l, t, e) => o.push({ b, p, l: l || [], t, ...e }), s = str(open), r = str(resp);
    if (stay) { R(bid(2, 2), [M.lo, M.hi], at(2, 4), 'есть четыре черви'); R(bid(2, 3), [M.lo, M.hi], at(3, 4), 'есть четыре пики'); R(bid(2, 1), [M.lo, M.hi], [null, null, [0, 3], [0, 3]], 'четвёрки в старшей нет', { conv: 1 }); return o; }
    if (strongClub) {
      const weak = resp === bid(1, 1) || resp === bid(2, 1);
      if (lev(open) === 2) { R(bid(2, 4), [22, 24], 0, '22–24 очка, ровная рука', { bal: 1 }); for (const k of S4) R(bid(k > 1 ? 2 : 3, k), [22, 37], at(k, 5), 'пять карт, сила на гейм', { f: 1, x: (h) => h.len[k] >= Math.max(...h.len) }); R(bid(3, 4), [22, 37], 0, 'гейм без козыря'); return o; }
      const st = strongClub === 'pre' ? 16 : 18;
      if (!weak && r > 1 && r < 4) { R(bid(4, r), [st, 37], at(r, 4), 'поддержка, сильная рука'); if (st === 18) R(bid(2, r), [12, 14], at(r, 4), 'поддержка, 12–14 очков'); }
      R(bid(2, 4), [19, 21], 0, '19–21 очко, ровная рука', { bal: 1 }); R(bid(3, 4), [22, 37], 0, 'гейм без козыря', { bal: 1 });
      if (st === 18) { for (const k of [3, 2]) R(bid(weak || k > r ? (weak ? 2 : 2) : 3, k), [18, 37], at(k, 5), 'пять карт, 18+ очков', { f: 1, x: (h) => h.len[k] >= Math.max(...h.len) }); R(bid(1, 4), [12, 14], 0, '12–14 очков, ровная рука', { bal: 1 }); if (weak) for (const k of [2, 3]) R(bid(1, k), [12, 14], at(k, 3), '12–14 очков, масть от трёх карт'); }
      else { for (const k of [3, 2]) if (weak || k > r) R(bid(1, k), [16, 37], at(k, 5), 'пять карт, 16+ очков', { x: (h) => h.len[k] >= Math.max(...h.len) }); R(bid(1, 4), [16, 18], 0, '16–18 очков, ровная рука', { bal: 1 }); }
      for (const k of [1, 0]) R(bid(2, k), [15, 37], at(k, 5), 'пять карт, 15+ очков', { x: (h) => h.len[k] >= 5 });
      R(bid(2, 4), [12, 37], 0, 'сильная рука'); return o;
    }
    const L = lev(resp), need = 8 - P.len[r];
    if (r > 1) { R(bid(4, r), [Math.max(M.lo, 25 - P.lo), 37], at(r, need), 'поддержка, хватает на гейм'); R(bid(L + 2, r), [16, 18], at(r, need), 'поддержка, 16–18 очков'); R(bid(L + 1, r), [M.lo, 15], at(r, need), 'поддержка, 12–15 очков'); }
    if (L === 1) for (const k of [3, 2, 1]) if (k > r && k !== s) R(bid(1, k), [M.lo, 18], at(k, 4), 'ещё одна масть, четыре карты');
    if (L === 1) { if (M.nt[0] < 15) R(bid(1, 4), [15, 17], 0, '15–17 очков, ровная рука', { bal: 1 }); else R(bid(1, 4), [M.lo, 14], 0, '12–14 очков, ровная рука', { bal: 1 }); R(bid(2, 4), [18, 19], 0, '18–19 очков, ровная рука', { bal: 1 }); }
    else { R(bid(3, 4), [Math.max(M.lo, 25 - P.lo), 37], 0, 'гейм без козыря', { bal: 1 }); R(bid(2, 4), [M.lo, 14], 0, '12–14 очков, ровная рука', { bal: 1 }); }
    R(bid(3, s), [16, 21], at(s, 6), 'шесть карт, 16+ очков', { f: L > 1 }); R(bid(2, s), [M.lo, 15], at(s, 6), 'шесть карт, 12–15 очков');
    for (const k of S4) if (k !== s && k !== r) { const LL = k > str(resp) && L > 1 ? L : k < r || L === 1 ? 2 : 3; if (k < s) { R(bid(LL + 1, k), [19, 37], at(k, 4), 'вторая масть, очень сильная рука', { f: 1 }); R(bid(LL, k), [M.lo, 18], at(k, 4), 'вторая масть, четыре карты'); } else if (LL === 2) R(bid(2, k), [17, 37], at(k, 4), 'вторая масть, 17+ очков', { f: 1 }); }
    R(bid(2, s), [M.lo, 18], at(s, 5), 'своя масть ещё раз'); R(bid(1, 4), [M.lo, 18], 0, 'без хорошей масти'); R(bid(2, 4), [M.lo, 37], 0, 'без хорошей масти'); return o;
  }
  function general(t, M, P, me, force, seen) { // both sides of the partnership have spoken: place the contract
    const o = [], R = (b, p, l, tx, e) => o.push({ b, p, l: l || [], t: tx, ...e }), top = t.top, L = top ? lev(top) : 0, ours = top && side(t.by) === side(me), s = top ? str(top) : 4;
    const fits = S4.filter((k) => P.len[k] > 0 && P.len[k] + M.max[k] >= 8), major = (h) => [3, 2].some((k) => P.len[k] + h.len[k] >= 8);
    const game = ours && (L > 4 || (L === 4 && s > 1) || (L === 3 && s === 4));
    for (const k of fits) { const n = 8 - P.len[k]; R(bid(7, k), [37 - P.lo, 37], at(k, n), 'большой шлем'); R(bid(6, k), [32 - P.lo, 37], at(k, n), 'малый шлем: вместе 32+ очка', { f: 0 }); }
    R(bid(7, 4), [37 - P.lo, 37], 0, 'большой шлем'); R(bid(6, 4), [33 - P.lo, 37], 0, 'малый шлем: вместе 33+ очка');
    if (game) { if (s === 4 && P.gave5 !== undefined && ours && t.by !== me) for (const k of [3, 2]) if (P.len[k] >= 5) R(bid(4, k), [0, 37], at(k, 3), 'лучше в старшей масти'); R(PASS, [0, 37], 0, 'гейм заявлен'); return o; }
    for (const k of [3, 2]) if (fits.includes(k)) R(bid(4, k), [25 - P.lo, 37], at(k, 8 - P.len[k]), 'гейм: вместе от 25 очков');
    for (const k of [3, 2]) if (P.lo + M.lo < 25 || M.len[k] < 5) { const LL = L + (k > s ? 0 : 1); if (LL <= 3 && !seen.includes(k) && M.max[k] >= 5) R(bid(LL, k), [25 - P.lo, 37], at(k, 5), 'пять карт, сила на гейм', { f: 1 }); }
    R(bid(3, 4), [25 - P.lo, 37], 0, 'гейм без козыря: вместе от 25 очков', { x: (h) => !major(h) });
    for (const k of [1, 0]) if (fits.includes(k)) R(bid(5, k), [27 - P.lo, 37], at(k, 9 - P.len[k]), 'гейм в младшей масти', { x: (h) => h.single });
    if (!ours && top) {
      R(X, [Math.max(8, 24 - P.lo), 37], 0, 'контра: им столько не взять', { x: (h) => L >= 3 && s < 4 ? h.len[s] >= 3 : L >= 2 });
      for (const k of fits) { const LL = L + (k > s ? 0 : 1); if (LL <= 3) R(bid(LL, k), [Math.max(M.lo, 18 - P.lo), 37], at(k, LL + 6 - P.len[k]), 'поддержка, боремся за контракт'); }
      if (!force) R(PASS, [0, 37], 0, 'уступаем контракт');
    }
    if (P.hi - P.lo >= 2 && P.hi < 30) { for (const k of [3, 2]) if (fits.includes(k)) R(bid(3, k), [25 - P.hi + 1, 24 - P.lo], at(k, 8 - P.len[k]), 'приглашение к гейму'); R(bid(2, 4), [25 - P.hi + 1, 24 - P.lo], 0, 'приглашение к гейму', { x: (h) => !major(h) }); }
    if (ours && t.by !== me && s < 4) for (const k of S4) if (k !== s && P.len[k] > 0) R(bid(L + (k > s ? 0 : 1), k), [0, 24 - P.lo], at(k, 2), 'возврат в первую масть', { x: (h) => P.len[k] + h.len[k] > P.len[s] + h.len[s] && L + (k > s ? 0 : 1) <= 3 });
    for (const k of S4) if (M.len[k] >= 4 && k !== s) { const LL = L + (k > s ? 0 : 1); if (LL <= 2) R(bid(LL, k), [0, 24 - P.lo], at(k, 6), 'длинная масть ещё раз', { x: (h) => s === 4 || P.len[s] + h.len[s] < 7 }); }
    if (!force) { R(PASS, [0, 25 - P.hi], 0, 'на гейм не хватает'); R(PASS, [0, 37], 0, 'на гейм не хватает'); return o; }
    for (const k of fits) { const LL = L + (k > s ? 0 : 1); if (LL <= 4) R(bid(LL, k), [0, 37], at(k, 8 - P.len[k]), 'поддержка масти'); }
    for (const k of S4) { const LL = L + (k > s ? 0 : 1); if (M.len[k] >= 4 && LL <= 3) R(bid(LL, k), [0, 37], at(k, M.len[k] + 1), 'длинная масть ещё раз'); }
    if (s < 4 && L < 4) R(bid(L, 4), [0, 37], 0, 'без хорошей масти');
    for (const k of S4) { const LL = L + (k > s ? 0 : 1); if (LL <= 4 && P.len[k] >= 4) R(bid(LL, k), [0, 37], at(k, 2), 'возврат в масть партнёра'); }
    R(PASS, [0, 37], 0, 'дальше заявлять нечего'); return o;
  }
  function read(a, upto = a.calls.length) { // what every call told; and the rules for the next one
    const I = [blank(), blank(), blank(), blank()], notes = [], conv = [0, 0, 0, 0], forced = [0, 0, 0, 0], first = [null, null, null, null], stayed = [0, 0, 0, 0], suits = [[], [], [], []], count = [0, 0, 0, 0]; let opened = -1, openCall = 0, rules;
    const nt = SYS[a.sys].nt;
    for (let i = 0; i <= upto; i++) {
      const A = { dealer: a.dealer, calls: a.calls.slice(0, i) }, t = status(A), me = t.turn, pd = (me + 2) % 4, M = { ...I[me], nt }, P = I[pd], sys = SYS[a.sys];
      const quiet = i === 0 || a.calls[i - 1] === PASS, force = quiet && forced[pd];
      if (t.done) { rules = [{ b: PASS, p: [0, 37], l: [], t: '' }]; }
      else if (opened < 0) rules = openings(sys, i);
      else if (side(opened) !== side(me) && !first[me] && !first[pd]) rules = count[me] || count[pd] > 1 ? overcalls(t.top).filter((r) => r.b === PASS || r.p[0] < 12) : overcalls(t.top);
      else if (side(opened) !== side(me) && first[pd] === X && !first[me] && quiet) rules = advance(t.top);
      else if (opened === pd && !first[me]) rules = responses(openCall, P, conv[pd], t.top);
      else if (opened === me && count[me] === 1 && first[pd] && first[pd] < X && quiet && forced[pd] && (stayed[pd] || (conv[me] && str(first[pd]) < 4) || (str(first[pd]) < 4 && str(openCall) < 4))) rules = rebids(openCall, first[pd], M, P, stayed[pd], conv[me] ? (sys.club === 'nat' ? 'nat' : sys.club) : 0);
      else if (opened === me && count[me] === 1 && conv[me] && first[pd] === bid(1, 1) && quiet) rules = rebids(openCall, first[pd], M, P, 0, sys.club);
      else rules = general(t, M, P, me, force, [...suits[pd]]);
      rules = rules.filter((r) => allowed(A, r.b) && r.p[0] <= r.p[1] && r.p[1] >= 0 && r.p[0] <= 37);
      if (!rules.some((r) => r.b === PASS)) { if (!force) rules.push({ b: PASS, p: [0, 37], l: [], t: 'нет хорошей заявки' }); }
      if (i === upto) { rules.force = force; break; }
      const c = a.calls[i], hit = rules.filter((r) => r.b === c), info = I[me]; count[me]++;
      if (hit.length) {
        const lo = Math.min(...hit.map((r) => r.p[0])), hi = Math.max(...hit.map((r) => r.p[1])); narrow(info, lo, hi);
        for (let s = 0; s < 4; s++) { const L = hit.map((r) => r.l[s] || [0, 13]), x = Math.min(...L.map((q) => q[0])), y = Math.max(...L.map((q) => q[1])); info.len[s] = Math.max(info.len[s], x); info.max[s] = Math.max(info.len[s], Math.min(info.max[s], y)); }
        const r = hit.reduce((x, y) => (y.p[1] - y.p[0] > x.p[1] - x.p[0] ? y : x)); notes.push(r.t); forced[me] = r.f || 0; conv[me] = r.conv || 0; if (r.stay) stayed[me] = 1;
      } else if (c > 0 && c < X) { // the player's own idea: read it naturally
        const s = str(c), L = lev(c); forced[me] = 0; conv[me] = 0; const game = L > 4 || (L === 4 && s > 1) || (L === 3 && s === 4);
        narrow(info, game ? Math.max(info.lo, 25 - P.lo - 2) : [0, 6, 10, 12, 14, 16, 18, 20][L], 37); if (s < 4) info.len[s] = Math.max(info.len[s] + (info.len[s] ? 1 : 0), 4); notes.push(s < 4 ? 'своя масть, от четырёх карт' : 'ровная рука');
      } else { notes.push(c === X ? 'контра' : c === XX ? 'реконтра' : 'пас'); forced[me] = 0; }
      if (c !== PASS) { if (!first[me]) first[me] = c; if (opened < 0) { opened = me; openCall = c; } if (c < X && str(c) < 4 && !conv[me]) suits[me].push(str(c)); }
    }
    return { I, notes, rules };
  }
  function narrow(i, lo, hi) { i.lo = Math.max(i.lo, lo); i.hi = Math.min(i.hi, hi); if (i.lo > i.hi) { i.hi = Math.max(i.lo, hi); i.lo = Math.min(i.lo, i.hi); } }
  function call(a, hand, level, rng) { // {b, t} — the computer's call and its reason
    const { rules } = read(a), h = measure(hand), off = level === 0 ? Math.round((rng() - 0.5) * 6) : level === 1 ? Math.round((rng() - 0.5) * 2.4) : 0;
    const pts = Math.max(0, h.pts + off);
    const ok = rules.find((r) => { const v = r.bal ? Math.max(0, h.hcp + off) : pts; return v >= r.p[0] && v <= r.p[1] && (!r.bal || h.bal) && [0, 1, 2, 3].every((s) => !r.l[s] || (h.len[s] >= r.l[s][0] && h.len[s] <= r.l[s][1])) && (!r.x || r.x(h)); });
    if (ok) return { b: ok.b, t: ok.t };
    const near = rules.filter((r) => r.b === PASS || rules.force).sort((x, y) => Math.abs(x.p[0] - pts) - Math.abs(y.p[0] - pts))[0];
    return near && (near.b === PASS || lev(near.b) < 4) ? { b: near.b, t: near.t } : { b: PASS, t: 'нет хорошей заявки' };
  }
  // ---- the play
  const winner = (trick, trump) => trick.reduce((w, x) => (suit(x.c) === suit(w.c) ? (x.c > w.c ? x : w) : suit(x.c) === trump ? x : w));
  function start(hands, k) { const g = { hands: hands.map((h) => h.slice()), trump: k.strain, decl: k.decl, dummy: (k.decl + 2) % 4, turn: (k.decl + 1) % 4, trick: [], won: [0, 0], played: [], voids: [0, 0, 0, 0], last: null, was: [[], [], [], []] }; return g; }
  function legal(g) { const h = g.hands[g.turn]; if (!g.trick.length) return h.slice(); const s = suit(g.trick[0].c), f = h.filter((c) => suit(c) === s); return f.length ? f : h.slice(); }
  function play(g, c) { // returns the winner's seat when the trick is full (call sweep), else -1
    const p = g.turn, h = g.hands[p]; h.splice(h.indexOf(c), 1); if (g.trick.length && suit(c) !== suit(g.trick[0].c)) g.voids[p] |= 1 << suit(g.trick[0].c);
    g.trick.push({ p, c }); g.played.push(c); if (g.was) g.was[p].push(c); g.turn = (p + 1) % 4;
    return g.trick.length === 4 ? winner(g.trick, g.trump).p : -1;
  }
  function sweep(g) { const w = winner(g.trick, g.trump).p; g.won[side(w)]++; g.last = g.trick; g.trick = []; g.turn = w; return w; }
  const over = (g) => !g.trick.length && !g.hands[0].length;
  function policy(g, gone) { // a sound card from what the seat can see; gone: every card not in hidden hands
    const p = g.turn, h = g.hands[p], L = legal(g); if (L.length === 1) return L[0];
    const T = g.trump, declSide = side(p) === side(g.decl), pdHand = declSide ? g.hands[(p + 2) % 4] : null;
    const mine = (c) => h.includes(c) || (pdHand && pdHand.includes(c)), boss = (c) => { for (let r = c + 1; suit(r) === suit(c) && r < 52; r++) if (!gone.has(r) && !mine(r)) return false; return true; };
    const low = (a) => a.reduce((x, y) => (rank(y) < rank(x) ? y : x)), high = (a) => a.reduce((x, y) => (rank(y) > rank(x) ? y : x)), by = (s) => h.filter((c) => suit(c) === s);
    const shed = (a) => { const side0 = a.filter((c) => suit(c) !== T), q = side0.length ? side0 : a; let b = q[0], bv = 99; for (const c of q) { const v = rank(c) + (boss(c) ? 9 : 0) - by(suit(c)).length * 0.8 + (rank(c) === 11 && by(suit(c)).length === 2 ? 5 : 0); if (v < bv) { bv = v; b = c; } } return b; };
    if (!g.trick.length) {
      if (T < 4 && declSide) { let out = 0; for (let r = T * 13; r < T * 13 + 13; r++) if (!gone.has(r) && !mine(r)) out++; const t = by(T); if (out && t.length) { const all = [...t, ...pdHand.filter((c) => suit(c) === T)]; if (all.length > out) return boss(high(t)) ? high(t) : low(t); } }
      const wins = L.filter((c) => suit(c) !== T && boss(c)); if (wins.length && (g.played.length || T < 4)) { const lone = wins.sort((x, y) => by(suit(y)).length - by(suit(x)).length)[0]; if (g.played.length || by(suit(lone)).some((c) => rank(c) === 11)) return lone; }
      let bs = -1, bv = -99; for (let s = 0; s < 4; s++) { const a = by(s); if (!a.length) continue; const v = (s === T ? -4 : 0) + a.length + (pdHand ? pdHand.filter((c) => suit(c) === s && rank(c) > 8).length * 1.5 : 0) + (T < 4 && !declSide && a.length === 1 ? 4 : 0) - (T < 4 && a.some((c) => rank(c) === 12) && !boss(high(a)) ? 2 : 0); if (v > bv) { bv = v; bs = s; } }
      const a = by(bs).sort((x, y) => y - x); if (a.length > 1 && rank(a[0]) > 7 && a[0] - a[1] === 1) return a[0];
      return a.length > 3 ? a[3] : a[a.length - 1];
    }
    const led = suit(g.trick[0].c), w = winner(g.trick, T), pdWins = side(w.p) === side(p), n = g.trick.length, follow = suit(L[0]) === led && L.every((c) => suit(c) === led);
    if (follow) {
      const up = suit(w.c) === led ? L.filter((c) => c > w.c) : [];
      if (!up.length) return low(L);
      if (n === 3) return pdWins ? low(L) : low(up);
      if (n === 1) { const b = up.filter(boss); if (rank(g.trick[0].c) > 8 && rank(high(up)) > rank(g.trick[0].c) && by(led).length < 4) return low(up); return b.length && (T === 4 ? rank(low(L)) === rank(high(L)) : rank(b[0]) === 12 && by(led).some((c) => rank(c) === 11)) ? low(b) : low(L); }
      if (pdWins && (boss(w.c) || rank(w.c) >= 10)) return low(L);
      const t = high(up); let c = t; while (up.includes(c - 1)) c--; return c;
    }
    const tr = L.filter((c) => suit(c) === T);
    if (!pdWins || (n === 2 && !boss(w.c) && rank(w.c) < 9)) { const up = tr.filter((c) => suit(w.c) !== T || c > w.c); if (up.length) return low(up); }
    return shed(L);
  }
  const copy = (g, hands) => ({ ...g, hands: hands.map((h) => h.slice()), trick: g.trick.slice(), won: g.won.slice(), voids: g.voids.slice(), played: [], was: null });
  const goneOf = (g, p, dummySeen) => { const s = new Set(g.played); if (dummySeen) g.hands[g.dummy].forEach((c) => s.add(c)); g.hands[p].forEach((c) => s.add(c)); return s; };
  function guess(g, p, info, rng) { // hidden hands that fit the voids and, as near as it can, the auction
    const show = g.played.length > 0 ? g.dummy : -1, own = side(p) === side(g.decl), hid = []; const seen = [0, 1, 2, 3].map((q) => q === p || q === show || (own && (q === g.decl || q === g.dummy) && show >= 0));
    g.hands.forEach((h, q) => !seen[q] && hid.push(...h)); let best = null, bs = 1e9;
    for (let k = 0; k < 14 && bs > 0; k++) {
      const pool = shuffle(hid.slice(), rng), out = g.hands.map((h, q) => (seen[q] ? h : [])), need = g.hands.map((h, q) => (seen[q] ? 0 : h.length));
      pool.sort((x, y) => cnt(suit(x)) - cnt(suit(y))); let bad = 0;
      for (const c of pool) { let q = -1, tot = 0; for (let j = 0; j < 4; j++) if (need[j] && !(g.voids[j] >> suit(c) & 1)) tot += need[j]; if (tot) { let z = rng() * tot; for (let j = 0; j < 4; j++) if (need[j] && !(g.voids[j] >> suit(c) & 1)) { z -= need[j]; if (z <= 0) { q = j; break; } } } if (q < 0) { bad += 50; q = need.findIndex(Boolean); } out[q].push(c); need[q]--; }
      let score = bad; if (info) for (let q = 0; q < 4; q++) if (!seen[q]) { const all = [...out[q], ...(g.was ? g.was[q] : [])], m = measure(all); score += Math.max(0, info[q].lo - m.pts) + Math.max(0, m.hcp - info[q].hi); for (let s = 0; s < 4; s++) score += 3 * Math.max(0, info[q].len[s] - m.len[s]) + 2 * Math.max(0, m.len[s] - info[q].max[s]); }
      if (score < bs) { bs = score; best = out; }
    }
    return best;
    function cnt(s) { let n = 0; for (let q = 0; q < 4; q++) if (!seen[q] && !(g.voids[q] >> s & 1)) n++; return n; }
  }
  function solve(g, maxSide) { // the last tricks played perfectly, all hands known: tricks maxSide still takes
    const memo = new Map();
    function go(a, b) {
      if (over(g)) return 0; let key = '';
      if (!g.trick.length) { key = g.turn + ':' + g.hands.map((h) => h.join()).join('|'); const m = memo.get(key); if (m !== undefined) return m; }
      const mx = side(g.turn) === maxSide; let best = mx ? -1 : 99, a0 = a, b0 = b, L = legal(g); const p = g.turn;
      L.sort((x, y) => y - x); let prev = -9;
      for (const c of L) {
        if (prev - c === 1 && suit(prev) === suit(c)) { prev = c; continue; } prev = c;
        const h = g.hands[p], i = h.indexOf(c); h.splice(i, 1); g.trick.push({ p, c }); g.turn = (p + 1) % 4; let v, t = null;
        if (g.trick.length === 4) { const w = winner(g.trick, g.trump).p, add = side(w) === maxSide ? 1 : 0; t = g.trick; g.trick = []; g.turn = w; v = add + go(a - add, b - add); g.trick = t; } else v = go(a, b);
        g.trick.pop(); h.splice(i, 0, c); g.turn = p;
        if (mx ? v > best : v < best) best = v; if (mx) a = Math.max(a, best); else b = Math.min(b, best); if (a >= b) break;
      }
      if (key && best > a0 && best < b0) memo.set(key, best); return best;
    }
    return go(-1, 99);
  }
  function choose(g, level, rng, info, ms = tune.ai_think) {
    const p = g.turn, L = legal(g); if (L.length === 1) return L[0];
    if (level === 0 && rng() < 0.3) return L[Math.floor(rng() * L.length)];
    const gone = goneOf(g, p, g.played.length > 0), pref = policy(g, gone); if (level < 2) return pref;
    const sorted = L.slice().sort((a, b) => a - b), cand = sorted.filter((c, i) => { for (let r = c + 1; r < 52 && suit(r) === suit(c); r++) { if (L.includes(r)) return false; if (!g.played.includes(r)) return true; } return true; }); // of equal cards, the top one stands for all
    if (cand.length === 1) return cand[0];
    const sc = cand.map(() => 0), my = side(p), t0 = Date.now(), most = level === 3 ? 90 : 16, left = g.hands[p].length; let k = 0;
    for (; k < most && (k < 3 || Date.now() - t0 < ms); k++) {
      const hs = guess(g, p, info, rng);
      cand.forEach((c, i) => {
        const q = copy(g, hs), g0 = new Set(g.played); q.played = []; if (play(q, c) >= 0) sweep(q); g0.add(c);
        if (left <= (level === 3 ? 5 : 3)) { sc[i] += q.won[my] + solve(q, my); return; }
        while (!over(q)) { const e = policy(q, withDummy(q, g0)); g0.add(e); if (play(q, e) >= 0) sweep(q); } sc[i] += q.won[my];
      });
    }
    let b = 0; cand.forEach((c, i) => { if (c === pref) sc[i] += 0.03 * k; if (sc[i] > sc[b]) b = i; }); return cand[b];
  }
  function withDummy(q, g0) { const s = new Set(g0); q.hands[q.dummy].forEach((c) => s.add(c)); q.hands[q.turn].forEach((c) => s.add(c)); return s; }
  // ---- scores
  function score(k, tricks, vul) { // for the declaring side: {total, below, above, over}
    const n = tricks - 6 - k.level, m = k.dbl; if (n < 0) { let d = 0; for (let i = 1; i <= -n; i++) d += m === 1 ? (vul ? 100 : 50) : (vul ? (i === 1 ? 200 : 300) : i === 1 ? 100 : i < 4 ? 200 : 300) * m / 2; return { total: -d, below: 0, above: -d, over: n }; }
    const per = k.strain < 2 ? 20 : 30, below = (k.level * per + (k.strain === 4 ? 10 : 0)) * m, extra = n * (m === 1 ? per : (vul ? 200 : 100) * m / 2), slam = k.level === 7 ? (vul ? 1500 : 1000) : k.level === 6 ? (vul ? 750 : 500) : 0, ins = m === 1 ? 0 : 25 * m;
    return { total: below + extra + slam + ins + (below >= 100 ? (vul ? 500 : 300) : 50), below, above: extra + slam + ins, over: n };
  }
  function honours(hands, strain) { // [our side, their side]: 150 or 100 for the top cards in one hand
    const o = [0, 0]; hands.forEach((h, p) => { const n = strain === 4 ? h.filter((c) => rank(c) === 12).length : h.filter((c) => suit(c) === strain && rank(c) > 7).length; if (strain === 4 ? n === 4 : n === 5) o[side(p)] += 150; else if (strain < 4 && n === 4) o[side(p)] += 100; }); return o;
  }
  const IMP = [20, 50, 90, 130, 170, 220, 270, 320, 370, 430, 500, 600, 750, 900, 1100, 1300, 1500, 1750, 2000, 2250, 2500, 3000, 3500, 4000];
  const imps = (d) => Math.sign(d) * IMP.filter((x) => Math.abs(d) >= x).length;
  function deal(rng) { const d = shuffle(Array.from({ length: 52 }, (_, i) => i), rng); return [0, 1, 2, 3].map((p) => d.slice(p * 13, p * 13 + 13).sort((a, b) => S4.indexOf(suit(a)) - S4.indexOf(suit(b)) || b - a)); }
  function table(hands, dealer, sys, vul, rng, level = 1) { // the whole deal played by the computer: the score for North and South
    const a = { dealer, calls: [], sys }; while (!status(a).done) a.calls.push(call(a, hands[status(a).turn], 2, rng).b);
    const k = status(a).contract; if (!k) return { k: null, ns: 0, a };
    const g = start(hands, k); while (!over(g)) if (play(g, choose(g, level, rng)) >= 0) sweep(g);
    const r = score(k, g.won[side(k.decl)], vul[side(k.decl)]); return { k, tricks: g.won[side(k.decl)], ns: side(k.decl) ? -r.total : r.total, a };
  }
  function miniPick(hands, decl) { // mini-bridge: the declarer sees two hands and names the contract
    const a = measure(hands[decl]), b = measure(hands[(decl + 2) % 4]), pts = a.hcp + b.hcp, fit = [0, 1, 2, 3].map((s) => a.len[s] + b.len[s]);
    let s = [3, 2].find((q) => fit[q] >= 8 && fit[q] >= fit[5 - q]); if (s === undefined) s = pts >= 23 || Math.max(...fit) < 8 ? 4 : fit[1] >= fit[0] ? 1 : 0;
    const level = pts >= 37 ? 7 : pts >= 33 ? 6 : pts >= 25 ? (s === 4 ? 3 : s > 1 ? 4 : 5) : pts >= 23 ? 2 : s === 4 ? 1 : 2; return { level, strain: s, dbl: 1, decl };
  }
  root.Bridge = { PASS, X, XX, NAMES, suit, rank, bid, lev, str, side, measure, status, allowed, read, call, start, legal, play, sweep, over, choose, policy, score, honours, imps, deal, table, miniPick, winner, solve };
})(globalThis);
