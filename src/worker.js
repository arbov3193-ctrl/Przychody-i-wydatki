// Family budget: the API behind the web app. One Durable Object per household holds everything:
// categories, the month plans, the expenses (one list per month) and the «inbox» of payments that came in
// from Apple Pay (iPhone «Shortcuts» automation) and wait for a category.
//
//   POST /api/create                 {name, who}          → {id, key}       a new household
//   GET  /api/h/<id>/state?month=…   (X-Key)              → categories, plan, expenses, inbox, members
//   POST /api/h/<id>/tx              (X-Key) {amount, cat, note, who, date}  an expense (no cat → inbox)
//   POST /api/h/<id>/tx/<txId>       (X-Key) {cat?, amount?, note?, date?, delete?}
//   POST /api/h/<id>/categories      (X-Key) {categories}
//   POST /api/h/<id>/plan            (X-Key) {month, income, limits, keep: {cat: false}}   keep false — not carried to the next month
//   POST /api/h/<id>/member          (X-Key) {who}
//   POST /api/h/<id>/settings        (X-Key) {autoSort}   known shops go straight into their category
//   POST /api/h/<id>/rekey           (X-Key)              → {key}   a new key; the old links and Shortcuts stop working
//   POST /api/h/<id>/income          (X-Key) {amount, cat, note, who, date}   money coming in
//   POST /api/h/<id>/income/<incId>  (X-Key) {amount?, cat?, note?, date?, delete?}
//   POST /api/h/<id>/balance         (X-Key) {amount}     «сейчас на счёте» — the balance is counted from here on
//   POST /api/h/<id>/debts           (X-Key) {debts: [{id?, name, amount, dir: "we"|"them", note?}]}   to give back / to get back
//   POST /api/h/<id>/receipt         (X-Key) {img, thumb (base64 jpeg), tx?, month?}  → {id}   a photo of a receipt
//   GET  /api/h/<id>/receipt/<rId>   (X-Key) [?thumb=1]  → image/jpeg
//   POST /api/h/<id>/receipt/<rId>   (X-Key) {tx, month} — attach to an expense | {delete: true} | {wty: "YYYY-MM-DD"|"", wtyName}
//   GET  /api/h/<id>/search?q=…      (X-Key) → receipts whose read text has the words («пылесос», «Philips»)
//   GET  /api/h/<id>/prices?q=…      (X-Key) → products from the receipts with their prices over time
//   POST /api/h/<id>/bills           (X-Key) {bills: [{id?, name, amount, day, every: "month"|"year", month?, cat}]}   the payment calendar
//   POST /api/h/<id>/bills/<bId>     (X-Key) {pay: {amount, date}} → an expense, the bill marked paid | {undo: period}
//   POST /api/in/<id>/<key>          {text: "45 злотых продукты бедронка", who}   a spoken expense (Siri) → {text} to say back
//   POST /api/h/<id>/push/subscribe  (X-Key) {sub: {endpoint, keys: {p256dh, auth}}, who, origin}   this phone gets notifications
//   POST /api/h/<id>/push/test       (X-Key) {endpoint}   a notification right now, to see that it works
//   POST /api/h/<id>/reminder        (X-Key) {id?, title, note, kind: once|daily|weekly|monthly|yearly, time, date?, weekday?, day?, month?, every, for: me|all}
//   POST /api/h/<id>/reminder/<rId>  (X-Key) {done: true} | {snooze: minutes | "morning"} | {delete: true}   (deleting — only from the app)
//   POST /api/h/<id>/note            (X-Key) {key: categoryId, text}   a note next to a category («» removes it)
//   POST /api/h/<id>/recurring       (X-Key) {recurring: [{id?, amount, cat, note, day, from?}]}  monthly expenses (rent, phone…)
//   POST /api/in/<id>/<key>          {amount, merchant, who}   from the iPhone Shortcut (key in the path)
//                                    → {ok, amount, cat?, text, alert}   text: «🛒 Продукты 45,20 zł · осталось 300 zł» for a notification
//   GET  /api/in/<id>/<key>          → {inbox, inboxSum, spent, budget, left, text}   for a reminder / widget Shortcut
import { DurableObject } from "cloudflare:workers";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }));
    try {
      if (url.pathname === "/api/create" && request.method === "POST") {
        const id = rand(10);
        const key = rand(16);
        const body = await request.json().catch(() => ({}));
        const r = await house(env, id).fetch(new Request("https://internal/init", { method: "POST", body: JSON.stringify({ key, name: body.name, who: body.who }) }));
        return r.ok ? json({ id, key }) : json({ error: "init" }, 500);
      }
      const m = url.pathname.match(/^\/api\/(h|in)\/([a-z0-9]{10})(?:\/([a-z0-9]{16}))?(\/.*)?$/);
      if (!m) return json({ error: "not found" }, 404);
      const [, kind, id, pathKey, rest] = m;
      const key = kind === "in" ? pathKey : request.headers.get("X-Key");
      const sub = kind === "in" ? "/inbox" : rest || "/";
      return cors(await house(env, id).fetch(new Request("https://internal" + sub + url.search, {
        method: request.method, headers: { "X-Key": key || "" }, body: request.method === "GET" ? undefined : await request.text(),
      })));
    } catch (e) {
      return json({ error: String(e.message || e) }, 500);
    }
  },
};

const house = (env, id) => env.HOUSE.get(env.HOUSE.idFromName(id));

export class House extends DurableObject {
  // the Durable Object's alarm: set to the next reminder due (scheduleReminders), it sends the notifications
  async alarm() { await ringReminders(this.ctx.storage); }
  async fetch(request) {
    const url = new URL(request.url);
    const s = this.ctx.storage;
    const body = request.method === "GET" ? {} : await request.json().catch(() => ({}));
    if (url.pathname === "/init") {
      if (await s.get("key")) return json({ error: "exists" }, 409);
      await s.put("key", body.key);
      await s.put("name", String(body.name || "Семья").slice(0, 40));
      await s.put("members", body.who ? [String(body.who).trim().slice(0, 40)] : []);
      await s.put("categories", DEFAULT_CATEGORIES);
      return json({ ok: true });
    }
    // two keys: the full one (Артур) and the partner's one (жена) — the partner does not get the hidden categories,
    // their expenses, sums and notes, nor the full-key phone's unsorted payments; her balance has the hidden sums set aside
    const key = await s.get("key");
    let pkey = await s.get("partnerKey");
    const given = request.headers.get("X-Key");
    const role = key && given === key ? "full" : pkey && given === pkey ? "partner" : null;
    if (!role) return json({ error: "key" }, 403);
    const P = role === "partner";
    const who = async (v) => fullName(s, v);
    const allCats = (await s.get("categories")) || DEFAULT_CATEGORIES;
    const hidden = new Set(allCats.filter((c) => c.hidden).map((c) => c.id));
    const seen = (t) => !P || !hidden.has(t.cat);           // an expense the partner may see
    const seenIn = (t) => !P || !t.priv;                     // an unsorted payment the partner may see
    // the full phone in its everyday look sends lists without the hidden items: they are kept, as for the partner
    const M = P || body.keepHidden === true;
    // «нам должны» written from the full phone is kept from the partner (and so is the income when it comes back)
    const seenD = (d) => !P || !(d.dir === "them" && !d.pub);
    const seenI = (t) => !P || !t.priv;
    // a reminder «for me» is seen (and rung) only on the phone of the one who made it; «for both» — on both
    const seenR = (r) => r.for === "all" || r.byRole === role;
    const strip = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !P || !hidden.has(k)));

    if (url.pathname === "/state") {
      const month = monthOf(url.searchParams.get("month"));
      await applyRecurring(s, month);
      // debts given back used to be written into «Прочее» and ate its limit; they have their own «debt» line now
      const txm = (await s.get(`tx:${month}`)) || [];
      if (txm.some((t) => t.cat === "other" && !t.from && /^Долг: /.test(t.note || ""))) {
        for (const t of txm) if (t.cat === "other" && !t.from && /^Долг: /.test(t.note || "")) { t.cat = "debt"; t.from = "debt"; }
        await s.put(`tx:${month}`, txm);
      }
      if (!P && !pkey) { pkey = rand(16); await s.put("partnerKey", pkey); }
      const plan = await planOf(s, month);
      return json({
        role,
        partnerKey: P ? undefined : pkey,
        name: await s.get("name"),
        members: (await s.get("members")) || [],
        categories: allCats.filter((c) => !P || !c.hidden),
        plan: { ...plan, limits: strip(plan.limits), keep: strip(plan.keep) },
        planIsOwn: !!(await s.get(`plan:${month}`)),
        tx: ((await s.get(`tx:${month}`)) || []).filter(seen),
        prevTotal: total(((await s.get(`tx:${prevMonth(month)}`)) || []).filter(seen)),
        inbox: ((await s.get("inbox")) || []).filter(seenIn),
        rules: Object.fromEntries(Object.entries((await s.get("rules")) || {}).filter(([, c]) => !P || !hidden.has(c))),
        recurring: ((await s.get("recurring")) || []).filter(seen),
        settings: { autoSort: true, ...((await s.get("settings")) || {}) },
        inc: ((await s.get(`inc:${month}`)) || []).filter(seenI),
        balance: await balanceOf(s, P ? hidden : null),
        balanceShared: P ? undefined : await balanceOf(s, hidden),   // what the wife sees — the full phone's everyday look
        debts: ((await s.get("debts")) || []).filter(seenD),
        notes: strip((await s.get("notes")) || {}),
        receipts: ((await s.get("receipts")) || []).filter((r) => r.date.slice(0, 7) === month && seen(r)),
        warranties: ((await s.get("receipts")) || []).filter((r) => (r.wty || r.ret) && seen(r)),   // of every month
        bills: (await s.get("bills")) || [],
        reminders: ((await s.get("reminders")) || []).filter(seenR),
        vapid: (await vapidOf(s)).pub,
        month,
      });
    }
    if (url.pathname === "/inbox" && request.method === "GET") {
      // for the Shortcut that reminds to sort the payments (and can show «left this month» in a widget)
      const month = today().slice(0, 7);
      await applyRecurring(s, month);
      const inbox = ((await s.get("inbox")) || []).filter(seenIn);
      const tx = ((await s.get(`tx:${month}`)) || []).filter(seen);
      const plan = await planOf(s, month);
      const budget = (P ? 0 : plan.income) || Object.values(strip(plan.limits)).reduce((a, b) => a + b, 0);
      const spent = total(tx);
      const left = Math.round((budget - spent) * 100) / 100;
      const n = inbox.length;
      const text = n ? `📥 Разобрать: ${n} ${plural(n, "трата", "траты", "трат")} на ${zl(total(inbox))}` : "";
      const bal = await balanceOf(s, P ? hidden : null);
      const rcs = ((await s.get("receipts")) || []).filter(seen);
      const dm = (d) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
      const wtyText = rcs.filter((r) => r.wty && r.wty >= today() && r.wty <= shiftDays(today(), 30)).map((r) => `🛡 Гарантия «${r.wtyName || r.note || "чек"}» до ${dm(r.wty)}`)
        .concat(rcs.filter((r) => r.ret && r.ret >= today() && r.ret <= shiftDays(today(), 3)).map((r) => `↩️ Вернуть «${r.wtyName || r.note || "покупку"}» можно до ${dm(r.ret)}`)).join("\n");
      const billsText = billsDue((await s.get("bills")) || [], today()).filter((b) => b.days <= 3).map((b) => `📅 ${b.name} ${b.amount ? zl(b.amount) + " " : ""}${b.days < 0 ? "— просрочено" : b.days === 0 ? "— сегодня" : `— до ${dm(b.due)}`}`).join("\n");
      return json({ wtyText, billsText, inbox: n, inboxSum: total(inbox), spent, budget, left, text, balance: bal.value, free: bal.free, balanceText: `Баланс ${zl(bal.value)} · свободно ${zl(bal.free)}`, leftText: budget ? (left >= 0 ? `Осталось ${zl(left)}` : `Перерасход ${zl(-left)}`) : `Потрачено ${zl(spent)}` });
    }
    if (url.pathname === "/inbox") {
      // a declined / failed / cancelled card payment still fires the iPhone Shortcut — never record it as an expense
      const DECLINE = /(odrzuc|odmow|anulow|nieudan|niepowodzen|niezrealizow|brak.{0,6}(środ|srod)|declin|reject|fail|отклон|отказ|отмен)/i;
      if (DECLINE.test(`${body.merchant || ""} ${body.text || ""} ${body.note || ""}`))
        return json({ ok: true, skipped: true, text: "🚫 Платёж отклонён — не записал" });
    }
    if (url.pathname === "/inbox" && body.text !== undefined && body.amount === undefined) {
      // spoken to Siri: «45 злотых продукты бедронка», «такси 32,50», «12 кафе» → the sum, a category by its word, the rest is the note
      const v = spoken(String(body.text), allCats.filter((c) => !(P && c.hidden)));
      if (!v.amount) return json({ ok: false, text: "Не расслышал сумму. Скажите, например: «45 злотых продукты Бедронка»." });
      const rules = (await s.get("rules")) || {};
      const cat = v.cat || (v.note && rules[shopKey(v.note)] && !(P && hidden.has(rules[shopKey(v.note)])) ? rules[shopKey(v.note)] : "");
      const t = { id: rand(8), amount: v.amount, cat, note: v.note.slice(0, 80), who: await who(body.who), date: today(), time: Date.now(), from: "voice" };
      if (!cat) {
        const inbox = (await s.get("inbox")) || [];
        inbox.unshift({ id: t.id, amount: t.amount, merchant: t.note, who: t.who, date: t.date, time: t.time, ...(P ? {} : { priv: true }) });
        await s.put("inbox", inbox.slice(0, 300));
        return json({ ok: true, text: `Записал ${zl(t.amount)}${t.note ? " · " + t.note : ""} в «Разобрать» — категорию не узнал.` });
      }
      const k = `tx:${t.date.slice(0, 7)}`;
      const list = (await s.get(k)) || [];
      list.unshift(t);
      await s.put(k, list);
      const news = await catNews(s, allCats, cat, t.date.slice(0, 7), t.amount);
      return json({ ok: true, text: "Записал: " + news.text + (t.note ? " · " + t.note : "") });
    }
    if (url.pathname === "/inbox") {
      // from the Shortcut: «45,20 zł», «PLN 45.20», 45.2 — and the shop's name
      const amount = parseAmount(body.amount);
      if (!amount) return json({ error: "amount" }, 400);
      const item = { id: rand(8), amount, merchant: String(body.merchant || "").trim().slice(0, 60), who: await who(body.who), date: today(), time: Date.now(), ...(P ? {} : { priv: true }) };
      // a shop sorted before goes straight into its category (unless switched off in «Ещё»)
      const settings = { autoSort: true, ...((await s.get("settings")) || {}) };
      const cats = allCats;
      const cat = settings.autoSort && item.merchant ? ((await s.get("rules")) || {})[shopKey(item.merchant)] : "";
      // the partner's payment never goes into a hidden category, even if the shop was sorted there before
      if (cat && cats.some((c) => c.id === cat) && !(P && hidden.has(cat))) {
        const k = `tx:${item.date.slice(0, 7)}`;
        const list = (await s.get(k)) || [];
        list.unshift({ id: item.id, amount, cat, note: item.merchant, who: item.who, date: item.date, time: item.time, from: "pay", auto: true });
        await s.put(k, list);
        return json({ ok: true, amount, cat, ...(await catNews(s, cats, cat, item.date.slice(0, 7), amount)) });
      }
      const inbox = (await s.get("inbox")) || [];
      inbox.unshift(item);
      await s.put("inbox", inbox.slice(0, 300));
      return json({ ok: true, amount, text: `📥 ${zl(amount)}${item.merchant ? " · " + item.merchant : ""} — в «Разобрать»`, alert: false });
    }
    if (url.pathname === "/tx" && request.method === "POST") {
      const amount = parseAmount(body.amount);
      if (!amount) return json({ error: "amount" }, 400);
      if (P && hidden.has(String(body.cat || ""))) return json({ error: "cat" }, 400);
      const tx = { id: rand(8), amount, cat: String(body.cat || ""), note: String(body.note || "").slice(0, 80), who: await who(body.who),
        date: /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : today(), time: Date.now(), from: body.from ? String(body.from).slice(0, 8) : undefined,
        rc: /^[a-z0-9]{8}$/.test(body.rc || "") ? body.rc : undefined };
      // an inbox payment sorted into a category: it leaves the inbox; the shop is remembered for the next time
      if (body.remember && body.merchant && tx.cat) {
        // sorted by hand on the screenshot sheet: the shop goes there next time too
        const rules = (await s.get("rules")) || {};
        rules[shopKey(body.merchant)] = tx.cat;
        await s.put("rules", rules);
      }
      if (body.inboxId) {
        const inbox = ((await s.get("inbox")) || []).filter((x) => x.id !== body.inboxId || !seenIn(x));
        await s.put("inbox", inbox);
        if (body.merchant && tx.cat) {
          const rules = (await s.get("rules")) || {};
          rules[shopKey(body.merchant)] = tx.cat;
          await s.put("rules", rules);
        }
      }
      if (!tx.cat) {
        const inbox = (await s.get("inbox")) || [];
        inbox.unshift({ id: tx.id, amount, merchant: tx.note, who: tx.who, date: tx.date, time: tx.time, rc: tx.rc, ...(P ? {} : { priv: true }) });
        await s.put("inbox", inbox);
        if (tx.rc) await rcSet(s, tx.rc, { tx: "", cat: "", amount, note: tx.note });
        return json({ ok: true, inbox: true });
      }
      const k = `tx:${tx.date.slice(0, 7)}`;
      const list = (await s.get(k)) || [];
      list.unshift(tx);
      await s.put(k, list);
      if (tx.rc) await rcSet(s, tx.rc, { tx: tx.id, month: tx.date.slice(0, 7), cat: tx.cat, amount, note: tx.note });
      return json({ ok: true, tx });
    }
    const edit = url.pathname.match(/^\/tx\/([a-z0-9]{8})$/);
    if (edit) {
      const month = monthOf(url.searchParams.get("month"));
      if (url.searchParams.get("inbox")) {
        const inbox = ((await s.get("inbox")) || []).filter((x) => x.id !== edit[1] || !seenIn(x));
        await s.put("inbox", inbox);
        return json({ ok: true });
      }
      const k = `tx:${month}`;
      let list = (await s.get(k)) || [];
      const i = list.findIndex((t) => t.id === edit[1] && seen(t));
      if (i < 0) return json({ error: "no tx" }, 404);
      if (P && hidden.has(String(body.cat || ""))) delete body.cat;
      if (body.delete) {
        // the expense goes, and its receipt with it
        if (list[i].rc) await rcDel(s, list[i].rc);
        list = list.filter((t) => t.id !== edit[1]);
      } else {
        const t = list[i];
        if (body.cat !== undefined && body.cat !== t.cat) {
          t.cat = String(body.cat);
          // a payment moved to another category: next time the shop goes there
          if (t.from === "pay" && t.note && t.cat) {
            const rules = (await s.get("rules")) || {};
            rules[shopKey(t.note)] = t.cat;
            await s.put("rules", rules);
          }
          delete t.auto;
        }
        if (body.note !== undefined) t.note = String(body.note).slice(0, 80);
        if (body.amount !== undefined && parseAmount(body.amount)) t.amount = parseAmount(body.amount);
        if (body.date && /^\d{4}-\d{2}-\d{2}$/.test(body.date) && body.date.slice(0, 7) !== month) {
          // moved to another month
          list = list.filter((x) => x.id !== t.id);
          t.date = body.date;
          const k2 = `tx:${t.date.slice(0, 7)}`;
          const other = (await s.get(k2)) || [];
          other.unshift(t);
          await s.put(k2, other);
        } else if (body.date) t.date = body.date;
        if (t.rc) await rcSet(s, t.rc, { tx: t.id, month: t.date.slice(0, 7), cat: t.cat, amount: t.amount, note: t.note });
      }
      await s.put(k, list);
      return json({ ok: true });
    }
    if (url.pathname === "/categories") {
      const cats = (Array.isArray(body.categories) ? body.categories : []).slice(0, 40)
        .map((c) => ({ id: String(c.id || rand(6)).slice(0, 12), emoji: String(c.emoji || "📦").slice(0, 4), name: String(c.name || "").slice(0, 24), ...(!P && c.hidden ? { hidden: true } : {}) }))
        .filter((c) => c.name && !(M && hidden.has(c.id)));
      if (!cats.length) return json({ error: "empty" }, 400);
      // the partner's list (and the full phone's everyday one) has no hidden categories: they stay as they were
      await s.put("categories", M ? [...cats.map((c) => (P ? c : { ...c, hidden: undefined })).map(({ hidden: h, ...c }) => c), ...allCats.filter((c) => c.hidden)] : cats);
      return json({ ok: true });
    }
    if (url.pathname === "/plan") {
      const month = monthOf(body.month);
      const limits = {};
      for (const [k, v] of Object.entries(body.limits || {})) { const n = parseAmount(v); if (n) limits[String(k).slice(0, 12)] = n; }
      // keep: which categories go on to the next month (a one-off one — a birthday, a repair — stays in its month)
      const keep = {};
      for (const [k, v] of Object.entries(body.keep || {})) if (v === false) keep[String(k).slice(0, 12)] = false;
      if (M) {
        // the hidden sums are not in the partner's form: keep them
        const was = await planOf(s, month);
        for (const k of hidden) { if (was.limits?.[k]) limits[k] = was.limits[k]; if (was.keep?.[k] === false) keep[k] = false; else delete keep[k]; }
        for (const k of Object.keys(limits)) if (hidden.has(k) && !was.limits?.[k]) delete limits[k];
      }
      await s.put(`plan:${month}`, { income: parseAmount(body.income) || 0, limits, keep });
      return json({ ok: true });
    }
    if (url.pathname === "/income" && request.method === "POST") {
      const amount = parseAmount(body.amount);
      if (!amount) return json({ error: "amount" }, 400);
      const inc = { id: rand(8), amount, cat: String(body.cat || "other").slice(0, 12), note: String(body.note || "").slice(0, 80), who: await who(body.who),
        date: /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : today(), time: Date.now(), ...(!P && body.priv === true ? { priv: true } : {}) };
      const k = `inc:${inc.date.slice(0, 7)}`;
      const list = (await s.get(k)) || [];
      list.unshift(inc);
      await s.put(k, list);
      return json({ ok: true, inc });
    }
    const incEdit = url.pathname.match(/^\/income\/([a-z0-9]{8})$/);
    if (incEdit) {
      const month = monthOf(url.searchParams.get("month"));
      const k = `inc:${month}`;
      let list = (await s.get(k)) || [];
      const t = list.find((x) => x.id === incEdit[1] && seenI(x));
      if (!t) return json({ error: "no income" }, 404);
      list = list.filter((x) => x.id !== t.id);
      if (!body.delete) {
        if (body.cat !== undefined) t.cat = String(body.cat).slice(0, 12);
        if (body.note !== undefined) t.note = String(body.note).slice(0, 80);
        if (body.amount !== undefined && parseAmount(body.amount)) t.amount = parseAmount(body.amount);
        if (/^\d{4}-\d{2}-\d{2}$/.test(body.date || "")) t.date = body.date;
        if (t.date.slice(0, 7) === month) list.unshift(t);
        else { const k2 = `inc:${t.date.slice(0, 7)}`; const other = (await s.get(k2)) || []; other.unshift(t); await s.put(k2, other); }
      }
      await s.put(k, list);
      return json({ ok: true });
    }
    if (url.pathname === "/balance") {
      // what the bank shows now; everything recorded later moves the balance from here
      const amount = Number(String(body.amount ?? "").replace(/\s/g, "").replace(",", "."));
      if (!Number.isFinite(amount) || Math.abs(amount) >= 1e8) return json({ error: "amount" }, 400);
      await s.put("balanceStart", { amount: Math.round(amount * 100) / 100, date: today(), time: Date.now() });
      return json({ ok: true, balance: await balanceOf(s) });
    }
    if (url.pathname === "/debts") {
      const was = (await s.get("debts")) || [];
      let list = (Array.isArray(body.debts) ? body.debts : []).slice(0, 50).map((d) => {
        const id = /^[a-z0-9]{8}$/.test(d.id || "") ? d.id : rand(8);
        const old = was.find((x) => x.id === id);
        // «нам должны» is open to both only when the partner wrote it
        const pub = old ? !!old.pub : P;
        return { id, name: String(d.name || "").trim().slice(0, 40), amount: parseAmount(d.amount), dir: d.dir === "them" ? "them" : "we", note: String(d.note || "").slice(0, 300), ...(pub ? { pub: true } : {}) };
      }).filter((d) => d.name && d.amount);
      // the partner's list (and the full phone's everyday one) lacks the hidden ones: they stay
      if (M) list = [...list.filter((d) => seenD(d) || !P), ...was.filter((d) => d.dir === "them" && !d.pub && !list.some((x) => x.id === d.id))];
      await s.put("debts", list);
      return json({ ok: true, debts: list.filter(seenD), balance: await balanceOf(s, P ? hidden : null) });
    }
    if (url.pathname === "/receipt" && request.method === "POST") {
      // the phone sends the photo already made small (≈1600 px JPEG) and a little one for the list
      const img = b64(body.img), thumb = b64(body.thumb);
      if (!img || img.byteLength > 1900000 || !thumb || thumb.byteLength > 200000) return json({ error: "image" }, 400);
      const id = rand(8);
      await s.put(`img:${id}`, img);
      await s.put(`thm:${id}`, thumb);
      const list = (await s.get("receipts")) || [];
      list.unshift({ id, date: /^\d{4}-\d{2}-\d{2}$/.test(body.date || "") ? body.date : today(), time: Date.now(), who: await who(body.who), tx: "", cat: "", amount: 0, note: String(body.note || "").slice(0, 80), size: img.byteLength });
      await s.put("receipts", list.slice(0, 2000));
      if (body.text) await s.put(`txt:${id}`, readText(body));
      return json({ ok: true, id });
    }
    const rcM = url.pathname.match(/^\/receipt\/([a-z0-9]{8})$/);
    if (rcM) {
      const meta = ((await s.get("receipts")) || []).find((r) => r.id === rcM[1]);
      if (!meta || !seen(meta)) return json({ error: "no receipt" }, 404);
      if (request.method === "GET") {
        const bytes = await s.get(`${url.searchParams.get("thumb") ? "thm" : "img"}:${meta.id}`);
        return bytes ? new Response(bytes, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=31536000" } }) : json({ error: "no image" }, 404);
      }
      if (body.delete) {
        // the expense stays, only its photo goes
        if (meta.tx && meta.month) { const k = `tx:${meta.month}`; const l = (await s.get(k)) || []; await s.put(k, l.map((t) => (t.id === meta.tx ? { ...t, rc: undefined } : t))); }
        await rcDel(s, meta.id);
        return json({ ok: true });
      }
      if (/^[a-z0-9]{8}$/.test(body.tx || "")) {
        // attach to an expense (one photo per expense: the one it had is let go, not deleted)
        const k = `tx:${monthOf(body.month)}`;
        const l = (await s.get(k)) || [];
        const t = l.find((x) => x.id === body.tx && seen(x));
        if (!t) return json({ error: "no tx" }, 404);
        if (t.rc && t.rc !== meta.id) await rcSet(s, t.rc, { tx: "", cat: "", amount: 0 });
        if (meta.tx && meta.tx !== t.id && meta.month) { const k0 = `tx:${meta.month}`; const l0 = (await s.get(k0)) || []; await s.put(k0, l0.map((x) => (x.id === meta.tx ? { ...x, rc: undefined } : x))); }
        t.rc = meta.id;
        await s.put(k, l);
        await rcSet(s, meta.id, { tx: t.id, month: t.date.slice(0, 7), cat: t.cat, amount: t.amount, note: t.note });
        return json({ ok: true });
      }
      if ("wty" in body || "ret" in body) {
        // a warranty / the last day the thing can be taken back to the shop, and what it is («пылесос»)
        const d = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : "");
        const patch = { wtyName: String(body.wtyName || "").trim().slice(0, 60) };
        if ("wty" in body) patch.wty = d(body.wty);
        if ("ret" in body) patch.ret = d(body.ret);
        await rcSet(s, meta.id, patch);
        return json({ ok: true });
      }
      if (body.text) { await s.put(`txt:${meta.id}`, readText(body)); return json({ ok: true }); }
      return json({ error: "what" }, 400);
    }
    if (url.pathname === "/search") {
      const q = fold(url.searchParams.get("q") || "").trim();
      if (q.length < 2) return json({ results: [] });
      const metas = new Map(((await s.get("receipts")) || []).filter(seen).map((r) => [r.id, r]));
      const results = [];
      for (const [k, v] of await s.list({ prefix: "txt:" })) {
        const r = metas.get(k.slice(4));
        if (!r) continue;
        const f = fold(v.text || "");
        const i = f.indexOf(q);
        if (i < 0 && !fold((r.note || "") + " " + (r.wtyName || "")).includes(q)) continue;
        const raw = (v.text || "").replace(/\s+/g, " ");
        results.push({ ...r, snippet: i < 0 ? "" : raw.slice(Math.max(0, i - 30), i + q.length + 40) });
      }
      results.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
      return json({ results: results.slice(0, 50) });
    }
    if (url.pathname === "/prices") {
      // every product line read from the receipts: name → its prices by date and shop
      const metas = new Map(((await s.get("receipts")) || []).filter(seen).map((r) => [r.id, r]));
      const q = fold(url.searchParams.get("q") || "").trim();
      const by = new Map();
      for (const [k, v] of await s.list({ prefix: "txt:" })) {
        const r = metas.get(k.slice(4));
        if (!r) continue;
        for (const it of v.items || []) {
          const key = fold(it.n).replace(/[^a-z0-9% ]/g, "").replace(/\s+/g, " ").trim();
          if (key.length < 3 || (q && !key.includes(q))) continue;
          if (!by.has(key)) by.set(key, { name: it.n, seen: [] });
          by.get(key).seen.push({ p: it.p, date: r.date, shop: v.shop || r.note || "", rc: r.id });
        }
      }
      const items = [...by.values()].map((x) => {
        x.seen.sort((a, b) => a.date.localeCompare(b.date));
        const last = x.seen[x.seen.length - 1], prev = [...x.seen].reverse().find((e) => e.p !== last.p && e.date <= last.date);
        return { name: x.name, last, prev: prev || null, n: x.seen.length, seen: x.seen.slice(-12) };
      }).sort((a, b) => (!!b.prev - !!a.prev) || b.last.date.localeCompare(a.last.date));
      return json({ items: items.slice(0, 80) });
    }
    if (url.pathname === "/bills") {
      const was = (await s.get("bills")) || [];
      const bills = (Array.isArray(body.bills) ? body.bills : []).slice(0, 60).map((b) => {
        const id = /^[a-z0-9]{8}$/.test(b.id || "") ? b.id : rand(8);
        return { id, name: String(b.name || "").trim().slice(0, 40), amount: parseAmount(b.amount) || 0, day: Math.min(31, Math.max(1, Math.round(Number(b.day)) || 1)),
          every: b.every === "year" ? "year" : "month", month: Math.min(12, Math.max(1, Math.round(Number(b.month)) || 1)), cat: String(b.cat || "").slice(0, 12),
          paid: (was.find((x) => x.id === id) || {}).paid || {} };
      }).filter((b) => b.name);
      await s.put("bills", bills);
      return json({ ok: true, bills });
    }
    const billM = url.pathname.match(/^\/bills\/([a-z0-9]{8})$/);
    if (billM) {
      const bills = (await s.get("bills")) || [];
      const b = bills.find((x) => x.id === billM[1]);
      if (!b) return json({ error: "no bill" }, 404);
      if (body.undo) { delete b.paid[String(body.undo)]; await s.put("bills", bills); return json({ ok: true, bills }); }
      const amount = parseAmount(body.pay && body.pay.amount);
      if (!amount) return json({ error: "amount" }, 400);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(body.pay.date || "") ? body.pay.date : today();
      const period = billPeriod(b, date);
      let txId = "";
      if (b.cat && !(P && hidden.has(b.cat))) {
        const t = { id: rand(8), amount, cat: b.cat, note: b.name, who: await who(body.who), date, time: Date.now(), from: "bill" };
        const k = `tx:${date.slice(0, 7)}`;
        const list = (await s.get(k)) || [];
        list.unshift(t);
        await s.put(k, list);
        txId = t.id;
      }
      b.paid[period] = { date, amount, tx: txId };
      const keys = Object.keys(b.paid).sort();
      for (const k of keys.slice(0, Math.max(0, keys.length - 24))) delete b.paid[k];
      await s.put("bills", bills);
      return json({ ok: true, bills });
    }
    if (url.pathname === "/push/subscribe") {
      const sub = body.sub || {};
      if (!/^https?:\/\//.test(sub.endpoint || "") || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) return json({ error: "sub" }, 400);
      const subs = ((await s.get("subs")) || []).filter((x) => x.endpoint !== sub.endpoint);
      subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, role, who: await who(body.who), time: Date.now() });
      await s.put("subs", subs.slice(-20));
      if (/^https:\/\//.test(body.origin || "")) await s.put("origin", String(body.origin).slice(0, 200));
      return json({ ok: true });
    }
    if (url.pathname === "/push/test") {
      const sub = ((await s.get("subs")) || []).find((x) => x.endpoint === body.endpoint);
      if (!sub) return json({ error: "no sub" }, 404);
      const r = await webPush(sub, { title: "✅ Уведомления работают", body: "Так будут приходить напоминания из «Бюджета».", tag: "test", url: "/" }, await vapidOf(s));
      return json({ ok: r.ok, status: r.status });
    }
    if (url.pathname === "/reminder" && request.method === "POST") {
      const list = (await s.get("reminders")) || [];
      const was = body.id ? list.find((x) => x.id === body.id && seenR(x)) : null;
      if (body.id && !was) return json({ error: "no reminder" }, 404);
      const r = { ...(was || { id: rand(8), byRole: role, created: Date.now() }),
        title: String(body.title || "").trim().slice(0, 80) || "Напоминание", note: String(body.note || "").slice(0, 300),
        kind: ["once", "daily", "weekly", "monthly", "yearly"].includes(body.kind) ? body.kind : "monthly",
        time: /^\d{2}:\d{2}$/.test(body.time || "") ? body.time : "09:00",
        date: /^\d{4}-\d{2}-\d{2}$/.test(body.date || "") ? body.date : today(),
        weekday: Math.min(7, Math.max(1, Number(body.weekday) || 1)), day: Math.min(31, Math.max(1, Number(body.day) || 1)), month: Math.min(12, Math.max(1, Number(body.month) || 1)),
        every: [5, 15, 30, 60, 120, 180].includes(Number(body.every)) ? Number(body.every) : 60, for: body.for === "all" ? "all" : "me" };
      // when or how it repeats changed (or it is new): it starts again from the next time it is due
      if (!was || ["kind", "time", "date", "weekday", "day", "month"].some((k) => was[k] !== r[k])) startReminder(r, Date.now());
      await s.put("reminders", was ? list.map((x) => (x.id === r.id ? r : x)) : [...list, r].slice(-100));
      await scheduleReminders(s);
      return json({ ok: true, reminders: ((await s.get("reminders")) || []).filter(seenR) });
    }
    const remM = url.pathname.match(/^\/reminder\/([a-z0-9]{8})$/);
    if (remM) {
      let list = (await s.get("reminders")) || [];
      const r = list.find((x) => x.id === remM[1] && seenR(x));
      if (!r) return json({ error: "no reminder" }, 404);
      const now = Date.now();
      if (body.delete) list = list.filter((x) => x.id !== r.id);
      else if (body.done) doneReminder(r, now);
      else if (body.snooze) {
        // put off: it does not ring (nor show the alarm screen) until then
        r.nextAt = body.snooze === "morning" ? nextLocalTime(now, 9, 0) : now + Math.min(1440, Math.max(5, Number(body.snooze) || 60)) * 60000;
        r.snoozedUntil = r.nextAt;
      }
      else return json({ error: "what" }, 400);
      await s.put("reminders", list);
      await scheduleReminders(s);
      return json({ ok: true, reminders: list.filter(seenR) });
    }
    if (url.pathname === "/note") {
      // a note next to a category in «Бюджет» («купить зимнюю резину», «Ивану до 15-го»)
      const k = String(body.key || "").slice(0, 12);
      if (!k || (P && hidden.has(k))) return json({ error: "key" }, 400);
      const notes = (await s.get("notes")) || {};
      const text = String(body.text || "").trim().slice(0, 300);
      if (text) notes[k] = text; else delete notes[k];
      await s.put("notes", notes);
      return json({ ok: true, notes });
    }
    if (url.pathname === "/settings") {
      const settings = { autoSort: true, ...((await s.get("settings")) || {}) };
      if (typeof body.autoSort === "boolean") settings.autoSort = body.autoSort;
      await s.put("settings", settings);
      return json({ ok: true, settings });
    }
    if (url.pathname === "/partner" && request.method === "POST") {
      // a new key for the partner's phone: her old link and her Shortcut stop working
      if (P) return json({ error: "key" }, 403);
      const k = rand(16);
      await s.put("partnerKey", k);
      return json({ ok: true, partnerKey: k });
    }
    if (url.pathname === "/rekey" && request.method === "POST") {
      if (P) return json({ error: "key" }, 403);
      const k = rand(16);
      await s.put("key", k);
      return json({ ok: true, key: k });
    }
    if (url.pathname === "/recurring") {
      const cur = today().slice(0, 7);
      const list = (Array.isArray(body.recurring) ? body.recurring : []).slice(0, 40).map((r) => ({
        id: /^[a-z0-9]{8}$/.test(r.id || "") ? r.id : rand(8),
        amount: parseAmount(r.amount), cat: String(r.cat || "").slice(0, 12), note: String(r.note || "").slice(0, 80),
        day: Math.min(31, Math.max(1, Math.round(Number(r.day)) || 1)),
        from: /^\d{4}-\d{2}$/.test(r.from || "") ? r.from : cur,
      })).filter((r) => r.amount && r.cat && !(M && hidden.has(r.cat)));
      if (M) list.push(...((await s.get("recurring")) || []).filter((r) => hidden.has(r.cat)));
      await s.put("recurring", list);
      return json({ ok: true, recurring: list });
    }
    if (url.pathname === "/member") {
      const w = await who(body.who);
      if (!w) return json({ error: "who" }, 400);
      const members = (await s.get("members")) || [];
      if (!members.includes(w)) members.push(w);
      await s.put("members", members.slice(0, 10));
      return json({ ok: true, members });
    }
    return json({ error: "not found" }, 404);
  }
}

// Names used to be cut at 20 letters («Любовь всей моей жиз»). A longer name now keeps 40; when the full name first
// comes in, the cut one is renamed everywhere — in the members and in every expense, income and unsorted payment.
async function fullName(s, v) {
  const w = String(v || "").trim().slice(0, 40);
  if (w.length <= 20) return w;
  const short = w.slice(0, 20);
  const members = (await s.get("members")) || [];
  if (!members.includes(short) || members.includes(w)) return w;
  await s.put("members", members.map((m) => (m === short ? w : m)));
  const fix = async (k, list) => { if (list.some((t) => t.who === short)) await s.put(k, list.map((t) => (t.who === short ? { ...t, who: w } : t))); };
  for (const [k, list] of await s.list({ prefix: "tx:" })) await fix(k, list);
  for (const [k, list] of await s.list({ prefix: "inc:" })) await fix(k, list);
  await fix("inbox", (await s.get("inbox")) || []);
  return w;
}

// ------------------------------------------------------------------ reminders and notifications (Web Push)
// A reminder is due at its time (Warsaw time) once / every day / week / month (day 31 = the last day) / year. When due, the phones
// get a notification, and again every «every» minutes (not at night, 22:00–8:00) until «Сделано» or «Отложить» in the app.
const TZ = "Europe/Warsaw";
const tzFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short" });
function local(t) {
  const p = Object.fromEntries(tzFmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second, wd: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday) + 1 };
}
function localToUtc(y, mo, d, h, mi) {
  const g = Date.UTC(y, mo - 1, d, h, mi);
  const off = (t) => { const l = local(t); return Date.UTC(l.y, l.mo - 1, l.d, l.h, l.mi, l.s) - Math.floor(t / 1000) * 1000; };
  return g - off(g - off(g));
}
const nextLocalTime = (now, h, mi) => { const l = local(now); let t = localToUtc(l.y, l.mo, l.d, h, mi); if (t <= now) { const n = new Date(Date.UTC(l.y, l.mo - 1, l.d + 1)); t = localToUtc(n.getUTCFullYear(), n.getUTCMonth() + 1, n.getUTCDate(), h, mi); } return t; };
// the first time it is due after «after» → {key: "YYYY-MM-DD", at: ms}
function nextOcc(r, after) {
  const [h, mi] = r.time.split(":").map(Number), l = local(after);
  for (let i = 0; i < 800; i++) {
    const day = new Date(Date.UTC(l.y, l.mo - 1, l.d + i));
    const y = day.getUTCFullYear(), mo = day.getUTCMonth() + 1, d = day.getUTCDate(), dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const key = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const wd = ((day.getUTCDay() + 6) % 7) + 1;
    const ok = r.kind === "once" ? key === r.date : r.kind === "daily" ? true : r.kind === "weekly" ? wd === r.weekday
      : r.kind === "monthly" ? d === Math.min(r.day, dim) : mo === r.month && d === Math.min(r.day, dim);
    if (!ok) continue;
    const at = localToUtc(y, mo, d, h, mi);
    if (at > after) return { key, at };
    if (r.kind === "once") return null;
  }
  return null;
}
function startReminder(r, now) {
  const o = nextOcc(r, now);
  Object.assign(r, { pending: false, finished: !o, occ: o ? o.key : "", occAt: o ? o.at : 0, nextAt: o ? o.at : 0 });
}
function doneReminder(r, now) {
  r.lastDone = r.occ; r.doneAt = now;
  const o = r.kind === "once" ? null : nextOcc(r, Math.max(now, r.occAt || 0));
  Object.assign(r, { pending: false, finished: !o, occ: o ? o.key : r.occ, occAt: o ? o.at : r.occAt, nextAt: o ? o.at : 0 });
}
// the next repeat while it is not confirmed — at night it waits till 8:00
function repeatAt(now, every) {
  const t = now + every * 60000, l = local(t);
  return l.h >= 22 || l.h < 8 ? nextLocalTime(t, 8, 0) : t;
}
async function scheduleReminders(s) {
  const next = ((await s.get("reminders")) || []).filter((r) => !r.finished && r.nextAt).map((r) => r.nextAt);
  if (next.length) await s.setAlarm(Math.max(Date.now() + 1000, Math.min(...next)));
  else await s.deleteAlarm();
}
async function ringReminders(s) {
  const now = Date.now(), list = (await s.get("reminders")) || [];
  let subs = (await s.get("subs")) || [];
  const v = await vapidOf(s), gone = new Set();
  for (const r of list) {
    if (r.finished || !r.nextAt || r.nextAt > now + 5000) continue;
    const late = r.pending && r.occAt < now - 3600000;
    const body = (r.note ? r.note + "\n" : "") + (late ? `Не отмечено с ${r.occ.slice(8, 10)}.${r.occ.slice(5, 7)}. ` : "") + "Нажмите — «Сделано» или «Отложить».";
    for (const sub of subs.filter((x) => r.for === "all" || x.role === r.byRole)) {
      try { const res = await webPush(sub, { title: "⏰ " + r.title, body, tag: r.id, id: r.id, url: "/?remind=" + r.id }, v); if (res.status === 404 || res.status === 410) gone.add(sub.endpoint); } catch (e) {}
    }
    r.pending = true;
    delete r.snoozedUntil;
    r.lastRang = now;
    r.nextAt = repeatAt(now, r.every || 60);
  }
  if (gone.size) await s.put("subs", subs.filter((x) => !gone.has(x.endpoint)));
  await s.put("reminders", list);
  await scheduleReminders(s);
}

// Web Push: the household's own VAPID key, a signed token for the push service, the message encrypted for the phone (RFC 8291)
const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (v) => { const t = atob(String(v).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(v).length + 3) % 4)); return Uint8Array.from(t, (c) => c.charCodeAt(0)); };
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function vapidOf(s) {
  let v = await s.get("vapid");
  if (!v) {
    const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    v = { pub: b64u(new Uint8Array(await crypto.subtle.exportKey("raw", k.publicKey))), jwk: await crypto.subtle.exportKey("jwk", k.privateKey) };
    await s.put("vapid", v);
  }
  return { ...v, sub: (await s.get("origin")) || "mailto:budget@example.com" };
}
async function webPush(sub, data, v) {
  const enc = new TextEncoder();
  const uaPub = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  const eph = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, eph.privateKey, 256));
  const hkdf = async (salt, ikm, info, len) => new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info },
    await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), len * 8));
  const ikm = await hkdf(auth, ecdh, cat(enc.encode("WebPush: info\0"), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(enc.encode(JSON.stringify(data)), new Uint8Array([2]))));
  const head = new Uint8Array(21);
  head.set(salt); new DataView(head.buffer).setUint32(16, 4096); head[20] = 65;
  // the token: who sends (sub), to which push service (aud), for 12 hours
  const j = (o) => b64u(enc.encode(JSON.stringify(o)));
  const unsigned = j({ typ: "JWT", alg: "ES256" }) + "." + j({ aud: new URL(sub.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: v.sub });
  const priv = await crypto.subtle.importKey("jwk", v.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, priv, enc.encode(unsigned)));
  return fetch(sub.endpoint, { method: "POST", body: cat(head, asPub, ct), headers: {
    "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "high",
    Authorization: `vapid t=${unsigned}.${b64u(sig)}, k=${v.pub}` } });
}

// Text without Polish / Russian marks and case, for searching («Łódź» = «lodz»)
const fold = (v) => String(v || "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l");
// what was read from a receipt photo: the text (for the search), the product lines (for prices) and the shop
const readText = (b) => ({ text: String(b.text || "").slice(0, 8000), shop: String(b.shop || "").slice(0, 40),
  items: (Array.isArray(b.items) ? b.items : []).slice(0, 120).map((i) => ({ n: String(i.n || "").slice(0, 60), q: Number(i.q) || 1, p: parseAmount(i.p) })).filter((i) => i.n && i.p) });

// A spoken expense: the first number is the sum («45», «45,20», «45 злотых 20»), a word of a category (or a common one: такси,
// бензин, аптека, кафе) picks it, the other words (shops) are the note
const VOICE_WORDS = [[/продукт|еда|магазин|хлеб|молок|овощ|фрукт|мяс|biedronk|бедронк|lidl|лидл|żabk|жабк/i, "food"], [/такси|автобус|трамва|бил[её]т|uber|убер|bolt|болт/i, "transport"],
  [/бензин|топлив|заправ|орлен|orlen|машин|авто/i, "car"], [/кафе|ресторан|кофе|обед|ужин|пицц|доставк|макдон|kfc/i, "cafe"], [/аптек|лекарств|врач|здоров/i, "health"],
  [/одежд|обув|куртк|pepco|пепко|sinsay|синсей/i, "clothes"], [/дет|игрушк|садик|школ/i, "kids"], [/подар/i, "gifts"], [/кино|развлеч|игр/i, "fun"],
  [/свет|газ|интернет|телефон|связь|счет|счёт/i, "bills"], [/аренд|квартир|жиль/i, "home"]];
function spoken(text, cats) {
  let t = " " + text.replace(/\s+/g, " ") + " ";
  // «\w» does not take Cyrillic letters: the word endings are spelled out
  const m = t.match(/(\d+(?:[.,]\d{1,2})?)(?:\s*(?:зл[а-яё]*|zł[a-z]*|zl[a-z]*|pln))?(?:\s+(\d{1,2})\s*(?:гр[а-яё]*|gr[a-z]*))?/i);
  if (!m) return { amount: 0 };
  let amount = parseAmount(m[1]);
  if (m[2]) amount = Math.round((Math.floor(amount) + Number(m[2]) / 100) * 100) / 100;
  t = t.replace(m[0], " ");
  const words = t.split(" ").filter((w) => w && !/^(зл[а-яё]*|zł[a-z]*|pln|гр[а-яё]*|на|в|за|и|трата|потратил[а-яё]*|заплатил[а-яё]*|купил[а-яё]*)$/i.test(w));
  let cat = "";
  for (let i = 0; i < words.length && !cat; i++) {
    const w = fold(words[i]);
    const c = cats.find((c) => { const n = fold(c.name).split(/[ ,]+/)[0]; return n.length >= 3 && (w.startsWith(n.slice(0, 5)) || n.startsWith(w.slice(0, 5)) && w.length >= 4); });
    const v = !c && VOICE_WORDS.find(([re]) => re.test(words[i]));
    if (c) { cat = c.id; words.splice(i, 1); } else if (v && cats.some((c) => c.id === v[1])) { cat = v[1]; if (!/biedronk|бедронк|lidl|лидл|żabk|жабк|orlen|орлен|pepco|пепко|sinsay|синсей|uber|убер|bolt|болт|kfc|макдон/i.test(words[i])) words.splice(i, 1); }
  }
  const note = words.join(" ").trim();
  return { amount, cat, note: note ? note[0].toUpperCase() + note.slice(1) : "" };
}

// The payment calendar: a bill is due on its day each month (or each year in its month); «paid» keeps the periods paid
const billPeriod = (b, date) => (b.every === "year" ? date.slice(0, 4) : date.slice(0, 7));
function billsDue(bills, now) {
  return bills.map((b) => {
    const y = Number(now.slice(0, 4)), mo = b.every === "year" ? b.month : Number(now.slice(5, 7));
    const days = new Date(y, mo, 0).getDate();
    const due = `${y}-${String(mo).padStart(2, "0")}-${String(Math.min(b.day, days)).padStart(2, "0")}`;
    const period = b.every === "year" ? String(y) : now.slice(0, 7);
    const left = Math.round((new Date(due + "T12:00:00Z") - new Date(now + "T12:00:00Z")) / 864e5);
    return { ...b, due, period, days: left, isPaid: !!(b.paid || {})[period] };
  }).filter((b) => !b.isPaid && (b.every === "month" || (b.days <= 31 && b.days >= -31)));
}

// Receipts: the photo (`img:<id>`), its small copy (`thm:<id>`) and a line in `receipts` — the date, who, and the expense
// it belongs to (its category is kept there too, so a receipt of a hidden expense is hidden with it).
const b64 = (v) => { try { const t = atob(String(v || "").replace(/^data:[^,]*,/, "")); const u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u.length ? u : null; } catch (e) { return null; } };
async function rcSet(s, id, patch) {
  const list = (await s.get("receipts")) || [];
  const r = list.find((x) => x.id === id);
  if (!r) return;
  Object.assign(r, patch);
  await s.put("receipts", list);
}
async function rcDel(s, id) {
  await s.delete([`img:${id}`, `thm:${id}`, `txt:${id}`]);
  await s.put("receipts", ((await s.get("receipts")) || []).filter((r) => r.id !== id));
}

// The month's plan; a month without its own starts from the one before, with only the categories ticked «на след. месяц»
async function planOf(s, month) {
  const own = await s.get(`plan:${month}`);
  if (own) return { keep: {}, ...own };
  const prev = await s.get(`plan:${prevMonth(month)}`);
  if (!prev) return { income: 0, limits: {}, keep: {} };
  const keep = prev.keep || {};
  return { income: prev.income || 0, limits: Object.fromEntries(Object.entries(prev.limits || {}).filter(([k]) => keep[k] !== false)), keep: {} };
}

// The money the family has: «сейчас на счёте» as set by hand (or 0 from the start), plus every income and minus
// every expense recorded after that moment — the sorted ones and those still waiting in «Разобрать».
// «Необходимо» is what is still to be given back (debts «we» owe); «свободно» is what is left after that.
async function balanceOf(s, hidden) {
  const start = (await s.get("balanceStart")) || null;
  const after = (t) => !start || t.date > start.date || (t.date === start.date && (t.time || 0) > start.time);
  let value = start ? start.amount : 0, income = 0, spent = 0;
  for (const list of (await s.list({ prefix: "inc:" })).values()) for (const t of list) if (after(t) && !(hidden && t.priv)) income += t.amount;
  for (const list of (await s.list({ prefix: "tx:" })).values()) for (const t of list) if (after(t)) spent += t.amount;
  for (const t of (await s.get("inbox")) || []) if (after(t)) spent += t.amount;
  const debts = (await s.get("debts")) || [];
  const need = debts.filter((d) => d.dir === "we").reduce((a, d) => a + d.amount, 0);
  const owed = debts.filter((d) => d.dir === "them" && (!hidden || d.pub)).reduce((a, d) => a + d.amount, 0);
  const r = (n) => Math.round(n * 100) / 100;
  if (hidden) {
    // the partner's view: the full-key phone's unsorted payments are not shown to her, so they are not taken off yet;
    // what is still set aside in the hidden categories this month is taken off — when it is spent, her balance stays the same
    for (const t of (await s.get("inbox")) || []) if (t.priv && after(t)) spent -= t.amount;
    const month = today().slice(0, 7);
    const plan = await planOf(s, month);
    const tx = (await s.get(`tx:${month}`)) || [];
    for (const k of hidden) {
      const lim = (plan.limits || {})[k] || 0;
      const sp = tx.filter((t) => t.cat === k).reduce((a, t) => a + t.amount, 0);
      spent += Math.max(0, lim - sp);
    }
  }
  value = r(value + income - spent);
  return { value, need: r(need), owed: r(owed), free: r(value - need), start };
}

// «BIEDRONKA 1234», «Biedronka  #12» and «biedronka» are one shop for the rules
function shopKey(m) {
  // «PEPCO 110806 POZNAN» and «PEPCO 111057 POZNAN», «BIEDRONKA 1234» and «Biedronka»: the numbers of the shop are left out
  const k = String(m || "").toLowerCase().replace(/…|\.{2,}/g, " ").replace(/\s+/g, " ").trim();
  return k.replace(/(^|\s)[#№*]?\d+(?=\s|$)/g, " ").replace(/\s+/g, " ").trim() || k;
}

// what a Shortcut can show after a payment went into a category: the category's limit, or the month's budget
async function catNews(s, cats, cat, month, amount) {
  const c = cats.find((x) => x.id === cat) || { emoji: "📦", name: "" };
  const tx = (await s.get(`tx:${month}`)) || [];
  const plan = await planOf(s, month);
  const lim = (plan.limits || {})[cat] || 0;
  let tail = "", alert = false;
  if (lim) {
    const sp = total(tx.filter((t) => t.cat === cat));
    alert = sp / lim > 0.85;
    tail = sp <= lim ? ` · осталось ${zl(Math.round((lim - sp) * 100) / 100)} из ${zl(lim)}` : ` · ⚠️ перерасход ${zl(Math.round((sp - lim) * 100) / 100)}`;
    if (alert && sp <= lim) tail = " · ⚠️" + tail.slice(2);
  } else {
    const budget = plan.income || Object.values(plan.limits || {}).reduce((a, b) => a + b, 0);
    if (budget) { const left = Math.round((budget - total(tx)) * 100) / 100; alert = left < 0; tail = left >= 0 ? ` · в месяце осталось ${zl(left)}` : ` · ⚠️ перерасход месяца ${zl(-left)}`; }
  }
  return { text: `${c.emoji} ${c.name} ${zl(amount)}${tail}`, alert };
}

// Monthly expenses (rent, phone, subscriptions) are written into the month on their day, once:
// `rec:YYYY-MM` remembers which ones are done, so one deleted by hand does not come back.
async function applyRecurring(s, month) {
  const list = (await s.get("recurring")) || [];
  if (!list.length) return;
  const now = today();
  const cur = now.slice(0, 7);
  if (month > cur) return;
  const done = (await s.get(`rec:${month}`)) || [];
  const [y, mo] = month.split("-").map(Number);
  const days = new Date(y, mo, 0).getDate();
  const add = list.filter((r) => !done.includes(r.id) && r.from <= month && (month < cur || Math.min(r.day, days) <= Number(now.slice(8, 10))));
  if (!add.length) return;
  const k = `tx:${month}`;
  const tx = (await s.get(k)) || [];
  for (const r of add) {
    tx.unshift({ id: rand(8), amount: r.amount, cat: r.cat, note: r.note, who: "", date: `${month}-${String(Math.min(r.day, days)).padStart(2, "0")}`, time: Date.now(), from: "rec", rec: r.id });
    done.push(r.id);
  }
  await s.put(k, tx);
  await s.put(`rec:${month}`, done);
}

const DEFAULT_CATEGORIES = [
  { id: "food", emoji: "🛒", name: "Продукты" },
  { id: "home", emoji: "🏠", name: "Жильё" },
  { id: "bills", emoji: "💡", name: "Счета и связь" },
  { id: "car", emoji: "⛽", name: "Топливо и авто" },
  { id: "transport", emoji: "🚌", name: "Транспорт" },
  { id: "cafe", emoji: "🍽", name: "Кафе и доставка" },
  { id: "kids", emoji: "🧸", name: "Дети" },
  { id: "health", emoji: "💊", name: "Здоровье" },
  { id: "clothes", emoji: "👕", name: "Одежда" },
  { id: "fun", emoji: "🎉", name: "Развлечения" },
  { id: "gifts", emoji: "🎁", name: "Подарки" },
  { id: "other", emoji: "📦", name: "Прочее" },
];

function parseAmount(v) {
  if (typeof v === "number") return v > 0 && v < 1e7 ? Math.round(v * 100) / 100 : 0;
  const m = String(v || "").replace(/\s/g, "").match(/(\d+(?:[.,]\d{1,2})?)/);
  if (!m) return 0;
  const n = Number(m[1].replace(",", "."));
  return n > 0 && n < 1e7 ? Math.round(n * 100) / 100 : 0;
}
const plural = (n, a, b, c) => (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c);
const zl = (n) => `${n.toLocaleString("ru-RU", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })} zł`;
const total = (list) => Math.round(list.reduce((a, t) => a + t.amount, 0) * 100) / 100;
function today() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
function shiftDays(iso, n) { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const monthOf = (m) => (/^\d{4}-\d{2}$/.test(m || "") ? m : today().slice(0, 7));
function prevMonth(m) {
  const [y, mo] = m.split("-").map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
}
function rand(n) {
  const a = "abcdefghijkmnpqrstuvwxyz23456789";
  const b = crypto.getRandomValues(new Uint8Array(n));
  return [...b].map((x) => a[x % a.length]).join("");
}
const cors = (r) => {
  const h = new Headers(r.headers);
  h.set("Access-Control-Allow-Origin", "*");
  h.set("Access-Control-Allow-Headers", "Content-Type, X-Key");
  return new Response(r.body, { status: r.status, headers: h });
};
const json = (o, status = 200) => cors(new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8" } }));
