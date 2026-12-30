// Turns one long document into sheets of paper.
import { around } from './around.js';
import { fitNotes, setNotes, alignPages, repeatHeads, drawHeads } from './pages.js';
import { D, el, PT, hooks, renderP, dressP, renderBlocks, readBlocks, styleCss, pageText, J, clean, rules, placeObject, boxRules, getCols, setCols, styleOf } from './model.js';
import { E, on, commit, attach, getSel, setSel, plen, formatPara, look, locate, enter } from './editor.js';

const $ = (id) => document.getElementById(id);
export const V = { mode: 'print', zoom: 1, across: 1, ruler: true, grid: false, marks: false, count: 1, comments: true, markup: 'all' };
const GAP = 20;
let stack, sheets, over, desk, sig = '';

const SLACK = 0.5; // the browser holds back this much of a dot; without it a row that fits by a hair goes over to the next page
export const paged = () => V.mode === 'print' || V.mode === 'side';
/** Room that a tall header or footer takes: the text starts below it, as in Word. `lift` is what page one, with a low header of its own, does not need. */
const push = { t: 0, b: 0, lift: 0 };
const geo = (p = sect().page) => {
  const u = (v) => v * PT;
  const g = { w: u(p.w), h: u(p.h), mt: Math.max(u(p.mt), push.t), mr: u(p.mr), mb: Math.max(u(p.mb), push.b), ml: u(p.ml + (p.gut || 0)), cols: p.cols, colgap: u(p.gap) };
  g.tw = Math.max(g.w - g.ml - g.mr, 40); g.th = Math.max(g.h - g.mt - g.mb, 40);
  if (printingNow) { const w = Math.round(g.w), h = Math.round(g.h); g.mr += w - g.w; g.mb += h - g.h; g.w = w; g.h = h; } // the printer counts paper in whole dots; a part of one would add up over the pages
  g.cw = p.cols > 1 ? (p.colw?.length === p.cols ? u(p.colw[0]) : (g.tw - g.colgap * (g.cols - 1)) / g.cols) : g.tw; // the first column
  g.k = V.mode === 'side' ? Infinity : p.cols > 1 || pages.many || p.mirror ? 1 : V.across;
  return g;
};

/* ---------- sections ---------- */
// A paragraph with `sec` ends a section and holds its page setup and headers. The last section is the document's own.

const WHOLE = ['color', 'hyphen'], MARGINS = ['hdr', 'ftr', 'hdr1', 'ftr1', 'hdr2', 'ftr2'];
let pages = []; // one entry a sheet: where it lies, its measures, and the section it belongs to
let secRule, secBase = '';
const marks = () => [...E.body.querySelectorAll('p[data-sec]')].filter((p) => !p.closest('td'));
/** Every section in order: page setup, headers, and the paragraph that ends it. */
export function sections() {
  const d = D.doc, l = marks().map((p) => { const s = J(p, 'p').sec, page = { ...d.page, start: null, nstart: null, nfmt: null, own: false, ...s.page }; for (const k of WHOLE) page[k] = d.page[k]; return { ...s, p, page, first: !!page.first }; });
  return [...l, { p: null, page: d.page, first: d.first, ...Object.fromEntries(MARGINS.map((k) => [k, d[k]])) }];
}
function keepSec(s, patch) {
  if (!s.p) { Object.assign(D.doc, patch); return; }
  const d = J(s.p, 'p'), { first, page, ...rest } = patch, was = d.sec.page;
  dressP(s.p, { ...d, sec: { ...d.sec, ...rest, page: { ...was, ...page, first: first ?? page?.first ?? was.first } } });
}
/** The section the caret, or the open header, is in. */
export function secIndex() {
  if (!E.body?.querySelector('.sec')) return 0;
  if (slot) return +E.root.dataset.sec || 0;
  const p = getSel().start.p, m = marks(), i = m.findIndex((q) => q === p || p.compareDocumentPosition(q) & 4);
  return i < 0 ? m.length : i;
}
/** Reads and writes the current section the way `D.doc` is read and written: page, first, hdr, ftr and the rest. */
export function sect(i) {
  if (!E.body?.querySelector('.sec') && !E.body?.querySelector('p[data-sec]')) return D.doc;
  const all = sections(), n = i ?? secIndex(), s = all[n], o = {};
  for (const k of ['page', 'first', ...MARGINS]) Object.defineProperty(o, k, {
    get: () => s[k],
    set: (v) => {
      if (k === 'page') { const whole = Object.fromEntries(WHOLE.map((w) => [w, v[w]])); D.doc.page = { ...D.doc.page, ...whole }; s.page = v; return keepSec(s, { page: v }); }
      if (k === 'first') { s.first = v; return keepSec(s, { first: v }); }
      let a = n; while (a && !all[a].page.own) a--;
      for (let b = a; b < all.length && (b === a || !all[b].page.own); b++) { all[b][k] = v; keepSec(all[b], { [k]: v }); }
    },
  });
  return o;
}
/** Points of text width a page setup leaves: one column's worth when there are several. */
const textWidth = (p) => geo(p).cw / PT;
const secOf = (t) => { const m = marks(), i = m.findIndex((q) => t.compareDocumentPosition(q) & 4); return i < 0 ? m.length : i; };
const wide = (t) => getCols(t).reduce((a, b) => a + b, 0), indent = (t) => { const d = J(t, 't'); return (d.align || 'left') === 'left' ? d.il || 0 : 0; };
/** Room a table has: its cell, or the text width where it stands. */
export const roomFor = (t) => { const td = t.parentNode.closest?.('td'); if (!td) return textWidth(sections()[secOf(t)].page); const c = getComputedStyle(td); return (td.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight)) / PT; };
function scaleTable(t, k) { setCols(t, getCols(t).map((c) => +(c * k).toFixed(2))); for (const n of t.querySelectorAll('td > table')) if (n.parentNode.closest('table') === t) scaleTable(n, k); }
/** Tables that fitted the old text area fit the new one, and ones that filled it still fill it. */
export function setPage(patch, everywhere) {
  const tables = E.body && D.doc ? [...E.body.querySelectorAll('table')].filter((t) => !t.parentNode.closest('td')) : [], was = tables.length ? sections().map((s) => textWidth(s.page)) : [];
  changePage(patch, everywhere); if (!tables.length) return;
  const now = sections().map((s) => textWidth(s.page));
  for (const t of tables) {
    const i = secOf(t), a = was[i], b = now[i], il = indent(t), w = wide(t); if (Math.abs(a - b) < 0.1 || w + il > a + 12 || b < 20) continue;
    const full = w + il > a - 2; if (!full && w + il <= b) continue;
    const to = Math.max(12 * getCols(t).length, full ? w + il > a ? b + (w + il - a) - il : b - il : b - il); scaleTable(t, to / w);
  }
}
/** Change page setup here, or in every section. */
function changePage(patch, everywhere) {
  if (everywhere) for (let i = 0, n = sections().length; i < n; i++) { const s = sect(i); s.page = { ...s.page, ...patch }; }
  else { const s = sect(); s.page = { ...s.page, ...patch }; }
}
/** End the section at the caret; what follows starts as `start` says. */
export function newSection(start) {
  if (E.root !== E.body) closeMargin();
  const s = getSel().start; if (s.p.closest('td') || s.p.dataset.note) return 'Put the caret outside the table or note, then add the section break.';
  const n = secIndex(), all = sections(), here = all[n], { p: _, first, page, ...rest } = here;
  const up = s.p.previousElementSibling, neat = !s.o && up?.nodeName === 'P' && !up.dataset.sec && getSel().empty;
  if (!neat) { if (J(s.p, 'p').list && !plen(s.p)) enter(); enter(); }
  const q = getSel().start.p, p = q.previousElementSibling;
  dressP(p, { ...J(p, 'p'), sec: structuredClone({ ...rest, page: { ...page, first } }) });
  keepSec(here.p === s.p && !neat ? { ...here, p: q } : here, { page: { ...page, start: start || null, own: false, nstart: null } });
  if (J(q, 'p').list) dressP(q, { ...J(q, 'p') });
  commit(); layout();
}
export function linkSection(yes) {
  const n = secIndex(); if (!n) return;
  if (slot) closeMargin();
  const all = sections();
  for (let b = n; b < all.length && (b === n || !all[b].page.own); b++) keepSec(all[b], { page: { ...all[b].page, own: b === n ? !yes : false }, ...(yes ? Object.fromEntries(MARGINS.map((k) => [k, all[n - 1][k] || []])) : {}) });
  commit(); layout();
}
/** Wrap each section in a box of its own when there is more than one, and tell how they group into runs of pages. */
function wrapSecs() {
  const all = sections(), m = all.slice(0, -1).map((s) => s.p), groups = [];
  all.forEach((s, i) => {
    const g = groups[groups.length - 1], same = g && ['continuous', 'nextColumn'].includes(s.page.start) && Math.abs(g.page.w - s.page.w) < 1 && Math.abs(g.page.h - s.page.h) < 1;
    if (same) g.secs.push({ ...s, i }); else groups.push({ page: s.page, secs: [{ ...s, i }] });
  });
  const tops = [...E.body.querySelectorAll(':scope > .sec')], boxes = () => [...E.body.querySelectorAll('.sec:not(:has(> .run)), .run')];
  if (!m.length && !tops.length) { groups[0].host = E.body; groups[0].secs[0].host = E.body; return groups; }
  const has = boxes(), fine = m.length && tops.length === E.body.children.length && tops.length === groups.length && has.length === all.length && tops.every((t, i) => (t.querySelectorAll(':scope > .run').length || 1) === groups[i].secs.length) && m.every((p, i) => p.parentNode === has[i] && p === has[i].lastElementChild) && has[m.length].children.length;
  if (!fine) {
    const s = E.root === E.body && !E.fresh ? getSel() : null, seen = s && [...E.body.querySelectorAll('.sec,.run')].length;
    while (E.body.querySelector('.sec,.run')) for (const b of E.body.querySelectorAll('.sec,.run')) b.replaceWith(...b.childNodes);
    if (m.length) {
      const kids = [...E.body.childNodes]; let k = 0;
      for (const g of groups) {
        const top = el('div', { className: 'sec' });
        for (const s of g.secs) { const box = g.secs.length > 1 ? top.appendChild(el('div', { className: 'run' })) : top; while (k < kids.length) { const c = kids[k++]; box.append(c); if (c === s.p) break; } }
        E.body.append(top);
      }
      const last = boxes().pop(); if (!last.children.length || last.firstElementChild.classList.contains('notes')) last.prepend(renderP({ runs: [] }));
    }
    if (s && !s.cells && s.a.p.isConnected && (document.activeElement === E.body || seen != null)) setSel(s.a, s.f, false);
  }
  const now = m.length ? boxes() : [E.body]; let n = 0;
  groups.forEach((g, i) => { g.host = m.length ? E.body.children[i] : E.body; for (const s of g.secs) s.host = now[n++]; });
  return groups;
}
hooks.repush = () => layout();
hooks.refont = () => schedule(30);
hooks.paged = () => pages.length > 0;
/** Do something that needs pages while a view without them is showing. */
hooks.onPaper = (f) => { const was = V.mode; V.mode = 'print'; layout(); try { return f(); } finally { V.mode = was; layout(); } };
hooks.secPages = (s) => pages.filter((q) => q.sec === s && !q.blank).length;
hooks.pageNo = (i) => pages[i - 1] && { no: pages[i - 1].no, fmt: pages[i - 1].fmt };

export function initLayout() {
  stack = $('stack'); sheets = $('sheets'); over = $('over'); desk = $('desk');
  E.body = E.root = $('doc');
  attach(E.body);
  on('change', (k) => {
    if (E.root !== E.body && slot) sect()[slot] = readBlocks(E.root);
    schedule(k === 'type' ? 60 : 0);
  });
  stack.addEventListener('dblclick', (e) => {
    if (!paged() || E.locked || e.target.closest('.hd,.ft,.obj')) return;
    const at = toPage(e.clientX, e.clientY), g = at?.g;
    if (!at) return;
    if (at.y < g.mt - 4) openMargin('hdr', at.i);
    else if (at.y > g.h - g.mb + 4) openMargin('ftr', at.i);
  });
  // A click in the empty part of a page puts the caret at the nearest text on that page.
  stack.addEventListener('mousedown', (e) => {
    if (E.root !== E.body && !e.target.closest('.editing')) { const was = boxed; closeMargin(); if (!was || !e.target.closest('.sheet,#doc')) return; }
    if (e.target.closest('.sheet') && !e.target.closest('.editing') && e.button === 0) {
      e.preventDefault();
      caretNear(e.clientX, e.clientY);
    }
  });
  desk.addEventListener('mousedown', (e) => { if (boxed && !e.target.closest('#stack') && e.offsetX < desk.clientWidth) closeMargin(); });
  matchMedia('print').addEventListener('change', (e) => printMode(e.matches));
  new ResizeObserver(() => drawRuler()).observe(desk);
  desk.addEventListener('scroll', () => { drawRuler(); status(); }, { passive: true });
}

function caretNear(cx, cy) {
  const at = toPage(cx, cy), g = at?.g, z = V.zoom, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  if (!at) return;
  const px = cx - at.x * z, py = cy - at.y * z, x = px + clamp(at.x, g.ml + 2, g.w - g.mr - 2) * z, y = py + clamp(at.y, g.mt + 2, g.h - g.mb - 4) * z;
  let hit = null, far = Infinity;
  for (const p of E.body.querySelectorAll('p')) for (const r of p.getClientRects()) {
    if (r.bottom <= py || r.top >= py + g.h * z || r.right <= px || r.left >= px + g.w * z) continue;
    const dy = Math.max(r.top - y, y - r.bottom, 0), dx = Math.max(r.left - x, x - r.right, 0);
    if (dy * 4 + dx < far) { far = dy * 4 + dx; hit = { p, r }; }
  }
  if (!hit) { const all = E.body.querySelectorAll('p'); return setSel({ p: all[all.length - 1], o: plen(all[all.length - 1]) }); }
  const { p, r } = hit, c = document.caretPositionFromPoint(clamp(x, r.left + 1, r.right - 1), clamp(y, r.top + 3, r.bottom - 3));
  const pos = c && p.contains(c.offsetNode) ? locate(c.offsetNode, c.offset) : null;
  setSel(pos || { p, o: y > r.bottom ? plen(p) : 0 });
}

let t = 0;
export function schedule(ms = 0) { clearTimeout(t); t = setTimeout(layout, ms); }
const after = [];
export const onLayout = (f) => after.push(f);

/** Things in front of or behind the text that are placed from the page or its margins, not from their paragraph. */
function anchor(e, o) {
  const p = e.closest('p'); if (!pages.length || !p?.isConnected || !stack.contains(p)) return;
  const s = e.closest('.sheet'), r = p.getClientRects()[0], b = stack.getBoundingClientRect(), z = printingNow ? 1 : V.zoom; if (!r) return;
  const q = pages[s ? +s.dataset.i : pageOf(p) - 1]; if (!q) return;
  const g = q.g, px = (r.left - b.left) / z - q.x, py = (r.top - b.top) / z - q.y, W = o.w * PT, H = o.h * PT, cs = getComputedStyle(p), pad = parseFloat(cs.paddingLeft) || 0;
  const [x0, x1] = o.rx === 'page' ? [0, g.w] : o.rx === 'margin' ? [g.ml, g.w - g.mr] : [px + pad, px + r.width], [y0, y1] = o.ry === 'page' ? [0, g.h] : o.ry === 'margin' ? [g.mt, g.h - g.mb] : [py, py + r.height];
  const x = o.ax ? { center: (x0 + x1 - W) / 2, right: x1 - W }[o.ax] ?? x0 : x0 + (o.x || 0) * PT, y = o.ay ? { center: (y0 + y1 - H) / 2, bottom: y1 - H }[o.ay] ?? y0 : y0 + (o.y || 0) * PT;
  if (o.ax) { o.x = +((x - x0) / PT).toFixed(2); if (o.wrap !== 'both') delete o.ax; } if (o.ay) { o.y = +((y - y0) / PT).toFixed(2); delete o.ay; } // from now on it is measured, so it can be dragged
  e.style.left = `${(x - px).toFixed(2)}px`; e.style.top = `${(y - py).toFixed(2)}px`;
}
hooks.anchor = anchor;
/** After pages are known: put page-placed things where they belong, and cut what hangs over the paper's edge. */
function anchors() {
  const b = stack.getBoundingClientRect(), z = printingNow ? 1 : V.zoom, l = [];
  for (const e of stack.querySelectorAll('.obj:is([data-wrap=front], [data-wrap=behind], [data-wrap=both])')) { const o = D.doc.objs[e.dataset.o]; if (!o) continue; if (o.rx || o.ry || o.ax || o.ay) anchor(e, o); l.push([e, o]); }
  const cut = l.map(([e, o]) => {
    const r = e.getBoundingClientRect(), p = e.closest('p'), q = p && !e.closest('.sheet') && pages[pageOf(p) - 1]; if (!q || o.rot) return '';
    const x = (r.left - b.left) / z - q.x, y = (r.top - b.top) / z - q.y, w = r.width / z, h = r.height / z, c = [-y, x + w - q.g.w, y + h - q.g.h, -x].map((v) => Math.max(0, v));
    return c.some((v) => v > 1) ? `inset(${c.map((v) => `${v.toFixed(1)}px`).join(' ')})` : '';
  });
  l.forEach(([e], i) => { if (e.style.clipPath !== cut[i]) e.style.clipPath = cut[i]; });
}
export function restyle() { $('docstyles').textContent = styleCss(); boxRules(); sig = ''; layout(); }

export function layout(printing = false) {
  clearTimeout(t);
  if (!D.doc) return;
  hooks.before?.();
  printingNow = printing;
  const newly = !pages.length;
  const G = wrapSecs(), many = G.length > 1 || G[0].secs.length > 1;
  pages.many = many;
  joinBoxes(); tabStops(); around(printing ? 1 : V.zoom);
  const gap = printing ? 0 : GAP, p = D.doc.page, b = E.body.style;
  secRule ??= document.head.appendChild(el('style'));
  stack.dataset.mode = V.mode;
  stack.style.zoom = printing ? 1 : V.zoom;
  stack.style.setProperty('--k', printing ? 1 : +(V.zoom * devicePixelRatio).toFixed(4));
  // Naming the language, even the same one again, makes the browser style every word afresh.
  const tongue = (e, l) => { if ((e.getAttribute('lang') || '') !== l) l ? e.setAttribute('lang', l) : e.removeAttribute('lang'); };
  tongue(stack, D.doc.lang || 'en-US');
  stack.classList.toggle('grid', V.grid);
  stack.classList.toggle('marks', V.marks);
  stack.dataset.markup = V.markup;
  b.hyphens = p.hyphen ? 'auto' : 'manual'; tongue(E.body, p.hyphen && /^en\b/.test(stack.lang) ? 'en-US' : ''); // Word parts every kind of English alike
  stack.style.setProperty('--paper', p.color || '#fff');
  for (const k of ['columnCount', 'columnGap', 'columnHeight', 'columnWrap', 'rowGap', 'left', 'top', 'columnFill', 'columnRule', 'width']) if (many || !paged() && !printing) b[k] = '';
  if (!paged() && !printing) {
    const g = geo(p);
    V.count = 1; pages = []; pages.many = many;
    sheets.replaceChildren(); sig = ''; secBase = ''; rules(secRule, '');
    b.width = V.mode === 'web' ? '100%' : V.mode === 'read' ? '' : `${g.tw}px`; stack.style.width = V.mode === 'web' ? 'calc(100% - 48px)' : ''; stack.style.height = '';
    over.replaceChildren();
    fitNotes([], V.zoom); alignPages([], V.zoom); repeatHeads([], V.zoom);
  } else {
    const side = V.mode === 'side' && !printing, list = [], wide = Math.max(...G.map((q) => q.page.w * PT));
    const ownW = (q) => (q.cols * q.colw[0] + (q.cols - 1) * q.gap) * PT, flow = (g, q, k) => ({
      width: ownWidths(q) ? `${ownW(q)}px` : `${k * g.tw + (k - 1) * (g.ml + g.mr + gap)}px`, columnCount: q.cols > 1 ? q.cols : k, columnGap: `${q.cols > 1 ? g.colgap : g.ml + g.mr + gap}px`, columnFill: 'auto',
      columnHeight: `${g.th + SLACK}px`, columnWrap: side ? 'nowrap' : 'wrap', rowGap: `${g.mt + g.mb + gap - SLACK}px`, columnRule: q.rule && q.cols > 1 && !ownWidths(q) ? '.75pt solid #9aa39e' : '',
    });
    const css = (o) => Object.entries(o).filter(([, v]) => v !== '').map(([k, v]) => `${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:${v}`).join(';');
    let x = 0, y = 0, no = 0, css0 = many ? '#doc{left:0;top:0;width:100%}' : '';
    const starts = [];
    if (many) { // rules rather than inline styles, so undo compares only what was written
      G.forEach((q, i) => {
        q.g = geo(q.page); q.one = q.secs.length > 1 ? { ...q.page, cols: 1 } : q.page;
        css0 += `#doc>.sec:nth-child(${i + 1}){${css({ ...flow(q.g, q.one, 1), position: 'absolute' })}}`;
        if (q.secs.length > 1) q.secs.forEach((s, j) => {
          const c = s.page; if (ownWidths(c)) css0 += `#doc>.sec:nth-child(${i + 1})>.run:nth-child(${j + 1}){width:${ownW(c)}px}`; if (c.cols > 1) css0 += `#doc>.sec:nth-child(${i + 1})>.run:nth-child(${j + 1}){column-count:${c.cols};column-gap:${c.gap}pt;column-fill:${j < q.secs.length - 1 ? 'balance' : 'auto'};${c.rule && !ownWidths(c) ? 'column-rule:.75pt solid #9aa39e;' : ''}}`;
          const dl = c.ml - q.page.ml, dr = c.mr - q.page.mr; if (dl || dr) css0 += `#doc>.sec:nth-child(${i + 1})>.run:nth-child(${j + 1}){margin:0 ${dr}pt 0 ${dl}pt}`;
        });
      });
      if (push.lift) css0 += `#doc>.sec:nth-child(1)::before{content:'';display:block;margin-top:${-push.lift}px}`;
      if (secBase !== css0) { secBase = css0; rules(secRule, css0); }
    } else { secBase = ''; rules(secRule, push.lift ? `#doc::before{content:'';display:block;margin-top:${-push.lift}px}` : ''); }
    if (!many) { const g = geo(p); Object.assign(b, flow(g, p, side || printing ? 1 : g.k), { left: `${g.ml}px`, top: `${g.mt}px` }); }
    const zz = printing ? 1 : V.zoom, frames = G.map((q, i) => { const g = q.g || geo(q.page), c = many ? q.one.cols : q.page.cols, k = side || printing || many ? 1 : g.k; return { host: q.host, th: g.th, rowStep: side ? 1e9 : g.th + g.mt + g.mb + gap, n: side ? 1e6 : c > 1 ? c : k, colStep: ownWidths(many ? q.one : q.page) ? (q.page.colw[0] + q.page.gap) * PT : c > 1 ? (g.tw + g.colgap) / c : g.tw + g.ml + g.mr + gap, width: ownWidths(many ? q.one : q.page) ? q.page.colw[0] * PT : c > 1 ? (g.tw - g.colgap * (c - 1)) / c : g.tw, va: c > 1 || k > 1 || side || q.secs.length > 1 ? null : q.page.va, pick: many ? `#doc>.sec:nth-child(${i + 1})` : '#doc' }; });
    printingNow = printing; uneven(G, many); fills(G, many, zz, gap); alignPages([], zz); let heads = repeatHeads(frames, zz); const feet = fitNotes(frames.map(({ va, pick, ...f }) => f), zz); if (heads.length && feet) heads = repeatHeads(frames, zz); alignPages(frames, zz);
    G.forEach((q, i) => {
      const g = q.g || geo(q.page), k = side || printing || many ? 1 : g.k, h = q.host, rg = g.mt + g.mb + gap, cg = g.ml + g.mr + gap, cols = many ? q.one.cols : q.page.cols;
      if (!many) { Object.assign(b, flow(g, q.page, k), { left: `${g.ml}px`, top: `${g.mt}px` }); }
      if (cols > 1) alignBreaks(g, h);
      let count;
      if (side) count = Math.max(1, Math.round((h.scrollWidth + cg) / (g.tw + cg)));
      else {
        const rows = Math.max(1, Math.round((h.offsetHeight + rg) / (g.th + rg)));
        count = k === 1 ? rows : rows * k;
        if (k > 1) { const r = rectOf(h.lastElementChild), z = V.zoom, t = stack.getBoundingClientRect(); if (r) count = Math.min(count, Math.floor((r.top - t.top + 1) / z / (g.h + gap)) * k + Math.max(0, Math.floor((r.left - t.left) / z / (g.w + gap))) + 1); }
      }
      const s0 = q.secs[0], mir = q.page.mirror && k === 1 && !side ? g.ml - g.mr : 0, left = (side || printing ? 0 : (wide - g.w) / 2) + Math.max(0, -mir), put = (at, more) => list.push(mir && more.no % 2 === 0 ? { x: left + mir, y: y + at * (g.h + gap), g: { ...g, ml: g.mr, mr: g.ml }, ...more } : { x: side ? x : left + (at % k) * (g.w + gap), y: side ? 0 : y + Math.floor(at / k) * (g.h + gap), g, ...more });
      const want = { evenPage: 0, oddPage: 1 }[s0.page.start];
      no = s0.page.nstart ?? no + 1;
      if (i && want != null && no % 2 !== want) { put(0, { blank: true, no, sec: s0.i, page: q.page }); if (side) x += g.w + gap; else y += g.h + gap; no++; }
      const x0 = x;
      starts.push({ x: side ? x0 : left, y });
      for (let j = 0; j < count; j++) { put(j, { sec: s0.i, page: q.page, no: no + j, fmt: s0.page.nfmt, lead: j === 0, q, j }); if (side) x += g.w + gap; }
      if (!side) y += Math.ceil(count / k) * (g.h + gap);
      no += count - 1;
    });
    if (many) rules(secRule, css0 + starts.map((s, i) => `#doc>.sec:nth-child(${i + 1}){left:${s.x + G[i].g.ml}px;top:${s.y + G[i].g.mt}px}`).join(''));
    pages = list; pages.many = many;
    V.count = list.length;
    // A section that starts part way down a page takes over the headers from the next page on.
    for (const q of G) if (q.secs.length > 1) for (const s of q.secs.slice(1)) { const from = pageOf(s.host.firstElementChild); for (let i = from; i < list.length; i++) if (list[i].q === q) { list[i].sec = s.i; list[i].fmt = s.page.nfmt; list[i].lead = false; } }
    const last = list[list.length - 1], kk = many || side || printing ? 1 : G[0].g?.k ?? geo(p).k;
    stack.style.width = `${side ? last.x + last.g.w : many ? wide : G[0].page.mirror ? Math.max(...list.map((q) => q.x + q.g.w)) : Math.min(kk, V.count) * (last.g.w + gap) - gap}px`;
    stack.style.height = `${side ? Math.max(...list.map((q) => q.g.h)) : last.y + last.g.h}px`;
    const S = G.flatMap((q) => q.secs); readQuoted(S); const s = JSON.stringify([quoted, list.map((q) => [q.x, q.y, q.sec, q.no, q.blank]), V.mode, gap, S.map(({ p: _, host, ...r }) => r), D.doc.even, D.doc.meta, hooks.stamp?.()]);
    if (s !== sig && !(slot && E.root !== E.body && sheets.children.length === V.count)) {
      sig = s;
      const keep = slot && E.root !== E.body ? { slot, i: +E.root.closest('.sheet').dataset.i } : null;
      if (keep) leave();
      sheets.replaceChildren(...list.map((q, i) => sheet(i, q, S[q.sec]))); tabStops();
      if (pushed()) { sig = ''; if (keep) openMargin(keep.slot, Math.min(keep.i, V.count - 1)); return layout(printing); }
      if (keep) openMargin(keep.slot, Math.min(keep.i, V.count - 1));
    }
    over.replaceChildren(); setNotes(feet, zz, over, stack.getBoundingClientRect()); drawHeads(heads, zz, over, stack.getBoundingClientRect());
    lineNumbers(S); anchors();
  }
  // Text beside a picture was first measured at the width of the view before; once more now that there are pages.
  if (newly && pages.length && E.body.querySelector('.obj:not([data-wrap=inline])')) return layout(printing);
  if (!printing) { if (boxed) placeBox(); drawRuler(); status(); after.forEach((f) => f()); }
}

/** Reads how much room the headers and footers need; true when that has changed and the pages must be laid out again. */
function pushed() {
  const need = (cls, own) => Math.max(0, ...[...sheets.children].slice(0, 12).flatMap((s) => [...s.querySelectorAll(cls)].filter((z) => z.dataset.slot.endsWith('1') === own && z.textContent.trim()).map((z) => (cls === '.hd' ? z.offsetTop + z.offsetHeight : s.offsetHeight - z.offsetTop))));
  const p = sections()[0].page, t0 = need('.hd', false), b0 = need('.ft', false), t = t0 > p.mt * PT + 0.5 ? t0 : 0, b = b0 > p.mb * PT + 0.5 ? b0 : 0, lift = t && sections()[0].first ? Math.max(0, t - Math.max(p.mt * PT, need('.hd', true))) : 0;
  if (Math.abs(t - push.t) < 0.5 && Math.abs(b - push.b) < 0.5 && Math.abs(lift - push.lift) < 0.5) return false;
  Object.assign(push, { t, b, lift }); return true;
}

/** Paragraphs one after another with the same border stand in one box, as in Word: no line between them, and the space between them inside. */
function joinBoxes() {
  const key = (p) => { const d = J(p, 'p'); return d.bd?.includes('t') && d.bd.includes('b') ? JSON.stringify([d.bd, d.bdw, d.bds, d.bdc, d.bdp, d.il || 0, d.ir || 0, d.rtl]) : ''; }, was = new Set(stack.querySelectorAll('p.bj,p.bn'));
  for (const p of stack.querySelectorAll('p[data-p*=\'"bd"\']')) {
    const q = p.nextElementSibling, k = key(p); if (!k || q?.nodeName !== 'P' || key(q) !== k) continue;
    const v = Math.max(parseFloat(p.style.marginBottom) || 0, parseFloat(q.style.marginTop) || 0); if (q.style.getPropertyValue('--bj') !== `${v}pt`) q.style.setProperty('--bj', `${v}pt`);
    if (!p.classList.contains('bn')) p.classList.add('bn'); if (!q.classList.contains('bj')) q.classList.add('bj'); p.isNext = true; q.isJoined = true;
  }
  for (const p of was) { if (!p.isNext) p.classList.remove('bn'); if (!p.isJoined) p.classList.remove('bj'); }
  for (const p of stack.querySelectorAll('p.bj,p.bn')) { p.isNext = p.isJoined = false; }
}

/* Tab stops: each tab gets a width that ends it, or the text after it, on its stop. */
const tabSeen = new WeakMap();
export function tabStops() {
  for (const p of stack.querySelectorAll('p[data-tabs]')) {
    const tabs = [...p.querySelectorAll('.tab')]; if (!tabs.length) continue;
    const d = J(p, 'p'), key = `${p.dataset.p}|${p.dataset.s}|${p.innerHTML.length}|${p.textContent}|${p.clientWidth}`;
    if (tabSeen.get(p) === key) continue;
    const st = getComputedStyle(p), rtl = st.direction === 'rtl', lead = parseFloat(st.marginInlineStart) / PT, stops = [...d.tabs].sort((a, b) => a.p - b.p), zoom = (printingNow ? 1 : V.zoom) * PT;
    const box = p.getBoundingClientRect(), x0 = rtl ? box.right : box.left, r = document.createRange();
    for (const t of tabs) { t.style.tabSize = ''; delete t.dataset.ld; }
    tabs.forEach((t, i) => {
      const q = t.getClientRects()[0]; if (!q) return;
      const x = (rtl ? x0 - q.right : q.left - x0) / zoom + lead, stop = stops.find((s) => s.p > x + 0.5);
      if (!stop) return;
      let w = 0;
      if (stop.a && stop.a !== 'left') { // the text up to the next tab hangs off the stop
        r.setStartAfter(t); if (tabs[i + 1]) r.setEndBefore(tabs[i + 1]); else r.setEndAfter(p.lastChild);
        if (stop.a === 'decimal') { const m = r.toString().search(/[.,](?=\d*\s*$)/); if (m >= 0) { const w2 = document.createTreeWalker(p, 4); let n = w2.nextNode(), left = m; while (n && !(r.comparePoint(n, 0) >= 0)) n = w2.nextNode(); while (n && n.length < left) { left -= n.length; n = w2.nextNode(); } if (n) r.setEnd(n, left); } }
        const line = [...r.getClientRects()]; w = line.reduce((a, c) => (Math.abs(c.bottom - line[0].bottom) < 8 * V.zoom ? a + 0 : a), 0) + (line.length ? (Math.max(...line.map((c) => c.right)) - Math.min(...line.map((c) => c.left))) / zoom : 0);
        if (stop.a === 'center') w /= 2;
      }
      t.style.tabSize = `${Math.max(stop.p - lead - w - (stop.a && stop.a !== 'left' ? 0.12 : 0), x - lead + 1).toFixed(2)}pt`;
      if (stop.l) t.dataset.ld = stop.l;
    });
    tabSeen.set(p, key);
  }
}

/* Borders made of little pictures. Word draws its own artwork for the same names; these are plain versions of it. */
const star = (r, R, n = 5) => Array.from({ length: n * 2 }, (_, i) => { const a = (Math.PI * i) / n - Math.PI / 2, q = i % 2 ? r : R; return `${(12 + q * Math.cos(a)).toFixed(1)},${(12 + q * Math.sin(a)).toFixed(1)}`; }).join(' ');
const MOTIF = {
  stars: `<polygon points="${star(4, 10)}" fill="#fff" stroke="C"/>`, starsBlack: `<polygon points="${star(4, 10)}" fill="C"/>`, hearts: '<path d="M12 21C2 13 3 5 8 5c2 0 3 1 4 3 1-2 2-3 4-3 5 0 6 8-4 16z" fill="R"/>',
  snowflakes: '<path d="M12 2v20M3.3 7l17.4 10M20.7 7L3.3 17M9 3l3 3 3-3M9 21l3-3 3 3" fill="none" stroke="B" stroke-width="1.4"/>', sun: `<polygon points="${star(6.5, 11, 10)}" fill="Y"/><circle cx="12" cy="12" r="5" fill="#fff4c4"/>`, moons: '<path d="M16 3a9.500 9.500 0 1 0 0 18a8 9 0 0 1 0-18z" fill="Y"/>',
  checkered: '<path d="M0 0h12v12H0zM12 12h12v12H12z" fill="C"/>', basicBlackDots: '<circle cx="12" cy="12" r="6.500" fill="C"/>', basicBlackSquares: '<path d="M5 5h14v14H5z" fill="C"/>', basicBlackDashes: '<path d="M2 8h20v8H2z" fill="C"/>', zigZag: '<path d="M0 18L12 6l12 12" fill="none" stroke="C" stroke-width="3"/>', triangles: '<path d="M12 3l10 18H2z" fill="C"/>',
  christmasTree: '<path d="M12 2l5 7h-3l5 6h-4l5 5H4l5-5H5l5-6H7z" fill="G"/><path d="M10.500 20h3v3h-3z" fill="#7a4a21"/>', flowersTiny: `${[0, 72, 144, 216, 288].map((a) => `<circle cx="12" cy="6" r="4" fill="P" transform="rotate(${a} 12 12)"/>`).join('')}<circle cx="12" cy="12" r="3" fill="Y"/>`, musicNotes: '<path d="M9 18V5l10-2v13" fill="none" stroke="C" stroke-width="2"/><ellipse cx="6.500" cy="18" rx="3" ry="2.500" fill="C"/><ellipse cx="16.500" cy="16" rx="3" ry="2.500" fill="C"/>',
};
export const ART_BORDERS = [['stars', 'Stars'], ['starsBlack', 'Black stars'], ['hearts', 'Hearts'], ['flowersTiny', 'Flowers'], ['snowflakes', 'Snowflakes'], ['sun', 'Sun'], ['moons', 'Moons'], ['christmasTree', 'Trees'], ['musicNotes', 'Music notes'], ['checkered', 'Checks'], ['triangles', 'Triangles'], ['zigZag', 'Zigzag'], ['basicBlackDots', 'Dots'], ['basicBlackSquares', 'Squares'], ['basicBlackDashes', 'Dashes']];
const motif = (n, c) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${(MOTIF[n] || MOTIF.basicBlackSquares).replace(/"([CRBYGP])"/g, (_, k) => `"${c || { C: '#1f2523', R: '#c8322f', B: '#3c78b4', Y: '#e0a21a', G: '#2f7d46', P: '#c2588f' }[k]}"`)}</svg>`)}")`;
export function artFrame({ border, bw, bc, bsides }, g) {
  const n = border.slice(4), z = (bw || 16) * PT, inset = 24 * PT, W = g.w - inset * 2, H = g.h - inset * 2, f = el('div', { className: 'artframe', 'aria-hidden': 'true' }), pic = motif(n, bc), nx = Math.max(2, Math.round(W / z)), ny = Math.max(2, Math.round(H / z)) - 2, tx = W / nx, ty = (H - 2 * tx) / ny;
  const side = (k, css, w, h) => (!bsides || bsides.includes(k)) && f.append(el('i', { style: `${css};background:${pic.replaceAll('"', "'")} 0 0/${w}px ${h}px` }));
  side('t', `left:${inset}px;top:${inset}px;width:${W}px;height:${tx}px`, tx, tx); side('b', `left:${inset}px;bottom:${inset}px;width:${W}px;height:${tx}px`, tx, tx); side('l', `left:${inset}px;top:${inset + tx}px;width:${tx}px;height:${H - 2 * tx}px`, tx, ty); side('r', `right:${inset}px;top:${inset + tx}px;width:${tx}px;height:${H - 2 * tx}px`, tx, ty); return f;
}
/* CSS columns are all one width. Where a section asks for its own widths, each run of paragraphs is stretched
   or narrowed to the column it landed in. A paragraph that crosses into a wider column is held
   narrow by an empty float until it gets there. In other cases it takes the space its columns share. */
let colStyle = null;
const ownWidths = (p) => p.cols > 1 && p.colw?.length === p.cols;
const colSpots = (p) => { let x = 0; return p.colw.map((w) => { const o = { x: x * PT, w: w * PT }; x += w + p.gap; return o; }); };
let fillRule;
/**
 * Where columns that end part way down a page break. Word tries a height somewhat over an even share, then more,
 * until everything fits (24 and then 18 points come nearest to it: 343 of 379 breaks measured); the browser looks for the lowest height, which can put the break somewhere else.
 * A break set here also keeps the space above the first paragraph of the next column, as Word does part way down a page.
 */
function fills(G, many, zz, gap) {
  fillRule ??= document.head.appendChild(el('style'));
  if (!many || V.mode === 'side') { if (fillRule.textContent) fillRule.textContent = ''; return; }
  let last = fillRule.textContent; const sized = new Map(); // heights hold for every round
  for (let n = 0; n < 16; n++) {
    const css = G.map((q, i) => (q.secs.length < 2 ? '' : q.secs.map((s, j) => {
      const c = s.page.cols; if (!(c > 1) || ownWidths(s.page) || !s.host || s.host.querySelector(':scope > p[data-cb]')) return '';
      const g = q.g || geo(q.page), step = g.th + g.mt + g.mb + gap, at = `#doc>.sec:nth-child(${i + 1})>.run:nth-child(${j + 1})>:nth-child(`, units = sized.get(s.host) || columnUnits(s.host, at, zz); sized.set(s.host, units);
      if (units.length < 2) return '';
      const y = (s.host.getBoundingClientRect().top - q.host.getBoundingClientRect().top) / zz + 2, top = Math.max(0, y - Math.floor(y / step) * step - 2);
      const even = j < q.secs.length - 1, key = `${units.length} ${units.reduce((a, u) => a + u.full, top).toFixed(1)}`, seen = s.host.seen?.key === key ? s.host.seen : null;
      const page = (u) => Math.floor(((u.e.getClientRects()[0]?.top ?? 0) - q.host.getBoundingClientRect().top) / zz / step + 0.002);
      // What is meant for one column has to stand in one. If a row went over by a hair, a break after it would leave the rest of that column empty: count on a little less room.
      const spot = (u) => { const b = u.e.getClientRects()[0]; return b ? `${page(u)} ${Math.round(b.left / zz)}` : ''; }, put = s.host.put;
      const less = put?.key === key ? put.less : 0, over = n && put?.key === key && put.cuts && [put.from, ...put.cuts].some((a, i, l) => i < l.length - 1 && spot(units[a]) !== spot(units[l[i + 1] - 1]));
      const res = breaks(units, c, top, g.th - (over && less < 6 ? less + 2 : less), even && !seen?.look, seen?.from); s.host.put = { key, less: over && less < 6 ? less + 2 : less, from: res.from, cuts: !seen && res.even };
      // A row that fits by a hair on paper may not on the page. Then the last page is looked up, with no breaks of ours in it, and shared out from there.
      if (seen?.look) { if (n > seen.look) { const tail = units.findLast((u) => u.h > 1), at0 = units.findIndex((u) => page(u) === page(tail)); s.host.seen = { key, from: at0 }; return breaks(units, c, top, g.th, true, at0).map((u) => `${u.sel}{break-before:column}`).join(''); } } else if (even && !seen && n && res.even?.length && ((end) => [res.from, res.even[0]].some((k) => page(units[k]) !== end) || (res.from && page(units[res.from - 1]) === end))(page(units.findLast((u) => u.h > 1)))) { s.host.seen = { key, look: n }; return breaks(units, c, top, g.th, false).map((u) => `${u.sel}{break-before:column}`).join(''); }
      return res.map((u) => `${u.sel}{break-before:column}`).join('');
    }).join(''))).join('');
    if (css === last) break; fillRule.textContent = last = css;
  }
}
/** The pieces that can stand in a column, with the height each takes; none of it depends on where the breaks are now. */
function columnUnits(host, at, zz) {
  const units = [], space = (e, side) => parseFloat(getComputedStyle(e)[side]) || 0;
  [...host.children].forEach((e, k) => {
    if (e.nodeName === 'TABLE') [...e.rows].forEach((r, m) => units.push({ e: r, tb: k, sel: `${at}${k + 1})>tbody>tr:nth-child(${m + 1})`, h: r.getBoundingClientRect().height / zz, kn: r.dataset.kn != null || [...r.cells].some((x) => x.rowSpan > 1), loose: r.dataset.ns == null && r.getBoundingClientRect().height / zz > 34, mt: 0, mb: 0, lines: 1 }));
    else { const l = [...e.getClientRects()]; if (!l.length) return; const h = l.reduce((a, x) => a + x.height, 0) / zz, lh = parseFloat(getComputedStyle(e).lineHeight) || h; units.push({ e, tb: -1, sel: `${at}${k + 1})`, h, kn: e.nodeName === 'P' && keeps(e), mt: space(e, 'marginTop'), mb: space(e, 'marginBottom'), lines: lh > 1 ? Math.max(1, Math.round(h / lh)) : 1 }); }
  });
  units.forEach((u, k) => { const v = units[k + 1]; u.full = u.h + (v ? Math.max(u.mb, v.mt) : 0); });
  return units;
}
/** The pieces that start a column, for a run of `c` columns that begins `top` down a page of height `th`. */
function breaks(units, c, top, th, even, known) {
  // One page of columns, each at most `most` high; gives the first piece of every column after the first, and where it stopped.
  const fill = (from, most, split) => {
    const cuts = []; let k = from, tight = true;
    for (let m = 0; m < c && k < units.length; m++) {
      const a = k; let used = 0;
      while (k < units.length && used + units[k].h <= most + 0.4) used += units[k++].full;
      if (k >= units.length) break;
      const u = units[k]; if (u.loose || (u.lines > 3 && most - used > (u.h / u.lines) * 2)) tight = false; // this one breaks inside
      const all = k; while (k > a && units[k - 1].kn) k--;
      if (k === a && split) k = all; // held together all the way: Word lets go
      if (k === a) return { cuts, end: k, stuck: true };
      if (m < c - 1) cuts.push(k);
    }
    return { cuts, end: k, tight };
  };
  // Inside a table Word goes on to a greater height while a later column would be clearly longer than the first.
  const level = (a, cuts) => { const at = [a, ...cuts, units.length], tall = at.slice(1).map((b, i) => units.slice(at[i], b).reduce((s, u) => s + u.full, 0)); return cuts.every((k, i) => units[k].tb < 0 || units[k].tb !== units[k - 1].tb || tall[i + 1] <= tall[0] + 10 * PT); };
  const out = []; let from = 0, room = th - top, page = 0;
  for (; page < 60; page++, room = th) {
    const r = fill(from, room); if (r.stuck && page) return out;
    if (!r.stuck && r.end >= units.length) break;
    if (!r.tight && !r.stuck) { if (known > 0) break; return out; } // cannot tell what is left for the last page
    if (!page && top > 3) out.push(...r.cuts.filter((k) => units[k].mt > 0));
    from = r.end;
  }
  let shared = null; if (known > 0 && even) { from = known; room = th; }
  if (even) {
    const total = units.slice(from).reduce((a, u) => a + u.full, 0);
    // What stays together is only parted when all of it would else end up in one column.
    for (const split of [false, true]) {
      let r; for (let H = total / c + 24 * PT; ; H += 18 * PT) { r = fill(from, Math.min(H, room), split); if ((!r.stuck && r.end >= units.length && level(from, r.cuts)) || H >= room) break; }
      if (r.stuck || r.end < units.length || (!split && !units.slice(r.cuts[0] ?? units.length).some((u) => u.h > 8))) continue;
      if (r.tight) { shared = r.cuts; out.push(...r.cuts); } break;
    }
  } else if (!page && top > 3) out.push(...fill(from, room).cuts.filter((k) => units[k].mt > 0));
  return Object.assign([...new Set(out)].map((k) => units[k]), { even: shared, from });
}
const keeps = (p) => p.dataset.p.includes('"kn":true') || (!p.dataset.p.includes('"kn":false') && !!styleOf(p.dataset.s).kn);

function uneven(G, many) {
  colStyle ??= document.head.appendChild(el('style')); const jobs = [];
  G.forEach((q, i) => q.secs.forEach((s, j) => { if (!ownWidths(s.page)) return; const host = s.host || q.host, gap = s.page.gap * PT, E1 = s.page.colw[0] * PT, at = colSpots(s.page).map((c, n) => ({ l: c.x - n * (E1 + gap), r: n * (E1 + gap) + E1 - c.x - c.w })); jobs.push({ host, at, step: E1 + gap, was: [], sel: !many ? '#doc' : `#doc>.sec:nth-child(${i + 1})${q.secs.length > 1 ? `>.run:nth-child(${j + 1})` : ''}` }); }));
  if (!jobs.length) { if (colStyle.textContent) colStyle.textContent = ''; return; }
  const zero = (r) => r.host.getBoundingClientRect().left;
  colStyle.textContent = ''; let last = '';
  for (let n = 0; n < 7; n++) {
    const css = jobs.map((r) => {
      const left = zero(r), z = printingNow ? 1 : V.zoom, spans = []; [...r.host.children].forEach((c, k) => { const b = c.getClientRects(); if (!b.length) return; const o = r.was[k] || { l: 0, r: 0 }, col = (q) => Math.max(0, Math.min(r.at.length - 1, Math.floor(((q.left - left) / z - o.l + 2) / r.step))), in1 = [...b].map(col), use = [...new Set(in1)].map((n) => r.at[n]), v = { l: Math.max(...use.map((x) => x.l)), r: Math.max(...use.map((x) => x.r)), w: 0, h: 0 }; if (in1.length === 2 && use.length === 2 && use[0].l === use[1].l && use[0].r > use[1].r && !c.matches('[data-mk],[data-pb],table')) { v.w = use[0].r - use[1].r; v.r = use[1].r; v.h = Math.floor(b[0].height / z) - 1; } r.next = r.next || []; r.next[k] = v; const p = spans[spans.length - 1]; if (p && p.b === k && p.l === v.l && p.r === v.r && !p.w && !v.w) p.b = k + 1; else spans.push({ a: k + 1, b: k + 1, ...v }); });
      r.was = r.next || []; r.next = null; return spans.map((s) => `${r.sel}>:nth-child(n+${s.a}):nth-child(-n+${s.b}){--cl:${s.l.toFixed(1)}px;--cr:${s.r.toFixed(1)}px}${s.w ? `${r.sel}>:nth-child(${s.a})::before{content:"";float:right;width:${s.w.toFixed(1)}px;height:${s.h}px}` : ''}`).join('');
    }).join(''); if (css === last) break; colStyle.textContent = last = css;
  }
}
let printingNow = false;
/** The words a watermark from Word shows, stretched to the size it gives. */
function wordMark({ watermark, wmst: o }, g) {
  const f = `100px "${(o.font || 'Calibri').replace(/"/g, '')}"`, c = document.createElement('canvas').getContext('2d'); c.font = f; const m = c.measureText(watermark), up = m.fontBoundingBoxAscent, w = m.width || 1, h = up + m.fontBoundingBoxDescent;
  const e = el('div', { className: 'mark own', style: `left:${g.ml + g.tw / 2}px;top:${g.mt + g.th / 2}px;width:${o.w * PT}px;height:${o.h * PT}px;transform:rotate(${o.rot || 0}deg);opacity:${o.see ?? 1}` });
  e.innerHTML = `<svg width="100%" height="100%" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><text x="0" y="${up}" style='font:${f}'></text></svg>`; e.querySelector('text').textContent = watermark; e.querySelector('text').style.fill = o.color || '#d5d8d6'; return e;
}
/** Paragraphs that headers quote (STYLEREF), with the page each is on. */
let quoted = [];
function readQuoted(S) {
  const names = new Set(); for (const s of S) for (const k of MARGINS) for (const m of JSON.stringify(s[k] || []).matchAll(/"STYLEREF +(?:\\"([^"\\]+)|([^\s"\\]+))/g)) names.add((m[1] || m[2]).toLowerCase());
  const ids = new Map(D.doc.styles.filter((s) => names.has(s.name.toLowerCase()) || names.has(s.id.toLowerCase())).map((s) => [s.id, [s.name.toLowerCase(), s.id.toLowerCase()]]));
  quoted = ids.size ? [...E.body.querySelectorAll('p')].filter((p) => ids.has(p.dataset.s) && !p.dataset.gen && p.textContent.trim()).map((p) => ({ n: ids.get(p.dataset.s), pg: pageOf(p), t: plain(p), mk: (p.dataset.mk || '').replace(/\.$/, '') })) : [];
}
const plain = (p) => [...p.childNodes].filter((c) => c.nodeType === 3 || c.nodeType === 1 && !c.dataset.del && !c.dataset.hide).map((c) => c.textContent).join('').trim();
/** What a header quotes on this page: the first there, or the last before it. */
function headAt(code, pg) {
  const a = /STYLEREF\s+(?:"([^"]+)"|(\S+))/.exec(code), n = (a?.[1] || a?.[2] || '').toLowerCase(), l = quoted.filter((q) => q.n.includes(n)), on = l.filter((q) => q.pg === pg), q = (/\\l\b/.test(code) ? on.at(-1) : on[0]) || l.findLast((x) => x.pg < pg) || l[0];
  return q ? (/\\[nrw]\b/.test(code) ? q.mk || '0' : q.t) : null;
}
function sheet(i, { x, y, g, blank, lead, no, sec }, S) {
  const d = { ...S, even: D.doc.even }, first = S.first && lead, even = d.even && no % 2 === 0;
  const s = el('div', { className: 'sheet', style: `left:${x}px;top:${y}px;width:${g.w}px;height:${g.h}px` });
  s.dataset.i = i;
  if (blank) { s.classList.add('blank'); return s; }
  if (d.page.border?.startsWith('art:')) s.append(artFrame(d.page, g)); else if (d.page.border) { const { bc, bw, bsides, border } = d.page; s.append(el('div', { className: `frame ${border}`, style: `${bc ? `border-color:${bc};` : ''}${bw ? `border-width:${border === 'double' ? Math.max(bw * 3, 2.25) : bw}pt;` : ''}${bsides ? ['top', 'right', 'bottom', 'left'].map((x) => (bsides.includes(x[0]) ? '' : `border-${x}:0;`)).join('') : ''}` })); }
  if (d.page.rule && ownWidths(d.page) && !pages.many) colSpots(d.page).slice(1).forEach((c) => s.append(el('div', { className: 'colline', style: `left:${g.ml + c.x - (d.page.gap * PT) / 2}px;top:${g.mt}px;height:${g.th}px` })));
  if (d.page.watermark && d.page.wmst) s.append(wordMark(d.page, g)); else if (d.page.watermark) s.append(el('div', { className: 'mark', textContent: d.page.watermark, style: `font-size:${Math.min(96, (g.w * 0.95) / Math.max(d.page.watermark.length * 0.6, 1))}px` }));
  if (d.page.wmpic) { const m = d.page.wmpic; s.append(el('img', { className: `markpic${m.wash ? ' wash' : ''}`, src: m.src, alt: '', style: `width:${m.w * PT}px;height:${m.h * PT}px;left:${(g.w - m.w * PT) / 2}px;top:${(g.h - m.h * PT) / 2}px` })); }
  for (const [cls, name] of [['hd', first ? 'hdr1' : even ? 'hdr2' : 'hdr'], ['ft', first ? 'ftr1' : even ? 'ftr2' : 'ftr']]) {
    const z = el('div', { className: cls, style: `left:${g.ml}px;width:${g.tw}px;${cls === 'hd' ? 'top' : 'bottom'}:${cls === 'hd' ? (d.page.hd ?? d.page.mt / 2) * PT : (d.page.fd ?? d.page.mb / 2) * PT}px` });
    z.dataset.slot = name; z.dataset.sec = sec;
    z.append(renderBlocks((d[name] || []).map((b) => ({ k: 'p', ...b }))));
    for (const f of z.querySelectorAll('.field')) {
      const k = f.dataset.f.split(' ')[0];
      if (k === 'PAGE') f.textContent = f.dataset.t = pageText(i + 1);
      else if (k === 'NUMPAGES') f.textContent = f.dataset.t = String(V.count);
      else if (k === 'SECTIONPAGES') f.textContent = f.dataset.t = String(pages.filter((q) => q.sec === sec && !q.blank).length);
      else if (k === 'SECTION') f.textContent = f.dataset.t = String(sec + 1);
      else if (k === 'STYLEREF') { const t = headAt(f.dataset.f, i + 1); if (t != null) f.textContent = f.dataset.t = t; }
    }
    s.append(z);
  }
  return s;
}

/* A page break in a multi-column section has to skip the columns left on the page. */
function alignBreaks(g, host = E.body) {
  const from = host.getBoundingClientRect().left;
  for (const p of host.querySelectorAll('p[data-pb]')) {
    delete p.dataset.skip;
    const r = p.getClientRects()[0]; if (!r) continue;
    const x = (r.left - from) / V.zoom;
    const col = Math.round(x / (g.cw + g.colgap));
    if (col > 0 && col < g.cols) p.dataset.skip = '1';
  }
}
function lineNumbers(S) {
  if (!S.some((s) => s.page.lines)) return;
  const base = stack.getBoundingClientRect(), z = V.zoom, r = document.createRange(), f = document.createDocumentFragment();
  let n = 0;
  for (const s of S) {
    const q = s.page; if (!q.lines) continue;
    const g = geo(q), cw = g.cw, spots = ownWidths(q) ? colSpots(q).map((c) => c.x) : Array.from({ length: g.cols }, (_, i) => i * (cw + g.colgap)), cont = q.lrun === 'cont', from = (q.lstart || 1) - 1, step = q.lstep || 1;
    let page = -1;
    if (!cont || s === S[0] || q.lstart) n = from;
    for (const p of s.host.querySelectorAll(':scope > p')) {
      if (J(p, 'p').nl) continue;
      r.selectNodeContents(p);
      let last = -99, lx = -1;
      for (const c of r.getClientRects()) {
        const y = (c.bottom - base.top) / z, x = (c.left - base.left) / z;
        const at = toPage(c.left, c.top)?.i ?? Math.max(page, 0), left = pages[at].x + g.ml, col = Math.max(0, spots.findLastIndex((v) => v <= x - left + 2));
        if (Math.abs(y - last) < 6 && at * 50 + col === lx) continue;
        last = y; lx = at * 50 + col;
        if (at !== page) { if (!cont && page >= 0) n = from; page = at; }
        if (++n % step) continue;
        f.append(el('i', { textContent: n, style: `top:${y - 15}px;left:${left + spots[col] - (col ? 28 : 34)}px` }));
      }
    }
  }
  over.append(f);
}
const rectOf = (e) => { const r = e?.getClientRects(); return r?.length ? r[r.length - 1] : null; };
function find(px, py) { // positions in the stack, unzoomed
  let i = pages.length - 1;
  while (i > 0 && (py < pages[i].y || (px < pages[i].x && pages[i].y === pages[i - 1].y))) i--;
  return i;
}
/** Client coordinates -> page index, that page's measures, and a position on it, in px. */
export function toPage(x, y) {
  if (!pages.length) return null;
  const b = stack.getBoundingClientRect(), z = V.zoom, px = (x - b.left) / z, py = (y - b.top) / z, i = find(px, py), p = pages[i];
  return py - p.y < p.g.h + GAP && px - p.x < p.g.w + GAP ? { i, x: px - p.x, y: py - p.y, g: p.g } : null;
}
export function pageOf(e, end = false) {
  if (!pages.length) return 1;
  const l = e?.getClientRects(); if (!l?.length) return 1;
  const r = l[end ? l.length - 1 : 0], b = stack.getBoundingClientRect(), z = printingNow ? 1 : V.zoom;
  return find((r.left - b.left) / z + 1, (r.top - b.top + 1) / z) + 1;
}

/* ---------- printing ---------- */

let pageRule;
let part = null; // one stretch of same-sized pages, when only that is being printed
export function printMode(yes, only = yes ? part : null) {
  part = only;
  pageRule ??= document.head.appendChild(el('style'));
  document.documentElement.classList.toggle('printing', yes);
  if (yes) {
    closeMargin();
    sig = '';
    const was = V.mode; V.mode = 'print';
    layout(true);
    V.mode = was;
    // Paper of more than one size: each stretch of pages is a block printed on its own named page.
    const runs = []; for (const q of pages) { const r = runs[runs.length - 1], w = q.g.w / PT, h = q.g.h / PT; if (r && r.w === w && r.h === h) r.n++; else runs.push({ w, h, n: 1, x: q.x, y: q.y }); }
    V.runs = runs; const one = part == null ? null : runs[part];
    V.mixed = runs.length > 1 && !one;
    pageRule.textContent = V.mixed ? runs.map((r, i) => `@page s${i}{size:${r.w}pt ${r.h}pt;margin:0}`).join('') : `@page{size:${runs[0].w}pt ${runs[0].h}pt;margin:0}`;
    const mir = pages.find((q) => q.x !== pages[0].x) && !V.mixed; if (mir) { const [a, b] = [1, 0].map((o) => (pages.find((q) => q.no % 2 === o)?.x || 0) / PT); const wd = Math.max(...pages.map((q) => q.x + q.g.w)) / PT; pageRule.textContent = `@page{size:${runs[0].w}pt ${runs[0].h}pt;margin:0}@page:right{margin:0 ${(a + runs[0].w - wd).toFixed(2)}pt 0 ${-a}pt}@page:left{margin:0 ${(b + runs[0].w - wd).toFixed(2)}pt 0 ${-b}pt}`; } V.mirrored = !!mir;
    for (const [i, r] of (V.mixed ? runs : []).entries()) stack.append(el('div', { className: 'papers', style: `page:s${i};height:${r.n * r.h * PT - (i === runs.length - 1 ? 1 : 0)}px;break-before:${i ? 'page' : 'auto'}` }));
    stack.classList.toggle('mixed', V.mixed);
    if (one) { pageRule.textContent = `@page{size:${one.w}pt ${one.h}pt;margin:0}`; stack.style.setProperty('--shift', `${-one.y}px 0 0 ${-one.x}px`); }
    stack.style.height = one ? `${one.y + one.n * one.h * PT - 1}px` : V.mixed ? '' : `${pages[pages.length - 1].y + pages[pages.length - 1].g.h - 1}px`;
  } else { stack.style.removeProperty('--shift'); for (const p of stack.querySelectorAll('.papers')) p.remove(); stack.classList.remove('mixed'); sig = ''; layout(); }
  return V.count;
}

/* ---------- headers and footers ---------- */

let slot = null;
/** Text inside a shape is written in a box laid over it, then handed back. */
let boxed = null;
export function openBox(id) {
  const o = D.doc.objs[id], n = document.querySelector(`#stack [data-o="${CSS.escape(id)}"]`); if (E.locked || !o || !n || !/shape|textbox/.test(o.kind)) return;
  if (E.root === E.body) { const s = getSel().a; home = { ...s, n: [...E.body.querySelectorAll('p')].indexOf(s.p) }; } else leave();
  const d = o.data, blocks = d.blocks?.length ? d.blocks : (d.text || '').split('\n').map((t) => ({ k: 'p', align: d.align === 'left' || o.kind === 'textbox' ? null : 'center', sa: 0, sb: 0, lh: 1, runs: t ? [clean({ t, size: d.size || 11, color: typeof d.ink === 'string' ? d.ink : null })] : [] }));
  const z = document.createElement('div'); z.className = 'paper editing boxedit'; z.contentEditable = 'true'; z.spellcheck = true; z.setAttribute('role', 'textbox'); z.setAttribute('aria-multiline', 'true'); z.setAttribute('aria-label', 'Text in the shape');
  boxed = { id, z }; z.style.background = d.fill && !d.fill2 ? d.fill : ''; z.style.setProperty('--ins', (d.ins || [7.2, 3.6, 7.2, 3.6]).map((v) => `${v}pt`).join(' '));
  z.append(renderBlocks(blocks)); stack.append(z); attach(z); n.classList.add('writing'); placeBox(); E.root = z;
  const p = [...z.querySelectorAll('p')].pop(); setSel({ p, o: plen(p) }); after.forEach((f) => f());
}
function placeBox() {
  const n = boxed && document.querySelector(`#stack [data-o="${CSS.escape(boxed.id)}"]`); if (!n) return;
  const o = D.doc.objs[boxed.id], a = n.getBoundingClientRect(), b = stack.getBoundingClientRect(), k = V.zoom, w = o.w * PT, h = o.h * PT;
  boxed.z.style.left = `${(a.left + a.width / 2 - b.left) / k - w / 2}px`; boxed.z.style.top = `${(a.top + a.height / 2 - b.top) / k - h / 2}px`; boxed.z.style.width = `${w}px`; boxed.z.style.minHeight = `${h}px`;
}
export function keepBox() {
  if (!boxed) return;
  const o = D.doc.objs[boxed.id]; if (!o) return; const { text, raw, ...d } = o.data, blocks = readBlocks(boxed.z), tall = boxed.z.offsetHeight / PT;
  D.doc.objs[boxed.id] = { ...o, ...(d.fit ? { h: +Math.max(boxed.tall || 0, tall).toFixed(1) } : {}), data: { ...d, blocks } };
}
hooks.flush = () => keepBox();
let home = null; // where the caret was before the header or footer was opened
export function openMargin(name, i = 0) {
  if (E.locked) return;
  if (E.root === E.body) { const s = getSel().a; home = { ...s, n: [...E.body.querySelectorAll('p')].indexOf(s.p) }; }
  if (!paged()) { V.mode = 'print'; layout(); }
  if (E.root !== E.body) leave();
  const s = sheets.children[i] || sheets.children[0];
  const base = name.replace(/[12]/, '');
  const z = s.querySelector(base === 'hdr' ? '.hd' : '.ft');
  slot = z.dataset.slot;
  if (!z) return;
  if (!z.children.length) z.append(renderP({ runs: [] }));
  z.contentEditable = 'true';
  z.spellcheck = true;
  z.classList.add('editing');
  z.setAttribute('aria-label', base === 'hdr' ? 'Header' : 'Footer');
  stack.classList.add('margins');
  if (!z.wired) { z.wired = true; attach(z); }
  E.root = z;
  const p = [...z.querySelectorAll('p')].pop();
  setSel({ p, o: plen(p) });
  z.scrollIntoView({ block: 'nearest' });
  after.forEach((f) => f());
  return z;
}
function leave() {
  const z = E.root;
  if (boxed) { keepBox(); const { id } = boxed; boxed = null; z.remove(); E.root = E.body; for (const e of document.querySelectorAll(`#stack [data-o="${CSS.escape(id)}"]`)) { e.classList.remove('writing'); placeObject(e, D.doc.objs[id]); } return; }
  const ps = readBlocks(z), bare = (b) => b.k === 'p' && !b.runs.length;
  while (ps.length && bare(ps[ps.length - 1]) && (ps.length === 1 || ps[ps.length - 2].k === 'p')) ps.pop();
  sect()[slot] = ps;
  z.contentEditable = 'false';
  z.classList.remove('editing');
  stack.classList.remove('margins');
  E.root = E.body; slot = null;
}
export function closeMargin() {
  if (E.root === E.body) return;
  leave();
  sig = '';
  const all = E.body.querySelectorAll('p'), p = home?.p.isConnected ? home.p : all[Math.min(Math.max(home?.n ?? 0, 0), all.length - 1)];
  if (p) setSel({ p, o: Math.min(home?.o || 0, plen(p)) });
  commit();
}
export const inMargin = () => slot;

/** Keep a drag line inside what it measures (the page, or a table) and the part of it on screen. */
export function fence(line, axis, r) {
  const d = desk.getBoundingClientRect(), a = axis === 'x' ? Math.max(r.top, d.top) : Math.max(r.left, d.left), z = axis === 'x' ? Math.min(r.bottom, d.top + desk.clientHeight) : Math.min(r.right, d.left + desk.clientWidth);
  line.style[axis === 'x' ? 'top' : 'left'] = `${a}px`; line.style[axis === 'x' ? 'height' : 'width'] = `${Math.max(0, z - a)}px`;
}

/* ---------- ruler ---------- */

export function drawRuler() {
  const r = $('ruler');
  r.hidden = $('vruler').hidden = !(V.ruler && V.mode === 'print');
  if (r.hidden || !D.doc) return;
  const s = getSel(), page = toPage(...(() => { const c = s.start.p.getClientRects()[0]; return c ? [c.left, c.top] : [0, 0]; })())?.i || 0;
  const sh = sheets.children[page] || sheets.children[0];
  if (!sh) return;
  const b = sh.getBoundingClientRect(), rb = r.getBoundingClientRect(), g = pages[page]?.g || geo(), z = V.zoom, metric = E.metric !== false;
  const unit = (metric ? 72 / 2.54 : 72) * PT * z, parts = metric ? 2 : 8;
  const x0 = b.left - rb.left + g.ml * z, x1 = x0 + g.tw * z, left = b.left - rb.left, right = left + g.w * z;
  const f = document.createDocumentFragment();
  f.append(el('b', { style: `left:${x0}px;width:${x1 - x0}px` }));
  for (let i = Math.ceil((left - x0) / (unit / parts)); x0 + (i * unit) / parts <= right; i++) {
    const x = x0 + (i * unit) / parts, whole = i % parts === 0;
    if (x < 0 || x > rb.width) continue;
    f.append(whole && i ? el('span', { textContent: Math.abs(i / parts), style: `left:${x}px` }) : el('i', { style: `left:${x}px`, className: whole ? 'z' : '' }));
  }
  const p = look(s).p, il = p.list ? p.il ?? 36 + 36 * (p.lvl || 0) : p.il || 0, fi = p.list ? p.fi ?? -18 : p.fi || 0, ir = p.ir || 0, k = PT * z;
  const at = (v) => (p.rtl ? x1 - v * k : x0 + v * k), end = p.rtl ? x0 + ir * k : x1 - ir * k;
  const grip = (cls, name, x, val, set) => {
    const h = el('button', { className: `grip ${cls}`, style: `left:${x}px`, 'aria-label': name, title: name, role: 'slider', 'aria-valuenow': Math.round(val), 'aria-valuetext': `${metric ? (val / 28.35).toFixed(1) + ' cm' : (val / 72).toFixed(2) + ' in'}` });
    const snap = (v) => Math.round(v / (metric ? 7.087 : 9)) * (metric ? 7.087 : 9);
    h.onpointerdown = (e) => {
      e.preventDefault(); h.setPointerCapture(e.pointerId);
      const x = e.clientX, dir = (cls === 'end') !== !!p.rtl ? -1 : 1;
      let v = val;
      h.onpointermove = (m) => { v = snap(val + ((m.clientX - x) * dir) / k); h.style.transform = `translateX(${(v - val) * k * dir}px)`; };
      h.onpointerup = () => { h.onpointermove = null; if (v !== val) formatPara(set(+v.toFixed(1))); };
    };
    h.onkeydown = (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); formatPara(set(+(val + d * (metric ? 7.087 : 9)).toFixed(1))); } };
    h.innerHTML = `<svg viewBox="0 0 11 8"><path d="${{ first: 'M.5.5h10v3l-5 4-5-4z', start: 'M.5.5h10v5h-10z' }[cls] || 'M.5 7.5v-3l5-4 5 4v3z'}"/></svg>`;
    f.append(h);
  };
  const margin = (k, v) => { setPage({ [k]: +v.toFixed(1) }); sig = ''; layout(); commit(); };
  const pg = sect().page, MIN = 36;
  // The edge of the text area: drag it to change the page margin.
  const edge = (host, axis, at, dir, name, key, max) => {
    const val = pg[key], step = metric ? 7.087 : 9, h = el('button', { className: `edge ${axis}`, style: `${axis === 'x' ? 'left' : 'top'}:${at}px`, 'aria-label': name, title: name, role: 'slider', 'aria-valuemin': 0, 'aria-valuemax': Math.round(max), 'aria-valuenow': Math.round(val), 'aria-valuetext': metric ? `${(val / 28.35).toFixed(1)} cm` : `${(val / 72).toFixed(2)} in` });
    const fit = (v) => Math.max(0, Math.min(max, v));
    h.onpointerdown = (e) => {
      e.preventDefault(); h.setPointerCapture(e.pointerId);
      const from = axis === 'x' ? e.clientX : e.clientY, hb = host.getBoundingClientRect(), base = (axis === 'x' ? hb.left : hb.top) + at, guide = document.body.appendChild(el('div', { className: `guide ${axis}` }));
      let v = val; fence(guide, axis, b);
      const show = () => { const d = (v - val) * k * dir; h.style.transform = axis === 'x' ? `translateX(${d}px)` : `translateY(${d}px)`; guide.style[axis === 'x' ? 'left' : 'top'] = `${base + d}px`; guide.dataset.t = metric ? `${(v / 28.35).toFixed(2)} cm` : `${(v / 72).toFixed(2)}"`; };
      show();
      h.onpointermove = (m) => { const raw = val + (((axis === 'x' ? m.clientX : m.clientY) - from) * dir) / k; v = fit(m.altKey ? raw : Math.round(raw / (step / 2)) * (step / 2)); show(); };
      h.onpointerup = h.onpointercancel = (u) => { h.onpointermove = h.onpointerup = h.onpointercancel = null; guide.remove(); if (u.type === 'pointerup' && Math.abs(v - val) > 0.2) margin(key, v); else h.style.transform = ''; };
    };
    h.onkeydown = (e) => { const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key]; if (d) { e.preventDefault(); margin(key, fit(val + d * dir * step)); } };
    return h;
  };
  if (!E.locked) f.append(edge(r, 'x', x0, 1, 'Left margin', 'ml', pg.w - pg.mr - MIN), edge(r, 'x', x1, -1, 'Right margin', 'mr', pg.w - pg.ml - MIN));
  grip('first', 'First line indent', at(il + fi), il + fi, (v) => ({ fi: v - il || null }));
  grip('hang', 'Hanging indent', at(il), il, (v) => ({ il: v || null, fi: +(il + fi - v).toFixed(1) || null }));
  grip('start', 'Left indent', at(il), il, (v) => ({ il: v || null, fi: fi || null }));
  grip('end', 'Right indent', end, ir, (v) => ({ ir: v || null }));
  r.replaceChildren(f);
  // The same scale down the side, for the page being edited.
  const v = $('vruler'), vb = v.getBoundingClientRect(), y0 = b.top - vb.top + g.mt * z, y1 = b.top - vb.top + (g.h - g.mb) * z, vf = document.createDocumentFragment();
  vf.append(el('b', { style: `top:${y0}px;height:${y1 - y0}px` }));
  for (let i = Math.ceil((b.top - vb.top - y0) / (unit / parts)); y0 + (i * unit) / parts <= b.bottom - vb.top; i++) {
    const y = y0 + (i * unit) / parts, whole = i % parts === 0;
    if (y >= 0 && y <= vb.height) vf.append(whole && i ? el('span', { textContent: Math.abs(i / parts), style: `top:${y}px` }) : el('i', { style: `top:${y}px`, className: whole ? 'z' : '' }));
  }
  if (!E.locked) vf.append(edge(v, 'y', y0, 1, 'Top margin', 'mt', pg.h - pg.mb - MIN), edge(v, 'y', y1, -1, 'Bottom margin', 'mb', pg.h - pg.mt - MIN));
  v.replaceChildren(vf);
}
on('select', () => drawRuler());

/* ---------- status ---------- */

let wt = 0;
export function countWords(root = E.body) {
  const t = [...root.querySelectorAll('p')].filter((p) => !p.dataset.note).map((p) => p.textContent).join('\n');
  const w = t.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’.\-]*/gu) || [];
  return { words: w.length, chars: t.replace(/\n/g, '').length, solid: t.replace(/\s/g, '').length, paras: t.split('\n').filter((x) => x.trim()).length };
}
export function status() {
  const at = paged() ? toPage(innerWidth / 2, desk.getBoundingClientRect().top + desk.clientHeight / 2) : null;
  $('st-page').textContent = paged() ? `Page ${(at?.i ?? 0) + 1} of ${V.count}` : { web: 'Web view', draft: 'Draft view', outline: 'Outline view', read: 'Read mode' }[V.mode] || '';
  clearTimeout(wt);
  wt = setTimeout(() => {
    const s = getSelection(), n = countWords().words;
    const sel = !s.isCollapsed && E.root.contains(s.anchorNode) ? (s.toString().match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’.\-]*/gu) || []).length : 0;
    $('st-words').textContent = sel ? `${sel.toLocaleString()} of ${n.toLocaleString()} words` : `${n.toLocaleString()} ${n === 1 ? 'word' : 'words'}`;
  }, 200);
}
on('select', status);
export { geo, J };
