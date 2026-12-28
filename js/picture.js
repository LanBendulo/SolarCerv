/* The power flow picture. Our own drawings, made from simple boxes seen from above at an angle. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const { s } = SC;

  /* ---------- drawing in 3D: x runs right-down, y runs left-down, z up ---------- */
  const at = (cx, cy) => (x, y, z) => [cx + (x - y) * 0.866, cy + (x + y) * 0.5 - z];
  const path = pts => pts.length && 'M' + pts.map(p => p.map(n => n.toFixed(1)).join(',')).join('L') + 'Z';
  const face = (g, cls, ...pts) => { const el = s('path', { d: path(pts) || null, class: cls }); g.append(el); return el; };
  function box(g, P, x, y, z, w, d, ht, tone) {
    face(g, 'a-left' + (tone || ''), P(x, y + d, z), P(x + w, y + d, z), P(x + w, y + d, z + ht), P(x, y + d, z + ht));
    face(g, 'a-right' + (tone || ''), P(x + w, y + d, z), P(x + w, y, z), P(x + w, y, z + ht), P(x + w, y + d, z + ht));
    face(g, 'a-top' + (tone || ''), P(x, y, z + ht), P(x + w, y, z + ht), P(x + w, y + d, z + ht), P(x, y + d, z + ht));
  }

  function solar(cx, cy) {
    const g = s('g', {}), P = at(cx, cy);
    box(g, P, -9, -9, -27, 18, 18, 3);
    box(g, P, -2, -2, -24, 4, 4, 26, ' dark');
    const W = 64, D = 46, Q = (u, v) => P(u - W / 2, v - D / 2, 20 - v * 0.42); // tilted towards the viewer
    const low = p => [p[0], p[1] + 3];
    face(g, 'a-left dark', Q(0, D), Q(W, D), low(Q(W, D)), low(Q(0, D)));
    face(g, 'a-right dark', Q(W, D), Q(W, 0), low(Q(W, 0)), low(Q(W, D)));
    face(g, 'a-frame', Q(0, 0), Q(W, 0), Q(W, D), Q(0, D));
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
      const u = 1.6 + i * 15.4, v = 1.6 + j * 14.5;
      face(g, 'a-cell', Q(u, v), Q(u + 14, v), Q(u + 14, v + 13), Q(u, v + 13));
    }
    return g;
  }

  function home(cx, cy) {
    const g = s('g', {}), P = at(cx, cy), x = -24, y = -18, w = 48, d = 36, z = 0, ht = 25, up = 19;
    box(g, P, -31, -25, -4, 62, 50, 4);
    box(g, P, x, y, z, w, d, ht);
    face(g, 'a-right', P(x + w, y + d, z + ht), P(x + w, y + d / 2, z + ht + up), P(x + w, y, z + ht)); // gable
    const quad = (fx, a, b, z0, z1, cls) => fx === 'left'
      ? face(g, cls, P(a, y + d, z0), P(b, y + d, z0), P(b, y + d, z1), P(a, y + d, z1))
      : face(g, cls, P(x + w, a, z0), P(x + w, b, z0), P(x + w, b, z1), P(x + w, a, z1));
    quad('left', -17, -8, 8, 18, 'a-glass'); quad('left', 7, 16, 8, 18, 'a-glass');
    quad('right', 5, -4, 0, 17, 'a-door'); quad('right', -8, -14, 8, 17, 'a-glass');
    const o = 4, e = z + ht - 3.5, r = z + ht + up + 1; // roof hangs over the walls a little
    face(g, 'a-roof', P(x - o, y + d + o, e), P(x + w + o, y + d + o, e), P(x + w + o, y + d / 2, r), P(x - o, y + d / 2, r));
    return g;
  }

  function battery(cx, cy) {
    const g = s('g', {}), P = at(cx, cy), a = -19, w = 38, H = 48;
    box(g, P, -24, -24, -4, 48, 48, 4);
    box(g, P, a, a, 0, w, w, H);
    const left = face(g, 'a-fill l'), right = face(g, 'a-fill r');
    for (const z of [12, 24, 36]) g.append(s('path', { class: 'a-seam', d: 'M' + [P(a, a + w, z), P(a + w, a + w, z), P(a + w, a, z)].map(p => p.join(',')).join('L') }));
    box(g, P, a, a, H, w, w, 4, ' dark');
    g.level = pct => { // fill rises from the bottom
      const z = H * Math.max(0, Math.min(100, pct || 0)) / 100;
      left.setAttribute('d', path([P(a, a + w, 0), P(a + w, a + w, 0), P(a + w, a + w, z), P(a, a + w, z)]));
      right.setAttribute('d', path([P(a + w, a + w, 0), P(a + w, a, 0), P(a + w, a, z), P(a + w, a + w, z)]));
    };
    g.level(0);
    return g;
  }

  function pylon(cx, cy) {
    const g = s('g', {}), P = at(cx, cy);
    box(g, P, -24, -24, -4, 48, 48, 4);
    const X = (x, y) => `${cx + x},${cy - y}`, half = y => 15 - y * 0.155; // legs lean in as they rise
    let d = '';
    for (const k of [-1, 1]) d += `M${X(k * 15, 0)}L${X(k * half(72), 72)}`;
    const rungs = [0, 16, 30, 42, 52, 60, 66, 72];
    rungs.forEach((y, i) => {
      if (i) d += `M${X(-half(y), y)}L${X(half(y), y)}`;
      const n = rungs[i + 1];
      if (n) d += `M${X(-half(y), y)}L${X(half(n), n)}M${X(half(y), y)}L${X(-half(n), n)}`;
    });
    d += `M${X(-half(72), 72)}L${X(0, 82)}L${X(half(72), 72)}`;
    for (const [y, r] of [[46, 27], [62, 21]]) for (const k of [-1, 1]) d += `M${X(k * half(y), y + 6)}L${X(k * r, y)}L${X(k * half(y), y)}M${X(k * r, y)}v6`;
    g.append(s('path', { d, class: 'a-wire' }));
    for (const [y, r] of [[46, 27], [62, 21]]) for (const k of [-1, 1]) g.append(s('circle', { cx: cx + k * r, cy: cy - y + 7, r: 2, class: 'a-knob' }));
    return g;
  }

  /* ---------- lines, each drawn in the direction the power moves ---------- */
  const LINES = [
    { id: 'solarHome', from: '--solar', d: 'M180,106V139', arrow: [180, 143, 90], text: [189, 128, 'start'] },
    { id: 'solarBattery', from: '--solar', d: 'M128,72H62Q50,72 50,84V221', arrow: [50, 225, 90], text: [59, 150, 'start'] },
    { id: 'solarGrid', from: '--solar', d: 'M232,72H298Q310,72 310,84V208', arrow: [310, 212, 90], text: [301, 150, 'end'] },
    { id: 'batteryHome', from: '--battery', d: 'M98,306H154Q166,306 166,294V257', arrow: [166, 253, -90], text: [128, 298, 'middle'] },
    { id: 'gridHome', from: '--gridc', d: 'M264,306H206Q194,306 194,294V257', arrow: [194, 253, -90], text: [232, 298, 'middle'] },
    { id: 'gridBattery', from: '--gridc', d: 'M264,328H102', arrow: [98, 328, 180], text: [180, 345, 'middle'] }
  ];
  const NAMES = { solarHome: 'solar to home', solarBattery: 'solar to battery', solarGrid: 'solar to grid', batteryHome: 'battery to home', gridHome: 'grid to home', gridBattery: 'grid to battery' };

  SC.Picture = function () {
    const svg = s('svg', { viewBox: '0 0 360 392', class: 'flow', role: 'img' });
    const lines = {}, nodes = {};
    for (const l of LINES) {
      const g = s('g', { class: 'fl', style: `--c:var(${l.from})` });
      g.append(s('path', { d: l.d, class: 'fl-base' }), s('path', { d: l.d, class: 'fl-pulse', pathLength: 100 }),
        s('path', { d: 'M-6,-6L4,0L-6,6Z', class: 'fl-arrow', transform: `translate(${l.arrow[0]},${l.arrow[1]}) rotate(${l.arrow[2]})` }));
      const t = s('text', { x: l.text[0], y: l.text[1], 'text-anchor': l.text[2], class: 'fl-text' });
      g.append(t); svg.append(g);
      lines[l.id] = { g, t };
    }
    const bat = battery(50, 306);
    svg.append(solar(180, 62), home(180, 210), bat, pylon(310, 306));
    const node = (id, name, x, y, anchor) => {
      const v = s('text', { x, y: y + 20, 'text-anchor': anchor, class: 'fn-value' });
      const sub = s('text', { x, y: y + 37, 'text-anchor': anchor, class: 'fn-sub' });
      svg.append(s('text', { x, y, 'text-anchor': anchor, class: 'fn-name' }, name), v, sub);
      nodes[id] = { v, sub };
    };
    node('solar', 'Solar', 238, 18, 'start');
    node('home', 'Home', 233, 190, 'start');
    node('battery', 'Battery', 50, 349, 'middle');
    node('grid', 'Grid', 310, 349, 'middle');

    const put = (el, [n, unit]) => el.replaceChildren(s('tspan', {}, n), ...(unit ? [s('tspan', { class: 'unit', dx: 3 }, unit)] : []));
    /* o: {kw, lines, soc, moving}. moving=false draws everything still and grey, so old figures never look live. */
    function update(o) {
      const kw = o.kw || {}, soc = o.soc, said = [];
      svg.classList.toggle('still', !o.moving);
      const show = (id, v, sub) => { put(nodes[id].v, SC.power(v)); nodes[id].sub.textContent = sub || ''; if (v != null) said.push(`${id} ${SC.power(v).join(' ')}${sub ? ' ' + sub : ''}`); };
      const two = (a, b, up, down) => (a == null && b == null ? [null, ''] : (a || 0) >= SC.IDLE ? [a, up] : (b || 0) >= SC.IDLE ? [b, down] : [Math.max(a || 0, b || 0), 'Idle']);
      const quiet = v => (v != null && v < SC.IDLE ? 'Idle' : '');
      show('solar', kw.pv, quiet(kw.pv)); show('home', kw.load, quiet(kw.load));
      const b = two(kw.chg, kw.dis, 'charging', 'powering'), g = two(kw.buy, kw.feed, 'buying', 'sending');
      show('grid', g[0], g[1]);
      const p = SC.power(b[0]);
      put(nodes.battery.v, soc == null ? ['—', ''] : [String(Math.round(soc)), '%']);
      nodes.battery.sub.textContent = b[0] == null ? '' : b[1] === 'Idle' ? 'Idle' : `${p.join(' ')} ${b[1] === 'charging' ? 'in' : 'out'}`;
      if (soc != null) said.push(`battery ${Math.round(soc)}% ${b[1]} ${b[0] == null ? '' : p.join(' ')}`);
      bat.level(soc);
      for (const l of LINES) {
        const v = o.lines ? o.lines[l.id] : null, active = !!o.moving && v != null && v >= SC.IDLE, el = lines[l.id];
        el.g.classList.toggle('on', active);
        el.t.textContent = active ? SC.power(v).join(' ') : '';
        if (active) { el.g.style.setProperty('--t', SC.pulse(v) + 's'); said.push(`${NAMES[l.id]} about ${SC.power(v).join(' ')}`); }
      }
      svg.setAttribute('aria-label', said.length ? `Power flow: ${said.join(', ')}` : 'Power flow: no figures');
    }
    return { el: svg, update };
  };
})(globalThis);
