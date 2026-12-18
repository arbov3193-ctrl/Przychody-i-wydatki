// «✨ Заполнить»: the name and/or a photo of the pack → Claude says what the medicine is, its form, the date printed on the pack
// (only if it is seen on the photo), how long it is good once opened (from the leaflet, searched on the web) and how to keep it.
// The time after opening is looked up on the web (the leaflet). Needs the Worker secret ANTHROPIC_API_KEY.
// Claude Opus 5.5 at low effort with up to 3 searches: ≈10–30 s, a few US cents.
import Anthropic from "@anthropic-ai/sdk";

const MODEL = "claude-opus-5-5";
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["name", "form", "expiry", "after_days", "after_note", "storage", "known"],
  properties: {
    name: { type: "string", description: "Название с дозировкой, как на упаковке (Nurofen dla dzieci 100 mg/5 ml)" },
    form: { type: "string", enum: ["tab", "caps", "drops", "syrup", "cream", "spray", "inj", "other"] },
    expiry: { type: "string", description: "Срок годности с упаковки YYYY-MM или YYYY-MM-DD — только если виден на фото, иначе пусто" },
    after_days: { type: "integer", description: "Сколько дней годно после вскрытия по инструкции; 0 — если отдельного срока нет или не знаешь" },
    after_note: { type: "string", description: "Коротко, откуда срок после вскрытия (или «по инструкции срока нет»)" },
    storage: { type: "string", description: "Как хранить, коротко (после вскрытия в холодильнике…) или пусто" },
    known: { type: "boolean", description: "Узнал ли лекарство уверенно" },
  },
};
const SYSTEM = `Ты помогаешь вести домашнюю аптечку (семья в Польше: лекарства польские, русские, украинские).
По названию и/или фото упаковки определи лекарство (с дозировкой и формой).
Срок годности с упаковки (expiry) бери ТОЛЬКО с фото (EXP, Termin ważności, Годен до, обычно MM/YYYY); не угадывай и не ищи его.
Срок после первого вскрытия и хранение НАЙДИ в интернете: 1–3 поиска по инструкции этого препарата (ulotka, ChPL, «po pierwszym
otwarciu», «после вскрытия», на leki.pl, mp.pl, ktomalek.pl, rejestrymedyczne, производитель). after_days — дни после вскрытия
по инструкции; у таблеток в блистере отдельного срока обычно нет → 0. Нашёл в инструкции — укажи, где (after_note).
Не нашёл — 0 и так и скажи. В конце обязательно вызови report. Тексты по-русски, коротко.`;

const REPORT = { name: "report", description: "Сообщить результат. Вызвать один раз в конце.", strict: true, input_schema: SCHEMA };

const PRICE_IN = 4, PRICE_OUT = 20, SEARCH = 10 / 1000;   // $ per million tokens; $ per web search

export async function guess(env, { name, imgs }) {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const content = (imgs || []).map((data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } }));
  content.push({ type: "text", text: (content.length > 1 ? `Фото одной упаковки с разных сторон (${content.length}). ` : "") + (name ? `Название: ${name}` : "Что это за лекарство?") });
  const messages = [{ role: "user", content }];
  const tools = [
    { type: "web_search_20260318", name: "web_search", max_uses: 3, user_location: { type: "approximate", country: "PL", timezone: "Europe/Warsaw" } },
    REPORT,
  ];
  let cost = 0, j = null, asked = false;
  for (let i = 0; i < 6 && !j; i++) {
    const r = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 8000,
      system: SYSTEM,
      output_config: { effort: "low" },
      // a declined request is re-run by the API on a fallback model
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      tools,
      messages,
    });
    const u = r.usage || {};
    cost += ((u.input_tokens || 0) * PRICE_IN + (u.output_tokens || 0) * PRICE_OUT) / 1e6 + ((u.server_tool_use && u.server_tool_use.web_search_requests) || 0) * SEARCH;
    if (r.stop_reason === "refusal") break;
    const call = r.content.find((b) => b.type === "tool_use" && b.name === "report");
    if (call) { j = call.input; break; }
    messages.push({ role: "assistant", content: r.content });
    if (r.stop_reason === "pause_turn") continue;            // the server's search loop paused: send it back to go on
    if (asked) break;
    asked = true;                                             // answered in words: ask for the tool once
    messages.push({ role: "user", content: "Теперь вызови report с тем, что узнал." });
  }
  if (!j) return { error: "Не получилось — впишите вручную", cost };
  let expiry = String(j.expiry || "").trim();
  const m = expiry.match(/^(\d{4})-(\d{2})/);
  expiry = m && +m[2] >= 1 && +m[2] <= 12 ? `${m[1]}-${m[2]}` : "";
  return {
    name: String(j.name || "").slice(0, 80),
    form: ["tab", "caps", "drops", "syrup", "cream", "spray", "inj", "other"].includes(j.form) ? j.form : "",
    expiry,                                           // month: the form's month field
    afterDays: Number.isInteger(j.after_days) && j.after_days >= 0 && j.after_days <= 3650 ? j.after_days : 0,
    afterNote: String(j.after_note || "").slice(0, 200),
    storage: String(j.storage || "").slice(0, 200),
    known: !!j.known,
    cost: Math.round(cost * 10000) / 10000,
  };
}
