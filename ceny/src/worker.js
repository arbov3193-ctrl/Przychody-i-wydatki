// «Где дешевле» — a separate iPhone web app (not part of the budget): a product's name or photo → prices on every site where
// it is sold, with the delivery cost and time and the total.
//
//   GET  /api/status         → {ai, code}   ai: the ANTHROPIC_API_KEY secret is set; code: an access code is needed
//   POST /api/find  {q, img, mode: "fast"|"best"} (X-Code when APP_CODE is set) → {product, query, offers: [{shop, title, price, ship, total, days, url…}], tips, cost ($)}
//
// Secrets (wrangler secret put …): ANTHROPIC_API_KEY — for the search itself; APP_CODE — optional, so that only those who know
// the code can spend the key (the app asks for it once and keeps it on the phone).
import { findOffers } from "./find.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    if (url.pathname === "/api/status") return json({ ai: !!env.ANTHROPIC_API_KEY, code: !!env.APP_CODE });
    if (url.pathname === "/api/find" && request.method === "POST") {
      if (env.APP_CODE && request.headers.get("X-Code") !== env.APP_CODE) return json({ error: "code" }, 401);
      if (!env.ANTHROPIC_API_KEY) return json({ noKey: true });
      const body = await request.json().catch(() => ({}));
      const q = String(body.q || "").trim().slice(0, 200);
      const img = body.img ? String(body.img).replace(/^data:[^,]*,/, "") : "";
      if (!q && !img) return json({ error: "Напишите, что ищете, или сфотографируйте" }, 400);
      if (img.length > 1500000) return json({ error: "Фото слишком большое" }, 400);
      try {
        return json(await findOffers(env, { q, img, mode: body.mode === "best" ? "best" : "fast" }));
      } catch (e) {
        // a failed search can still have cost something: the phone subtracts it too
        const msg = String(e.message || e);
        const out = /credit balance/i.test(msg) ? "На балансе Anthropic кончились деньги — пополните: platform.claude.com → Billing" : msg.slice(0, 200);
        return json({ error: out, noMoney: /credit balance/i.test(msg) || undefined, cost: e.cost || 0 }, 502);
      }
    }
    return json({ error: "not found" }, 404);
  },
};

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
