/* Sol's typed questions. The figures are worked out here, by the same code as the screens, and given to the AI with the
   question. The AI only puts them into words: it has no way to change anything, at Sungrow or in the app. */
'use strict';
for (const f of [() => require('../js/core'), () => require('../js/flow'), () => require('../js/alerts'), () => require('../js/facts')]) f();
const SC = globalThis.SC;

const MODEL = 'anthropic/claude-opus-5.6', ROUNDS = 4, QUESTION = 500, PAST = 8, PAST_TEXT = 1500;
class SolError extends Error { constructor(status, message) { super(message); this.status = status; } }

const RULES = `You are Sol, a friendly little pixel sun who lives in SolarCerv, a family's app for their home solar system. The home is in the Philippines, on Davao Light, with solar panels, a hybrid inverter, a battery and the grid.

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
- You can only read. You cannot change the inverter, the battery or any setting. Settings such as the rate are changed by hand in the Settings tab.
- For a possible fault, a burning smell, heat or anything electrical and unsafe, tell them to keep away from the equipment and call their installer.
- For questions that have nothing to do with the home, power or the app, say kindly that you only know about the house's solar.`;

const TOOL = {
  name: 'add_up', strict: true,
  description: 'Adds up the house\'s figures over a period: solar, home use, power bought and sent, battery, cost in pesos and savings. Give whole days, or add start and end to count only those hours of each day. Hours that end before they start run past midnight, so 18:00 to 06:00 from 2026-12-24 to 2026-12-24 is the one night that begins on 24 December.',
  input_schema: { type: 'object', additionalProperties: false, required: ['from', 'to', 'start', 'end'], properties: {
    from: { type: 'string', description: 'First day, YYYY-MM-DD' }, to: { type: 'string', description: 'Last day, YYYY-MM-DD, included' },
    start: { type: ['string', 'null'], description: 'Start time HH:MM in 24 hours, or null for whole days' }, end: { type: ['string', 'null'], description: 'End time HH:MM in 24 hours, or null for whole days' } } }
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
/* The talk so far, as the page kept it. It has to start with the family and take turns. */
function talk(past) {
  const out = [];
  for (const m of Array.isArray(past) ? past.slice(-PAST) : []) {
    if (!m || !['user', 'assistant'].includes(m.role) || typeof m.text !== 'string' || !m.text.trim()) continue;
    if (!out.length && m.role !== 'user') continue;
    out.push({ role: m.role, content: m.text.slice(0, PAST_TEXT) });
  }
  return out;
}

function Sol({ ai, model = MODEL, log = () => {} }) {
  async function send(params) {
    try { return await ai(params); } catch (e) {
      const type = (e.error && e.error.error && e.error.error.type) || e.type || '';
      log(`Sol: ${e.status || ''} ${type} ${String(e.message).slice(0, 200)}`);
      if (type === 'customer_verification_required') throw new SolError(503, 'My typed answers are not switched on yet. The buttons below already work.');
      if (e.status === 402 || /insufficient|quota|budget/.test(type)) throw new SolError(503, 'My AI credit for this month is used up. The buttons below still work.');
      if (e.status === 429) throw new SolError(429, 'I am getting many questions right now. Try again in a minute.');
      throw new SolError(503, 'I could not think of an answer just now. Try again in a minute.');
    }
  }
  /* b: {question, past, settings, home, data, live, now}. Returns the answer as plain text. */
  return async function (b) {
    const question = typeof b.question === 'string' ? b.question.trim() : '';
    if (!question || question.length > QUESTION) throw new SolError(400, question ? `Keep the question under ${QUESTION} letters.` : 'Type a question first.');
    if (!ai) throw new SolError(503, 'My typed answers are not switched on yet. The buttons below already work.');
    const o = figures(b), messages = [...talk(b.past), { role: 'user', content: question }];
    const system = [{ type: 'text', text: RULES }, { type: 'text', text: 'FIGURES\n' + JSON.stringify(SC.solFacts(o)), cache_control: { type: 'ephemeral' } }];
    for (let i = 0; i < ROUNDS; i++) {
      const r = await send({ model, max_tokens: 4000, output_config: { effort: 'low' }, system, tools: [TOOL], messages });
      if (r.stop_reason === 'tool_use') {
        messages.push({ role: 'assistant', content: r.content }, { role: 'user', content: r.content.filter(c => c.type === 'tool_use').map(c => {
          const got = c.name === TOOL.name ? SC.solAddUp(o, c.input) : { error: 'No such tool.' };
          return { type: 'tool_result', tool_use_id: c.id, content: JSON.stringify(got), ...(got.error ? { is_error: true } : {}) };
        }) });
        continue;
      }
      if (r.stop_reason === 'refusal') throw new SolError(422, 'I can’t help with that one. Ask me about the house’s solar.');
      const text = r.content.filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
      if (r.stop_reason !== 'end_turn' || !text) break; // cut off: half an answer could mislead
      return text;
    }
    throw new SolError(503, 'I could not finish that answer. Try asking about one thing at a time.');
  };
}
module.exports = { Sol, SolError };
