// Everything drawn: pictures, shapes, text boxes, display text, diagrams, charts, signature lines.
import { D, blobOf, hooks, renderBlocks, renumber, boxSheet, el } from './model.js';
import { SHAPES } from './shapes.js';

const NS = 'http://www.w3.org/2000/svg';
export const svg = (tag, a = {}, ...kids) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(a)) if (v != null) e.setAttribute(k, v);
  e.append(...kids.flat().filter((k) => k != null));
  return e;
};
// Checked for colour-blind separation and contrast on white, in this order.
export const SERIES = ['#00805c', '#b98a10', '#3b78c9', '#e0693f', '#9a4fa8'];
const INK = '#262b28', SOFT = '#5b635e', GRID = '#dde1de';
const FONT = 'Calibri, Segoe UI, sans-serif';

const cx = document.createElement('canvas').getContext('2d');
const measure = (t, size, font = FONT, weight = 400) => { cx.font = `${weight} ${size}px ${font}`; return cx.measureText(t).width; };
function wrapText(t, size, width, weight) {
  const out = [];
  for (const line of String(t).split('\n')) {
    let cur = '';
    for (const w of line.split(/\s+/)) {
      const next = cur ? `${cur} ${w}` : w;
      if (cur && measure(next, size, FONT, weight) > width) { out.push(cur); cur = w; } else cur = next;
    }
    out.push(cur);
  }
  return out;
}
function label(t, x, y, w, h, { size = 11, fill = INK, anchor = 'middle', weight = 400, top = false } = {}) {
  let lines = wrapText(t, size, w, weight);
  while (size > 6 && lines.length * size * 1.25 > h) { size -= 0.5; lines = wrapText(t, size, w, weight); }
  const lh = size * 1.25, y0 = top ? y + size : y + h / 2 - ((lines.length - 1) * lh) / 2 + size * 0.35;
  const tx = anchor === 'middle' ? x + w / 2 : anchor === 'end' ? x + w : x;
  return svg('text', { 'font-family': FONT, 'font-size': size, 'font-weight': weight, fill, 'text-anchor': anchor }, lines.map((l, i) => { const s = svg('tspan', { x: tx, y: y0 + i * lh }); s.textContent = l; return s; }));
}
const onFill = (c) => { const v = parseInt((c || '#ffffff').slice(1), 16); return ((v >> 16) * 299 + ((v >> 8) & 255) * 587 + (v & 255) * 114) / 1000 > 140 ? INK : '#ffffff'; };

export { SHAPES };

/** Word's name for a shape gives back ours; arrowheads tell the lines apart. */
export function shapeKey(d) {
  if (SHAPES[d.shape]) return d.shape;
  if (d.prst === 'line' || d.prst === 'straightConnector1') return d.head && d.tail ? 'linearrow2' : d.head || d.tail ? 'linearrow' : 'line';
  return Object.keys(SHAPES).find((k) => SHAPES[k][2] === d.prst) || 'rect';
}
/** What Word needs to know to draw the same thing. */
export function forWord(o) {
  const d = o.data || {};
  if (o.kind === 'group') return { ...o, data: { ...d, kids: d.kids.map(forWord) } };
  if (/shape|textbox/.test(o.kind) && d.shape && SHAPES[d.shape]) { const s = SHAPES[d.shape]; return { ...o, data: { ...d, prst: s[2], tail: !!s[3]?.tail, head: !!s[3]?.head, label: s[0] } }; }
  if (o.kind === 'art') return { ...o, data: { ...d, size: artSize(o) } };
  return o;
}
export const textOfBox = (o) => (o.data.blocks ? o.data.blocks.map((b) => (b.runs || []).map((r) => r.t || (r.br ? '\n' : '')).join('')).join('\n') : o.data.text || '');
const DASH = { sysDot: [1, 1.5], dot: [1, 3], dash: [4, 3], sysDash: [3, 1], lgDash: [8, 3], dashDot: [4, 3, 1, 3], lgDashDot: [8, 3, 1, 3] };
let uid = 0;

function drawShape(o) {
  const d = o.data, { fill, stroke = '#185abd', sw = 1.25, size = 12, align } = d, shape = shapeKey(d), text = d.blocks && !o.flat ? '' : textOfBox(o);
  const g = svg('g', { transform: `translate(${sw / 2} ${sw / 2})` }), id = `s${++uid}`;
  const w = Math.max(o.w - sw, 1), h = Math.max(o.h - sw, 1), [, f, , opt = {}] = d.path ? [0, 0, 0, { open: d.path.open }] : SHAPES[shape];
  const defs = [];
  if (d.fill2) { const a = ((d.ang ?? 90) * Math.PI) / 180, x = Math.cos(a) / 2, y = Math.sin(a) / 2; defs.push(svg('linearGradient', { id, x1: 0.5 - x, y1: 0.5 - y, x2: 0.5 + x, y2: 0.5 + y }, svg('stop', { offset: 0, 'stop-color': fill }), svg('stop', { offset: 1, 'stop-color': d.fill2 }))); }
  const p = svg('path', { d: d.path ? d.path.d : f(w, h), 'fill-rule': 'evenodd', fill: opt.open ? 'none' : d.fill2 ? `url(#${id})` : fill || 'none', 'fill-opacity': d.alpha, stroke: stroke || 'none', 'stroke-opacity': d.lineAlpha, 'stroke-width': sw, 'stroke-linejoin': 'round', 'stroke-linecap': d.ink === true ? 'round' : null, 'stroke-dasharray': DASH[d.dash]?.map((v) => v * Math.max(sw, 0.75)).join(' '), ...(d.path ? { transform: `scale(${w / d.path.w} ${h / d.path.h})`, 'vector-effect': 'non-scaling-stroke' } : {}) });
  if (d.path && !o.flat) p.style.vectorEffect = 'none';
  const fx = [d.shadow && 'drop-shadow(3px 3px 3px rgb(0 0 0/.4))', d.glow && `drop-shadow(0 0 5px ${d.glow}) drop-shadow(0 0 3px ${d.glow})`, d.soft && 'blur(2px)'].filter(Boolean).join(' '); if (fx) g.style.filter = fx;
  g.append(...defs, p);
  // An arrowhead points along the line, whatever its slope.
  const tip = (x, y, a) => svg('path', { d: `M0 0L${-6 - sw * 2.5} ${3 + sw * 1.4}V${-3 - sw * 1.4}Z`, fill: stroke || 'none', transform: `translate(${x} ${y}) rotate(${a})` }), slope = (Math.atan2(h, w) * 180) / Math.PI;
  if (opt.tail) g.append(tip(w, h, slope));
  if (opt.head) g.append(tip(0, 0, slope + 180));
  if (text) {
    const k = opt.box, box = k ? [w * k[0], h * k[1], w * k[2], h * k[3]] : [8, 6, w - 16, h - 12];
    g.append(label(text, ...box, { size, fill: typeof d.ink === 'string' ? d.ink : fill ? onFill(fill) : INK, anchor: align === 'left' ? 'start' : 'middle', top: align === 'left' }));
  }
  return [g];
}

const artSize = (o) => Math.min(o.h * (o.data.look === 'arch' ? 0.42 : 0.72), (o.w * 0.96 * 100) / Math.max(measure(o.data.text || 'Title', 100, `${o.data.font || 'Georgia'}, Georgia, serif`, 700), 1));
function drawArt(o) {
  const { text = 'Title', look = 'solid', color = '#185abd', font = 'Georgia' } = o.data;
  const id = `a${Math.random().toString(36).slice(2, 9)}`;
  const f = `${font}, Georgia, serif`;
  const size = artSize(o);
  const a = { 'font-family': f, 'font-weight': 700, 'font-size': size, 'text-anchor': 'middle', fill: color };
  const t = (extra = {}, dx = 0, dy = 0) => { const e = svg('text', { ...a, x: o.w / 2 + dx, y: o.h / 2 + size * 0.34 + dy, ...extra }); e.textContent = text; return e; };
  if (look === 'outline') return [t({ fill: '#ffffff', stroke: color, 'stroke-width': size * 0.03 })];
  if (look === 'block') return [t({ fill: INK, 'fill-opacity': 0.28 }, size * 0.05, size * 0.05), t()];
  if (look === 'inline') return [t({ stroke: color, 'stroke-width': size * 0.06, 'stroke-linejoin': 'round' }), t({ fill: '#ffffff', stroke: 'none' })];
  if (look === 'arch') {
    const p = svg('textPath', { href: `#${id}`, startOffset: '50%' });
    p.textContent = text;
    return [svg('path', { id, d: `M${o.w * 0.02} ${o.h * 0.94}Q${o.w / 2} ${-o.h * 0.1} ${o.w * 0.98} ${o.h * 0.94}`, fill: 'none' }), svg('text', a, p)];
  }
  return [t()];
}

function drawDiagram(o) {
  const { layout = 'process', items = [] } = o.data, { w, h } = o, n = Math.max(items.length, 1);
  const c = SERIES[0], out = [];
  const box = (t, x, y, bw, bh, fill = c) => [svg('path', { d: SHAPES.round[1](bw, bh, 5), transform: `translate(${x} ${y})`, fill }), label(t, x + 6, y + 4, bw - 12, bh - 8, { size: 12, fill: onFill(fill) })];
  const link = (d) => svg('path', { d, stroke: SOFT, 'stroke-width': 1.25, fill: 'none' });
  const head = (x, y, a) => svg('path', { d: 'M-5-3.5L0 0L-5 3.5', transform: `translate(${x} ${y}) rotate(${a})`, stroke: SOFT, 'stroke-width': 1.25, fill: 'none' });
  if (layout === 'process') {
    const gap = 24, bw = (w - gap * (n - 1)) / n, bh = Math.min(h, 80), y = (h - bh) / 2;
    items.forEach((t, i) => { const x = i * (bw + gap); out.push(...box(t, x, y, bw, bh)); if (i) out.push(link(`M${x - gap + 4} ${h / 2}H${x - 4}`), head(x - 4, h / 2, 0)); });
  } else if (layout === 'list') {
    const gap = 8, bh = (h - gap * (n - 1)) / n;
    items.forEach((t, i) => out.push(...box(t, 0, i * (bh + gap), w, bh, i % 2 ? '#d7e6df' : c)));
  } else if (layout === 'chevrons') {
    const bh = Math.min(h, 80), k = Math.min(bh * 0.35, 24), bw = (w + (k - 4) * (n - 1)) / n, y = (h - bh) / 2;
    items.forEach((t, i) => { const x = i * (bw - k + 4), f = i % 2 ? '#9cc3ec' : c; out.push(svg('path', { d: `M0 0H${bw - k}L${bw} ${bh / 2}L${bw - k} ${bh}H0${i ? `L${k} ${bh / 2}` : ''}Z`, transform: `translate(${x} ${y})`, fill: f }), label(t, x + (i ? k + 4 : 6), y + 4, bw - k * (i ? 2 : 1) - 10, bh - 8, { size: 12, fill: onFill(f) })); });
  } else if (layout === 'pyramid') {
    const bh = h / n; items.forEach((t, i) => { const a = (i / n) * (w / 2), b = ((i + 1) / n) * (w / 2), y = i * bh, f = i % 2 ? '#9cc3ec' : c; out.push(svg('path', { d: `M${w / 2 - a} ${y + 1}H${w / 2 + a}L${w / 2 + b} ${y + bh - 1}H${w / 2 - b}Z`, fill: f }), label(t, w / 2 - (a + b) / 2, y + (i ? 2 : bh * 0.35), a + b, bh * (i ? 1 : 0.65) - 4, { size: 11, fill: onFill(f) })); });
  } else if (layout === 'venn') {
    const R = Math.min(h / 3.3, w / 5), d = n > 1 ? R * 0.72 : 0; items.forEach((t, i) => { const a = (i / n) * 2 * Math.PI - Math.PI / 2, x = w / 2 + d * Math.cos(a) * 1.15, y = h / 2 + d * Math.sin(a); out.push(svg('circle', { cx: x, cy: y, r: R, fill: SERIES[i % SERIES.length], 'fill-opacity': 0.4 }), label(t, w / 2 + (d + R * 0.3) * Math.cos(a) * 1.15 - R * 0.6, h / 2 + (d + R * 0.3) * Math.sin(a) - 12, R * 1.2, 24, { size: 11 })); });
  } else if (layout === 'matrix') {
    const m = Math.ceil(Math.sqrt(n)), q = Math.ceil(n / m), bw = (w - 8 * (m - 1)) / m, bh = (h - 8 * (q - 1)) / q; items.forEach((t, i) => out.push(...box(t, (i % m) * (bw + 8), Math.floor(i / m) * (bh + 8), bw, bh, (i + Math.floor(i / m)) % 2 ? '#d7e6df' : c)));
  } else if (layout === 'cycle') {
    const bw = Math.min(w * 0.3, 120), bh = Math.min(h * 0.2, 44), rx = (w - bw) / 2 - 2, ry = (h - bh) / 2 - 2;
    out.push(svg('ellipse', { cx: w / 2, cy: h / 2, rx, ry, fill: 'none', stroke: SOFT, 'stroke-width': 1.25 }));
    items.forEach((t, i) => {
      const a = (i / n) * 2 * Math.PI - Math.PI / 2, m = a + Math.PI / n;
      out.push(head(w / 2 + rx * Math.cos(m), h / 2 + ry * Math.sin(m), (Math.atan2(ry * Math.cos(m), -rx * Math.sin(m)) * 180) / Math.PI));
      out.push(...box(t, w / 2 + rx * Math.cos(a) - bw / 2, h / 2 + ry * Math.sin(a) - bh / 2, bw, bh));
    });
  } else {
    const kids = items.slice(1), k = Math.max(kids.length, 1), gap = 12, bw = (w - gap * (k - 1)) / k, bh = Math.min(h * 0.32, 56), tw = Math.min(w * 0.45, 190), y2 = h - bh;
    kids.forEach((t, i) => { const x = i * (bw + gap); out.push(link(`M${w / 2} ${bh}V${(bh + y2) / 2}H${x + bw / 2}V${y2}`), ...box(t, x, y2, bw, bh, '#d7e6df')); });
    out.push(...box(items[0] || '', (w - tw) / 2, 0, tw, bh));
  }
  return out;
}

const nice = (m) => { const p = 10 ** Math.floor(Math.log10(m || 1)); return [1, 2, 2.5, 5, 10].find((s) => s * p >= m) * p; };
const fmt = (v) => (Math.abs(v) >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v.toLocaleString('en', { maximumFractionDigits: 2 }));
/** Columns and lines in one chart, each on the scale it belongs to. */
function drawMix(o) {
  const { names, rows, mix: m, colors } = o.data, { w, h } = o, out = [], hue = names.map((_, i) => colors?.[i] || SERIES[i % 5]), F = `${m.font || 'Calibri'}, Segoe UI, sans-serif`, S = 9;
  const text = (t, x, y, a = 'middle', turn) => { const e = svg('text', { x, y, 'font-family': F, 'font-size': S, fill: '#000000', 'text-anchor': a, ...(turn ? { transform: `rotate(-90 ${x} ${y})` } : {}) }); e.textContent = t; out.push(e); }, put = (n, at, t) => { const e = svg(n, at); if (t) { const x = svg('title'); x.textContent = t; e.append(x); } out.push(e); };
  if (m.frame) put('rect', { x: 0.375, y: 0.375, width: w - 0.75, height: h - 0.75, fill: '#ffffff', stroke: '#404040', 'stroke-width': 0.75 });
  const L = names.map((n) => 25 + measure(n, S, F)), sum = L.reduce((a, b) => a + b + 11, -11); let x = (w - sum) / 2;
  names.forEach((n, i) => { const y = 14; if (m.types[i] === 'line') { put('path', { d: `M${x} ${y}h22`, stroke: hue[i], 'stroke-width': 2.25 }); put('circle', { cx: x + 11, cy: y, r: 3.6, fill: hue[i] }); } else put('rect', { x, y: y - 3.2, width: 22, height: 6.4, fill: hue[i] }); text(n, x + 23.5, y + 3.2, 'start'); x += L[i] + 11; });
  const scale = (r) => { const a = m[r ? 'r' : 'l'] || {}, v = rows.flatMap((q) => names.map((_, k) => (m.right[k] === r ? q[k + 1] : null))).filter((q) => q != null), hi = Math.max(0, ...v), lo = Math.min(0, ...v), st = a.step || nice((((a.max ?? hi) - (a.min ?? lo)) || 1) / 4); return { t: a.title, st, hi: a.max ?? Math.ceil(hi / st - 1e-9) * st, lo: a.min ?? Math.floor(lo / st) * st }; };
  const A = [scale(false), scale(true)], two = m.right.some(Boolean) && !!m.r, wide = (a) => Math.max(measure(fmt(a.hi), S, F), measure(fmt(a.lo), S, F)), x0 = 10 + (A[0].t ? 11 : 0) + wide(A[0]) + 8, x1 = w - (two ? 10 + (A[1].t ? 11 : 0) + wide(A[1]) + 8 : 10), y0 = 33, y1 = h - 23.5, cw = (x1 - x0) / (rows.length || 1), Y = (a, v) => y1 - ((v - a.lo) / (a.hi - a.lo || 1)) * (y1 - y0);
  for (let v = A[0].lo; v <= A[0].hi + A[0].st / 1e3; v += A[0].st) { put('path', { d: `M${x0} ${Y(A[0], v)}H${x1}`, stroke: Math.abs(v - A[0].lo) < 1e-6 ? '#9fb2bb' : '#e1e7ea', 'stroke-width': 0.5 }); text(fmt(v), x0 - 7, Y(A[0], v) + 3.2, 'end'); }
  if (two) for (let v = A[1].lo; v <= A[1].hi + A[1].st / 1e3; v += A[1].st) text(fmt(v), x1 + 7, Y(A[1], v) + 3.2, 'start');
  if (A[0].t) text(A[0].t, 21, (y0 + y1) / 2, 'middle', true); if (two && A[1].t) text(A[1].t, w - 14, (y0 + y1) / 2, 'middle', true);
  rows.forEach((r, i) => text(r[0], x0 + (i + 0.5) * cw, y1 + 14));
  const bars = names.map((_, k) => k).filter((k) => m.types[k] !== 'line'), bw = cw / (bars.length + (m.gap ?? 150) / 100);
  bars.forEach((k, n) => { const a = A[+m.right[k]]; rows.forEach((r, i) => { const v = r[k + 1]; if (v == null) return; const y = Y(a, v), z = Y(a, Math.max(a.lo, 0)); put('rect', { x: x0 + i * cw + (cw - bw * bars.length) / 2 + n * bw, y: Math.min(y, z), width: bw, height: Math.max(0.3, Math.abs(z - y)), fill: hue[k] }, `${r[0]}, ${names[k]}: ${fmt(v)}`); }); });
  names.forEach((nm, k) => { if (m.types[k] !== 'line') return; const p = rows.map((r, i) => [x0 + (i + 0.5) * cw, r[k + 1] == null ? null : Y(A[+m.right[k]], r[k + 1]), r]).filter((q) => q[1] != null); if (p.length) put('path', { d: `M${p.map((q) => `${q[0]} ${q[1]}`).join('L')}`, fill: 'none', stroke: hue[k], 'stroke-width': 2.25, 'stroke-linejoin': 'round' }); for (const q of p) put('circle', { cx: q[0], cy: q[1], r: 4, fill: hue[k] }, `${q[2][0]}, ${nm}: ${fmt(q[2][k + 1])}`); });
  names.forEach((_, k) => { const at = m.lab?.[k]; if (!at) return; const a = A[+m.right[k]]; rows.forEach((r, i) => { const v = r[k + 1]; if (v == null) return; const X = x0 + i * cw + (m.types[k] === 'line' ? cw / 2 : (cw - bw * bars.length) / 2 + (bars.indexOf(k) + 0.5) * bw), y = Y(a, v); text(fmt(v), X, at === 'inBase' ? y1 - 4 : at === 'ctr' ? (m.types[k] === 'line' ? y : (y + y1) / 2) + 3 : at === 'inEnd' ? y + 11 : at === 'b' ? y + 14 : y - 7); }); });
  return out;
}
function drawChart(o) {
  if (o.data.mix && /^(column|line)$/.test(o.data.type || 'column') && o.data.mix.types.length === o.data.names?.length && o.data.rows?.length) return drawMix(o);
  const { type = 'column', title = '', names = ['Value'], rows = [] } = o.data, { w, h } = o, out = [];
  const hue = Array.from({ length: 24 }, (_, i) => o.data.colors?.[i] || SERIES[i % 5]);
  const say = (e, t) => { const x = svg('title'); x.textContent = t; e.append(x); return e; };
  let top = 4;
  if (title) { out.push(label(title, 0, 0, w, 18, { size: 13, weight: 600, anchor: 'start', top: true })); top = 24; }
  const round = type === 'pie' || type === 'ring', hole = type === 'ring' ? 0.55 : 0;
  if (!round && names.length > 1) {
    let x = 0;
    names.forEach((n, i) => { out.push(svg('rect', { x, y: top + 1, width: 8, height: 8, rx: 2, fill: hue[i] }), label(n, x + 12, top - 1, 200, 14, { size: 10, fill: SOFT, anchor: 'start', top: true })); x += 26 + measure(n, 10); });
    top += 20;
  }
  if (!rows.length) return [...out, label('No figures yet', 0, 0, w, h, { fill: SOFT })];
  if (round) {
    let r = rows.map(([n, v]) => [n, Math.max(v || 0, 0)]).sort((a, b) => b[1] - a[1]);
    if (r.length > 5) r = [...r.slice(0, 4), ['Other', r.slice(4).reduce((s, x) => s + x[1], 0)]];
    const sum = r.reduce((s, x) => s + x[1], 0) || 1, R = Math.min((h - top) / 2 - 4, w * 0.26), mx = R + 4, my = top + (h - top) / 2;
    let a = -Math.PI / 2;
    r.forEach(([n, v], i) => {
      const b = a + (v / sum) * 2 * Math.PI * 0.99999, q = (z, k = R) => `${mx + k * Math.cos(z)} ${my + k * Math.sin(z)}`;
      out.push(say(svg('path', { d: `M${q(a)}A${R} ${R} 0 ${b - a > Math.PI ? 1 : 0} 1 ${q(b)}${hole ? `L${q(b, R * hole)}A${R * hole} ${R * hole} 0 ${b - a > Math.PI ? 1 : 0} 0 ${q(a, R * hole)}` : `L${mx} ${my}`}Z`, fill: hue[i], stroke: '#ffffff', 'stroke-width': 2 }), `${n}: ${fmt(v)}`));
      const y = my - (r.length * 18) / 2 + i * 18;
      out.push(svg('rect', { x: mx + R + 20, y: y + 3, width: 8, height: 8, rx: 2, fill: hue[i] }), label(`${n}  ${Math.round((v / sum) * 100)}%`, mx + R + 34, y + 1, w, 16, { size: 11, anchor: 'start', top: true }));
      a = b;
    });
    return out;
  }
  const vals = type === 'stacked' ? rows.flatMap((r) => [r.slice(1).reduce((s, v) => s + Math.max(v || 0, 0), 0), r.slice(1).reduce((s, v) => s + Math.min(v || 0, 0), 0)]) : rows.flatMap((r) => r.slice(1)).filter((v) => v != null && !isNaN(v));
  const max = Math.max(...vals, 0), min = Math.min(...vals, 0), step = nice((max - min || 1) / 4);
  const hi = Math.ceil(max / step - 1e-9) * step || step, lo = Math.floor(min / step + 1e-9) * step;
  if (type === 'radar') {
    const R = Math.min((h - top) / 2 - 16, w * 0.34), X0 = w / 2, Y0 = top + (h - top) / 2, n = rows.length, at = (i, r) => { const a = (i / n) * 2 * Math.PI - Math.PI / 2; return [X0 + r * Math.cos(a), Y0 + r * Math.sin(a)]; }, ring2 = (f) => rows.map((r, i) => at(i, f(r, i)).map((v) => v.toFixed(2)).join(' ')).join('L');
    for (let v = step; v <= hi + step / 1e3; v += step) out.push(svg('path', { d: `M${ring2(() => (R * v) / hi)}Z`, fill: 'none', stroke: GRID, 'stroke-width': 0.75 }), label(fmt(v), X0 + 3, Y0 - (R * v) / hi - 6, 30, 12, { size: 8.5, fill: SOFT, anchor: 'start' }));
    rows.forEach((r, i) => { const [x, y] = at(i, R + 10); out.push(label(r[0], x - 40, y - 7, 80, 14, { size: 9.5, fill: SOFT })); });
    names.forEach((nm, k) => { out.push(say(svg('path', { d: `M${ring2((r) => (R * Math.max(r[k + 1] || 0, 0)) / hi)}Z`, fill: hue[k], 'fill-opacity': 0.12, stroke: hue[k], 'stroke-width': 1.75, 'stroke-linejoin': 'round' }), nm)); });
    return out;
  }
  if (type === 'bar') {
    const lw = Math.min(w * 0.35, Math.max(...rows.map((r) => measure(r[0], 10))) + 8), pw = w - lw - 34, rh = (h - top) / rows.length, X = (v) => lw + ((v - lo) / (hi - lo)) * pw;
    rows.forEach((r, i) => {
      const bh = Math.min((rh * 0.7) / names.length, 20), y0 = top + i * rh + (rh - bh * names.length) / 2;
      out.push(label(r[0], 0, top + i * rh, lw - 8, rh, { size: 10, anchor: 'end', fill: SOFT }));
      r.slice(1, names.length + 1).forEach((v, k) => { if (v == null || isNaN(v)) return; const a = Math.min(X(0), X(v)), b = Math.abs(X(v) - X(0)); out.push(say(svg('rect', { x: a, y: y0 + k * bh, width: Math.max(b, 0.5), height: bh - 2, rx: 2, fill: hue[k] }), `${r[0]}, ${names[k]}: ${fmt(v)}`)); if (names.length === 1) out.push(label(fmt(v), a + b + 5, y0, 60, bh - 2, { size: 10, anchor: 'start' })); });
    });
    return out;
  }
  const lw = Math.max(measure(fmt(hi), 9), measure(fmt(lo), 9)) + 8, pw = w - lw - 4, ph = h - top - 22, Y = (v) => top + 6 + (1 - (v - lo) / (hi - lo)) * (ph - 6), cw = pw / rows.length;
  for (let v = lo; v <= hi + step / 1e3; v += step) out.push(svg('line', { x1: lw, x2: w, y1: Y(v), y2: Y(v), stroke: Math.abs(v) < step / 1e3 ? SOFT : GRID, 'stroke-width': 0.75 }), label(fmt(v), 0, Y(v) - 6, lw - 6, 12, { size: 9, fill: SOFT, anchor: 'end' }));
  if (type === 'scatter') {
    const xs = rows.map((r) => parseFloat(r[0])).filter((v) => !isNaN(v)); if (!xs.length) return [...out, label('Give a number at the start of each row', lw, top, pw, ph, { fill: SOFT, size: 10 })];
    const sx = nice((Math.max(...xs) - Math.min(...xs) || 1) / 5), x0 = Math.floor(Math.min(...xs) / sx) * sx, x1 = Math.max(Math.ceil(Math.max(...xs) / sx) * sx, x0 + sx), X = (v) => lw + ((v - x0) / (x1 - x0)) * (pw - 8) + 4;
    for (let v = x0; v <= x1 + sx / 1e3; v += sx) out.push(label(fmt(v), X(v) - 25, h - 18, 50, 16, { size: 9.5, fill: SOFT }));
    names.forEach((nm, k) => rows.forEach((r) => { const v = r[k + 1], a = parseFloat(r[0]); if (v != null && !isNaN(v) && !isNaN(a)) out.push(say(svg('circle', { cx: X(a), cy: Y(v), r: 4, fill: hue[k], stroke: '#ffffff', 'stroke-width': 1.25 }), `${nm}: ${fmt(a)}, ${fmt(v)}`)); }));
    return out;
  }
  const every = Math.ceil(Math.max(...rows.map((r) => measure(r[0], 9.5) + 6)) / cw);
  rows.forEach((r, i) => { if (i % every === 0) out.push(label(r[0], lw + i * cw - 40, h - 18, cw + 80, 16, { size: 9.5, fill: SOFT })); });
  if (type === 'stacked') {
    rows.forEach((r, i) => { const bw = Math.min(cw * 0.6, 44), x = lw + i * cw + (cw - bw) / 2; let up = 0, down = 0; r.slice(1, names.length + 1).forEach((v, k) => { if (!v) return; const a = v > 0 ? up : down, b = a + v; v > 0 ? (up = b) : (down = b); const y = Math.min(Y(a), Y(b)); out.push(say(svg('rect', { x, y: y + 1, width: bw, height: Math.max(Math.abs(Y(a) - Y(b)) - 2, 0.5), rx: 1.5, fill: hue[k] }), `${r[0]}, ${names[k]}: ${fmt(v)}`)); }); });
    return out;
  }
  if (type === 'area') names.forEach((_, k) => { const p = rows.map((r, i) => [lw + (i + 0.5) * cw, Y(r[k + 1] || 0)]); out.push(svg('path', { d: `M${p[0][0]} ${Y(0)}L${p.map((q) => q.join(' ')).join('L')}L${p[p.length - 1][0]} ${Y(0)}Z`, fill: hue[k], 'fill-opacity': 0.25 })); });
  if (type === 'line' || type === 'area') {
    names.forEach((nm, k) => {
      const seg = []; let cur = [];
      rows.forEach((r, i) => { const v = r[k + 1]; if (v == null || isNaN(v)) { if (cur.length) seg.push(cur); cur = []; } else cur.push([lw + (i + 0.5) * cw, Y(v), r[0], v]); });
      if (cur.length) seg.push(cur);
      for (const s of seg) { out.push(svg('path', { d: 'M' + s.map((p) => `${p[0]} ${p[1]}`).join('L'), fill: 'none', stroke: hue[k], 'stroke-width': 1.75, 'stroke-linejoin': 'round' })); s.forEach((p) => out.push(say(svg('circle', { cx: p[0], cy: p[1], r: 3, fill: hue[k], stroke: '#ffffff', 'stroke-width': 1.25 }), `${p[2]}, ${nm}: ${fmt(p[3])}`))); }
    });
  } else {
    rows.forEach((r, i) => {
      const bw = Math.min((cw * 0.7) / names.length, 34), x0 = lw + i * cw + (cw - bw * names.length) / 2;
      r.slice(1, names.length + 1).forEach((v, k) => {
        if (v == null || isNaN(v)) return;
        const y = Math.min(Y(v), Y(0)), bh = Math.max(Math.abs(Y(v) - Y(0)), 0.5), q = Math.min(3, bh), bx = x0 + k * bw, W = Math.max(bw - 2, 1);
        const d = v >= 0 ? `M${bx} ${y + bh}V${y + q}q0-${q} ${q}-${q}h${W - 2 * q}q${q} 0 ${q} ${q}V${y + bh}Z` : `M${bx} ${y}V${y + bh - q}q0 ${q} ${q} ${q}h${W - 2 * q}q${q} 0 ${q}-${q}V${y}Z`;
        out.push(say(svg('path', { d, fill: hue[k] }), `${r[0]}, ${names[k]}: ${fmt(v)}`));
        if (names.length === 1 && rows.length <= 8) out.push(label(fmt(v), bx - 20, v >= 0 ? y - 14 : y + bh + 1, W + 40, 13, { size: 10 }));
      });
    });
  }
  return out;
}
function drawSignature(o) {
  const { name = '', role = '' } = o.data, y = o.h - 30;
  return [label('✕', 0, y - 20, 14, 18, { size: 13, fill: SOFT }), svg('line', { x1: 0, x2: o.w, y1: y, y2: y, stroke: INK, 'stroke-width': 0.75 }), label(name, 0, y + 1, o.w, 14, { size: 10.5, anchor: 'start', top: true }), label(role, 0, y + 14, o.w, 14, { size: 9.5, fill: SOFT, anchor: 'start', top: true })];
}
const KINDS = { shape: drawShape, textbox: drawShape, art: drawArt, diagram: drawDiagram, chart: drawChart, signature: drawSignature };

function drawKept(o) {
  return [svg('rect', { x: 0.5, y: 0.5, width: o.w - 1, height: o.h - 1, fill: '#f5f6f5', stroke: '#9aa39e', 'stroke-width': 0.75, 'stroke-dasharray': '4 3' }), label(o.data?.label || 'Object', 4, 0, o.w - 8, o.h, { size: 10.5, fill: SOFT })];
}
KINDS.kept = drawKept;
/** Kinds drawn elsewhere add themselves here. */
export const addKind = (k, f) => { KINDS[k] = f; };
const picture = (o) => { const i = document.createElement('img'); i.src = blobOf(o.src); i.alt = o.alt || ''; i.draggable = false; return i; };
const plain = (o) => svg('svg', { xmlns: NS, viewBox: `0 0 ${o.w} ${o.h}`, preserveAspectRatio: 'none', overflow: 'visible' }, (KINDS[o.kind] || drawKept)(o));
/** Parts laid out inside their own box, stretched with it. */
function parts(kids, w0, h0, o) {
  const sx = o.w / (w0 || o.w), sy = o.h / (h0 || o.h), box = el('span', { className: 'objbox' });
  for (const k of kids) {
    const q = { ...k, w: k.w * sx, h: k.h * sy, data: k.data || {} }, e = draw(q);
    e.style.cssText += `;position:absolute;display:block;max-width:none;left:${k.x * sx}pt;top:${k.y * sy}pt;width:${q.w}pt;height:${q.h}pt;${k.rot || k.fh || k.fv ? `transform:rotate(${k.rot || 0}deg) scale(${k.fh ? -1 : 1},${k.fv ? -1 : 1})` : ''}`;
    box.append(e);
  }
  return box;
}
export function draw(o) {
  if (o.kind === 'image' || (o.src && (o.kind === 'kept' || (/sheet|file/.test(o.kind) && o.data.raw)))) return picture(o);
  if (o.kind === 'group') return parts(o.data.kids, o.data.w, o.data.h, o);
  if (o.data?.view) { const v = o.data.view; return parts(v, Math.max(...v.map((k) => k.x + k.w), 1), Math.max(...v.map((k) => k.y + k.h), 1), o); }
  if (!/shape|textbox/.test(o.kind) || !o.data.blocks) return plain(o);
  // Text in a shape keeps its own formatting. It lives apart from the page's text, so counting and searching the page stay simple.
  const d = o.data, k = SHAPES[shapeKey(d)][3]?.box, ins = d.ins || [7.2, 3.6, 7.2, 3.6], box = el('span', { className: 'objbox' }), host = el('span', {}), v = d.va || (o.kind === 'textbox' ? 't' : 'ctr');
  const at = k && !d.path ? [o.w * k[0], o.h * k[1], o.w * k[2], o.h * k[3]] : [ins[0], ins[1], o.w - ins[0] - ins[2], o.h - ins[1] - ins[3]];
  host.style.cssText = `position:absolute;left:${at[0]}pt;top:${at[1]}pt;width:${Math.max(at[2], 1)}pt;height:${Math.max(at[3], 1)}pt;display:flex;flex-direction:column;justify-content:${{ t: 'flex-start', b: 'flex-end' }[v] || 'center'};${d.vert ? `writing-mode:vertical-rl;${d.vert === 'vert270' ? 'rotate:180deg;' : ''}` : ''}`;
  const sh = host.attachShadow({ mode: 'open' }), t = el('div', { className: 'paper' }); sh.adoptedStyleSheets = [boxSheet];
  t.append(renderBlocks(d.blocks)); renumber(t); sh.append(t); box.append(plain(o), host);
  return box;
}
hooks.object = draw;

/** Other programs get a sharp picture of whatever was drawn here. */
export async function rasterise(o) {
  if (o.kind === 'image' || (o.kind === 'kept' && o.src)) return o.src;
  if (o.data?.raw) return '';
  const k = 3, c = document.createElement('canvas'), x = c.getContext('2d');
  c.width = Math.max(1, Math.round(o.w * k)); c.height = Math.max(1, Math.round(o.h * k));
  const paint = async (q, sx, sy) => {
    const i = new Image();
    if (q.kind === 'image') i.src = q.src;
    else { const s = plain({ ...q, flat: true }); s.setAttribute('width', q.w * k); s.setAttribute('height', q.h * k); s.removeAttribute('overflow'); i.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(s)); }
    await i.decode(); x.drawImage(i, 0, 0, q.w * k * sx, q.h * k * sy);
  };
  const walk = async (g, sx, sy) => { for (const q of g.data.kids) { x.save(); x.translate((q.x + q.w / 2) * sx * k, (q.y + q.h / 2) * sy * k); x.rotate(((q.rot || 0) * Math.PI) / 180); x.scale(q.fh ? -1 : 1, q.fv ? -1 : 1); x.translate((-q.w / 2) * sx * k, (-q.h / 2) * sy * k); if (q.kind === 'group') await walk(q, (sx * q.w) / q.data.w, (sy * q.h) / q.data.h); else await paint(q, sx, sy); x.restore(); } };
  if (o.kind === 'group') await walk(o, o.w / o.data.w, o.h / o.data.h); else await paint(o, 1, 1);
  return c.toDataURL('image/png');
}
export function addObject(o) {
  let i = Object.keys(D.doc.objs).length + 1;
  while (D.doc.objs[`o${i}`]) i++;
  D.doc.objs[`o${i}`] = { rot: 0, alt: '', wrap: 'inline', src: '', data: {}, ...o };
  return `o${i}`;
}
