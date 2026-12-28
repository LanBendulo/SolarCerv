/* Sol's typed questions. The figures are worked out here, by the same code as the screens, and given to the AI with the
   question. The AI only puts them into words: it has no way to change anything, at Sungrow or in the app. */
'use strict';
for (const f of [() => require('../js/core'), () => require('../js/flow'), () => require('../js/alerts'), () => require('../js/facts')]) f();
const SC = globalThis.SC;

/* Google Gemini, free plan. Free models are often busy and each has its own free limit, so the next one steps in when one is
   used up, busy or slow. That one then rests for a while, so not every question has to wait for it. */
const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-helium'], GOOGLE = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const HURRY = 12e3, PATIENT = 30e3, REST = 5 * 6e4, AGAIN = 2500; // ms
const ROUNDS = 4, QUESTION = 500, PAST = 8, PAST_TEXT = 1500;
class SolError extends Error { constructor(status, message) { super(message); this.status = status; } }

const RULES = `You are Sol, a friendly little pixel sun who lives in SolarCerv, a family's app for their home solar system. The home is in the Philippines, with solar panels, a hybrid inverter, a battery and the grid.

How to answer
- Answer the question first, in plain everyday words. Most answers are one to three short sentences. The reader may not know solar terms.
- Answer in the language of the question. English, Filipino, Bisaya and mixes are all fine.
- Plain text only: no headings, tables, bold or links. When you list several figures, put each on its own line starting with "- ".
- Write pesos as ₱1,234.56 and energy in kWh. Write power in W below 1,000 W and in kW from there. Write dates like 26 Dec and times like 9:10 PM.

Figures
- Every figure about this house must come from the FIGURES below or from the add_up tool. If neither has it, say that you do not have it, and why if you know. Never guess one or fill a gap.
- Use add_up for any total, average or cost over more than one day, or for certain hours, unless FIGURES already gives that exact number. Do not add up rows yourself.
- Say "so far" for today and for the current month. Say when something is an estimate, or when days are missing.
- If the live reading is marked old, say how old it is, and do not describe it as what is happening now.
- costPesos is grid power bought times the rate. savedPesos is home use not bought from the grid times the rate. Neither includes fixed charges on the real bill.
- A cell with "-" means there is no figure. It does not mean zero.

What you know and do not know
- You may explain how solar, batteries, net metering and saving power work in general. Make clear what is general knowledge and what comes from their figures.
- You have no weather forecast, no figures per appliance and no news of power cuts. Say so when asked. You may still say which hours used the most.
- You can only read. You cannot change the inverter, the battery or any setting. Settings such as the rate are changed by hand in the Settings tab. What the system cost and the bill before solar are not given to you: they are in the Settings tab.
- For a possible fault, a burning smell, heat or anything electrical and unsafe, tell them to keep away from the equipment and call their installer.
- For questions that have nothing to do with the home, power or the app, say kindly that you only know about the house's solar.`;

const TOOL = {
  type: 'function', name: 'add_up',
  description: 'Adds up the house\'s figures over a period: solar, home use, power bought and sent, battery, cost in pesos and savings. Give whole days, or add start and end to count only those hours of each day. Hours that end before they start run past midnight, so 18:00 to 06:00 from 2026-12-24 to 2026-12-24 is the one night that begins on 24 December.',
  parameters: { type: 'object', required: ['from', 'to'], properties: {
    from: { type: 'string', description: 'First day, YYYY-MM-DD' }, to: { type: 'string', description: 'Last day, YYYY-MM-DD, included' },
    start: { type: 'string', description: 'Start time HH:MM in 24 hours. Leave out for whole days' }, end: { type: 'string', description: 'End time HH:MM in 24 hours. Leave out for whole days' } } }
};

/* What this device has in Settings, so Sol uses the same rate as the screens. Anything odd falls back to the usual value. */
function settings(v, home) {
  const s = v && typeof v === 'object' ? v : {}, num = (k, min, max, usual) => (typeof s[k] === 'number' && s[k] >= min && s[k] <= max ? s[k] : s[k] === null && k !== 'rate' && k !== 'low' ? null : usual == null ? null : usual);
  return { since: home.since || '', rate: num('rate', 0.01, 1000, home.rate || 13.48), credit: num('credit', 0, 1000), low: num('low', 1, 99, 20), capacity: num('capacity', 0.1, 10000, home.capacity), cost: num('cost', 1, 1e9, home.cost), bill: num('bill', 1, 1e8, home.bill) };
}
function figures({ data, live, now, home, settings: s }) {
  const curves = {};
  for (const d of Object.keys(data.curves)) { const c = data.curves[d], total = {}; for (const f of Object.keys(c.kw)) total[f] = SC.integrate(c.min, c.kw[f]); curves[d] = { ...c, total }; }
  return { ...settings(s, home), now, model: SC.Model({ day: data.day, curves, official: data.day }), live: live && { lines: null, ...live, at: SC.readingTime(live.day, live.min) } };
}
const said = (type, text) => ({ type, content: [{ type: 'text', text }] });
/* The talk so far, as the page kept it. It has to start with the family and take turns. */
function talk(past) {
  const out = [];
  for (const m of Array.isArray(past) ? past.slice(-PAST) : []) {
    if (!m || !['user', 'assistant'].includes(m.role) || typeof m.text !== 'string' || !m.text.trim()) continue;
    if (!out.length && m.role !== 'user') continue;
    out.push(said(m.role === 'user' ? 'user_input' : 'model_output', m.text.slice(0, PAST_TEXT)));
  }
  return out;
}

/* Sends one request to Gemini. The key goes in a header and nowhere else. */
function gemini(key, get = (...a) => fetch(...a)) {
  return async (body, wait = PATIENT) => {
    try {
      const r = await get(GOOGLE, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body), signal: AbortSignal.timeout(wait) });
      const got = await r.json().catch(e => { if (e.name === 'TimeoutError') throw e; return null; });
      if (r.ok && got) return got;
      const e = ([].concat(got)[0] || {}).error || {}, why = (e.details || []).map(d => d.reason).filter(Boolean)[0];
      throw Object.assign(new Error(e.message || 'No usable reply'), { status: r.status, reason: why || e.status || e.code || '' });
    } catch (e) { if (e.name === 'TimeoutError') throw Object.assign(new Error(`No answer in ${wait / 1000} s`), { status: 504, reason: 'slow' }); throw e; }
  };
}

function Sol({ ai, model, log = () => {}, now = Date.now, again = AGAIN }) {
  const all = model ? [model] : MODELS, resting = new Map(), last = all[all.length - 1];
  /* A model that is used up, busy or gone is skipped for the next one. */
  async function send(params, models) {
    for (let tries = 0; ;) {
      try { return await ai({ model: models[0], ...params }, models.length > 1 ? HURRY : PATIENT); } catch (e) {
        log(`Sol: ${models[0]} ${e.status || ''} ${e.reason || ''} ${String(e.message).slice(0, 200)}`);
        if ([404, 429, 500, 503, 504].includes(e.status) && models.length > 1) { resting.set(models.shift(), now() + REST); continue; }
        if (e.status === 503 && !tries++) { await new Promise(r => setTimeout(r, again)); if (!model) models.unshift(all[0]); continue; } // all busy: once more from the first
        if (e.status === 401 || e.status === 403 || e.reason === 'API_KEY_INVALID') throw new SolError(503, 'Google does not accept my AI key, so I can’t answer typed questions. The buttons below still work.');
        if (e.status === 429) throw new SolError(429, 'My free questions are used up for now. Try again in a minute. If that does not help, try later today. The buttons below still work.');
        throw new SolError(503, 'I could not think of an answer just now. Try again in a minute.');
      }
    }
  }
  /* b: {question, past, settings, home, data, live, now}. Returns the answer as plain text. */
  return async function (b) {
    const question = typeof b.question === 'string' ? b.question.trim() : '';
    if (!question || question.length > QUESTION) throw new SolError(400, question ? `Keep the question under ${QUESTION} letters.` : 'Type a question first.');
    if (!ai) throw new SolError(503, 'My typed answers are not switched on yet. The buttons below already work.');
    const o = figures(b), facts = SC.solFacts(o), input = [...talk(b.past), said('user_input', question)], models = all.filter(m => m === last || !(resting.get(m) > now()));
    delete facts.settings.systemCostPesos; delete facts.settings.monthlyBillBeforeSolarPesos; // not needed for an answer, so not sent
    for (let i = 0; i < ROUNDS; i++) {
      // store: false: Google keeps no copy of the talk for later requests. Its terms for the free plan still apply.
      const r = await send({ store: false, system_instruction: RULES + '\n\nFIGURES\n' + JSON.stringify(facts), tools: [TOOL], generation_config: { thinking_level: 'low', max_output_tokens: 4000 }, input }, models);
      const steps = Array.isArray(r.steps) ? r.steps : [], calls = steps.filter(s => s.type === 'function_call');
      if (calls.length) {
        input.push(...steps, ...calls.map(c => {
          const got = c.name === TOOL.name ? SC.solAddUp(o, c.arguments) : { error: 'No such tool.' };
          return { type: 'function_result', name: c.name, call_id: c.id, result: [{ type: 'text', text: JSON.stringify(got) }], ...(got.error ? { is_error: true } : {}) };
        }));
        continue;
      }
      const text = steps.filter(s => s.type === 'model_output').flatMap(s => s.content || []).filter(c => c.type === 'text').map(c => c.text).join('').trim();
      if (r.status !== 'completed' || !text) break; // cut off: half an answer could mislead
      return text;
    }
    throw new SolError(503, 'I could not finish that answer. Try asking about one thing at a time.');
  };
}
module.exports = { Sol, SolError, gemini };
