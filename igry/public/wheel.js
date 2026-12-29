// «Колесо чисел»: a disc cut into cells (Voronoi, evened out by Lloyd's steps), a number in each.
(function (root) {
  function clip(P, a, b) { // the part of polygon P nearer to a than to b
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, nx = b[0] - a[0], ny = b[1] - a[1], o = [];
    const f = (p) => (p[0] - mx) * nx + (p[1] - my) * ny;
    for (let i = 0; i < P.length; i++) {
      const p = P[i], q = P[(i + 1) % P.length], u = f(p), v = f(q);
      if (u <= 0) o.push(p);
      if (u * v < 0) { const t = u / (u - v); o.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]); }
    }
    return o;
  }
  function centre(P) {
    let A = 0, x = 0, y = 0;
    P.forEach((p, i) => { const q = P[(i + 1) % P.length], c = p[0] * q[1] - q[0] * p[1]; A += c; x += (p[0] + q[0]) * c; y += (p[1] + q[1]) * c; });
    return [x / (3 * A), y / (3 * A)];
  }
  function cells(n, rng) { // [{n, P: polygon, x, y}] in a circle of radius 100
    let S = [];
    while (S.length < n) { const p = [rng() * 200 - 100, rng() * 200 - 100]; if (Math.hypot(p[0], p[1]) < 97) S.push(p); }
    const C = Array.from({ length: 72 }, (_, k) => [100 * Math.cos(k * Math.PI / 36), 100 * Math.sin(k * Math.PI / 36)]);
    let out;
    for (let k = 0; k < 12; k++) {
      out = S.map((s) => { let P = C; for (const o of S) if (o !== s) P = clip(P, s, o); return P; });
      S = out.map(centre);
    }
    const nums = shuffle(Array.from({ length: n }, (_, i) => i + 1), rng);
    return out.map((P, i) => ({ n: nums[i], P: P.map((p) => p.map((v) => Math.round(v * 10) / 10)), x: Math.round(S[i][0] * 10) / 10, y: Math.round(S[i][1] * 10) / 10 }));
  }
  const create = (o, rng) => { const n = [tune.wheel_easy, tune.wheel_mid, tune.wheel_hard, tune.wheel_mid][o.level]; return { level: o.level, n, limit: [0, 300, 180][o.time], cells: cells(n, rng), next: 1, t: 0, miss: 0, hints: tune.wheel_hints, tip: 0, over: null }; };
  function hit(s, n) { // 'ok' | 'miss' | 'win' | ''
    if (s.over || n < s.next) return '';
    if (n !== s.next) { s.miss++; return 'miss'; }
    s.next++; s.tip = 0;
    if (s.next > s.n) { s.over = 'win'; return 'win'; }
    return 'ok';
  }
  function hint(s) { if (!s.hints || s.tip || s.over) return false; s.hints--; s.tip = s.next; return true; }
  root.Wheel = { cells, create, hit, hint };
})(globalThis);
