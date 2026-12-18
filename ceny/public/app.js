// «Где дешевле» — plain JS, no build step. The search runs on the server (Claude + web search); everything else —
// the last result, the history and «Хочу купить» — is kept on this phone.
"use strict";

const $ = (s) => document.querySelector(s);
const app = $("#app");
const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => (Math.round((n || 0) * 100) / 100).toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " zł";
const today = () => new Date().toISOString().slice(0, 10);
const dmy = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
const rid = () => Math.random().toString(36).slice(2, 10);
const safeUrl = (u) => (/^https?:\/\//.test(u || "") ? u : "#");
function toast(t) { const e = $("#toast"); e.textContent = t; e.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove("on"), 2200); }

let tab = "find";
let status = LS.get("status", { ai: true, code: false });
let q = "";
let photo = null;            // data:image/jpeg;base64,… made small on the phone
let busy = null;             // {start, q} while the server searches
let res = LS.get("last", null);   // {q, at, product, query, offers, tips, photo}
let sortBy = "total";
let wishCheck = null;        // the «Хочу купить» item being re-checked
// quick — Claude Haiku, a few searches (≈30 s); fast — Claude Haiku, every shop with delivery (1–3 min); best — Claude Opus
let mode = LS.get("mode", "fast");
const MODE = { quick: { n: "⚡ Быстро", t: "≈30 с", guess: 0.03, wait: "обычно 20–40 секунд" },
  fast: { n: "📋 Все магазины", t: "1–3 мин", guess: 0.08, wait: "обычно 1–3 минуты: проверяю все сайты и доставку" },
  best: { n: "🎯 Точнее", t: "Opus", guess: 0.5, wait: "обычно 1–3 минуты: проверяю все сайты и доставку" } };

// ------------------------------------------------------------------ the Anthropic balance
// Anthropic has no API that tells what is left on the account, so the phone keeps it: the sum put in (entered once, or
// corrected from platform.claude.com → Billing) minus what each search cost (the server counts it from the usage).
const usd = (n) => "$" + (Math.round((n || 0) * 100) / 100).toFixed(2).replace(".", ",");
function balance() { const b = LS.get("bal", null); return b ? { ...b, left: b.amount - b.spent } : null; }
function spend(cost) {
  if (!(cost > 0)) return;
  const b = LS.get("bal", null);
  if (b) { b.spent = Math.round((b.spent + cost) * 10000) / 10000; LS.set("bal", b); }
  const c = LS.get("costs", { fast: [], best: [] });
  (c[mode] = [...(c[mode] || []), cost].slice(-10));
  LS.set("costs", c);
}
// what one search usually costs in this mode: the average of the last ones, or a first guess
function avgCost(m) { const l = (LS.get("costs", {})[m] || []); return l.length ? l.reduce((a, b) => a + b, 0) / l.length : (MODE[m] || MODE.fast).guess; }
function balChip() {
  if (!status.ai) return "";
  const b = balance();
  if (!b) return `<button class="bal" onclick="setBalance()">💳 Баланс?</button>`;
  const n = Math.floor(Math.max(0, b.left) / avgCost(mode));
  const cls = b.left <= avgCost(mode) * 2 ? "neg" : b.left <= avgCost(mode) * 10 ? "warn" : "pos";
  return `<button class="bal ${cls}" onclick="setBalance()">💳 ≈ ${usd(b.left)}<small>≈ ${n} ${n % 10 === 1 && n % 100 !== 11 ? "поиск" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "поиска" : "поисков"}</small></button>`;
}
window.setBalance = () => {
  const b = balance();
  const t = prompt(`Сколько сейчас на балансе Anthropic, в $?\n(Посмотреть: platform.claude.com → Settings → Billing.)${b ? `\nСейчас по подсчёту приложения: ≈ ${usd(b.left)}, потрачено с ${b.date.slice(8, 10)}.${b.date.slice(5, 7)}: ${usd(b.spent)}` : ""}`, b ? (Math.round(b.left * 100) / 100).toString().replace(".", ",") : "5");
  if (t === null) return;
  const v = Number(String(t).replace(",", ".").replace(/[^\d.]/g, ""));
  if (!(v >= 0)) return;
  LS.set("bal", { amount: v, spent: 0, date: today() });
  render();
};

// ------------------------------------------------------------------ search

// the links work without the AI too: every big site's own search with the words filled in
function links(text) {
  const t = encodeURIComponent(text || "");
  return [
    ["Ceneo", `https://www.ceneo.pl/;szukaj-${t}`],
    ["Allegro", `https://allegro.pl/listing?string=${t}&order=p`],
    ["Google Покупки", `https://www.google.com/search?tbm=shop&gl=pl&hl=pl&q=${t}`],
    ["Amazon.pl", `https://www.amazon.pl/s?k=${t}&s=price-asc-rank`],
    ["OLX (б/у)", `https://www.olx.pl/oferty/q-${encodeURIComponent((text || "").trim().replace(/\s+/g, "-"))}/?search%5Border%5D=filter_float_price:asc`],
    ["Skąpiec", `https://www.skapiec.pl/szukaj/w_calym_serwisie/${t}`],
    ["AliExpress", `https://www.aliexpress.com/w/wholesale-${encodeURIComponent((text || "").trim().replace(/\s+/g, "-"))}.html?SortType=price_asc`],
    ["Temu", `https://www.temu.com/search_result.html?search_key=${t}`],
    ["eBay", `https://www.ebay.pl/sch/i.html?_nkw=${t}&_sop=15`],
  ];
}
const linkChips = (text) => `<div class="chips">${links(text).map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${n} ↗</a>`).join("")}
  <a href="https://lens.google.com/" target="_blank" rel="noopener">📷 Google Lens ↗</a></div>`;

// The search runs on the server: the phone hands in a job (kept in «job» on the phone) and may be closed. While the app is on
// the screen it asks how the job is going; when it comes back it picks the result up. A notification says when it is done.
async function find(text, img) {
  if (busy) return;
  if (!text && !img) { toast("Напишите, что ищете, или сфотографируйте"); return; }
  busy = { start: Date.now(), q: text };
  render();
  try {
    const r = await fetch("/api/find", { method: "POST", headers: { "Content-Type": "application/json", "X-Code": LS.get("code", "") },
      body: JSON.stringify({ q: text, img: img || undefined, mode, sub: LS.get("sub", null) || undefined }) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { busy = null; LS.set("code", ""); status.code = true; askCode(); return; }
    if (j.noKey) { status.ai = false; LS.set("status", status); throw new Error("nokey"); }
    if (!r.ok || !j.job) throw new Error(j.error || "Ошибка " + r.status);
    LS.set("job", { id: j.job, q: text, photo: !!img, mode, at: Date.now(), wish: wishCheck });
    wishCheck = null; photo = null;
    busy = { start: Date.now(), q: text, job: j.job };
    render();
    poll();
  } catch (e) {
    busy = null; wishCheck = null;
    res = e.message === "nokey" ? null : { error: navigator.onLine ? String(e.message) : "Нет интернета", q: text };
    render();
  }
}

// ask the server about the job: every 4 s while the app is on the screen
async function poll() {
  clearTimeout(poll.t);
  const job = LS.get("job", null);
  if (!job) { if (busy && busy.job) { busy = null; render(); } return; }
  if (!busy) { busy = { start: job.at, q: job.q, job: job.id }; render(); }
  if (document.visibilityState !== "visible") return;
  let j;
  try { const r = await fetch("/api/job/" + job.id, { cache: "no-store" }); j = await r.json(); } catch (e) { poll.t = setTimeout(poll, 8000); return; }
  if (LS.get("job", null)?.id !== job.id) return;          // picked up meanwhile
  if (j.status === "run") {
    // the first prices while the search goes on
    if (j.partial && j.partial.offers && j.partial.offers.length && busy && (!busy.partial || busy.partial.offers.length !== j.partial.offers.length)) {
      busy.partial = { ...j.partial, q: job.q, at: Date.now() };
      if (tab === "find") render();
    }
    poll.t = setTimeout(poll, 3000);
    return;
  }
  LS.set("job", null);
  busy = null;
  const was = mode; mode = job.mode || mode; spend(j.cost); mode = was;
  if (j.noMoney) { const b = LS.get("bal", null); if (b) { b.spent = b.amount; LS.set("bal", b); } }
  if (j.status === "done" && j.result) {
    res = { ...j.result, q: job.q, at: Date.now(), photo: job.photo };
    if (j.cost) setTimeout(() => toast(`Поиск стоил ≈ ${usd(j.cost)}`), 400);
    LS.set("last", res);
    const h = LS.get("hist", []).filter((x) => x.q !== job.q || x.product !== res.product);
    LS.set("hist", [res, ...h].slice(0, 25));
    if (job.wish) updateWish(job.wish, res);
  } else res = { error: j.error || "Поиск не получился", q: job.q };
  tab = "find";
  render();
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") poll(); });
window.forgetJob = () => { if (!confirm("Не ждать этот поиск? (Он всё равно досчитается и будет оплачен.)")) return; LS.set("job", null); busy = null; render(); };

// notifications: only from the app on the Home screen (iOS 16.4+), asked for by a tap
const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && status.vapid;
window.enablePush = async () => {
  try {
    if (await Notification.requestPermission() !== "granted") { toast("Уведомления не разрешены — можно включить в Настройках iPhone"); render(); return; }
    const reg = await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(status.vapid.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((status.vapid.length + 3) % 4)), (c) => c.charCodeAt(0));
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
    LS.set("sub", sub.toJSON());
    toast("🔔 Уведомления включены — для следующих поисков");
  } catch (e) { toast("Не получилось включить уведомления"); }
  render();
};
function pushHint() {
  if (LS.get("sub", null)) return `<div class="small muted" style="margin-top:6px">🔔 Пришлю уведомление, когда найду — приложение можно закрыть.</div>`;
  if (!canPush()) return navigator.standalone === false || !window.matchMedia("(display-mode: standalone)").matches
    ? `<div class="small muted" style="margin-top:6px">Приложение можно закрыть — результат будет ждать здесь. Чтобы приходило уведомление, добавьте приложение на экран «Домой».</div>`
    : `<div class="small muted" style="margin-top:6px">Приложение можно закрыть — результат будет ждать здесь.</div>`;
  if (Notification.permission === "denied") return `<div class="small muted" style="margin-top:6px">Приложение можно закрыть — результат будет ждать здесь. (Уведомления выключены в Настройках iPhone.)</div>`;
  return `<button class="btn ghost" onclick="enablePush()">🔔 Сообщать, когда найдено</button><div class="small muted" style="margin-top:6px">Приложение можно закрыть — результат будет ждать здесь.</div>`;
}

window.go = () => { q = $("#q").value.trim(); find(q, photo); };
window.setMode = (m) => { mode = m; LS.set("mode", m); q = $("#q").value; render(); };
window.dropPhoto = () => { photo = null; render(); };
$("#photo").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  try { photo = await shrink(f, 1280, 0.75); } catch (x) { toast("Не получилось открыть фото"); return; }
  render();
});

function shrink(file, max, qual) {
  return new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); ok(c.toDataURL("image/jpeg", qual));
    };
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error("image")); };
    img.src = url;
  });
}

function askCode() {
  const c = prompt("Код доступа к поиску (его задали при установке):");
  if (c) { LS.set("code", c.trim()); toast("Код сохранён — нажмите «Найти» ещё раз"); }
  render();
}
window.askCode = askCode;

// ------------------------------------------------------------------ screens

function render() {
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  if (tab === "find") renderFind();
  else if (tab === "wish") renderWish();
  else renderHist();
}

const WAIT = ["Определяю товар…", "Ищу магазины…", "Сравниваю цены на Ceneo…", "Смотрю Allegro и Amazon…", "Проверяю доставку…", "Считаю итог с доставкой…"];
function renderFind() {
  const cur = $("#q"); if (cur && !busy) q = cur.value;   // what is typed survives a redraw
  let html = `<div class="row"><h1 class="sp">Где дешевле</h1>${balChip()}</div>
    <textarea id="q" rows="2" placeholder="${photo ? "Подсказка к фото (необязательно): размер 42, чёрный…" : "Что ищете? Например: AirPods Pro 2, Lego 42115, Pampers 4 (174 шт)"}">${esc(busy ? busy.q : q)}</textarea>
    ${photo ? `<div class="preview"><img src="${photo}" alt=""><button onclick="dropPhoto()" aria-label="Убрать фото">✕</button></div>` : ""}
    ${photo && !busy ? `<div class="small muted" style="margin-top:4px">Найду товар по самому фото. Можно дописать подсказку: размер, цвет, модель.</div>` : ""}
    ${status.ai ? `<div class="chips">${Object.entries(MODE).map(([k, m]) => `<button class="${mode === k ? "on" : ""}" onclick="setMode('${k}')">${m.n} <span class="small">≈${usd(avgCost(k))}</span></button>`).join("")}</div>` : ""}
    <div class="btns"><button class="btn ghost" onclick="$('#photo').click()" ${busy ? "disabled" : ""}>📷 Фото</button>
      <button class="btn" onclick="go()" ${busy ? "disabled" : ""}>🔎 ${photo ? "Найти по фото" : "Найти дешевле"}</button></div>`;
  if (!status.ai) html += `<div class="card small">Умный поиск ещё не включён (на сервере нет ключа Claude). Пока — поиск самому по сайтам, от дешёвых:</div>`;
  if (busy) {
    const s = Math.round((Date.now() - busy.start) / 1000);
    const jm = (LS.get("job", null) || {}).mode || mode;
    const P = busy.partial;
    html += P ? `<div class="card row" style="align-items:center"><div class="spin" style="width:26px;height:26px;border-width:3px;margin:0"></div>
        <div class="sp"><b>Ищу дальше — список дополняется</b><div class="small muted"><span id="waitS">${s}</span> с · уже ${P.offers.length} ${P.offers.length % 10 === 1 && P.offers.length % 100 !== 11 ? "цена" : P.offers.length % 10 >= 2 && P.offers.length % 10 <= 4 && (P.offers.length % 100 < 10 || P.offers.length % 100 >= 20) ? "цены" : "цен"}, проверяю другие магазины и доставку</div></div>
        ${busy.job ? `<button class="mini" onclick="forgetJob()">Не ждать</button>` : ""}</div>${pushHint()}${resultHtml(P, true)}`
      : `<div class="card wait"><div class="spin"></div><b id="waitT">${WAIT[Math.min(WAIT.length - 1, Math.floor(s / (jm === "quick" ? 6 : 15)))]}</b>
      <div class="small muted" style="margin-top:6px"><span id="waitS">${s}</span> с · ${(MODE[jm] || MODE.fast).wait}.${jm === "quick" ? "" : " Первые цены покажу, как только найду."}</div>
      ${pushHint()}${busy.job ? `<button class="mini" style="margin-top:10px" onclick="forgetJob()">Не ждать</button>` : ""}</div>`;
    // only the seconds change each second — the list stays put, so it can be scrolled and tapped
    clearInterval(renderFind.t);
    renderFind.t = setInterval(() => {
      if (!busy || tab !== "find") return clearInterval(renderFind.t);
      const n = Math.round((Date.now() - busy.start) / 1000), e = $("#waitS"), t = $("#waitT");
      if (e) e.textContent = n;
      if (t) t.textContent = WAIT[Math.min(WAIT.length - 1, Math.floor(n / (jm === "quick" ? 6 : 15)))];
    }, 1000);
  } else if (res && res.error) {
    html += `<div class="card"><b class="neg">Не получилось</b><div class="small muted" style="margin-top:4px">${esc(res.error)}</div>
      <button class="btn ghost" onclick="find(${esc(JSON.stringify(res.q || ""))}, null)">Ещё раз</button></div>`;
  } else if (res && res.offers) html += resultHtml(res);
  else if (status.ai) html += `<div class="empty">🛒<br><br>Напишите название или сфотографируйте товар (или ценник, коробку, штрихкод) —
    найду цены во всех магазинах, где он есть, с ценой и сроком доставки.</div>`;
  const words = (res && !res.error && res.query) || q;
  html += `<h2>Искать самому${words ? ": " + esc(words) : ""}</h2>${linkChips(words)}`;
  if (!status.ai || (res && res.error)) html += `<div class="small muted" style="margin-top:6px">Ссылки открывают поиск сайта, отсортированный по цене (где сайт это умеет).</div>`;
  app.innerHTML = html;
}

function shipText(o) {
  if (o.ship === null || o.ship === undefined) return `<span class="warn">доставка не указана</span>`;
  return o.ship === 0 ? `<span class="pos">доставка бесплатно</span>` : `доставка ${fmt(o.ship)}`;
}
function resultHtml(r, partial) {
  const list = [...r.offers].sort(sortBy === "price" ? (a, b) => a.price - b.price : (a, b) => a.total - b.total || (a.ship === null) - (b.ship === null));
  if (!list.length) return `<div class="card"><b>${esc(r.product || r.q)}</b><div class="small muted" style="margin-top:4px">Цен не нашлось. Попробуйте написать точнее (бренд, модель) или поищите самому по ссылкам ниже.</div></div>`;
  const best = bestOf(r.offers);
  const used = r.offers.filter((o) => o.used && o.total < best.total).sort((a, b) => a.total - b.total)[0];
  const max = Math.max(...r.offers.map((o) => o.total));
  const shops = new Set(r.offers.map((o) => o.shop.toLowerCase())).size;
  return `<div class="card best"><div class="small muted">${esc(r.product || r.q)}</div>
      <div class="small" style="margin-top:6px">${partial ? "Пока дешевле всего" : "Дешевле всего с доставкой"}</div>
      <div class="big">${fmt(best.total)}</div>
      <div class="small">${esc(best.shop)} · товар ${fmt(best.price)} + ${shipText(best)}${best.days ? ` · 🚚 ${esc(best.days)}` : ""}</div>
      ${max > best.total ? `<div class="small pos" style="margin-top:4px">Экономия до ${fmt(max - best.total)} по сравнению с самым дорогим</div>` : ""}
      ${used ? `<div class="small warn" style="margin-top:4px">Б/у дешевле: ${fmt(used.total)} на ${esc(used.shop)}</div>` : ""}
      ${best.agg ? `<div class="small warn" style="margin-top:6px">Магазин не найден — откроется сайт сравнения цен, там цена может отличаться</div>`
        : best.listing ? `<div class="small warn" style="margin-top:6px">Ссылки на само предложение нет — откроется поиск, там цена может отличаться</div>` : best.sure ? `<div class="small pos" style="margin-top:4px">✓ Цена проверена на странице предложения</div>` : ""}
      <a class="btn" href="${esc(safeUrl(best.url))}" target="_blank" rel="noopener">${best.agg ? "Открыть сравнение цен" : best.listing ? "Открыть поиск" : "Открыть предложение"} · ${esc(best.shop)} ↗</a>
      ${partial ? "" : `<button class="btn ghost" onclick="saveWish()">⭐ В «Хочу купить» — следить за ценой</button>`}</div>
    ${r.incomplete ? `<div class="small warn" style="margin-top:8px">Поиск прервался — показаны цены, которые успел найти.</div>` : ""}
    <h2>${partial ? "Найдено пока" : "Все магазины"} · ${shops}</h2>
    <div class="chips"><button class="${sortBy === "total" ? "on" : ""}" onclick="setSort('total')">Итого с доставкой</button><button class="${sortBy === "price" ? "on" : ""}" onclick="setSort('price')">Цена товара</button></div>
    <div class="card">${list.map((o) => `<a class="offer" href="${esc(safeUrl(o.url))}" target="_blank" rel="noopener">
      <div class="sp"><div class="n">${esc(o.shop)}${o === best ? `<span class="tag g">дешевле всего</span>` : ""}${o.used ? `<span class="tag y">б/у</span>` : ""}${o.agg ? `<span class="tag y">📊 сравнение цен</span>` : o.listing ? `<span class="tag y">🔍 поиск</span>` : o.sure ? `<span class="tag g">✓ цена проверена</span>` : ""}</div>
        <div class="t">${esc(o.title)}</div>
        <div class="small">${fmt(o.price)} · ${shipText(o)}</div>
        <div class="small muted">${o.days ? "🚚 " + esc(o.days) : "🚚 срок не указан"}${o.note ? " · " + esc(o.note) : ""}</div>
        ${o.agg ? `<div class="small warn">Это сайт сравнения цен, а не магазин — цена в его списке может быть устаревшей</div>`
          : o.listing ? `<div class="small warn">Ссылка на поиск, а не на само предложение — там цена может быть другой</div>` : ""}</div>
      <div class="r"><div class="tot">${fmt(o.total)}</div><div class="small muted">итого</div>${o.total > best.total ? `<div class="small neg">+${fmt(o.total - best.total)}</div>` : ""}<div class="small muted" style="margin-top:4px">↗</div></div></a>`).join("")}</div>
    ${r.tips && r.tips.length ? `<h2>💡 Как сэкономить</h2><div class="card small">${r.tips.map((t) => `<div style="margin:4px 0">• ${esc(t)}</div>`).join("")}</div>` : ""}
    ${partial ? "" : `<div class="small muted" style="margin-top:8px">${r.cost ? `Поиск стоил ≈ ${usd(r.cost)}. ` : ""}Найдено ${new Date(r.at).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}. Цены и доставка — как на сайтах при поиске; перед покупкой проверьте на сайте.</div>`}`;
}
window.setSort = (s) => { sortBy = s; render(); };
window.find = find;

// ------------------------------------------------------------------ «Хочу купить»: the best price is kept, checked again on demand

window.saveWish = () => {
  if (!res || !res.offers || !res.offers.length) return;
  const best = bestOf(res.offers);
  const list = LS.get("wish", []);
  const name = res.product || res.q;
  if (list.some((w) => w.name === name)) { toast("Уже в «Хочу купить»"); return; }
  const t = prompt("Желаемая цена (zł) — подсвечу, когда станет не дороже. Можно оставить пустым:", "");
  list.unshift({ id: rid(), name, query: res.q || res.query, target: Number(String(t || "").replace(",", ".")) || 0, best: pick(best), first: best.total, seen: [{ d: today(), p: best.total }], date: today() });
  LS.set("wish", list);
  toast("⭐ Сохранено");
};
// the best offer is the cheapest new one with delivery; a used one counts only when nothing new was found
// the best offer: the cheapest new one with delivery whose link leads to the offer itself (not to a search page, where that
// price may not be); then any new one; a used one only when nothing new was found
function bestOf(offers) {
  const by = [...offers].sort((a, b) => a.total - b.total);
  return by.find((o) => !o.used && !o.listing) || by.find((o) => !o.used) || by[0];
}
const pick = (o) => ({ total: o.total, price: o.price, ship: o.ship, days: o.days, shop: o.shop, url: o.url });
function updateWish(id, r) {
  const list = LS.get("wish", []);
  const w = list.find((x) => x.id === id);
  if (!w || !r.offers || !r.offers.length) return;
  const best = bestOf(r.offers);
  const was = w.best.total;
  w.best = pick(best);
  w.seen = [...(w.seen || []).filter((s) => s.d !== today()), { d: today(), p: best.total }].slice(-20);
  LS.set("wish", list);
  setTimeout(() => toast(best.total < was ? `↓ Подешевело на ${fmt(was - best.total)}` : best.total > was ? `↑ Подорожало на ${fmt(best.total - was)}` : "Цена та же"), 300);
}
window.checkWish = (id) => {
  const w = LS.get("wish", []).find((x) => x.id === id);
  if (!w) return;
  wishCheck = id; q = w.query || w.name; photo = null; tab = "find";
  find(q, null);
};
window.delWish = (id) => { if (!confirm("Убрать из «Хочу купить»?")) return; LS.set("wish", LS.get("wish", []).filter((w) => w.id !== id)); render(); };
window.setTarget = (id) => {
  const list = LS.get("wish", []); const w = list.find((x) => x.id === id); if (!w) return;
  const t = prompt("Желаемая цена (zł):", w.target || ""); if (t === null) return;
  w.target = Number(String(t).replace(",", ".")) || 0; LS.set("wish", list); render();
};
function renderWish() {
  const list = LS.get("wish", []);
  let html = `<h1>Хочу купить</h1>`;
  if (!list.length) return (app.innerHTML = html + `<div class="empty">⭐<br><br>Найдите товар и нажмите «В «Хочу купить»» — здесь будет лучшая цена с доставкой, как она менялась, и кнопка «Проверить снова».</div>`);
  const sum = list.reduce((a, w) => a + w.best.total, 0);
  html += `<div class="small muted" style="margin-top:6px">Всего по лучшим ценам: <b>${fmt(sum)}</b></div>`;
  html += list.map((w) => {
    const ch = w.best.total - w.first;
    const hit = w.target && w.best.total <= w.target;
    return `<div class="card ${hit ? "best" : ""}"><div class="row"><b class="sp">${esc(w.name)}</b><button class="mini" onclick="delWish('${w.id}')">✕</button></div>
      <div class="row" style="margin-top:8px"><div class="sp"><div class="big" style="font-size:24px">${fmt(w.best.total)}</div>
        <div class="small">${esc(w.best.shop)} · товар ${fmt(w.best.price)} + ${shipText(w.best)}${w.best.days ? " · 🚚 " + esc(w.best.days) : ""}</div>
        ${ch ? `<div class="small ${ch < 0 ? "pos" : "neg"}">${ch < 0 ? "↓ " : "↑ +"}${fmt(Math.abs(ch))} с ${dmy(w.date)}</div>` : `<div class="small muted">с ${dmy(w.date)} без изменений</div>`}
        <div class="small ${hit ? "pos" : "muted"}" onclick="setTarget('${w.id}')">🎯 ${w.target ? (hit ? `Цена достигнута (хотели ≤ ${fmt(w.target)})` : `Жду ≤ ${fmt(w.target)}`) : "Задать желаемую цену"}</div></div></div>
      ${(w.seen || []).length > 1 ? `<div class="small muted" style="margin-top:6px">${w.seen.map((s) => `${dmy(s.d)} — ${fmt(s.p)}`).join(" · ")}</div>` : ""}
      <div class="btns"><a class="btn ghost" href="${esc(safeUrl(w.best.url))}" target="_blank" rel="noopener">Открыть ↗</a><button class="btn" onclick="checkWish('${w.id}')" ${busy ? "disabled" : ""}>🔄 Проверить снова</button></div></div>`;
  }).join("");
  app.innerHTML = html;
}

// ------------------------------------------------------------------ history: the earlier results, without searching again

function renderHist() {
  const list = LS.get("hist", []);
  let html = `<h1>История</h1>`;
  if (!list.length) return (app.innerHTML = html + `<div class="empty">🕘<br><br>Здесь будут прошлые поиски — их можно открыть без нового поиска.</div>`);
  html += `<div class="card">${list.map((r, i) => {
    const best = r.offers && r.offers.length ? bestOf(r.offers) : null;
    return `<div class="item" onclick="openHist(${i})"><div style="font-size:22px">${r.photo ? "📷" : "🔎"}</div><div class="sp"><div>${esc(r.product || r.q)}</div>
      <div class="small muted">${new Date(r.at).toLocaleDateString("ru-RU")} · ${r.offers ? r.offers.length : 0} предл.${best ? " · " + esc(best.shop) : ""}</div></div>
      <div><b>${best ? fmt(best.total) : "—"}</b></div></div>`;
  }).join("")}</div><button class="btn ghost" onclick="clearHist()">Очистить историю</button>`;
  app.innerHTML = html;
}
window.openHist = (i) => { res = LS.get("hist", [])[i]; q = res.q || ""; photo = null; tab = "find"; render(); window.scrollTo(0, 0); };
window.clearHist = () => { if (confirm("Очистить историю поиска?")) { LS.set("hist", []); render(); } };

// ------------------------------------------------------------------ start

document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => { tab = b.dataset.tab; render(); window.scrollTo(0, 0); }));
fetch("/api/status").then((r) => r.json()).then((s) => {
  status = s; LS.set("status", s);
  if (s.code && !LS.get("code", "")) askCode(); else render();
}).catch(() => {});
// Updates arrive by themselves: each deploy gives sw.js a new version; when the app comes back on the screen (and every few
// minutes) it asks for sw.js, the new one takes over and the page reloads. A search in progress is not lost — it is on the server.
if ("serviceWorker" in navigator) {
  const hadController = !!navigator.serviceWorker.controller;   // the very first install is not an update
  navigator.serviceWorker.register("sw.js").then((reg) => {
    const check = () => reg.update().catch(() => {});
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
    setInterval(check, 5 * 60 * 1000);
  }).catch(() => {});
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) return;
    try { sessionStorage.setItem("updated", "1"); } catch (e) {}
    location.reload();
  });
  // a notification tapped while the app is open
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data && e.data.job) poll(); });
}
try { if (sessionStorage.getItem("updated")) { sessionStorage.removeItem("updated"); setTimeout(() => toast("Обновлено ✓"), 400); } } catch (e) {}
// /?q=… — opened from another app (e.g. «Аптечка» → «🛒 Где дешевле»): the name is put in the search field, the search
// itself is started by the user (it costs money)
{ const pq = new URLSearchParams(location.search).get("q"); if (pq) { q = pq.slice(0, 200); tab = "find"; } }
if (location.search) history.replaceState(null, "", "/");
render();
poll();
