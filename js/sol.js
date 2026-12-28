/* The chat with Sol: a button in the corner that opens a panel. What is said stays in this page and is gone when it closes. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const { h } = SC;
  const LONGEST = 500, KEPT = 8;

  /* ctx: {ask({question, past, settings}) -> {answer}, figures()} */
  SC.Sol = function (ctx) {
    const small = SC.Sprite(), face = SC.Sprite('big'), log = h('div', { class: 'sol-log', role: 'log', 'aria-label': 'Chat with Sol', tabindex: 0 }), said = [];
    const input = h('input', { type: 'text', maxlength: LONGEST, placeholder: 'Ask about your solar', 'aria-label': 'Your question', autocomplete: 'off', enterkeyhint: 'send' });
    const go = h('button', { class: 'primary', type: 'submit' }, 'Ask'), sub = h('p', { class: 'muted' });
    const chips = h('div', { class: 'sol-chips', role: 'group', 'aria-label': 'Common questions' }, SC.SOL_ASK.map(([id, q]) => h('button', { type: 'button', onclick: () => quick(id, q) }, q)));
    const panel = h('dialog', { class: 'sol', 'aria-label': 'Sol' },
      h('div', { class: 'sol-head' }, face.el, h('div', {}, h('h2', {}, 'Sol'), sub), h('button', { type: 'button', class: 'sol-close', 'aria-label': 'Close the chat', onclick: () => panel.close() }, '✕')),
      log, chips, h('form', { class: 'sol-form', onsubmit: e => { e.preventDefault(); typed(); } }, input, go),
      h('p', { class: 'muted sol-fine' }, 'Buttons are answered on this device. Typed questions go to Google’s AI with your solar figures, and Google may read and use them, so type nothing private. It can be wrong: check the screens.'));
    const button = h('button', { class: 'sol-button', type: 'button', hidden: true, 'aria-label': 'Ask Sol about your solar', onclick: open }, small.el);

    /* Nightcap from 6 PM to 6 AM, Manila time. */
    const rest = () => { const m = SC.manila(Date.now()).min; return m >= 1080 || m < 360 ? 'sleep' : 'idle'; };
    let calm, busy = false;
    function mood(m, ms) { clearTimeout(calm); face.mood(m); if (ms) calm = setTimeout(() => face.mood('idle'), ms); }

    /* Plain text only: lines that start with "- " become a list, nothing is ever read as HTML. */
    function words(text) {
      const out = []; let list = null;
      for (const line of text.replace(/\*\*/g, '').split('\n').map(l => l.trim())) {
        if (!line) { list = null; continue; }
        if (/^[-•] /.test(line)) { if (!list) out.push(list = h('ul', {})); list.append(h('li', {}, line.slice(2))); } else { list = null; out.push(h('p', {}, line)); }
      }
      return out;
    }
    function bubble(who, ...inside) {
      const b = h('div', { class: 'sol-msg ' + who }, ...inside);
      log.append(b);
      log.scrollTop = who === 'me' ? log.scrollHeight : Math.max(0, b.offsetTop - log.offsetTop - 60); // a long answer is read from its start
      return b;
    }
    const keep = (role, text) => { said.push({ role, text: text.slice(0, 1500) }); };
    function reply(q, text, own) { bubble('him', words(text)); if (!own) { keep('user', q); keep('assistant', text); } mood('talk', Math.min(4000, 900 + text.length * 14)); }

    function quick(id, q) {
      if (busy) return;
      bubble('me', q);
      let text;
      try { text = SC.solAnswer(id, ctx.figures()); } catch (e) { console.error(e); text = 'I could not work that out.'; }
      reply(q, text, id === 'payback'); // it names what the system cost, which is not for the AI
    }
    async function typed() {
      const q = input.value.trim();
      if (!q || busy) return;
      input.value = ''; busy = go.disabled = true; chips.inert = true;
      bubble('me', q); const wait = bubble('him wait', h('p', {}, 'Thinking…')); mood('think');
      try {
        const { rate, credit, low, capacity, cost, bill } = ctx.figures();
        const r = await ctx.ask({ question: q, past: said.slice(-KEPT), settings: { rate, credit, low, capacity, cost, bill } });
        wait.remove(); reply(q, r.answer);
      } catch (e) {
        wait.remove(); bubble('him bad', h('p', {}, e instanceof TypeError || e instanceof SyntaxError ? 'I can’t reach the internet right now. The buttons still work.' : e.message));
        if (!input.value) input.value = q; // so it does not have to be typed again
        mood('oops', 5000);
      }
      busy = go.disabled = false; chips.inert = false;
      if (matchMedia('(pointer: fine)').matches) input.focus();
    }

    const phone = matchMedia('(max-width: 720px), (max-height: 460px)');
    function open() {
      if (panel.open) return panel.close();
      if (!log.childElementCount) bubble('him', h('p', {}, 'Hi, I’m Sol! Tap a question, or type your own.'));
      sub.textContent = 'Your solar helper'; face.mood('idle');
      if (phone.matches) panel.showModal(); else panel.show();
      fit(); mood('talk', 1200); button.setAttribute('aria-expanded', 'true');
      if (matchMedia('(pointer: fine)').matches) input.focus(); else panel.focus(); // no keyboard over the buttons on a phone
    }
    panel.tabIndex = -1;
    panel.addEventListener('close', () => { button.setAttribute('aria-expanded', 'false'); button.focus({ preventScroll: true }); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel.open && !document.querySelector('dialog:modal:not(.sol)')) { e.preventDefault(); panel.close(); } });
    phone.addEventListener('change', () => { if (panel.open) panel.close(); });
    /* An iPhone keyboard covers the page instead of shrinking it, so the panel follows the part that can be seen. */
    const see = root.visualViewport;
    function fit() { if (see && panel.open && phone.matches) { panel.style.height = see.height + 'px'; panel.style.top = see.offsetTop + 'px'; } else { panel.style.height = panel.style.top = ''; } }
    if (see) { see.addEventListener('resize', fit); see.addEventListener('scroll', fit); }

    function show(yes) { button.hidden = !yes; document.body.classList.toggle('has-sol', yes); small.mood(rest()); if (!yes && panel.open) panel.close(); if (!yes) { said.length = 0; log.replaceChildren(); } }
    return { button, panel, show };
  };
})(globalThis);
