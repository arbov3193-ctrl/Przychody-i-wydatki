// The screens. Game rules live in wheel.js, sudoku.js, durak.js and bridge.js; the drawings in art.js.
'use strict';
{
const { suit, card, back, bust, host, buzzer, bulbs, stage, table, wheel, icon, PINK, RU } = Art, B = Bridge, D = Durak;
const $ = (q) => document.querySelector(q), app = $('#app'), params = new URLSearchParams(location.search);
const rng = makeRng(Number(params.get('seed')) || (Date.now() ^ (Math.random() * 1e9)));
const clock = window.GAME_CLOCK || { now: () => performance.now() / 1000 };
const pl = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? b : c);
const mmss = (t) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');

// ---- what stays on the phone: choices, records, unfinished games
let mem = { opts: {}, rec: {}, stat: {}, cur: {}, mute: false };
try { mem = { ...mem, ...JSON.parse(localStorage.getItem('igry') || '{}') }; } catch (e) {}
const save = () => { try { localStorage.setItem('igry', JSON.stringify(mem)); } catch (e) {} };

// ---- sound
let ac = null, out = null;
function wake() { try { if (!ac) { ac = window.GAME_AUDIO || new (window.AudioContext || window.webkitAudioContext)(); out = ac.createGain(); out.connect(ac.destination); } if (ac.state === 'suspended') ac.resume(); } catch (e) {} }
function tone(f, d = 0.09, type = 'triangle', v = 1, at = 0) { if (!ac || mem.mute) return; const t = ac.currentTime + at, o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.value = f; g.gain.setValueAtTime(v * tune.volume, t); g.gain.exponentialRampToValueAtTime(0.001, t + d); o.connect(g).connect(out); o.start(t); o.stop(t + d); }
const snd = { tap: () => tone(520, 0.05), card: () => { tone(190, 0.06, 'square', 0.35); tone(120, 0.05, 'triangle', 0.8, 0.02); }, ok: (k = 0) => tone(440 * 2 ** ((k % 13) / 12), 0.14), bad: () => { tone(170, 0.16, 'sawtooth', 0.5); }, win: () => [0, 4, 7, 12, 16].forEach((k, i) => tone(440 * 2 ** (k / 12), 0.3, 'triangle', 1, i * 0.11)), lose: () => [7, 3, 0].forEach((k, i) => tone(220 * 2 ** (k / 12), 0.35, 'triangle', 1, i * 0.16)) };

// ---- the clock of the game: everything timed waits here, never on setTimeout
let queue = [], scr = 'main', modal = null, sel = null, msg = '', fresh = null, shake = 0, busy = false;
const later = (sec, fn) => queue.push({ t: sec, fn });
const say = (m) => { msg = m; $('#live').textContent = m.replace(/<[^>]*>/g, ''); };

// ---- the frame: 390 wide, as high as the phone allows, at least 690 between the insets
let H = 844, T = 50, E = 810, C = 760;
function fit() {
  const cs = getComputedStyle($('#inset')), it = Math.max(parseFloat(cs.paddingTop) || 0, 8), ib = Math.max((parseFloat(cs.paddingBottom) || 0) * 0.65, 14), w = innerWidth, h = innerHeight;
  const k = Math.min(w / 390, (h - it - ib) / 690); H = Math.ceil(h / k); T = Math.round(it / k); E = Math.round(H - ib / k); C = E - T;
  app.style.cssText = `height:${H}px;transform:scale(${k}) translateX(-50%)`; document.documentElement.style.setProperty('--k', k);
}
const head = (t, right = '') => `<header class="hd" style="top:${T}px">${scr === 'setup' ? `<button class="mn" data-a="back">${icon('back', 18)}Назад</button>` : '<button class="mn" data-a="menu">Меню</button>'}<h1>${t}</h1>${right}</header>`;
const helpBtn = `<button class="i" data-a="help" aria-label="Правила">${icon('help')}</button>`;
const btns = (html, up = 0) => `<div class="btns" style="top:${E - 60 - up}px">${html}</div>`;
const big = (t, a, x = '') => `<button class="big" data-a="${a}" data-main ${x}>${t}</button>`, sec = (t, a, x = '') => `<button class="sec" data-a="${a}" ${x}>${t}</button>`;

// ---- choices before a game
const LV = [['Новичок', 'tema'], ['Любитель', 'lena'], ['Мастер', 'mark'], ['Гуру', 'roza']];
const SET = {
  wheel: { name: 'Колесо чисел', cls: 'blue', def: { level: 1, time: 0 }, g: [['level', 'Сложность', 1, [['Лёгкий', '30 чисел, без спешки'], ['Средний', '60 чисел, классика'], ['Сложный', '90 чисел, мелкие ячейки'], ['Мастер', '60 чисел, колесо крутится']], 'lamp'], ['time', 'Время', 3, ['Без лимита', '5 минут', '3 минуты']]] },
  sudoku: { name: 'Судоку', cls: 'blue', def: { level: 1, check: 1, hints: 1 }, g: [['level', 'Сложность', 1, [['Лёгкий', 'открыто 45 цифр'], ['Средний', 'открыто 36 цифр'], ['Сложный', 'открыто 30 цифр'], ['Эксперт', 'открыто 26 цифр'], ['Мастер', 'открыто 23 цифры']], 'lamp'], ['check', 'Проверка ошибок', 3, ['Сразу', '3 ошибки', 'В конце']], ['hints', 'Подсказки', 3, ['Нет', '3 штуки', 'Без лимита']]] },
  durak: { name: 'Дурак', cls: 'green', def: { level: 1, kind: 0, deck: 1, players: 1 }, g: [['level', 'Как играют соперники', 4, LV, 'face'], ['kind', 'Вид игры', 2, [['Подкидной', 'Подкидывают карты того же достоинства'], ['Переводной', 'Атаку можно перевести на соседа'], ['Простой', 'Ходят и бьются без подкидывания'], ['Японский', 'Козырь бубны, пики бьют только пиками'], ['Парный 2 на 2', 'Играете в команде с партнёром'], ['С шулером', 'Можно хитрить и ловить соперника']], 'two'], ['deck', 'Колода', 3, ['24 карты', '36 карт', '52 карты']], ['players', 'Игроков за столом', 5, ['2', '3', '4', '5', '6']]] },
  kozel: { name: 'Козёл', cls: 'violet', def: { level: 1, trump: 0, goal: 0 }, g: [['level', 'Как играют за столом', 4, LV, 'face'], ['trump', 'Козырная масть', 2, [['Каждый раз новая', 'Меняется с каждой сдачей'], ['Всегда трефы', 'Одна на всю игру']], 'two'], ['goal', 'Играем до штрафа', 2, ['12', '6']]] },
  bridge: { name: 'Бридж', cls: 'red', def: { level: 1, kind: 0, sys: 1, tips: 0 }, g: [['level', 'Как играют за столом', 4, LV, 'face'], ['kind', 'Вид игры', 2, [['Роббер', 'Классика: до двух выигранных геймов'], ['Спортивный', '4 сдачи, сравнение с другим столом'], ['Мини-бридж', 'Без торговли, сразу розыгрыш'], ['Обучение', 'Подсказка к каждой заявке и ходу']], 'two'], ['sys', 'Система торговли', 2, ['Натуральная', 'Стандарт', 'Польский клуб', 'Точный клуб']], ['tips', 'Подсказки', 2, ['Включены', 'Выключены']]] },
};
const opt = (g) => (mem.opts[g] = { ...SET[g].def, ...mem.opts[g] });
let demo = null; // the wheel on the posters
const poster = () => demo || (demo = Wheel.cells(60, makeRng(7)));
function setup(g) {
  const S = SET[g], o = opt(g), wh = g === 'wheel', room = C - 60 - 62;
  const tight = C < 740, pic = wh ? Math.min(262, room - 400) : 0;
  let h = `<div class="scr ${S.cls}">${wh ? stage(H, T + 54 + pic + 4, T) + wheel(poster(), pic, `left:-14px;top:${T + 50}px`, 14) + host(pic + 44, `right:8px;top:${T + 48}px`) : ''}${head(S.name, helpBtn)}<div class="a" style="left:20px;right:20px;top:${T + (wh ? 60 + pic + 14 : 54)}px;height:${room - (wh ? pic + 20 : 0)}px;display:flex;flex-direction:column;justify-content:${wh ? 'flex-start' : 'space-evenly'};gap:${tight ? 6 : 12}px">`;
  for (const [k, label, cols, list, kind] of S.g) {
    h += `<section><h2 style="margin-bottom:${tight ? 4 : 7}px">${label}</h2><div style="display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));gap:8px">` + list.map((x, i) => {
      const [t, s] = Array.isArray(x) ? x : [x], no = (g === 'durak' && k === 'players' && ((o.deck === 0 && i > 2) || (o.kind === 4 && i !== 2))) || (g === 'bridge' && ((k === 'sys' && o.kind === 2) || (k === 'tips' && o.kind === 3)));
      const on = g === 'durak' && k === 'players' && o.kind === 4 ? i === 2 : g === 'bridge' && k === 'tips' && o.kind === 3 ? i === 0 : o[k] === i;
      const body = kind === 'face' ? bust(s, tight ? 54 : 66, 'margin:5px auto -4px') + `<b>${t}</b>` : kind === 'lamp' ? `<span><b>${t}</b><small>${s}</small></span>${bulbs(i + 1, list.length)}` : kind ? `<b>${t}</b><small>${s}</small>` : `<b>${t}</b>`;
      return `<button class="opt ${kind === 'lamp' ? 'two lamp' : kind || ''}" aria-pressed="${on}" data-a="set:${g}:${k}:${i}" ${no ? 'disabled' : ''}>${body}</button>`;
    }).join('') + '</div></section>';
  }
  const cur = mem.cur[g];
  return h + `</div>${btns((cur ? sec('Продолжить', 'go:' + g) : '') + big(cur ? 'Новая игра' : 'Играть', 'new:' + g))}</div>`;
}
// ---- main screen
const TILE = {
  sudoku: ['Судоку', '5 уровней', '#3a49d6', '#1c2690'], durak: ['Дурак', '6 видов игры', '#0e7a55', '#064a32'], kozel: ['Козёл', '2 на 2, до 12', '#6a2fa3', '#3b1465'], bridge: ['Бридж', 'с партнёром', '#a3235c', '#5c0d31'],
};
function tileArt(g, h) {
  const b = Math.max(56, Math.min(98, (h - 70) / 1.04)), at = (side, x, bt, rot = 0) => `position:absolute;${side}:${x}px;bottom:${bt}px;transform:rotate(${rot}deg)`, gd = [[5, 3, 0], [6, 0, 7], [0, 9, 8]], z = b * 0.5;
  if (g === 'sudoku') return `<svg class="a" aria-hidden="true" width="${b * 1.2}" height="${b * 1.2}" viewBox="0 0 126 126" style="${at('right', 8, -b * 0.22, -8)}"><rect x="4" y="8" width="120" height="118" rx="12" fill="#141a6b"/><rect width="120" height="118" rx="12" fill="#fff"/>${gd.map((q, y) => q.map((v, x) => `<g transform="translate(${6 + x * 36},${5 + y * 36})"><rect x="1" y="1" width="34" height="34" rx="5" fill="${v === 7 ? '#f7a6f3' : '#e4ecfd'}"/>${v ? `<text x="18" y="27" text-anchor="middle" font-size="26" fill="${v === 7 ? '#8f1488' : '#1b1d6b'}" style="font-family:Cond;font-weight:700">${v}</text>` : ''}</g>`).join('')).join('')}</svg>`;
  const [who, c1, c2] = { durak: ['mark', 17, 51], kozel: ['gena', 9, 44], bridge: ['roza', 49, 37] }[g];
  return card(c1, z, at('left', 14, -b * 0.08, -9)) + card(c2, z, at('left', 14 + z * 0.62, -b * 0.12, 8)) + bust(who, b, at('right', 4, -4));
}
function main() {
  const gap = 12, th = Math.max(112, Math.min(158, (C - 104) * 0.225)), g0 = E - 6 - th * 2 - gap, hy = g0 - 98 - 20, ws = Math.min(340, hy - T + 20), hh = Math.min(360, hy - T - 24);
  const tile = (g, i) => { const [t, d, bg, sh] = TILE[g]; return `<button class="tile" data-a="open:${g}" style="--i:${i + 1};left:${i % 2 ? 201 : 16}px;top:${g0 + (i >> 1) * (th + gap)}px;width:173px;height:${th}px;background:${bg};box-shadow:0 6px 0 ${sh}">${tileArt(g, th)}<b>${t}</b>${mem.cur[g] ? '<em>Продолжить</em>' : `<span>${d}</span>`}</button>`; };
  return `<div class="scr blue">${stage(H, hy + 30, T)}<div class="a turn" style="left:-58px;top:${hy - ws + 34}px;width:${ws}px;height:${ws}px">${wheel(poster(), ws, 'left:0;top:0', 14)}</div><div class="a bob" style="right:0;top:0;width:200px;height:${hy + 40}px">${host(hh, `right:10px;bottom:${28}px`)}</div><h1 class="a logo" style="left:20px;top:${T + 2}px">${[...'Игры'].map((c, i) => `<span style="--i:${i}">${c}</span>`).join('')}</h1><button class="a" data-a="mute" aria-label="${mem.mute ? 'Включить звук' : 'Выключить звук'}" style="right:12px;top:${T}px;width:44px;height:44px;display:grid;place-items:center">${icon(mem.mute ? 'mute' : 'sound', 28)}</button>
<button class="tile hero" data-a="open:wheel" data-main style="--i:0;left:16px;top:${hy}px;width:358px;height:98px;background:#fff;color:#10173f;box-shadow:0 6px 0 #7883cf"><b style="font-size:33px">Колесо чисел</b>${mem.cur.wheel ? '<em>Продолжить</em>' : '<span>Зажгите все лампочки</span>'}<i class="a" style="right:14px;top:-18px">${buzzer(112)}</i></button>${Object.keys(TILE).map(tile).join('')}</div>`;
}
// ---- the end of a game
function finish(g, win, title, rows, note) {
  delete mem.cur[g]; save(); fin = { g, win, title, rows, note }; queue = []; scr = 'end'; win ? snd.win() : snd.lose(); entering = !calm(); render(); entering = false;
}
let fin = { g: 'wheel', win: true, title: '', rows: [], note: '' };
function end() {
  const f = fin, ph = 22 + f.rows.length * 43 + (f.note ? 34 : 0), py = E - 142 - ph, hh = Math.min(380, py - T - 34), r = makeRng(3), cls = SET[f.g].cls, art = { wheel: () => wheel(poster(), Math.min(290, hh), `left:-30px;top:${T + 64}px`, f.win ? 60 : 20), sudoku: () => wheel(poster(), Math.min(290, hh), `left:-30px;top:${T + 64}px`, 0), kozel: () => bust('gena', 190, `position:absolute;left:10px;top:${py - 200}px`), durak: () => bust('lena', 190, `position:absolute;left:10px;top:${py - 200}px`), bridge: () => bust('roza', 190, `position:absolute;left:10px;top:${py - 200}px`) }[f.g]();
  const conf = f.win ? `<div class="conf">${Array.from({ length: 54 }, () => `<i style="left:${(r() * 380) | 0}px;top:${T + r() * (py - T) | 0}px;width:${6 + r() * 6 | 0}px;height:${10 + r() * 8 | 0}px;background:${['#e23bd6', '#ffe27a', '#ff8a1e', '#fff', '#5fd6c6'][r() * 5 | 0]};--d:${(r() * 0.45).toFixed(2)}s;--r:${r() * 80 - 40 | 0}deg;--x:${r() * 80 - 40 | 0}px"></i>`).join('')}</div>` : '';
  return `<div class="scr ${cls}">${stage(H, py + 20, T, cls === 'red')}${art}${host(hh + 40, `right:-6px;top:${T + 50}px`)}${conf}<h1 class="a" style="left:20px;right:20px;top:${T + 6}px;font-size:38px">${f.title}</h1><div class="panel" style="top:${py}px;height:${ph}px">${f.rows.map(([a, b]) => `<div class="l"><span>${a}</span><b>${b}</b></div>`).join('')}<div style="padding-top:10px;font-weight:600">${f.note || ''}</div></div>${btns(big('Ещё раз', 'new:' + f.g), 68)}${btns((f.win && opt(f.g).level < SET[f.g].g[0][3].length - 1 ? sec('Сложнее', 'harder:' + f.g) : sec('Настройки', 'open:' + f.g)) + sec('Другая игра', 'home'))}</div>`;
}
// ==== the wheel ============================================================================
const wtag = () => 'wheel' + mem.cur.wheel.level + '-' + [0, 300, 180].indexOf(mem.cur.wheel.limit);
let spin = 0, bad = 0;
function wheelScr() {
  const s = mem.cur.wheel, by = E - 108, sy = by - 28, dia = 382, wy = sy - dia - 14, my = Math.min(T + 54, wy - 104), hh = Math.max(190, Math.min(240, wy - T - 20)), z = s.n > 70 ? 0.03 : 0.04;
  const cells = s.cells.map((c) => {
    const q = c.P.map(([a, b]) => [(a + (c.x - a) * z + 100) * 1.7, (b + (c.y - b) * z + 100) * 1.7]), xs = q.map((p) => p[0]), ys = q.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0, pc = (v, o, d) => ((v - o) / d * 100).toFixed(1) + '%';
    return `<button data-n="${c.n}" aria-label="${c.n}" style="left:${x0.toFixed(1)}px;top:${y0.toFixed(1)}px;width:${w.toFixed(1)}px;height:${h.toFixed(1)}px;clip-path:polygon(${q.map((p) => pc(p[0], x0, w) + ' ' + pc(p[1], y0, h)).join()})"><span style="left:${pc((c.x + 100) * 1.7, x0, w)};top:${pc((c.y + 100) * 1.7, y0, h)}">${c.n}</span></button>`;
  }).join('');
  return `<div class="scr blue">${stage(H, by - 6, T)}<div class="a bob" style="right:0;top:${wy + 32 - hh}px;width:140px;height:${hh}px">${host(hh, 'right:2px;top:0')}</div><div class="a" style="right:0;width:134px;top:${wy + 26}px;height:300px;background:#0b0d3d;border-top:10px solid #5d6cf0"></div>${head('Колесо чисел')}
<div class="a" style="left:20px;top:${my + 4}px;width:216px;height:98px;padding:8px 16px;border-radius:16px;background:#fff;color:#10173f"><div id="wl" style="font-size:15px"></div><b id="wn" style="display:block;font-weight:800;font-size:58px;line-height:1;white-space:nowrap"></b></div><svg class="a" aria-hidden="true" width="26" height="24" style="left:230px;top:${my + 36}px"><path d="M0 0l26 14L0 24z" fill="#fff"/></svg>
<div class="a" style="left:4px;top:${wy + 10}px;width:382px;height:382px;border-radius:50%;background:#0b0d3d"></div><div class="a" style="left:4px;top:${wy}px;width:382px;height:382px;border-radius:50%;background:radial-gradient(circle,#fff 0 172px,#3b46c4 173px)">${Array.from({ length: 60 }, (_, k) => `<i class="a" data-l="${k}" style="width:9px;height:9px;border-radius:50%;left:${(186.5 + 182 * Math.sin(k * Math.PI / 30)).toFixed(1)}px;top:${(186.5 - 182 * Math.cos(k * Math.PI / 30)).toFixed(1)}px"></i>`).join('')}</div>
<div class="a cells n${s.n}" id="cells" style="left:25px;top:${wy + 21}px;width:340px;height:340px">${cells}</div>
<div class="a sb" style="left:20px;right:20px;top:${sy}px;font-size:15px"><span id="wf"></span><span id="wm"></span><span id="wt"></span></div>
<div class="a sb" style="left:20px;right:20px;top:${by}px;align-items:flex-end"><button class="sec" style="flex:none;width:100px;height:48px;font-size:19px;margin-bottom:6px" data-a="restart">Заново</button><div class="c"><button data-a="whint" aria-label="Подсказка" style="display:block;margin:auto">${buzzer(116)}</button><div id="wh" style="font-size:14px;margin-top:5px"></div></div><button class="sec" id="wp" style="flex:none;width:100px;height:48px;font-size:19px;margin-bottom:6px" data-a="pause"></button></div></div>`;
}
let paused = false;
function wheelDraw() {
  const s = mem.cur.wheel; if (!s || scr !== 'wheel') return; const el = $('#cells'); if (!el) return;
  for (const b of el.children) { const n = +b.dataset.n; b.style.background = n === bad ? '#ffb37a' : n < s.next ? PINK[n % 3] : ''; b.classList.toggle('tip', n === s.tip); }
  const lit = Math.floor((s.next - 1) / s.n * 60); document.querySelectorAll('[data-l]').forEach((i) => { i.style.background = +i.dataset.l < lit ? '#ffe27a' : '#6a76dc'; });
  el.style.visibility = paused ? 'hidden' : ''; $('#wl').textContent = paused ? 'Пауза, числа спрятаны' : 'Найдите число'; $('#wn').textContent = paused ? '…' : s.next; $('#wf').textContent = `Найдено ${s.next - 1} из ${s.n}`; $('#wm').textContent = 'Ошибок ' + s.miss; $('#wh').textContent = 'Подсказка: ' + s.hints; $('#wp').textContent = paused ? 'Дальше' : 'Пауза'; wheelTime();
}
function wheelTime() { const s = mem.cur.wheel, e = $('#wt'); if (e) e.textContent = s.limit ? 'Осталось ' + mmss(Math.max(0, Math.ceil(s.limit - s.t))) : mmss(s.t); }
function wheelHit(n) {
  const s = mem.cur.wheel; if (paused || !s) return; const r = Wheel.hit(s, n); if (!r) return;
  if (r === 'miss') { snd.bad(); bad = n; later(0.4, () => { bad = 0; wheelDraw(); }); } else snd.ok(s.next - 2);
  if (r === 'win') return wheelEnd(true); save(); wheelDraw();
  const cell = app.querySelector(`[data-n="${n}"] span`); if (r === 'miss') pop(cell, [{ translate: '0 0' }, { translate: '-6px 0' }, { translate: '6px 0' }, { translate: '0 0' }], 240); else { pop(cell, [{ scale: 0.5 }, { scale: 1.9 }, { scale: 1 }], 380); pop($('#wn'), [{ translate: '0 26px', opacity: 0 }, { translate: '0 0', opacity: 1 }]); pop($('.bob'), [{ translate: '0 0' }, { translate: '0 -9px' }, { translate: '0 0' }], 300); }
}
function wheelEnd(win) {
  const s = mem.cur.wheel, k = wtag(), old = mem.rec[k], best = win && (!old || s.t < old); if (best) mem.rec[k] = Math.round(s.t * 10) / 10;
  finish('wheel', win, win ? 'Колесо собрано!' : 'Время вышло', [win ? ['Время', mmss(s.t)] : ['Найдено', `${s.next - 1} из ${s.n}`], [best && old ? 'Прошлый рекорд' : 'Рекорд', old || best ? mmss(old || s.t) : 'пока нет'], ['Ошибки', s.miss]], win ? (best ? (old ? 'Новый рекорд!' : 'Первый рекорд записан') : 'Рекорд пока держится') : 'Ещё немного, и получится');
}
// ==== sudoku ================================================================================
const SL = ['Лёгкий', 'Средний', 'Сложный', 'Эксперт', 'Мастер'];
function sudokuScr() {
  const s = mem.cur.sudoku, sl = s.sel, R = (sl / 9) | 0, K = sl % 9, cur = s.v[sl], keyH = Math.min(60, 48 + (C - 690) / 6), ky = E - keyH * 2 - 16, ty = ky - 56, my = ty - 28, gy = T + 122, side = Math.min(366, my - gy - 14), gx = (390 - side) / 2;
  const cells = s.v.map((v, i) => { const r = (i / 9) | 0, c = i % 9, n = s.notes[i], wrong = v && v !== s.sol[i] && (s.check < 2 || s.bad), near = r === R || c === K || Sudoku.PEERS[sl].includes(i); return `<button data-a="cell:${i}" aria-label="Ряд ${r + 1}, столбец ${c + 1}: ${v || (n && n.length ? 'заметки ' + n.join(' ') : 'пусто')}" class="${s.given[i] ? 'g ' : ''}${c % 3 === 2 && c < 8 ? 'r ' : ''}${r % 3 === 2 && r < 8 ? 'b ' : ''}${i === sl ? 'sel' : wrong ? 'bad' : cur && v === cur ? 'same' : near ? 'near' : ''}">${v || (n && n.length ? `<i>${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => `<span>${n.includes(d) ? d : '&nbsp;'}</span>`).join('')}</i>` : '')}</button>`; }).join('');
  const full = (d) => s.v.filter((v, i) => v === d && (s.check > 1 || v === s.sol[i])).length === 9;
  return `<div class="scr blue">${stage(H, my - 8, T)}${head('Судоку', `<span style="font-size:15px;padding-right:12px">${SL[s.level]}</span>`)}<div class="a sb" style="left:20px;right:20px;top:${T + 52}px;font-size:15px"><span>Осталось ${s.v.filter((x) => !x).length}</span><span>${s.check > 1 ? 'Проверка в конце' : s.check ? `Ошибки ${s.err} из ${tune.sudoku_lives}` : 'Ошибок ' + s.err}</span><span id="st">${mmss(s.t)}</span></div>
<div class="a" style="left:${gx - 8}px;top:${gy - 38}px;width:${side + 16}px;height:${side + 50}px;border-radius:18px;background:#3b46c4;box-shadow:0 9px 0 #0b0d3d"></div><div class="a sb" style="left:${gx + 16}px;right:${gx + 16}px;top:${gy - 25}px">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => `<i style="width:12px;height:12px;border-radius:50%;background:${full(d) ? '#ffe27a' : '#5560bd'}"></i>`).join('')}</div>
<div class="grid ${shake ? 'shake' : ''}" style="left:${gx}px;top:${gy}px;width:${side}px;height:${side}px">${cells}</div><div class="a c" style="left:12px;right:12px;top:${my + 2}px;font-size:15px">${msg || 'Выберите клетку и цифру'}</div>
<div class="a" style="left:12px;right:12px;top:${ty}px;display:grid;grid-template-columns:repeat(4,1fr);gap:8px">${[['Отменить', 'undo', s.hist.length], ['Заметки', 'notes', 1, s.note], [s.hints > 9 ? 'Помощь' : 'Помощь ' + s.hints, 'shint', s.hints], ['Заново', 'sreset', 1]].map(([t, a, ok, on]) => `<button class="key t ${on ? 'on' : ''}" style="height:44px" data-a="${a}" ${on !== undefined ? `aria-pressed="${on}"` : ''} ${ok ? '' : 'disabled'}>${t}</button>`).join('')}</div>
<div class="a" style="left:12px;right:12px;top:${ky}px;display:grid;grid-template-columns:repeat(5,1fr);gap:10px 8px">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => `<button class="key" style="height:${keyH}px" data-a="num:${d}" aria-label="Цифра ${d}" ${full(d) ? 'disabled' : ''}>${d}</button>`).join('')}<button class="key" style="height:${keyH}px;font-size:18px;background:#ff8a1e;color:#10173f;box-shadow:0 5px 0 #a84a08" data-a="num:0">Стереть</button></div></div>`;
}
function sudokuDid(r) {
  const s = mem.cur.sudoku; shake = 0;
  if (r === 'win' || r === 'lose') { const k = 'sudoku' + s.level, win = r === 'win', old = mem.rec[k], best = win && (!old || s.t < old); if (best) mem.rec[k] = Math.floor(s.t); return finish('sudoku', win, win ? 'Судоку решено!' : 'Три ошибки', [['Уровень', SL[s.level]], ['Время', mmss(s.t)], ['Рекорд', mem.rec[k] ? mmss(mem.rec[k]) : 'пока нет']], win ? (best ? 'Новый рекорд!' : 'Отличная работа') : 'Попробуйте новое поле'); }
  if (r === 'bad') { snd.bad(); shake = 1; msg = 'Эта цифра сюда не подходит'; } else if (r === 'given') msg = 'Эта цифра открыта с начала'; else if (r === 'full') { s.bad = 1; const n = s.v.filter((x, i) => x !== s.sol[i]).length; msg = `Поле заполнено, неверных цифр: ${n}`; snd.bad(); } else { msg = ''; if (r) snd.tap(); }
  if (r !== 'full' && r !== 'given' && r) s.bad = 0; say(msg); save(); render(); shake = 0; if (r === 'ok' || r === 'bad') pop(app.querySelector('.grid .sel'), [{ scale: 0.55 }, { scale: 1.12 }, { scale: 1 }]);
  if (r === 'ok') { const v = s.v[s.sel]; if (s.v.filter((x, i) => x === v && x === s.sol[i]).length === 9) [...app.querySelectorAll('.grid .same,.grid .sel')].forEach((e, i) => pop(e, [{ scale: 1 }, { scale: 1.25, background: '#ffe27a' }, { scale: 1 }], 420 + i * 45)); }
}
// ==== «Дурак» ===============================================================================
const CAST = { tema: 'Тёма', lena: 'Лена', mark: 'Марк', roza: 'Роза', gena: 'Гена' };
const DN = ['Подкидной дурак', 'Переводной дурак', 'Простой дурак', 'Японский дурак', 'Дурак 2 на 2', 'Дурак с шулером'];
const nm = (s, p) => (p ? CAST[s.who[p]] : 'Вы');
function durakNew() { const o = opt('durak'), s = D.create({ ...o, players: o.players + 2 }, rng), first = LV[o.level][1], rest = Object.keys(CAST).filter((k) => k !== first); s.who = [null, first, ...rest]; s.k = o.kind; return s; }
const sortHand = (s) => s.hands[0].slice().sort((a, b) => (D.suit(a) === s.trump) - (D.suit(b) === s.trump) || D.rank(a) - D.rank(b) || a - b);
function durakScr() {
  const s = mem.cur.durak, me = D.actor(s) === 0, L = me ? D.legal(s) : [], h = sortHand(s), n = h.length, ot = [...Array(s.n).keys()].slice(1), m = ot.length, two = n > 9, cw = two ? 60 : 76;
  const by = E - 60, hy = by - 12 - (two ? 150 : 122), my = hy - 62, ty = T + 176, th = my - ty - 36, bw = [0, 150, 150, 112, 92, 76][m];
  const slot = 390 / m, people = ot.map((p, i) => { const x = slot * i + slot / 2, w = Math.min(slot - 6, 124); return bust(s.who[p], bw, `position:absolute;left:${x - bw / 2}px;top:${ty - 8 - bw * 0.87}px;${s.out[p] ? 'opacity:.45' : ''}`); }).join('');
  const plates = ot.map((p, i) => { const x = slot * i + slot / 2, w = Math.min(slot - 6, 124), k = s.hands[p].length, on = D.actor(s) === p; return `<div data-seat="${p}" class="plate ${on ? 'on' : ''}" style="left:${x - w / 2}px;width:${w}px;top:${ty - 20}px"><b>${nm(s, p)}${D.mate(s, 0, p) ? ' с вами' : ''}</b><span>${s.out[p] ? 'без карт' : k + pl(k, ' карта', ' карты', ' карт')}</span></div>` + (m < 4 && !s.out[p] ? `<div class="a" style="left:${x - (24 + (Math.min(k, 6) - 1) * 13) / 2}px;top:${ty + 28}px;display:flex">${Array.from({ length: Math.min(k, 6) }, (_, j) => back(24, j ? 'margin-left:-11px' : '')).join('')}</div>` : ''); }).join('');
  const N = s.table.length, small = N > 3, pw = N > 3 ? 48 : N > 2 ? 54 : 66, cx = 258, cyc = ty + (m < 4 ? 66 : 42) + (th - (m < 4 ? 78 : 60)) / 2, cols = small ? 3 : Math.max(N, 1), gapx = small ? 74 : N > 2 ? 76 : 100, ph = pw * 1.42 + 18, rows = small ? 2 : 1;
  const pairs = s.table.map((t, i) => { const x = cx + ((i % cols) - (cols - 1) / 2) * gapx - (pw + 16) / 2, y = cyc + (((i / cols) | 0) - (rows - 1) / 2) * (ph + 2) - ph / 2, hot = s.k === 5 && sel === 't' + i; return `<button class="a" data-a="pair:${i}" ${s.k === 5 && !s.over ? '' : 'disabled'} aria-label="Карты на столе ${i + 1}" style="left:${x}px;top:${y}px;width:${pw + 16}px;height:${ph}px;${hot ? 'outline:3px solid #ff8a1e;outline-offset:4px;border-radius:8px' : ''}"><span class="a" data-fly="${t.a}" style="left:0;top:0">${card(t.a, pw)}</span>${t.d !== null ? `<span class="a" style="left:14px;top:16px;transform:rotate(8deg)"><span data-fly="${t.d}" style="display:block">${card(t.d, pw)}</span></span>` : ''}</button>`; }).join('');
  const dy = cyc - 50, deck = s.deck.length ? `${s.trump === D.suit(s.tcard) ? card(s.tcard, 48, `position:absolute;left:58px;top:${dy}px;transform:rotate(-90deg)`) : ''}${s.deck.length > 1 ? back(48, `position:absolute;left:30px;top:${dy + 4}px`) + `<span class="a" data-deck style="left:30px;top:${dy}px">${back(48)}</span>` : ''}` : '';
  const row = (a, y) => { const k = a.length, step = Math.min(cw - (k > 5 ? 0 : 2), (366 - cw) / Math.max(1, k - 1)), x0 = 195 - (step * (k - 1) + cw) / 2; return a.map((c, i) => { const ok = L.some((q) => q.c === c), rot = two ? 0 : (i - (k - 1) / 2) * Math.min(4, 24 / k), arc = two ? 0 : Math.abs(i - (k - 1) / 2) ** 2 * 1.6; return `<button data-a="pick:${c}" aria-label="${cname(c)}" aria-pressed="${sel === c}" ${me && !ok ? 'class="dim"' : ''} style="left:${x0 + i * step}px;top:${y + Math.min(arc, 16)}px;transform:translateY(${sel === c ? -18 : 0}px) rotate(${rot}deg)">${card(c, cw)}</button>`; }).join(''); };
  const half = Math.ceil(n / 2), hand = two ? row(h.slice(0, half), hy) + row(h.slice(half), hy + 58) : row(h, hy + 8);
  const [t1, t2, bs] = durakSay(s, L);
  return `<div class="scr blue">${stage(H, ty + 90, T)}${head(DN[s.k])}${people}${table(ty, th, '#128a5f', '#0b5c40')}${plates}${deck}<div class="a row" style="left:24px;top:${dy + 78}px;font-size:14px;gap:5px">Козырь <span style="background:#fff;border-radius:4px;padding:2px">${suit(s.trump, 15)}</span></div><div class="a" style="left:24px;top:${dy + 98}px;font-size:14px">${s.deck.length ? 'В колоде ' + s.deck.length : 'Колода пуста'}</div>${pairs}
<div class="a c" style="left:12px;right:12px;top:${my}px"><b style="font-size:22px;line-height:1.15;display:block">${t1}</b><span style="font-size:15px">${t2}</span></div><div class="hand">${hand}</div>${btns(bs)}</div>`;
}
const cname = (c) => RU[c % 13] + ' ' + B.NAMES[(c / 13) | 0], cpic = (c) => `${RU[c % 13]}${suit((c / 13) | 0, 20, '', D.suit(c) === 1 || D.suit(c) === 2 ? '#a3122f' : '#10173f')}`;
function durakSay(s, L) { // the two lines over the hand and the buttons
  const p = D.actor(s), one = typeof sel === 'number' ? L.filter((q) => q.c === sel) : [], beat = one.find((q) => q.t === 'beat' && !q.cheat) || one.find((q) => q.t === 'beat'), tr = one.find((q) => q.t === 'transfer'), pl1 = one.find((q) => q.t === 'play');
  const nag = s.k === 5 && typeof sel === 'string' ? sec('Поймать!', 'catch') : '';
  if (s.over) return ['Партия окончена', '', ''];
  if (p === -1) return [s.taking ? `${nm(s, s.def)} ${s.def ? 'берёт' : 'берёте'} карты` : 'Бито', s.k === 5 ? 'Обман? Нажмите карту на столе' : msg, s.k === 5 ? nag + big('Дальше', 'bout') : ''];
  if (p !== 0) return [s.out[0] ? 'Вы вышли, игра идёт' : `${nm(s, p)} думает`, msg, nag];
  if (!s.table.length) return ['Ваш ход', msg || `Отбивается ${nm(s, s.def)}`, big(pl1 ? 'Ходить ' + cpic(sel) : 'Выберите карту', 'do:play', pl1 ? '' : 'disabled')];
  if (p === s.def) return ['Отбивайтесь', msg || (L.length === 1 ? 'Бить нечем' : L.some((q) => q.t === 'transfer') ? 'Можно побить или перевести' : `Ходит ${nm(s, s.att)}`), nag + sec('Беру', 'do:take') + (tr ? sec('Перевести', 'do:transfer') : '') + (L.length > 1 ? big(beat ? (beat.cheat ? 'Схитрить ' : 'Бить ') + cpic(sel) : tr ? 'Не бьёт' : 'Выберите карту', 'do:beat', beat ? '' : 'disabled') : '')];
  return [s.taking ? `${nm(s, s.def)} берёт карты` : 'Можно подкинуть', msg || `На столе ${s.table.length} из ${s.limit}`, nag + sec(s.taking ? 'Хватит' : 'Бито', 'do:pass') + big(pl1 ? (pl1.cheat ? 'Схитрить ' : 'Подкинуть ') + cpic(sel) : 'Выберите карту', 'do:play', pl1 ? '' : 'disabled')];
}
let auto = false; // a move the game will make by itself if the player does nothing
const autoStop = () => { if (auto) { queue = []; auto = busy = false; } };
const autoGo = (fn) => { if (sel !== null) return; auto = busy = true; later(tune.cheat_wait, () => { auto = busy = false; fn(); }); };
function durakRun() { // moves the table on until it is the player's turn
  const s = mem.cur.durak; if (!s || scr !== 'durak' || busy) return; const p = D.actor(s);
  if (p === 0) { if (s.k === 5 && s.table.length && p !== s.def && D.legal(s).every((q) => q.t === 'pass' || q.cheat)) autoGo(() => durakDo(0, { t: 'pass' })); return; }
  if (p === -1) { if (s.k === 5) return autoGo(durakEnd); busy = true; later(tune.bout_pause, () => { busy = false; durakEnd(); }); return; }
  busy = true; later(s.out[0] ? 0.25 : tune.ai_pause, () => { busy = false; const m = D.choose(s, rng); durakDo(p, m); });
}
function durakDo(p, m) {
  const s = mem.cur.durak, name = nm(s, p); if (m.c !== undefined) launch(m.c, p); D.apply(s, m); fresh = m.c; if (p === 0 || !s.hands[0].includes(sel)) sel = null;
  msg = p === 0 ? '' : m.t === 'take' ? `${name} берёт карты` : m.t === 'pass' ? `${name}: ${s.taking ? 'хватит' : 'бито'}` : m.t === 'transfer' ? `${name} переводит на ${s.def ? { Тёма: 'Тёму', Лена: 'Лену', Марк: 'Марка', Роза: 'Розу', Гена: 'Гену' }[nm(s, s.def)] : 'вас'}` : m.t === 'beat' ? `${name} отбивает` : s.table.length > 1 ? `${name} подкидывает` : `Ходит ${name}`;
  m.c === undefined ? snd.tap() : snd.card(); say(msg);
  if (m.cheat) for (let q = 1; q < s.n; q++) if (q !== p && !D.mate(s, q, p) && !s.out[q] && rng() < (p ? 0.12 : [0.25, 0.4, 0.55, 0.7][s.level])) { busy = true; later(0.8, () => { busy = false; const i = s.table.findIndex((t) => t.d === m.c || t.a === m.c); if (i >= 0) { D.accuse(s, q, i); snd.bad(); say(p ? `${nm(s, q)} ловит обман: ${name} берёт две карты` : `${nm(s, q)} ловит вас: карта вернулась, плюс две из колоды`); } save(); render(); durakRun(); }); break; }
  save(); render(); durakRun();
}
function durakEnd() {
  const s = mem.cur.durak, d = s.def; gather(s.taking ? d : null); const took = D.end(s); fresh = null; sel = null; snd.card();
  if (s.over) { const lost = s.over.lost, me = lost.includes(0), draw = !lost.length, st = (mem.stat.durak ||= { w: 0, n: 0 }); st.n++; if (!me && !draw) st.w++; return finish('durak', !me && !draw, draw ? 'Ничья' : me ? 'Вы в дураках' : 'Вы не дурак!', [['Вид игры', SET.durak.g[1][3][s.k][0]], ['Дурак', draw ? 'никто' : lost.map((p) => nm(s, p)).join(' и ')], ['Ваши победы', `${st.w} из ${st.n}`]], LV[s.level][0] + ' за столом'); }
  say(took ? `${nm(s, d)} ${d ? 'забирает' : 'забираете'} карты` : 'Бито'); save(); render(); durakRun();
}
// ==== «Козёл» ===============================================================================
const kn = (s, p) => (p ? CAST[s.who[p]] : 'Вы');
function kozelNew() { const o = opt('kozel'), s = Kozel.create(o, rng), first = LV[o.level][1], rest = Object.keys(CAST).filter((k) => k !== first && k !== 'gena'); s.who = [null, first, 'gena', rest[0]]; return s; }
const kSort = (s) => { const v = (c) => (Kozel.isTrump(s, c) ? 1000 : [0, 1, 0, 2][(c / 13) | 0] * 100 + ((c / 13) | 0) * 50) + Kozel.power(s, c, Kozel.group(s, c)); return s.hands[0].slice().sort((a, b) => v(b) - v(a)); };
const kMine = (s) => !s.res && s.turn === 0 && s.trick.length < 4;
function kozelScr() {
  const s = mem.cur.kozel; if (s.res) return kozelScore(s);
  const me = kMine(s), L = me ? Kozel.legal(s) : [], h = kSort(s), by = E - 60, hy = by - 126, my = hy - 54, ty = T + 160, th = my - ty - 32, bw = 100, z = Math.min(1.1, (th - 74) / 150), cy = ty + th - 158 * z - 14;
  const at = [[195 - 27 * z, 80 * z], [195 - 93 * z, 40 * z], [195 - 27 * z, 0], [195 + 39 * z, 40 * z]], win = s.trick.length ? Kozel.winner(s).c : -1;
  const people = [1, 2, 3].map((p) => bust(s.who[p], bw, `position:absolute;left:${[0, 65, 195, 325][p] - bw / 2}px;top:${ty - 8 - bw * 0.87}px`)).join('');
  const plates = [1, 2, 3].map((p) => `<div data-seat="${p}" class="plate ${s.trick.length < 4 && s.turn === p ? 'on' : ''}" style="left:${[0, 65, 195, 325][p] - 60}px;width:120px;top:${ty - 20}px"><b>${kn(s, p)}</b><span>${p === 2 ? 'партнёр' : 'соперник'}</span></div>`).join('');
  const tk = s.trick.map((t) => `<span class="a" style="left:${at[t.p][0]}px;top:${cy + at[t.p][1]}px;transform:rotate(${[0, -7, 0, 7][t.p]}deg);${t.c === win ? 'outline:3px solid #ffb31f;outline-offset:1px;border-radius:9px' : ''}"><span data-fly="${t.c}" style="display:block">${card(t.c, 54 * z)}</span></span>`).join('');
  const cw = 68, k = h.length, step = Math.min(cw + 2, (370 - cw) / Math.max(1, k - 1)), x0 = 195 - (step * (k - 1) + cw) / 2;
  const hand = h.map((c, i) => `<button data-a="pick:${c}" aria-label="${cname(c)}" aria-pressed="${sel === c}" class="${me && !L.includes(c) ? 'dim' : ''}" style="left:${x0 + i * step}px;top:${hy + 14}px;transform:translateY(${sel === c ? -16 : 0}px)">${card(c, cw)}</button>`).join('');
  return `<div class="scr blue">${stage(H, ty + 80, T)}${head('Козёл', `<span style="font-size:15px">Штраф ${s.fine[0]} : ${s.fine[1]}</span>`)}${people}${table(ty, th, '#128a5f', '#0b5c40')}${plates}
<div class="a" style="left:22px;top:${ty + th / 2 - 34}px;font-size:14px">Козырь<div style="background:#fff;border-radius:6px;padding:4px;width:32px;margin-top:3px">${suit(s.trump, 24)}</div></div><div class="a" style="left:22px;top:${ty + th - 74}px;font-size:14px">Мы<br><b data-pts="0" style="display:inline-block;font-size:28px;line-height:1">${s.pts[0]}</b></div><div class="a" style="right:22px;text-align:right;top:${ty + th - 74}px;font-size:14px">Они<br><b data-pts="1" style="display:inline-block;font-size:28px;line-height:1">${s.pts[1]}</b></div>${tk}
<div class="a c" style="left:12px;right:12px;top:${my}px"><b style="font-size:22px;line-height:1.15;display:block">${me ? (s.trick.length ? 'Ваш ход' : 'Ходите первым') : s.trick.length > 3 ? 'Взятка' : `Ходит ${kn(s, s.turn)}`}</b><span style="font-size:15px">${msg || (me && s.trick.length && L.length < k ? (Kozel.isTrump(s, s.trick[0].c) ? 'Нужен козырь' : `Нужны ${['трефы', 'бубны', 'черви', 'пики'][(s.trick[0].c / 13) | 0]}`) : '')}</span></div><div class="hand">${hand}</div>${btns(big(me && L.includes(sel) ? 'Сыграть ' + cpic(sel) : 'Выберите карту', 'kplay', me && L.includes(sel) ? '' : 'disabled'))}</div>`;
}
function kozelScore(s) {
  const r = s.res, rows = [['Очки', `мы ${s.pts[0]} : ${s.pts[1]} они`], ['Взятки', `${s.taken[0]} : ${s.taken[1]}`], ['Штраф за сдачу', r.lost < 0 ? 'никому' : `${r.lost ? 'им' : 'нам'} ${r.fine}`], [`Штраф, игра до ${s.goal}`, `${s.fine[0]} : ${s.fine[1]}`]], ph = rows.length * 41 + 22, py = E - 90 - ph;
  return `<div class="scr violet">${stage(H, py + 20, T)}${head('Сдача ' + s.n)}${host(Math.min(380, py - T - 30), `right:0;bottom:${H - py - 20}px`)}${bust('gena', 150, `position:absolute;left:14px;top:${py - 158}px`)}<h1 class="a" style="left:20px;top:${T + 60}px;width:220px;font-size:34px;line-height:1.05">${r.lost < 0 ? 'Поровну! Следующая вдвойне' : r.lost ? 'Сдача наша!' : 'Сдача у них'}</h1><div class="panel" style="top:${py}px;height:${ph}px">${rows.map(([a, b]) => `<div class="l"><span>${a}</span><b style="font-size:21px">${b}</b></div>`).join('')}</div>${btns(big(Kozel.done(s) ? 'Итог' : 'Следующая сдача', 'knext'))}</div>`;
}
function kozelRun() {
  const s = mem.cur.kozel; if (!s || scr !== 'kozel' || busy || s.res) return;
  if (s.trick.length === 4) { busy = true; later(tune.bout_pause, () => { busy = false; gather(Kozel.winner(s).p); const { w, v } = Kozel.sweep(s); fresh = null; say(`${w % 2 ? 'Взяли они' : 'Взяли мы'}, ${v} ${pl(v, 'очко', 'очка', 'очков')}`); w % 2 ? snd.tap() : snd.ok(s.taken[0]); if (Kozel.over(s)) { Kozel.settle(s); msg = ''; s.res.lost === 0 ? snd.lose() : snd.win(); } save(); render(); award(w % 2, v); kozelRun(); }); return; }
  if (kMine(s)) { const L = Kozel.legal(s); if (!L.includes(sel)) sel = L.length === 1 ? L[0] : null; render(); return; }
  busy = true; later(tune.ai_pause, () => { busy = false; kozelCard(s, Kozel.choose(s, rng)); });
}
function kozelCard(s, c) { launch(c, s.turn); fresh = c; sel = null; msg = ''; $('#live').textContent = `${kn(s, s.turn)}: ${cname(c)}`; Kozel.play(s, c); snd.card(); save(); render(); kozelRun(); }
function kozelNext(s) {
  if (!Kozel.done(s)) { Kozel.deal(s, rng); msg = ''; sel = null; save(); render(); return kozelRun(); }
  const win = s.fine[0] < s.fine[1], st = (mem.stat.kozel ||= { w: 0, n: 0 }); st.n++; if (win) st.w++;
  finish('kozel', win, win ? 'Козлы они!' : 'Вы козлы', [['Штраф', `${s.fine[0]} : ${s.fine[1]}`], ['Сыграно сдач', s.n], ['Ваши победы', `${st.w} из ${st.n}`]], LV[s.level][0] + ' за столом');
}
// ==== bridge ================================================================================
const SEAT = ['Вы', 'Запад', 'Север', 'Восток'], BC = ['', 'mark', 'roza', 'tema'], RED = '#d41f45';
const sym = (b, w = 18, light) => (b === 0 ? 'Пас' : b === B.X ? 'Контра' : b === B.XX ? 'Рекон.' : B.str(b) === 4 ? B.lev(b) + ' БК' : B.lev(b) + suit(B.str(b), w, '', light ? '#fff' : ''));
const words = (l, s) => `${l} ${B.NAMES[s]}`;
function bridgeNew() { const o = opt('bridge'); return bridgeDeal({ ...o, tips: o.kind === 3 || o.tips === 0, n: 0, dealer: (rng() * 4) | 0, below: [0, 0], above: [0, 0], games: [0, 0], sum: 0, log: [] }); }
function bridgeDeal(m) {
  m.n++; m.dealer = (m.dealer + 1) % 4; m.hands = B.deal(rng); m.vul = m.kind === 1 ? [[false, false], [true, false], [false, true], [true, true]][(m.n - 1) % 4] : m.kind === 0 ? [m.games[0] > 0, m.games[1] > 0] : [false, false]; m.a = { dealer: m.dealer, calls: [], sys: m.sys }; m.g = null; m.k = null; m.res = null; m.pick = { l: 1, s: 4 }; m.phase = 'bid'; m.info = null;
  if (m.kind === 2) { const p = m.hands.map((h) => B.measure(h).hcp); let sd = p[0] + p[2] === 20 ? m.dealer % 2 : p[0] + p[2] > 20 ? 0 : 1; const d = p[sd] >= p[sd + 2] ? sd : sd + 2; m.pts = p; m.decl = d; m.phase = 'pick'; m.pick = d % 2 ? null : { l: 1, s: 4 }; }
  return m;
}
const ourTurn = (m) => (m.phase === 'bid' ? B.status(m.a).turn === 0 : m.phase === 'pick' ? m.decl % 2 === 0 : m.phase === 'play' && m.g.trick.length < 4 && (m.g.turn === 0 || (m.g.turn === 2 && m.k.decl % 2 === 0)));
const three = (y, w = 98) => bust('mark', w, `position:absolute;left:6px;top:${y + 6}px`) + bust('roza', w + 6, `position:absolute;left:${195 - w / 2 - 3}px;top:${y}px`) + bust('tema', w, `position:absolute;left:${384 - w}px;top:${y + 6}px`);
const plate3 = (y, sub, turn) => [1, 2, 3].map((p) => `<div data-seat="${p}" class="plate ${turn === p ? 'on' : ''}" style="left:${[0, 6, 144, 282][p]}px;width:102px;top:${y}px"><b>${SEAT[p]}</b><span>${sub[p]}</span></div>`).join('');
function cards13(h, y, fn) { const a = h.length > 7 ? [h.slice(0, Math.ceil(h.length / 2)), h.slice(Math.ceil(h.length / 2))] : [[], h]; return a.map((r, j) => r.map((c, i) => fn(c, 195 - (r.length * 52 - 2) / 2 + i * 52, y + j * 74)).join('')).join(''); }
const cols = (h, room, y, w = 52, tr = 3) => { const g = [3, 2, 1, 0].sort((a, b) => (b === tr) - (a === tr) || b - a).map((s) => h.filter((c) => D.suit(c) === s)).filter((x) => x.length), ch = Math.round(w * 1.42), step = Math.max(w * 0.38, Math.min(18, (room - ch) / Math.max(1, ...g.map((q) => q.length - 1)))); return `<div class="a" style="left:0;right:0;top:${y}px;display:flex;justify-content:center;gap:12px">${g.map((q) => `<div>${q.map((c, i) => card(c, w, i ? `margin-top:${step - ch}px` : '')).join('')}</div>`).join('')}</div>`; };
function bridgeScr() { const m = mem.cur.bridge; return m.phase === 'score' ? bridgeScore(m) : m.phase === 'play' ? bridgePlay(m) : bridgeBid(m); }
function bridgeBid(m) {
  const pick = m.phase === 'pick', st = pick ? { top: 0, turn: m.decl, dbl: 1 } : B.status(m.a), mine = ourTurn(m), by = E - 60, hy = by - 158, box = hy - 128, tipY = box - 46, ty = T + 126, th = tipY - ty - 32, pk = m.pick || { l: 1, s: 4 }, b = B.bid(pk.l, pk.s), can = (x) => mine && (pick || B.allowed(m.a, x));
  let body, sub = ['', 'соперник', 'партнёр', 'соперник'];
  if (pick) { sub = SEAT.map((_, p) => m.pts[p] + pl(m.pts[p], ' очко', ' очка', ' очков')); body = m.decl % 2 ? `<div class="a c" style="left:60px;right:60px;top:${ty + 56}px">Разыгрывают соперники.<br>${SEAT[m.decl]} назначает контракт</div>` : cols(m.hands[2], th - 84, ty + 44, th < 270 ? 40 : 46); }
  else { const R = []; m.a.calls.forEach((c, i) => { const p = (m.a.dealer + i) % 4; if (!i || p === 0) R.push([null, null, null, null]); R[R.length - 1][p] = i; }); const fitR = Math.max(1, Math.floor((th - 92) / 24)); body = `<div class="a c" style="left:36px;right:36px;top:${ty + 38}px;display:grid;grid-template-columns:repeat(4,1fr);font-size:14px;gap:2px 0">${SEAT.map((x) => `<div>${x}</div>`).join('')}${R.slice(-fitR).map((r) => r.map((i) => (i === null ? '<div></div>' : `<button class="f" data-a="tell:${i}" style="display:flex;align-items:center;justify-content:center;gap:2px;font-size:19px;height:22px" aria-label="${SEAT[(m.a.dealer + i) % 4]}: что значит заявка">${sym(m.a.calls[i], 16, true)}</button>`)).join('')).join('')}</div>`; }
  const dbl = pick ? null : B.allowed(m.a, B.X) ? B.X : B.allowed(m.a, B.XX) ? B.XX : null;
  const line = msg || (pick ? (mine ? `Вместе ${m.pts[0] + m.pts[2]} очков. Выберите контракт` : '') : mine ? 'Ваша заявка. Нажмите чужую, чтобы узнать её смысл' : `Думает ${SEAT[st.turn]}`);
  return `<div class="scr red">${stage(H, ty + 40, T, 1)}${head(pick ? 'Контракт' : 'Торговля', `<span style="font-size:15px">Сдача ${m.n}</span>`)}${three(T + 46, 92)}${table(ty, th, '#a32a60', '#6b0f38')}${plate3(ty - 14, sub, mine ? 0 : st.turn)}${body}<div class="a row c" style="left:16px;right:16px;top:${tipY}px;height:42px;font-size:15px;line-height:1.3;justify-content:center">${line}</div>
<div class="a" style="left:20px;right:20px;top:${box}px;display:grid;grid-template-columns:repeat(7,1fr);gap:6px">${[1, 2, 3, 4, 5, 6, 7].map((l) => `<button class="bid" data-a="lev:${l}" aria-label="Уровень ${l}" aria-pressed="${mine && pk.l === l}" ${can(B.bid(l, 4)) ? '' : 'disabled'}>${l}</button>`).join('')}</div><div class="a" style="left:20px;right:20px;top:${box + 50}px;display:grid;grid-template-columns:repeat(5,1fr);gap:6px">${[0, 1, 2, 3, 4].map((s) => `<button class="bid" data-a="str:${s}" aria-label="${B.NAMES[s]}" aria-pressed="${mine && pk.s === s}" ${can(B.bid(pk.l, s)) ? '' : 'disabled'}>${s < 4 ? suit(s, 25) : 'БК'}</button>`).join('')}</div>
<div class="a sb" style="left:20px;right:20px;top:${hy - 25}px;font-size:15px"><span>Ваши карты</span><span>${B.measure(m.hands[0]).hcp} ${pl(B.measure(m.hands[0]).hcp, 'очко', 'очка', 'очков')}</span></div>${cards13(m.hands[0], hy, (c, x, y) => card(c, 50, `position:absolute;left:${x}px;top:${y}px`))}
${btns((pick ? '' : sec('Пас', 'bid:0', mine ? '' : 'disabled') + (dbl && mine ? sec(dbl === B.X ? 'Контра' : 'Реконтра', 'bid:' + dbl) : '')) + big((pick ? 'Играть ' : 'Заявить ') + sym(b, 20), 'bid:' + b, can(b) ? '' : 'disabled'))}</div>`;
}
function bridgePlay(m) {
  const g = m.g, k = m.k, own = k.decl % 2 === 0, mine = ourTurn(m), who = mine && g.turn === 2 ? 2 : 0, L = mine ? B.legal(g) : [], shown = g.played.length > 0 || m.kind === 2, dum = shown ? (own ? 2 : g.dummy) : -1, by = E - 60, hy = by - 158, my = hy - 30, ty = T + 126, th = my - ty - 34, need = k.level + 6, we = g.won[0], they = g.won[1];
  const z = th < 270 ? 0.8 : 1, at = [[195 - 27 * z, 84 * z], [195 - 89 * z, 40 * z], [195 - 27 * z, 0], [195 + 35 * z, 40 * z]], cy = ty + th - 161 * z - 17, tk = g.trick.map((t) => `<span class="a" style="left:${at[t.p][0]}px;top:${cy + at[t.p][1]}px;transform:rotate(${[0, -7, 0, 7][t.p]}deg)"><span data-fly="${t.c}" style="display:block">${card(t.c, 54 * z)}</span></span>`).join('');
  const h = g.hands[who], tr = k.strain < 4 ? k.strain : 3, sub = SEAT.map((_, p) => (p === g.dummy ? 'стол' : p === k.decl ? 'играет' : g.hands[p].length + pl(g.hands[p].length, ' карта', ' карты', ' карт')));
  return `<div class="scr red">${stage(H, ty + 40, T, 1)}${head(`Контракт ${sym(B.bid(k.level, k.strain), 22, 1)}${k.dbl > 1 ? (k.dbl > 2 ? ' ××' : ' ×') : ''}`)}${three(T + 46, 92)}${table(ty, th, '#a32a60', '#6b0f38', 470)}${dum >= 0 ? cols(g.hands[dum], cy + at[1][1] - ty - 36, ty + 38, 46 - 30 * (1 - z), tr) : ''}${plate3(ty - 14, sub, g.trick.length > 3 ? -1 : g.turn)}
<div class="a" style="left:22px;top:${ty + th - 78}px;font-size:14px">Наши<br><b style="font-size:28px;line-height:1">${we}</b>${own ? ` из ${need}` : ''}</div><div class="a" style="right:22px;text-align:right;top:${ty + th - 78}px;font-size:14px">Их<br><b style="font-size:28px;line-height:1">${they}</b>${own ? '' : ` из ${need}`}</div>${tk}${mine && who === 0 ? `<div class="a" style="left:${at[0][0]}px;top:${cy + at[0][1]}px;width:${54 * z}px;height:${77 * z}px;border:2px dashed #fff;border-radius:8px;display:grid;place-items:center;font-size:14px">Вы</div>` : ''}
<div class="a c" style="left:12px;right:12px;top:${my}px;font-size:15px;font-weight:600">${msg || (mine ? (who === 2 ? 'Ход картами партнёра' : g.trick.length ? 'Ваш ход' : 'Ходите первым') : `Ходит ${SEAT[g.turn]}`)}</div><div class="hand">${cards13(h, hy, (c, x, y) => `<button data-a="pick:${c}" aria-label="${cname(c)}" aria-pressed="${sel === c}" class="${mine && !L.includes(c) ? 'dim' : ''}" style="left:${x}px;top:${y}px;transform:translateY(${sel === c ? -12 : 0}px)">${card(c, 50)}</button>`)}</div>
${btns((m.tips ? sec('Подсказка', 'btip', mine ? '' : 'disabled') : '') + big(mine && L.includes(sel) ? 'Сыграть ' + cpic(sel) : 'Выберите карту', 'bplay', mine && L.includes(sel) ? '' : 'disabled'))}</div>`;
}
function bridgeScore(m) {
  const r = m.res, rows = [['Контракт', r.k ? `${sym(B.bid(r.k.level, r.k.strain))}, ${SEAT[r.k.decl]}` : 'все пас'], ['Взято', r.k ? `${r.tricks} из ${r.k.level + 6}` : 'не играли']];
  rows.push(['За сдачу', r.ns > 0 ? 'нам ' + r.ns : r.ns < 0 ? 'им ' + -r.ns : '0']);
  if (m.kind === 1) rows.push(['Другой стол', r.other > 0 ? 'наши ' + r.other : r.other < 0 ? 'они ' + -r.other : '0'], ['Сравнение', `${r.imp > 0 ? '+' : ''}${r.imp}, всего ${m.sum > 0 ? '+' : ''}${m.sum}`]);
  else if (m.kind === 2) rows.push(['Общий счёт', (m.sum > 0 ? '+' : '') + m.sum]);
  else rows.push(['Под чертой', `мы ${m.below[0]} : ${m.below[1]} они`], ['Геймы', `${m.games[0]} : ${m.games[1]}`], ['Всего очков', `${m.above[0]} : ${m.above[1]}`]);
  const ph = rows.length * 41 + 22, good = r.ns >= 0, py = E - 90 - ph;
  return `<div class="scr red">${stage(H, py + 20, T, 1)}${head('Сдача ' + m.n)}${host(py - T - 30, `right:0;top:${T + 60}px`)}${bust('roza', 150, `position:absolute;left:14px;top:${py - 158}px`)}<h1 class="a" style="left:20px;top:${T + 60}px;width:220px;font-size:34px;line-height:1.05">${!r.k ? 'Сдача без игры' : good ? 'Сдача наша!' : 'Очки у них'}</h1><div class="panel" style="top:${py}px;height:${ph}px">${rows.map(([a, b]) => `<div class="l"><span>${a}</span><b class="row" style="gap:3px;font-size:21px">${b}</b></div>`).join('')}</div>${btns(big(bridgeLast(m) ? 'Итог' : 'Следующая сдача', 'bnext'))}</div>`;
}
const bridgeLast = (m) => (m.kind === 0 || m.kind === 3 ? Math.max(...m.games) > 1 : m.n >= tune.bridge_deals);
function bridgeTip(m) {
  if (m.phase === 'bid') { const c = B.call(m.a, m.hands[0], 3, rng); if (c.b > 0 && c.b < B.X) m.pick = { l: B.lev(c.b), s: B.str(c.b) }; return `Подсказка: ${c.b === 0 ? 'пас' : c.b === B.X ? 'контра' : c.b === B.XX ? 'реконтра' : words(B.lev(c.b), B.str(c.b))}. ${c.t[0].toUpperCase() + c.t.slice(1)}`; }
  if (m.phase === 'pick') { const k = B.miniPick(m.hands, m.decl); m.pick = { l: k.level, s: k.strain }; return `Вместе ${m.pts[0] + m.pts[2]} очков. Подсказка: ${words(k.level, k.strain)}`; }
  const c = B.choose(m.g, 3, rng, m.info); sel = c; return `Подсказка: ${cname(c)}`;
}
function bridgeRun(tip = true) {
  const m = mem.cur.bridge; if (!m || scr !== 'bridge' || busy) return;
  if (m.phase === 'score') return;
  if (m.phase === 'play' && m.g.trick.length === 4) { busy = true; later(tune.bout_pause, () => { busy = false; gather(B.winner(m.g.trick, m.g.trump).p); const w = B.sweep(m.g); fresh = null; say(w % 2 ? 'Взятка соперников' : 'Взятка наша'); w % 2 ? snd.tap() : snd.ok(m.g.won[0]); if (B.over(m.g)) return bridgeDone(m); save(); render(); bridgeRun(); }); return; }
  if (ourTurn(m)) {
    if (m.phase === 'play') { const L = B.legal(m.g); if (!L.includes(sel)) sel = L.length === 1 ? L[0] : null; }
    if (m.phase === 'bid') { const st = B.status(m.a); let b = B.bid(m.pick.l, m.pick.s); if (b <= st.top) { b = Math.min(35, st.top + 1); m.pick = { l: B.lev(b), s: B.str(b) }; } }
    if (tip && m.tips && (m.phase !== 'play' || m.kind === 3)) say(bridgeTip(m)); else if (m.phase === 'bid') msg = '';
    save(); render(); return;
  }
  busy = true; later(tune.ai_pause, () => {
    busy = false;
    if (m.phase === 'bid') { const p = B.status(m.a).turn, c = B.call(m.a, m.hands[p], m.level, rng); bridgeCall(m, c.b); }
    else if (m.phase === 'pick') bridgeStart(m, B.miniPick(m.hands, m.decl));
    else { const c = B.choose(m.g, m.level, rng, m.info); bridgeCard(m, c); }
  });
}
function bridgeCall(m, c) {
  const p = B.status(m.a).turn; m.a.calls.push(c); c ? snd.ok(c % 13) : snd.tap(); const t = B.status(m.a); msg = '';
  if (t.done) { if (!t.contract) { m.res = { k: null, ns: 0 }; return bridgeTally(m); } m.info = B.read(m.a).I; return bridgeStart(m, t.contract); }
  $('#live').textContent = `${SEAT[p]}: ${c === 0 ? 'пас' : c < B.X ? words(B.lev(c), B.str(c)) : 'контра'}`; save(); render(); bridgeRun();
}
function bridgeStart(m, k) { m.k = k; m.g = B.start(m.hands, k); m.phase = 'play'; sel = null; say(`Контракт ${words(k.level, k.strain)}, играет ${SEAT[k.decl]}`); save(); render(); bridgeRun(false); if (ourTurn(m) && m.kind === 3) { say(bridgeTip(m)); render(); } }
function bridgeCard(m, c) { launch(c, m.g.turn); fresh = c; sel = null; msg = ''; B.play(m.g, c); snd.card(); save(); render(); bridgeRun(); }
function bridgeDone(m) {
  const k = m.k, sd = k.decl % 2, tr = m.g.won[sd], r = B.score(k, tr, m.vul[sd]); m.res = { k, tricks: tr, ns: sd ? -r.total : r.total };
  if (m.kind === 0 || m.kind === 3) { // rubber: below the line towards a game, everything else above
    const hon = B.honours(m.hands, k.strain); let a = [hon[0], hon[1]]; if (r.over >= 0) { a[sd] += r.below + r.above; m.below[sd] += r.below; if (m.below[sd] >= 100) { m.games[sd]++; m.below = [0, 0]; if (m.games[sd] > 1) a[sd] += m.games[1 - sd] ? 500 : 700; } } else a[1 - sd] -= r.total;
    m.above[0] += a[0]; m.above[1] += a[1]; m.res.ns = a[0] - a[1];
  }
  bridgeTally(m);
}
function bridgeTally(m) {
  if (m.kind === 1) { m.res.other = B.table(m.hands, m.dealer, m.sys, m.vul, rng, 1).ns; m.res.imp = B.imps(m.res.ns - m.res.other); m.sum += m.res.imp; } else if (m.kind === 2) m.sum += m.res.ns;
  m.phase = 'score'; msg = ''; m.res.ns >= 0 ? snd.win() : snd.lose(); save(); render();
}
function bridgeNext(m) {
  if (!bridgeLast(m)) { mem.cur.bridge = bridgeDeal(m); msg = ''; sel = null; save(); render(); return bridgeRun(); }
  const rub = m.kind === 0 || m.kind === 3, d = rub ? m.above[0] - m.above[1] : m.sum, st = (mem.stat.bridge ||= { w: 0, n: 0 }); st.n++; if (d > 0) st.w++;
  finish('bridge', d > 0, d > 0 ? 'Вы победили!' : d < 0 ? 'Победили они' : 'Ничья', [rub ? ['Очки', `${m.above[0]} : ${m.above[1]}`] : ['Счёт', (d > 0 ? '+' : '') + d], ['Сыграно сдач', m.n], ['Ваши победы', `${st.w} из ${st.n}`]], LV[m.level][0] + ' за столом');
}
// ==== rules =================================================================================
const HELP = {
  wheel: ['Найдите на колесе число 1, затем 2, 3 и так до последнего.', 'За найденные числа на ободе зажигаются лампочки. Ошибка время не отнимает, но попадёт в итог.', 'Оранжевая кнопка подсветит нужное число. Подсказок три.', 'На паузе числа спрятаны, часы стоят.'],
  sudoku: ['В каждом ряду, столбце и квадрате 3 на 3 цифры от 1 до 9 стоят по одному разу.', 'Выберите клетку, потом цифру. «Заметки» пишут мелкие варианты.', 'У каждого поля ровно одно решение. Лёгкие, средние и сложные решаются по шагам без угадывания.', 'Лампочка над полем загорается, когда цифра расставлена вся.'],
  durak: ['Карту можно вытащить на стол пальцем или нажать дважды.', 'Избавьтесь от карт раньше других. Кто остался с картами, тот дурак.', 'Карту бьют старшей той же масти или козырем. Не можете: берёте всё со стола. Потом все добирают до шести.', 'Подкидной: подкидывают карты тех достоинств, что уже лежат, не больше шести. Простой: одна карта за ход, без подкидывания.', 'Переводной: пока ничего не побито, положите карту того же достоинства, и отбиваться будет следующий.', 'Японский: козырь всегда бубны, а пики бьются только пиками.', 'Парный: партнёр сидит напротив, друг другу вы не подкидываете.', 'С шулером: можно сыграть любую карту. Нажмите подозрительную карту и «Поймать!»: обманщик берёт две карты. Ошиблись: одну берёте вы.'],
  kozel: ['Карту можно вытащить на стол пальцем или нажать дважды.', 'Вы с партнёром против двоих. Колода 36 карт, по 9 каждому. Наберите взятками больше 60 очков из 120.', 'Старшинство: 7 пик бьёт всё, даже если пики не козырь. За ней козырная шестёрка, потом вальты: крести, пик, червей, бубей. Потом остальные козыри: туз, 10, король, дама, 9, 8, 7.', 'Простая карта бьёт только свою масть: туз, 10, король, дама, 9, 8, 7, 6. Любой козырь бьёт любую простую карту.', 'Кладите карту той же масти, на козырь козырь. Козырями считаются и 7 пик, и все вальты: зашли с 7 пик, значит все кладут козыри.', 'Нечем ответить: кладите любую. Бить козырем не обязательно, можно подкинуть очки партнёру.', 'Очки: туз 11, десятка 10, король 4, дама 3, валет 2, остальные 0.', 'Проигравшие сдачу получают 2 штрафных, а если набрали меньше 31, то 4. При 60 на 60 следующая сдача идёт вдвойне. Кто дошёл до 12, тот козёл.'],
  bridge: ['Карту можно вытащить на стол пальцем или нажать дважды.', 'Вы Юг, партнёр Север. Туз 4 очка, король 3, дама 2, валет 1.', 'Торговля: заявка обещает взять 6 взяток плюс число в ней. Масть станет козырем, БК значит без козыря. Каждая заявка выше прошлой, три паса кончают торговлю.', 'На гейм паре нужно около 25 очков: 3 БК, 4 черви или пики, 5 треф или бубен.', 'Розыгрыш: в масть ходить обязательно, взятку берёт старшая карта или козырь. Если играет ваша пара, вы ходите и за партнёра.', 'Роббер: 100 очков под чертой дают гейм, два гейма выигрывают роббер. Спортивный: ту же сдачу играет компьютер за другим столом.', 'Мини-бридж: торговли нет, контракт назначает сторона, где больше очков.', 'Натуральная: 1 БК 12–14 очков, старшая от 4 карт. Стандарт: 1 БК 15–17, старшая от 5. Польский клуб: 1 трефа 12–14 ровно или сильная. Точный клуб: 1 трефа 16+.'],
};
const menuBox = () => {
  const m = mem.cur[scr], note = { wheel: () => `Найдено ${m.next - 1} из ${m.n}`, sudoku: () => `${SL[m.level]}, осталось ${m.v.filter((x) => !x).length}`, durak: () => DN[m.k], kozel: () => `Штраф ${m.fine[0]} : ${m.fine[1]}`, bridge: () => `Сдача ${m.n}` }[scr]();
  const pic = { wheel: () => host(150, 'left:14px;bottom:-54px'), sudoku: () => host(150, 'left:14px;bottom:-54px'), durak: () => bust(m.who[1], 96), kozel: () => bust('gena', 96), bridge: () => bust('roza', 96) }[scr]();
  return `<div class="modal menu" role="dialog" aria-label="Меню"><div><div class="mtop ${SET[scr].cls}"><div class="mpic">${pic}</div><h1>${SET[scr].name}</h1><span>${note}</span></div><button class="big" data-a="close" data-main>Продолжить</button><div class="mgrid">${[['Правила', 'help', 'help'], ['Начать заново', 'new:' + scr, 'again'], ['Уровень и вид', 'back', 'tune'], [mem.mute ? 'Звук выключен' : 'Звук включён', 'mute', mem.mute ? 'mute' : 'sound']].map(([t, a, ic], i) => `<button data-a="${a}" style="--i:${i}">${icon(ic, 30)}${t}</button>`).join('')}</div><button class="mall" data-a="home">${icon('home', 24)}Все игры</button></div></div>`;
};
const helpBox = () => (modal === 'menu' ? menuBox() : modal ? `<div class="modal rules" role="dialog" aria-label="Правила"><div><h1>${SET[modal].name}</h1>${HELP[modal].map((p) => `<p>${p}</p>`).join('')}<button class="big" data-a="close" data-main>Понятно</button></div></div>` : '');

// ---- motion. Every redraw makes new elements, so a flight is kept here by card and picked up again by the clock
const still = matchMedia('(prefers-reduced-motion: reduce)'), calm = () => still.matches || (params.get('manual') === '1' && params.get('anim') !== '1');
const flights = new Map(), now = () => performance.now(); let spots = new Map(), handOf = '', pulled = null;
const mid = (q) => { const r = q.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width }; };
const seatAt = (p) => { const e = p && app.querySelector(`[data-seat="${p}"]`); return e ? mid(e) : { x: innerWidth / 2, y: innerHeight * 0.9, w: 60 }; };
function launch(c, p) { if (calm()) return; const own = app.querySelector(`[data-a="pick:${c}"]`), from = pulled || (own ? mid(own) : seatAt(p)); pulled = null; flights.clear(); flights.set(c, { from, t: now(), ms: own ? 230 : 330 }); }
function glide(el, from, ms, since = 0, delay = 0) { // from another place to where the element stands
  const to = mid(el), k = app.getBoundingClientRect().width / 390, dx = (from.x - to.x) / k, dy = (from.y - to.y) / k; if (Math.abs(dx) + Math.abs(dy) < 1.5) return;
  const a = el.animate([{ translate: `${dx}px ${dy}px`, scale: from.w ? Math.max(0.4, Math.min(1.5, from.w / to.w)) : 1 }, { translate: '0 0', scale: 1 }], { duration: ms, delay, fill: 'backwards', easing: 'cubic-bezier(.2,.8,.25,1)' }); a.currentTime = since;
}
function motion() { // after a redraw: table cards in flight, cards new in the hand, cards that moved over
  if (calm()) return; const who = scr + (scr === 'bridge' && mem.cur.bridge.g ? mem.cur.bridge.g.turn === 2 && ourTurn(mem.cur.bridge) : ''), old = handOf === who ? spots : new Map(), hand = [...app.querySelectorAll('.hand [data-a^="pick:"]')], next = new Map(), t = now();
  const rest = new Map(hand.map((e) => [e, mid(e)])), src = app.querySelector('[data-deck]'); let n = 0;
  if (!hand.length && scr === handOf.slice(0, scr.length)) { spots = new Map(); }
  for (const e of hand) {
    const c = +e.dataset.a.slice(5), o = old.get(c), at = rest.get(e); next.set(c, { ...at, born: o ? o.born : t, wait: o ? o.wait : 0, src: o ? o.src : null }); const me = next.get(c);
    if (!o && (scr !== 'bridge' || handOf.slice(0, 6) !== 'bridge')) { me.src = src ? mid(src) : { x: innerWidth / 2, y: innerHeight * 0.45, w: at.w * 0.7 }; me.wait = n++ * 38; }
    if (me.src && t - me.born < 300 + me.wait) glide(e, me.src, 300, t - me.born, me.wait); else if (o) glide(e, { x: o.x, y: o.y }, 170);
  }
  if (n > 4 && !old.size) deal(src ? mid(src) : { x: innerWidth / 2, y: innerHeight * 0.45, w: 44 });
  spots = next; handOf = who;
  for (const e of app.querySelectorAll('[data-fly]')) { const f = flights.get(+e.dataset.fly); if (f && t - f.t < f.ms) glide(e, f.from, f.ms, t - f.t); }
}
function deal(from) { // backs go round the table to the other players while your cards come to you
  const fx = $('#fx'), k = app.getBoundingClientRect().width / 390, w = 40 * k; let i = 0;
  for (let n = 0; n < 4; n++) for (const e of app.querySelectorAll('[data-seat]')) {
    const to = mid(e), b = document.createElement('div'); b.innerHTML = back(w); b.style.cssText = `position:absolute;left:${from.x - w / 2}px;top:${from.y - w * 0.7}px`; fx.append(b);
    b.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${(to.x - from.x) * 0.85}px,${(to.y - from.y) * 0.85}px) rotate(300deg) scale(.8)`, opacity: 1, offset: 0.8 }, { transform: `translate(${to.x - from.x}px,${to.y - from.y}px) rotate(360deg) scale(.5)`, opacity: 0 }], { duration: 380, delay: i++ * 34, easing: 'cubic-bezier(.3,.6,.4,1)', fill: 'both' }).onfinish = () => b.remove();
  }
}
function award(side, v) { // the points of a trick fly to the score they belong to
  const e = app.querySelector(`[data-pts="${side}"]`); if (calm() || !v || !e) return; const to = mid(e), b = document.createElement('b'), x = innerWidth / 2, y = innerHeight * 0.47; b.className = 'award'; b.textContent = '+' + v; b.style.cssText = `left:${x}px;top:${y}px`; $('#fx').append(b);
  b.animate([{ transform: 'translate(-50%,-50%) scale(.3)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1.15)', opacity: 1, offset: 0.25 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 1, offset: 0.55 }, { transform: `translate(calc(-50% + ${to.x - x}px),calc(-50% + ${to.y - y}px)) scale(.5)`, opacity: 0.2 }], { duration: 800, easing: 'ease-in-out', fill: 'both' }).onfinish = () => b.remove();
  e.animate([{ scale: 1 }, { scale: 1.5 }, { scale: 1 }], { duration: 300, delay: 760, easing: 'cubic-bezier(.3,1.5,.5,1)' });
}
function gather(p) { // the cards on the table go to the winner of the trick, or (null) off to the side
  if (calm()) return; const to = p === null ? { x: innerWidth + 90, y: innerHeight * 0.42 } : seatAt(p), k = app.getBoundingClientRect().width / 390, fx = $('#fx');
  [...app.querySelectorAll('[data-fly] svg')].forEach((q, i) => { const m = mid(q), g = q.cloneNode(true), w = +q.getAttribute('width') * k, h = +q.getAttribute('height') * k; g.setAttribute('width', w); g.setAttribute('height', h); g.style.cssText = `position:absolute;left:${m.x - w / 2}px;top:${m.y - h / 2}px`; fx.append(g);
    g.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${(to.x - m.x) * 0.55}px,${(to.y - m.y) * 0.55}px) rotate(${p === null ? 50 : 12}deg) scale(.85)`, opacity: 1, offset: 0.6 }, { transform: `translate(${to.x - m.x}px,${to.y - m.y}px) rotate(${p === null ? 120 : 20}deg) scale(.35)`, opacity: 0 }], { duration: 420, delay: i * 35, easing: 'cubic-bezier(.45,.05,.4,1)', fill: 'both' }).onfinish = () => g.remove(); });
}
const pop = (el, frames, ms = 260) => { if (el && !calm()) el.animate(frames, { duration: ms, easing: 'cubic-bezier(.3,1.5,.5,1)' }); };
let entering = false;

// ---- drawing and moving between screens
const RUNS = { durak: durakRun, kozel: kozelRun, bridge: bridgeRun };
let setFor = 'wheel', shown = null;
function render() {
  const a = document.activeElement, keep = a && a.dataset && a.dataset.a;
  app.innerHTML = { main, setup: () => setup(setFor), end, wheel: wheelScr, sudoku: sudokuScr, durak: durakScr, kozel: kozelScr, bridge: bridgeScr, figures }[scr]() + helpBox(); app.className = (entering ? 'enter ' : '') + (modal && modal !== shown ? 'opening' : ''); shown = modal; motion();
  document.body.style.background = getComputedStyle(app.firstElementChild).backgroundColor; if (scr === 'wheel') wheelDraw();
  if (keep) { const e = app.querySelector(`[data-a="${keep}"]`); if (e) e.focus({ preventScroll: true }); }
}
const figures = () => `<div class="scr blue">${Object.entries({ ...CAST }).map(([k, n], i) => `<div class="a c" style="left:${20 + (i % 3) * 120}px;top:${60 + ((i / 3) | 0) * 170}px;width:110px">${bust(k, 110)}<b>${n}</b></div>`).join('')}<div class="a c" style="left:260px;top:210px;width:110px">${host(170, 'left:8px;top:0')}<b class="a" style="left:0;right:0;top:172px">Ведущий</b></div>${[0, 1, 2, 3].map((s) => `<div class="a" style="left:${20 + s * 90}px;top:440px">${suit(s, 60, '', s === 0 || s === 3 ? '#fff' : RED)}</div>`).join('')}${[9, 23, 37, 51].map((c, i) => card(c, 80, `position:absolute;left:${20 + i * 90}px;top:540px`)).join('')}</div>`;
function go(s) { queue = []; busy = auto = false; sel = null; msg = ''; fresh = null; paused = false; modal = null; scr = s; spots = new Map(); handOf = ''; flights.clear(); $('#fx').textContent = ''; entering = !calm(); render(); entering = false; if (s === 'sudoku' && !calm()) [...app.querySelectorAll('.grid .g')].forEach((e, i) => e.animate([{ fontSize: '4px', color: 'transparent' }, { fontSize: '29px', offset: 0.7 }, {}], { duration: 260, delay: 120 + i * 11, fill: 'backwards' })); if (RUNS[s]) RUNS[s](); }
const MAKE = { wheel: () => Wheel.create(opt('wheel'), rng), sudoku: () => Sudoku.create(opt('sudoku'), rng), durak: durakNew, kozel: kozelNew, bridge: bridgeNew };
const ACT = {
  home: () => go('main'), mute: () => { mem.mute = !mem.mute; save(); render(); }, open: (g) => { setFor = g; go('setup'); },
  back: () => { if (scr === 'setup') return go('main'); setFor = scr; go('setup'); },
  set: (g, k, i) => { opt(g)[k] = +i; if (g === 'durak' && mem.opts.durak.deck === 0 && mem.opts.durak.players > 2) mem.opts.durak.players = 2; save(); render(); pop(app.querySelector(`[data-a="set:${g}:${k}:${i}"]`), [{ scale: 0.93 }, { scale: 1.05 }, { scale: 1 }], 240); },
  new: (g) => { mem.cur[g] = MAKE[g](); setFor = g; save(); go(g); }, go: (g) => go(g), menu: () => { modal = 'menu'; save(); render(); }, help: () => { modal = scr === 'setup' ? setFor : scr; render(); }, close: () => { modal = null; render(); },
  harder: (g) => { opt(g).level++; ACT.new(g); }, restart: () => ACT.new('wheel'), pause: () => { paused = !paused; wheelDraw(); }, whint: () => { if (!paused && Wheel.hint(mem.cur.wheel)) { snd.ok(5); save(); wheelDraw(); } },
  cell: (i) => { mem.cur.sudoku.sel = +i; msg = ''; render(); }, num: (d) => sudokuDid(Sudoku.put(mem.cur.sudoku, +d)), notes: () => { const s = mem.cur.sudoku; s.note = !s.note; msg = s.note ? 'Заметки включены' : ''; render(); }, undo: () => { Sudoku.undo(mem.cur.sudoku); msg = 'Ход отменён'; save(); render(); }, shint: () => sudokuDid(Sudoku.hint(mem.cur.sudoku)),
  sreset: () => { const s = mem.cur.sudoku; s.hist.push({ v: s.v.slice(), notes: JSON.parse(JSON.stringify(s.notes)) }); s.v = s.given.slice(); s.notes = {}; s.bad = 0; msg = 'Поле очищено, «Отменить» вернёт'; save(); render(); },
  kplay: () => { const s = mem.cur.kozel; if (!busy && kMine(s) && Kozel.legal(s).includes(sel)) kozelCard(s, sel); }, knext: () => kozelNext(mem.cur.kozel),
  pick: (c) => { c = +c; const m = scr === 'bridge' ? mem.cur.bridge : null; if (scr === 'kozel' ? !kMine(mem.cur.kozel) || !Kozel.legal(mem.cur.kozel).includes(c) : m ? !ourTurn(m) || !B.legal(m.g).includes(c) : D.actor(mem.cur.durak) !== 0 || !D.legal(mem.cur.durak).some((q) => q.c === c)) return; if (sel === c) return app.querySelector('.btns [data-main]:not(:disabled)')?.click(); autoStop(); sel = c; snd.tap(); render(); },
  pair: (i) => { autoStop(); sel = sel === 't' + i ? null : 't' + i; render(); durakRun(); },
  catch: () => { const s = mem.cur.durak, r = D.accuse(s, 0, +sel.slice(1)); queue = []; busy = auto = false; sel = null; r >= 0 ? snd.win() : snd.bad(); say(r > 0 ? `Поймали! ${nm(s, r)} берёт две карты` : r === 0 ? 'Это была ваша хитрость' : 'Всё честно, вы берёте карту'); save(); render(); durakRun(); },
  bout: () => { autoStop(); durakEnd(); }, do: (t) => { autoStop(); const s = mem.cur.durak; if (busy || D.actor(s) !== 0) return; const L = D.legal(s).filter((q) => q.t === t && (q.c === undefined || q.c === sel)), m = L.find((q) => !q.cheat) || L[0]; if (m) durakDo(0, m); },
  lev: (l) => { const m = mem.cur.bridge; m.pick.l = +l; if (m.phase === 'bid') { const t = B.status(m.a).top; while (B.bid(m.pick.l, m.pick.s) <= t) m.pick.s++; } render(); }, str: (s) => { mem.cur.bridge.pick.s = +s; render(); },
  bid: (c) => { const m = mem.cur.bridge; if (busy || !ourTurn(m)) return; c = +c; if (m.phase === 'pick') return bridgeStart(m, { level: B.lev(c), strain: B.str(c), dbl: 1, decl: m.decl }); if (B.allowed(m.a, c)) bridgeCall(m, c); },
  tell: (i) => { const m = mem.cur.bridge, c = m.a.calls[i]; say(`${c === 0 ? 'Пас' : c < B.X ? words(B.lev(c), B.str(c)) : 'Контра'}: ${B.read(m.a).notes[i]}`); render(); },
  btip: () => { say(bridgeTip(mem.cur.bridge)); render(); }, bplay: () => { const m = mem.cur.bridge; if (!busy && ourTurn(m) && B.legal(m.g).includes(sel)) bridgeCard(m, sel); }, bnext: () => bridgeNext(mem.cur.bridge),
};
const run = (el) => { if (!el || el.disabled) return; const [f, ...x] = el.dataset.a.split(':'); if (!['pick', 'num', 'cell', 'whint', 'bplay', 'kplay', 'do', 'bid', 'mute'].includes(f)) snd.tap(); ACT[f](...x); };
// ---- a card can be pulled up onto the table with a finger
let drag = null, noClick = false;
const myCards = () => (scr === 'kozel' ? (kMine(mem.cur.kozel) ? Kozel.legal(mem.cur.kozel) : null) : scr === 'bridge' ? (ourTurn(mem.cur.bridge) && mem.cur.bridge.phase === 'play' ? B.legal(mem.cur.bridge.g) : null) : scr === 'durak' && D.actor(mem.cur.durak) === 0 && !(busy && !auto) ? D.legal(mem.cur.durak).map((q) => q.c) : null);
function dropCard(c, x, y) {
  sel = c; if (scr === 'kozel') return ACT.kplay(); if (scr === 'bridge') return ACT.bplay();
  const s = mem.cur.durak, L = D.legal(s).filter((q) => q.c === c && !q.cheat), near = L.filter((q) => q.t === 'beat').map((q) => { const r = app.querySelector(`[data-a="pair:${q.i}"]`).getBoundingClientRect(), dx = Math.abs(x - (r.left + r.right) / 2), dy = Math.abs(y - (r.top + r.bottom) / 2); return { q, d: dx < r.width / 2 + 14 && dy < r.height / 2 + 14 ? dx + dy : 1e9 }; }).sort((p, q) => p.d - q.d)[0];
  const m = near && near.d < 1e9 ? near.q : new Set(L.map((q) => q.t)).size === 1 ? L[0] : null;
  if (m) return durakDo(0, m);
  say(L.length ? 'Побить или перевести? Выберите внизу' : 'Честно не выйдет. Хитрить: кнопкой внизу'); render();
}
app.addEventListener('pointerdown', (e) => {
  noClick = false; const el = e.target.closest('.hand [data-a^="pick:"]'); if (!el || drag || modal) return; const L = myCards(); if (!L) return;
  el.getAnimations().forEach((a) => a.cancel()); if (scr === 'durak') autoStop(); drag = { el, id: e.pointerId, c: +el.dataset.a.slice(5), ok: L.includes(+el.dataset.a.slice(5)), x: e.clientX, y: e.clientY, k: app.getBoundingClientRect().width / 390, far: 0, up: 0 };
});
addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return; const dx = (e.clientX - drag.x) / drag.k, dy = (e.clientY - drag.y) / drag.k; if (Math.hypot(dx, dy) > 9) drag.far = 1; if (!drag.far) return;
  drag.up = dy < -45; drag.el.style.transition = 'none'; drag.el.style.zIndex = 9; drag.el.style.translate = drag.ok ? `${dx}px ${dy}px` : `0 ${Math.max(-14, Math.min(0, dy))}px`; drag.el.style.scale = drag.up && drag.ok ? 1.08 : 1;
});
const letGo = (e) => {
  if (!drag || e.pointerId !== drag.id) return; const d = drag; drag = null;
  if (!d.far) { if (scr === 'durak' && e.type === 'pointercancel') durakRun(); return; }
  noClick = true; pulled = e.type === 'pointerup' && d.up && d.ok ? mid(d.el) : null; if (d.el.isConnected) for (const k of ['transition', 'zIndex', 'translate', 'scale']) d.el.style[k] = '';
  if (e.type === 'pointerup' && d.up && myCards()) { if (d.ok) return dropCard(d.c, e.clientX, e.clientY); snd.bad(); say('Этой картой сейчас нельзя'); render(); }
  if (scr === 'durak') durakRun();
};
addEventListener('pointerup', letGo); addEventListener('pointercancel', letGo);
app.addEventListener('click', (e) => { wake(); if (noClick) { noClick = false; if (e.detail) return; } const n = e.target.closest('[data-n]'); if (n) { if (!e.detail) wheelHit(+n.dataset.n); return; } run(e.target.closest('[data-a]')); });
app.addEventListener('pointerdown', (e) => { wake(); const n = e.target.closest('[data-n]'); if (n) { e.preventDefault(); wheelHit(+n.dataset.n); } });
function key(code) {
  if (code === 'Enter' && document.activeElement?.dataset?.a) return;
  if (code === 'Enter') return run(app.querySelector('.modal [data-main]') || app.querySelector('[data-main]:not(:disabled)'));
  if (code === 'Escape') return modal ? ACT.close() : scr === 'setup' ? ACT.back() : SET[scr] ? ACT.menu() : 0;
  if (code === 'KeyM') return ACT.mute(); if (code === 'KeyP' && scr === 'wheel') return ACT.pause(); if (code === 'Space' && scr === 'wheel') return ACT.whint();
  if (scr === 'sudoku') { const s = mem.cur.sudoku, d = /^(?:Digit|Numpad)(\d)$/.exec(code), mv = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -9, ArrowDown: 9 }[code]; if (d) ACT.num(d[1]); else if (code === 'Backspace' || code === 'Delete') ACT.num(0); else if (code === 'KeyN') ACT.notes(); else if (mv) { s.sel = (s.sel + mv + 81) % 81; msg = ''; render(); } }
}
addEventListener('keydown', (e) => { wake(); if (e.metaKey || e.ctrlKey || e.altKey) return; if (/^Arrow|^Space$/.test(e.code) && !document.activeElement?.dataset?.a) e.preventDefault(); key(e.code); });
new ResizeObserver(() => { const t = T, e = E; fit(); if (t !== T || e !== E) render(); }).observe($('#inset'), { box: 'border-box' }); // iOS can report the notch late
let sized = 0; addEventListener('resize', () => { fit(); render(); }); addEventListener('orientationchange', () => { sized = 0.3; });

// ---- the loop: a fixed step
const STEP = 1 / 60; let last = clock.now(), acc = 0, sec1 = 0;
let newer = false; // a new version is ready
function step() {
  if (newer && !drag && !modal && scr !== 'end') { newer = false; save(); try { sessionStorage.setItem('igry-back', JSON.stringify([scr, setFor, paused])); } catch (e) {} location.reload(); return; }
  if (sized > 0 && (sized -= STEP) <= 0) { fit(); render(); }
  if (modal) return; const due = []; for (const q of queue) if ((q.t -= STEP) <= 0) due.push(q); if (due.length) { queue = queue.filter((q) => !due.includes(q)); due.forEach((q) => q.fn()); }
  const w = scr === 'wheel' && mem.cur.wheel, s = scr === 'sudoku' && mem.cur.sudoku;
  if (w && !paused) { w.t += STEP; if (w.limit && w.t >= w.limit) return wheelEnd(false); if (w.level === 3) { spin = (spin + tune.wheel_spin * STEP) % 360; const el = $('#cells'); if (el) { el.style.transform = `rotate(${spin}deg)`; el.style.setProperty('--r', `${-spin}deg`); } } }
  if (s) s.t += STEP;
  if ((sec1 += STEP) >= 1) { sec1 = 0; if (w) wheelTime(); if (s) $('#st').textContent = mmss(s.t); }
}
function tick() { const n = clock.now(); acc += Math.min(n - last, 0.25); last = n; while (acc >= STEP) { step(); acc -= STEP; } }
function frame() { tick(); requestAnimationFrame(frame); }
document.addEventListener('visibilitychange', () => { last = clock.now(); if (document.hidden) save(); }); addEventListener('pagehide', save);
const events = [];
window.game = { get scene() { return { main: 'title', setup: 'title', end: 'results' }[scr] || (SET[scr] ? 'play' : scr); }, get screen() { return scr; }, get state() { return mem.cur[scr] || { screen: scr }; }, get events() { return events; }, get mem() { return mem; }, press: key, hold() {}, step(n = 1) { for (let i = 0; i < n; i++) step(); } };

fit(); const want = params.get('scene'); if (want === 'figures') scr = 'figures'; render();
try { const b = JSON.parse(sessionStorage.getItem('igry-back')); sessionStorage.removeItem('igry-back'); if (b && (b[0] === 'setup' || mem.cur[b[0]])) { setFor = b[1]; go(b[0]); if (b[2]) { paused = true; render(); } } } catch (e) {}
if (params.get('manual') !== '1') { requestAnimationFrame(frame); setInterval(() => { if (!document.hidden && clock.now() - last > 0.1) tick(); }, 50); }
if (document.fonts) document.fonts.ready.then(() => 0);
// ---- updates come by themselves: looked for at every opening, taken at once, and the game goes on where it was
if ('serviceWorker' in navigator && window.isSecureContext && params.get('manual') !== '1') {
  const sw = navigator.serviceWorker, had = !!sw.controller; let reg = null; const look = () => { if (reg && !document.hidden) reg.update().catch(() => {}); };
  sw.addEventListener('controllerchange', () => { newer = had; });
  sw.register('sw.js', { updateViaCache: 'none' }).then((x) => { reg = x; look(); }).catch(() => {});
  document.addEventListener('visibilitychange', look); addEventListener('online', look); setInterval(look, 600000);
}
}
