// «Аптечка» — plain JS, no build step. Data lives on the server (shared by the family's phones); this phone keeps the box
// code, its own name and the last state (so the list opens without internet).
"use strict";

const $ = (s) => document.querySelector(s);
const app = $("#app");
const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const today = () => iso(new Date());
const addDays = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return iso(d); };
const daysTo = (s) => Math.round((new Date(s + "T12:00:00") - new Date(today() + "T12:00:00")) / 864e5);
const dmy = (s) => (s ? `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}` : "");
const hm = (t) => new Date(t).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
const plural = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c);
function toast(t) { const e = $("#toast"); e.textContent = t; e.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove("on"), 2400); }

const FORMS = { tab: ["💊", "Таблетки", "таб."], caps: ["💊", "Капсулы", "капс."], drops: ["💧", "Капли", "мл"], syrup: ["🧴", "Сироп", "мл"],
  cream: ["🧴", "Мазь / крем", "г"], spray: ["🌬️", "Спрей", "доз"], inj: ["💉", "Уколы", "амп."], other: ["📦", "Другое", "шт."] };
// how long a pack is usually good once opened (only a hint — the leaflet says for sure)
const AFTER_HINT = { drops: 28, syrup: 180, cream: 90, spray: 180 };

let box = LS.get("box", null);           // {id, key}
let me = LS.get("me", "");
let S = LS.get("cache", null);           // {meds, log, members, vapid}
let tab = "list";
let who = "";                            // the list filtered by a person
let query = "";

async function api(path, body, method) {
  const r = await fetch("/api/b/" + box.id + path, { method: method || (body ? "POST" : "GET"), headers: { "Content-Type": "application/json", "X-Key": box.key }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
}
async function load() {
  try { S = await api("/state"); LS.set("cache", S); } catch (e) { if (String(e.message) === "key") { toast("Ссылка больше не работает"); } }
  render();
}

// ------------------------------------------------------------------ a medicine: until when it is good, when it was taken

function goodUntil(m) {
  const a = m.expiry || "";
  const b = m.opened && m.afterDays ? addDays(m.opened, m.afterDays - 1) : "";
  return a && b ? (a < b ? a : b) : a || b;
}
// red — gone off, yellow — 30 days or less, green — fine, grey — no date
function state(m) {
  const g = goodUntil(m);
  if (!g) return { cls: "none", text: "срок не указан", d: Infinity };
  const d = daysTo(g);
  const why = m.opened && m.afterDays && (!m.expiry || addDays(m.opened, m.afterDays - 1) <= m.expiry) ? " (после вскрытия)" : "";
  if (d < 0) return { cls: "bad", text: `просрочено с ${dmy(addDays(g, 1))}${why}`, d };
  if (d === 0) return { cls: "bad", text: `сегодня последний день${why}`, d };
  return { cls: d <= 30 ? "soon" : "ok", text: `годен до ${dmy(g)} · ${d < 60 ? `${d} ${plural(d, "день", "дня", "дней")}` : d < 730 ? `${Math.round(d / 30)} мес.` : `${Math.round(d / 365)} г.`}${why}`, d };
}
const lastTake = (m) => (S.log || []).find((e) => e.med === m.id);
function ago(t) {
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return "только что";
  if (mins < 60) return `${mins} мин назад`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h} ч ${mins % 60 ? (mins % 60) + " мин " : ""}назад`;
  return new Date(t).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}
// the interval between doses: «можно снова в 18:30»
function nextOk(m) {
  const l = lastTake(m);
  if (!m.interval || !l) return null;
  const t = l.at + m.interval * 36e5;
  return t > Date.now() ? t : null;
}

// ------------------------------------------------------------------ photos come with the key, so they are fetched, not linked

const photoCache = {};
function fillPhotos() {
  document.querySelectorAll("img[data-ph]").forEach(async (img) => {
    const k = img.dataset.ph + (img.dataset.thumb ? ":t" : "") + ":" + img.dataset.v;
    if (!photoCache[k]) photoCache[k] = fetch(`/api/b/${box.id}/photo/${img.dataset.ph}${img.dataset.thumb ? "?thumb=1" : ""}`, { headers: { "X-Key": box.key } })
      .then((r) => (r.ok ? r.blob() : null)).then((b) => (b ? URL.createObjectURL(b) : "")).catch(() => "");
    const u = await photoCache[k];
    if (u) img.src = u;
  });
}
const photosOf = (m) => m.photos || (m.photo ? [{ id: "p0", at: m.photo }] : []);
const pimg = (m, p, cls, big) => `<img class="${cls}" data-ph="${m.id}/${p.id}" ${big ? "" : 'data-thumb="1"'} data-v="${p.at}" alt="">`;
const thumb = (m) => { const p = photosOf(m)[0]; return p ? pimg(m, p, "ph") : `<div class="ph noph">${FORMS[m.form][0]}</div>`; };
// several photos: a strip to swipe; a tap opens the photo on the whole screen
function gallery(m) {
  const ps = photosOf(m);
  if (!ps.length) return "";
  return `<div class="gal">${ps.map((p) => `<div class="gi" onclick="viewPhoto(this)">${pimg(m, p, "phbig", true)}</div>`).join("")}</div>${ps.length > 1 ? `<div class="small muted" style="text-align:center;margin-top:4px">${ps.length} фото · листайте ←→</div>` : ""}`;
}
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
  if (tab === "list") renderList();
  else if (tab === "log") renderLog();
  else renderMore();
  fillPhotos();
}

function medCard(m) {
  const st = state(m), l = lastTake(m), nx = nextOk(m);
  const low = m.qty !== null && m.qty !== undefined && m.lowAt && m.qty <= m.lowAt;
  return `<div class="med ${st.cls}" onclick="openMed('${m.id}')">${thumb(m)}
    <div class="sp"><div class="n">${esc(m.name)}${m.who ? `<span class="tag">${esc(m.who)}</span>` : ""}</div>
      <div class="small st">${st.text}</div>
      <div class="small muted">${m.opened ? `открыто ${dmy(m.opened)}` : "не открыто"}${m.qty !== null && m.qty !== undefined ? ` · <span class="${low ? "warn" : ""}">осталось ${m.qty} ${esc(m.unit || FORMS[m.form][2])}</span>` : ""}${l ? ` · принято ${ago(l.at)}` : ""}</div>
      ${nx ? `<div class="small warn">⏱ следующий приём не раньше ${hm(nx)}</div>` : ""}</div>
    ${m.times && m.times.length || m.interval || l ? `<button class="take" onclick="event.stopPropagation();take('${m.id}')">✅<small>Принял</small></button>` : ""}</div>`;
}
function renderList() {
  const meds = S.meds.filter((m) => !m.done && (!who || m.who === who || !m.who) && (!query || (m.name + " " + m.note + " " + m.place + " " + m.dose).toLowerCase().includes(query.toLowerCase())));
  const by = meds.map((m) => [m, state(m)]).sort((a, b) => a[1].d - b[1].d || a[0].name.localeCompare(b[0].name));
  const bad = by.filter(([, s]) => s.cls === "bad"), soon = by.filter(([, s]) => s.cls === "soon"), rest = by.filter(([, s]) => s.cls !== "bad" && s.cls !== "soon");
  const people = [...new Set(S.meds.filter((m) => !m.done && m.who).map((m) => m.who))];
  const due = S.meds.filter((m) => !m.done && (m.times || []).length && (!m.until || m.until >= today()));
  app.innerHTML = `<div class="row"><h1 class="sp">Аптечка</h1><button class="mini" onclick="openForm()">＋ Добавить</button></div>
    ${S.meds.some((m) => !m.done) ? `<input type="search" placeholder="🔍 Поиск: название, где лежит…" value="${esc(query)}" oninput="query=this.value;renderList();fillPhotos()" id="qs">` : ""}
    ${people.length ? `<div class="chips"><button class="${!who ? "on" : ""}" onclick="who='';render()">Все</button>${people.map((p) => `<button class="${who === p ? "on" : ""}" onclick="who='${esc(p)}';render()">${esc(p)}</button>`).join("")}</div>` : ""}
    ${due.length ? todayCard(due) : ""}
    ${bad.length ? `<h2 class="neg">⚠️ Просрочено · ${bad.length}</h2><div class="card">${bad.map(([m]) => medCard(m)).join("")}<div class="small muted" style="margin-top:8px">Просроченные лекарства сдают в аптеку — в мусор их выбрасывать нельзя.</div></div>` : ""}
    ${soon.length ? `<h2 class="warn">⏳ Скоро истекает · ${soon.length}</h2><div class="card">${soon.map(([m]) => medCard(m)).join("")}</div>` : ""}
    ${rest.length ? `<h2>Всё · ${rest.length}</h2><div class="card">${rest.map(([m]) => medCard(m)).join("")}</div>` : ""}
    ${!S.meds.some((m) => !m.done) ? `<div class="empty">💊<br><br>Аптечка пуста. Нажмите «＋ Добавить» — сфотографируйте упаковку, впишите название, срок годности и когда открыли.<br><br>Приложение напомнит за месяц и за неделю до конца срока.</div>` : ""}`;
  const q = $("#qs"); if (q && document.activeElement !== q && query) { q.focus(); q.setSelectionRange(query.length, query.length); }
}
// today's doses: what is planned, what is already taken
function todayCard(due) {
  const now = new Date(), t0 = new Date(today() + "T00:00:00").getTime();
  const rows = [];
  for (const m of due) for (const t of m.times) {
    const taken = (S.log || []).some((e) => e.med === m.id && e.at >= t0 && Math.abs(e.at - new Date(today() + "T" + t + ":00").getTime()) < 3 * 36e5);
    rows.push({ m, t, taken, late: !taken && `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}` > t });
  }
  rows.sort((a, b) => a.t.localeCompare(b.t));
  return `<h2>Сегодня</h2><div class="card">${rows.map((r) => `<div class="item"><b style="width:52px">${r.t}</b><div class="sp" onclick="openMed('${r.m.id}')">${esc(r.m.name)}${r.m.who ? ` <span class="small muted">· ${esc(r.m.who)}</span>` : ""}<div class="small muted">${esc(r.m.dose || "")}</div></div>
    ${r.taken ? `<span class="pos">✓</span>` : `<button class="mini ${r.late ? "warnb" : ""}" onclick="take('${r.m.id}')">Принял</button>`}</div>`).join("")}</div>`;
}

window.take = async (id) => {
  const m = S.meds.find((x) => x.id === id);
  const nx = nextOk(m);
  if (nx && !confirm(`${m.name}: с прошлого приёма прошло меньше ${m.interval} ч. Можно не раньше ${hm(nx)}. Всё равно отметить?`)) return;
  try {
    const r = await api("/take/" + id, { who: me });
    S.log = [r.entry, ...(S.log || [])];
    S.meds = S.meds.map((x) => (x.id === id ? r.med : x));
    LS.set("cache", S);
    toast(`✅ ${m.name} — ${hm(r.entry.at)}${r.med.qty !== null && r.med.qty !== undefined ? ` · осталось ${r.med.qty}` : ""}`);
    render();
    if ($("#sheet").classList.contains("on")) openMed(id);
  } catch (e) { toast("Нужен интернет"); }
};
window.untake = async (lid) => {
  if (!confirm("Убрать эту отметку о приёме?")) return;
  try { const r = await api("/untake/" + lid, {}); S.log = S.log.filter((e) => e.id !== lid); if (r.med) S.meds = S.meds.map((x) => (x.id === r.med.id ? r.med : x)); LS.set("cache", S); render(); } catch (e) { toast("Нужен интернет"); }
};

function renderLog() {
  const log = (S.log || []).slice(0, 200);
  let html = `<h1>Приёмы</h1>`;
  if (!log.length) return (app.innerHTML = html + `<div class="empty">🕘<br><br>Здесь будет, кто, что и когда принял. Нажимайте «✅ Принял» у лекарства — чтобы не дать дважды и знать, когда можно снова.</div>`);
  let day = "";
  html += `<div class="card">`;
  for (const e of log) {
    const m = S.meds.find((x) => x.id === e.med) || { name: "удалено", form: "other", id: "" };
    const d = new Date(e.at).toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" });
    if (d !== day) { html += `<div class="day">${d}</div>`; day = d; }
    html += `<div class="item"><b style="width:52px">${hm(e.at)}</b><div class="sp">${esc(m.name)}<div class="small muted">${e.who ? esc(e.who) : ""}${e.n && e.n !== 1 ? ` · ${e.n} ${esc(m.unit || FORMS[m.form][2])}` : ""}</div></div><button class="mini" onclick="untake('${e.id}')">✕</button></div>`;
  }
  app.innerHTML = html + `</div>`;
}

// ------------------------------------------------------------------ a medicine's card

window.openMed = (id) => {
  const m = S.meds.find((x) => x.id === id);
  if (!m) return;
  const st = state(m), l = lastTake(m), nx = nextOk(m);
  const log = (S.log || []).filter((e) => e.med === id).slice(0, 8);
  const ceny = location.origin.replace("://apteka.", "://ceny.");
  openSheet(`<div class="row shead"><b class="sp" style="font-size:20px">${esc(m.name)}</b><button class="x" onclick="closeSheet()" aria-label="Закрыть">✕</button></div>
    ${gallery(m)}
    <div class="card ${st.cls}"><div class="st"><b>${st.text}</b></div>
      <div class="small muted" style="margin-top:4px">${m.expiry ? `на упаковке: до ${dmy(m.expiry)}` : "срок на упаковке не указан"}${m.afterDays ? ` · после вскрытия ${m.afterDays} дн.` : ""}</div>
      <div class="small" style="margin-top:4px">${m.opened ? `Открыто ${dmy(m.opened)}` : `Ещё не открыто <button class="mini" onclick="openToday('${m.id}')">Открыл сегодня</button>`}</div></div>
    <div class="card">
      ${m.dose ? `<div><span class="muted small">Доза</span><br><b>${esc(m.dose)}</b></div>` : ""}
      <div class="small muted" style="margin-top:6px">${FORMS[m.form][0]} ${FORMS[m.form][1]}${m.who ? ` · для: ${esc(m.who)}` : ""}${m.place ? ` · лежит: ${esc(m.place)}` : ""}</div>
      ${m.qty !== null && m.qty !== undefined ? `<div class="small" style="margin-top:6px">Осталось: <b class="${m.lowAt && m.qty <= m.lowAt ? "warn" : ""}">${m.qty} ${esc(m.unit || FORMS[m.form][2])}</b>${m.lowAt ? ` · напомню купить при ${m.lowAt}` : ""}</div>` : ""}
      ${m.times && m.times.length ? `<div class="small" style="margin-top:6px">⏰ Напоминания: ${m.times.join(", ")}${m.until ? ` · до ${dmy(m.until)}` : ""}</div>` : ""}
      ${m.interval ? `<div class="small" style="margin-top:6px">⏱ Между приёмами не меньше ${m.interval} ч</div>` : ""}
      ${m.note ? `<div class="small" style="margin-top:6px">📝 ${esc(m.note)}</div>` : ""}</div>
    <button class="btn" onclick="take('${m.id}')">✅ Принял сейчас</button>
    <div class="small muted" style="text-align:center;margin-top:6px">${l ? `Последний раз: ${ago(l.at)}${l.who ? ` (${esc(l.who)})` : ""}` : "Ещё не отмечали"}${nx ? ` · <span class="warn">снова не раньше ${hm(nx)}</span>` : ""}</div>
    ${log.length ? `<h2>Приёмы</h2><div class="card">${log.map((e) => `<div class="item"><span class="sp">${new Date(e.at).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}${e.who ? ` · ${esc(e.who)}` : ""}</span><button class="mini" onclick="untake('${e.id}')">✕</button></div>`).join("")}</div>` : ""}
    <div class="btns2"><button class="btn ghost" onclick="openForm('${m.id}')">✏️ Изменить</button>
      <a class="btn ghost" href="${esc(ceny)}/?q=${encodeURIComponent(m.name)}" target="_blank" rel="noopener">🛒 Где дешевле</a></div>
    <button class="btn ghost" onclick="setDone('${m.id}', ${!m.done})">${m.done ? "↩️ Вернуть в аптечку" : "🗑 Закончилось / выбросил"}</button>
    <button class="btn red" onclick="delMed('${m.id}')">Удалить совсем</button>`);
};
window.openToday = async (id) => { const m = S.meds.find((x) => x.id === id); await saveMed({ ...m, opened: today() }); openMed(id); toast(`Открыто сегодня — ${state({ ...m, opened: today() }).text}`); };
window.setDone = async (id, done) => { const m = S.meds.find((x) => x.id === id); await saveMed({ ...m, done }); closeSheet(); toast(done ? "В архиве («Ещё» → Архив)" : "Снова в аптечке"); };
window.delMed = async (id) => {
  if (!confirm("Удалить лекарство вместе с фото?")) return;
  try { await api("/med/" + id, { delete: true }); S.meds = S.meds.filter((x) => x.id !== id); LS.set("cache", S); closeSheet(); render(); } catch (e) { toast("Нужен интернет"); }
};
async function saveMed(m) {
  const r = await api("/med", { med: m });
  S.meds = S.meds.some((x) => x.id === r.med.id) ? S.meds.map((x) => (x.id === r.med.id ? r.med : x)) : [r.med, ...S.meds];
  LS.set("cache", S); render();
  return r.med;
}

// ------------------------------------------------------------------ add / change

let F = null;   // the form being filled
window.openForm = (id) => {
  const m = id && S.meds.find((x) => x.id === id);
  F = m ? { ...m, times: [...(m.times || [])], expiry: m.expiry ? m.expiry.slice(0, 7) : "" }
    : { name: "", who: who || "", form: "tab", dose: "", opened: "", afterDays: 0, expiry: "", qty: "", unit: "", perDose: 1, lowAt: "", interval: 0, times: [], until: "", place: "", note: "" };
  F.newPhotos = []; F.delPhotos = [];
  drawForm();
};
function drawForm() {
  const f = F, hint = AFTER_HINT[f.form];
  const people = [...new Set([...(S.members || []), ...S.meds.map((m) => m.who).filter(Boolean)])];
  openSheet(`<div class="row shead"><b class="sp" style="font-size:20px">${f.id ? "Изменить" : "Новое лекарство"}</b><button class="x" onclick="closeSheet()" aria-label="Закрыть">✕</button></div>
    ${formPhotos(f)}
    <label>Название</label><div class="row"><input id="fName" value="${esc(f.name)}" placeholder="Нурофен для детей 100 мг/5 мл" oninput="F.name=this.value" onchange="autoGuess()" style="flex:1">
      ${S.ai ? `<button class="mini ai" onclick="guessNow()" ${f.guessing ? "disabled" : ""}>${f.guessing ? "…" : "✨"}</button>` : ""}</div>
    ${f.guessing ? `<div class="small muted" style="margin-top:6px">✨ Ищу инструкцию в интернете${f.newPhotos.length ? " и читаю дату с фото" : ""}… (10–30 с, можно заполнять дальше)</div>` : ""}
    ${f.hint ? `<div class="hint small">${f.hint}</div>` : ""}
    <label>Для кого</label><div class="chips"><button class="${!f.who ? "on" : ""}" onclick="F.who='';drawForm()">Для всех</button>${people.map((p) => `<button class="${f.who === p ? "on" : ""}" onclick="F.who='${esc(p)}';drawForm()">${esc(p)}</button>`).join("")}<button onclick="newWho()">＋</button></div>
    <label>Форма</label><div class="chips">${Object.entries(FORMS).map(([k, v]) => `<button class="${f.form === k ? "on" : ""}" onclick="F.form='${k}';F.formSet=1;drawForm()">${v[0]} ${v[1]}</button>`).join("")}</div>
    <label>Доза и как принимать</label><input id="fDose" value="${esc(f.dose)}" placeholder="5 мл до 3 раз в день, после еды" oninput="F.dose=this.value">
    <label>Срок годности на упаковке</label><input type="month" value="${esc(f.expiry)}" onchange="F.expiry=this.value;drawForm()">
    <label>Когда открыли</label><div class="chips"><button class="${!f.opened ? "on" : ""}" onclick="F.opened='';drawForm()">Ещё не открыто</button><button class="${f.opened === today() ? "on" : ""}" onclick="F.opened=today();drawForm()">Сегодня</button>
      <input type="date" class="chipin" value="${esc(f.opened)}" max="${today()}" onchange="F.opened=this.value;drawForm()"></div>
    <label>После вскрытия годно${hint ? ` <span class="muted">(для этой формы часто ${hint} дн. — смотрите вкладыш)</span>` : ""}</label>
    <div class="chips">${[[0, "Как на упаковке"], [14, "14 дн."], [28, "28 дн."], [30, "1 мес."], [90, "3 мес."], [180, "6 мес."], [365, "1 год"]].map(([d, n]) => `<button class="${+f.afterDays === d ? "on" : ""} ${hint === d && +f.afterDays !== d ? "sug" : ""}" onclick="F.afterDays=${d};F.afterSet=1;drawForm()">${n}</button>`).join("")}
      <input type="number" class="chipin" style="width:90px" inputmode="numeric" placeholder="дней" value="${[0, 14, 28, 30, 90, 180, 365].includes(+f.afterDays) ? "" : esc(f.afterDays)}" onchange="F.afterDays=+this.value||0;F.afterSet=1;drawForm()"></div>
    ${(() => { const st = state({ ...f, expiry: f.expiry ? lastDay(f.expiry) : "" }); if (st.d === Infinity) return "";
      // how it is counted: the earlier of the date on the pack and «opened + N days»
      const pack = f.expiry ? lastDay(f.expiry) : "", byOpen = f.opened && f.afterDays ? addDays(f.opened, f.afterDays - 1) : "";
      const why = pack && byOpen ? (byOpen < pack ? `открыто ${dmy(f.opened)} + ${f.afterDays} дн. — это раньше, чем на упаковке (${dmy(pack)}); если в инструкции нет срока после вскрытия — «Как на упаковке»` : `на упаковке ${dmy(pack)} — раньше, чем открыто + ${f.afterDays} дн. (${dmy(byOpen)})`)
        : byOpen ? `открыто ${dmy(f.opened)} + ${f.afterDays} дн.` : !f.opened && f.afterDays ? `после вскрытия будет ${f.afterDays} дн. — укажите, когда открыли` : "";
      return `<div class="small ${st.cls === "ok" ? "pos" : st.cls === "bad" ? "neg" : "warn"}" style="margin-top:6px">→ ${st.text}</div>${why ? `<div class="small muted" style="margin-top:2px">${why}</div>` : ""}`; })()}
    <details ${f.qty !== "" && f.qty !== null || f.times.length || f.interval ? "open" : ""}><summary>Количество, напоминания, интервал</summary>
      <label>Сколько осталось</label><div class="row"><input id="fQty" type="number" inputmode="decimal" value="${f.qty ?? ""}" placeholder="20" oninput="F.qty=this.value" style="flex:1">
        <input value="${esc(f.unit || FORMS[f.form][2])}" oninput="F.unit=this.value" style="width:90px"></div>
      <div class="row"><div class="sp"><label>За один приём</label><input type="number" inputmode="decimal" value="${esc(f.perDose)}" oninput="F.perDose=this.value"></div>
        <div class="sp"><label>Напомнить купить при</label><input type="number" inputmode="decimal" value="${esc(f.lowAt || "")}" placeholder="5" oninput="F.lowAt=this.value"></div></div>
      <label>Между приёмами не меньше</label><div class="chips">${[[0, "Не важно"], [4, "4 ч"], [6, "6 ч"], [8, "8 ч"], [12, "12 ч"], [24, "24 ч"]].map(([h, n]) => `<button class="${+f.interval === h ? "on" : ""}" onclick="F.interval=${h};drawForm()">${n}</button>`).join("")}</div>
      <label>Напоминать принять в</label><div class="chips">${f.times.map((t, i) => `<button class="on" onclick="F.times.splice(${i},1);drawForm()">${t} ✕</button>`).join("")}
        <input type="time" class="chipin" onchange="if(this.value&&!F.times.includes(this.value)){F.times.push(this.value);F.times.sort();drawForm()}"></div>
      ${f.times.length ? `<label>Курс до (необязательно)</label><input type="date" value="${esc(f.until)}" onchange="F.until=this.value">` : ""}</details>
    <label>Где лежит</label><input value="${esc(f.place)}" placeholder="кухня, верхняя полка" oninput="F.place=this.value">
    <label>Заметка</label><input value="${esc(f.note)}" placeholder="от температуры; врач сказал…" oninput="F.note=this.value">
    <button class="btn" onclick="submitForm()">Сохранить</button>`, true);
}

// up to 5 photos: those already saved (✕ — removed on «Сохранить») and the new ones
function formPhotos(f) {
  const old = photosOf(f).filter((p) => !f.delPhotos.includes(p.id));
  const n = old.length + f.newPhotos.length;
  const tiles = old.map((p) => `<div class="pt">${pimg(f, p, "ph")}<button onclick="F.delPhotos.push('${p.id}');drawForm()">✕</button></div>`)
    .concat(f.newPhotos.map((p, i) => `<div class="pt"><img class="ph" src="${p.thumb}" alt=""><button onclick="F.newPhotos.splice(${i},1);drawForm()">✕</button></div>`));
  const add = n < 5 ? `<button class="btn ghost" onclick="$('#photo').click()">${!n ? (S.ai ? "📷 Фото упаковки — ✨ сам прочитаю срок" : "📷 Фото упаковки") : `📷 Ещё фото (${n} из 5)`}</button>` : `<div class="small muted">5 из 5 фото</div>`;
  return (tiles.length ? `<div class="pts">${tiles.join("")}</div>` : "") + add +
    (n === 1 && !f.id ? `<div class="small muted" style="margin-top:6px">Снимите и сторону с датой (EXP / «Годен до»), и вкладыш — до 5 фото.</div>` : "");
}

// ✨ Claude fills what is still empty: the name (from the photo), the form, the date on the pack (only if it is on the photo),
// days after opening. What the user has set by hand is not touched.
let guessedFor = "";
window.autoGuess = () => { if (F && S.ai && (F.name.trim().length >= 3 || F.newPhotos.length) && !F.id) guessNow(true); };
window.guessNow = async (auto) => {
  if (!F || F.guessing) return;
  const name = F.name.trim(), imgs = F.newPhotos.map((p) => p.img), img = imgs.length;
  if (!name && !img) { toast("Впишите название или сфотографируйте упаковку"); return; }
  const key = name + "|" + imgs.map((x) => x.length).join(",");
  if (auto && key === guessedFor) return;
  guessedFor = key;
  const f = F; f.guessing = true; drawForm();
  let done; f.pending = new Promise((r) => (done = r));
  try {
    const g = await api("/guess", { name, imgs });
    if (F !== f) return;                                      // the form was closed meanwhile
    const got = [];
    if (g.name && !f.name.trim()) {
      f.name = g.name; got.push("название");
      if (guessedFor === key) guessedFor = f.name.trim() + "|" + imgs.map((x) => x.length).join(",");   // its own name: not asked again
    }
    if (g.form && !f.formSet && g.form !== f.form) { f.form = g.form; got.push("форма"); }
    if (g.expiry && !f.expiry) { f.expiry = g.expiry; got.push("срок с упаковки"); }
    if (g.afterDays && !f.afterSet) { f.afterDays = g.afterDays; got.push("после вскрытия " + g.afterDays + " дней"); }
    f.hint = [`✨ ${g.known ? "" : "Не уверен. "}${got.length ? "Заполнил: " + got.join(", ") + "." : "Добавить нечего."}`,
      g.afterNote && "После вскрытия: " + esc(g.afterNote), g.storage && "Хранение: " + esc(g.storage),
      !g.expiry && !f.expiry ? (img ? "Дату на фото не разглядел — впишите с упаковки." : "Дату с упаковки впишите сами или сфотографируйте её.") : "",
      `<span class="muted">Проверьте по вкладышу.${g.cost ? ` · $${g.cost.toFixed(3)}` : ""}</span>`].filter(Boolean).join("<br>");
  } catch (e) { if (F === f) f.hint = "✨ " + esc(navigator.onLine ? e.message : "Нужен интернет"); }
  f.guessing = false; done();
  if (F === f && !f.saving) { drawForm(); autoGuess(); }   // photos added meanwhile: look at them too
};
const lastDay = (ym) => { const [y, m] = ym.split("-").map(Number); return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`; };
window.today = today;
window.newWho = () => { const w = prompt("Для кого? (имя)"); if (w && w.trim()) { F.who = w.trim().slice(0, 40); drawForm(); } };
window.submitForm = async () => {
  const f = F;
  if (!f.name.trim() && !f.guessing) { toast("Впишите название"); return; }
  const btn = $("#sheet .btn:last-child"); if (btn) { btn.disabled = true; btn.textContent = f.guessing ? "Жду ✨…" : "Сохраняю…"; }
  f.saving = true;
  if (f.guessing) await f.pending;   // what Claude finds goes in too
  if (!f.name.trim()) { f.saving = false; drawForm(); toast("Впишите название"); return; }
  try {
    const { newPhotos, delPhotos, hint, pending, ...data } = f;
    let med = await saveMed({ ...data, expiry: f.expiry || "", qty: f.qty === "" ? null : f.qty });
    f.id = med.id;                                  // a retry after a failed photo does not make a second medicine
    while (f.delPhotos.length) { med = (await api(`/photo/${med.id}/${f.delPhotos[0]}`, { delete: true })).med; f.delPhotos.shift(); }
    while (f.newPhotos.length) {
      if (btn) btn.textContent = `Загружаю фото… (${f.newPhotos.length})`;
      med = (await api("/photo/" + med.id, { img: f.newPhotos[0].img, thumb: f.newPhotos[0].thumb })).med; f.newPhotos.shift();
    }
    S.meds = S.meds.map((x) => (x.id === med.id ? med : x)); LS.set("cache", S); render();
    closeSheet();
    toast(`Сохранено — ${state(med).text}`);
  } catch (e) { toast(navigator.onLine ? String(e.message) : "Нужен интернет"); f.saving = false; if (btn) { btn.disabled = false; btn.textContent = "Сохранить"; } }
};
// several can be picked at once from the gallery; the camera gives one at a time
let photoTimer = 0;
$("#photo").addEventListener("change", async (e) => {
  const files = [...e.target.files]; e.target.value = "";
  if (!files.length || !F) return;
  const f = F;
  for (const file of files) {
    if (photosOf(f).filter((p) => !f.delPhotos.includes(p.id)).length + f.newPhotos.length >= 5) { toast("Не больше 5 фото"); break; }
    try { f.newPhotos.push({ img: await shrink(file, 1400, 0.75), thumb: await shrink(file, 240, 0.65) }); } catch (x) { toast("Не получилось открыть фото"); }
  }
  if (F !== f) return;
  drawForm();
  // wait a moment: the next photo may follow, then ✨ looks at all of them in one go
  clearTimeout(photoTimer); photoTimer = setTimeout(autoGuess, 2500);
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

// ------------------------------------------------------------------ «Ещё»: notifications, the family, the archive

function renderMore() {
  const arch = S.meds.filter((m) => m.done);
  const link = `${location.origin}/?join=${box.id}.${box.key}`;
  app.innerHTML = `<h1>Ещё</h1>
    <h2>🔔 Уведомления</h2><div class="card">${pushBlock()}</div>
    <h2>👨‍👩‍👧 Семья</h2><div class="card"><div class="small muted">Этот телефон: <b>${esc(me || "—")}</b>. Все телефоны по одной ссылке видят одну аптечку и отметки «Принял».</div>
      <div class="small muted" style="margin-top:8px">Участники: ${(S.members || []).map(esc).join(", ") || "—"}</div>
      <button class="btn ghost" onclick="shareLink()">📤 Ссылка для второго телефона</button>
      <div class="small muted" style="margin-top:6px">По ссылке открывается ваша аптечка — давайте её только своим.</div></div>
    <h2>🗑 Архив · ${arch.length}</h2>${arch.length ? `<div class="card">${arch.map((m) => `<div class="item" onclick="openMed('${m.id}')">${thumb(m)}<div class="sp">${esc(m.name)}<div class="small muted">${state(m).text}</div></div><span>›</span></div>`).join("")}</div>` : `<div class="small muted">Пусто. Сюда уходят закончившиеся и выброшенные.</div>`}
    <div class="small muted" style="margin-top:24px">Срок «после вскрытия» и дозы берите из вкладыша или у врача/фармацевта — приложение только напоминает.</div>`;
  window._link = link;
}
window.shareLink = async () => {
  try { if (navigator.share) await navigator.share({ title: "Аптечка", text: "Наша аптечка", url: window._link }); else { await navigator.clipboard.writeText(window._link); toast("Ссылка скопирована"); } } catch (e) {}
};
const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && S && S.vapid;
function pushBlock() {
  if (LS.get("sub", null)) return `<div class="small">✓ Включены на этом телефоне: за месяц, за неделю и в последний день срока (в 9:00), а ещё в часы приёма.</div><button class="btn ghost" onclick="testPush()">Проверить</button>`;
  if (!canPush()) return `<div class="small muted">Уведомления работают, только когда приложение добавлено на экран «Домой»: Safari → «Поделиться» → «На экран Домой», затем откройте его оттуда (iOS 16.4+).</div>`;
  if (Notification.permission === "denied") return `<div class="small muted">Уведомления выключены: Настройки iPhone → Уведомления → Аптечка.</div>`;
  return `<div class="small muted">Напомню за месяц и за неделю до конца срока, в последний день — и в часы приёма.</div><button class="btn" onclick="enablePush()">🔔 Включить уведомления</button>`;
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

// ------------------------------------------------------------------ the first start: a new box, or the family's one by link

function renderStart() {
  const join = new URLSearchParams(location.search).get("join") || "";
  app.innerHTML = `<div style="text-align:center;margin-top:30px;font-size:60px">💊</div><h1 style="text-align:center">Аптечка</h1>
    <div class="small muted" style="text-align:center;margin-top:6px">Лекарства с фото, сроком годности и датой вскрытия. Напомню, пока не поздно.</div>
    <div class="card"><label>Как вас зовут?</label><input id="who" value="${esc(me)}" placeholder="Артур">
      ${join ? `<button class="btn" onclick="joinBox('${esc(join)}')">Подключиться к семейной аптечке</button>`
        : `<button class="btn" onclick="createBox()">Создать аптечку</button>
      <label style="margin-top:18px">Или ссылка с другого телефона</label><input id="code" placeholder="https://…/?join=…"><button class="btn ghost" onclick="joinBox($('#code').value)">Подключиться</button>`}</div>`;
}
window.createBox = async () => {
  me = $("#who").value.trim().slice(0, 40); if (!me) { toast("Как вас зовут?"); return; }
  try {
    const r = await (await fetch("/api/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ who: me }) })).json();
    if (!r.id) throw new Error();
    box = r; LS.set("box", box); LS.set("me", me); history.replaceState(null, "", "/"); await load();
  } catch (e) { toast("Нужен интернет"); }
};
window.joinBox = async (code) => {
  me = $("#who").value.trim().slice(0, 40); if (!me) { toast("Как вас зовут?"); return; }
  const m = String(code || "").match(/([a-z0-9]{10})\.([a-z0-9]{16})/);
  if (!m) { toast("Не похоже на ссылку аптечки"); return; }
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
  // a notification tapped while the app is open: the medicine's card
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data && e.data.med && box) load().then(() => openMed(e.data.med)); });
}
try { if (sessionStorage.getItem("updated")) { sessionStorage.removeItem("updated"); setTimeout(() => toast("Обновлено ✓"), 400); } } catch (e) {}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && box) load(); });

const medParam = new URLSearchParams(location.search).get("med");
render();
if (box) {
  if (location.search) history.replaceState(null, "", "/");
  load().then(() => { if (medParam && S.meds.some((m) => m.id === medParam)) openMed(medParam); });
  setInterval(() => { if (document.visibilityState === "visible") load(); }, 60000);
}
