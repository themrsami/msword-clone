// Fitting things to pages: footnotes at the foot of the page that mentions them, and vertical alignment.
// Nothing here is part of the document. Breaks are zero-length marks, taken out before a snapshot or a save.
import { D, el, hooks, styleOf, PT, J, rules } from './model.js';
import { clearAround } from './around.js';
import { E, getSel, setSel, cut, tidy, plen, rangeOf } from './editor.js';

let rule, last = '', kept = null, busy = false;
const SEP = 11;
const marksOf = () => E.body.querySelectorAll('.push,[data-cut],[data-split]');
function clear() {
  const m = marksOf(); if (!m.length) return false;
  const s = E.root === E.body ? getSel() : null, live = s && !s.cells && document.activeElement === E.body;
  for (const e of m) if (e.dataset.split) e.removeAttribute('data-split'); else if (e.dataset.cut) e.removeAttribute('data-cut'); else { const p = e.parentNode; e.remove(); tidy(p); }
  if (live) setSel(s.a, s.f, false);
  return true;
}
/** Take the marks out for a snapshot, and tell whether there were any. */
hooks.unpush = () => { if (busy) return false; const a = clearAround(), b = clear(); if (b) last = ''; return a || b; };
/** Where a note may be cut in two: under a line, but never leaving one line of a paragraph alone. */
function cuts(p, zoom) {
  const top = p.getBoundingClientRect().top, out = [], segs = [[]], r = document.createRange();
  for (const c of p.childNodes) if (c.nodeName === 'BR' && c.classList.contains('np')) segs.push([]); else segs[segs.length - 1].push(c);
  const all = segs.map((g) => { if (!g.length) return []; r.setStartBefore(g[0]); r.setEndAfter(g[g.length - 1]); return stack(r.getClientRects()); });
  const flat = all.flatMap((l) => l.map((q, i) => ({ q, ok: i === l.length - 1 || (i >= 1 && l.length - i > 2) })));
  flat.forEach(({ q, ok }, i) => { const n = flat[i + 1]?.q; if (ok && n) out.push(Math.max(q.bottom, n.top) / zoom - top / zoom + 0.5); });
  return out;
}
/** Height of the rows a table repeats on each page. */
const headOf = (t, zoom) => { if (!t.hasAttribute('data-header')) return 0; const k = Math.min(J(t, 't').hr || 1, t.rows.length - 1); return k < 1 ? 0 : (t.rows[k - 1].getBoundingClientRect().bottom - t.rows[0].getBoundingClientRect().top) / zoom; };
const isFoot = (id) => D.doc.notes[id] && D.doc.notes[id].kind !== 'endnote';
const after = (p) => (p.dataset.styled ? (styleOf(p.dataset.s).sa || 0) * PT : 2);
/** f: {host, th, rowStep, colStep, n, width} in unzoomed px. Returns where each page's notes go. */
export function fitNotes(frames, zoom) {
  rule ??= document.head.appendChild(el('style'));
  const every = [...E.body.querySelectorAll('.noteref')].filter((r) => !r.closest('.notes')), refs = every.filter((r) => isFoot(r.dataset.note)), tails = D.doc.endsec && frames.length ? every.filter((r) => !isFoot(r.dataset.note)) : [];
  if (!frames.length || !refs.length && !tails.length) { clear(); rules(rule, ''); last = ''; kept = null; return null; }
  const key = () => JSON.stringify(frames.map(({ host, ...f }) => f)) + D.doc.styles.length + E.body.innerHTML;
  if (kept && last === key()) return kept;
  busy = true; clear();
  const W = frames[frames.length - 1].width, sel = (id) => `.notes p[data-note="${CSS.escape(id)}"]`, base = `${[...refs, ...tails].map((r) => sel(r.dataset.note)).join(',')}{position:absolute;box-sizing:border-box;width:${W}px;left:0;top:0;margin:0!important}${!tails.length && Object.keys(D.doc.notes).some((k) => !isFoot(k) && E.body.querySelector(`.noteref[data-note="${CSS.escape(k)}"]`)) ? '' : '#doc .notes{border:0;margin:0;padding:0;height:0}'}`;
  rules(rule, base);
  // The headings a table repeats stand where its pages begin, so they are set again after each cut.
  const heads = E.body.querySelector('table[data-header]') ? () => repeatHeads(frames, zoom) : () => {}; heads();
  const box = E.body.querySelector('.notes'), high = new Map([...refs, ...tails].map((r) => { const p = box?.querySelector(`p[data-note="${CSS.escape(r.dataset.note)}"]`); return [r, p ? p.getBoundingClientRect().height / zoom + after(p) : 0]; })), out = [];
  for (const f of frames) {
    const mine = refs.filter((r) => f.host.contains(r)); let i = 0, guard = mine.length * 4 + 6, carry = null;
    const top = (n) => { while (n.parentNode !== f.host && !n.parentNode.matches('.run')) n = n.parentNode; return n; };
    while ((i < mine.length || carry) && guard--) {
      const hr = f.host.getBoundingClientRect(), at = (r) => { const x = (r.left - hr.left) / zoom, y = (r.top - hr.top) / zoom, row = Math.floor((y + 2) / f.rowStep), col = Math.max(0, Math.min(f.n - 1, Math.floor((x + 2) / f.colStep))); return { id: row * f.n + col, row, col, top: y - row * f.rowStep, bottom: y + r.height / zoom - row * f.rowStep }; };
      const here = carry ? { id: carry.id, row: Math.floor(carry.id / f.n), col: carry.id % f.n } : at(mine[i].getBoundingClientRect()), old = carry, ids = [], over = new Map(); carry = null;
      let need = old ? SEP + old.h : 0, stop = null, full = false, block = old ? old.block : top(mine[i]);
      const high1 = (r) => over.get(r) ?? high.get(r), take = (test) => { while (i + ids.length < mine.length && test(mine[i + ids.length])) { const r = mine[i + ids.length]; ids.push(r); need += (need ? 0 : SEP) + high.get(r); } };
      for (let b = block; b && !stop; b = b.nextElementSibling) {
        if (b.classList.contains('notes')) break;
        const units = b.nodeName === 'TABLE' ? [...b.rows].map((tr) => ({ e: tr, r: tr.getBoundingClientRect() })) : lines(b).map((r, n) => ({ e: b, r, n }));
        let later = false;
        for (const [k, u] of units.entries()) {
          const a = at(u.r); if (a.id < here.id) continue; if (a.id > here.id) { later = true; break; }
          const had = ids.length, was = need; take((r) => u.e.contains(r) && (u.e.nodeName === 'TR' || onLine(r, u.r)));
          if (!full && a.bottom + need <= f.th + 1 || a.top <= 3 && !full) continue;
          const last = ids.length > had && ids[ids.length - 1], more = units[k + 1] || b.nextElementSibling && !b.nextElementSibling.classList.contains('notes');
          // A note too long for what is left of the page starts here and goes on at the foot of the next one.
          if (last && !full && more) {
            const n = box?.querySelector(`p[data-note="${CSS.escape(last.dataset.note)}"]`), base = need - high.get(last), room = f.th - a.bottom - base, c = n && cuts(n, zoom).filter((v) => v <= room + 1).pop();
            if (c) { over.set(last, c); need = base + c; carry = { id: here.id + 1, h: high.get(last) - c, note: last.dataset.note, block: b }; full = true; continue; }
          }
          // A row that may break goes on over the page: each of its cells is cut at the last line that fits.
          if (u.e.nodeName === 'TR' && u.e.dataset.ns == null && !full) {
            const parts = []; let above = false;
            for (const td of u.e.cells) for (const p of td.rowSpan > 1 ? [] : td.querySelectorAll(':scope > p')) { const l = lines(p), k = l.findIndex((r) => { const q = at(r); return q.id === here.id && q.bottom + need > f.th + 1; }); if (l.length && at(l[0]).id === here.id && k !== 0) above = true; if (k >= 0) { parts.push({ e: p, r: l[k], n: k, a: at(l[k]), head: headOf(u.e.closest('table'), zoom) }); break; } }
            if (above && parts.length) { stop = { ...u, a, parts }; if (carry) carry.block = b; break; }
          }
          while (ids.length > had) ids.pop(); need = was; stop = { ...u, a }; if (carry) carry.block = b; break;
        }
        if (later) { if (carry) carry.block = b; break; }
      }
      out.push({ f, split: stop?.parts ? getComputedStyle(stop.e.closest('table')).getPropertyValue('--line') || '#8a8f8c' : null, row: here.row, col: here.col, need, from: old && old.note, ids: [...(old ? [old.note] : []), ...ids.map((r) => r.dataset.note)], hs: [...(old ? [old.h] : []), ...ids.map(high1)] }); i += ids.length;
      if (stop?.parts) stop.e.dataset.split = 1;
      for (const s of stop?.parts || (stop ? [stop] : [])) { const stop = s; if (stop.e.nodeName === 'TR' || !stop.n) stop.e.dataset.cut = 1; else { const o = lineStart(stop.e, stop.r), m = el('span', { className: 'lead push', contentEditable: 'false', style: `height:${Math.max(1, f.th - stop.a.top - 0.5).toFixed(1)}px` }); m.setAttribute('aria-hidden', 'true'); const t = s.parts || !s.head ? null : m.cloneNode(); stop.e.insertBefore(m, cut(stop.e, o)); if (t) { t.style.height = `${s.head.toFixed(1)}px`; m.after(t); } } }
      if (stop && (stop.parts || stop.e.nodeName === 'TR')) heads();
      if (!stop && !ids.length && !old) i++;
    }
  }
  const joined = new Map(); for (const o of out) { const k = `${frames.indexOf(o.f)}/${o.row}/${o.col}`, w = joined.get(k); if (w) { w.split ||= o.split; if (o.from) w.from = o.from; w.ids.push(...o.ids); w.hs.push(...o.hs); w.need += o.need; } else joined.set(k, o); }
  const groups = frames.map((f) => { const l = tails.filter((r) => f.host.contains(r)); return { host: f.host, width: f.width, ids: l.map((r) => r.dataset.note), high: new Map(l.map((r) => [r.dataset.note, high.get(r)])) }; }).filter((o) => o.ids.length);
  kept = { list: [...joined.values()].filter((o) => o.ids.length), ends: groups, base, sel }; busy = false; last = key(); return kept;
}
/** Once every section has its place, set the notes at the foot of their pages. */
export function setNotes(kept, zoom, over, origin) {
  if (!kept) return; const box = E.body.querySelector('.notes'); if (!box) return; let css = kept.base;
  const home = (box.closest('.sec') || E.body).getBoundingClientRect();
  const begun = new Map(); ends(kept, zoom, over, origin, home, (x) => (css += x));
  for (const o of kept.list) { const hr = o.f.host.getBoundingClientRect(), x = (hr.left - home.left) / zoom + o.col * o.f.colStep, y0 = o.row * o.f.rowStep + o.f.th - o.hs.reduce((a, b) => a + b, 0); let y = y0 + (hr.top - home.top) / zoom;
    o.ids.forEach((id, i) => { if (id === o.from) { const a = begun.get(id); if (a) css += `${kept.sel(id)}{column-count:1;column-fill:auto;column-height:${a.h.toFixed(1)}px;column-wrap:wrap;row-gap:${(y - a.y - a.h).toFixed(1)}px;orphans:1;widows:1}`; y += o.hs[i]; return; } begun.set(id, { y, h: o.hs[i] }); css += `${kept.sel(id)}{left:${x.toFixed(1)}px!important;top:${y.toFixed(1)}px!important;width:${o.f.width}px}`; y += o.hs[i]; });
    over.append(el('i', { className: 'fnline', style: `left:${(hr.left - origin.left) / zoom + o.col * o.f.colStep}px;top:${(hr.top - origin.top) / zoom + y0 - 6}px` })); }
  // A row that goes on over the page ends above the notes, with its own line.
  for (const o of kept.list) if (o.split) { css += `${o.ids.filter((id) => id !== o.from).map(kept.sel).join(',') || 'x'}{background:var(--paper,#fff);box-shadow:0 0 0 7px var(--paper,#fff);clip-path:inset(-7px -2px -7px -2px)}`; }
  rules(rule, css);
}
/** Endnotes that belong at the end of their own section stand right under its last line. */
function ends(kept, zoom, over, origin, home, add) {
  for (const o of kept.ends || []) {
    let last = o.host.lastElementChild; if (last?.classList.contains('notes')) last = last.previousElementSibling; if (!last) continue;
    const r = [...last.getClientRects()].pop(), hr = o.host.getBoundingClientRect(); if (!r) continue; let y = (r.bottom - home.top) / zoom + 16; const x = (hr.left - home.left) / zoom;
    over.append(el('i', { className: 'fnline', style: `left:${(hr.left - origin.left) / zoom}px;top:${(r.bottom - origin.top) / zoom + 10}px` }));
    for (const id of o.ids) { add(`${kept.sel(id)}{left:${x.toFixed(1)}px!important;top:${y.toFixed(1)}px!important;width:${o.width}px}`); y += o.high.get(id); }
  }
}
const lines = (p) => { const r = document.createRange(); r.selectNodeContents(p); const l = stack(r.getClientRects()); return l.length ? l : [p.getBoundingClientRect()]; };
const stack = (rects) => { const l = []; for (const c of rects) { if (!c.height) continue; const q = l[l.length - 1]; if (q && Math.abs(c.left - q.left) < 1e4 && c.top < q.bottom - 2 && c.bottom > q.top + 2) { q.top = Math.min(q.top, c.top); q.bottom = Math.max(q.bottom, c.bottom); q.left = Math.min(q.left, c.left); q.height = q.bottom - q.top; } else l.push({ left: c.left, top: c.top, bottom: c.bottom, height: c.height }); } return l; };
const onLine = (r, q) => { const c = r.getBoundingClientRect(), m = (c.top + c.bottom) / 2; return m > q.top - 4 && m < q.bottom + 2 && c.left > q.left - 2; };
function lineStart(p, q) { let a = 0, b = plen(p); while (a < b) { const m = (a + b) >> 1, r = rangeOf({ p, o: m }, { p, o: m + 1 }).getClientRects(), c = r[r.length - 1]; if (c && (c.bottom <= q.top + 3 && c.left < q.left + 1e4 || c.top > q.bottom + 1e5)) a = m + 1; else b = m; } return a; }

let vrule;
/** Middle or bottom: move down the first block of each page that has room left over. */
export function alignPages(list, zoom) {
  vrule ??= document.head.appendChild(el('style')); let css = ''; rules(vrule, '');
  for (const { host, th, rowStep, va, pick } of list) {
    if (va !== 'middle' && va !== 'bottom') continue;
    const hr = host.getBoundingClientRect(), rows = new Map();
    [...host.children].forEach((b, n) => { if (b.classList.contains('notes')) return; const r = [...b.getClientRects()]; if (!r.length) return; const a = r[0], z = r[r.length - 1], row = (y) => Math.floor(((y - hr.top) / zoom + 2) / rowStep), ra = row(a.top), rz = row(z.bottom - 3); if (!rows.has(ra)) rows.set(ra, { n: n + 1, b, ok: !ra || b.dataset.pb }); const q = rows.get(rz) || rows.set(rz, {}).get(rz); q.end = (z.bottom - hr.top) / zoom - rz * rowStep; });
    for (const q of rows.values()) { const free = th - q.end - 1; if (!q.ok || !(free > 2)) continue; css += `${pick}>:nth-child(${q.n}){margin-top:${(parseFloat(getComputedStyle(q.b).marginTop) + (va === 'middle' ? free / 2 : free)).toFixed(1)}px!important}`; }
  }
  rules(vrule, css);
}

let hrule, held = null;
/** Where every row of the tables with headings stands. While this stays the same, so do the headings. */
function standing(frames, zoom) {
  const tables = [], at = [zoom]; let far = 0;
  for (const f of frames) {
    const hr = f.host.getBoundingClientRect(), kids = new Map(); at.push(f.th, f.rowStep, f.colStep, f.n);
    for (const t of f.host.querySelectorAll(':scope > table[data-header], :scope > .run > table[data-header]')) {
      if (!kids.has(t.parentNode)) kids.set(t.parentNode, new Map([...t.parentNode.children].map((c, i) => [c, i])));
      tables.push(t); at.push('t', kids.get(t.parentNode).get(t), t.dataset.t);
      for (const r of t.rows) { const q = r.getClientRects(); at.push(q.length); for (const b of q) at.push(Math.round((b.left - hr.left) / zoom), Math.round((b.top - hr.top) * 2 / zoom), Math.round(b.height * 2 / zoom)); for (const c of r.cells) at.push(c.children.length); far++; }
    }
  }
  return { tables, far, key: at.join() };
}
/** Tables marked to repeat their first row: make room at the top of each later page, and draw the row there. */
export function repeatHeads(frames, zoom) {
  hrule ??= document.head.appendChild(el('style'));
  const now = frames.length ? standing(frames, zoom) : null;
  if (now && held && now.key === held.key && now.tables.every((t, i) => t === held.tables[i]) && held.out.every((o) => o.tr.isConnected)) return held.out;
  held = null; const out = findHeads(frames, zoom);
  if (now?.far) held = { ...standing(frames, zoom), out };
  return out;
}
function findHeads(frames, zoom) {
  const ban = new Set();
  for (let n = 0; n < 5; n++) {
    rules(hrule, ''); const out = []; let css = '';
    // Room made in one run of pages can't move another, so all runs go on side by side and the pages are set out once for each step.
    const one = function* (f) { for (const t of f.host.querySelectorAll(':scope > table[data-header], :scope > .run > table[data-header]')) {
      const rows = [...t.rows]; if (rows.length < 2) continue;
      const pg = (e) => at(e.getClientRects()[0] || e.getBoundingClientRect()), at = (r) => { const hr = f.host.getBoundingClientRect(), y = (r.top - hr.top) / zoom + 2, x = (r.left - hr.left) / zoom + 2; return Math.floor(y / f.rowStep) * f.n + Math.max(0, Math.min(f.n - 1, Math.floor(x / f.colStep))); };
      const hr = Math.min(J(t, 't').hr || 1, rows.length - 1), H = (rows[hr - 1].getBoundingClientRect().bottom - rows[0].getBoundingClientRect().top) / zoom; if (H > f.th / 2) continue;
      let was = pg(rows[0]); const path = (n) => { const l = []; for (let e = n; e !== E.body; e = e.parentNode) l.unshift(`:nth-child(${[...e.parentNode.children].indexOf(e) + 1})`); return `#doc>${l.join('>')}`; };
      if (pg(rows[rows.length - 1]) === was) continue;
      for (const [k, tr] of rows.entries()) { if (k < hr) continue; const now = pg(tr), rs = tr.getClientRects(), end = rs.length > 1 ? at(rs[rs.length - 1]) : now;
        if (now === was || ban.has(tr)) {
          was = end; if (end === now || ban.has(tr)) continue;
          // A row that goes on over the page: what starts there makes room for the headings.
          let made = ''; for (const td of tr.cells) { const q = [...td.children].find((c) => { const z = c.getClientRects(); return z.length && at(z[z.length - 1]) > now; }); if (q && !q.querySelector('.push')) made += `${path(q)}{padding-top:${H.toFixed(1)}px!important;break-inside:avoid}`; else if (q) made += ' '; }
          if (!made) continue; css += made; out.push({ t, tr, pg, hr, broken: true }); yield; continue;
        }
        was = end; css += `${path(tr)}>td{padding-top:${(H + parseFloat(getComputedStyle(tr.cells[0]).paddingTop)).toFixed(1)}px!important}`; out.push({ t, tr, pg, hr }); yield; }
    } };
    for (let go = frames.map(one); go.length;) { const was = css; go = go.filter((g) => !g.next().done); if (css !== was) hrule.textContent = css; }
    // The room made for one heading can move a table; a heading that is no longer at the top of a page goes.
    const off = out.filter(({ tr, pg, broken }) => !broken && pg(tr) === pg(tr.previousElementSibling)); if (!off.length || n === 4) return out.filter((q) => !off.includes(q));
    for (const q of off) ban.add(q.tr);
  }
}
export function drawHeads(list, zoom, over, origin) {
  const at = list.map(({ t, tr, broken }) => [broken ? [...tr.getClientRects()].pop() : tr.getClientRects()[0], t.getBoundingClientRect().left, t.offsetWidth]); // all measured before any is drawn
  for (const [i, { t, hr }] of list.entries()) { const [r, left, width] = at[i], c = t.cloneNode(false), b = el('tbody'); c.append(t.querySelector('colgroup').cloneNode(true), b); for (let k = 0; k < hr; k++) b.append(t.rows[k].cloneNode(true)); c.classList.add('rephead'); c.style.left = `${(left - origin.left) / zoom}px`; c.style.top = `${(r.top - origin.top) / zoom}px`; c.style.width = `${width}px`; over.append(c); }
}
