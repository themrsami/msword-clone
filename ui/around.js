// Text on both sides of a picture that stands in the middle of a line. A browser can only put text on one side of
// something it flows round, so each line that meets the picture gets a spacer as wide as the picture is there.
import { D, el, PT } from './model.js';
import { E, getSel, setSel, cut, tidy, ptext, rangeOf } from './editor.js';

const GAPS = '.gapb', done = new WeakMap(), SIDE = 7.2;
const pics = () => [...E.body.querySelectorAll('.obj[data-wrap=both]')];
const held = (f) => { const s = E.root === E.body ? getSel() : null, live = s && !s.cells && document.activeElement === E.body; f(); if (live) setSel(s.a, s.f, false); };
function wipe(p) { const l = p.querySelectorAll(GAPS); if (!l.length) return; l.forEach((e) => e.remove()); tidy(p); }
export function clearAround() {
  const l = new Set([...E.body.querySelectorAll(GAPS)].map((e) => e.closest('p'))); if (!l.size) return false;
  held(() => l.forEach((p) => { wipe(p); done.delete(p); })); return true;
}
/** How far the picture reaches, left and right, between two heights; null when it isn't there. */
function reach(o, a, b) {
  const pts = (o.poly?.length > 2 ? o.poly : [[0, 0], [1, 0], [1, 1], [0, 1]]).map(([x, y]) => [x * o.w * PT, y * o.h * PT]); let l = Infinity, r = -Infinity;
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length], add = (y) => { const t = q[1] === p[1] ? 0 : (y - p[1]) / (q[1] - p[1]), x = p[0] + t * (q[0] - p[0]); l = Math.min(l, x); r = Math.max(r, x); };
    if (Math.max(p[1], q[1]) <= a || Math.min(p[1], q[1]) >= b) return;
    for (const y of [p[1], q[1], a, b]) if (y >= a && y <= b && y >= Math.min(p[1], q[1]) && y <= Math.max(p[1], q[1])) add(y);
  });
  return l < r ? [l, r] : null;
}
/** Lays one paragraph's words out by hand and says where spacers go. `at`: the picture's corner in this paragraph. */
function plan(p, o, at, W, LH, z) {
  const s = ptext(p), floats = new Set(); let k = 0;
  for (const c of p.childNodes) { if (c.classList?.contains('obj') && c.dataset.wrap !== 'inline') floats.add(k); k += c.nodeType === 3 ? c.length : c.nodeName === 'BR' ? (c.classList.contains('ph') ? 0 : 1) : c.classList?.contains('atom') ? 1 : c.textContent.length; }
  const wide = (a, b) => { let w = 0; for (const r of rangeOf({ p, o: a }, { p, o: b }).getClientRects()) w = Math.max(w, 0) + r.width; return w / z; };
  const words = []; for (const m of s.matchAll(/[^ \n]+/g)) { let a = m.index, b = a + m[0].length; while (a < b && floats.has(a)) a++; if (a < b) words.push({ a, b, w: wide(a, b), end: s[b] === '\n' }); }
  if (!words.length || s.includes('\t')) return [];
  const st = getComputedStyle(p), just = st.textAlign === 'justify', c = document.createElement('canvas').getContext('2d'); c.font = `${st.fontStyle} ${st.fontWeight} ${st.fontSize} ${st.fontFamily}`; const SP = c.measureText(' ').width;
  const out = [], ind = parseFloat(st.textIndent) || 0; let i = 0;
  const take = (room) => { const l = []; let w = 0; while (i < words.length) { const n = words[i].w + (l.length ? SP : 0); if (w + n > room + 0.05) break; w += n; l.push(words[i++]); if (l[l.length - 1].end) break; } return { l, w }; };
  for (let n = 0; i < words.length && n < 400; n++) {
    const y = n * LH - at.y, far = reach(o, y - 1, y + LH + 1); if (y > o.h * PT) break;
    const x0 = n ? 0 : ind, from = i; if (!far) { const q = take(W - x0); if (!q.l.length) i++; else if (i < words.length && !q.l[q.l.length - 1].end) out.push({ o: words[i - 1].b, end: true }); continue; }
    const L = at.x + far[0] - SIDE * PT, R = at.x + far[1] + SIDE * PT, a = L - x0 > 24 ? take(L - x0) : { l: [], w: 0 }, b = a.l.length && a.l[a.l.length - 1].end || W - R < 24 ? { l: [], w: 0 } : take(W - R);
    if (i === from) { out.push({ o: words[i].a, w: W - x0 }); continue; }
    const more = i < words.length && !words[i - 1].end; let g = 0;
    if (just && more) { const f = [a.l.length > 1 ? (L - x0 - a.w) / (a.l.length - 1) : Infinity, b.l.length > 1 ? (W - R - b.w) / (b.l.length - 1) : Infinity].filter((v) => v < 60); g = f.length ? Math.min(...f) : 0; }
    // The gap is what is left when every space on the line has been stretched alike.
    if (b.l.length) { const gaps = Math.max(0, a.l.length - 1) + b.l.length - 1 + (a.l.length ? 1 : 0), w = just && more ? W - x0 - a.w - b.w - (a.l.length ? SP : 0) - gaps * g : R - x0 - a.w - (a.l.length ? SP : 0); out.push({ o: b.l[0].a, w: Math.max(0, w - 0.3) }); }
    if (more) out.push({ o: words[i - 1].b, end: true });
  }
  return out;
}
export function around(z) {
  const l = pics(); if (!l.length) { if (E.body.querySelector(GAPS)) clearAround(); return; }
  const used = new Set();
  for (const e of l) {
    const o = D.doc.objs[e.dataset.o], first = e.closest('p'); if (!o || first.closest('td')) continue;
    const box = first.getClientRects()[0]; if (!box) continue; let p = first, y = null;
    for (let n = 0; p?.nodeName === 'P' && n < 12; n++, p = p.nextElementSibling) {
      const st = getComputedStyle(p), r = p.getClientRects()[0]; if (!r) break;
      const pl = parseFloat(st.paddingLeft) || 0, W = r.width / z - pl - (parseFloat(st.paddingRight) || 0), LH = parseFloat(st.lineHeight), room = (box.width / z) - o.w * PT;
      const x = (o.ax === 'center' ? room / 2 : o.ax === 'right' ? room : (o.x || 0) * PT) + (box.left - r.left) / z - pl, top = (box.top - r.top) / z + (o.y || 0) * PT - (parseFloat(st.paddingTop) || 0);
      if (!LH || top + o.h * PT < 0 || Math.abs(r.left - box.left) > 400) break; used.add(p);
      const key = [ptext(p), W.toFixed(1), LH, x.toFixed(1), top.toFixed(1), o.w, o.h, o.poly?.length, p.dataset.p, st.fontFamily, st.textAlign].join('|'); if (done.get(p) === key) continue;
      held(() => {
        wipe(p); const todo = plan(p, o, { x, y: top }, W, LH, z);
        for (const t of todo.reverse()) { const m = el('span', { className: `lead gapb${t.end ? ' end' : ''}`, contentEditable: 'false', style: t.end ? '' : `width:${t.w.toFixed(2)}px` }); m.setAttribute('aria-hidden', 'true'); p.insertBefore(m, cut(p, t.o)); }
      });
      done.set(p, key);
    }
  }
  const old = new Set([...E.body.querySelectorAll(GAPS)].map((e) => e.closest('p')).filter((p) => !used.has(p))); if (old.size) held(() => old.forEach((p) => { wipe(p); done.delete(p); }));
}
