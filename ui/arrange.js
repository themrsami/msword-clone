// Shapes on the page: their Format tab, several at once, groups, lining up, wrapping close, and drawing by hand.
import { D, el, PT, settle } from './model.js';
import { E, commit, setSel, getSel, plen } from './editor.js';
import { V, geo, openBox } from './layout.js';
import { SHAPES, addObject, draw } from './objects.js';
import { SHAPE_GROUPS } from './shapes.js';
import { gallery } from './gallery.js';
import { dialog, toast, colours, icon } from './ui.js';
import * as O from './ops.js';

let K; // the app's own helpers: pick, picked, big, small, group, col, themeCols, wraps…
export const setup = (k) => { K = k; };
const objs = () => D.doc.objs, node = (id) => E.root.querySelector(`[data-o="${CSS.escape(id)}"]`);
const floats = (o) => /front|behind|both/.test(o.wrap);

/* ---------- several at once ---------- */

export const many = new Set();
export function toggle(id) {
  if (!many.size && K.picked()) many.add(K.picked());
  if (many.has(id)) many.delete(id); else many.add(id);
  marks(); return many.size;
}
export function clear() { if (many.size) { many.clear(); marks(); } }
export const all = () => (many.size ? [...many] : K.picked() ? [K.picked()] : []).filter((i) => objs()[i] && node(i));
export function marks() {
  document.querySelectorAll('.pickbox').forEach((n) => n.remove());
  const b = E.body.parentNode.getBoundingClientRect(), z = V.zoom;
  if (many.size > 1) for (const id of many) { const n = node(id); if (!n) continue; const r = n.getBoundingClientRect(); document.getElementById('tblui').parentNode.append(el('i', { className: 'pickbox', style: `left:${(r.left - b.left) / z}px;top:${(r.top - b.top) / z}px;width:${r.width / z}px;height:${r.height / z}px` })); }
}
export function change(patch, only) {
  const l = all(); if (!l.length) return toast('Select a shape first.');
  for (const id of l) { const o = objs()[id]; if (only && !only(o)) continue; const p = typeof patch === 'function' ? patch(o) : patch; O.setObject(id, p, true); }
  commit(); K.after();
}
/** Moves chosen objects so an edge or centre lines up: with each other, or with the page when there is one. */
export function align(how) {
  const l = all(); if (!l.length) return toast('Select a shape first.');
  const z = V.zoom * PT, box = (id) => node(id).getBoundingClientRect(), rs = l.map(box);
  let t = { l: Math.min(...rs.map((r) => r.left)), r: Math.max(...rs.map((r) => r.right)), t: Math.min(...rs.map((r) => r.top)), b: Math.max(...rs.map((r) => r.bottom)) };
  if (l.length === 1) { const s = [...document.querySelectorAll('.sheet')].find((s) => { const q = s.getBoundingClientRect(); return rs[0].top < q.bottom && rs[0].bottom > q.top; })?.getBoundingClientRect(), g = geo(), k = V.zoom; if (!s) return; t = { l: s.left + g.ml * k, r: s.left + (g.ml + g.tw) * k, t: s.top + g.mt * k, b: s.top + (g.h - g.mb) * k }; }
  const move = (i, dx, dy) => { const o = objs()[l[i]]; O.setObject(l[i], { ...(floats(o) ? {} : { wrap: 'front' }), x: +((o.x || 0) + dx / z).toFixed(1), y: +((o.y || 0) + dy / z).toFixed(1) }, true); };
  if (how === 'dh' || how === 'dv') {
    if (l.length < 3) return toast('Select three or more to space them evenly.');
    const h = how === 'dh', a = h ? 'left' : 'top', s = h ? 'width' : 'height', idx = rs.map((_, i) => i).sort((p, q) => rs[p][a] - rs[q][a]), room = (h ? t.r - t.l : t.b - t.t) - rs.reduce((v, r) => v + r[s], 0), gap = room / (l.length - 1);
    let at = h ? t.l : t.t; for (const i of idx) { move(i, h ? at - rs[i].left : 0, h ? 0 : at - rs[i].top); at += rs[i][s] + gap; }
  } else rs.forEach((r, i) => move(i, how === 'l' ? t.l - r.left : how === 'r' ? t.r - r.right : how === 'c' ? (t.l + t.r - r.left - r.right) / 2 : 0, how === 't' ? t.t - r.top : how === 'b' ? t.b - r.bottom : how === 'm' ? (t.t + t.b - r.top - r.bottom) / 2 : 0));
  commit(); K.after(); marks();
}
const kidOf = (o, x, y) => { const { wrap, z, ...k } = o; return { ...k, wrap: 'front', x: +x.toFixed(2), y: +y.toFixed(2) }; };
const spin = (o) => { const a = ((o.rot || 0) * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)); return [o.w * c + o.h * s, o.w * s + o.h * c]; };
export function group() {
  const l = all(); if (l.length < 2) return toast('Hold Shift and click two or more objects first.');
  if (l.some((i) => /chart|diagram|kept/.test(objs()[i].kind))) return toast('Charts, SmartArt and embedded objects can’t join a group.');
  const z = V.zoom * PT, rs = l.map((i) => node(i).getBoundingClientRect()), x0 = Math.min(...rs.map((r) => r.left)), y0 = Math.min(...rs.map((r) => r.top)), w = (Math.max(...rs.map((r) => r.right)) - x0) / z, h = (Math.max(...rs.map((r) => r.bottom)) - y0) / z;
  const order = l.map((id, i) => ({ id, r: rs[i], o: objs()[id] })).sort((a, b) => (a.o.z || 0) - (b.o.z || 0));
  const kids = order.map(({ r, o }) => { const [bw, bh] = spin(o); return kidOf(o, (r.left - x0) / z + (bw - o.w) / 2, (r.top - y0) / z + (bh - o.h) / 2); });
  const p = node(l[0]).closest('p');
  for (const i of l) { const n = node(i), q = n.closest('p'); n.remove(); settle(q); }
  setSel({ p, o: 0 });
  const id = addObject({ kind: 'group', wrap: 'front', x: 0, y: 0, z: Math.max(...order.map((k) => k.o.z || 0)), w: +w.toFixed(1), h: +h.toFixed(1), data: { w: +w.toFixed(2), h: +h.toFixed(2), kids } });
  const r = O.insertObject(id).getBoundingClientRect(); O.setObject(id, { x: +((x0 - r.left) / z).toFixed(1), y: +((y0 - r.top) / z).toFixed(1) });
  clear(); K.pick(id);
}
export function ungroup() {
  const id = K.picked(), o = objs()[id]; if (o?.kind !== 'group') return toast('Select a group first.');
  const n = node(id), p = n.closest('p'), z = V.zoom * PT, sx = o.w / o.data.w, sy = o.h / o.data.h, r0 = n.getBoundingClientRect();
  n.remove(); settle(p); K.pick(null); setSel({ p, o: 0 });
  const made = o.data.kids.map((k, i) => {
    const q = { ...structuredClone(k), wrap: 'front', z: (o.z || 0) + i, w: +(k.w * sx).toFixed(2), h: +(k.h * sy).toFixed(2), x: 0, y: 0 }, nid = addObject(q), r = O.insertObject(nid).getBoundingClientRect(), [bw, bh] = spin(q);
    O.setObject(nid, { x: +((r0.left - r.left) / z + k.x * sx - (bw - q.w) / 2).toFixed(1), y: +((r0.top - r.top) / z + k.y * sy - (bh - q.h) / 2).toFixed(1) }, true); return nid;
  });
  commit(); made.forEach((i) => many.add(i)); marks(); K.after();
}

/* ---------- snapping while dragging ---------- */

/** Lines worth stopping at: the page's edges, margins and middle, and the other objects. */
export function snapper(skip) {
  if (K.settings().snap === false) return { at: (r) => [0, 0], end() {} };
  const xs = [], ys = [], g = geo(), k = V.zoom;
  for (const s of document.querySelectorAll('.sheet')) { const r = s.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) continue; xs.push(r.left + g.ml * k, r.left + (g.ml + g.tw) * k, r.left + r.width / 2, r.left, r.right); ys.push(r.top + g.mt * k, r.top + (g.h - g.mb) * k, r.top + r.height / 2); }
  for (const n of E.body.querySelectorAll('.obj')) if (!skip.includes(n.dataset.o)) { const r = n.getBoundingClientRect(); xs.push(r.left, r.right, r.left + r.width / 2); ys.push(r.top, r.bottom, r.top + r.height / 2); }
  const line = ['v', 'h'].map((c) => el('i', { className: `snapline ${c}`, hidden: true })); document.getElementById('tblui').parentNode.append(...line);
  const find = (l, marks) => { let best = null; for (const m of marks) for (const v of l) { const d = v - m; if (Math.abs(d) < 5 && (!best || Math.abs(d) < Math.abs(best[0]))) best = [d, v]; } return best; };
  return {
    at(r) {
      const b = E.body.parentNode.getBoundingClientRect(), x = find(xs, [r.left, r.right, (r.left + r.right) / 2]), y = find(ys, [r.top, r.bottom, (r.top + r.bottom) / 2]);
      const c = [...document.querySelectorAll('.sheet')].map((s) => s.getBoundingClientRect()).find((s) => r.top + r.height / 2 >= s.top && r.top + r.height / 2 <= s.bottom && r.left < s.right && r.right > s.left);
      if (c) { line[0].style.top = `${(c.top - b.top) / k}px`; line[0].style.height = `${c.height / k}px`; line[1].style.left = `${(c.left - b.left) / k}px`; line[1].style.width = `${c.width / k}px`; }
      line[0].hidden = !x || !c; line[1].hidden = !y || !c; if (x) line[0].style.left = `${(x[1] - b.left) / k}px`; if (y) line[1].style.top = `${(y[1] - b.top) / k}px`;
      return [x ? x[0] : 0, y ? y[0] : 0];
    }, end() { line.forEach((n) => n.remove()); },
  };
}

/* ---------- text that keeps to the outline ---------- */

/** The outline of a picture (from its clear parts) or a shape, as shares of its size. */
export async function outline(o) {
  const n = 28, c = el('canvas', { width: 120, height: 120 }), x = c.getContext('2d', { willReadFrequently: true });
  if (o.kind === 'image') { const i = new Image(); i.src = o.src; await i.decode(); x.drawImage(i, 0, 0, 120, 120); }
  else { const s = draw({ ...o, data: { ...o.data, blocks: null, text: '', stroke: '#000000', fill: o.data.fill || '#000000' } }), p = s.querySelector?.('path'); if (!p) return []; x.scale(120 / o.w, 120 / o.h); x.fill(new Path2D(p.getAttribute('d'))); }
  const px = x.getImageData(0, 0, 120, 120).data, L = [], R = [];
  for (let i = 0; i <= n; i++) { const y = Math.min(119, Math.round((i / n) * 119)); let a = -1, b = -1; for (let q = 0; q < 120; q++) if (px[(y * 120 + q) * 4 + 3] > 100) { if (a < 0) a = q; b = q; } if (a >= 0) { L.unshift([+(a / 119).toFixed(3), +(y / 119).toFixed(3)]); R.push([+(b / 119).toFixed(3), +(y / 119).toFixed(3)]); } }
  return R.length > 1 ? [...R, ...L] : [];
}
export async function tight() { const id = K.picked(), o = objs()[id]; const poly = await outline(o); if (!poly.length) return toast('This object has no outline to wrap to.'); O.setObject(id, { wrap: /left|right/.test(o.wrap) ? o.wrap : 'left', poly }); }
/** Handles on the wrap outline: drag to move one, double-click to take one away, click a midpoint to add one. */
export function editPoints() {
  const id = K.picked(), o = objs()[id]; if (!o) return; if (!(o.poly?.length > 2)) o.poly = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const host = el('div', { className: 'wrapedit' }), st = E.body.parentNode; let pts = o.poly.map((p) => [...p]);
  // Too many points are hard to hold, so keep every third of a traced outline.
  if (pts.length > 24) pts = pts.filter((_, i) => i % 3 === 0);
  const paint = () => {
    const n = node(id); if (!n) return stop(); const r = n.getBoundingClientRect(), b = st.getBoundingClientRect(), z = V.zoom; host.style.cssText = `left:${(r.left - b.left) / z}px;top:${(r.top - b.top) / z}px;width:${r.width / z}px;height:${r.height / z}px`;
    const t = document.createElement('template'); t.innerHTML = `<svg viewBox="0 0 1 1" preserveAspectRatio="none"><polygon points="${pts.map((p) => p.join(',')).join(' ')}" vector-effect="non-scaling-stroke"/></svg>`;
    host.replaceChildren(t.content.firstChild, ...pts.map((p, i) => { const h = el('b', { style: `left:${p[0] * 100}%;top:${p[1] * 100}%`, title: 'Drag to move, double-click to remove' }); h.onpointerdown = (e) => { e.preventDefault(); e.stopPropagation(); h.setPointerCapture(e.pointerId); h.onpointermove = (m) => { const q = host.getBoundingClientRect(); p[0] = +Math.max(-0.5, Math.min(1.5, (m.clientX - q.left) / q.width)).toFixed(3); p[1] = +Math.max(-0.5, Math.min(1.5, (m.clientY - q.top) / q.height)).toFixed(3); h.style.left = `${p[0] * 100}%`; h.style.top = `${p[1] * 100}%`; host.querySelector('polygon').setAttribute('points', pts.map((v) => v.join(',')).join(' ')); }; h.onpointerup = () => { h.onpointermove = null; save(); }; }; h.ondblclick = (e) => { e.stopPropagation(); if (pts.length > 3) { pts.splice(i, 1); save(); } }; return h; }),
      ...pts.map((p, i) => { const q = pts[(i + 1) % pts.length]; return el('i', { style: `left:${(p[0] + q[0]) * 50}%;top:${(p[1] + q[1]) * 50}%`, title: 'Click to add a point', onpointerdown: (e) => { e.preventDefault(); e.stopPropagation(); pts.splice(i + 1, 0, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]); save(); } }); }));
  };
  const save = () => { O.setObject(id, { wrap: /left|right/.test(objs()[id].wrap) ? objs()[id].wrap : 'left', poly: pts.map((p) => [...p]) }); setTimeout(paint, 30); };
  const stop = () => { host.remove(); removeEventListener('keydown', esc, true); removeEventListener('pointerdown', out, true); }, esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); stop(); } }, out = (e) => { if (!host.contains(e.target)) stop(); };
  st.append(host); K.pick(null); paint(); addEventListener('keydown', esc, true); setTimeout(() => addEventListener('pointerdown', out, true)); toast('Drag the points to shape the space around it. Escape when done.');
}

/* ---------- the Shape Format tab ---------- */

const PRESETS = [['#185abd', null], ['#ffffff', '#185abd'], ['#dce8f8', '#185abd'], ['#00805c', null], ['#ffffff', '#00805c'], ['#d7e6df', '#00805c'], ['#e0693f', null], ['#ffffff', '#e0693f'], ['#fbe3d9', '#e0693f'], ['#242424', null], ['#ffffff', '#242424'], ['#e3e6e4', '#6b736e']];
const dark = (c) => { const v = parseInt(c.slice(1), 16); return ((v >> 16) * 299 + ((v >> 8) & 255) * 587 + (v & 255) * 114) / 1000 < 140; };
const recolour = (o, ink) => (o.data.blocks ? o.data.blocks.map((b) => (b.runs ? { ...b, runs: b.runs.map((r) => ({ ...r, color: ink })) } : b)) : undefined);
const data = (f) => () => change((o) => ({ data: { ...o.data, ...(typeof f === 'function' ? f(o) : f) } }), (o) => /^(shape|textbox|art)$/.test(o.kind));
const set = (f) => data(f)();
const styles = () => gallery(PRESETS.map(([fill, stroke], i) => { const f = draw({ kind: 'shape', w: 54, h: 30, data: { shape: 'round', fill, stroke: stroke || fill, sw: 1.25, text: 'Abc', size: 11 } }); f.setAttribute('width', 54); f.setAttribute('height', 30); return { face: f, label: `Style ${i + 1}`, run: () => set((o) => ({ fill, fill2: null, stroke: stroke || fill, ink: dark(fill) ? '#ffffff' : '#262b28', blocks: recolour(o, dark(fill) ? '#ffffff' : null) })) }; }), { cols: 3, label: 'Shape styles' });
const GRADS = [['#dce8f8', '#185abd'], ['#d7f0e4', '#00805c'], ['#fbe3d9', '#e0693f'], ['#f4f4f4', '#6b736e'], ['#fdf0b0', '#b98a10'], ['#e9dcf0', '#9a4fa8']];
const grads = () => gallery(GRADS.flatMap(([a, b]) => [[90, 'down'], [0, 'across'], [45, 'corner to corner']].map(([ang, w]) => { const f = draw({ kind: 'shape', w: 40, h: 28, data: { shape: 'rect', fill: a, fill2: b, ang, stroke: null, sw: 0 } }); f.setAttribute('width', 40); f.setAttribute('height', 28); return { face: f, label: `${a} to ${b}, ${w}`, run: () => set({ fill: a, fill2: b, ang }) }; })), { cols: 6, label: 'Gradients' });
export const shapeTab = () => {
  const { big, small, col, group: grp, none } = K, o = objs()[K.picked()], art = o.kind === 'art', text = /shape|textbox/.test(o.kind);
  return [
    o.kind === 'group' ? null : grp('Insert Shapes', 'shapes', [big(null, 'shapes', 'Change\nShape', () => SHAPE_GROUPS.flatMap(([h, keys]) => [{ head: h }, gallery(keys.map((k) => { const f = draw({ kind: 'shape', w: 22, h: 20, data: { shape: k, stroke: '#242424', sw: 1.1 } }); f.setAttribute('width', 24); f.setAttribute('height', 22); return { face: f, label: SHAPES[k][0], run: () => set({ shape: k, prst: null, path: null, adj: null }) }; }), { cols: 10, label: h })]), { dis: none(!art) }), big(() => openBox(K.picked()), 'textbox', 'Edit\nText', null, { dis: none(text) })]),
    o.kind === 'group' ? null : grp('Shape Styles', 'colors', [art ? big('editobj', 'wordart', 'Edit\nWordArt') : big(null, 'colors', 'Shape\nStyles', () => [styles()]), col(
      small(null, 'shade', 'Shape Fill', () => colours((c) => set({ fill: c, fill2: null }), { none: 'No Fill', now: o.data.fill, theme: K.themeCols() })), small(null, 'pen', 'Shape Outline', () => colours((c) => set((x) => ({ stroke: c, sw: c ? x.data.sw || 1.25 : 0 })), { none: 'No Outline', now: o.data.stroke, theme: K.themeCols() })),
      small(null, 'effects', 'Shape Effects', () => [['shadow', 'Shadow'], ['soft', 'Soft Edges']].map(([k, l]) => ({ label: l, on: !!o.data[k], run: () => set((x) => ({ [k]: !x.data[k] || null })) })).concat({ label: 'Glow', on: !!o.data.glow, run: () => set((x) => ({ glow: x.data.glow ? null : x.data.fill || '#185abd' })) }))), col(
      small(null, 'pagecolor', 'Gradient', () => [grads(), '-', { label: 'More Gradients', run: () => dialog({ title: 'Gradient', ok: 'Apply', fields: [{ row: [{ id: 'a', label: 'From', type: 'color', value: o.data.fill || '#ffffff' }, { id: 'b', label: 'To', type: 'color', value: o.data.fill2 || '#185abd' }, { id: 'g', label: 'Angle', type: 'number', min: 0, max: 359, value: o.data.ang ?? 90 }] }], done: (v) => { set({ fill: v.a, fill2: v.b, ang: v.g || 0 }); } }) }]),
      small(null, 'tborder', 'Outline Weight', () => [0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6].map((w) => ({ label: `${w} pt`, on: o.data.sw === w, run: () => set((x) => ({ sw: w, stroke: x.data.stroke || '#185abd' })) }))),
      small(null, 'tborder', 'Outline Dashes', () => [[null, 'Solid'], ['sysDot', 'Dotted'], ['dash', 'Dashed'], ['lgDash', 'Long dashes'], ['dashDot', 'Dash and dot']].map(([v, l]) => ({ label: l, on: (o.data.dash || null) === v, run: () => set({ dash: v }) }))))]),
    text ? grp('Text', 'textbox', [col(small(null, 'textdir', 'Text Direction', () => [[null, 'Horizontal'], ['vert', 'Turned right'], ['vert270', 'Turned left']].map(([v, l]) => ({ label: l, on: (o.data.vert || null) === v, run: () => set({ vert: v }) }))), small(null, 'cellalign', 'Align Text', () => [['t', 'Top'], ['ctr', 'Middle'], ['b', 'Bottom']].map(([v, l]) => ({ label: l, on: (o.data.va || (o.kind === 'textbox' ? 't' : 'ctr')) === v, run: () => set({ va: v }) }))),
      small(() => dialog({ title: 'Text box margins', ok: 'Set margins', fields: [{ row: ['Left', 'Top', 'Right', 'Bottom'].map((l, i) => ({ id: `m${i}`, label: `${l}, pt`, type: 'number', min: 0, max: 100, value: (o.data.ins || [7.2, 3.6, 7.2, 3.6])[i] })) }, { id: 'fit', type: 'check', label: 'Grow the shape to fit its text', value: !!o.data.fit }], done: (v) => { set({ ins: [0, 1, 2, 3].map((i) => v[`m${i}`] || 0), fit: v.fit || null }); } }), 'margins', 'Text Margins'))]) : null,
    ...K.arrange(), K.sizeGroup(),
  ].filter(Boolean);
};
export const alignMenu = () => [...[['l', 'Align Left'], ['c', 'Align Center'], ['r', 'Align Right'], null, ['t', 'Align Top'], ['m', 'Align Middle'], ['b', 'Align Bottom'], null, ['dh', 'Distribute Horizontally'], ['dv', 'Distribute Vertically']].map((x) => (x ? { label: x[1], dis: !all().length, run: () => align(x[0]) } : '-')), '-', { label: 'Snap to guides and objects', on: K.settings().snap !== false, run: () => { K.settings().snap = K.settings().snap === false; K.save(); } }];

/* ---------- drawing by hand ---------- */

const hand = { tool: null, color: '#242424', w: 1.5 };
export const drawing = () => hand;
/** Fewer points, then a smooth line through them. */
function smooth(p) {
  const thin = (a) => { if (a.length < 3) return a; const [x1, y1] = a[0], [x2, y2] = a[a.length - 1], L = Math.hypot(x2 - x1, y2 - y1) || 1; let m = 0, at = 0; for (let i = 1; i < a.length - 1; i++) { const d = Math.abs((y2 - y1) * a[i][0] - (x2 - x1) * a[i][1] + x2 * y1 - y2 * x1) / L; if (d > m) { m = d; at = i; } } return m > 0.5 ? [...thin(a.slice(0, at + 1)).slice(0, -1), ...thin(a.slice(at))] : [a[0], a[a.length - 1]]; };
  const q = thin(p), f = (v) => +v.toFixed(2); let d = `M${f(q[0][0])} ${f(q[0][1])}`;
  for (let i = 0; i < q.length - 1; i++) { const a = q[i - 1] || q[i], b = q[i], c = q[i + 1], e = q[i + 2] || c; d += `C${f(b[0] + (c[0] - a[0]) / 6)} ${f(b[1] + (c[1] - a[1]) / 6)} ${f(c[0] - (e[0] - b[0]) / 6)} ${f(c[1] - (e[1] - b[1]) / 6)} ${f(c[0])} ${f(c[1])}`; }
  return d;
}
function stroke(e) {
  const st = document.getElementById('stack'), z = V.zoom * PT, b = st.getBoundingClientRect(), pts = [[e.clientX, e.clientY]], ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), l = document.createElementNS(ns, 'polyline');
  s.setAttribute('class', 'inking'); l.setAttribute('fill', 'none'); l.setAttribute('stroke', hand.color); l.setAttribute('stroke-width', hand.w * PT); l.setAttribute('stroke-linecap', 'round'); l.setAttribute('opacity', hand.tool === 'marker' ? 0.45 : 1); s.append(l); st.append(s);
  const mv = (m) => { for (const c of m.getCoalescedEvents?.() || [m]) pts.push([c.clientX, c.clientY]); l.setAttribute('points', pts.map(([x, y]) => `${(x - b.left) / V.zoom},${(y - b.top) / V.zoom}`).join(' ')); };
  const up = () => {
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up); s.remove(); if (pts.length < 2) return;
    const x0 = Math.min(...pts.map((p) => p[0])), y0 = Math.min(...pts.map((p) => p[1])), w = Math.max((Math.max(...pts.map((p) => p[0])) - x0) / z, 1), h = Math.max((Math.max(...pts.map((p) => p[1])) - y0) / z, 1);
    const c = document.caretPositionFromPoint(e.clientX, e.clientY), p = c && E.body.contains(c.offsetNode) ? (c.offsetNode.nodeType === 1 ? c.offsetNode : c.offsetNode.parentNode).closest('p') : null, keep = getSel().start;
    setSel({ p: p && !p.dataset.note ? p : keep.p, o: 0 });
    const id = addObject({ kind: 'shape', wrap: 'front', x: 0, y: 0, z: 1, w: +w.toFixed(1), h: +h.toFixed(1), alt: 'Drawing', data: { path: { w: +w.toFixed(2), h: +h.toFixed(2), d: smooth(pts.map(([x, y]) => [(x - x0) / z, (y - y0) / z])), open: true }, stroke: hand.color, sw: hand.w, lineAlpha: hand.tool === 'marker' ? 0.45 : null, ink: true, label: 'Ink' } });
    const r = O.insertObject(id).getBoundingClientRect(); O.setObject(id, { x: +((x0 - r.left) / z).toFixed(1), y: +((y0 - r.top) / z).toFixed(1) }); if (keep.p.isConnected) setSel({ p: keep.p, o: Math.min(keep.o, plen(keep.p)) });
  };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}
export function rub(e) { const at = document.elementsFromPoint(e.clientX, e.clientY).map((n) => n.closest?.('.obj')).find((n) => n && objs()[n.dataset.o]?.data?.ink); if (at) { const p = at.closest('p'); at.remove(); settle(p); commit(); return true; } return false; }
/** Takes the pointer while a pen or the eraser is in hand. */
export function onPen(e) {
  if (!hand.tool || e.button || !e.target.closest('.sheet,#doc')) return false;
  e.preventDefault(); e.stopPropagation();
  if (hand.tool === 'eraser') { rub(e); const mv = (m) => rub(m), up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); }; addEventListener('pointermove', mv); addEventListener('pointerup', up); } else stroke(e);
  return true;
}
export function hold(tool, w, color) { Object.assign(hand, { tool: hand.tool === tool && w === undefined ? null : tool, ...(w ? { w } : {}), ...(color ? { color } : {}) }); document.getElementById('stack').classList.toggle('inkpen', !!hand.tool); K.after(); }
export const drawTab = () => {
  const { big, small, group: grp, col } = K, pen = (t, ic, l, w, c) => { const b = big(() => hold(t, w, c), ic, l); b.setAttribute('aria-pressed', String(hand.tool === t && hand.color === c)); b.append(el('i', { className: 'inkdot', style: `background:${c}` })); return b; };
  const sel = big(() => hold(null), 'select', 'Select'), rubber = big(() => hold('eraser', hand.w), 'eraser', 'Eraser'); sel.setAttribute('aria-pressed', String(!hand.tool)); rubber.setAttribute('aria-pressed', String(hand.tool === 'eraser'));
  return [grp('Tools', 'pen', [sel, rubber]), grp('Pens', 'pen', [pen('pen', 'pen', 'Black\nPen', 1.5, '#242424'), pen('pen', 'pen', 'Blue\nPen', 1.5, '#185abd'), pen('pen', 'pen', 'Red\nPen', 1.5, '#c0392b'), pen('marker', 'highlight', 'High-\nlighter', 12, '#ffe14d'), col(small(null, 'color', 'Color', () => colours((c) => hold(hand.tool && hand.tool !== 'eraser' ? hand.tool : 'pen', hand.w, c || '#242424'), { now: hand.color, theme: K.themeCols() })), small(null, 'tborder', 'Thickness', () => [0.5, 1, 1.5, 2.25, 3.5, 6, 12, 20].map((w) => ({ label: `${w} pt`, on: hand.w === w, run: () => hold(hand.tool && hand.tool !== 'eraser' ? hand.tool : 'pen', w) }))))]),
    grp('Clean Up', 'delete', [big(() => { const l = [...E.body.querySelectorAll('.obj')].filter((n) => objs()[n.dataset.o]?.data?.ink); if (!l.length) return toast('There is no ink in this document.'); for (const n of l) { const p = n.closest('p'); n.remove(); settle(p); } commit(); toast(`${l.length} ink ${l.length === 1 ? 'stroke' : 'strokes'} removed`, { label: 'Undo', run: () => K.run('undo') }); }, 'delete', 'Remove\nAll Ink')])];
};
void icon;
