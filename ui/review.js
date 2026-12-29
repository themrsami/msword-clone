// Reviewing: comment and formatting balloons beside the page, @mentions, change bars.
import { D, el } from './model.js';
import { E, commit, mark } from './editor.js';
import { S } from './files.js';
import { V, onLayout, paged, schedule, drawRuler } from './layout.js';
import { dialog, icon, toast } from './ui.js';
import * as O from './ops.js';

const names = () => { const m = new Map((S.settings.people || []).map((p) => [p.name, p])); for (const c of D.doc.comments) for (const x of [c, ...c.replies]) if (x.a && x.a !== 'Me' && !m.has(x.a)) m.set(x.a, { name: x.a }); return [...m.values()]; };
/** A text box where typing @ offers people. */
export function mentionBox(value = '', { rows = 3, label = 'Comment', onenter } = {}) {
  const t = el('textarea', { rows, value, 'aria-label': label, placeholder: `${label}. Type @ to mention someone.` }), list = el('div', { className: 'whos', hidden: true, role: 'listbox' });
  const word = () => t.value.slice(0, t.selectionStart).match(/(?:^|\s)@([\p{L}\p{N}.'-]*(?: [\p{L}\p{N}.'-]*)?)$/u);
  const use = (n) => { const m = word(), at = t.selectionStart - (m ? m[1].length : 0); t.setRangeText(`${n} `, at, t.selectionStart, 'end'); list.hidden = true; t.focus(); };
  const show = () => { const m = word(); list.hidden = !m; if (!m) return; const q = m[1].toLowerCase(), l = names().filter((p) => p.name.toLowerCase().includes(q)).slice(0, 6);
    list.replaceChildren(...l.map((p) => el('button', { type: 'button', role: 'option', onmousedown: (e) => e.preventDefault(), onclick: () => use(p.name) }, el('span', { textContent: p.name }), p.email ? el('small', { textContent: p.email }) : null)), el('button', { type: 'button', onmousedown: (e) => e.preventDefault(), onclick: () => addPerson(m[1].trim(), use) }, el('span', { textContent: 'Add a person' }))); if (!l.length && /\s$/.test(m[1])) list.hidden = true; };
  t.addEventListener('input', show); t.addEventListener('keydown', (e) => { if (!list.hidden && /^(Enter|Tab|Escape)$/.test(e.key)) { e.preventDefault(); e.stopPropagation(); if (e.key === 'Escape') list.hidden = true; else list.firstElementChild?.click(); } else if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); onenter?.(); } else e.stopPropagation(); });
  const box = el('div', { className: 'mbox' }, t, list); box.text = t; return box;
}
function addPerson(name, then) { dialog({ title: 'Add a person', ok: 'Add', fields: [{ id: 'name', label: 'Name', value: name }, { id: 'email', label: 'Email', type: 'email', help: 'Kept on this computer, so you can tell them about a comment.' }], done: ({ name: n, email }) => { n = n.trim(); if (!n) return 'Type a name.'; S.settings.people = [...(S.settings.people || []).filter((p) => p.name !== n), { name: n, email: email.trim() }]; S.saveSettings(); setTimeout(() => then?.(n)); } }); }
const told = (text) => names().filter((p) => text.includes(`@${p.name}`));
/** Offer to email whoever was mentioned; nothing is sent until they press send in their mail app. */
export function tell(text) { const l = told(text).filter((p) => p.email); if (!l.length) return; toast(`${l.map((p) => p.name).join(', ')} can be told by email.`, { label: 'Write email', run: () => S.openLink(`mailto:${l.map((p) => encodeURIComponent(p.email)).join(',')}?subject=${encodeURIComponent('A comment for you')}&body=${encodeURIComponent(text)}`) }); }
export const rich = (text) => { const l = told(text), p = el('p'); if (!l.length) { p.textContent = text; return p; } const re = new RegExp(`(@(?:${l.map((x) => x.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}))`); p.append(...text.split(re).map((x) => (re.test(x) ? el('b', { className: 'ment', textContent: x }) : x))); return p; };

let box = null, writing = null;
const face = (a) => el('span', { className: 'face', textContent: (a || '?').trim()[0]?.toUpperCase() || '?', 'aria-hidden': 'true' });
const when = (d) => (d ? new Date(d).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');
const set = (id, patch) => { D.doc.comments = D.doc.comments.map((c) => (c.id === id ? { ...c, ...patch } : c)); commit(); schedule(); };
const NAMES = { b: 'Bold', i: 'Italic', u: 'Underline', s: 'Strikethrough', font: 'Font', size: 'Size', color: 'Colour', hl: 'Highlight', va: 'Position', caps: 'Capitals', style: 'Style', align: 'Alignment', il: 'Indent', fi: 'First line', sa: 'Space after', sb: 'Space before', lh: 'Line spacing', list: 'List', st: 'Style' };
const SHOW = { center: 'centred', justify: 'justified' };
/** What a tracked formatting change did, in words. */
export function describe(now, was) { const o = []; for (const k of new Set([...Object.keys(now), ...Object.keys(was)])) { if (!NAMES[k] || JSON.stringify(now[k]) === JSON.stringify(was[k])) continue; const v = now[k]; o.push(v === true ? NAMES[k] : v == null || v === false || v === 'none' ? `No ${NAMES[k].toLowerCase()}` : k === 'u' ? 'Underline' : `${NAMES[k]}: ${typeof v === 'object' ? 'changed' : k === 'size' ? `${v} pt` : SHOW[v] || v}`); } return o.join(', ') || 'Formatting'; }
function card(c) {
  const open = writing === c.id, b = el('div', { className: `bal${c.done ? ' done' : ''}`, role: 'group', 'aria-label': `Comment by ${c.a || 'someone'}` }, el('div', { className: 'top' }, face(c.a), el('b', { textContent: c.a || 'Someone' }), el('small', { textContent: when(c.d) }),
    el('button', { className: 'i', 'aria-label': c.done ? 'Reopen' : 'Resolve', title: c.done ? 'Reopen' : 'Resolve', onclick: () => set(c.id, { done: !c.done }) }, icon(c.done ? 'undo' : 'check')), el('button', { className: 'i', 'aria-label': 'Delete comment', title: 'Delete', onclick: () => { O.dropComment(c.id); schedule(); } }, icon('delete'))), rich(c.t));
  if (c.done) return b;
  for (const r of c.replies) b.append(el('div', { className: 'reply' }, el('div', { className: 'top' }, face(r.a), el('b', { textContent: r.a }), el('small', { textContent: when(r.d) })), rich(r.t)));
  if (!open) { if (!E.locked) b.append(el('button', { className: 'rep', textContent: 'Reply', onclick: () => { writing = c.id; balloons(); box?.querySelector('textarea')?.focus(); } })); return b; }
  const send = () => { const t = m.text.value.trim(); if (!t) return m.text.focus(); writing = null; set(c.id, { replies: [...c.replies, { ...mark(), t }] }); tell(t); }, m = mentionBox('', { rows: 2, label: 'Reply', onenter: send });
  b.append(m, el('div', { className: 'acts3' }, el('button', { textContent: 'Cancel', onclick: () => { writing = null; balloons(); } }), el('button', { className: 'fill', textContent: 'Reply', onclick: send }))); return b;
}
export const shown = () => S.settings.balloons !== false && V.comments && V.mode === 'print' && V.across === 1;
/** Makes room for the balloons. The page stays in the middle, and moves only as far as it must when the window is narrow. */
function room() {
  const stack = document.getElementById('stack'), desk = document.getElementById('desk'), on = desk.classList.contains('bal2'), was = stack.style.margin; stack.style.margin = '';
  if (on) { const c = getComputedStyle(desk), z = stack.getBoundingClientRect().width / stack.offsetWidth, free = desk.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) - stack.getBoundingClientRect().width, need = 284 * V.zoom; if (free / 2 < need) stack.style.margin = `0 ${need / (z || 1)}px 0 ${Math.max(0, free - need) / (z || 1)}px`; }
  if (stack.style.margin !== was) drawRuler();
}
export function balloons() { paint(); room(); }
function paint() {
  const stack = document.getElementById('stack'), desk = document.getElementById('desk'); if (box?.contains(document.activeElement) && document.activeElement.nodeName === 'TEXTAREA' && document.activeElement.value) return;
  box?.remove(); box = null; const bars = document.getElementById('over');
  if (!D.doc || !paged() || document.documentElement.classList.contains('printing')) { desk.classList.remove('bal2'); return; }
  const base = stack.getBoundingClientRect(), z = V.zoom, items = [];
  if (V.markup !== 'none' && V.markup !== 'original') { const sheets = [...document.querySelectorAll('.sheet')].map((s) => s.getBoundingClientRect()); for (const p of new Set([...E.body.querySelectorAll('[data-ins],[data-del],[data-fc],p[data-pc]')].map((e) => e.closest('p')))) if (p.textContent) for (const r of p.getClientRects()) { const s = sheets.find((q) => r.top < q.bottom && r.bottom > q.top && r.left < q.right && r.right > q.left) || sheets[0], gap = (E.body.getBoundingClientRect().left - sheets[0].left) / z; bars.append(el('i', { className: 'cbar', style: `left:${(s.left - base.left) / z + Math.max(3, Math.min(40, gap * 0.4))}px;top:${(r.top - base.top) / z}px;height:${r.height / z}px` })); } }
  if (shown()) {
    for (const c of D.doc.comments) { const e = E.body.querySelector(`[data-cm~="${CSS.escape(c.id)}"]`), r = e?.getClientRects()[0]; if (r) items.push({ r, n: card(c), e, k: 'cm' }); }
    if (V.markup === 'all' && S.settings.fmtBalloons !== false) for (const c of O.changes().filter((x) => /fmt|para/.test(x.kind)).slice(0, 200)) { const r = c.els[0].getClientRects()[0]; if (r) items.push({ r, k: 'fm', n: el('div', { className: 'bal fmtb' }, el('b', { textContent: 'Formatted: ' }), c.t) }); }
  }
  desk.classList.toggle('bal2', !!items.length); if (!items.length) return;
  const right = Math.max(...[...document.querySelectorAll('.sheet')].map((s) => s.offsetLeft + s.offsetWidth)) + 14; items.sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left);
  box = el('div', { id: 'balloons', contentEditable: 'false' }); stack.append(box); let y = -1e9;
  for (const i of items) { const want = (i.r.top - base.top) / z; i.n.style.left = `${right}px`; box.append(i.n); const top = Math.max(want, y); i.n.style.top = `${top}px`; y = top + i.n.offsetHeight + 8; if (i.k === 'cm') { i.n.addEventListener('mouseenter', () => i.e.classList.add('hot')); i.n.addEventListener('mouseleave', () => i.e.classList.remove('hot')); i.n.addEventListener('mousedown', (e) => e.stopPropagation()); }
    const x0 = (i.r.right - base.left) / z, y0 = (i.r.bottom - base.top) / z; if (i.k === 'cm') box.append(el('i', { className: 'tie', style: `left:${x0}px;top:${y0}px;width:${right - 14 - x0}px` })); }
}
export function initReview() { onLayout(balloons); new ResizeObserver(room).observe(document.getElementById('desk')); }
export function commentDialog(title, ok, done) { const m = mentionBox('', { rows: 4 }); const q = dialog({ title, ok, fields: [m], done: () => { const t = m.text.value.trim(); if (!t) return 'Type a comment first.'; const r = done(t); if (typeof r === 'string') return r; tell(t); } }); m.text.focus(); return q; }
