// «Дурак»: rules of the six kinds, and the opponents. A card is suit * 13 + rank; suits ♣0 ♦1 ♥2 ♠3; rank 0 is a two, 12 an ace.
(function (root) {
  const suit = (c) => (c / 13) | 0, rank = (c) => c % 13;
  const KINDS = ['throw', 'transfer', 'simple', 'japan', 'pairs', 'cheat'];
  function create(o, rng) {
    const kind = KINDS[o.kind], low = [7, 4, 0][o.deck], n = kind === 'pairs' ? 4 : Math.min(o.players, o.deck ? 6 : 4), cards = [];
    for (let s = 0; s < 4; s++) for (let r = low; r < 13; r++) cards.push(s * 13 + r);
    shuffle(cards, rng);
    const s = { kind, level: o.level, n, low, trump: kind === 'japan' ? 1 : suit(cards[0]), tcard: cards[0], hands: Array.from({ length: n }, () => []), deck: cards, table: [], att: 0, def: 1, limit: 0, taking: false, passed: [], out: new Array(n).fill(false), known: Array.from({ length: n }, () => []), seen: [], over: null };
    for (let k = 0; k < 6; k++) for (let p = 0; p < n; p++) s.hands[p].push(cards.pop());
    let best = 99; s.att = Math.floor(rng() * n);
    s.hands.forEach((h, p) => h.forEach((c) => { if (suit(c) === s.trump && rank(c) < best) { best = rank(c); s.att = p; } }));
    s.def = nextDef(s, s.att);
    return s;
  }
  const mate = (s, a, b) => s.kind === 'pairs' && (a + b) % 2 === 0;
  function next(s, p) { for (let k = 1; k <= s.n; k++) { const q = (p + k) % s.n; if (!s.out[q]) return q; } return p; }
  function nextDef(s, a) { for (let k = 1; k < s.n; k++) { const q = (a + k) % s.n; if (!s.out[q] && !mate(s, a, q)) return q; } return -1; }
  function beats(s, d, a) {
    if (suit(d) === suit(a)) return d > a;
    return suit(d) === s.trump && !(s.kind === 'japan' && suit(a) === 3);
  }
  const ranks = (s) => { let m = 0; for (const t of s.table) { m |= 1 << rank(t.a); if (t.d !== null) m |= 1 << rank(t.d); } return m; };
  const open = (s) => s.table.some((t) => t.d === null);
  function canThrow(s, p) {
    if (p === s.def || s.out[p] || !s.hands[p].length || mate(s, p, s.def) || s.passed.includes(p)) return false;
    if (s.kind === 'cheat') return true;
    const m = ranks(s); return s.hands[p].some((c) => m >> rank(c) & 1);
  }
  function actor(s) { // whose move; -1: the bout is over, call end()
    if (s.over) return -2;
    if (!s.table.length) return s.att;
    if (!s.taking && open(s)) return s.def;
    if (s.kind === 'simple' || s.table.length >= s.limit) return -1;
    for (let k = 0; k < s.n; k++) { const p = (s.att + k) % s.n; if (canThrow(s, p)) return p; }
    return -1;
  }
  function transferTo(s) { // who would get the attack, or -1
    if (s.kind !== 'transfer' || s.taking || !s.table.length || s.table.some((t) => t.d !== null || rank(t.a) !== rank(s.table[0].a))) return -1;
    const q = nextDef(s, s.def); return q >= 0 && s.hands[q].length > s.table.length ? q : -1;
  }
  function legal(s) {
    const p = actor(s), out = []; if (p < 0) return out;
    const h = s.hands[p], cheat = s.kind === 'cheat';
    if (!s.table.length) return h.map((c) => ({ t: 'play', c }));
    if (p === s.def) {
      s.table.forEach((t, i) => { if (t.d === null) for (const c of h) if (beats(s, c, t.a)) out.push({ t: 'beat', c, i }); else if (cheat) out.push({ t: 'beat', c, i, cheat: true }); });
      if (transferTo(s) >= 0) for (const c of h) if (rank(c) === rank(s.table[0].a)) out.push({ t: 'transfer', c });
      out.push({ t: 'take' }); return out;
    }
    const m = ranks(s);
    for (const c of h) if (m >> rank(c) & 1) out.push({ t: 'play', c }); else if (cheat) out.push({ t: 'play', c, cheat: true });
    out.push({ t: 'pass' }); return out;
  }
  function drop(s, p, c) { const h = s.hands[p]; h.splice(h.indexOf(c), 1); const k = s.known[p].indexOf(c); if (k >= 0) s.known[p].splice(k, 1); }
  function apply(s, m) {
    const p = actor(s);
    if (m.t === 'pass') { s.passed.push(p); return; }
    if (m.t === 'take') { s.taking = true; s.passed = []; return; }
    drop(s, p, m.c); s.passed = [];
    if (m.t === 'beat') { s.table[m.i].d = m.c; s.table[m.i].cd = !!m.cheat; return; }
    if (!s.table.length) s.limit = Math.min(6, s.hands[s.def].length);
    s.table.push({ a: m.c, d: null, by: p, ca: !!m.cheat, cd: false });
    if (m.t === 'transfer') { s.att = p; s.def = nextDef(s, p); s.limit = Math.min(6, s.hands[s.def].length); }
  }
  function end(s) { // clears the table, deals up to six, finds the next attacker
    const all = s.table.flatMap((t) => (t.d === null ? [t.a] : [t.a, t.d])), took = s.taking, def = s.def;
    if (took) { s.hands[def].push(...all); s.known[def].push(...all); } else s.seen.push(...all);
    s.table = []; s.taking = false; s.passed = [];
    const order = []; for (let k = 0; k < s.n; k++) { const p = (s.att + k) % s.n; if (p !== def && !s.out[p]) order.push(p); } order.push(def);
    for (const p of order) while (s.hands[p].length < 6 && s.deck.length) s.hands[p].push(s.deck.pop());
    for (let p = 0; p < s.n; p++) if (!s.hands[p].length) s.out[p] = true;
    const live = s.out.flatMap((o, p) => (o ? [] : [p]));
    if (s.kind === 'pairs') { const t = new Set(live.map((p) => p % 2)); if (t.size < 2) { s.over = { lost: live.length ? [live[0] % 2, live[0] % 2 + 2] : [] }; return took; } }
    else if (live.length < 2) { s.over = { lost: live }; return took; }
    s.att = took || s.out[def] ? next(s, def) : def; s.def = nextDef(s, s.att);
    return took;
  }
  function accuse(s, who, i) { // «Поймать»: a cheated card goes back and its owner draws two; a false alarm costs one card
    const t = s.table[i], draw = (p, n) => { while (n-- && s.deck.length) s.hands[p].push(s.deck.pop()); };
    if (t && t.cd) { s.hands[s.def].push(t.d); t.d = null; t.cd = false; s.passed = []; draw(s.def, 2); return s.def; }
    if (t && t.ca) { s.hands[t.by].push(t.a); if (t.d !== null) s.hands[s.def].push(t.d); s.table.splice(i, 1); if (!s.table.length) s.taking = false; s.passed = []; draw(t.by, 2); return t.by; }
    draw(who, 1); return -1;
  }
  // ---- the opponents
  const val = (s, c) => rank(c) + (suit(c) === s.trump ? 13 : 0);
  const cheapest = (s, ms) => ms.reduce((a, b) => (val(s, b.c) < val(s, a.c) ? b : a));
  function policy(s, lvl, rng) {
    const p = actor(s), h = s.hands[p], ms = legal(s).filter((m) => !m.cheat);
    if (ms.length === 1) return ms[0];
    if (!s.table.length) {
      if (lvl === 0 && rng() < 0.6) return ms[Math.floor(rng() * ms.length)];
      if (lvl < 2) return cheapest(s, ms);
      const cnt = {}; for (const c of h) if (suit(c) !== s.trump) cnt[rank(c)] = (cnt[rank(c)] || 0) + 1;
      let best = ms[0], bv = 99; for (const m of ms) { const v = val(s, m.c) - (suit(m.c) === s.trump ? 0 : 2.5 * (cnt[rank(m.c)] - 1)); if (v < bv) { bv = v; best = m; } } return best;
    }
    const cs = ms.filter((m) => m.c !== undefined);
    if (p === s.def) {
      const take = ms.find((m) => m.t === 'take'); if (!cs.length) return take;
      if (lvl === 0) return rng() < 0.2 ? take : cs[Math.floor(rng() * cs.length)];
      const tr = cs.filter((m) => m.t === 'transfer'), be = cs.filter((m) => m.t === 'beat');
      if (tr.length) { const m = cheapest(s, tr); if (lvl < 2 ? rng() < 0.5 : val(s, m.c) < 17 || !be.length) return m; }
      const un = s.table.filter((t) => t.d === null).length; if (!be.length) return tr.length ? tr[0] : take;
      if (un > 1) for (const t of s.table) if (t.d === null && !h.some((c) => beats(s, c, t.a))) return take;
      const m = cheapest(s, be);
      if (lvl >= 2 && s.deck.length > 4 && val(s, m.c) >= 22 && s.table.length < 3) return take;
      return m;
    }
    const pass = ms.find((m) => m.t === 'pass'); if (!cs.length) return pass;
    if (lvl === 0) return rng() < 0.5 ? pass : cs[Math.floor(rng() * cs.length)];
    const m = cheapest(s, cs), v = val(s, m.c);
    if (!s.deck.length) return s.taking && v >= 22 && lvl >= 2 ? pass : m;
    if (v >= 13) return pass;
    return v <= (s.taking ? 7 : lvl < 2 ? 10 : 9) ? m : pass;
  }
  const clone = (s) => ({ ...s, hands: s.hands.map((h) => h.slice()), deck: s.deck.slice(), table: s.table.map((t) => ({ ...t })), passed: s.passed.slice(), out: s.out.slice(), known: s.known.map((k) => k.slice()), seen: [] });
  function guess(s, p, memory, rng) { // a deal that fits what p has seen
    const g = clone(s), hid = new Set(); if (g.kind === 'cheat') g.kind = 'throw';
    s.deck.forEach((c) => hid.add(c)); s.hands.forEach((h, q) => q !== p && h.forEach((c) => hid.add(c)));
    const bottom = s.deck.length ? s.deck[0] : -1; hid.delete(bottom);
    const keep = s.hands.map((h, q) => (q === p ? h.slice() : memory ? s.known[q].filter((c) => hid.has(c)) : []));
    keep.forEach((k, q) => q !== p && k.forEach((c) => hid.delete(c)));
    const pool = shuffle([...hid], rng);
    for (let q = 0; q < s.n; q++) if (q !== p) { while (keep[q].length < s.hands[q].length) keep[q].push(pool.pop()); g.hands[q] = keep[q]; }
    if (s.deck.length) { g.deck = [bottom]; while (g.deck.length < s.deck.length) g.deck.push(pool.pop()); }
    return g;
  }
  function roll(g, p, rng) {
    for (let k = 0; k < 500 && !g.over; k++) { if (actor(g) === -1) end(g); else apply(g, policy(g, 2, rng)); if (g.out[p] && !g.over && g.kind !== 'pairs') return 1; }
    return !g.over ? 0.5 : g.over.lost.includes(p) ? 0 : g.over.lost.length ? 1 : 0.5;
  }
  function choose(s, rng, ms = tune.ai_think) {
    const p = actor(s), all = legal(s), ok = all.filter((m) => !m.cheat), lvl = s.level;
    if (s.kind === 'cheat') { // no honest card to play: maybe a crooked one, the most plausible
      const bad = all.filter((m) => m.cheat), good = ok.filter((m) => m.c !== undefined);
      if (bad.length && !good.length && (p === s.def || s.hands[p].length < 5) && rng() < tune.cheat_rate + 0.05 * lvl) {
        if (p === s.def) { const near = bad.filter((m) => suit(m.c) === suit(s.table[m.i].a) || suit(m.c) % 3 % 2 === suit(s.table[m.i].a) % 3 % 2); return (lvl > 0 && near.length ? near : bad)[0]; }
        return cheapest(s, bad);
      }
    }
    if (ok.length === 1) return ok[0];
    if (lvl < 2) return policy(s, lvl, rng);
    const seenC = new Set(), cand = ok.filter((m) => { const k = m.t + m.c + '/' + m.i; return !seenC.has(k) && seenC.add(k); }), sc = cand.map(() => 0);
    const t0 = Date.now(), most = lvl === 3 ? 260 : 20; let k = 0;
    for (; k < most && (k < 4 || Date.now() - t0 < ms); k++) { const g = guess(s, p, lvl === 3, rng); cand.forEach((m, i) => { const c = clone(g); apply(c, m); sc[i] += roll(c, p, rng); }); }
    const pref = policy(s, 2, rng); let b = 0;
    cand.forEach((m, i) => { const like = m.t === pref.t && m.c === pref.c && m.i === pref.i ? 0.02 * k : 0; sc[i] += like; if (sc[i] > sc[b]) b = i; });
    return cand[b];
  }
  root.Durak = { KINDS, create, actor, legal, apply, end, accuse, choose, policy, beats, transferTo, suit, rank, next, mate, open };
})(globalThis);
