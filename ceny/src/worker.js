// «Где дешевле» — a separate iPhone web app (not part of the budget): a product's name or photo → prices on every site where
// it is sold, with the delivery cost and time and the total.
//
// The search runs on the server, not on the phone: the phone hands in a job and may be closed; the job's Durable Object
// does the search in its alarm, keeps the result for 3 days and sends a notification (Web Push) when it is done.
//
//   GET  /api/status         → {ai, code, vapid}   ai: the ANTHROPIC_API_KEY secret is set; code: an access code is needed;
//                                                  vapid: the key the phone subscribes to notifications with
//   POST /api/find  {q, img, mode: "quick"|"fast"|"best", sub?} (X-Code when APP_CODE is set) → {job}
//   GET  /api/job/<job>      → {status: "run"|"done"|"error", result?: {product, query, offers: […], tips, cost ($)}, error?, cost?,
//                               partial?: {product, offers} — the first prices while the search goes on}
//
// Secrets (wrangler secret put …): ANTHROPIC_API_KEY — for the search itself; APP_CODE — optional, so that only those who know
// the code can spend the key (the app asks for it once and keeps it on the phone).
import { DurableObject } from "cloudflare:workers";
import { findOffers } from "./find.js";
import { newVapid, webPush } from "./push.js";

const KEEP = 3 * 864e5;   // a job and its result are kept 3 days

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      if (url.pathname === "/api/status") {
        const v = await (await keys(env).fetch("https://internal/vapid")).json();
        return json({ ai: !!env.ANTHROPIC_API_KEY, code: !!env.APP_CODE, vapid: v.pub });
      }
      if (url.pathname === "/api/find" && request.method === "POST") {
        if (env.APP_CODE && request.headers.get("X-Code") !== env.APP_CODE) return json({ error: "code" }, 401);
        if (!env.ANTHROPIC_API_KEY) return json({ noKey: true });
        const body = await request.json().catch(() => ({}));
        const q = String(body.q || "").trim().slice(0, 200);
        const img = body.img ? String(body.img).replace(/^data:[^,]*,/, "") : "";
        if (!q && !img) return json({ error: "Напишите, что ищете, или сфотографируйте" }, 400);
        if (img.length > 1500000) return json({ error: "Фото слишком большое" }, 400);
        const sub = body.sub && typeof body.sub.endpoint === "string" && /^https:\/\//.test(body.sub.endpoint) && body.sub.keys ? body.sub : null;
        const job = rand(20);
        const r = await jobOf(env, job).fetch("https://internal/start", { method: "POST",
          body: JSON.stringify({ id: job, q, img, mode: ["quick", "best"].includes(body.mode) ? body.mode : "fast", sub, origin: url.origin }) });
        return r.ok ? json({ job }) : json({ error: "Не получилось начать поиск" }, 500);
      }
      const jm = url.pathname.match(/^\/api\/job\/([a-z0-9]{20})$/);
      if (jm) return jobOf(env, jm[1]).fetch("https://internal/get");
      return json({ error: "not found" }, 404);
    } catch (e) {
      return json({ error: String(e.message || e).slice(0, 200) }, 500);
    }
  },
};

const jobOf = (env, id) => env.JOB.get(env.JOB.idFromName("job:" + id));
const keys = (env) => env.JOB.get(env.JOB.idFromName("vapid"));

// One object per search job (and one more, «vapid», that only keeps the notification key pair).
export class Job extends DurableObject {
  async fetch(request) {
    const url = new URL(request.url);
    const s = this.ctx.storage;
    if (url.pathname === "/vapid") {
      let v = await s.get("vapid");
      if (!v) { v = await newVapid(); await s.put("vapid", v); }
      return json(v);
    }
    if (url.pathname === "/start") {
      if (await s.get("job")) return json({ error: "exists" }, 409);
      const b = await request.json();
      await s.put("job", { id: b.id, q: b.q, mode: b.mode, sub: b.sub, origin: b.origin, status: "run", at: Date.now(), tries: 0 });
      if (b.img) await s.put("img", b.img);
      await s.setAlarm(Date.now());
      return json({ ok: true });
    }
    if (url.pathname === "/get") {
      const j = await s.get("job");
      if (!j) return json({ status: "error", error: "Поиск не найден — возможно, прошло больше 3 дней" }, 404);
      return json({ status: j.status, result: j.result, partial: j.status === "run" ? j.partial : undefined, error: j.error, noMoney: j.noMoney, cost: j.cost || 0, at: j.at, q: j.q });
    }
    return json({ error: "not found" }, 404);
  }

  async alarm() {
    const s = this.ctx.storage;
    const j = await s.get("job");
    if (!j) return;
    if (j.status !== "run") { await s.deleteAll(); return; }   // the 3 days are over
    // an alarm cut short (a deploy, a restart) runs again: once more at most, so a search is not paid for many times
    j.tries = (j.tries || 0) + 1;
    if (j.tries > 2) Object.assign(j, { status: "error", error: "Поиск прервался — попробуйте ещё раз" });
    await s.put("job", j);
    if (j.status === "run") {
      try {
        const result = await findOffers(this.env, { q: j.q, img: await s.get("img"), mode: j.mode,
          onPartial: async (p) => { j.partial = p; await s.put("job", j); } });
        delete j.partial;
        Object.assign(j, { status: "done", result, cost: result.cost });
      } catch (e) {
        const msg = String(e.message || e);
        // the search broke off after the first prices: they are better than nothing
        if (j.partial && j.partial.offers && j.partial.offers.length) {
          Object.assign(j, { status: "done", result: { ...j.partial, query: j.q, tips: [], cost: e.cost || 0, incomplete: true }, cost: e.cost || 0 });
          delete j.partial;
          await s.delete("img"); await s.put("job", j);
          if (j.sub) await notify(this.env, j);
          await s.setAlarm(j.at + KEEP);
          return;
        }
        const noMoney = /credit balance/i.test(msg);
        Object.assign(j, { status: "error", cost: e.cost || 0, noMoney,
          error: noMoney ? "На балансе Anthropic кончились деньги — пополните: platform.claude.com → Billing"
            : /authentication_error|invalid x-api-key|invalid bearer/i.test(msg) ? "Ключ Anthropic не подходит — создайте новый и обновите секрет ANTHROPIC_API_KEY в GitHub"
            : /overloaded|rate_limit|529|429/i.test(msg) ? "Claude сейчас перегружен — попробуйте через минуту"
            : msg.slice(0, 200) });
      }
      await s.delete("img");
      await s.put("job", j);
      if (j.sub) await notify(this.env, j);
    }
    await s.setAlarm(j.at + KEEP);
  }
}

// «🛒 Цены найдены — AirPods Pro 2: от 869,99 zł с доставкой — Allegro»; tapping it opens the app on this search
async function notify(env, j) {
  const offers = (j.result && j.result.offers) || [];
  const best = [...offers].sort((a, b) => a.total - b.total).find((o) => !o.used) || [...offers].sort((a, b) => a.total - b.total)[0];
  const what = (j.result && j.result.product) || j.q || "Товар с фото";
  const body = j.status !== "done" ? j.error : best ? `${what}: от ${best.total.toFixed(2).replace(".", ",")} zł с доставкой — ${best.shop}` : `${what}: цен не нашлось`;
  try {
    const v = await (await keys(env).fetch("https://internal/vapid")).json();
    await webPush(j.sub, { title: j.status === "done" ? "🛒 Цены найдены" : "Поиск не получился", body, job: j.id, url: "/?job=" + j.id }, { ...v, sub: j.origin });
  } catch (e) {}
}

function rand(n) {
  const a = "abcdefghijkmnpqrstuvwxyz23456789";
  return [...crypto.getRandomValues(new Uint8Array(n))].map((x) => a[x % a.length]).join("");
}
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
