/* Sol, a small pixel sun. Our own drawing: every square is worked out or typed in here, with no picture files.
   Moods: idle (blinks), think, talk, sleep (night) and oops. The movement is in css/style.css. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const SIZE = 32, MID = 15.5, INK = '#6b2f0a', COLORS = { k: INK, y: '#ffc928', l: '#ffe883', o: '#f59a12', r: '#ff9f1c', e: '#3b1a06', w: '#fff', c: '#ff8468', m: '#a8321e', b: '#4f7fe0', d: '#3a5fb8', z: '#7aa5f5', n: '#22386f' };

  /* Squares of the round body: a dark edge, light from the top left, shade at the bottom right. */
  function body() {
    const out = [], R = 10.1;
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const dx = x - MID, dy = y - MID, r = Math.hypot(dx, dy);
      if (r > R) continue;
      const lit = Math.hypot(dx + 2, dy + 2);
      out.push([x, y, r > R - 1.1 ? 'k' : lit > 9 ? 'o' : lit < 6 && dx + dy < -7 ? 'l' : 'y']);
    }
    return out;
  }
  /* Eight rays. Straight and slanted ones take turns being long, so two pictures make it turn. */
  function rays(long) {
    const out = [], far = long ? 4 : 2, slant = long ? 1 : 3;
    for (let i = 0; i < far; i++) for (const a of [15, 16]) out.push([a, 3 - i, 'r'], [a, 28 + i, 'r'], [3 - i, a, 'r'], [28 + i, a, 'r']);
    for (let i = 0; i < slant; i++) for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const x = sx < 0 ? 6 - i : 25 + i, y = sy < 0 ? 6 - i : 25 + i;
      out.push([x, y, 'r'], [x - sx, y, 'r']);
    }
    return out;
  }
  /* Small drawings as text: one letter per square, "." is empty. */
  const art = (x, y, ...rows) => rows.flatMap((row, j) => [...row].map((c, i) => [x + i, y + j, c]).filter(p => p[2] !== '.'));
  /* A dark line around a drawing, so its light parts also show on a light screen. */
  function edged(list) {
    const at = new Set(list.map(p => p[0] + ',' + p[1])), out = new Set();
    for (const [x, y] of list) for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!at.has(`${x + i},${y + j}`)) out.add(`${x + i},${y + j}`);
    return [...[...out].map(k => [...k.split(',').map(Number), 'n']), ...list];
  }
  const cheeks = art(9, 17, 'cc..........cc'), smile = art(13, 18, 'm....m', '.mmmm.');
  const eyes = art(11, 13, 'ew......ew', 'ee......ee', 'ee......ee');
  const LAYERS = {
    'ray-a': rays(true), 'ray-b': rays(false), body: [...body(), ...cheeks],
    'f-open': [...eyes, ...smile], 'f-blink': [...art(11, 14, 'ee......ee'), ...smile],
    'f-think': [...art(12, 12, 'ew......ew', 'ee......ee'), ...art(15, 19, 'mm')], dots: [...art(22, 2, 'zz', 'zz'), ...art(26, 2, 'zz', 'zz'), ...art(30, 2, 'zz', 'zz')],
    'f-talk': [...eyes, ...art(13, 17, 'mmmmmm', 'mccccm', '.mmmm.')],
    'f-sleep': [...art(10, 14, 'e..e....e..e', '.ee......ee.'), ...art(15, 18, 'mm', 'mm')],
    cap: edged(art(7, 1, '...........bb.....', '.........bbbbbb...', '.......bbbbbbbbb..', '.....bbbbbbddbbbb.', '....bbbbbdd..dbbb.', '...bbbbbbbb...dww.', '..bbbbbbbbbbb.wwww', '.wwwwwwwwwwwwwwwww', '.wwwwwwwwwwwwwwww.')),
    zed: art(28, 8, 'zzzz', '..z.', '.z..', 'zzzz'),
    'f-oops': [...art(11, 11, '.k......k.', 'k........k'), ...art(11, 14, 'ee......ee', 'ee......ee'), ...art(13, 19, '.mmmm.', 'm....m')]
  };
  /* One path per colour and layer: far fewer elements than one for each square. */
  function layer(name) {
    const by = {}, g = SC.s('g', { class: 'px ' + name });
    for (const [x, y, c] of LAYERS[name]) by[c] = (by[c] || '') + `M${x},${y}h1v1h-1z`;
    for (const c of Object.keys(by)) g.append(SC.s('path', { d: by[c], fill: COLORS[c] }));
    return g;
  }
  SC.Sprite = function (cls) {
    const el = SC.s('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, class: 'sol-sprite ' + (cls || ''), 'aria-hidden': 'true', 'shape-rendering': 'crispEdges' });
    for (const n of Object.keys(LAYERS)) el.append(layer(n));
    const mood = m => { if (el.dataset.mood !== m) el.dataset.mood = m; };
    mood('idle');
    return { el, mood };
  };
})(globalThis);
