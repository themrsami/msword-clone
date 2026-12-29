// Working on tables with the mouse: choosing cells, moving, resizing, and the "+" buttons.
import { D, el, J, PT, renderP, setCols, getCols, dressTable, dressCell } from './model.js';
import { E, on, pickCells, setSel, commit } from './editor.js';
import { V, onLayout, layout, fence, roomFor } from './layout.js';
import { tableNow, allCells, cellBox, gridOf, setRow, tableOp, insertTable } from './ops.js';

const $ = (id) => document.getElementById(id);
const cm = (pt) => (E.metric !== false ? `${(pt / 28.3465).toFixed(2)} cm` : `${(pt / 72).toFixed(2)}"`);
const host = (e) => { const td = e?.closest?.('td'); return td && E.root.contains(td) ? td : null; };
let stack, ui, hot = null, busy = false, near = null;

const own = (r) => { const b = stack.getBoundingClientRect(), z = V.zoom; return { x: (r.left - b.left) / z, y: (r.top - b.top) / z, w: r.width / z, h: r.height / z }; };
const box = (cls, r, tag = 'div', o = {}) => { const q = own(r); return el(tag, { className: cls, style: `left:${q.x}px;top:${q.y}px;width:${q.w}px;height:${q.h}px`, ...o }); };
const at = (n, x, y) => { n.style.left = `${x}px`; n.style.top = `${y}px`; return n; };

/** What the pointer is over: a line between columns or rows, or the strip beside a row or above a column. */
function probe(x, y) {
  const here = document.elementFromPoint(x, y);
  if (!here || here.closest('#tblui,#grips,.menu,dialog') || !stack.contains(here)) return null;
  const td = host(here);
  if (td) {
    const t = td.closest('table'), r = td.getBoundingClientRect(), g = gridOf(t), row = g.findIndex((q) => q.includes(td)), col = g[row].indexOf(td);
    if (Math.abs(r.right - x) < 5) return { k: 'col', t, i: col + td.colSpan };
    if (Math.abs(r.left - x) < 5) return { k: 'col', t, i: col };
    if (Math.abs(r.bottom - y) < 4) return { k: 'row', t, i: row + td.rowSpan - 1 };
    if (Math.abs(r.top - y) < 4 && row) return { k: 'row', t, i: row - 1 };
    return { k: 'cell', t, td };
  }
  const side = host(document.elementFromPoint(x + 16, y)), under = host(document.elementFromPoint(x, y + 12));
  if (side) { const t = side.closest('table'); if (x < t.getBoundingClientRect().left) return { k: x > t.getBoundingClientRect().left - 4 ? 'col' : 'rows', t, td: side, i: 0 }; }
  if (under) { const t = under.closest('table'), g = gridOf(t); if (g[0].includes(under)) return { k: 'cols', t, td: under }; }
  return null;
}
function drag(e, move, done) {
  e.preventDefault(); e.stopPropagation(); busy = true;
  const guide = document.body.appendChild(el('div', { className: 'guide' })), sx = e.clientX, sy = e.clientY;
  const mv = (m) => { m.preventDefault(); move((m.clientX - sx) / V.zoom / PT, (m.clientY - sy) / V.zoom / PT, m, guide); };
  const up = (m) => { removeEventListener('mousemove', mv, true); removeEventListener('mouseup', up, true); guide.remove(); busy = false; stack.classList.remove('colres', 'rowres', 'allres'); done(m); paint(); };
  addEventListener('mousemove', mv, true); addEventListener('mouseup', up, true);
}
const line = (g, axis, v, text, t) => { g.className = `guide ${axis}`; g.style.cssText = axis === 'x' ? `left:${v}px` : `top:${v}px`; g.dataset.t = text; fence(g, axis, t.getBoundingClientRect()); };

function dragCol(e, { t, i }) {
  const base = getCols(t), cols = [...base], d0 = J(t, 't'), il = d0.il || 0, MIN = 14, W = base.reduce((a, b) => a + b, 0), spare = Math.max(0, roomFor(t) - W - ((d0.align || 'left') === 'left' ? il : 0)); let moved = 0, left = il;
  drag(e, (dx, _, m, g) => {
    moved = dx;
    if (!i) { left = il + Math.min(dx, base[0] - MIN); cols[0] = base[0] + il - left; t.style.marginLeft = `${left}pt`; }
    else if (i < base.length && !m.shiftKey) { const d = Math.max(MIN - base[i - 1], Math.min(dx, base[i] - MIN)); cols[i - 1] = base[i - 1] + d; cols[i] = base[i] - d; }
    else cols[i - 1] = Math.max(MIN, base[i - 1] + (m.altKey ? dx : Math.min(dx, spare))); // the page margin stops it; Alt goes past
    setCols(t, cols); line(g, 'x', m.clientX, cm(cols[Math.max(0, i - 1)]), t);
  }, () => { if (!moved) return; if (!i) dressTable(t, { ...d0, il: +left.toFixed(1) || null, align: 'left' }); setCols(t, cols.map((c) => +c.toFixed(2))); commit(); });
}
function dragRow(e, { t, i }) {
  const tr = t.rows[i], h0 = tr.getBoundingClientRect().height / V.zoom / PT; let h = h0;
  drag(e, (_, dy, m, g) => { h = Math.max(6, h0 + dy); setRow(tr, h); line(g, 'y', m.clientY, cm(h), t); }, () => { if (Math.abs(h - h0) > 0.3) commit(); });
}
function dragSize(e, t) {
  const base = getCols(t), W = base.reduce((a, b) => a + b, 0), top = Math.max(W, roomFor(t) - (J(t, 't').il || 0)), hs = [...t.rows].map((r) => r.getBoundingClientRect().height / V.zoom / PT), H = hs.reduce((a, b) => a + b, 0); let done = false;
  stack.classList.add('allres');
  drag(e, (dx, dy, m, g) => { done = true; let kx = Math.max(0.1, Math.min(m.altKey ? 1e9 : top, W + dx) / W), ky = Math.max(0.1, (H + dy) / H); if (m.shiftKey) kx = ky = Math.min(m.altKey ? 1e9 : top / W, Math.max(kx, ky)); setCols(t, base.map((c) => Math.max(10, c * kx))); if (Math.abs(ky - 1) > 0.01) [...t.rows].forEach((r, i) => setRow(r, hs[i] * ky)); line(g, 'x', m.clientX, `${cm(W * kx)} × ${cm(H * ky)}`, t); }, () => { if (done) commit(); });
}
/** Click takes the whole table; dragging carries it between two paragraphs. */
function dragMove(e, t) {
  let to = null, after = false, rule = null;
  drag(e, (dx, dy, m, g) => {
    g.style.display = 'none';
    if (Math.abs(dx) + Math.abs(dy) < 4) return;
    let n = document.elementFromPoint(m.clientX, m.clientY)?.closest('#doc > *'); if (!n || n === t || n.classList.contains('notes') || E.root !== E.body) return;
    const r = n.getBoundingClientRect(); to = n; after = m.clientY > r.top + r.height / 2;
    const q = own(r); rule ||= ui.appendChild(el('div', { className: 'rule' })); rule.style.cssText = `left:${q.x}px;top:${q.y + (after ? q.h : 0)}px;width:${q.w}px;height:2px`;
  }, () => {
    rule?.remove(); hot = t;
    if (!to) return pickCells(allCells(t));
    const next = t.nextElementSibling; after ? to.after(t) : to.before(t);
    if (t.nextElementSibling?.nodeName !== 'P') t.after(renderP({ runs: [] }));
    if (next?.nodeName !== 'P' && next?.previousElementSibling?.nodeName === 'TABLE') next.before(renderP({ runs: [] }));
    setSel({ p: t.querySelector('p'), o: 0 }); pickCells(allCells(t)); commit();
  });
}
const PLUS = '<svg viewBox="0 0 12 12"><path d="M6 2v8M2 6h8"/></svg>', MOVE = '<svg viewBox="0 0 12 12"><path d="M6 1v10M1 6h10M4.5 2.5L6 1l1.5 1.5M4.5 9.5L6 11l1.5-1.5M2.5 4.5L1 6l1.5 1.5M9.5 4.5L11 6 9.5 7.5"/></svg>';
function handles(t) {
  const out = [], a = own(t.rows[0].getBoundingClientRect()), last = t.rows[t.rows.length - 1].getBoundingClientRect(), b = own(last);
  const btn = (cls, name, x, y, html, down) => { const h = at(el('button', { type: 'button', className: cls, 'aria-label': name, title: name, tabIndex: -1 }), x, y); h.innerHTML = html; h.onmousedown = down; out.push(h); };
  btn('tmove', 'Move or select the table', a.x - 21, a.y - 21, MOVE, (e) => dragMove(e, t));
  btn('tsize', 'Resize the table', b.x + b.w - 1, b.y + b.h - 1, '', (e) => dragSize(e, t));
  if (near) {
    const g = gridOf(t), add = (op, cell) => (e) => { e.preventDefault(); e.stopPropagation(); setSel({ p: cell.querySelector('p'), o: 0 }); tableOp(op); near = null; hot = tableNow(); paint(); };
    if (near.row != null) { const i = near.row, r = own(t.rows[Math.min(i, t.rows.length - 1)].getBoundingClientRect()), y = i < t.rows.length ? r.y : r.y + r.h; btn('tadd', 'Insert a row here', a.x - 19, y - 8, PLUS, i < t.rows.length ? add('above', g[i][0]) : add('below', g[i - 1][0])); }
    if (near.col != null) { const i = near.col, cols = getCols(t), x = cols.slice(0, i).reduce((p, c) => p + c, 0) * PT; btn('tadd', 'Insert a column here', a.x + x - 8, a.y - 19, PLUS, i < cols.length ? add('left', g[0][i]) : add('right', g[0][i - 1])); }
  }
  return out;
}
export function paint() {
  if (busy || !D.doc) return;
  const cells = E.cells?.filter((c) => c.isConnected) || [], t = !E.locked && (hot?.isConnected ? hot : tableNow());
  stack.classList.toggle('cellsel', cells.length > 0);
  ui.replaceChildren(...cells.map((c) => box('csel', c.getBoundingClientRect())), ...(t && E.root.contains(t) && t.rows.length ? handles(t) : []));
}
function hover(e) {
  if (busy || e.buttons || !D.doc) return;
  if (e.target.closest('#tblui')) return;
  const p = E.locked ? null : probe(e.clientX, e.clientY), was = hot, wasNear = JSON.stringify(near);
  stack.classList.toggle('colres', p?.k === 'col'); stack.classList.toggle('rowres', p?.k === 'row');
  // Stay with a table while the pointer travels to its handles.
  if (p) hot = p.t; else if (hot?.isConnected) { const r = hot.getBoundingClientRect(); if (e.clientX < r.left - 34 || e.clientX > r.right + 24 || e.clientY < r.top - 34 || e.clientY > r.bottom + 24) hot = null; }
  near = null;
  if (hot?.isConnected) {
    const r = hot.getBoundingClientRect(), z = V.zoom, close = (list, v, lim) => { let k = -1, d = lim; list.forEach((q, i) => { if (Math.abs(q - v) < d) { d = Math.abs(q - v); k = i; } }); return k < 0 ? null : k; };
    if (e.clientX < r.left + 6 && e.clientX > r.left - 30) { const ys = [...hot.rows].map((q) => q.getBoundingClientRect().top); ys.push(hot.rows[hot.rows.length - 1].getBoundingClientRect().bottom); const i = close(ys, e.clientY, 7); if (i) near = { row: i }; }
    else if (e.clientY < r.top + 6 && e.clientY > r.top - 30) { let x = r.left; const xs = [x, ...getCols(hot).map((c) => (x += c * PT * z))], i = close(xs, e.clientX, 9); if (i) near = { col: i }; }
  }
  if (was !== hot || wasNear !== JSON.stringify(near)) paint();
}
/* ---------- drawing a table by hand ---------- */

let tool = null;
export const penNow = () => tool;
export function tablePen(k) { tool = tool === k ? null : k; stack.classList.toggle('tpen', tool === 'draw'); stack.classList.toggle('trub', tool === 'rub'); return tool; }
addEventListener('keydown', (e) => { if (e.key === 'Escape' && tool) { e.stopImmediatePropagation(); e.preventDefault(); tablePen(tool); document.dispatchEvent(new Event('tpen')); } }, true);
const sums = (l) => l.reduce((a, v) => (a.push(a[a.length - 1] + v), a), [0]);
const blankOf = (c) => { const p = c.querySelector('p'), td = dressCell(el('td'), { ...J(c, 'c'), cs: null, rs: null }); td.append(renderP({ ...J(p, 'p'), pb: null, list: null, sec: null, gen: null, runs: [] })); return td; };
/** A line down the table at x points, through rows a to b. */
function cutDown(t, x, a, b) {
  const cols = getCols(t), e = sums(cols); let k = e.findIndex((v) => Math.abs(v - x) < 5);
  if (k === 0 || k === cols.length) return false;
  if (k < 0) { const j = e.findIndex((v) => v > x) - 1; if (j < 0) return false; new Set(gridOf(t).map((r) => r[j])).forEach((c) => c && c.colSpan++); cols.splice(j, 1, x - e[j], e[j + 1] - x); setCols(t, cols.map((v) => +v.toFixed(2))); k = j + 1; }
  let did = false; const g = gridOf(t);
  for (const c of new Set(g.slice(a, b + 1).flat())) { const row = g.find((r) => r.includes(c)), x0 = row.indexOf(c), s = c.colSpan; if (x0 >= k || x0 + s <= k) continue; const n = blankOf(c); n.rowSpan = c.rowSpan; n.colSpan = x0 + s - k; c.colSpan = k - x0; c.after(n); did = true; }
  return did;
}
/** A line across the table at y pixels from its top, through columns a to b. */
function cutAcross(t, y, a, b) {
  const hs = [...t.rows].map((r) => r.getBoundingClientRect().height / V.zoom), e = sums(hs), body = t.tBodies[0]; let k = e.findIndex((v) => Math.abs(v - y) < 6);
  if (k === 0 || k === hs.length) return false;
  if (k < 0) { const j = e.findIndex((v) => v > y) - 1; if (j < 0) return false; new Set(gridOf(t)[j]).forEach((c) => c.rowSpan++); const tr = el('tr'); body.rows[j].after(tr); setRow(body.rows[j], (y - e[j]) / PT); setRow(tr, (e[j + 1] - y) / PT); k = j + 1; }
  let did = false;
  for (const c of new Set(gridOf(t).flatMap((r) => r.slice(a, b + 1)))) { const g = gridOf(t), y0 = g.findIndex((r) => r.includes(c)), x0 = g[y0].indexOf(c), s = c.rowSpan; if (y0 >= k || y0 + s <= k) continue; const n = blankOf(c); n.colSpan = c.colSpan; n.rowSpan = y0 + s - k; c.rowSpan = k - y0; body.rows[k].insertBefore(n, g[k].slice(x0 + c.colSpan).find((q) => q && q.parentNode === body.rows[k]) || null); did = true; }
  return did;
}
/** Rub out the line nearest the pointer by joining the cells on both sides of it. */
function rubLine(t, x, y) {
  const near = (dx, dy) => host(document.elementFromPoint(x + dx, y + dy)); let a = null, b = null;
  for (const d of [5, 9]) for (const [dx, dy] of [[d, 0], [0, d]]) { if (a) break; const p = near(-dx, -dy), q = near(dx, dy); if (p && q && p !== q && p.closest('table') === t && q.closest('table') === t) { a = p; b = q; } }
  if (!a) return false; setSel({ p: a.querySelector('p'), o: 0 }); pickCells([a, b]); tableOp('merge'); return true;
}
function penDown(e) {
  e.preventDefault(); e.stopPropagation(); const t = host(e.target)?.closest('table'), x0 = e.clientX, y0 = e.clientY, sheet = [...document.querySelectorAll('.sheet')].map((s) => s.getBoundingClientRect()).find((r) => x0 >= r.left && x0 <= r.right && y0 >= r.top && y0 <= r.bottom); if (!sheet) return;
  if (tool === 'rub') { if (!t || !rubLine(t, x0, y0)) document.dispatchEvent(new CustomEvent('tpen', { detail: 'Click on the line you want to rub out.' })); return; }
  const ghost = stack.appendChild(el('div', { className: 'tghost' })), lim = t ? t.getBoundingClientRect() : sheet, clamp = (v, a, b) => Math.max(a, Math.min(b, v)); let x = x0, y = y0, kind = null;
  const mv = (m) => { x = clamp(m.clientX, lim.left, lim.right); y = clamp(m.clientY, lim.top, lim.bottom); const dx = Math.abs(x - x0), dy = Math.abs(y - y0); kind = dx < 6 && dy < 6 ? null : t ? (dx > dy ? 'h' : 'v') : 'box'; const r = kind === 'h' ? { left: Math.min(x0, x), top: y0, width: dx, height: 0 } : kind === 'v' ? { left: x0, top: Math.min(y0, y), width: 0, height: dy } : { left: Math.min(x0, x), top: Math.min(y0, y), width: dx, height: dy }, q = own(r); ghost.style.cssText = `left:${q.x}px;top:${q.y}px;width:${q.w}px;height:${q.h}px`; };
  const up = () => {
    removeEventListener('mousemove', mv, true); removeEventListener('mouseup', up, true); ghost.remove(); if (!kind) return;
    if (kind === 'box') {
      const w = Math.abs(x - x0) / V.zoom / PT, h = Math.abs(y - y0) / V.zoom / PT, top = Math.min(y, y0); if (w < 20 || h < 10) return;
      const ps = [...E.root.children].filter((n) => n.nodeName === 'P' && !n.dataset.note), at = ps.filter((p) => p.getBoundingClientRect().top <= top + 4).pop() || ps[0]; setSel({ p: at, o: at.textContent.length }); E.hold = true; insertTable(1, 1); E.hold = false;
      const n = tableNow(); if (!n) return; const room = roomFor(n), il = Math.max(0, (Math.min(x, x0) - at.getBoundingClientRect().left) / V.zoom / PT), wd = Math.min(w, room); setCols(n, [+wd.toFixed(2)]); dressTable(n, { ...J(n, 't'), il: il > 4 && il + wd <= room + 1 ? +il.toFixed(1) : null }); setRow(n.rows[0], h); return commit();
    }
    const r = t.getBoundingClientRect(), hit = (list, a, b) => { const o = []; list.forEach((v, i) => { if (v[1] > a + 4 && v[0] < b - 4) o.push(i); }); return [o[0] ?? 0, o[o.length - 1] ?? 0]; };
    let ok; if (kind === 'v') { const [a, b] = hit([...t.rows].map((q) => { const s = q.getBoundingClientRect(); return [s.top, s.bottom]; }), Math.min(y, y0), Math.max(y, y0)); ok = cutDown(t, (x0 - r.left) / V.zoom / PT, a, b); }
    else { const e = sums(getCols(t)).map((v) => r.left + v * PT * V.zoom), [a, b] = hit(e.slice(1).map((v, i) => [e[i], v]), Math.min(x, x0), Math.max(x, x0)); ok = cutAcross(t, (y0 - r.top) / V.zoom, a, b); }
    if (ok) { setSel({ p: t.querySelector('p'), o: 0 }); commit(); }
  };
  addEventListener('mousemove', mv, true); addEventListener('mouseup', up, true);
}
function press(e) {
  if (e.button || !D.doc || e.target.closest('#tblui,#grips')) return;
  if (tool && !E.locked) return penDown(e);
  const p = E.locked ? null : probe(e.clientX, e.clientY); if (!p) return;
  if (p.k === 'col') return dragCol(e, p);
  if (p.k === 'row') return dragRow(e, p);
  if (p.k === 'rows' || p.k === 'cols') { // choose rows or columns, extending while the button is down
    e.preventDefault(); e.stopPropagation();
    const pickTo = (td) => { const b = cellBox(p.t, p.td, td), g = b.g; pickCells([...new Set((p.k === 'rows' ? g.slice(b.y0, b.y1) : g.map((r) => r.slice(b.x0, b.x1))).flat())]); };
    setSel({ p: p.td.querySelector('p'), o: 0 }); pickTo(p.td);
    const r = p.t.getBoundingClientRect(), mv = (m) => { const td = host(document.elementFromPoint(p.k === 'rows' ? r.left + 9 : m.clientX, p.k === 'rows' ? m.clientY : r.top + 7)); if (td?.closest('table') === p.t) pickTo(td); }, up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
    addEventListener('mousemove', mv); addEventListener('mouseup', up); return;
  }
  // Dragging from one cell into another chooses whole cells.
  let on2 = false, last = p.td;
  const mv = (m) => { const td = host(document.elementFromPoint(m.clientX, m.clientY)); if (!td || td.closest('table') !== p.t || (td === last && !on2)) return; if (td === last) return; last = td; on2 = true; pickCells(cellBox(p.t, p.td, td).cells); };
  const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); if (on2) { const keep = [...(E.cells || [])]; setSel({ p: p.td.querySelector('p'), o: 0 }); pickCells(keep); } };
  addEventListener('mousemove', mv); addEventListener('mouseup', up);
}
export function initTables() {
  stack = $('stack'); ui = $('tblui');
  let f = 0, ev; stack.addEventListener('mousemove', (e) => { ev = e; f ||= requestAnimationFrame(() => { f = 0; hover(ev); }); });
  stack.addEventListener('mousedown', press, true);
  on('select', paint); onLayout(paint); void layout;
}

/* ---------- looks ---------- */

const HUES = { Grey: ['#7f7f7f', '#f2f2f2', '#bfbfbf'], Blue: ['#185abd', '#dbe9f8', '#9cc3ec'], Orange: ['#c55a11', '#fbe4d5', '#f4b083'], Gold: ['#9a7400', '#fff2cc', '#ffd966'], Green: ['#4a7c2c', '#e2efd9', '#a8d08d'], Teal: ['#14624f', '#dcefe6', '#a8d3bf'] };
export const TSTYLES = [
  { id: 'TableGrid', name: 'Table Grid', border: 'grid', color: '#404040' },
  { id: 'PlainTable1', name: 'Plain Table 1', border: 'grid', color: '#bfbfbf', hb: true, tb: true, fb: true, bf: '#f2f2f2' },
  { id: 'PlainTable2', name: 'Plain Table 2', border: 'lines', color: '#7f7f7f', hb: true, tb: true, fb: true },
  { id: 'PlainTable4', name: 'Plain Table 4', border: 'none', hb: true, tb: true, fb: true, bf: '#f2f2f2' },
  ...Object.entries(HUES).flatMap(([n, [a, b, c]]) => [
    { id: `GridTable1Light${n}`, name: `Grid Table 1 Light, ${n}`, border: 'grid', color: c, hb: true, tb: true, fb: true },
    { id: `GridTable4${n}`, name: `Grid Table 4, ${n}`, border: 'grid', color: c, hf: a, hc: '#ffffff', hb: true, bf: b, tb: true, fb: true },
    { id: `ListTable3${n}`, name: `List Table 3, ${n}`, border: 'box', color: a, hf: a, hc: '#ffffff', hb: true, tb: true, fb: true },
    { id: `ListTable6${n}`, name: `List Table 6, ${n}`, border: 'lines', color: a, hc: a, hb: true, bf: b, tb: true, fb: true },
  ]),
];
/** A small drawing of a table style. */
export function styleFace(s) {
  const c = s.color || '#bfbfbf', row = (y, f) => (f ? `<path d="M2 ${y}h60v9H2z" fill="${f}"/>` : ''), ink = (y, k) => [6, 27, 48].map((x, i) => `<path d="M${x} ${y + 4.5}h10" stroke="${k || '#6b6b6b'}" stroke-width="${i && !k ? 1 : 1.8}"/>`).join('');
  const h = s.border === 'grid' || s.border === 'lines', v = s.border === 'grid', o = s.border === 'grid' || s.border === 'box';
  const t = document.createElement('template');
  t.innerHTML = `<svg class="mini-art" width="64" height="50" viewBox="0 0 64 50"><path d="M0 0h64v50H0z" fill="#fff"/>${row(2, s.hf)}${row(11, s.bf)}${row(29, s.bf)}${ink(2, s.hc || '#333')}${[11, 20, 29, 38].map((y) => ink(y)).join('')}<g stroke="${c}" fill="none">${h ? '<path d="M2 11h60M2 20h60M2 29h60M2 38h60M2 2h60M2 47h60"/>' : ''}${v ? '<path d="M22 2v45M42 2v45"/>' : ''}${o ? '<path d="M2 2h60v45H2z"/>' : ''}</g></svg>`;
  return t.content.firstChild;
}
