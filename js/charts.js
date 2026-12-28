/* Small SVG charts. Series colours come from CSS variables so light/dark just works. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const NS = 'http://www.w3.org/2000/svg';

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style') el.style.cssText = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }
  function s(tag, attrs, text) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
    if (text != null) el.textContent = text;
    return el;
  }

  function fmt(n, digits) {
    if (n == null) return '—';
    const a = Math.abs(n), d = digits != null ? digits : a >= 1000 ? 0 : 1;
    return n.toLocaleString('en-US', { minimumFractionDigits: a >= 1000 ? 0 : Math.min(d, 1), maximumFractionDigits: d });
  }

  function ticks(max, count) {
    if (!(max > 0)) max = 1;
    const raw = max / (count || 4), p = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(x => x >= raw - 1e-12);
    const out = [];
    for (let i = 0; i * step < max + step * 0.999; i++) out.push(+(i * step).toFixed(6));
    return out;
  }
  const tickText = (v, all) => (all[all.length - 1] >= 10000 && v ? +(v / 1000).toFixed(1) + 'K' : v.toLocaleString('en-US'));

  /* ---------- tooltip ---------- */
  let tip;
  function showTip(x, y, title, rows, note) {
    if (!tip) document.body.append(tip = h('div', { class: 'tip', role: 'status' }));
    tip.replaceChildren(
      h('div', { class: 'tip-title' }, title),
      ...rows.map(r => h('div', { class: 'tip-row' + (r.total ? ' tip-total' : '') },
        h('i', { style: r.color ? `background:var(${r.color})` : 'background:none' }), h('b', {}, r.value), h('span', {}, r.name))),
      note ? h('div', { class: 'tip-note' }, note) : '');
    tip.style.display = 'block';
    const b = tip.getBoundingClientRect();
    tip.style.left = Math.max(8, x + 16 + b.width > innerWidth - 8 ? x - b.width - 16 : x + 16) + 'px';
    tip.style.top = Math.max(8, Math.min(y - b.height / 2, innerHeight - b.height - 8)) + 'px';
  }
  const hideTip = () => { if (tip) tip.style.display = 'none'; };

  /* ---------- shared frame ---------- */
  function frame(el, o) {
    const W = Math.max(el.clientWidth, 260), H = o.height || 240;
    const t = o.ticks, left = Math.max(Math.max(...t.map(v => tickText(v, t).length)) * 7 + 14, o.left || 0);
    const box = { l: left, r: W - 8, t: 24, b: H - 26 };
    const svg = s('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, tabindex: 0, role: 'img', 'aria-label': o.label });
    const top = t[t.length - 1], y = v => box.b - v / top * (box.b - box.t);
    svg.append(s('text', { x: 0, y: 10, class: 'axis' }, o.unit));
    for (const v of t) {
      svg.append(s('line', { x1: box.l, x2: box.r, y1: y(v), y2: y(v), class: v ? 'grid' : 'base' }));
      svg.append(s('text', { x: box.l - 8, y: y(v) + 4, class: 'axis num', 'text-anchor': 'end' }, tickText(v, t)));
    }
    el.replaceChildren(svg);
    return { svg, box, y, W, H };
  }

  function interact(svg, n, at, show, pick) {
    let cur = -1;
    const go = (i, ev) => {
      cur = i;
      const r = svg.getBoundingClientRect();
      show(i, ev ? ev.clientX : r.left + at(i), ev ? ev.clientY : r.top + r.height / 2);
    };
    const off = () => { cur = -1; show(-1); hideTip(); };
    const near = ev => {
      const x = ev.clientX - svg.getBoundingClientRect().left;
      let best = 0;
      for (let i = 1; i < n; i++) if (Math.abs(at(i) - x) < Math.abs(at(best) - x)) best = i;
      go(best, ev);
    };
    svg.addEventListener('pointermove', near);
    svg.addEventListener('pointerdown', near);
    svg.addEventListener('pointerleave', ev => { if (ev.pointerType !== 'touch') off(); }); // a tap keeps its values on screen
    document.addEventListener('pointerdown', function away(ev) { if (!svg.isConnected) document.removeEventListener('pointerdown', away); else if (cur >= 0 && !svg.contains(ev.target)) off(); });
    svg.addEventListener('blur', off);
    svg.addEventListener('click', () => { if (pick && cur >= 0) { const i = cur; hideTip(); pick(i); } });
    svg.addEventListener('keydown', ev => {
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
        ev.preventDefault();
        go(cur < 0 ? 0 : Math.max(0, Math.min(n - 1, cur + (ev.key === 'ArrowRight' ? 1 : -1))));
      } else if (ev.key === 'Enter' && pick && cur >= 0) { const i = cur; hideTip(); pick(i); }
      else if (ev.key === 'Escape') off();
    });
  }

  function roundedTop(x, y, w, ht) {
    const r = Math.min(4, w / 2, ht);
    return `M${x},${y + ht}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + ht}Z`;
  }

  /* o: {buckets:[{label, name, vals|null}], series:[{name,color}], unit, label, onPick, format, totalName} */
  function bars(el, o) {
    const totals = o.buckets.map(b => (b.vals ? b.vals.reduce((a, v) => a + (v || 0), 0) : 0));
    const f = frame(el, { ticks: ticks(Math.max(...totals)), unit: o.unit, label: o.label, height: o.height });
    const { svg, box, y } = f, n = o.buckets.length, slot = (box.r - box.l) / n;
    const w = Math.max(2, Math.min(24, slot - Math.max(2, slot * 0.3)));
    const cx = i => box.l + slot * (i + 0.5);
    const format = o.format || (v => fmt(v) + ' ' + o.unit);
    if (o.chosen >= 0) svg.append(s('rect', { class: 'wash', x: box.l + slot * o.chosen, y: box.t, width: slot, height: box.b - box.t, rx: 6 }));
    const wash = s('rect', { class: 'wash', y: box.t, height: box.b - box.t, width: slot, visibility: 'hidden' });
    svg.append(wash);
    o.buckets.forEach((b, i) => {
      if (!b.vals) return;
      let base = box.b;
      const last = b.vals.reduce((a, v, j) => (v > 0 ? j : a), -1);
      b.vals.forEach((v, j) => {
        if (!(v > 0)) return;
        const full = box.b - y(v), gap = base < box.b && full > 3 ? 2 : 0, ht = Math.max(full - gap, 0.5);
        const top = base - full;
        svg.append(s('path', { d: j === last ? roundedTop(cx(i) - w / 2, top, w, ht) : `M${cx(i) - w / 2},${top}h${w}v${ht}h${-w}Z`, style: `fill:var(${o.series[j].color})` }));
        base = top;
      });
    });
    xLabels(f, o.buckets.map(b => b.label), cx);
    interact(svg, n, cx, (i, px, py) => {
      wash.setAttribute('visibility', i < 0 ? 'hidden' : 'visible');
      if (i < 0) return;
      wash.setAttribute('x', box.l + slot * i);
      const b = o.buckets[i];
      if (!b.vals) return showTip(px, py, b.name, [], 'No data imported');
      const rows = o.series.map((x, j) => ({ name: x.name, color: x.color, value: format(b.vals[j] || 0) })).reverse();
      if (o.series.length > 1) rows.push({ name: o.totalName || 'total', value: format(totals[i]), total: true });
      showTip(px, py, b.name, rows, o.onPick ? 'Tap to open' : null);
    }, o.onPick && (i => o.buckets[i].vals && o.onPick(o.buckets[i])));
    if (o.onPick) svg.classList.add('pickable');
  }

  /* o: {xs:[{label,name}], pos:[0..1], series:[{name,color,vals,area}], unit, label, max, xTicks} */
  function lines(el, o) {
    const all = o.series.flatMap(x => x.vals).filter(v => v != null);
    const f = frame(el, { ticks: o.max ? [0, 1, 2, 3, 4].map(i => o.max * i / 4) : ticks(Math.max(0, ...all)), unit: o.unit, label: o.label, height: o.height, left: o.left });
    const { svg, box, y } = f, n = o.xs.length;
    const px = i => (o.pos ? box.l + o.pos[i] * (box.r - box.l) : box.l + (box.r - box.l) * (i + 0.5) / n);
    for (const x of o.series) {
      let run = [];
      const flush = () => {
        if (run.length) {
          const d = 'M' + run.map(i => `${px(i).toFixed(1)},${y(x.vals[i]).toFixed(1)}`).join('L');
          if (x.area && run.length > 1) svg.append(s('path', { d: `${d}L${px(run[run.length - 1])},${box.b}L${px(run[0])},${box.b}Z`, style: `fill:var(${x.color});opacity:.1` }));
          if (run.length > 1) svg.append(s('path', { d, class: 'line', style: `stroke:var(${x.color})` }));
          else svg.append(s('circle', { cx: px(run[0]), cy: y(x.vals[run[0]]), r: 4, class: 'dot', style: `fill:var(${x.color})` }));
        }
        run = [];
      };
      x.vals.forEach((v, i) => (v == null ? flush() : run.push(i)));
      flush();
    }
    if (o.xTicks) for (const t of o.xTicks) svg.append(s('text', { x: box.l + t.at * (box.r - box.l), y: f.H - 8, class: 'axis num', 'text-anchor': t.at === 0 ? 'start' : t.at === 1 ? 'end' : 'middle' }, t.label));
    else xLabels(f, o.xs.map(x => x.label), px);
    if (o.mark) {
      svg.append(s('line', { x1: box.l, x2: box.r, y1: y(o.mark.at), y2: y(o.mark.at), class: 'mark' }));
      svg.append(s('text', { x: box.r, y: y(o.mark.at) + (box.b - y(o.mark.at) > 16 ? 13 : -5), class: 'axis', 'text-anchor': 'end' }, o.mark.text));
    }
    const cross = s('line', { y1: box.t, y2: box.b, class: 'cross', visibility: 'hidden' });
    const dots = o.series.map(x => s('circle', { r: 4, class: 'dot', style: `fill:var(${x.color})`, visibility: 'hidden' }));
    svg.append(cross, ...dots);
    interact(svg, n, px, (i, mx, my) => {
      cross.setAttribute('visibility', i < 0 ? 'hidden' : 'visible');
      dots.forEach((d, j) => {
        const v = i < 0 ? null : o.series[j].vals[i];
        d.setAttribute('visibility', v == null ? 'hidden' : 'visible');
        if (v != null) { d.setAttribute('cx', px(i)); d.setAttribute('cy', y(v)); }
      });
      if (i < 0) return;
      cross.setAttribute('x1', px(i)); cross.setAttribute('x2', px(i));
      const have = o.series.filter(x => x.vals[i] != null);
      showTip(mx, my, o.xs[i].name, have.map(x => ({ name: x.name, color: x.color, value: o.format ? o.format(x.vals[i]) : fmt(x.vals[i], o.digits) + (o.unit === '%' ? '%' : ' ' + o.unit) })).concat(o.also ? o.also(i) : []), have.length ? null : o.none || 'No data imported');
    });
  }

  function xLabels(f, labels, cx) {
    const n = labels.length, slot = n > 1 ? cx(1) - cx(0) : f.W;
    const every = Math.max(1, Math.ceil((Math.max(...labels.map(l => l.length)) * 7 + 10) / slot));
    labels.forEach((l, i) => { if (i % every === 0) f.svg.append(s('text', { x: cx(i), y: f.H - 8, class: 'axis num', 'text-anchor': 'middle' }, l)); });
  }

  /* One whole split into parts: tall bar with shares printed where they fit. */
  function splitBar(el, parts) {
    const total = parts.reduce((a, p) => a + p.value, 0);
    if (!(total > 0)) { el.replaceChildren(h('p', { class: 'muted' }, 'Nothing recorded in this period.')); return; }
    const pct = p => { const v = p.value / total * 100; return v > 0 && v < 1 ? '<1%' : Math.round(v) + '%'; };
    const W = el.clientWidth || 300;
    const say = p => `${p.name}: ${fmt(p.value)} kWh, ${pct(p)}`;
    el.replaceChildren(
      h('div', { class: 'split', role: 'img', 'aria-label': parts.map(say).join('; ') },
        parts.filter(p => p.value > 0).map(p => h('div', {
          style: `flex:${p.value} 1 0;background:var(${p.color});color:var(${p.ink || '--on-fill'})`,
          onpointermove: e => showTip(e.clientX, e.clientY, p.name, [{ name: pct(p), color: p.color, value: fmt(p.value) + ' kWh' }]),
          onpointerleave: hideTip
        }, p.value / total * W > 44 ? pct(p) : ''))),
      h('ul', { class: 'parts' }, parts.map(p => h('li', {}, h('i', { style: `background:var(${p.color})` }), h('span', {}, p.name), h('b', {}, fmt(p.value) + ' kWh')))));
  }

  Object.assign(SC, { h, s, fmt, ticks, bars, lines, splitBar, hideTip, showTip, interact });
  if (typeof module !== 'undefined') module.exports = SC;
})(globalThis);
