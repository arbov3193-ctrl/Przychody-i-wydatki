// «Где дешевле»: a product name and/or a photo → Claude searches the web (shops delivering to Poland first) and reports the
// offers through the report_offers tool: price, delivery cost and time, the total — cheapest total first. Needs the Worker
// secret ANTHROPIC_API_KEY; without it the app only shows ready-made search links (Ceneo, Allegro, Google Shopping…).
import Anthropic from "@anthropic-ai/sdk";

// quick — Claude Haiku 5.5, a few searches, no shop pages opened: ≈20–40 s, fewer shops, delivery sometimes unknown;
// fast — Claude Haiku 5.5, every shop with the delivery checked: 1–3 min; best — Claude Opus 5.5, the same, more exact
const MODES = {
  quick: { model: "claude-haiku-5-5", effort: "low", searches: 4, fetches: 0 },
  fast: { model: "claude-haiku-5-5", effort: "medium", searches: 10, fetches: 8 },
  best: { model: "claude-opus-5-5", effort: "medium", searches: 10, fetches: 8 },
};

const SYSTEM = `Ты помощник по покупкам для семьи в Польше (валюта — злотые, PLN). Пользователь даёт название товара и/или фото.
1. Если есть фото — точно определи товар: бренд, модель, объём/размер. Если это продукт из магазина — его название и упаковку.
2. Ищи в интернете, где этот товар (или точно такой же) продаётся дешевле всего с доставкой в Польшу или в польских магазинах:
   Ceneo, Allegro, Amazon.pl, Media Expert, x-kom, RTV Euro AGD, Biedronka, Lidl, Rossmann, Hebe, Pepco, Action, IKEA, Leroy Merlin,
   Decathlon, Zalando, AliExpress, Temu, OLX (б/у) и другие — что подходит товару. Сравнивай цены на агрегаторе Ceneo.
3. Бери только предложения, которые видел в результатах поиска, с реальной ссылкой и ценой. Не выдумывай ссылки и цены.
   ССЫЛКА — ТОЛЬКО НА КОНКРЕТНОЕ ПРЕДЛОЖЕНИЕ: страницу этого товара у этого продавца (allegro.pl/oferta/…, страница товара
   в магазине). Ceneo, Skąpiec, Google Покупки и другие сайты сравнения цен — НЕ магазины: по ним узнавай, в каких магазинах
   есть товар, но в список клади сами магазины (shop — название магазина, url — его страница товара). Цена «od …» на
   сайте сравнения и в сниппетах часто устаревшая — не бери её. Если магазин неизвестен — не добавляй такое предложение. НЕ давай ссылки на поиск, листинг, категорию (allegro.pl/listing,
   ?string=, /szukaj, /search, /kategoria): человек откроет список, а твоей цены там не будет. Цена из сниппета листинга
   часто устаревшая — если видел предложение только в листинге, найди его страницу (поиском по названию и продавцу) и открой её.
   price_checked = true, только если цена видна на самой странице предложения (открыл её или она в результатах поиска именно этой страницы).
   Цены переводи в PLN, если они в другой валюте (примерно).
4. Для каждого предложения выясни доставку в Польшу: сколько стоит (самая дешёвая доставка: пачкомат InPost, курьер, почта;
   0 — если бесплатно; −1 — если так и не удалось узнать) и сколько дней ждать («завтра», «1–2 дня», «7–20 дней из Китая»).
   Если доставку не видно в поиске — открой страницу товара (web_fetch) и посмотри там. Самовывоз из магазина — тоже вариант: доставка 0.
5. Собери предложения со ВСЕХ сайтов, где товар есть в наличии, которые удалось найти (по одному лучшему на магазин, до 25):
   крупные и мелкие магазины, маркетплейсы, агрегаторы цен (Ceneo показывает список магазинов — используй его).
   У каждого — цена и доставка. Лучшее — где дешевле всего вместе с доставкой. Отметь б/у.
6. Как только найдёшь первые 3 и больше цены (обычно после первых 1–2 поисков) — вызови report_partial с тем, что уже есть,
   и продолжай искать: другие магазины, доставку. Пользователь видит эти цены сразу. Можно вызвать ещё раз, когда список заметно вырос.
7. В конце обязательно вызови инструмент report_offers с полным результатом. Все тексты — по-русски, коротко.`;

const QUICK = `
БЫСТРЫЙ РЕЖИМ: пользователь хочет ответ за полминуты. Сделай 2–4 поиска (начни с Ceneo и Allegro), страницы не открывай.
Доставку бери из результатов поиска, если видно; если нет — -1. До 12 предложений. report_partial не нужен — сразу report_offers.`;

const REPORT = {
  name: "report_offers",
  description: "Сообщить найденные предложения пользователю. Вызвать один раз в конце, когда поиск закончен.",
  strict: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["product", "query", "offers", "tips"],
    properties: {
      product: { type: "string", description: "Что за товар (бренд, модель, объём), как определено по названию или фото" },
      query: { type: "string", description: "Короткий поисковый запрос для магазинов, по-польски или как товар называется в магазинах" },
      offers: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["shop", "title", "price", "url", "price_checked", "delivery_cost", "delivery_time", "note", "used"],
          properties: {
            shop: { type: "string", description: "Магазин или сайт" },
            title: { type: "string", description: "Название товара на сайте" },
            price: { type: "number", description: "Цена в PLN" },
            url: { type: "string", description: "Ссылка, которая была в результатах поиска" },
            delivery_cost: { type: "number", description: "Самая дешёвая доставка в Польшу, PLN: 0 — бесплатно или самовывоз, -1 — неизвестно" },
            delivery_time: { type: "string", description: "Срок доставки: «завтра», «1–2 дня», «10–20 дней»; способ, если важно (InPost, самовывоз); пусто — неизвестно" },
            note: { type: "string", description: "Короткая пометка: акция, другой объём, с карты лояльности, или пусто" },
            used: { type: "boolean", description: "б/у или с рук" },
            price_checked: { type: "boolean", description: "Цена видна на самой странице этого предложения (не в листинге/поиске)" },
          },
        },
      },
      tips: { type: "array", items: { type: "string" }, description: "1–3 коротких совета, как сэкономить на этой покупке" },
    },
  },
};

// the first prices, while the search goes on: the phone shows them at once
const PARTIAL = {
  name: "report_partial",
  description: "Показать пользователю цены, найденные к этому моменту, пока поиск продолжается. Потом продолжить поиск.",
  strict: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["product", "offers"],
    properties: { product: REPORT.input_schema.properties.product, offers: REPORT.input_schema.properties.offers },
  },
};

// q — the text, img — a base64 JPEG (no data: prefix) or null; onPartial(result) — the first prices while the search goes on
// $ per million tokens (input, output) and per web search — to show the phone what a search cost. There is no API that tells
// the balance left, so the app subtracts these from the sum the person put in. Haiku costs more past 100K prompt tokens.
const PRICE = {
  "claude-haiku-5-5": (inp) => (inp > 100000 ? [0.5, 2.5] : [0.1, 0.5]),
  "claude-opus-5-5": () => [4, 20],
};
const SEARCH = 10 / 1000;
function costOf(model, u) {
  if (!u) return 0;
  const inp = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
  const [pi, po] = PRICE[model](inp);
  const inCost = ((u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25 + (u.cache_read_input_tokens || 0) * 0.1) * pi;
  const searches = (u.server_tool_use && u.server_tool_use.web_search_requests) || 0;   // web fetch is not billed
  return (inCost + (u.output_tokens || 0) * po) / 1e6 + searches * SEARCH;
}

export async function findOffers(env, { q, img, mode, onPartial }) {
  const M = MODES[mode] || MODES.fast;
  const model = M.model;
  let cost = 0;
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const content = [];
  if (img) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: img } });
  content.push({ type: "text", text: img
    ? `Что на фото? Определи товар по самому изображению (форма, бренд, модель, цвет) и найди, где он дешевле.${q ? ` Подсказка от пользователя: ${q}` : ""}`
    : `Найди, где дешевле: ${q}` });
  const messages = [{ role: "user", content }];
  const seenHosts = new Set();
  let asked = false;

  const tools = [
    { type: "web_search_20260318", name: "web_search", max_uses: M.searches, user_location: { type: "approximate", country: "PL", timezone: "Europe/Warsaw" } },
    ...(M.fetches ? [{ type: "web_fetch_20260318", name: "web_fetch", max_uses: M.fetches }, PARTIAL] : []),
    REPORT,
  ];
  for (let i = 0; i < 12; i++) {
    const r = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      system: M.fetches ? SYSTEM : SYSTEM + QUICK,
      output_config: { effort: M.effort },
      // Opus: a declined request is re-run by the API on a fallback model; Haiku has no server-side fallback
      ...(model === MODES.best.model ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
      tools,
      messages,
    });
    cost += costOf(model, r.usage);
    for (const b of r.content) {
      if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
        for (const x of b.content) { const h = hostOf(x.url); if (h) seenHosts.add(h); }
      }
      if (b.type === "web_fetch_tool_result" && b.content && b.content.url) { const h = hostOf(b.content.url); if (h) seenHosts.add(h); }
    }
    if (r.stop_reason === "refusal") { const e = new Error("Поиск отклонён — попробуйте другое описание"); e.cost = cost; throw e; }
    const call = r.content.find((b) => b.type === "tool_use" && b.name === "report_offers");
    if (call) return { ...clean(call.input, seenHosts), cost: Math.round(cost * 10000) / 10000, mode };
    messages.push({ role: "assistant", content: r.content });
    // the first prices: shown on the phone, and the search goes on
    const parts = r.content.filter((b) => b.type === "tool_use" && b.name === "report_partial");
    if (parts.length) {
      if (onPartial) { try { await onPartial({ ...clean(parts[parts.length - 1].input, seenHosts), cost: Math.round(cost * 10000) / 10000 }); } catch (e) {} }
      messages.push({ role: "user", content: parts.map((b) => ({ type: "tool_result", tool_use_id: b.id, content: "Показано пользователю. Продолжай поиск, в конце — report_offers." })) });
      continue;
    }
    if (r.stop_reason === "pause_turn") continue;               // the server's search loop paused: send it back to go on
    if (r.stop_reason === "end_turn" && !asked) {               // answered in words: ask for the tool once
      asked = true;
      messages.push({ role: "user", content: "Теперь вызови report_offers с тем, что нашёл." });
      continue;
    }
    break;
  }
  const e = new Error("Не получилось собрать цены — попробуйте ещё раз");
  e.cost = cost;
  throw e;
}

const r2 = (n) => Math.round(n * 100) / 100;
function hostOf(u) {
  try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.hostname.replace(/^www\./, "") : ""; } catch (e) { return ""; }
}

// The model's report, checked: strings cut, prices real numbers, links only http(s). A link to a site that never came up
// in the search results becomes a Google search for that title on that site, so a made-up page cannot be opened.
// price comparison sites: not shops — their «from» price is often out of date and the offer is somewhere else
const AGG = /(^|\.)(ceneo\.pl|skapiec\.pl|idealo\.\w+|nokaut\.pl|okazje\.info|pricespy\.\w+|pricerunner\.\w+|kelkoo\.\w+|shopping\.google\.\w+)$/i;
// a link to a search, listing or category page, not to the offer itself: the price on it is not the one shown
const LISTING = /allegro\.pl\/(listing|kategoria|uzytkownik)|[?&](string|q|query|k|search|szukaj|search_key|_nkw)=|\/(szukaj|search|wyszukiwanie|listing|s)(\/|\?|$)|;szukaj-|\/w\/wholesale-|search_result/i;
export function clean(o, seenHosts) {
  const str = (v, n) => String(v ?? "").trim().slice(0, n);
  const offers = (Array.isArray(o.offers) ? o.offers : []).map((x) => {
    const price = Number(x.price);
    let url = str(x.url, 600);
    const h = hostOf(url);
    if (!h) return null;
    const known = !seenHosts.size || [...seenHosts].some((s) => h === s || h.endsWith("." + s) || s.endsWith("." + h));
    if (!known) url = "https://www.google.com/search?q=" + encodeURIComponent(`site:${h} ${str(x.title, 120)}`);
    const p = Number.isFinite(price) && price > 0 ? r2(price) : 0;
    const dc = Number(x.delivery_cost);
    const ship = Number.isFinite(dc) && dc >= 0 && dc < 10000 ? r2(dc) : null;    // null — unknown
    return { shop: str(x.shop, 60) || h, title: str(x.title, 160), price: p, ship, total: ship === null ? p : r2(p + ship),
      days: str(x.delivery_time, 80), url, note: str(x.note, 160), used: !!x.used, checked: known,
      agg: AGG.test(h) || /google\.\w+\/shopping|[?&]tbm=shop/.test(url),
      listing: !known || LISTING.test(url) || AGG.test(h) || /google\.\w+\/shopping|[?&]tbm=shop/.test(url),
      sure: known && !LISTING.test(url) && !AGG.test(h) && x.price_checked === true };
  }).filter(Boolean).filter((x) => x.price)
    // the cheapest with delivery first; an offer whose delivery is unknown goes after the known ones of the same total
    .sort((a, b) => a.total - b.total || (a.ship === null) - (b.ship === null)).slice(0, 30);
  return { product: str(o.product, 200), query: str(o.query, 120), offers, tips: (Array.isArray(o.tips) ? o.tips : []).map((t) => str(t, 240)).filter(Boolean).slice(0, 3) };
}
