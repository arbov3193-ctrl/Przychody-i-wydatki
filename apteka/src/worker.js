// «Аптечка» — a separate iPhone web app: the family's medicines with a photo, the dose, when the pack was opened and until
// when it is good (the date on the pack, or «N days after opening» — whichever comes first), when it was last taken, how
// many are left; notifications before a medicine goes off and at the times to take it.
//
// One Durable Object per family («box»); the second phone joins with the link /?join=<id>.<key>.
//   POST /api/create            {who}                         → {id, key}
//   GET  /api/b/<id>/state      (X-Key)                       → {meds, log, members, vapid}
//   POST /api/b/<id>/med        (X-Key) {med}                 a medicine, new or changed → {med}
//   POST /api/b/<id>/med/<mId>  (X-Key) {delete: true}
//   POST /api/b/<id>/photo/<mId> (X-Key) {img, thumb}         one more photo (up to 5), base64 JPEG made small on the phone
//   GET  /api/b/<id>/photo/<mId>/<pId> (X-Key) [?thumb=1]     → image/jpeg
//   POST /api/b/<id>/photo/<mId>/<pId> (X-Key) {delete: true}
//   POST /api/b/<id>/take/<mId> (X-Key) {who}                 «Принял»: into the log, the count goes down → {entry, med}
//   POST /api/b/<id>/untake/<lId> (X-Key)                     a mistaken «Принял» taken back
//   POST /api/b/<id>/member     (X-Key) {who}
//   POST /api/b/<id>/push       (X-Key) {sub, who}            this phone gets notifications
//   POST /api/b/<id>/push/test  (X-Key) {endpoint}
//   POST /api/b/<id>/guess      (X-Key) {name, imgs}            «✨ Заполнить»: Claude по названию/фото (secret ANTHROPIC_API_KEY)
import { DurableObject } from "cloudflare:workers";
import { newVapid, webPush } from "./push.js";
import { guess } from "./guess.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      if (url.pathname === "/api/create" && request.method === "POST") {
        const id = rand(10), key = rand(16);
        const body = await request.json().catch(() => ({}));
        const r = await box(env, id).fetch("https://internal/init", { method: "POST", body: JSON.stringify({ key, who: body.who, origin: url.origin }) });
        return r.ok ? json({ id, key }) : json({ error: "init" }, 500);
      }
      const m = url.pathname.match(/^\/api\/b\/([a-z0-9]{10})(\/.*)$/);
      if (!m) return json({ error: "not found" }, 404);
      return box(env, m[1]).fetch(new Request("https://internal" + m[2] + url.search, {
        method: request.method, headers: { "X-Key": request.headers.get("X-Key") || "", "X-Origin": url.origin },
        body: request.method === "GET" ? undefined : await request.text(),
      }));
    } catch (e) {
      return json({ error: String(e.message || e).slice(0, 200) }, 500);
    }
  },
};
const box = (env, id) => env.BOX.get(env.BOX.idFromName(id));

const FORMS = ["tab", "caps", "drops", "syrup", "cream", "spray", "inj", "other"];

export class Box extends DurableObject {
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
      await s.put("meds", []);
      return json({ ok: true });
    }
    if (request.headers.get("X-Key") !== (await s.get("key"))) return json({ error: "key" }, 403);
    const origin = request.headers.get("X-Origin");
    if (/^https:\/\//.test(origin || "")) await s.put("origin", origin);
    // a medicine had one photo before (med.photo, keys img:<mId>); now a list med.photos — the old one becomes «p0»
    let meds = ((await s.get("meds")) || []).map((m) => (m.photos ? m : { ...m, photos: m.photo ? [{ id: "p0", at: m.photo }] : [] }));

    if (url.pathname === "/state") {
      return json({ meds, log: ((await s.get("log")) || []).slice(0, 300), members: (await s.get("members")) || [], vapid: (await vapidOf(s)).pub, ai: !!this.env.ANTHROPIC_API_KEY });
    }
    if (url.pathname === "/med" && request.method === "POST") {
      const v = body.med || {};
      const old = meds.find((x) => x.id === v.id);
      const med = cleanMed(v, old);
      if (!med.name) return json({ error: "Название?" }, 400);
      meds = old ? meds.map((x) => (x.id === med.id ? med : x)) : [med, ...meds];
      await s.put("meds", meds.slice(0, 500));
      await schedule(s);
      return json({ ok: true, med });
    }
    const md = url.pathname.match(/^\/med\/([a-z0-9]{8})$/);
    if (md && body.delete) {
      await s.put("meds", meds.filter((x) => x.id !== md[1]));
      const gone = meds.find((x) => x.id === md[1]);
      await s.delete((gone ? gone.photos : []).flatMap((p) => [pkey("img", md[1], p.id), pkey("thm", md[1], p.id)]).concat([`img:${md[1]}`, `thm:${md[1]}`]));
      await schedule(s);
      return json({ ok: true });
    }
    const ph = url.pathname.match(/^\/photo\/([a-z0-9]{8})(?:\/([a-z0-9]{2,6}))?$/);
    if (ph) {
      const med = meds.find((x) => x.id === ph[1]);
      if (!med) return json({ error: "no med" }, 404);
      const pid = ph[2] || (med.photos[0] && med.photos[0].id);
      if (request.method === "GET") {
        const bytes = pid && (await s.get(pkey(url.searchParams.get("thumb") ? "thm" : "img", med.id, pid)));
        return bytes ? new Response(bytes, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=31536000" } }) : json({ error: "no photo" }, 404);
      }
      if (body.delete) {
        if (pid) await s.delete([pkey("img", med.id, pid), pkey("thm", med.id, pid)]);
        med.photos = med.photos.filter((p) => p.id !== pid);
      } else {
        if (med.photos.length >= 5) return json({ error: "Не больше 5 фото" }, 400);
        const img = b64(body.img), thumb = b64(body.thumb);
        if (!img || img.byteLength > 1900000 || !thumb || thumb.byteLength > 200000) return json({ error: "Фото слишком большое" }, 400);
        const p = { id: rand(6), at: Date.now() };
        await s.put(pkey("img", med.id, p.id), img);
        await s.put(pkey("thm", med.id, p.id), thumb);
        med.photos.push(p);
      }
      med.photo = med.photos.length ? med.photos[0].at : 0;
      await s.put("meds", meds);
      return json({ ok: true, med });
    }
    const tk = url.pathname.match(/^\/take\/([a-z0-9]{8})$/);
    if (tk) {
      const med = meds.find((x) => x.id === tk[1]);
      if (!med) return json({ error: "no med" }, 404);
      const entry = { id: rand(8), med: med.id, at: Date.now(), who: name(body.who), n: med.perDose || 1 };
      const log = [entry, ...((await s.get("log")) || [])].slice(0, 2000);
      await s.put("log", log);
      if (med.qty !== null && med.qty !== undefined) {
        med.qty = Math.max(0, Math.round((med.qty - entry.n) * 100) / 100);
        await s.put("meds", meds);
        // running out: one notification when it reaches «купить»
        if (med.lowAt && med.qty <= med.lowAt) await pushAll(s, { title: "💊 Заканчивается", body: `${med.name}: осталось ${med.qty} ${med.unit || "шт."} — пора купить`, tag: "low-" + med.id });
      }
      return json({ ok: true, entry, med });
    }
    const ut = url.pathname.match(/^\/untake\/([a-z0-9]{8})$/);
    if (ut) {
      const log = (await s.get("log")) || [];
      const e = log.find((x) => x.id === ut[1]);
      if (!e) return json({ error: "no entry" }, 404);
      await s.put("log", log.filter((x) => x.id !== e.id));
      const med = meds.find((x) => x.id === e.med);
      if (med && med.qty !== null && med.qty !== undefined) { med.qty = Math.round((med.qty + (e.n || 1)) * 100) / 100; await s.put("meds", meds); }
      return json({ ok: true, med });
    }
    if (url.pathname === "/guess") {
      if (!this.env.ANTHROPIC_API_KEY) return json({ error: "Нет ключа Anthropic" }, 400);
      const imgs = (Array.isArray(body.imgs) ? body.imgs : body.img ? [body.img] : []).slice(0, 5).map((x) => String(x || "").replace(/^data:[^,]*,/, "")).filter(Boolean);
      if (imgs.some((x) => x.length > 2600000)) return json({ error: "Фото слишком большое" }, 400);
      try { return json(await guess(this.env, { name: name(body.name).slice(0, 80), imgs })); }
      catch (e) {
        const msg = String(e.message || e);
        console.error("guess:", msg.slice(0, 300));
        return json({ error: /credit balance/i.test(msg) ? "На балансе Anthropic кончились деньги" : "Не получилось — впишите вручную" }, 502);
      }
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
      const r = await webPush(sub, { title: "💊 Аптечка", body: "Уведомления работают ✓", tag: "test" }, await vapidOf(s));
      return json({ ok: r.ok, status: r.status });
    }
    return json({ error: "not found" }, 404);
  }
}

// ------------------------------------------------------------------ a medicine as it is kept

function cleanMed(v, old) {
  const str = (x, n) => String(x ?? "").trim().slice(0, n);
  const date = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(x || "") ? x : "");
  const num = (x, max) => { const n = Number(String(x ?? "").replace(",", ".")); return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n * 100) / 100 : null; };
  let expiry = str(v.expiry, 10);
  if (/^\d{4}-\d{2}$/.test(expiry)) expiry = lastDay(expiry);       // «03/2027» on the pack = good to the end of March
  return {
    id: old ? old.id : rand(8),
    name: str(v.name, 80),
    who: str(v.who, 40),                         // for whom: «Я», «Маша»…; empty — for everyone
    form: FORMS.includes(v.form) ? v.form : "tab",
    dose: str(v.dose, 120),                      // «1 таблетка 2 раза в день после еды»
    opened: date(v.opened),
    afterDays: num(v.afterDays, 3650) || 0,      // good for N days after opening (drops — 28, syrup — 180…); 0 — as on the pack
    expiry: date(expiry),
    qty: v.qty === "" || v.qty === null || v.qty === undefined ? null : num(v.qty, 100000),
    unit: str(v.unit, 12),
    perDose: num(v.perDose, 1000) || 1,
    lowAt: num(v.lowAt, 100000) || 0,
    interval: num(v.interval, 168) || 0,         // hours that must pass between two doses (ibuprofen — 6…)
    times: (Array.isArray(v.times) ? v.times : []).filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)).slice(0, 8).sort(),
    until: date(v.until),                        // the course ends (reminders to take it stop)
    place: str(v.place, 60),
    note: str(v.note, 400),
    done: !!v.done,                              // used up or thrown away: kept in «Архив»
    photos: old ? old.photos || [] : [],                 // [{id, at}] up to 5; changed only through /photo
    photo: old ? old.photo || 0 : 0,
    created: old ? old.created : Date.now(),
  };
}
const pkey = (kind, mid, pid) => (pid === "p0" ? `${kind}:${mid}` : `${kind}:${mid}:${pid}`);
function lastDay(ym) { const [y, m] = ym.split("-").map(Number); return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`; }
function addDays(iso, n) { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
// good until: the date on the pack, or opened + N days, whichever is first
function goodUntil(m) {
  const a = m.expiry || "";
  const b = m.opened && m.afterDays ? addDays(m.opened, m.afterDays - 1) : "";
  return a && b ? (a < b ? a : b) : a || b;
}

// ------------------------------------------------------------------ reminders: the alarm rings at the next one due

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
const at = (iso, hm) => { const [y, mo, d] = iso.split("-").map(Number); const [h, mi] = hm.split(":").map(Number); return localToUtc(y, mo, d, h, mi); };
const todayIso = (now) => { const l = local(now); return `${l.y}-${String(l.mo).padStart(2, "0")}-${String(l.d).padStart(2, "0")}`; };
const dm = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

// every notification due from a day ago to two days ahead: before the medicine goes off (30 days, 7 days, the last day,
// at 9:00) and the times to take it (today and tomorrow, until the course ends)
function events(meds, now) {
  const out = [];
  const today = todayIso(now), tomorrow = addDays(today, 1);
  for (const m of meds) {
    if (m.done) continue;
    const g = goodUntil(m);
    if (g) for (const [n, text] of [[30, "через месяц"], [7, "через неделю"], [0, "сегодня последний день"]]) {
      const day = addDays(g, -n);
      out.push({ at: at(day, "09:00"), key: `x:${m.id}:${g}:${n}`, title: n ? "⏳ Скоро истекает срок" : "⚠️ Срок годности кончается",
        body: `${m.name}${m.who ? ` (${m.who})` : ""}: годен до ${dm(g)} — ${text}${m.opened && m.afterDays ? " (после вскрытия)" : ""}`, tag: "x-" + m.id });
    }
    for (const day of [today, tomorrow]) {
      if (m.until && day > m.until) continue;
      if (g && day > g) continue;
      for (const t of m.times || []) out.push({ at: at(day, t), key: `t:${m.id}:${day}:${t}`, title: `💊 Пора: ${m.name}`,
        body: `${m.dose || "приём"}${m.who ? ` — ${m.who}` : ""}. Отметьте «Принял» в приложении.`, tag: "t-" + m.id, med: m.id });
    }
  }
  return out;
}
async function schedule(s) {
  const now = Date.now();
  const sent = (await s.get("sent")) || {};
  const next = events((await s.get("meds")) || [], now).filter((e) => e.at > now && !sent[e.key]).sort((a, b) => a.at - b.at)[0];
  // at least once a day: tomorrow's reminders come into view
  const t = Math.min(next ? next.at : Infinity, now + 864e5);
  await s.setAlarm(t);
}
async function ring(s) {
  const now = Date.now();
  const sent = (await s.get("sent")) || {};
  for (const e of events((await s.get("meds")) || [], now)) {
    if (sent[e.key] || e.at > now + 30000 || e.at < now - 6 * 36e5) continue;   // not yet, or too long ago to be of use
    sent[e.key] = now;
    await pushAll(s, { title: e.title, body: e.body, tag: e.tag, med: e.med || "" });
  }
  for (const k of Object.keys(sent)) if (sent[k] < now - 40 * 864e5) delete sent[k];
  await s.put("sent", sent);
  await schedule(s);
}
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
  return { ...v, sub: (await s.get("origin")) || "mailto:apteka@example.com" };
}

// ------------------------------------------------------------------ small things

function name(v) { return String(v || "").trim().slice(0, 40); }
function rand(n) {
  const a = "abcdefghijkmnpqrstuvwxyz23456789";
  return [...crypto.getRandomValues(new Uint8Array(n))].map((x) => a[x % a.length]).join("");
}
const b64 = (v) => { try { const t = atob(String(v || "").replace(/^data:[^,]*,/, "")); const u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u.length ? u : null; } catch (e) { return null; } };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
