// Fitting things to pages: footnotes at the foot of the page that mentions them, and vertical alignment.
// Nothing here is part of the document. Breaks are zero-length marks, taken out before a snapshot or a save.
import { D, el, hooks } from './model.js';
import { E, getSel, setSel, cut, tidy, plen, rangeOf } from './editor.js';

let rule, last = '', kept = null, busy = false;
const SEP = 11;
const marksOf = () => E.body.querySelectorAll('.push,[data-cut]');
function clear() {
  const m = marksOf(); if (!m.length) return false;
  const s = E.root === E.body ? getSel() : null, live = s && !s.cells && document.activeElement === E.body;
  for (const e of m) if (e.dataset.cut) e.removeAttribute('data-cut'); else { const p = e.parentNode; e.remove(); tidy(p); }
  if (live) setSel(s.a, s.f, false);
  return true;
}
/** Take the marks out for a snapshot, and tell whether there were any. */
hooks.unpush = () => { if (busy || !clear()) return false; last = ''; return true; };
const isFoot = (id) => D.doc.notes[id] && D.doc.notes[id].kind !== 'endnote';
/** f: {host, th, rowStep, colStep, n, width} in unzoomed px. Returns where each page's notes go. */
export function fitNotes(frames, zoom) {
  rule ??= document.head.appendChild(el('style'));
  const refs = [...E.body.querySelectorAll('.noteref')].filter((r) => !r.closest('.notes') && isFoot(r.dataset.note));
  if (!refs.length) { clear(); rule.textContent = ''; last = ''; kept = null; return null; }
  const key = () => JSON.stringify(frames.map(({ host, ...f }) => f)) + D.doc.styles.length + E.body.innerHTML;
  if (kept && last === key()) return kept;
  busy = true; clear();
  const W = frames[frames.length - 1].width, sel = (id) => `.notes p[data-note="${CSS.escape(id)}"]`, base = `${refs.map((r) => sel(r.dataset.note)).join(',')}{position:absolute;box-sizing:border-box;width:${W}px;left:0;top:0;margin:0!important}${Object.keys(D.doc.notes).some((k) => !isFoot(k) && E.body.querySelector(`.noteref[data-note="${CSS.escape(k)}"]`)) ? '' : '#doc .notes{border:0;margin:0;padding:0;height:0}'}`;
  rule.textContent = base;
  const box = E.body.querySelector('.notes'), high = new Map(refs.map((r) => { const p = box?.querySelector(`p[data-note="${CSS.escape(r.dataset.note)}"]`); return [r, p ? p.getBoundingClientRect().height / zoom + 2 : 0]; })), out = [];
  for (const f of frames) {
    const mine = refs.filter((r) => f.host.contains(r)); let i = 0, guard = mine.length * 3 + 4;
    while (i < mine.length && guard--) {
      const hr = f.host.getBoundingClientRect(), at = (r) => { const x = (r.left - hr.left) / zoom, y = (r.top - hr.top) / zoom, row = Math.floor((y + 2) / f.rowStep), col = Math.max(0, Math.min(f.n - 1, Math.floor((x + 2) / f.colStep))); return { id: row * f.n + col, row, col, top: y - row * f.rowStep, bottom: y + r.height / zoom - row * f.rowStep }; };
      const here = at(mine[i].getBoundingClientRect()), ids = []; let need = 0, stop = null, block = mine[i]; while (block.parentNode !== f.host && !block.parentNode.matches('.run')) block = block.parentNode;
      const take = (test) => { while (i + ids.length < mine.length && test(mine[i + ids.length])) { const r = mine[i + ids.length]; ids.push(r); need += (need ? 0 : SEP) + high.get(r); } };
      for (let b = block; b && !stop; b = b.nextElementSibling) {
        if (b.classList.contains('notes')) break;
        const units = b.nodeName === 'TABLE' ? [...b.rows].map((tr) => ({ e: tr, r: tr.getBoundingClientRect() })) : lines(b).map((r, n) => ({ e: b, r, n }));
        let later = false;
        for (const u of units) {
          const a = at(u.r); if (a.id < here.id) continue; if (a.id > here.id) { later = true; break; }
          const had = ids.length, was = need; take((r) => u.e.contains(r) && (u.e.nodeName === 'TR' || onLine(r, u.r)));
          if (a.bottom + need > f.th + 1 && a.top > 3) { while (ids.length > had) ids.pop(); need = was; stop = { ...u, a }; break; }
        }
        if (later) break;
      }
      out.push({ f, row: here.row, col: here.col, need, ids: ids.map((r) => r.dataset.note), hs: ids.map((r) => high.get(r)) }); i += ids.length;
      if (stop) { if (stop.e.nodeName === 'TR' || !stop.n) stop.e.dataset.cut = 1; else { const o = lineStart(stop.e, stop.r), m = el('span', { className: 'lead push', contentEditable: 'false', style: `height:${Math.max(1, f.th - stop.a.top - 0.5).toFixed(1)}px` }); m.setAttribute('aria-hidden', 'true'); stop.e.insertBefore(m, cut(stop.e, o)); } }
      else if (!ids.length) i++;
    }
  }
  const joined = new Map(); for (const o of out) { const k = `${frames.indexOf(o.f)}/${o.row}/${o.col}`, w = joined.get(k); if (w) { w.ids.push(...o.ids); w.hs.push(...o.hs); w.need += o.need; } else joined.set(k, o); }
  kept = { list: [...joined.values()].filter((o) => o.ids.length), base, sel }; busy = false; last = key(); return kept;
}
/** Once every section has its place, set the notes at the foot of their pages. */
export function setNotes(kept, zoom, over, origin) {
  if (!kept) return; const box = E.body.querySelector('.notes'); if (!box) return; let css = kept.base;
  const home = (box.closest('.sec') || E.body).getBoundingClientRect();
  for (const o of kept.list) { const hr = o.f.host.getBoundingClientRect(), x = (hr.left - home.left) / zoom + o.col * o.f.colStep, y0 = o.row * o.f.rowStep + o.f.th - o.hs.reduce((a, b) => a + b, 0); let y = y0 + (hr.top - home.top) / zoom;
    o.ids.forEach((id, i) => { css += `${kept.sel(id)}{left:${x.toFixed(1)}px!important;top:${y.toFixed(1)}px!important;width:${o.f.width}px}`; y += o.hs[i]; });
    over.append(el('i', { className: 'fnline', style: `left:${(hr.left - origin.left) / zoom + o.col * o.f.colStep}px;top:${(hr.top - origin.top) / zoom + y0 - 6}px` })); }
  rule.textContent = css;
}
const lines = (p) => { const r = document.createRange(), l = []; r.selectNodeContents(p); for (const c of r.getClientRects()) { if (!c.height) continue; const q = l[l.length - 1]; if (q && Math.abs(c.left - q.left) < 1e4 && c.top < q.bottom - 2 && c.bottom > q.top + 2) { q.top = Math.min(q.top, c.top); q.bottom = Math.max(q.bottom, c.bottom); q.left = Math.min(q.left, c.left); q.height = q.bottom - q.top; } else l.push({ left: c.left, top: c.top, bottom: c.bottom, height: c.height }); } return l.length ? l : [p.getBoundingClientRect()]; };
const onLine = (r, q) => { const c = r.getBoundingClientRect(), m = (c.top + c.bottom) / 2; return m > q.top - 4 && m < q.bottom + 2 && c.left > q.left - 2; };
function lineStart(p, q) { let a = 0, b = plen(p); while (a < b) { const m = (a + b) >> 1, r = rangeOf({ p, o: m }, { p, o: m + 1 }).getClientRects(), c = r[r.length - 1]; if (c && (c.bottom <= q.top + 3 && c.left < q.left + 1e4 || c.top > q.bottom + 1e5)) a = m + 1; else b = m; } return a; }

let vrule;
/** Middle or bottom: move down the first block of each page that has room left over. */
export function alignPages(list, zoom) {
  vrule ??= document.head.appendChild(el('style')); vrule.textContent = ''; let css = '';
  for (const { host, th, rowStep, va, pick } of list) {
    if (va !== 'middle' && va !== 'bottom') continue;
    const hr = host.getBoundingClientRect(), rows = new Map();
    [...host.children].forEach((b, n) => { if (b.classList.contains('notes')) return; const r = [...b.getClientRects()]; if (!r.length) return; const a = r[0], z = r[r.length - 1], row = (y) => Math.floor(((y - hr.top) / zoom + 2) / rowStep), ra = row(a.top), rz = row(z.bottom - 3); if (!rows.has(ra)) rows.set(ra, { n: n + 1, b, ok: !ra || b.dataset.pb }); const q = rows.get(rz) || rows.set(rz, {}).get(rz); q.end = (z.bottom - hr.top) / zoom - rz * rowStep; });
    for (const q of rows.values()) { const free = th - q.end - 1; if (!q.ok || !(free > 2)) continue; css += `${pick}>:nth-child(${q.n}){margin-top:${(parseFloat(getComputedStyle(q.b).marginTop) + (va === 'middle' ? free / 2 : free)).toFixed(1)}px!important}`; }
  }
  vrule.textContent = css;
}

let hrule;
/** Tables marked to repeat their first row: make room at the top of each later page, and draw the row there. */
export function repeatHeads(frames, zoom) {
  hrule ??= document.head.appendChild(el('style')); const ban = new Set();
  for (let n = 0; n < 5; n++) {
    hrule.textContent = ''; const out = []; let css = '';
    // Room made in one run of pages can't move another, so all runs go on side by side and the pages are set out once for each step.
    const one = function* (f) { for (const t of f.host.querySelectorAll(':scope > table[data-header], :scope > .run > table[data-header]')) {
      const rows = [...t.rows]; if (rows.length < 2) continue;
      const pg = (e) => { const r = e.getBoundingClientRect(), hr = f.host.getBoundingClientRect(), y = (r.top - hr.top) / zoom + 2, x = (r.left - hr.left) / zoom + 2; return Math.floor(y / f.rowStep) * f.n + Math.max(0, Math.min(f.n - 1, Math.floor(x / f.colStep))); };
      const H = rows[0].getBoundingClientRect().height / zoom; if (H > f.th / 2) continue;
      let was = pg(rows[0]); const path = (n) => { const l = []; for (let e = n; e !== E.body; e = e.parentNode) l.unshift(`:nth-child(${[...e.parentNode.children].indexOf(e) + 1})`); return `#doc>${l.join('>')}`; };
      if (pg(rows[rows.length - 1]) === was) continue;
      for (const [k, tr] of rows.entries()) { if (!k) continue; const now = pg(tr); if (now === was) continue; was = now; if (ban.has(tr)) continue; css += `${path(tr)}>td{padding-top:${(H + parseFloat(getComputedStyle(tr.cells[0]).paddingTop)).toFixed(1)}px!important}`; out.push({ t, tr, pg }); yield; }
    } };
    for (let go = frames.map(one); go.length;) { const was = css; go = go.filter((g) => !g.next().done); if (css !== was) hrule.textContent = css; }
    // The room made for one heading can move a table; a heading that is no longer at the top of a page goes.
    const off = out.filter(({ tr, pg }) => pg(tr) === pg(tr.previousElementSibling)); if (!off.length || n === 4) return out.filter((q) => !off.includes(q));
    for (const q of off) ban.add(q.tr);
  }
}
export function drawHeads(list, zoom, over, origin) {
  const at = list.map(({ t, tr }) => [tr.getBoundingClientRect(), t.getBoundingClientRect().left, t.offsetWidth]); // all measured before any is drawn
  for (const [i, { t }] of list.entries()) { const [r, left, width] = at[i], c = t.cloneNode(false), b = el('tbody'); c.append(t.querySelector('colgroup').cloneNode(true), b); b.append(t.rows[0].cloneNode(true)); c.classList.add('rephead'); c.style.left = `${(left - origin.left) / zoom}px`; c.style.top = `${(r.top - origin.top) / zoom}px`; c.style.width = `${width}px`; over.append(c); }
}
