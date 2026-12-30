// Operations on tables, notes, contents lists, citations, comments, changes and merges.
import { describe } from './review.js';
import { D, el, J, clean, PT, hooks, pageText, renderBlocks, renderP, renderTable, markRow, renderRun, dress, dressP, dressTable, dressCell, setCols, getCols, placeObject, readBlocks, readP, settle, styleOf, textOf, roman, renumber, FMT } from './model.js';
import { E, getSel, setSel, pickCells, commit, insertRuns, insertBlocks, insertText, plen, ptext, paras, paraOf, eachRun, runAt, rangeOf, removeSpan, mark, tidy, formatPara, reveal } from './editor.js';
import { V, pageOf, geo, layout } from './layout.js';

export const X = () => (D.doc.extra && typeof D.doc.extra === 'object' && !Array.isArray(D.doc.extra) ? D.doc.extra : (D.doc.extra = {}));
export const bodyParas = () => [...E.body.querySelectorAll('p:not([data-note])')];
export const headings = () => bodyParas().filter((p) => styleOf(p.dataset.s).ol != null && !p.dataset.gen && p.textContent.trim()).map((p) => ({ p, lvl: styleOf(p.dataset.s).ol, text: p.textContent.trim() }));

/* ---------- tables ---------- */

export const cellNow = () => getSel().start.p.closest('td');
export const tableNow = () => cellNow()?.closest('table');
export function insertTable(r, c) {
  const g = geo(), room = (E.root.clientWidth && cellNow() ? cellNow().clientWidth - 16 : g.cw) / PT;
  insertBlocks([{ k: 'table', border: 'grid', header: r > 1, cols: Array(c).fill(+(room / c).toFixed(2)), rows: Array.from({ length: r }, () => Array.from({ length: c }, () => ({ blocks: [{ k: 'p', sa: 0 }] }))) }]);
  const s = getSel().start.p, t = s.previousElementSibling?.nodeName === 'TABLE' ? s.previousElementSibling : E.root.querySelector('table:last-of-type');
  const p = t?.querySelector('p');
  if (p) setSel({ p, o: 0 });
}
/** grid[row][col] = the cell that covers that slot */
export function gridOf(t) {
  const g = [];
  [...t.rows].forEach((r, y) => { g[y] ||= []; let x = 0; for (const c of r.cells) { while (g[y][x]) x++; for (let i = 0; i < c.rowSpan; i++) for (let j = 0; j < c.colSpan; j++) (g[y + i] ||= [])[x + j] = c; x += c.colSpan; } });
  return g;
}
const spot = (g, c) => { for (let y = 0; y < g.length; y++) { const x = g[y].indexOf(c); if (x >= 0) return [y, x]; } return [0, 0]; };
const blank = (like) => { const td = dressCell(el('td'), like ? { ...J(like, 'c') } : {}); const from = like?.querySelector('p'); td.append(renderP({ ...(from ? J(from, 'p') : { sa: 0 }), pb: null, list: null, runs: [] })); return td; };
/** The cells the selection touches, in the table the caret is in. */
export const chosen = (t = tableNow()) => [...new Set([...paras(), getSel().end.p].map((p) => { let c = p.closest('td'); while (c && c.closest('table') !== t) c = c.parentNode.closest('td'); return c; }))].filter(Boolean);
export const allCells = (t) => [...t.rows].flatMap((r) => [...r.cells]);
/** Every cell in the rectangle two cells span, grown until no merged cell is cut. */
export function cellBox(t, a, b) {
  const g = gridOf(t); let [y0, x0, y1, x1] = [1e9, 1e9, 0, 0], was;
  const add = (k) => { const [y, x] = spot(g, k); y0 = Math.min(y0, y); x0 = Math.min(x0, x); y1 = Math.max(y1, y + k.rowSpan); x1 = Math.max(x1, x + k.colSpan); };
  add(a); add(b);
  do { was = [y0, x0, y1, x1].join(); for (let i = y0; i < y1; i++) for (let j = x0; j < x1; j++) if (g[i]?.[j]) add(g[i][j]); } while (was !== [y0, x0, y1, x1].join());
  return { cells: [...new Set(g.slice(y0, y1).flatMap((r) => r.slice(x0, x1)))].filter(Boolean), y0, x0, y1, x1, g };
}
export function selectTable(what) {
  const t = tableNow(), c = cellNow(); if (!t) return;
  if (what === 'table') return pickCells(allCells(t));
  if (what === 'cell') return pickCells([c]);
  const ch = chosen(t), b = cellBox(t, ch[0], ch[ch.length - 1]), { g } = b;
  pickCells(what === 'row' ? [...new Set(g.slice(b.y0, b.y1).flat())] : [...new Set(g.flatMap((r) => r.slice(b.x0, b.x1)))]);
}
/** Delete or Backspace with whole cells chosen: a whole table goes, and Backspace also takes whole rows or columns. */
E.onEraseCells = (back) => {
  const c = E.cells, t = c[0].closest('table'), all = allCells(t);
  if (c.length === all.length) { tableOp('delete'); return true; }
  if (!back || D.doc.track) return false;
  const b = cellBox(t, c[0], c[c.length - 1]);
  if (b.x1 - b.x0 === b.g[0].length) { tableOp('delrow'); return true; }
  if (b.y1 - b.y0 === b.g.length) { tableOp('delcol'); return true; }
  return false;
};
export function splitCell(n, m) {
  const t = tableNow(), c = cellNow(); if (!t) return;
  const cols = getCols(t), body = t.tBodies[0], [y, x] = spot(gridOf(t), c);
  if (c.colSpan < m) {
    const add = m - c.colSpan, at = x + c.colSpan - 1, w = cols[at];
    new Set(gridOf(t).map((r) => r[at])).forEach((k) => { if (k !== c) k.colSpan += add; });
    cols.splice(at, 1, ...Array(add + 1).fill(w / (add + 1))); c.colSpan = m; setCols(t, cols);
  }
  if (c.rowSpan < n) {
    const add = n - c.rowSpan, at = y + c.rowSpan - 1;
    new Set(gridOf(t)[at]).forEach((k) => { if (k !== c) k.rowSpan += add; });
    for (let i = 0; i < add; i++) body.insertBefore(el('tr'), body.rows[at + 1] || null);
    c.rowSpan = n;
  }
  const parts = (len, k) => Array.from({ length: k }, (_, i) => Math.floor((len * (i + 1)) / k) - Math.floor((len * i) / k));
  const g = gridOf(t), hs = parts(c.rowSpan, n), ws = parts(c.colSpan, m), end = x + c.colSpan;
  let oy = 0;
  hs.forEach((h, i) => {
    const row = body.rows[y + oy], next = g[y + oy].slice(end).find((k) => k.parentNode === row) || null;
    ws.forEach((w, j) => { const k = i || j ? blank(c) : c; k.rowSpan = h; k.colSpan = w; if (k !== c) row.insertBefore(k, next); });
    oy += h;
  });
  setSel({ p: c.querySelector('p'), o: 0 }); commit();
}
export function splitTable() {
  const t = tableNow(), c = cellNow(); if (!t) return;
  const y = spot(gridOf(t), c)[0];
  if (!y) { const p = renderP({ runs: [] }); t.before(p); setSel({ p, o: 0 }); return commit(); }
  if (gridOf(t)[y].some((k, x) => gridOf(t)[y - 1][x] === k)) return 'A merged cell crosses this row. Split it first.';
  const n = t.cloneNode(false), p = renderP({ runs: [] });
  n.append(t.querySelector('colgroup').cloneNode(true), el('tbody')); n.tBodies[0].append(...[...t.rows].slice(y));
  dressTable(n, { ...J(t, 't'), header: false }); t.after(p, n); setSel({ p, o: 0 }); commit();
}
export function evenRows() {
  const t = tableNow(); if (!t) return;
  const ch = chosen(t), b = cellBox(t, ch[0], ch[ch.length - 1]), rows = [...t.rows].slice(...(ch.length > 1 ? [b.y0, b.y1] : [])), h = rows.reduce((a, r) => a + r.offsetHeight, 0) / rows.length / PT;
  rows.forEach((r) => setRow(r, h)); commit();
}
export function autoFit(kind) {
  const t = tableNow(); if (!t) return;
  const g = gridOf(t), cols = getCols(t), room = (t.parentNode.closest('td') || E.root).clientWidth / PT;
  if (kind === 'window') { const sum = cols.reduce((a, b) => a + b, 0), gg = geo(), w = t.parentNode.closest('td') ? room : gg.cw / PT; setCols(t, cols.map((c) => (c * w) / sum)); }
  else {
    // The width each column's text would take on one line, shared out if that is too wide.
    const r = document.createRange(), want = cols.map(() => 24);
    const keep = t.style.cssText; t.style.tableLayout = 'auto'; t.style.width = 'max-content'; t.style.maxWidth = 'none'; t.querySelector('colgroup').style.display = 'none';
    g.forEach((row) => row.forEach((c, x) => { if (c && c.colSpan === 1) want[x] = Math.max(want[x], c.getBoundingClientRect().width / V.zoom / PT); })); void r;
    t.style.cssText = keep; t.querySelector('colgroup').style.display = '';
    const sum = want.reduce((a, b) => a + b, 0), lim = Math.max(geo().tw / PT, 40); setCols(t, sum > lim ? want.map((w) => (w * lim) / sum) : want);
  }
  commit();
}
export function setRow(tr, h) { if (h > 1) { tr.dataset.h = +h.toFixed(1); tr.style.height = `${tr.dataset.h}pt`; } else { delete tr.dataset.h; tr.style.height = ''; } }
export function toTable(sep) {
  const s = getSel(), ps = paras(s).filter((p) => p.parentNode === s.start.p.parentNode); if (s.empty || s.cells || !ps.length || s.start.p.closest('td')) return 'Select the lines to turn into a table first.';
  const split = (m) => { const out = [[]]; for (const r of m.runs) { if (r.t == null || r.f) { out[out.length - 1].push(r); continue; } r.t.split(sep).forEach((t, i) => { if (i) out.push([]); if (t) out[out.length - 1].push({ ...r, t: t.trim() || t }); }); } return out; };
  const rows = ps.map((p) => split(readP(p))), n = Math.max(...rows.map((r) => r.length));
  if (n > 40) return 'That makes more than 40 columns. Choose another separator.';
  const g = geo(), w = (g.cw) / PT / n;
  const t = renderTable({ k: 'table', border: 'grid', cols: Array(n).fill(w), rows: rows.map((r) => Array.from({ length: n }, (_, i) => ({ blocks: [{ k: 'p', sa: 0, runs: r[i] || [] }] }))) });
  ps[0].before(t); ps.forEach((p) => p.remove());
  if (t.nextElementSibling?.nodeName !== 'P') t.after(renderP({ runs: [] }));
  setSel({ p: t.querySelector('p'), o: 0 }); commit();
}
export function toText(sep) {
  const t = tableNow(); if (!t) return;
  const out = [...t.rows].map((r) => ({ runs: [...r.cells].flatMap((c, i) => [...(i ? [{ t: sep }] : []), ...readBlocks(c).filter((b) => b.k === 'p').flatMap((b, j) => [...(j ? [{ br: 'line' }] : []), ...b.runs])]) })).map(renderP);
  t.before(...out); t.remove(); setSel({ p: out[0], o: 0 }); commit();
}
/** =SUM(ABOVE), =A1*B2, =AVERAGE(A1:A4) and the like, worked out from the figures in the table. */
export function calc(src, cell) {
  const t = cell?.closest('table');
  const g = t ? gridOf(t) : [], [y, x] = t ? spot(g, cell) : [0, 0], read = (c) => { if (!c || c === cell) return null; const s = c.textContent.replace(/[^\d.()-]/g, ''), v = parseFloat(s.replace(/[()]/g, '')); return isNaN(v) ? null : /^\(.*\)$/.test(s) ? -v : v; };
  const at = (a) => { const m = a.match(/^([A-Z]+)(\d+)$/i); let c = 0; for (const l of m[1].toUpperCase()) c = c * 26 + l.charCodeAt(0) - 64; return [m[2] - 1, c - 1]; };
  const run = (cells) => { const o = []; for (const c of cells) { const v = read(c); if (v == null) { if (o.length) break; } else o.push(v); } return o; };
  const list = (a) => a.split(/[,;]/).flatMap((q) => { q = q.trim(); const d = q.toUpperCase();
    if (d === 'ABOVE') return run(g.slice(0, y).reverse().map((r) => r[x])); if (d === 'BELOW') return run(g.slice(y + 1).map((r) => r[x])); if (d === 'LEFT') return run(g[y].slice(0, x).reverse()); if (d === 'RIGHT') return run(g[y].slice(x + 1));
    const m = q.match(/^([A-Z]+\d+):([A-Z]+\d+)$/i); if (m) { const [a1, b1] = at(m[1]), [a2, b2] = at(m[2]); return [...new Set(g.slice(Math.min(a1, a2), Math.max(a1, a2) + 1).flatMap((r) => r.slice(Math.min(b1, b2), Math.max(b1, b2) + 1)))].map(read).filter((v) => v != null); }
    const v = math(q); return v == null ? [] : [v]; });
  const FN = { SUM: (l) => l.reduce((a, b) => a + b, 0), AVERAGE: (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : 0), COUNT: (l) => l.length, MAX: (l) => Math.max(...l), MIN: (l) => Math.min(...l), PRODUCT: (l) => l.reduce((a, b) => a * b, 1), ABS: ([a]) => Math.abs(a), INT: ([a]) => Math.trunc(a), ROUND: ([a, b = 0]) => +a.toFixed(b) };
  function math(s) { // a small arithmetic reader: numbers, cells, functions, + - * / ^ ( )
    const k = s.match(/\d*\.?\d+%?|[A-Z]+\d+(?::[A-Z]+\d+)?|[A-Z]+|[-+*/^(),;:]/gi) || []; let i = 0;
    const atom = () => { const q = k[i++]; if (q === '-') return -atom(); if (q === '(') { const v = sum(); if (k[i++] !== ')') throw 0; return v; } if (/^[\d.]/.test(q)) return q.endsWith('%') ? parseFloat(q) / 100 : parseFloat(q); if (FN[q?.toUpperCase()] && k[i] === '(') { let d = 0, a = ''; do { if (k[i] === '(') d++; if (k[i] === ')') d--; a += k[i++]; if (i > k.length) throw 0; } while (d); return FN[q.toUpperCase()](list(a.slice(1, -1))); } if (/^[A-Z]+\d+$/i.test(q)) { const [r, c] = at(q); if (!g[r]?.[c]) throw 0; return read(g[r][c]) ?? 0; } throw 0; };
    const pow = () => { const v = atom(); return k[i] === '^' ? (i++, v ** pow()) : v; }, mul = () => { let v = pow(); while (/^[*/]$/.test(k[i] || '')) v = k[i++] === '*' ? v * pow() : v / pow(); return v; };
    const sum = () => { let v = mul(); while (/^[-+]$/.test(k[i] || '')) v = k[i++] === '+' ? v + mul() : v - mul(); return v; };
    const v = sum(); if (i < k.length) throw 0; return v;
  }
  const [, f, pic] = src.match(/^=?\s*(.*?)\s*(?:\\#\s*"([^"]*)"\s*)?$/) || [];
  try { const v = math(f); if (!isFinite(v)) return '!Zero divide'; const dp = pic ? (pic.match(/\.(0+)/)?.[1].length || 0) : null, n = dp == null ? String(+v.toFixed(6)) : (/,/.test(pic) ? v.toLocaleString('en', { minimumFractionDigits: dp, maximumFractionDigits: dp }) : v.toFixed(dp)); return pic ? (pic.match(/^[^#0.,]*/)[0] + n + (/%$/.test(pic) ? '%' : '')) : n; } catch { return '!Syntax error'; }
}
/** Rows left without a cell of their own go, and what reached over them gets shorter. */
function tight(t) { for (let i = t.rows.length - 1; i >= 0; i--) { const r = t.rows[i]; if (r.cells.length) continue; new Set(gridOf(t)[i]).forEach((k) => { if (k.rowSpan > 1) k.rowSpan--; }); r.remove(); } }
export function tableOp(op) {
  const c = cellNow(), t = tableNow();
  if (!t || E.locked) return;
  const g = gridOf(t), [y, x] = spot(g, c), w = g[0].length, body = t.tBodies[0], cols = getCols(t);
  let to = c;
  if (op === 'above' || op === 'below') {
    const at = op === 'above' ? y : y + c.rowSpan, tr = el('tr');
    for (let j = 0; j < w; j++) {
      const a = g[at - 1]?.[j], b = g[at]?.[j];
      if (a && a === b) { if (g[at].indexOf(a) === j) a.rowSpan++; continue; }
      tr.append(blank(g[y][j]));
    }
    body.insertBefore(tr, body.rows[at] || null);
    to = tr.cells[0] || c;
  } else if (op === 'left' || op === 'right') {
    const at = op === 'left' ? x : x + c.colSpan, done = new Set();
    g.forEach((r, i) => {
      const a = r[at - 1], b = r[at];
      if (a && a === b) { if (!done.has(a)) { done.add(a); a.colSpan++; } return; }
      const next = r.slice(at).find((k) => k.parentNode === body.rows[i]);
      const n = blank(a || b);
      body.rows[i].insertBefore(n, next || null);
      if (i === y) to = n;
    });
    const total = cols.reduce((a, b) => a + b, 0), nw = cols[Math.min(at, cols.length - 1)];
    cols.splice(at, 0, nw);
    setCols(t, cols.map((v) => (v * total) / (total + nw)));
  } else if (op === 'delrow') {
    const n = Math.max(...chosen(t).map((k) => spot(g, k)[0] + k.rowSpan)) - y;
    if (n >= t.rows.length) return tableOp('delete');
    for (let i = y + n - 1; i >= y; i--) {
      const G = gridOf(t);
      new Set(G[i]).forEach((k) => {
        if (k.rowSpan > 1) {
          const [ky, kx] = spot(G, k);
          if (ky === i) { const nr = body.rows[i + 1], nx = G[i + 1]?.slice(kx + k.colSpan).find((q) => q.parentNode === nr); k.rowSpan--; nr?.insertBefore(k, nx || null); } else k.rowSpan--;
        }
      });
      body.rows[i].remove();
    }
    to = body.rows[Math.min(y, body.rows.length - 1)].cells[0];
  } else if (op === 'delcol') {
    const at = chosen(t).map((k) => [spot(g, k)[1], k.colSpan]), x0 = Math.min(...at.map((a) => a[0])), n = Math.max(...at.map((a) => a[0] + a[1])) - x0;
    if (n >= w) return tableOp('delete');
    for (let i = 0; i < n; i++) new Set(gridOf(t).map((r) => r[x0])).forEach((k) => { if (k.colSpan > 1) k.colSpan--; else k.remove(); });
    cols.splice(x0, n); setCols(t, cols);
    tight(t);
    to = gridOf(t)[y]?.[Math.min(x0, cols.length - 1)] || t.querySelector('td');
  } else if (op === 'delete') {
    let q = t.nextElementSibling;
    if (q?.nodeName !== 'P') { q = renderP({ runs: [] }); t.after(q); }
    t.remove(); setSel({ p: q, o: 0 }); return commit();
  } else if (op === 'merge') {
    const picked = chosen(t);
    if (picked.length < 2) return 'Select two or more cells first.';
    const { y0, x0, y1, x1 } = cellBox(t, picked[0], picked[picked.length - 1]);
    const keep = g[y0][x0], rest = new Set(g.slice(y0, y1).flatMap((r) => r.slice(x0, x1))); rest.delete(keep);
    rest.forEach((k) => { if (k.textContent || k.querySelector('.atom')) { if (!keep.textContent && !keep.querySelector('.atom')) keep.replaceChildren(); keep.append(...k.children); } k.remove(); });
    keep.colSpan = x1 - x0; keep.rowSpan = y1 - y0; to = keep; tight(t);
  } else if (op === 'split') {
    if (c.colSpan * c.rowSpan === 1) {
      const half = cols[x] / 2; cols.splice(x, 1, half, half);
      new Set(g.map((r) => r[x])).forEach((k) => { if (k !== c) k.colSpan++; });
      c.after(blank(c)); setCols(t, cols);
    } else {
      const { rowSpan: rs, colSpan: cs } = c; c.rowSpan = c.colSpan = 1;
      for (let i = 0; i < rs; i++) { const nx = g[y + i].slice(x + cs).find((k) => k.parentNode === body.rows[y + i]); for (let j = i ? 0 : 1; j < cs; j++) body.rows[y + i].insertBefore(blank(c), nx || null); }
    }
  } else if (op === 'even') setCols(t, cols.map(() => cols.reduce((a, b) => a + b, 0) / cols.length));
  const p = to.querySelector('p');
  if (p) setSel({ p, o: op === 'merge' ? plen(p) : 0 });
  commit();
}
export function tableSet(patch) { const t = tableNow(); if (t) { dressTable(t, { ...J(t, 't'), ...patch }); commit(); } }
export function cellSet(patch) {
  const t = tableNow(); if (!t) return;
  const keep = E.cells;
  chosen(t).forEach((c) => dressCell(c, { ...J(c, 'c'), ...(typeof patch === 'function' ? patch(c, J(c, 'c')) : patch), cs: c.colSpan, rs: c.rowSpan }));
  E.cells = keep; commit();
}
export function tabCell(back) {
  const t = tableNow(), all = [...t.querySelectorAll('td')].filter((c) => c.closest('table') === t), i = all.indexOf(cellNow()) + (back ? -1 : 1);
  if (i < 0) return;
  if (i >= all.length) { tableOp('below'); return; }
  const ps = all[i].querySelectorAll('p'), q = ps[ps.length - 1];
  setSel({ p: ps[0], o: 0 }, { p: q, o: plen(q) });
}
export function sortParas(kind, down) {
  const c = cellNow(), cmp = (a, b) => { const r = kind === 'number' ? (parseFloat(a.replace(/[^\d.-]/g, '')) || 0) - (parseFloat(b.replace(/[^\d.-]/g, '')) || 0) : kind === 'date' ? (Date.parse(a) || 0) - (Date.parse(b) || 0) : a.localeCompare(b, undefined, { numeric: true }); return down ? -r : r; };
  if (c) {
    const t = tableNow(), g = gridOf(t), x = spot(g, c)[1], from = J(t, 't').header ? 1 : 0;
    if ([...t.querySelectorAll('td')].some((k) => k.rowSpan > 1)) return "Rows can't be sorted while cells are merged downwards.";
    const rows = [...t.rows].slice(from).map((r, i) => [g[i + from][x]?.textContent || '', r]).sort((a, b) => cmp(a[0], b[0]));
    t.tBodies[0].append(...rows.map((r) => r[1]));
  } else {
    let ps = paras().filter((p) => p.parentNode === paras()[0].parentNode);
    if (ps.length < 2) return 'Select the paragraphs to sort first.';
    const mark = document.createComment(''); ps[0].before(mark);
    ps = ps.sort((a, b) => cmp(a.textContent, b.textContent)); mark.after(...ps); mark.remove();
    setSel({ p: ps[0], o: 0 }, { p: ps[ps.length - 1], o: plen(ps[ps.length - 1]) });
  }
  commit();
}

/* ---------- objects ---------- */

export function insertObject(id) { insertRuns([{ obj: id }]); commit(); return E.root.querySelector(`[data-o="${id}"]`); }
hooks.repaint = (root) => { for (const e of root.querySelectorAll('.obj')) { const o = D.doc.objs[e.dataset.o]; if (o && (o.kind === 'group' || o.data?.blocks || o.data?.view)) placeObject(e, o); } };
export function setObject(id, patch, quiet) {
  const was = D.doc.objs[id], now = { ...was, ...patch };
  // A copy kept from Word is right only until the object changes here.
  if (now.data?.raw && was.kind !== 'kept' && (patch.data || (/^(shape|textbox|art|group)$/.test(was.kind) && ['w', 'h', 'rot', 'fh', 'fv'].some((k) => k in patch)))) { const { raw, view, ...d } = now.data; now.data = d; }
  if (now.wrap === 'both' && 'x' in patch) now.ax = null; if (now.wrap === 'both' && 'y' in patch) now.ay = null;
  D.doc.objs[id] = now;
  for (const e of document.querySelectorAll(`#stack [data-o="${CSS.escape(id)}"]`)) placeObject(e, D.doc.objs[id]);
  if (!quiet) commit();
}

/* ---------- notes ---------- */

const noteNo = (kind, i) => (kind === 'endnote' ? roman(i) : String(i));
export function notesBox() { return E.body.querySelector('.notes'); }
const tail = () => { let h = E.body; while (h.lastElementChild?.matches('.sec,.run')) h = h.lastElementChild; return h; };
export function syncNotes() {
  const refs = [...E.body.querySelectorAll('.noteref')].filter((r) => !r.closest('.notes'));
  let box = notesBox();
  if (!refs.length) { box?.remove(); return; }
  if (!box) { box = el('div', { className: 'notes' }); tail().append(box); } else if (box !== tail().lastElementChild) tail().append(box);
  const have = new Map([...box.querySelectorAll('p')].map((p) => [p.dataset.note, p]));
  const n = { footnote: 0, endnote: 0 }, order = { footnote: [], endnote: [] };
  for (const r of refs) {
    const id = r.dataset.note, note = (D.doc.notes[id] ||= { kind: 'footnote', runs: [] });
    const no = noteNo(note.kind, ++n[note.kind]);
    if (r.textContent !== no) r.textContent = no;
    let p = have.get(id);
    if (!p) { const nh = note.nh ? { nh: true } : {}, st = note.style && D.doc.styles.find((s) => s.id === note.style); p = renderP(st ? { style: st.id, ...nh, runs: note.runs } : { sa: 2, sb: 0, lh: 1, ...nh, runs: note.runs }); p.dataset.note = id; if (st) { p.dataset.styled = 1; p.style.setProperty('--np', `${(st.sa || 0) + (st.sb || 0)}pt`); for (const b of p.querySelectorAll('br.np')) b.after(el('span', { className: 'lead npg', contentEditable: 'false' })); } }
    p.dataset.no = no; have.delete(id);
    order[note.kind].push(p);
  }
  have.forEach((p) => p.remove());
  const want = [...order.footnote, ...order.endnote];
  if (want.some((p, i) => box.children[i] !== p)) box.replaceChildren(...want);
}
hooks.notes = syncNotes; // numbered before the step is kept, so that no second step follows
export function addNote(kind) {
  if (E.root !== E.body || getSel().start.p.dataset.note) return 'Notes go in the main text. Click there first.';
  let i = 1; while (D.doc.notes[`n${i}`]) i++;
  D.doc.notes[`n${i}`] = { kind, runs: [] };
  const s = getSel(); setSel(s.end);
  insertRuns([{ note: `n${i}` }]);
  syncNotes();
  const p = notesBox().querySelector(`[data-note="n${i}"]`);
  setSel({ p, o: 0 });
  commit(); layout(); reveal();
}
export function stepNote(dir) {
  const refs = [...E.body.querySelectorAll('.noteref')]; if (!refs.length) return 'There are no notes in this document.';
  const here = getSel().start, now = refs.findIndex((r) => { const q = document.createRange(); q.setStart(...[here.p, 0]); return q.comparePoint(r, 0) >= 0 && r.closest('p') !== here.p; });
  const r = refs[dir > 0 ? (now < 0 ? 0 : now) : Math.max(0, (now < 0 ? refs.length : now) - 1)];
  goTo(r);
}
export function goTo(node) {
  const p = paraOf(node); if (!p) return;
  if (node === p) setSel({ p, o: 0 });
  else { let o = 0; for (let c = p.firstChild; c && c !== node; c = c.nextSibling) o += c.nodeType === 3 ? c.length : c.classList?.contains('atom') || c.nodeName === 'BR' ? 1 : c.textContent.length; setSel({ p, o: o + 1 }); }
  node.scrollIntoView({ block: 'center' });
}

/* ---------- fields, contents, captions, references ---------- */

/** Replace the generated block `gen` at the caret, or refresh it where it already is. */
function generate(gen, build, insertNew) {
  if (!hooks.paged()) return hooks.onPaper(() => generate(gen, build, insertNew)); // a list of page numbers needs pages
  const old = [...E.body.querySelectorAll(`p[data-gen="${gen}"]`)];
  if (!old.length && !insertNew) return false;
  let first = old[0];
  if (!first) {
    let { p } = getSel().start;
    if (p.closest('table')) p = p.closest('table');
    if (p.dataset?.note) p = bodyParas().pop();
    if (p.nodeName === 'P' && !plen(p)) first = p; else { first = renderP({ runs: [] }); p.after(first); }
  }
  const marker = document.createComment(''), sec = old.map((p) => J(p, 'p').sec).find(Boolean); // the list may end in the paragraph that ends its section
  first.before(marker);
  old.forEach((p) => p.remove()); if (first.isConnected) first.remove();
  let next = marker.nextElementSibling;
  if (next?.nodeName !== 'P' && !sec) { next = renderP({ runs: [] }); marker.after(next); }
  // Page numbers are only right once the list itself takes up its room.
  for (let pass = 0; pass < 2; pass++) {
    const ps = build().map((p) => renderP({ ...p, gen })); // measured with the last version still in place
    while (marker.nextSibling?.dataset?.gen === gen) marker.nextSibling.remove();
    if (sec) dressP(ps[ps.length - 1], { ...J(ps[ps.length - 1], 'p'), sec });
    marker.after(...ps); layout();
    if (sec) next = ps[ps.length - 1];
  }
  marker.remove();
  setSel({ p: next, o: 0 });
  commit();
  return true;
}
const line = (text, page, lvl = 0, to = null, o = {}) => ({ sa: 3, sb: 0, il: lvl ? lvl * 14 : null, ...o, runs: [{ t: page === '' ? text : `${text}\t${page}`, ...(to ? { href: `#${to}` } : {}), ...o.run }] });
/** Looks for a contents list: how each level is set, the title above it, and what fills the gap. */
export const TOCS = { classic: { n: 'Classic', ld: 'dot' }, formal: { n: 'Formal', ld: 'dot', f: (l) => (l ? {} : { run: { b: true, caps: true }, sb: 6 }) }, modern: { n: 'Modern', ld: 'line', f: (l) => (l ? {} : { run: { b: true, color: '#185abd' }, sb: 8, bd: 'b', bdc: '#185abd', bdw: 0.75 }) }, simple: { n: 'Simple', ld: 'none', f: (l) => ({ il: l * 10 || null }) }, distinct: { n: 'Distinctive', ld: 'dash', f: (l) => (l ? { run: { i: true } } : { run: { b: true, size: 12 }, sb: 6 }) } };
const say = (t) => ({ sa: 3, sb: 0, runs: [{ t, i: true }] });
/** The look of a line of a list Word made, so that a new one matches it. */
const wordLook = (gen, id) => { const p = [...E.body.querySelectorAll(`p[data-gen="${gen}"][data-tabs]`)].find((x) => x.dataset.s === id); if (!p) return null; const { gen: _, sec, pb, pm, pc, ctl, ...d } = J(p, 'p'); return d; };
const wordLine = (d, text, page, to) => ({ ...d, runs: [{ t: `${text}${page === '' ? '' : `\t${page}`}`, href: `#${to}`, u: 'none' }] });
export function toc(insertNew) {
  const depth = X().tocDepth || 3;
const look = TOCS[X().tocLook] || TOCS.classic, title = X().tocTitle;
  E.body.dataset.ld = look.ld;
  const word = Array.from({ length: 9 }, (_, i) => wordLook('toc', `TOC${i + 1}`)), any = word.find(Boolean);
  return generate('toc', () => { const h = headings().filter((x) => x.lvl < depth), l = h.map((x) => { const w = word[x.lvl] || (any && { ...any, style: `TOC${x.lvl + 1}` }); if (w) return wordLine(w, `${x.p.dataset.mk ? `${x.p.dataset.mk}\t` : ''}${x.text}`, X().tocNums === false ? '' : pageText(pageOf(x.p)), markPlace(x.p)); const { run, ...o } = look.f?.(x.lvl) || {}; return line((x.p.dataset.mk ? x.p.dataset.mk + ' ' : '') + x.text, X().tocNums === false ? '' : pageText(pageOf(x.p)), x.lvl, markPlace(x.p), { ...o, run }); }); return h.length ? [...(title ? [{ sa: 6, sb: 0, runs: [{ t: title, b: true, size: 16, color: styleOf('Heading1').color }] }] : []), ...l] : [say('Give your headings a heading style and they will be listed here.')]; }, insertNew);
}
/** One list for each caption label, as in Word. */
export function figures(insertNew, label) {
  const one = (l, fresh) => { const gen = l === 'Figure' ? 'tof' : `tof:${l}`, w = wordLook(gen, 'TableofFigures'); return generate(gen, () => { const c = captions(l); return c.length ? c.map((x) => w ? wordLine(w, x.text, pageText(pageOf(x.p)), markPlace(x.p)) : line(x.text, pageText(pageOf(x.p)), 0, markPlace(x.p))) : [say(`Captions labelled ${l} will be listed here.`)]; }, fresh); };
  if (label) return one(label, insertNew);
  const have = [...new Set([...E.body.querySelectorAll('p[data-gen^=tof]')].map((p) => p.dataset.gen.slice(4) || 'Figure'))];
  const was = E.hold; E.hold = true; try { have.forEach((l) => one(l, false)); } finally { E.hold = was; } // all of them are one step to undo
  if (have.length) commit();
  return have.length > 0;
}
export const captions = (label) => bodyParas().filter((p) => p.querySelector(label ? `[data-f^="SEQ ${label} "]` : '[data-f^="SEQ "]') && !p.dataset.gen).map((p) => ({ p, text: [...p.childNodes].map((c) => c.textContent).join('').trim() }));
function marks(kind) {
  const m = new Map();
  for (const e of E.body.querySelectorAll(`[data-f^="${kind} "]`)) {
    const t = e.dataset.f.match(/"([^"]*)"/)?.[1]; if (!t) continue;
    if (!m.has(t)) m.set(t, new Set()); m.get(t).add(pageOf(e));
  }
  return [...m].sort((a, b) => a[0].localeCompare(b[0])).map(([t, s]) => [t, [...s].sort((a, b) => a - b).join(', ')]);
}
/** Entries may be "main:sub", carry \t "See other" in place of a page, and \b for a bold page number. */
export const index = (n) => generate('index', () => {
  const m = new Map(), at = (k) => m.get(k) || m.set(k, { pages: new Map(), see: null, subs: new Map() }).get(k), add = (x, e) => { const see = e.dataset.f.match(/\\t\s*"([^"]*)"/)?.[1]; if (see) x.see = see; else { const pg = pageOf(e); x.pages.set(pg, x.pages.get(pg) || /\\b/.test(e.dataset.f)); } };
  for (const e of E.body.querySelectorAll('[data-f^="XE "]')) { const [a, b] = (e.dataset.f.match(/"([^"]*)"/)?.[1] || '').split(':').map((s) => s.trim()); if (!a) continue; const x = at(a); if (b) { if (!x.subs.has(b)) x.subs.set(b, { pages: new Map(), see: null }); add(x.subs.get(b), e); } else add(x, e); }
  const sort = (q) => [...q].sort((a, b) => a[0].localeCompare(b[0])), row = (t, x, lvl) => { const l = x.see ? line(`${t}. `, '', lvl) : line(t, [...x.pages.keys()].sort((a, b) => a - b).map((p) => pageText(p)).join(', '), lvl); if (x.see) l.runs = [{ t: `${t}. ` }, { t: x.see, i: true }]; else if (!x.pages.size) l.runs = [{ t }]; return l; };
  const out = []; let letter = ''; for (const [k, x] of sort(m)) { const c = k[0].toUpperCase(); if (X().indexLetters && c !== letter) { letter = c; out.push({ sa: 3, sb: 8, runs: [{ t: c, b: true }] }); } out.push(row(k, x, 0)); for (const [s, y] of sort(x.subs)) out.push(row(s, y, 1)); }
  return out.length ? out : [say('Marked words will be listed here.')];
}, n);
export const authorities = (n) => generate('toa', () => { const m = marks('TA'); return m.length ? m.map(([t, p]) => line(t, p)) : [say('Marked citations will be listed here.')]; }, n);

const people = (a) => String(a || '').split(/;|\band\b|&/).map((s) => s.trim()).filter(Boolean).map((s) => (s.includes(',') ? s.split(',').map((x) => x.trim()) : [s.split(' ').pop(), s.split(' ').slice(0, -1).join(' ')]));
const initials = (g) => g.split(/[\s.]+/).filter(Boolean).map((x) => x[0].toUpperCase() + '.').join(' ');
export const CITES = { APA: 'APA', MLA: 'MLA', Chicago: 'Chicago author-date', Turabian: 'Turabian', Harvard: 'Harvard', IEEE: 'IEEE', Vancouver: 'Vancouver', AMA: 'AMA', ISO690: 'ISO 690' };
const NUMBERED = /^(IEEE|Vancouver|AMA)$/, supers = (n) => String(n).replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[d]);
export function cite(tag, page = '') {
  const s = (X().sources || []).find((x) => x.tag === tag); if (!s) return '(source missing)';
  const st = X().cite || 'APA', a = people(s.author).map((x) => x[0]), y = s.year || 'n.d.', n = (X().sources || []).indexOf(s) + 1;
  if (st === 'IEEE') return `[${n}${page ? `, p. ${page}` : ''}]`; if (st === 'Vancouver') return `(${n})`; if (st === 'AMA') return supers(n);
  const who = !a.length ? s.title : a.length > (st === 'Chicago' || st === 'Turabian' ? 3 : 2) ? `${a[0]} et al.` : a.length === 3 ? `${a[0]}, ${a[1]}, and ${a[2]}` : a.join(st === 'APA' ? ' & ' : ' and ');
  if (st === 'MLA') return `(${who}${page ? ` ${page}` : ''})`; if (st === 'Chicago' || st === 'Turabian') return `(${who} ${y}${page ? `, ${page}` : ''})`;
  return `(${who}, ${y}${page ? `, p. ${page}` : ''})`;
}
function entry(s, i) {
  const st = X().cite || 'APA', p = people(s.author), y = s.year || 'n.d.', r = [], t = (x, it) => x && r.push(it ? { t: x, i: true } : { t: x }), kind = s.type || 'book', part = !!s.within, q = (x) => (part ? `“${x}”` : x);
  const init = ([l, g]) => `${l}${g ? `, ${initials(g)}` : ''}`, first = ([l, g]) => `${initials(g)} ${l}`.trim(), bare = ([l, g]) => `${l} ${initials(g).replace(/[. ]/g, '')}`.trim(), list = (l, and) => (l.length < 2 ? l[0] || '' : `${l.slice(0, -1).join(', ')}${l.length > 2 && and !== ' & ' ? ',' : ''}${and}${l[l.length - 1]}`);
  const vol = s.volume ? `${s.volume}${s.issue ? `(${s.issue})` : ''}` : '', place = [s.city, s.publisher].filter(Boolean).join(': '), link = s.url ? (/^10\./.test(s.url) ? `https://doi.org/${s.url}` : s.url) : '', seen = s.seen && s.url ? s.seen : '', extra = { thesis: 'Thesis', report: 'Report', film: 'Film', interview: 'Interview', patent: 'Patent' }[kind], ed = s.edition ? `${s.edition} ed.` : '';
  const T = s.title || '';
  if (NUMBERED.test(st)) {
    t(st === 'IEEE' ? `[${i + 1}] ` : `${i + 1}. `); const who = st === 'IEEE' ? list(p.map(first), ' and ') : p.map(bare).join(', '); t(who + (who ? (st === 'IEEE' ? ', ' : '. ') : ''));
    if (part) { t(st === 'IEEE' ? `“${T},” ` : `${T}. `); t(s.within, st !== 'Vancouver'); t(st === 'IEEE' ? `${s.volume ? `, vol. ${s.volume}` : ''}${s.issue ? `, no. ${s.issue}` : ''}${s.pages ? `, pp. ${s.pages}` : ''}, ${y}.` : `. ${y}${vol ? `;${vol}` : ''}${s.pages ? `:${s.pages}` : ''}.`); }
    else { t(T, st !== 'Vancouver'); t(st === 'IEEE' ? `${ed ? `, ${ed}` : ''}. ${[place, y].filter(Boolean).join(', ')}.` : `. ${ed ? `${ed} ` : ''}${[place, y].filter(Boolean).join('; ')}.`); }
    if (link) t(st === 'IEEE' ? ` Available: ${link}` : ` ${seen ? `Accessed ${seen}. ` : ''}${link}`); return r;
  }
  if (st === 'APA' || st === 'Harvard') {
    const h = st === 'Harvard'; t(`${list(p.map(init), h ? ' and ' : ', & ')}${p.length ? ' ' : ''}(${y})${h ? ' ' : '. '}`);
    if (part) { t(h ? `‘${T}’, ` : `${T}. `); t(s.within, true); t(`${vol ? ', ' : ''}`); t(s.volume && !h ? String(s.volume) : vol, !h); if (!h && s.issue && s.volume) t(`(${s.issue})`); t(`${s.pages ? `, ${h ? 'pp. ' : ''}${s.pages}` : ''}.`); } else { t(T, true); t(`${ed ? ` (${ed})` : ''}${extra ? ` [${extra}]` : ''}.${h ? (place ? ` ${place}.` : '') : s.publisher ? ` ${s.publisher}.` : ''}`); }
    if (link) t(h ? ` Available at: ${link}${seen ? ` (Accessed: ${seen})` : ''}.` : ` ${link}`); return r;
  }
  if (st === 'ISO690') { t(`${p.map(([l, g]) => `${l.toUpperCase()}${g ? `, ${g}` : ''}`).join(' and ')}${p.length ? '. ' : ''}`); if (part) { t(`${T}. `); t(s.within, true); t(`. ${y}${s.volume ? `, vol. ${s.volume}` : ''}${s.issue ? `, no. ${s.issue}` : ''}${s.pages ? `, pp. ${s.pages}` : ''}.`); } else { t(T, true); t(`. ${ed ? `${ed} ` : ''}${place ? `${place}, ` : ''}${y}.`); } if (link) t(` Available from: ${link}`); return r; }
  t(`${list(p.map(([l, g], k) => (k ? `${g} ${l}`.trim() : [l, g].filter(Boolean).join(', '))), p.length === 2 ? ', and ' : ' and ')}${p.length ? '. ' : ''}`);
  if (st !== 'MLA') t(`${y}. `);
  if (part) { t(`“${T}.” `); t(s.within, true); t(st === 'MLA' ? `${s.volume ? `, vol. ${s.volume}` : ''}${s.issue ? `, no. ${s.issue}` : ''}, ${y}${s.pages ? `, pp. ${s.pages}` : ''}.` : `${s.volume ? ` ${s.volume}` : ''}${s.issue ? ` (${s.issue})` : ''}${s.pages ? `: ${s.pages}` : ''}.`); }
  else { t(T, true); t(`.${ed ? ` ${ed}` : ''}${place ? ` ${place}` : ''}${st === 'MLA' ? `${place ? ', ' : ' '}${y}.` : place ? '.' : ''}`); }
  if (link) t(` ${link}.`); void q; return r;
}
export const bibliography = (n) => generate('bib', () => { const l = [...(X().sources || [])]; if (!NUMBERED.test(X().cite || 'APA')) l.sort((a, b) => String(a.author || a.title).localeCompare(b.author || b.title)); return l.length ? l.map((s, i) => ({ il: 36, fi: -36, sa: 6, runs: entry(s, i) })) : [say('Sources you add will be listed here.')]; }, n);

export function bookmarkNames(all) { return [...E.body.querySelectorAll('.bm[data-bm]')].map((b) => b.dataset.bm).filter((n) => all || n[0] !== '_'); }
/** What a reference to a bookmark says: the words it covers, or the number of its paragraph. Null when the place is gone. */
function placeText(c, name) {
  const b = E.body.querySelector(`.bm[data-bm="${CSS.escape(name)}"]`), p = b?.closest('p'); if (!p) return null;
  if (/\\[rnw]\b/.test(c)) return (p.dataset.mk || '0').replace(/\.$/, '');
  // A reference inside the very words it repeats leaves itself out, or it would grow at every update.
  const bare = (n) => { const k = n.cloneNode(true); k.querySelectorAll('[data-f]').forEach((f) => { if (/^REF\s+(\S+)/.exec(f.dataset.f)?.[1] === name) f.remove(); }); return k.textContent.trim(); };
  if (c.includes('fs-label')) return bare(p).match(/^(\S+\s+\d+)/)?.[1] || bare(p);
  const z = E.body.querySelector(`.bm[data-be="${CSS.escape(name)}"]`); if (!z || !(b.compareDocumentPosition(z) & 4)) return bare(p);
  const r = document.createRange(); r.setStartAfter(b); r.setEndBefore(z); const f = r.cloneContents(); f.querySelectorAll('[data-del],[data-hide]').forEach((x) => x.remove()); return bare(f) || bare(p);
}
export function markPlace(p, own) {
  if (own) { const b = [...p.querySelectorAll(':scope > .bm[data-bm]')].find((x) => x.dataset.bm[0] !== '_'); if (b) return b.dataset.bm; let k = 1; const l = bookmarkNames(true); while (l.includes(`Ref${k}`)) k++; p.prepend(renderRun({ bm: `Ref${k}` })); return `Ref${k}`; }
  // Word throws away the places its contents list points to when it makes the list again, so named places are left alone.
  const have = [...p.querySelectorAll(':scope > .bm[data-bm]')].find((b) => /^_Toc\d/.test(b.dataset.bm)); if (have) return have.dataset.bm;
  let i = 1; const all = bookmarkNames(true), n = () => `_Toc${900000000 + i}`; while (all.includes(n())) i++;
  p.prepend(renderRun({ bm: n() })); return n();
}

let ctxRow = null;
export const M = { on: false, at: 0 };
export const mergeData = () => X().merge || null;
export const mergeRow = () => ctxRow ?? (M.on ? mergeData()?.rows[M.at] : null);
export const slug = (s) => s.trim().replace(/[^\p{L}\p{N}]+/gu, '_');
export function mergeValue(name, row = mergeRow()) {
  const d = mergeData(); if (!d || !row) return null;
  let i = d.head.findIndex((h) => slug(h).toLowerCase() === slug(name).toLowerCase());
  const to = d.match?.[name]; if (to) i = d.head.indexOf(to);
  return i < 0 ? null : row[i] ?? '';
}
const dates = { d: { dateStyle: 'long' }, s: { dateStyle: 'short' }, f: { dateStyle: 'full' }, t: { timeStyle: 'short' } };
/** A date written out the way Word's date pictures say. */
export function dateText(p, d = new Date()) {
  const lang = D.doc.lang || undefined, f = (o) => new Intl.DateTimeFormat(lang, { numberingSystem: 'latn', calendar: 'gregory', ...o }).format(d), z = (v, n = 2) => String(v).padStart(n, '0'), h = d.getHours();
  const T = { dddd: () => f({ weekday: 'long' }), ddd: () => f({ weekday: 'short' }), dd: () => z(d.getDate()), d: () => d.getDate(), MMMM: () => f({ month: 'long' }), MMM: () => f({ month: 'short' }), MM: () => z(d.getMonth() + 1), M: () => d.getMonth() + 1, yyyy: () => d.getFullYear(), yy: () => z(d.getFullYear() % 100), HH: () => z(h), H: () => h, hh: () => z(h % 12 || 12), h: () => h % 12 || 12, mm: () => z(d.getMinutes()), m: () => d.getMinutes(), ss: () => z(d.getSeconds()), s: () => d.getSeconds() };
  return p.replace(/'([^']*)'|am\/pm|dddd|ddd|dd|d|MMMM|MMM|MM|M|yyyy|yy|HH|H|hh|h|mm|m|ss|s/gi, (k, q) => (q != null ? q : /^am/i.test(k) ? (h < 12 ? 'AM' : 'PM') : (T[k] || T[k.toLowerCase()] || (() => k))()));
}
const NUMS = { roman: 'lowerRoman', ROMAN: 'upperRoman', alphabetic: 'lowerLetter', ALPHABETIC: 'upperLetter', Arabic: 'decimal' };
/** What a field that depends on the document says now, or null if this program leaves it as it came. */
export function fieldText(c, at) {
  const [, k, rest = ''] = /^\s*(\S+)\s*(.*)$/s.exec(c) || [], pic = /\\@\s*"([^"]+)"/.exec(rest)?.[1], arg = /^"([^"]*)"|^(\S+)/.exec(rest), a = arg?.[1] ?? arg?.[2] ?? '', m = D.doc.meta, body = () => bodyParas().map((p) => p.textContent).join('\n'), sec = () => { let n = 0; for (const p of E.body.querySelectorAll('p')) { if (p === up0) break; if (J(p, 'p').sec) n++; } return n; }, up0 = at?.closest?.('p') || at;
  switch (k.toUpperCase()) {
    case 'DATE': return pic ? dateText(pic) : new Date().toLocaleString(D.doc.lang || undefined, dates[c.match(/fs-(\w)/)?.[1] || 'd']);
    case 'TIME': return dateText(pic || 'h:mm am/pm');
    case 'TITLE': return m.title || ''; case 'AUTHOR': return m.author || ''; case 'SUBJECT': return m.subject || ''; case 'KEYWORDS': return m.keywords || '';
    case 'FILENAME': return hooks.fileName?.() || ''; case 'NUMPAGES': return String(V.count); case 'NUMWORDS': return String(body().split(/\s+/).filter(Boolean).length); case 'NUMCHARS': return String(body().replace(/\s/g, '').length);
    case 'SECTION': return String(sec() + 1);
    case 'SECTIONPAGES': { const l = hooks.secPages?.(sec()); return String(l || 1); }
    case 'PAGE': { const n = NUMS[/\\\*\s*(\w+)/.exec(rest)?.[1]]; const q = hooks.pageNo?.(at ? pageOf(at) : 1); return n && q ? FMT[n](q.no) : at ? pageText(pageOf(at)) : '1'; }
    case 'STYLEREF': { const s = D.doc.styles.find((x) => x.name.toLowerCase() === a.toLowerCase() || x.id === a); if (!s) return null; const l = bodyParas(), up = at?.closest?.('p') || at, i = l.indexOf(up), is = (p) => p.dataset.s === s.id && p.textContent.trim(); const p = (i < 0 ? null : l.slice(0, i + 1).reverse().find(is)) || l.slice(Math.max(0, i)).find(is); return p ? p.textContent.trim() : '(no text in that style)'; }
    case 'REF': return placeText(c, a) ?? '(missing reference)';
    case 'PAGEREF': { const p = E.body.querySelector(`.bm[data-bm="${CSS.escape(a)}"]`)?.closest('p'); return p ? pageText(pageOf(p)) : '(missing reference)'; }
    case 'IF': { let known = true; const m = /^\s*("[^"]*"|\S+)\s*(<>|<=|>=|=|<|>)\s*("[^"]*"|\S+)\s+"([^"]*)"(?:\s+"([^"]*)")?/.exec(rest.replace(/\x13([^\x13\x15]*)\x15/g, (_, q) => { const v = fieldText(q, at); if (v == null) known = false; return ` ${v} `; })); if (!m || !known) return null; const v = (s) => s.replace(/^"|"$/g, ''), [a1, b1] = [v(m[1]), v(m[3])], num = a1 !== '' && b1 !== '' && !isNaN(a1) && !isNaN(b1), [x, y] = num ? [+a1, +b1] : [a1.toLowerCase(), b1.toLowerCase()]; return { '=': x === y, '<>': x !== y, '<': x < y, '>': x > y, '<=': x <= y, '>=': x >= y }[m[2]] ? m[4] : m[5] || ''; }
    default: return k[0] === '=' ? calc(c, el('td')) : null;
  }
}
hooks.field = (f, cached) => {
  const [k, ...rest] = f.split(' '), arg = rest.join(' ');
  if (k === 'MERGEFIELD') { const n = arg.replace(/"/g, '').split(' \\')[0].trim(); return mergeRow() ? mergeValue(n) ?? '' : `«${n}»`; }
  if (k === 'IFX') { const [n, op, v, a, b] = JSON.parse(arg); const x = mergeValue(n); if (x == null) return cached || `«If ${n}»`; const hit = { is: x === v, not: x !== v, has: x.includes(v), empty: !x }[op]; return hit ? a : b; }
  if (k === 'CITE') { const [tag, ...pg] = f.trim().split(/\s+/).slice(1); return cite(tag, pg.join(' ')); }
  if (k[0] === '=') return cached;
  if (k === 'XE' || k === 'TA') return '';
  return cached;
};
/** Bring every live value up to date: numbers, dates, citations, cross-references. Returns whether any changed. */
export function refresh(e = E.body, page) {
  const seq = {}, all = [...e.querySelectorAll('.field')], marks = {}, at = new Map(); let changed = false;
  // Pages are all looked up before anything is written: each change would otherwise set the whole document out again.
  if (all.some((f) => f.dataset.f.startsWith('PAGEREF'))) for (const b of E.body.querySelectorAll('.bm[data-bm]')) marks[b.dataset.bm] ??= b.closest('p');
  for (const f of all) { const [k, a] = f.dataset.f.split(' '); if (k === 'PAGE' && !page) at.set(f, pageOf(f)); else if (k === 'PAGEREF' && marks[a]) at.set(f, pageOf(marks[a])); }
  for (const f of all) {
    const c = f.dataset.f, [k, a] = c.split(' ');
    if (page && /^(STYLEREF|SECTION|SECTIONPAGES|NUMPAGES)$/.test(k)) continue; // the page itself works these out
    // Web, draft and outline views have no pages, so the numbers last worked out stay.
    if (!page && !hooks.paged() && f.dataset.t && /^(PAGE|PAGEREF|NUMPAGES|SECTIONPAGES)$/.test(k)) { if (f.textContent !== f.dataset.t) f.textContent = f.dataset.t; continue; }
    let t;
    if (k === 'PAGE' && /\\\*\s*(roman|alphabetic|arabic)/i.test(c)) { const q = hooks.pageNo?.(page || at.get(f)); t = q ? FMT[NUMS[/\\\*\s*(\w+)/.exec(c)[1]] || 'decimal'](q.no) : '1'; } else if (k === 'SEQ') t = String((seq[a] = (seq[a] || 0) + 1));
    else if (k === 'PAGE') t = pageText(page || at.get(f));
    else if (/^(TIME|TITLE|AUTHOR|SUBJECT|KEYWORDS|FILENAME|NUMPAGES|NUMWORDS|NUMCHARS|SECTION|SECTIONPAGES|STYLEREF)$/.test(k)) t = fieldText(c, f.closest('p')) ?? (f.dataset.t || '');
    else if (k[0] === '=') t = calc(c, f.closest('td'));
    else if (k === 'DATE') t = fieldText(c);
    else if (k === 'IF') t = fieldText(c, f) ?? (f.dataset.t || '');
    else if (k === 'REF' || k === 'PAGEREF') {
      const b = E.body.querySelector(`.bm[data-bm="${CSS.escape(a)}"]`), p = b?.closest('p');
      if (!p) t = a[0] === '_' && f.dataset.t ? f.dataset.t : '(missing reference)'; else if (k === 'PAGEREF') t = pageText(at.get(f) ?? pageOf(p)); else t = placeText(c, a);
    } else t = hooks.field(c, f.dataset.t || '');
    if (!['MERGEFIELD', 'IFX', 'XE', 'TA'].includes(k) && f.dataset.t !== t) f.dataset.t = t;
    if (f.textContent !== t) { f.textContent = t; changed = true; }
  }
  return changed;
}

/* ---------- comments and changes ---------- */

export function newComment(text) {
  const s = getSel();
  let i = 0; while (D.doc.comments.some((c) => c.id === String(i))) i++;
  const id = String(i), { a, d } = mark();
  let sel = s;
  if (s.empty) { const t = ptext(s.start.p), l = t.slice(0, s.start.o).search(/\S+$/), r = t.slice(s.start.o).search(/\s|$/); const from = l < 0 ? s.start.o : l, to = s.start.o + r; if (from === to) return 'Select the words you want to comment on.'; sel = { ...s, start: { p: s.start.p, o: from }, end: { p: s.start.p, o: to }, a: { p: s.start.p, o: from }, f: { p: s.start.p, o: to }, empty: false }; }
  D.doc.comments = [...D.doc.comments, { id, a, d, t: text, done: false, replies: [] }];
  eachRun(sel, (r) => ({ ...r, cm: [...(r.cm || []), id] }));
}
export function dropComment(id) {
  D.doc.comments = D.doc.comments.filter((c) => c.id !== id);
  for (const e of E.body.querySelectorAll(`[data-cm~="${id}"]`)) { const r = J(e, 'r'), css = e.classList.contains('obj') && e.style.cssText; dress(e, { ...r, cm: r.cm.filter((c) => c !== id) }); if (css) e.style.cssText = css; }
  bodyParas().forEach((p) => p.querySelector('[data-r="{}"]') && tidy(p));
  commit();
}
export function changes() {
  const out = [], open = {}, last = {};
  // Text added by one person and deleted by another is in both lists.
  const put = (kind, m, e, t) => { const c = open[kind]; if (c && c.a === m.a && !!c.mv === !!m.mv && (last[kind] === e || last[kind]?.contains?.(e) && last[kind].nodeName === 'TR')) { c.els.push(e); if (last[kind].nodeName !== 'TR') c.t += t; } else out.push(open[kind] = { kind, mv: !!m.mv, a: m.a, d: m.d, els: [e], t }); };
  const step = (e) => { let n = e.nextSibling; while (n?.classList?.contains('bm') || n?.nodeName === 'BR' && n.classList.contains('ph')) n = n.nextSibling; return n || e.closest('p'); };
  for (const e of E.body.querySelectorAll('[data-ins],[data-del],tr[data-tr],p[data-pm]')) {
    if (e.nodeName === 'TR') { const m = JSON.parse(e.dataset.tr); for (const k of ['ins', 'del']) if (m[k]) { put(k, m[k], e, e.textContent); last[k] = e; } continue; }
    if (e.nodeName === 'P') continue;
    const r = J(e, 'r'), p = e.closest('p'), pm = p.dataset.pm && J(p, 'p').pm;
    for (const k of ['ins', 'del']) if (r[k]) { put(k, r[k], e, e.textContent); if (last[k]?.nodeName !== 'TR' || !last[k].contains(e)) last[k] = step(e); if (pm?.[k] && step(e) === p && pm[k].a === r[k].a) open[k].els.push(p); }
  }
  for (const p of E.body.querySelectorAll('p[data-pm]')) for (const [kind, m] of Object.entries(J(p, 'p').pm)) if (!out.some((c) => c.kind === kind && c.els.some((e) => e === p || e.nodeName === 'TR' && e.contains(p)))) out.push({ kind, mv: !!m.mv, a: m.a, d: m.d, els: [p], t: '¶' });
  for (const e of E.body.querySelectorAll('[data-fc]')) { const r = J(e, 'r'), l = out[out.length - 1], t = describe(r, r.fc.was); if (r.ins || r.del) continue; if (l?.kind === 'fmt' && l.t === t && l.els[l.els.length - 1].nextSibling === e) l.els.push(e); else out.push({ kind: 'fmt', a: r.fc.a, d: r.fc.d, els: [e], t }); }
  for (const p of E.body.querySelectorAll('p[data-pc]')) { const d = J(p, 'p'); out.push({ kind: 'para', a: d.pc.a, d: d.pc.d, els: [p], t: describe(d, d.pc.was) }); }
  return out.sort((a, b) => { const c = a.els[0].compareDocumentPosition(b.els[0]); return c & 4 ? -1 : c & 2 ? 1 : 0; });
}
export function resolve(list, accept, silent) {
  const ps = new Set(), join = new Set();
  // Both ends of a move go together.
  if (list.some((c) => c.mv)) { const all = changes().filter((c) => c.mv), t = (c) => c.t.trim(); list = [...list]; for (const c of [...list]) if (c.mv && !list.some((x) => x !== c && x.mv && x.kind !== c.kind && t(x) === t(c))) { const o = all.find((x) => x.kind !== c.kind && x.a === c.a && t(x) === t(c)); if (o) list.push(o); } }
  for (const c of list) for (const e of c.els) {
    if (!e.isConnected) continue;
    const gone = (c.kind === 'del') === accept;
    if (e.nodeName === 'TR') { if (gone) { const t = e.closest('table'); e.remove(); if (!t.rows.length) t.remove(); } else { const m = JSON.parse(e.dataset.tr); delete m[c.kind]; markRow(e, m); for (const p of e.querySelectorAll('p[data-pm]')) unmark(p, c.kind); } continue; }
    if (e.nodeName === 'P' && c.kind !== 'para') { if (gone) join.add(e); unmark(e, c.kind); ps.add(e); continue; }
    const p = e.closest('p'), r = J(e, 'r'); ps.add(p);
    if (c.kind === 'para') { const { pc, ...d } = J(p, 'p'); dressP(p, accept ? d : { ...pc.was, ...(d.sec ? { sec: d.sec } : {}), ...(d.gen ? { gen: d.gen } : {}) }); continue; }
    if (c.kind === 'fmt') { const { fc, ins, del, cm, cc, obj, note, f, bm, be, ruby, br, ...look } = r; const css = e.classList.contains('obj') && e.style.cssText; dress(e, { ...(accept ? look : fc.was), ins, del, cm, cc, obj, note, f, bm, be, ruby, br }); if (css) e.style.cssText = css; continue; }
    if (gone) e.remove();
    else { const css = e.classList.contains('obj') && e.style.cssText; dress(e, { ...r, [c.kind]: null }); if (css) e.style.cssText = css; }
  }
  const s = getSel();
  // A paragraph whose end goes runs on into the next one; with nothing left in it, it goes altogether.
  for (const p of join) {
    if (!p.isConnected) continue; const q = p.nextElementSibling, bare = !p.textContent.trim() && !p.querySelector('.obj,.math,.noteref');
    if (q?.nodeName !== 'P' || q.dataset.note) { if (bare && p.previousElementSibling?.nodeName === 'P' && !p.dataset.sec) p.remove(); continue; }
    for (const b of p.querySelectorAll(':scope > br.ph')) b.remove();
    q.prepend(...p.childNodes); p.remove(); ps.add(q);
  }
  ps.forEach((p) => p.isConnected && tidy(p));
  if (s.a.p.isConnected) setSel({ p: s.a.p, o: Math.min(s.a.o, plen(s.a.p)) });
  if (!silent) commit();
}
function unmark(p, kind) { const { pm, ...d } = J(p, 'p'); if (!pm?.[kind]) return; const { [kind]: _, ...left } = pm; dressP(p, Object.keys(left).length ? { ...d, pm: left } : d); }

/* ---------- compare ---------- */

function lcs(a, b, same) {
  const n = a.length, m = b.length;
  if (n * m > 9e6) return null;
  const w = m + 1, t = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * w + j] = same(a[i], b[j]) ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  const o = []; let i = 0, j = 0;
  while (i < n || j < m) { if (i < n && j < m && same(a[i], b[j])) o.push(['=', i++, j++]); else if (j < m && (i >= n || t[i * w + j + 1] > t[(i + 1) * w + j])) o.push(['+', -1, j++]); else o.push(['-', i++, -1]); }
  return o;
}
/** A copy of `now` with everything that differs from `old` marked as a tracked change. */
export function compare(old, now, who) {
  const m = { a: who, d: new Date().toISOString().slice(0, 19) + 'Z' };
  const key = (b) => (b.k === 'table' ? JSON.stringify(b.rows.map((r) => r.map((c) => c.blocks.map((x) => textOf(x.runs)).join('\n')))) : textOf(b.runs));
  const A = old.blocks.map(key), B = now.blocks.map(key), d = lcs(A, B, (x, y) => x === y);
  if (!d) throw new Error('These documents are too long to compare.');
  const flag = (b, k) => (b.k === 'table' ? { ...b, rows: b.rows.map((r) => r.map((c) => ({ ...c, blocks: c.blocks.map((x) => flag(x, k)) }))) } : { ...b, runs: (b.runs || []).map((r) => ({ ...r, [k]: m })) });
  const words = (b) => (b.runs || []).flatMap((r) => (r.t && !r.f ? r.t.match(/\s+|[^\s]+/g).map((t) => ({ ...r, t })) : [r]));
  const out = [], gone = [], come = [];
  const flush = () => {
    while (gone.length && come.length && gone[0].k === 'p' && come[0].k === 'p') {
      const x = gone.shift(), y = come.shift(), a = words(x), b = words(y), w = lcs(a, b, (p, q) => (p.t || JSON.stringify(p)) === (q.t || JSON.stringify(q)));
      out.push({ ...y, runs: (w || []).map(([k, i, j]) => (k === '=' ? b[j] : k === '+' ? { ...b[j], ins: m } : { ...a[i], obj: null, note: null, t: a[i].t || '', del: m })).filter((r) => r.t || r.br || r.obj || r.note || r.math || r.bm || r.be || r.ruby) });
    }
    out.push(...gone.splice(0).map((b) => flag(b, 'del')), ...come.splice(0).map((b) => flag(b, 'ins')));
  };
  for (const [k, i, j] of d) { if (k === '=') { flush(); out.push(now.blocks[j]); } else if (k === '-') gone.push(old.blocks[i]); else come.push(now.blocks[j]); }
  flush();
  return { ...now, blocks: out, objs: { ...old.objs, ...now.objs } };
}

/* ---------- mail merge ---------- */

export function mergeAll(doc, rows, apart = true) {
  const fill = (row) => (r) => { if (!r.f || !/^(MERGEFIELD|IFX) /.test(r.f)) return r; ctxRow = row; const { f, ...o } = r; o.t = hooks.field(f, ''); ctxRow = null; return o; };
  const walk = (b, fn) => (b.k === 'table' ? { ...b, rows: b.rows.map((r) => r.map((c) => ({ ...c, blocks: c.blocks.map((x) => walk(x, fn)) }))) } : { ...b, runs: (b.runs || []).map(fn) });
  return { ...doc, blocks: rows.flatMap((row, i) => doc.blocks.map((b, j) => { const n = walk(b, fill(row)); return i && !j && apart && n.k === 'p' ? { ...n, pb: true } : n; })), extra: { ...doc.extra, merge: undefined } };
}

/* ---------- the whole document as data ---------- */

export function readDoc() {
  hooks.flush?.();
  const d = D.doc;
  const notes = {};
  for (const p of notesBox()?.children || []) notes[p.dataset.note] = { kind: d.notes[p.dataset.note]?.kind || 'footnote', ...(d.notes[p.dataset.note]?.style ? { style: d.notes[p.dataset.note].style } : {}), ...(d.notes[p.dataset.note]?.nh ? { nh: true } : {}), runs: readP(p).runs };
  Object.assign(d.notes, notes);
  const used = new Set([...document.querySelectorAll('#stack [data-o]')].map((e) => e.dataset.o));
  const SIDES = ['hdr', 'ftr', 'hdr1', 'ftr1', 'hdr2', 'ftr2'], walk = (b) => (b.k === 'table' ? b.rows.flat().forEach((c) => c.blocks.forEach(walk)) : (b.runs || []).forEach((r) => r.obj && used.add(r.obj))), margins = {};
  for (const s of SIDES) { margins[s] = (d[s] || []).map((b) => ({ k: 'p', ...b })); margins[s].forEach(walk); }
  return { ...d, ...margins, blocks: readBlocks(E.body), notes, objs: Object.fromEntries(Object.entries(d.objs).filter(([k]) => used.has(k))) };
}
export { clean, renumber, renderBlocks, renderTable, rangeOf, removeSpan, insertText, runAt, formatPara, settle, dressP };
