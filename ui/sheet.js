// Small worksheets: the grid used for a chart's figures, and Excel sheets kept inside a document.
import { D, el } from './model.js';
import { dialog, icon } from './ui.js';
import { svg } from './objects.js';
import { calc } from './ops.js';

export const letter = (i) => (i > 25 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
/** Works out every formula. A fake table lets it share the one reader Word-table formulas use. */
export function work(cells) {
  const t = el('table', {}, el('tbody', {}, cells.map((r) => el('tr', {}, r.map((c) => el('td', { textContent: /^=/.test(c) ? '' : c })))))), out = cells.map((r) => r.slice());
  // A formula may lean on another, so go round until nothing changes.
  for (let pass = 0; pass < 12; pass++) { let moved = false; cells.forEach((r, y) => r.forEach((c, x) => { if (!/^=/.test(c)) return; const v = calc(c, t.rows[y].cells[x]); if (v !== out[y][x]) { out[y][x] = v; moved = true; } t.rows[y].cells[x].textContent = v; })); if (!moved) break; }
  return out;
}
const num = (v) => v !== '' && !isNaN(String(v).replace(/,/g, ''));
/** A grid to type or paste figures into. Arrow keys, Enter and Tab move about, as in Excel. */
export function gridBox({ cells, letters, rows = 5, cols = 3, maxCols = 26, onchange }) {
  const wide = () => Math.max(cols, ...cells.map((r) => r.length));
  const fill = () => { const w = wide(); while (cells.length < rows) cells.push([]); cells.forEach((r) => { while (r.length < w) r.push(''); }); };
  let vals = [], at = null; const box = el('div', { className: 'gridbox', role: 'grid' }), t = el('table'), tools = el('div', { className: 'gridacts' });
  const box2 = (y, x) => t.querySelector(`input[data-y="${y}"][data-x="${x}"]`), go = (y, x) => { const i = box2(y, x); if (i) { i.focus(); i.select(); } };
  const redo = () => { if (!letters) return; vals = work(cells); t.querySelectorAll('input').forEach((i) => { if (i !== document.activeElement) i.value = vals[i.dataset.y][i.dataset.x]; }); };
  const told = () => { redo(); onchange?.(); };
  const draw = () => {
    fill(); vals = letters ? work(cells) : cells; const w = wide();
    t.replaceChildren(...(letters ? [el('tr', {}, el('th'), ...Array.from({ length: w }, (_, x) => el('th', { textContent: letter(x) })))] : []), ...cells.map((r, y) => el('tr', {}, ...(letters ? [el('th', { textContent: y + 1 })] : []), ...r.map((c, x) => el('td', { className: !letters && (!y || !x) ? 'hd' : '' }, !letters && !y && !x ? null : el('input', { 'data-y': y, 'data-x': x, value: vals[y][x], 'aria-label': letters ? `${letter(x)}${y + 1}` : !y ? `Name of series ${x}` : !x ? `Label ${y}` : `${cells[0][x] || `Series ${x}`}, ${cells[y][0] || `row ${y}`}`, className: num(vals[y][x]) ? 'n' : '', autocomplete: 'off', spellcheck: false }))))));
  };
  t.addEventListener('focusin', (e) => { const i = e.target; at = [+i.dataset.y, +i.dataset.x]; if (letters) i.value = cells[at[0]][at[1]]; });
  t.addEventListener('focusout', (e) => { const i = e.target; if (letters && i.isConnected) i.value = vals[i.dataset.y]?.[i.dataset.x] ?? ''; });
  t.addEventListener('input', (e) => { const i = e.target; cells[i.dataset.y][i.dataset.x] = i.value; i.classList.toggle('n', num(i.value)); told(); });
  t.addEventListener('keydown', (e) => {
    const [y, x] = at || [0, 0], i = e.target, flat = i.selectionStart === i.selectionEnd, to = { ArrowUp: [y - 1, x], ArrowDown: [y + 1, x], Enter: [y + (e.shiftKey ? -1 : 1), x], ArrowLeft: (!flat || !i.selectionStart) && [y, x - 1], ArrowRight: (!flat || i.selectionEnd === i.value.length) && [y, x + 1] }[e.key];
    if (e.ctrlKey && e.key === 'Enter') return; if (!to) return; e.preventDefault(); if (e.key === 'Enter' && to[0] >= cells.length && cells.length < 500) { cells.push([]); draw(); } go(...to);
  });
  t.addEventListener('paste', (e) => { const p = e.clipboardData.getData('text/plain').replace(/\r?\n$/, ''); if (!/[\t\n]/.test(p)) return; e.preventDefault(); const [y, x] = at; p.split(/\r?\n/).slice(0, 500).forEach((l, i) => { const r = (cells[y + i] ||= []); l.split('\t').slice(0, maxCols - x).forEach((v, j) => { while (r.length < x + j) r.push(''); r[x + j] = v.trim(); }); }); draw(); told(); go(y, x); });
  const act = (ic, l, f) => el('button', { type: 'button', textContent: l, onclick: () => { f(at || [cells.length - 1, wide() - 1]); draw(); told(); } });
  tools.append(act('', 'Add row', ([y]) => { cells.splice(y + 1, 0, []); if (at) at[0]++; }), act('', 'Add column', ([, x]) => { if (wide() < maxCols) { fill(); cells.forEach((r) => r.splice(x + 1, 0, '')); } }), act('', 'Delete row', ([y]) => { if (cells.length > 2 && (letters || y)) { cells.splice(y, 1); rows = Math.min(rows, cells.length); } }), act('', 'Delete column', ([, x]) => { if (wide() > 2 && (letters || x)) { cols = Math.min(cols, wide() - 1); cells.forEach((r) => r.splice(x, 1)); } }));
  draw(); box.append(t); const all = el('div', { className: 'gridwrap' }, tools, box); void icon;
  /** What is filled in, without the empty rows and columns after it. */
  all.read = () => { let h = cells.length, w = wide(); while (h > 1 && cells[h - 1].every((c) => !c.trim())) h--; while (w > 1 && cells.slice(0, h).every((r) => !(r[w - 1] || '').trim())) w--; return cells.slice(0, h).map((r) => r.slice(0, w).map((c) => c.trim())); };
  return all;
}

/* ---------- a chart's figures ---------- */

const plainNum = (s) => { const v = parseFloat(String(s).replace(/[^\d.eE-]/g, '')); return isNaN(v) ? null : v; };
export function chartGrid(d, onchange) {
  const g = gridBox({ cells: [['', ...d.names], ...d.rows.map((r) => r.map((x) => (x == null ? '' : String(x))))], rows: 5, cols: 3, maxCols: 6, onchange });
  g.data = () => { const c = g.read(), n = Math.max(1, c[0].length - 1); return { names: Array.from({ length: n }, (_, i) => c[0][i + 1] || (n > 1 ? `Series ${i + 1}` : 'Value')), rows: c.slice(1).filter((r) => r.some(Boolean)).map((r) => [r[0], ...Array.from({ length: n }, (_, i) => plainNum(r[i + 1] ?? ''))]) }; };
  return g;
}

/* ---------- Excel sheets ---------- */

const RH = 15, CW = 54;
const widths = (vals) => vals[0].map((_, x) => Math.min(190, Math.max(CW, ...vals.map((r) => String(r[x] ?? '').length * 5.6 + 10))));
export function drawSheet(o) {
  const vals = o.data.vals || o.data.cells || [['']], ws = widths(vals), out = [svg('rect', { x: 0, y: 0, width: o.w, height: o.h, fill: '#ffffff' })], W = ws.reduce((a, b) => a + b, 0), H = vals.length * RH, kx = o.data.view ? o.w / W : 1, n = o.data.fit ? vals.length : Math.min(vals.length, Math.ceil(o.h / RH)), k = o.data.fit ? o.h / H : 1, sx = o.data.fit ? o.w / W : kx;
  const g = svg('g', { transform: `scale(${sx} ${k})` }); let x = 0;
  for (let c = 0; c < ws.length; c++) { for (let y = 0; y < n; y++) { const v = String(vals[y][c] ?? ''); if (!v) continue; const r = num(v), t = svg('text', { x: r ? x + ws[c] - 4 : x + 4, y: y * RH + 11, 'font-size': 10, 'font-family': 'Calibri, Segoe UI, sans-serif', fill: '#262b28', 'text-anchor': r ? 'end' : 'start' }); t.textContent = v.length * 5 > ws[c] ? `${v.slice(0, Math.floor(ws[c] / 5) - 1)}…` : v; g.append(t); } x += ws[c]; g.append(svg('path', { d: `M${x} 0V${n * RH}`, stroke: '#d4d7d5', 'stroke-width': 0.6 })); }
  for (let y = 1; y <= n; y++) g.append(svg('path', { d: `M0 ${y * RH}H${W}`, stroke: '#d4d7d5', 'stroke-width': 0.6 }));
  out.push(g, svg('rect', { x: 0.3, y: 0.3, width: o.w - 0.6, height: o.h - 0.6, fill: 'none', stroke: '#9aa39e', 'stroke-width': 0.6 })); return out;
}
/** A picture for a file kept inside the document. */
export function drawFile(o) { const s = '#5b635e'; const t = svg('text', { x: o.w / 2, y: o.h - 6, 'font-size': 9.5, 'font-family': 'Calibri, Segoe UI, sans-serif', fill: '#262b28', 'text-anchor': 'middle' }), n = o.data.name || 'File', m = Math.floor(o.w / 5); t.textContent = n.length > m ? `${n.slice(0, m - 6)}…${n.slice(-5)}` : n; const x = o.w / 2 - 13; return [svg('path', { d: `M${x} 4h17l9 9v24h-26z`, fill: '#ffffff', stroke: s, 'stroke-width': 1 }), svg('path', { d: `M${x + 17} 4v9h9`, fill: 'none', stroke: s, 'stroke-width': 1 }), t]; }
export const blankSheet = () => ({ kind: 'sheet', w: 324, h: 105, data: { cells: [['Item', 'Quantity', 'Price', 'Total'], ['First', '2', '10', '=B2*C2'], ['Second', '3', '15', '=B3*C3'], ['Total', '', '', '=SUM(D2:D3)']] } });
export function sheetDialog(o, id, keep) {
  const g = gridBox({ cells: structuredClone(o.data.cells), letters: true, rows: id ? 6 : 8, cols: 6 });
  dialog({ title: 'Excel sheet', wide: true, ok: id ? 'Save' : 'Insert', fields: [o.data.raw && !o.data.own ? { type: 'note', label: 'Saving a change here keeps the text, numbers and formulas of the first sheet. Colours, number formats and other sheets stay only if you leave it as it is.' } : null, g, { type: 'note', label: 'Start a formula with =, for example =SUM(B2:B5), =AVERAGE(B2:B5) or =B2*C2. You can paste cells from Excel.' }], done: () => {
    const cells = g.read(); if (cells.every((r) => r.every((c) => !c))) return 'Type something in the sheet first.';
    const vals = work(cells), bad = vals.flatMap((r, y) => r.map((v, x) => (/^!/.test(v) ? `${letter(x)}${y + 1}: ${v.slice(1).toLowerCase()}` : ''))).filter(Boolean)[0]; if (bad) return `Check the formula in ${bad}.`;
    const ws = widths(vals); keep(id, { ...o, src: '', w: Math.min(451, ws.reduce((a, b) => a + b, 0)), h: Math.min(640, cells.length * RH), data: { cells, vals, fit: true }, alt: o.alt || `Excel sheet: ${vals.slice(0, 6).map((r) => r.filter(Boolean).join(', ')).join('; ')}` });
  } });
}
void D;
