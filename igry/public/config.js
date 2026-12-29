// Every tuning value of the games lives here: value, min, max, step. The games read them through tune.<name>.
(function (root) {
  const v = (value, min, max, step) => ({ value, min, max, step });
  const CONFIG = {
    volume: v(0.35, 0, 1, 0.05),
    wheel_easy: v(30, 12, 60, 1), wheel_mid: v(60, 30, 90, 1), wheel_hard: v(90, 60, 100, 1), // how many numbers
    wheel_spin: v(5, 0, 30, 1),        // «Мастер»: degrees per second
    wheel_hints: v(3, 0, 10, 1),
    sudoku_1: v(45, 36, 60, 1), sudoku_2: v(36, 30, 45, 1), sudoku_3: v(30, 27, 36, 1), sudoku_4: v(26, 25, 30, 1), sudoku_5: v(23, 22, 27, 1), // open digits
    sudoku_lives: v(3, 1, 9, 1),
    ai_pause: v(0.85, 0.2, 3, 0.05),   // seconds before an opponent moves
    bout_pause: v(1.1, 0.2, 3, 0.05),  // seconds the finished bout or trick stays on the table
    ai_think: v(220, 50, 1000, 10),    // ms the strongest levels may compute a move
    cheat_wait: v(3, 1, 10, 0.5),      // «С шулером»: seconds to catch a cheat (or cheat) before the bout goes on by itself
    cheat_rate: v(0.22, 0, 1, 0.01),   // «С шулером»: how often an opponent without a good move cheats
    bridge_deals: v(4, 1, 16, 1),      // deals in a duplicate or mini-bridge match
  };
  root.CONFIG = CONFIG;
  root.tune = new Proxy({}, { get: (_, k) => CONFIG[k].value });
  // seeded random: every random choice of the games reads one of these
  root.makeRng = (seed) => () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  root.shuffle = (a, rng) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
})(globalThis);
