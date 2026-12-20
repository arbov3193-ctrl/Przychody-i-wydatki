// «Гараж» — plain JS, no build step. Data lives on the server (shared by the phones joined by link); this phone keeps the
// garage code, its own name and the last state (so the list opens without internet).
"use strict";

const $ = (s) => document.querySelector(s);
const app = $("#app");
const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const today = () => iso(new Date());
const daysTo = (s) => Math.round((new Date(s + "T12:00:00") - new Date(today() + "T12:00:00")) / 864e5);
const dmy = (s) => (s ? `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}` : "");
const plural = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c);
const km = (n) => `${Math.round(n || 0).toLocaleString("ru-RU")} км`;
const zl = (n) => `${(Math.round((n || 0) * 100) / 100).toLocaleString("ru-RU", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })} zł`;
const total = (r) => (r.pricePart || 0) + (r.priceWork || 0);
const numIn = (v) => { const n = Number(String(v ?? "").replace(/\s/g, "").replace(",", ".")); return Number.isFinite(n) && n >= 0 ? n : null; };
function toast(t) { const e = $("#toast"); e.textContent = t; e.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove("on"), 2400); }
function addMonths(s, n) { const [y, m, d] = s.split("-").map(Number); const t = new Date(y, m - 1 + n, 1); t.setDate(Math.min(d, new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate())); return iso(t); }
const MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];

const CATS = { engine: ["⚙️", "Двигатель"], oil: ["🛢️", "Масла и жидкости"], filters: ["🌀", "Фильтры"], brakes: ["🛑", "Тормоза"],
  susp: ["🔩", "Подвеска и рулевое"], tires: ["🛞", "Шины и диски"], elec: ["🔋", "Электрика"], cool: ["❄️", "Охлаждение и кондиционер"],
  trans: ["🔗", "Сцепление и КПП"], body: ["🚗", "Кузов и салон"], other: ["🔧", "Другое"] };
// common parts: a tap fills the name, the group and a usual interval (only a hint — the car's manual says for sure)
const PARTS = [
  ["Масло двигателя + фильтр", "oil", 15000, 12], ["Воздушный фильтр", "filters", 30000, 24], ["Салонный фильтр", "filters", 15000, 12],
  ["Топливный фильтр", "filters", 60000, 0], ["Свечи зажигания", "engine", 60000, 0], ["Ремень ГРМ + ролики", "engine", 120000, 72],
  ["Ремень навесного", "engine", 60000, 0], ["Колодки передние", "brakes", 0, 0], ["Колодки задние", "brakes", 0, 0],
  ["Диски тормозные передние", "brakes", 0, 0], ["Тормозная жидкость", "oil", 0, 24], ["Антифриз", "cool", 0, 48],
  ["Масло КПП", "trans", 60000, 0], ["Сцепление (комплект)", "trans", 0, 0], ["Аккумулятор", "elec", 0, 0],
  ["Амортизаторы передние", "susp", 0, 0], ["Стойки стабилизатора", "susp", 0, 0], ["Шины (комплект)", "tires", 0, 0],
  ["Шиномонтаж / сезонная замена", "tires", 0, 6], ["Дворники", "body", 0, 12], ["Заправка кондиционера", "cool", 0, 24],
  ["Лампа", "elec", 0, 0], ["Техосмотр (przegląd)", "other", 0, 12], ["Страховка (OC/AC)", "other", 0, 12],
];

let box = LS.get("box", null);           // {id, key}
let me = LS.get("me", "");
let S = LS.get("cache", null);           // {cars, recs, members, vapid}
let carId = LS.get("car", "");
let tab = "list";
let query = "";
let catF = "";

async function api(path, body, method) {
  const r = await fetch("/api/g/" + box.id + path, { method: method || (body ? "POST" : "GET"), headers: { "Content-Type": "application/json", "X-Key": box.key }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
}
async function load() {
  try { S = await api("/state"); LS.set("cache", S); } catch (e) { if (String(e.message) === "key") toast("Ссылка больше не работает"); }
  render();
}
const car = () => (S.cars.find((c) => c.id === carId) || S.cars[0]);
const carRecs = () => S.recs.filter((r) => r.car === car().id);
const sortRecs = (a, b) => b.date.localeCompare(a.date) || (b.km || 0) - (a.km || 0) || b.created - a.created;

// ------------------------------------------------------------------ when the next one is due

const partKey = (p) => String(p || "").trim().toLowerCase().replace(/\s+/g, " ");
// for each part of this car: its latest replacement that says when the next one is due → how much is left
function dues(c) {
  const latest = new Map();
  for (const r of S.recs) {
    if (r.car !== c.id) continue;
    const k = partKey(r.part), o = latest.get(k);
    if (!o || r.date > o.date || (r.date === o.date && r.km > o.km)) latest.set(k, r);
  }
  const out = [];
  for (const r of latest.values()) {
    if (!r.everyKm && !r.everyMonths) continue;
    const nextKm = r.everyKm && r.km ? r.km + r.everyKm : 0;
    const nextDate = r.everyMonths ? addMonths(r.date, r.everyMonths) : "";
    const leftKm = nextKm ? nextKm - (c.km || 0) : Infinity;
    const leftDays = nextDate ? daysTo(nextDate) : Infinity;
    const cls = leftKm <= 0 || leftDays <= 0 ? "bad" : leftKm <= 1000 || leftDays <= 30 ? "soon" : "ok";
    // how close, as a share of the interval: the list is sorted by it
    const share = Math.min(r.everyKm ? leftKm / r.everyKm : 9, r.everyMonths ? leftDays / (r.everyMonths * 30.4) : 9);
    out.push({ r, nextKm, nextDate, leftKm, leftDays, cls, share });
  }
  return out.sort((a, b) => a.share - b.share);
}
function dueText(d) {
  const parts = [];
  if (d.nextKm) parts.push(d.leftKm <= 0 ? `пробег превышен на ${km(-d.leftKm)}` : `через ${km(d.leftKm)} (на ${km(d.nextKm)})`);
  if (d.nextDate) parts.push(d.leftDays < 0 ? `срок прошёл ${dmy(d.nextDate)}` : d.leftDays === 0 ? "срок сегодня" : `до ${dmy(d.nextDate)} · ${d.leftDays < 60 ? `${d.leftDays} ${plural(d.leftDays, "день", "дня", "дней")}` : `${Math.round(d.leftDays / 30.4)} мес.`}`);
  return parts.join(" · ") + (d.nextKm && d.nextDate ? " — что раньше" : "");
}
// since the replacement: «12 300 км и 8 мес. назад»
function since(r) {
  const c = S.cars.find((x) => x.id === r.car), out = [];
  if (r.km && c && c.km > r.km) out.push(km(c.km - r.km));
  const d = -daysTo(r.date);
  if (d > 0) out.push(d < 45 ? `${d} ${plural(d, "день", "дня", "дней")}` : d < 730 ? `${Math.round(d / 30.4)} мес.` : `${(d / 365).toFixed(1).replace(".", ",")} г.`);
  return out.length ? out.join(" и ") + " назад" : "";
}

// ------------------------------------------------------------------ photos come with the key, so they are fetched, not linked

const photoCache = {};
function fillPhotos() {
  document.querySelectorAll("img[data-ph]").forEach(async (img) => {
    const k = img.dataset.ph + (img.dataset.thumb ? ":t" : "");
    if (!photoCache[k]) photoCache[k] = fetch(`/api/g/${box.id}/photo/${img.dataset.ph}${img.dataset.thumb ? "?thumb=1" : ""}`, { headers: { "X-Key": box.key } })
      .then((r) => (r.ok ? r.blob() : null)).then((b) => (b ? URL.createObjectURL(b) : "")).catch(() => "");
    const u = await photoCache[k];
    if (u) img.src = u;
  });
}
const pimg = (r, p, cls, big) => `<img class="${cls}" data-ph="${r.id}/${p.id}" ${big ? "" : 'data-thumb="1"'} alt="">`;
window.viewPhoto = (el) => {
  const img = el.querySelector("img");
  if (!img || !img.src) return;
  const v = document.createElement("div");
  v.id = "viewer"; v.innerHTML = `<img src="${img.src}" alt="">`; v.onclick = () => v.remove();
  document.body.appendChild(v);
};

// ------------------------------------------------------------------ screens

function render() {
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  $("#tabs").style.display = box ? "" : "none";
  if (!box) return renderStart();
  if (!S) { app.innerHTML = `<div class="empty">Загрузка…</div>`; return; }
  if (!S.cars.some((c) => c.id === carId)) carId = S.cars[0].id;
  if (tab === "list") renderList();
  else if (tab === "due") renderDue();
  else if (tab === "money") renderMoney();
  else renderMore();
  fillPhotos();
}

// the car chips and its odometer, on top of every screen but «Ещё»
function carHead(title) {
  const c = car();
  return `<div class="row"><h1 class="sp">${title}</h1><button class="mini" onclick="openForm()">＋ Замена</button></div>
    ${S.cars.length > 1 ? `<div class="chips">${S.cars.map((x) => `<button class="${x.id === c.id ? "on" : ""}" onclick="pickCar('${x.id}')">🚗 ${esc(x.name)}</button>`).join("")}</div>` : ""}
    <div class="card odo" onclick="askKm()"><div class="sp"><div class="small muted">${esc(c.name)}${c.plate ? ` · ${esc(c.plate)}` : ""} · пробег сейчас</div>
      <div class="big">${c.km ? km(c.km) : "—"}</div>${c.kmAt ? `<div class="small muted">обновлён ${dmy(iso(new Date(c.kmAt)))}</div>` : `<div class="small muted">нажмите, чтобы вписать</div>`}</div>
      <button class="mini">✏️ Пробег</button></div>`;
}
window.pickCar = (id) => { carId = id; LS.set("car", id); render(); };
window.askKm = async () => {
  const c = car();
  const v = prompt(`Пробег ${c.name} сейчас, км`, c.km ? String(c.km) : "");
  if (v === null) return;
  const n = numIn(v);
  if (n === null) { toast("Только цифры"); return; }
  if (c.km && n < c.km && !confirm(`Меньше, чем было (${km(c.km)}). Всё равно сохранить?`)) return;
  try {
    const r = await api("/km/" + c.id, { km: n });
    S.cars = S.cars.map((x) => (x.id === c.id ? r.car : x)); LS.set("cache", S); render();
    const due = dues(r.car).filter((d) => d.cls !== "ok");
    toast(due.length ? `Пробег ${km(n)} · пора менять: ${due.length}` : `Пробег ${km(n)} ✓`);
  } catch (e) { toast(navigator.onLine ? String(e.message) : "Нужен интернет"); }
};

function recRow(r) {
  const [ic] = CATS[r.cat] || CATS.other, t = total(r), p = (r.photos || [])[0];
  return `<div class="item" onclick="openRec('${r.id}')">${p ? pimg(r, p, "ph") : `<div class="ph noph">${ic}</div>`}
    <div class="sp"><div class="n">${esc(r.part)}</div>
      <div class="small muted">${dmy(r.date)}${r.km ? ` · на ${km(r.km)}` : ""}${r.where ? ` · ${esc(r.where)}` : ""}</div>
      ${since(r) ? `<div class="small muted">${since(r)}</div>` : ""}</div>
    <div class="r">${t ? `<div class="tot">${zl(t)}</div>` : ""}${r.everyKm || r.everyMonths ? `<div class="small muted">🔁</div>` : ""}</div></div>`;
}
function renderList() {
  const q = query.toLowerCase();
  const all = carRecs().sort(sortRecs);
  const recs = all.filter((r) => (!catF || r.cat === catF) && (!q || [r.part, r.brand, r.where, r.note].join(" ").toLowerCase().includes(q)));
  const urgent = dues(car()).filter((d) => d.cls !== "ok");
  const groups = [];
  for (const r of recs) {
    const k = r.date.slice(0, 7), g = groups[groups.length - 1];
    if (g && g.k === k) g.list.push(r); else groups.push({ k, list: [r] });
  }
  const used = [...new Set(all.map((r) => r.cat))];
  app.innerHTML = `${carHead("Гараж")}
    ${urgent.length ? `<div class="card ${urgent.some((d) => d.cls === "bad") ? "bad" : "soon"}" onclick="go('due')"><b>${urgent.some((d) => d.cls === "bad") ? "⚠️ Пора менять" : "⏳ Скоро замена"}:</b> ${urgent.slice(0, 3).map((d) => esc(d.r.part)).join(", ")}${urgent.length > 3 ? ` и ещё ${urgent.length - 3}` : ""} ›</div>` : ""}
    ${all.length ? `<input type="search" placeholder="🔍 Поиск: деталь, фирма, сервис…" value="${esc(query)}" oninput="query=this.value;renderList();fillPhotos()" id="qs">` : ""}
    ${used.length > 1 ? `<div class="chips"><button class="${!catF ? "on" : ""}" onclick="catF='';render()">Все</button>${used.map((k) => `<button class="${catF === k ? "on" : ""}" onclick="catF='${k}';render()">${CATS[k][0]} ${CATS[k][1]}</button>`).join("")}</div>` : ""}
    ${groups.map((g) => { const [y, m] = g.k.split("-"); const sum = g.list.reduce((a, r) => a + total(r), 0);
      return `<h2 class="row"><span class="sp">${MONTHS[+m - 1]} ${y}</span>${sum ? `<span>${zl(sum)}</span>` : ""}</h2><div class="card">${g.list.map(recRow).join("")}</div>`; }).join("")}
    ${!all.length ? `<div class="empty">🔧<br><br>Здесь будет история ремонта: что заменили, когда, на каком пробеге и за сколько.<br><br>Нажмите «＋ Замена». Если указать «следующая через … км / мес.», приложение напомнит, когда пора менять снова.</div>`
      : !recs.length ? `<div class="empty">Ничего не найдено</div>` : ""}`;
  const qs = $("#qs"); if (qs && query && document.activeElement !== qs) { qs.focus(); qs.setSelectionRange(query.length, query.length); }
}
window.go = (t) => { tab = t; render(); window.scrollTo(0, 0); };

function renderDue() {
  const c = car(), list = dues(c);
  const block = (cls, title) => { const l = list.filter((d) => d.cls === cls); return l.length ? `<h2 class="${cls === "bad" ? "neg" : cls === "soon" ? "warn" : ""}">${title} · ${l.length}</h2><div class="card">${l.map((d) => `<div class="item due ${d.cls}" onclick="openRec('${d.r.id}')">
      <div class="ph noph">${(CATS[d.r.cat] || CATS.other)[0]}</div><div class="sp"><div class="n">${esc(d.r.part)}</div><div class="small st">${dueText(d)}</div>
      <div class="small muted">последняя: ${dmy(d.r.date)}${d.r.km ? ` на ${km(d.r.km)}` : ""}</div></div>
      <button class="mini" onclick="event.stopPropagation();again('${d.r.id}')">Заменил</button></div>`).join("")}</div>` : ""; };
  app.innerHTML = `${carHead("Скоро")}
    ${list.some((d) => d.nextKm) && !c.km ? `<div class="hint small">Впишите пробег сейчас — тогда видно, сколько км осталось.</div>` : ""}
    ${block("bad", "⚠️ Пора менять")}${block("soon", "⏳ Скоро")}${block("ok", "✓ Ещё не скоро")}
    ${!list.length ? `<div class="empty">📅<br><br>Пока нечего отслеживать. В замене укажите «Следующая через» — например, масло через 15 000 км или 12 месяцев, — и здесь будет видно, сколько осталось.</div>` : ""}
    ${list.length ? `<div class="small muted" style="margin-top:14px">Уведомления: по сроку — за 2 недели и в день замены; по пробегу — когда осталось 1000 км и когда пора (после того как вписан пробег).</div>` : ""}`;
}
// «Заменил» on a due part: the same part again, today, at the current mileage
window.again = (id) => {
  const r = S.recs.find((x) => x.id === id);
  openForm(null, { car: r.car, part: r.part, cat: r.cat, brand: r.brand, where: r.where, everyKm: r.everyKm, everyMonths: r.everyMonths, pricePart: r.pricePart || "", priceWork: r.priceWork || "" });
};

function renderMoney() {
  const c = car(), recs = carRecs();
  const y = today().slice(0, 4), py = String(+y - 1);
  const sum = (l) => l.reduce((a, r) => a + total(r), 0);
  const thisY = sum(recs.filter((r) => r.date.startsWith(y))), lastY = sum(recs.filter((r) => r.date.startsWith(py))), all = sum(recs);
  const parts = recs.reduce((a, r) => a + (r.pricePart || 0), 0), work = recs.reduce((a, r) => a + (r.priceWork || 0), 0);
  const byCat = Object.keys(CATS).map((k) => [k, sum(recs.filter((r) => r.cat === k))]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const years = [...new Set(recs.map((r) => r.date.slice(0, 4)))].sort().reverse().map((yy) => [yy, sum(recs.filter((r) => r.date.startsWith(yy)))]);
  const max = Math.max(1, ...byCat.map(([, v]) => v));
  // per km: what was spent between the first and the last known mileage
  const kms = recs.filter((r) => r.km).map((r) => r.km);
  const from = kms.length ? Math.min(...kms) : 0, to = Math.max(c.km || 0, ...kms, 0);
  const perKm = to - from > 1000 ? all / (to - from) : 0;
  const top = [...recs].sort((a, b) => total(b) - total(a)).slice(0, 5).filter((r) => total(r) > 0);
  app.innerHTML = `${carHead("Расходы")}
    <div class="grid3"><div class="card"><div class="small muted">${y}</div><div class="big2">${zl(thisY)}</div></div>
      <div class="card"><div class="small muted">${py}</div><div class="big2">${zl(lastY)}</div></div>
      <div class="card"><div class="small muted">Всего</div><div class="big2">${zl(all)}</div></div></div>
    ${all ? `<div class="card"><div class="row"><span class="sp">Запчасти</span><b>${zl(parts)}</b></div><div class="row" style="margin-top:6px"><span class="sp">Работа</span><b>${zl(work)}</b></div>
      ${perKm ? `<div class="row" style="margin-top:6px"><span class="sp">На 1000 км пробега</span><b>${zl(perKm * 1000)}</b></div>
      <div class="small muted" style="margin-top:2px">за ${km(to - from)}: с ${km(from)} до ${km(to)}</div>` : ""}</div>` : ""}
    ${byCat.length ? `<h2>По группам</h2><div class="card">${byCat.map(([k, v]) => `<div class="bar"><div class="row"><span class="sp">${CATS[k][0]} ${CATS[k][1]}</span><b>${zl(v)}</b></div><div class="track"><i style="width:${Math.max(2, (v / max) * 100)}%"></i></div></div>`).join("")}</div>` : ""}
    ${years.length > 1 ? `<h2>По годам</h2><div class="card">${years.map(([yy, v]) => `<div class="row item"><span class="sp">${yy}</span><b>${zl(v)}</b></div>`).join("")}</div>` : ""}
    ${top.length ? `<h2>Самое дорогое</h2><div class="card">${top.map(recRow).join("")}</div>` : ""}
    ${!all ? `<div class="empty">📊<br><br>Впишите цены в заменах — здесь появятся расходы по годам и группам и сколько стоит километр.</div>` : ""}`;
}

window.openRec = (id) => {
  const r = S.recs.find((x) => x.id === id);
  if (!r) return;
  const c = S.cars.find((x) => x.id === r.car) || car();
  const d = dues(c).find((x) => x.r.id === r.id);
  const hist = S.recs.filter((x) => x.car === r.car && x.id !== r.id && partKey(x.part) === partKey(r.part)).sort(sortRecs);
  const ps = r.photos || [];
  openSheet(`<div class="row"><div class="sp"><div class="small muted">${(CATS[r.cat] || CATS.other).join(" ")} · ${esc(c.name)}</div><h1 style="font-size:24px">${esc(r.part)}</h1></div><button class="mini" onclick="closeSheet()">✕</button></div>
    ${ps.length ? `<div class="gal">${ps.map((p) => `<div class="gi" onclick="viewPhoto(this)">${pimg(r, p, "phbig", true)}</div>`).join("")}</div>` : ""}
    <div class="card">
      <div class="row"><span class="sp muted">Дата</span><b>${dmy(r.date)}</b></div>
      <div class="row" style="margin-top:6px"><span class="sp muted">Пробег</span><b>${r.km ? km(r.km) : "—"}</b></div>
      ${since(r) ? `<div class="row" style="margin-top:6px"><span class="sp muted">С тех пор</span><span>${since(r)}</span></div>` : ""}
      ${r.pricePart ? `<div class="row" style="margin-top:6px"><span class="sp muted">Запчасти</span><span>${zl(r.pricePart)}</span></div>` : ""}
      ${r.priceWork ? `<div class="row" style="margin-top:6px"><span class="sp muted">Работа</span><span>${zl(r.priceWork)}</span></div>` : ""}
      ${total(r) ? `<div class="row" style="margin-top:6px"><span class="sp muted">Итого</span><b>${zl(total(r))}</b></div>` : ""}
      ${r.brand ? `<div class="row" style="margin-top:6px"><span class="sp muted">Фирма / номер</span><span>${esc(r.brand)}</span></div>` : ""}
      ${r.where ? `<div class="row" style="margin-top:6px"><span class="sp muted">Где</span><span>${esc(r.where)}</span></div>` : ""}
      ${r.note ? `<div class="small" style="margin-top:10px;white-space:pre-wrap">${esc(r.note)}</div>` : ""}
    </div>
    ${d ? `<div class="card due ${d.cls}"><div class="small muted">🔁 Следующая замена${r.everyKm ? ` · каждые ${km(r.everyKm)}` : ""}${r.everyMonths ? ` · каждые ${r.everyMonths} мес.` : ""}</div><div class="st" style="margin-top:4px">${dueText(d)}</div></div>`
      : r.everyKm || r.everyMonths ? `<div class="card small muted">🔁 Позже эту деталь уже меняли — срок считается от последней замены.</div>` : ""}
    ${hist.length ? `<h2>Раньше меняли</h2><div class="card">${hist.map((x) => `<div class="row item" onclick="openRec('${x.id}')"><span class="sp">${dmy(x.date)}${x.km ? ` · ${km(x.km)}` : ""}</span><span>${total(x) ? zl(total(x)) : ""}</span></div>`).join("")}
      ${hist[0].km && r.km && r.km > hist[0].km ? `<div class="small muted" style="margin-top:6px">Прослужила ${km(r.km - hist[0].km)}</div>` : ""}</div>` : ""}
    <div class="btns2"><button class="btn ghost" onclick="again('${r.id}')">🔁 Заменил снова</button><button class="btn" onclick="openForm('${r.id}')">✏️ Изменить</button></div>
    <button class="btn red" onclick="delRec('${r.id}')">Удалить запись</button>`);
};
window.delRec = async (id) => {
  if (!confirm("Удалить эту запись?")) return;
  try { await api("/rec/" + id, { delete: true }); S.recs = S.recs.filter((x) => x.id !== id); LS.set("cache", S); closeSheet(); render(); toast("Удалено"); }
  catch (e) { toast(navigator.onLine ? String(e.message) : "Нужен интернет"); }
};

// ------------------------------------------------------------------ the form

let F = null;
window.openForm = (id, preset) => {
  const r = id ? S.recs.find((x) => x.id === id) : null;
  const c = car();
  F = r ? { ...r, newPhotos: [], delPhotos: [] }
    : { car: c.id, part: "", cat: "other", date: today(), km: c.km || "", pricePart: "", priceWork: "", brand: "", where: "", note: "", everyKm: 0, everyMonths: 0, photos: [], newPhotos: [], delPhotos: [], ...(preset || {}) };
  if (!r && preset) { F.date = today(); F.km = (S.cars.find((x) => x.id === F.car) || c).km || ""; }
  drawForm();
};
function drawForm() {
  const f = F;
  const places = [...new Set(S.recs.map((r) => r.where).filter(Boolean))].slice(0, 6);
  const kept = (f.photos || []).filter((p) => !f.delPhotos.includes(p.id));
  openSheet(`<div class="row"><h1 class="sp" style="font-size:24px">${f.id ? "Изменить" : "Новая замена"}</h1><button class="mini" onclick="closeSheet()">✕</button></div>
    ${S.cars.length > 1 ? `<label>Машина</label><div class="chips">${S.cars.map((c) => `<button class="${f.car === c.id ? "on" : ""}" onclick="F.car='${c.id}';drawForm()">🚗 ${esc(c.name)}</button>`).join("")}</div>` : ""}
    <label>Что заменили</label><input id="f-part" value="${esc(f.part)}" placeholder="Например: колодки передние" oninput="F.part=this.value;$('#f-sug').innerHTML=partSug(F)">
    <div id="f-sug">${partSug(f)}</div>
    <label>Группа</label><div class="chips">${Object.entries(CATS).map(([k, v]) => `<button class="${f.cat === k ? "on" : ""}" onclick="F.cat='${k}';drawForm()">${v[0]} ${v[1]}</button>`).join("")}</div>
    <div class="btns2"><div><label>Дата</label><input type="date" value="${f.date}" onchange="F.date=this.value"></div>
      <div><label>Пробег, км</label><input inputmode="numeric" value="${esc(f.km)}" placeholder="${car().km || "123456"}" oninput="F.km=this.value"></div></div>
    <div class="btns2"><div><label>Запчасти, zł</label><input inputmode="decimal" value="${esc(f.pricePart)}" placeholder="0" oninput="F.pricePart=this.value"></div>
      <div><label>Работа, zł</label><input inputmode="decimal" value="${esc(f.priceWork)}" placeholder="0" oninput="F.priceWork=this.value"></div></div>
    <label>Следующая замена через</label>
    <div class="chips">${[[0, "—"], [5000, "5 000 км"], [10000, "10 000"], [15000, "15 000"], [30000, "30 000"], [60000, "60 000"], [90000, "90 000"], [120000, "120 000"]].map(([v, t]) => `<button class="${(f.everyKm || 0) === v ? "on" : ""}" onclick="F.everyKm=${v};drawForm()">${t}</button>`).join("")}
      <input class="chipin" inputmode="numeric" placeholder="свой, км" style="width:96px" value="${f.everyKm && ![5000, 10000, 15000, 30000, 60000, 90000, 120000].includes(f.everyKm) ? f.everyKm : ""}" onchange="F.everyKm=Math.round(numIn(this.value)||0);drawForm()"></div>
    <div class="chips">${[[0, "—"], [6, "6 мес."], [12, "1 год"], [24, "2 года"], [36, "3 года"], [48, "4 года"]].map(([v, t]) => `<button class="${(f.everyMonths || 0) === v ? "on" : ""}" onclick="F.everyMonths=${v};drawForm()">${t}</button>`).join("")}</div>
    ${f.everyKm || f.everyMonths ? `<div class="small muted" style="margin-top:6px">Напомню${f.everyKm ? (numIn(f.km) ? ` на ${km(numIn(f.km) + f.everyKm)}` : " — впишите пробег, чтобы считать по км") : ""}${f.everyKm && f.everyMonths ? " или" : ""}${f.everyMonths ? ` ${dmy(addMonths(f.date || today(), f.everyMonths))}` : ""}${f.everyKm && f.everyMonths ? " — что раньше" : ""}.</div>` : ""}
    <details ${f.brand || f.where || f.note || kept.length || f.newPhotos.length ? "open" : ""}><summary>Фирма, сервис, фото чека, заметка</summary>
      <label>Фирма / номер детали</label><input value="${esc(f.brand)}" placeholder="Bosch 0 986 494 …" oninput="F.brand=this.value">
      <label>Где меняли / покупали</label><input value="${esc(f.where)}" placeholder="Сервис, магазин" oninput="F.where=this.value">
      ${places.length ? `<div class="chips">${places.map((p) => `<button class="${f.where === p ? "on" : ""}" onclick="F.where=${esc(JSON.stringify(p))};drawForm()">${esc(p)}</button>`).join("")}</div>` : ""}
      <label>Заметка</label><textarea rows="3" placeholder="Гарантия, что ещё заметили…" oninput="F.note=this.value">${esc(f.note)}</textarea>
      <div class="pts">${kept.map((p) => `<div class="pt">${pimg(f, p, "ph")}<button onclick="F.delPhotos.push('${p.id}');drawForm()">✕</button></div>`).join("")}
        ${f.newPhotos.map((p, i) => `<div class="pt"><img class="ph" src="${p.thumb}"><button onclick="F.newPhotos.splice(${i},1);drawForm()">✕</button></div>`).join("")}</div>
      ${kept.length + f.newPhotos.length < 3 ? `<button class="btn ghost" onclick="$('#photo').click()">📷 Фото чека или детали</button>` : ""}
    </details>
    <button class="btn" onclick="submitForm()">Сохранить</button>`, true);
}
window.numIn = numIn;
// under the name: this car's own earlier parts (↺) and the common ones, narrowed by what is typed
function partSug(f) {
  const t = f.part.trim().toLowerCase();
  if (f.id) return "";
  const known = [...new Set(S.recs.filter((r) => r.car === f.car).map((r) => r.part))].filter((p) => t && p.toLowerCase().includes(t) && p !== f.part).slice(0, 4);
  const sug = t.length > 30 ? [] : PARTS.filter(([n]) => !t || n.toLowerCase().includes(t)).slice(0, t ? 6 : 12);
  return known.length || sug.length ? `<div class="chips">${known.map((p) => `<button class="sug" onclick="pickKnown(${esc(JSON.stringify(p))})">↺ ${esc(p)}</button>`).join("")}${sug.map((p) => `<button onclick="pickPart(${PARTS.indexOf(p)})">${CATS[p[1]][0]} ${esc(p[0])}</button>`).join("")}</div>` : "";
}
window.partSug = partSug;
window.pickPart = (i) => { const [n, cat, k, m] = PARTS[i]; F.part = n; F.cat = cat; if (!F.everyKm && !F.everyMonths) { F.everyKm = k; F.everyMonths = m; } drawForm(); };
// a part this car already had: its group, maker, place and interval come along
window.pickKnown = (p) => {
  const r = S.recs.filter((x) => x.car === F.car && x.part === p).sort(sortRecs)[0];
  F.part = p;
  if (r) Object.assign(F, { cat: r.cat, brand: F.brand || r.brand, where: F.where || r.where, everyKm: F.everyKm || r.everyKm, everyMonths: F.everyMonths || r.everyMonths });
  drawForm();
};
window.submitForm = async () => {
  const f = F;
  if (!f.part.trim()) { toast("Что заменили?"); return; }
  const kmv = numIn(f.km);
  const c = S.cars.find((x) => x.id === f.car);
  if (kmv && c && c.km && kmv > c.km + 50000 && !confirm(`Пробег ${km(kmv)} — намного больше, чем сейчас (${km(c.km)}). Так и есть?`)) return;
  const btn = $("#sheet .btn:last-child"); if (btn) { btn.disabled = true; btn.textContent = "Сохраняю…"; }
  try {
    const { newPhotos, delPhotos, ...data } = f;
    const r0 = await api("/rec", { rec: { ...data, km: kmv ?? "", pricePart: numIn(f.pricePart) ?? 0, priceWork: numIn(f.priceWork) ?? 0 } });
    let rec = r0.rec;
    f.id = rec.id;                                  // a retry after a failed photo does not make a second record
    S.cars = S.cars.map((x) => (x.id === r0.car.id ? r0.car : x));
    while (f.delPhotos.length) { rec = (await api(`/photo/${rec.id}/${f.delPhotos[0]}`, { delete: true })).rec; f.delPhotos.shift(); }
    while (f.newPhotos.length) {
      if (btn) btn.textContent = `Загружаю фото… (${f.newPhotos.length})`;
      rec = (await api("/photo/" + rec.id, { img: f.newPhotos[0].img, thumb: f.newPhotos[0].thumb })).rec; f.newPhotos.shift();
    }
    S.recs = S.recs.some((x) => x.id === rec.id) ? S.recs.map((x) => (x.id === rec.id ? rec : x)) : [rec, ...S.recs];
    LS.set("cache", S);
    if (rec.car !== carId) { carId = rec.car; LS.set("car", carId); }
    closeSheet(); render();
    toast(`Сохранено ✓${total(rec) ? " · " + zl(total(rec)) : ""}`);
  } catch (e) { toast(navigator.onLine ? String(e.message) : "Нужен интернет"); if (btn) { btn.disabled = false; btn.textContent = "Сохранить"; } }
};
$("#photo").addEventListener("change", async (e) => {
  const files = [...e.target.files]; e.target.value = "";
  if (!files.length || !F) return;
  const f = F;
  for (const file of files) {
    if ((f.photos || []).filter((p) => !f.delPhotos.includes(p.id)).length + f.newPhotos.length >= 3) { toast("Не больше 3 фото"); break; }
    try { f.newPhotos.push({ img: await shrink(file, 1600, 0.78), thumb: await shrink(file, 240, 0.65) }); } catch (x) { toast("Не получилось открыть фото"); }
  }
  if (F === f) drawForm();
});
function shrink(file, max, q) {
  return new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); ok(c.toDataURL("image/jpeg", q));
    };
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error("image")); };
    img.src = url;
  });
}

// ------------------------------------------------------------------ «Ещё»: cars, notifications, the second phone, export

function renderMore() {
  const link = `${location.origin}/?join=${box.id}.${box.key}`;
  app.innerHTML = `<h1>Ещё</h1>
    <h2>🚗 Машины</h2><div class="card">${S.cars.map((c) => `<div class="item" onclick="openCar('${c.id}')"><div class="ph noph">🚗</div><div class="sp"><div class="n">${esc(c.name)}${c.plate ? ` <span class="tag">${esc(c.plate)}</span>` : ""}</div>
      <div class="small muted">${c.km ? km(c.km) : "пробег не указан"} · ${S.recs.filter((r) => r.car === c.id).length} записей</div></div><span>›</span></div>`).join("")}
      <button class="btn ghost" onclick="openCar()">＋ Добавить машину</button></div>
    <h2>🔔 Уведомления</h2><div class="card">${pushBlock()}</div>
    <h2>📤 Выгрузка</h2><div class="card"><div class="small muted">Все записи таблицей (CSV) — откроется в Numbers или Excel.</div><button class="btn ghost" onclick="exportCsv()">Скачать таблицу</button></div>
    <h2>📱 Второй телефон</h2><div class="card"><div class="small muted">Этот телефон: <b>${esc(me || "—")}</b>. По ссылке второй телефон видит тот же гараж и может добавлять записи.</div>
      <div class="small muted" style="margin-top:8px">Подключены: ${(S.members || []).map(esc).join(", ") || "—"}</div>
      <button class="btn ghost" onclick="shareLink()">Ссылка для второго телефона</button>
      <div class="small muted" style="margin-top:6px">По ссылке открывается ваш гараж — давайте её только своим. Она же нужна, если телефон поменяете.</div></div>
    <div class="small muted" style="margin-top:24px">Интервалы в подсказках — обычные, для ориентира. Точные — в сервисной книжке вашей машины.</div>`;
  window._link = link;
}
window.openCar = (id) => {
  const c = id ? S.cars.find((x) => x.id === id) : { name: "", plate: "", note: "", km: "" };
  openSheet(`<div class="row"><h1 class="sp" style="font-size:24px">${id ? "Машина" : "Новая машина"}</h1><button class="mini" onclick="closeSheet()">✕</button></div>
    <label>Название</label><input id="c-name" value="${esc(c.name)}" placeholder="Toyota Corolla">
    <label>Номер</label><input id="c-plate" value="${esc(c.plate)}" placeholder="PO 12345" autocapitalize="characters">
    ${id ? "" : `<label>Пробег сейчас, км</label><input id="c-km" inputmode="numeric" placeholder="123456">`}
    <label>Заметка</label><textarea id="c-note" rows="3" placeholder="VIN, двигатель, какое масло…">${esc(c.note || "")}</textarea>
    <button class="btn" onclick="saveCar('${id || ""}')">Сохранить</button>
    ${id && S.cars.length > 1 ? `<button class="btn red" onclick="delCar('${id}')">Удалить машину и её записи</button>` : ""}`);
};
window.saveCar = async (id) => {
  const body = { id: id || undefined, name: $("#c-name").value, plate: $("#c-plate").value, note: $("#c-note").value, km: $("#c-km") ? numIn($("#c-km").value) ?? "" : undefined };
  if (!body.name.trim()) { toast("Название?"); return; }
  try {
    const r = await api("/car", { car: body });
    S.cars = S.cars.some((x) => x.id === r.car.id) ? S.cars.map((x) => (x.id === r.car.id ? r.car : x)) : [...S.cars, r.car];
    if (!id) { carId = r.car.id; LS.set("car", carId); }
    LS.set("cache", S); closeSheet(); render(); toast("Сохранено ✓");
  } catch (e) { toast(navigator.onLine ? String(e.message) : "Нужен интернет"); }
};
window.delCar = async (id) => {
  const c = S.cars.find((x) => x.id === id), n = S.recs.filter((r) => r.car === id).length;
  if (!confirm(`Удалить «${c.name}» и ${n} ${plural(n, "запись", "записи", "записей")}? Вернуть будет нельзя.`)) return;
  try { await api("/car/" + id, { delete: true }); S.cars = S.cars.filter((x) => x.id !== id); S.recs = S.recs.filter((r) => r.car !== id); LS.set("cache", S); closeSheet(); render(); toast("Удалено"); }
  catch (e) { toast(navigator.onLine ? String(e.message) : "Нужен интернет"); }
};
window.exportCsv = async () => {
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["Машина", "Дата", "Пробег, км", "Что заменили", "Группа", "Запчасти, zł", "Работа, zł", "Итого, zł", "Фирма / номер", "Где", "Следующая через, км", "Следующая через, мес.", "Заметка"]];
  for (const r of [...S.recs].sort((a, b) => a.date.localeCompare(b.date))) {
    const c = S.cars.find((x) => x.id === r.car);
    rows.push([c ? c.name : "", r.date, r.km || "", r.part, (CATS[r.cat] || CATS.other)[1], String(r.pricePart || 0).replace(".", ","), String(r.priceWork || 0).replace(".", ","), String(total(r)).replace(".", ","), r.brand, r.where, r.everyKm || "", r.everyMonths || "", r.note]);
  }
  const csv = "\ufeff" + rows.map((r) => r.map(q).join(";")).join("\r\n");
  const file = new File([csv], `garazh-${today()}.csv`, { type: "text/csv" });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: "Гараж" });
    else { const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); }
  } catch (e) {}
};
window.shareLink = async () => {
  try { if (navigator.share) await navigator.share({ title: "Гараж", text: "Наш гараж: замены и расходы", url: window._link }); else { await navigator.clipboard.writeText(window._link); toast("Ссылка скопирована"); } } catch (e) {}
};
const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && S && S.vapid;
function pushBlock() {
  if (LS.get("sub", null)) return `<div class="small">✓ Включены на этом телефоне: когда подходит срок замены (за 2 недели и в день) и когда по пробегу осталось 1000 км.</div><button class="btn ghost" onclick="testPush()">Проверить</button>`;
  if (!canPush()) return `<div class="small muted">Уведомления работают, только когда приложение добавлено на экран «Домой»: Safari → «Поделиться» → «На экран Домой», затем откройте его оттуда (iOS 16.4+).</div>`;
  if (Notification.permission === "denied") return `<div class="small muted">Уведомления выключены: Настройки iPhone → Уведомления → Гараж.</div>`;
  return `<div class="small muted">Напомню, когда подходит замена — по сроку или по пробегу.</div><button class="btn" onclick="enablePush()">🔔 Включить уведомления</button>`;
}
window.enablePush = async () => {
  try {
    if (await Notification.requestPermission() !== "granted") { toast("Не разрешено"); render(); return; }
    const reg = await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(S.vapid.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((S.vapid.length + 3) % 4)), (c) => c.charCodeAt(0));
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
    await api("/push", { sub: sub.toJSON(), who: me });
    LS.set("sub", sub.toJSON());
    toast("🔔 Уведомления включены");
  } catch (e) { toast("Не получилось включить уведомления"); }
  render();
};
window.testPush = async () => { try { const r = await api("/push/test", { endpoint: LS.get("sub", {}).endpoint }); toast(r.ok ? "Отправлено — сейчас придёт" : "Не дошло: " + r.status); } catch (e) { toast(String(e.message)); } };

// ------------------------------------------------------------------ the first start: a new garage, or one by link

function renderStart() {
  const join = new URLSearchParams(location.search).get("join") || "";
  app.innerHTML = `<div style="text-align:center;margin-top:30px;font-size:60px">🔧</div><h1 style="text-align:center">Гараж</h1>
    <div class="small muted" style="text-align:center;margin-top:6px">Что заменили в машине, когда, на каком пробеге и за сколько. Напомню, когда пора менять снова.</div>
    <div class="card"><label>Как вас зовут?</label><input id="who" value="${esc(me)}" placeholder="Артур">
      ${join ? `<button class="btn" onclick="joinBox('${esc(join)}')">Подключиться к гаражу</button>`
        : `<button class="btn" onclick="createBox()">Начать</button>
      <label style="margin-top:18px">Или ссылка с другого телефона</label><input id="code" placeholder="https://…/?join=…"><button class="btn ghost" onclick="joinBox($('#code').value)">Подключиться</button>`}</div>`;
}
window.createBox = async () => {
  me = $("#who").value.trim().slice(0, 40); if (!me) { toast("Как вас зовут?"); return; }
  try {
    const r = await (await fetch("/api/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ who: me }) })).json();
    if (!r.id) throw new Error();
    box = r; LS.set("box", box); LS.set("me", me); history.replaceState(null, "", "/"); await load();
    openCar(S.cars[0].id);   // the first thing: the car's name and number
  } catch (e) { toast("Нужен интернет"); }
};
window.joinBox = async (code) => {
  me = $("#who").value.trim().slice(0, 40); if (!me) { toast("Как вас зовут?"); return; }
  const m = String(code || "").match(/([a-z0-9]{10})\.([a-z0-9]{16})/);
  if (!m) { toast("Не похоже на ссылку гаража"); return; }
  box = { id: m[1], key: m[2] };
  try { await api("/member", { who: me }); LS.set("box", box); LS.set("me", me); history.replaceState(null, "", "/"); await load(); }
  catch (e) { box = null; toast("Ссылка не подходит"); render(); }
};

// ------------------------------------------------------------------ the sheet, tabs, updates

function openSheet(html, keep) {
  const s = $("#sheet"), old = s.querySelector(".in"), top = keep && s.classList.contains("on") && old ? old.scrollTop : 0;
  s.innerHTML = `<div class="in">${html}</div>`; s.classList.add("on"); s.querySelector(".in").scrollTop = top; fillPhotos();
}
function closeSheet() { $("#sheet").classList.remove("on"); F = null; if (pendingReload) setTimeout(reloadNow, 300); }
window.closeSheet = closeSheet;
$("#sheet").addEventListener("click", (e) => { if (e.target.id === "sheet") closeSheet(); });
document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => { if (b.dataset.tab === "add") return openForm(); tab = b.dataset.tab; render(); window.scrollTo(0, 0); }));

// Updates arrive by themselves: each deploy gives sw.js a new version; the app checks it when it comes back on the screen,
// and reloads — but not while a form is open.
let pendingReload = false;
function reloadNow() {
  if ($("#sheet").classList.contains("on")) { pendingReload = true; return; }
  try { sessionStorage.setItem("updated", "1"); } catch (e) {}
  location.reload();
}
if ("serviceWorker" in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register("sw.js").then((reg) => {
    const check = () => reg.update().catch(() => {});
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
    setInterval(check, 5 * 60 * 1000);
  }).catch(() => {});
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController) reloadNow(); });
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data && e.data.tab && box) { tab = e.data.tab; load(); } });
}
try { if (sessionStorage.getItem("updated")) { sessionStorage.removeItem("updated"); setTimeout(() => toast("Обновлено ✓"), 400); } } catch (e) {}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && box && !$("#sheet").classList.contains("on")) load(); });

if (new URLSearchParams(location.search).get("tab") === "due") tab = "due";
render();
if (box) {
  if (location.search) history.replaceState(null, "", "/");
  load();
}
