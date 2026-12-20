// «Гараж» — a separate iPhone web app: which car parts were replaced, when, for how much and at what mileage; when the
// next replacement is due (by km or by months); what the car has cost. Notifications when a replacement comes due.
//
// One Durable Object per garage; a second phone joins with the link /?join=<id>.<key>.
//   POST /api/create            {who}                    → {id, key}
//   GET  /api/g/<id>/state      (X-Key)                  → {cars, recs, members, vapid}
//   POST /api/g/<id>/car        (X-Key) {car}            a car, new or changed → {car}
//   POST /api/g/<id>/car/<cId>  (X-Key) {delete: true}   the car and all its records
//   POST /api/g/<id>/km/<cId>   (X-Key) {km}             the odometer now → {car}
//   POST /api/g/<id>/rec        (X-Key) {rec}            a replacement, new or changed → {rec, car}
//   POST /api/g/<id>/rec/<rId>  (X-Key) {delete: true}
//   POST /api/g/<id>/photo/<rId> (X-Key) {img, thumb}    a receipt/part photo (up to 3), base64 JPEG made small on the phone
//   GET  /api/g/<id>/photo/<rId>/<pId> (X-Key) [?thumb=1] → image/jpeg
//   POST /api/g/<id>/photo/<rId>/<pId> (X-Key) {delete: true}
//   POST /api/g/<id>/member     (X-Key) {who}
//   POST /api/g/<id>/push       (X-Key) {sub, who}       this phone gets notifications
//   POST /api/g/<id>/push/test  (X-Key) {endpoint}
import { DurableObject } from "cloudflare:workers";
import { newVapid, webPush } from "./push.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      if (url.pathname === "/api/create" && request.method === "POST") {
        const id = rand(10), key = rand(16);
        const body = await request.json().catch(() => ({}));
        const r = await garage(env, id).fetch("https://internal/init", { method: "POST", body: JSON.stringify({ key, who: body.who, origin: url.origin }) });
        return r.ok ? json({ id, key }) : json({ error: "init" }, 500);
      }
      const m = url.pathname.match(/^\/api\/g\/([a-z0-9]{10})(\/.*)$/);
      if (!m) return json({ error: "not found" }, 404);
      return garage(env, m[1]).fetch(new Request("https://internal" + m[2] + url.search, {
        method: request.method, headers: { "X-Key": request.headers.get("X-Key") || "", "X-Origin": url.origin },
        body: request.method === "GET" ? undefined : await request.text(),
      }));
    } catch (e) {
      return json({ error: String(e.message || e).slice(0, 200) }, 500);
    }
  },
};
const garage = (env, id) => env.GARAGE.get(env.GARAGE.idFromName(id));

const CATS = ["engine", "oil", "filters", "brakes", "susp", "tires", "elec", "cool", "trans", "body", "other"];

export class Garage extends DurableObject {
  async alarm() { await ring(this.ctx.storage); }

  async fetch(request) {
    const url = new URL(request.url);
    const s = this.ctx.storage;
    const body = request.method === "GET" ? {} : await request.json().catch(() => ({}));
    if (url.pathname === "/init") {
      if (await s.get("key")) return json({ error: "exists" }, 409);
      await s.put("key", body.key);
      await s.put("members", body.who ? [name(body.who)] : []);
      await s.put("origin", body.origin);
      await s.put("cars", [{ id: rand(8), name: "Моя машина", plate: "", km: 0, kmAt: 0, created: Date.now() }]);
      await s.put("recs", []);
      return json({ ok: true });
    }
    if (request.headers.get("X-Key") !== (await s.get("key"))) return json({ error: "key" }, 403);
    const origin = request.headers.get("X-Origin");
    if (/^https:\/\//.test(origin || "")) await s.put("origin", origin);
    let cars = (await s.get("cars")) || [];
    let recs = (await s.get("recs")) || [];

    if (url.pathname === "/state") {
      return json({ cars, recs, members: (await s.get("members")) || [], vapid: (await vapidOf(s)).pub });
    }
    if (url.pathname === "/car" && request.method === "POST") {
      const v = body.car || {};
      const old = cars.find((x) => x.id === v.id);
      const car = {
        id: old ? old.id : rand(8),
        name: str(v.name, 40) || "Машина",
        plate: str(v.plate, 16).toUpperCase(),
        note: str(v.note, 200),                    // VIN, engine, oil type…
        km: old ? old.km : num(v.km, 3e6) || 0,    // the odometer is changed through /km (it may send a notification)
        kmAt: old ? old.kmAt : (num(v.km, 3e6) ? Date.now() : 0),
        created: old ? old.created : Date.now(),
      };
      if (cars.length >= 20 && !old) return json({ error: "Не больше 20 машин" }, 400);
      cars = old ? cars.map((x) => (x.id === car.id ? car : x)) : [...cars, car];
      await s.put("cars", cars);
      await schedule(s);
      return json({ ok: true, car });
    }
    const cd = url.pathname.match(/^\/car\/([a-z0-9]{8})$/);
    if (cd && body.delete) {
      if (cars.length <= 1) return json({ error: "Последнюю машину удалить нельзя" }, 400);
      const gone = recs.filter((r) => r.car === cd[1]);
      await s.delete(gone.flatMap((r) => (r.photos || []).flatMap((p) => [`img:${r.id}:${p.id}`, `thm:${r.id}:${p.id}`])));
      await s.put("recs", recs.filter((r) => r.car !== cd[1]));
      await s.put("cars", cars.filter((x) => x.id !== cd[1]));
      await schedule(s);
      return json({ ok: true });
    }
    const km = url.pathname.match(/^\/km\/([a-z0-9]{8})$/);
    if (km) {
      const car = cars.find((x) => x.id === km[1]);
      if (!car) return json({ error: "no car" }, 404);
      const v = num(body.km, 3e6);
      if (v === null) return json({ error: "Пробег?" }, 400);
      car.km = Math.round(v); car.kmAt = Date.now();
      await s.put("cars", cars);
      await kmNotify(s, car, recs);
      return json({ ok: true, car });
    }
    if (url.pathname === "/rec" && request.method === "POST") {
      const v = body.rec || {};
      const old = recs.find((x) => x.id === v.id);
      const rec = cleanRec(v, old);
      if (!rec.part) return json({ error: "Что заменили?" }, 400);
      const car = cars.find((x) => x.id === rec.car);
      if (!car) return json({ error: "Какая машина?" }, 400);
      recs = old ? recs.map((x) => (x.id === rec.id ? rec : x)) : [rec, ...recs];
      if (recs.length > 5000) return json({ error: "Слишком много записей" }, 400);
      await s.put("recs", recs);
      // a replacement at a higher mileage than known: the odometer moves on with it
      if (rec.km && rec.km > (car.km || 0)) { car.km = rec.km; car.kmAt = Date.now(); await s.put("cars", cars); }
      await schedule(s);
      return json({ ok: true, rec, car });
    }
    const rd = url.pathname.match(/^\/rec\/([a-z0-9]{8})$/);
    if (rd && body.delete) {
      const gone = recs.find((x) => x.id === rd[1]);
      if (gone) await s.delete((gone.photos || []).flatMap((p) => [`img:${gone.id}:${p.id}`, `thm:${gone.id}:${p.id}`]));
      await s.put("recs", recs.filter((x) => x.id !== rd[1]));
      await schedule(s);
      return json({ ok: true });
    }
    const ph = url.pathname.match(/^\/photo\/([a-z0-9]{8})(?:\/([a-z0-9]{6}))?$/);
    if (ph) {
      const rec = recs.find((x) => x.id === ph[1]);
      if (!rec) return json({ error: "no record" }, 404);
      rec.photos = rec.photos || [];
      const pid = ph[2];
      if (request.method === "GET") {
        const bytes = pid && (await s.get(`${url.searchParams.get("thumb") ? "thm" : "img"}:${rec.id}:${pid}`));
        return bytes ? new Response(bytes, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=31536000" } }) : json({ error: "no photo" }, 404);
      }
      if (body.delete) {
        if (pid) await s.delete([`img:${rec.id}:${pid}`, `thm:${rec.id}:${pid}`]);
        rec.photos = rec.photos.filter((p) => p.id !== pid);
      } else {
        if (rec.photos.length >= 3) return json({ error: "Не больше 3 фото" }, 400);
        const img = b64(body.img), thumb = b64(body.thumb);
        if (!img || img.byteLength > 1900000 || !thumb || thumb.byteLength > 200000) return json({ error: "Фото слишком большое" }, 400);
        const p = { id: rand(6), at: Date.now() };
        await s.put(`img:${rec.id}:${p.id}`, img);
        await s.put(`thm:${rec.id}:${p.id}`, thumb);
        rec.photos.push(p);
      }
      await s.put("recs", recs);
      return json({ ok: true, rec });
    }
    if (url.pathname === "/member") {
      const w = name(body.who);
      const list = (await s.get("members")) || [];
      if (w && !list.includes(w)) { list.push(w); await s.put("members", list.slice(0, 12)); }
      return json({ ok: true, members: list });
    }
    if (url.pathname === "/push") {
      const sub = body.sub;
      if (!sub || !/^https:\/\//.test(sub.endpoint || "") || !sub.keys) return json({ error: "sub" }, 400);
      const subs = ((await s.get("subs")) || []).filter((x) => x.endpoint !== sub.endpoint);
      subs.push({ endpoint: sub.endpoint, keys: sub.keys, who: name(body.who) });
      await s.put("subs", subs.slice(-12));
      await schedule(s);
      return json({ ok: true });
    }
    if (url.pathname === "/push/test") {
      const sub = ((await s.get("subs")) || []).find((x) => x.endpoint === body.endpoint);
      if (!sub) return json({ error: "Сначала включите уведомления" }, 404);
      const r = await webPush(sub, { title: "🔧 Гараж", body: "Уведомления работают ✓", tag: "test" }, await vapidOf(s));
      return json({ ok: r.ok, status: r.status });
    }
    return json({ error: "not found" }, 404);
  }
}

// ------------------------------------------------------------------ a replacement as it is kept

function cleanRec(v, old) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(v.date || "") ? v.date : new Date().toISOString().slice(0, 10);
  return {
    id: old ? old.id : rand(8),
    car: str(v.car, 8),
    part: str(v.part, 80),                         // «Масло двигателя 5W-30», «Колодки передние»
    cat: CATS.includes(v.cat) ? v.cat : "other",
    date,
    km: num(v.km, 3e6) === null ? 0 : Math.round(num(v.km, 3e6)),
    pricePart: num(v.pricePart, 1e6) || 0,          // zł for the part(s)
    priceWork: num(v.priceWork, 1e6) || 0,          // zł for the work
    brand: str(v.brand, 60),                       // the part's maker / number
    where: str(v.where, 60),                       // the garage or shop
    note: str(v.note, 400),
    everyKm: Math.round(num(v.everyKm, 500000) || 0),          // the next one in N km; 0 — not tracked
    everyMonths: Math.round(num(v.everyMonths, 240) || 0),     // …or in N months, whichever comes first
    photos: old ? old.photos || [] : [],           // [{id, at}] up to 3; changed only through /photo
    created: old ? old.created : Date.now(),
  };
}
const partKey = (p) => String(p || "").trim().toLowerCase().replace(/\s+/g, " ");
function addMonths(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}
// for each car and part, the latest replacement that says when the next one is due
function dues(cars, recs) {
  const latest = new Map();
  for (const r of recs) {
    const k = r.car + "|" + partKey(r.part);
    const o = latest.get(k);
    if (!o || r.date > o.date || (r.date === o.date && r.km > o.km)) latest.set(k, r);
  }
  const out = [];
  for (const r of latest.values()) {
    if (!r.everyKm && !r.everyMonths) continue;
    const car = cars.find((c) => c.id === r.car);
    if (!car) continue;
    out.push({ rec: r, car, nextKm: r.everyKm && r.km ? r.km + r.everyKm : 0, nextDate: r.everyMonths ? addMonths(r.date, r.everyMonths) : "" });
  }
  return out;
}

// ------------------------------------------------------------------ reminders: by date (the alarm) and by km (on a new mileage)

const TZ = "Europe/Warsaw";
const tzFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
function local(t) {
  const p = Object.fromEntries(tzFmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second };
}
function localToUtc(y, mo, d, h, mi) {
  const g = Date.UTC(y, mo - 1, d, h, mi);
  const off = (t) => { const l = local(t); return Date.UTC(l.y, l.mo - 1, l.d, l.h, l.mi, l.s) - Math.floor(t / 1000) * 1000; };
  return g - off(g - off(g));
}
const at9 = (iso) => { const [y, mo, d] = iso.split("-").map(Number); return localToUtc(y, mo, d, 9, 0); };
const addDays = (iso, n) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dm = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
const carName = (c) => c.name + (c.plate ? ` (${c.plate})` : "");

// date-based: two weeks before and on the day, at 9:00
function events(cars, recs) {
  const out = [];
  for (const d of dues(cars, recs)) {
    if (!d.nextDate) continue;
    for (const [n, text] of [[14, "через 2 недели"], [0, "сегодня"]]) {
      out.push({ at: at9(addDays(d.nextDate, -n)), key: `d:${d.rec.id}:${d.nextDate}:${n}`, title: n ? "🔧 Скоро замена" : "🔧 Пора менять",
        body: `${d.rec.part} — ${carName(d.car)}: по сроку ${text} (${dm(d.nextDate)})`, tag: "d-" + d.rec.id });
    }
  }
  return out;
}
async function schedule(s) {
  const now = Date.now();
  const sent = (await s.get("sent")) || {};
  const next = events((await s.get("cars")) || [], (await s.get("recs")) || []).filter((e) => e.at > now && !sent[e.key]).sort((a, b) => a.at - b.at)[0];
  await s.setAlarm(Math.min(next ? next.at : Infinity, now + 864e5));
}
async function ring(s) {
  const now = Date.now();
  const sent = (await s.get("sent")) || {};
  for (const e of events((await s.get("cars")) || [], (await s.get("recs")) || [])) {
    if (sent[e.key] || e.at > now + 30000 || e.at < now - 2 * 864e5) continue;
    sent[e.key] = now;
    await pushAll(s, { title: e.title, body: e.body, tag: e.tag });
  }
  for (const k of Object.keys(sent)) if (sent[k] < now - 400 * 864e5) delete sent[k];
  await s.put("sent", sent);
  await schedule(s);
}
// km-based: once when 1000 km or less are left, once when it is passed
async function kmNotify(s, car, recs) {
  const sent = (await s.get("sent")) || {};
  for (const d of dues([car], recs)) {
    if (!d.nextKm) continue;
    const left = d.nextKm - car.km;
    const step = left <= 0 ? "over" : left <= 1000 ? "soon" : "";
    if (!step) continue;
    const key = `k:${d.rec.id}:${d.nextKm}:${step}`;
    if (sent[key]) continue;
    sent[key] = Date.now();
    await pushAll(s, { title: step === "over" ? "🔧 Пора менять" : "🔧 Скоро замена",
      body: `${d.rec.part} — ${carName(car)}: ${step === "over" ? `пробег ${fmtKm(car.km)}, менять было на ${fmtKm(d.nextKm)}` : `осталось ${fmtKm(left)} (замена на ${fmtKm(d.nextKm)})`}`, tag: "k-" + d.rec.id });
  }
  await s.put("sent", sent);
}
const fmtKm = (n) => `${Math.round(n).toLocaleString("ru-RU")} км`;
async function pushAll(s, data) {
  const subs = (await s.get("subs")) || [];
  if (!subs.length) return;
  const v = await vapidOf(s);
  const gone = [];
  for (const sub of subs) {
    try { const r = await webPush(sub, data, v); if (r.status === 404 || r.status === 410) gone.push(sub.endpoint); } catch (e) {}
  }
  if (gone.length) await s.put("subs", subs.filter((x) => !gone.includes(x.endpoint)));
}
async function vapidOf(s) {
  let v = await s.get("vapid");
  if (!v) { v = await newVapid(); await s.put("vapid", v); }
  return { ...v, sub: (await s.get("origin")) || "mailto:garaz@example.com" };
}

// ------------------------------------------------------------------ small things

const str = (x, n) => String(x ?? "").trim().slice(0, n);
function num(x, max) { if (x === "" || x === null || x === undefined) return null; const n = Number(String(x).replace(/\s/g, "").replace(",", ".")); return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n * 100) / 100 : null; }
function name(v) { return String(v || "").trim().slice(0, 40); }
function rand(n) {
  const a = "abcdefghijkmnpqrstuvwxyz23456789";
  return [...crypto.getRandomValues(new Uint8Array(n))].map((x) => a[x % a.length]).join("");
}
const b64 = (v) => { try { const t = atob(String(v || "").replace(/^data:[^,]*,/, "")); const u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u.length ? u : null; } catch (e) { return null; } };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
