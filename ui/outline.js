// Outline view: the document as nested headings that can be folded, raised, lowered and moved.
import { D, J, el, styleOf } from './model.js';
import { E, getSel, setSel, paras, formatPara, commit, plen } from './editor.js';
import { V, layout, restyle } from './layout.js';
import { closeMenu } from './ui.js';

export const OL = { level: 9, first: false, look: true }; let shut = new WeakSet(), rule = null, line = null;
const lvl = (p) => (p.nodeName === 'P' && !p.dataset.gen ? styleOf(p.dataset.s).ol ?? null : null);
const blocks = () => [...E.body.querySelectorAll('p,table')].filter((n) => !n.parentNode.closest('td,.notes') && !n.classList.contains('notes') && !n.dataset.note);
/** Everything under a heading, down to the next one as high. */
export function under(p, all = blocks()) { const l = lvl(p), i = all.indexOf(p); if (l == null || i < 0) return []; let j = i + 1; while (j < all.length && !(lvl(all[j]) != null && lvl(all[j]) <= l)) j++; return all.slice(i + 1, j); }
const ICON = { open: 'M8 3v10M3 8h10', bare: 'M3 8h10', body: 'M7 8h2' }, mark = (k) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><path d="${ICON[k]}" stroke="#5b635e" stroke-width="${k === 'body' ? 3 : 1.6}" stroke-linecap="round" fill="none"/></svg>`)}")`;
const path = (n) => { let s = ''; for (; n !== E.body; n = n.parentNode) s = `>:nth-child(${[...n.parentNode.children].indexOf(n) + 1})${s}`; return `#doc${s}`; };
/** Works out what shows, as rules in a style sheet, so the text itself is not touched. */
export function paintOutline() {
  rule ??= document.head.appendChild(el('style')); if (V.mode !== 'outline' || !D.doc) { rule.textContent = ''; return; }
  let hid = null, at = -1; const out = [], runs = new Map(), all = blocks();
  for (const p of all) {
    const l = lvl(p); if (hid != null && l != null && l <= hid) hid = null; if (l != null) at = l; const kids = l != null && under(p, all).length > 0, gone = hid != null || (l != null ? l >= OL.level : OL.level < 9); if (l != null && hid == null && shut.has(p)) hid = l;
    const key = gone ? 'x' : `${l ?? at + 1}|${l == null ? 'body' : kids ? 'open' : 'bare'}|${shut.has(p) ? 1 : ''}|${p.nodeName}`, up = p.parentNode, i = [...(runs.get(up)?.kids || runs.set(up, { kids: [...up.children] }).get(up).kids)].indexOf(p) + 1, last = out[out.length - 1];
    if (last && last.up === up && last.key === key && last.b === i - 1) last.b = i; else out.push({ up, key, a: i, b: i });
  }
  rule.textContent = out.map(({ up, key, a, b }) => { const s = `${up === E.body ? '#doc' : path(up)}>:nth-child(n+${a}):nth-child(-n+${b})`; if (key === 'x') return `${s}{display:none!important}`; const [l, k, c, n] = key.split('|'); return n === 'TABLE' ? `${s}{margin-left:${l * 22 + 22}px!important}` : `${s}{margin:0 0 3px ${l * 22}px!important;padding:2px 0 2px 24px!important;text-indent:0!important;text-align:start!important;break-before:auto;background:${mark(k)} 2px calc(.72em - 6px)/16px no-repeat!important;${c ? 'text-decoration:underline dotted #7d8782;text-underline-offset:4px;' : ''}${k === 'body' && OL.first ? 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;' : ''}${OL.look ? '' : 'font:11pt/1.4 Calibri,sans-serif!important;'}}`; }).join('') + (OL.look ? '' : '#doc p *{font-size:11pt!important}');
}
const now = () => [...new Set(paras().map((p) => p.closest('table') || p))].filter((p) => p.parentNode);
const styleFor = (l) => { let s = D.doc.styles.find((x) => x.ol === l && x.kind !== 'c'); if (!s) { const id = `Heading${l + 1}`; s = { id, name: `heading ${l + 1}`, ol: l, b: true, size: 12, sb: 6, sa: 3, kn: true }; D.doc.styles = [...D.doc.styles.filter((x) => x.id !== id), s]; restyle(); } return s.id; };
/** d: -1 raises, 1 lowers, 0 makes body text. A folded heading takes what is inside it along. */
export function shift(d) {
  if (E.locked) return; const all = blocks(), l = new Set(now().filter((p) => p.nodeName === 'P')); for (const p of [...l]) if (shut.has(p)) under(p, all).forEach((q) => lvl(q) != null && l.add(q));
  E.hold = true; for (const p of l) { const v = lvl(p); let to; if (!d) to = null; else if (v != null) to = Math.max(0, Math.min(8, v + d)); else { const h = all.slice(0, all.indexOf(p)).reverse().find((q) => lvl(q) != null), hl = h ? lvl(h) : 0; to = d < 0 ? hl : Math.min(8, hl + 1); } if (to !== v) formatPara({ style: to == null ? null : styleFor(to) }, [p]); } E.hold = false; commit(); layout();
}
export function move(d) {
  if (E.locked) return; const all = blocks(), l = now(), a = all.indexOf(l[0]); if (a < 0) return; let b = all.indexOf(l[l.length - 1]); const tail = shut.has(all[b]) || V.mode !== 'outline' ? under(all[b], all) : []; b += V.mode === 'outline' ? tail.length : 0;
  const hid = (n) => !n.getClientRects().length, mine = all.slice(a, b + 1), s = getSel(); let t; if (d < 0) { let i = a - 1; while (i > 0 && hid(all[i])) i--; t = all[i]; if (!t || mine[0].parentNode !== t.parentNode) return; t.before(...mine); } else { let i = b + 1; if (!all[i] || all[i].parentNode !== mine[0].parentNode) return; while (all[i + 1] && hid(all[i + 1]) && all[i + 1].parentNode === mine[0].parentNode) i++; all[i].after(...mine); }
  setSel(s.a, s.f); commit(); layout();
}
export function fold(on, l = now()) { const all = blocks(); for (const p of l) { const u = under(p, all); if (!u.length) continue; if (on === undefined) { if (shut.has(p)) shut.delete(p); else shut.add(p); } else if (on) { const inner = u.filter((q) => lvl(q) != null && !shut.has(q) && under(q, all).length); if (inner.length) { const deep = Math.max(...inner.map(lvl)); inner.filter((q) => lvl(q) === deep).forEach((q) => shut.add(q)); } else shut.add(p); } else if (shut.has(p)) shut.delete(p); else u.forEach((q) => shut.delete(q)); } paintOutline(); layout(); }
export function show(n) { OL.level = n; if (n === 9) shut = new WeakSet(); paintOutline(); layout(); }
export function initOutline() {
  const doc = E.body; doc.addEventListener('mousedown', (e) => {
    if (V.mode !== 'outline' || e.button) return; const p = e.target.closest('p'); if (!p || p.closest('td') || e.clientX - p.getBoundingClientRect().left > 22 * V.zoom) return; e.preventDefault(); closeMenu();
    const all = blocks(), u = [p, ...under(p, all)].filter((q) => q.nodeName === 'P'), z = u[u.length - 1]; if (e.detail > 1) return fold(undefined, [p]); setSel({ p, o: 0 }, { p: z, o: plen(z) }); E.root.focus({ preventScroll: true }); let to = null;
    // Drag the marker to move the whole piece.
    const mv = (m) => { const q = document.elementFromPoint(m.clientX, m.clientY)?.closest?.('#doc p'); if (!q || Math.abs(m.clientY - e.clientY) < 6 || q.closest('td')) return; const r = q.getBoundingClientRect(), b = doc.parentNode.getBoundingClientRect(), after = m.clientY > r.top + r.height / 2; to = u.includes(q) ? null : [q, after]; line ??= el('div', { className: 'olline' }); if (!to) return line.remove(); doc.parentNode.append(line); line.style.cssText = `top:${((after ? r.bottom : r.top) - b.top) / V.zoom}px;left:${(r.left - b.left) / V.zoom}px;width:${r.width / V.zoom}px`; };
    const up = () => { removeEventListener('mousemove', mv, true); removeEventListener('mouseup', up, true); line?.remove(); if (!to || E.locked) return; const mine = [p, ...under(p, all)], [q, after] = to; if (mine.some((x) => x.parentNode !== q.parentNode)) return; const end = after ? (shut.has(q) ? under(q, all).pop() || q : q) : null; if (after) end.after(...mine); else q.before(...mine); setSel({ p, o: 0 }); commit(); layout(); };
    addEventListener('mousemove', mv, true); addEventListener('mouseup', up, true);
  });
}
export const levelNow = () => { const p = now()[0], l = p && lvl(p); return l == null ? 'Body Text' : `Level ${l + 1}`; };
export const setLevel = (l) => { if (!E.locked) { formatPara({ style: l == null ? null : styleFor(l) }, now().filter((p) => p.nodeName === 'P')); layout(); } };
void J;
