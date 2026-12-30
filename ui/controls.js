// Content controls: the fields of a form. Each stretch of text in one carries `cc` with its kind, title and choices.
import { D, el, J, hooks, dress, dressP, renderRun, settle } from './model.js';
import { E, on, commit, getSel, setSel, insertRuns, runAt, PROMPT } from './editor.js';
import { V, onLayout, layout } from './layout.js';
import { dialog, menu, toast } from './ui.js';

const KINDS = [['rich', 'Rich Text'], ['text', 'Plain Text'], ['check', 'Check Box'], ['combo', 'Combo Box'], ['drop', 'Drop-Down List'], ['date', 'Date Picker']];
const ON = '\u2612', OFF = '\u2610';
let tag, here = null;
const parts = (i) => [...E.root.querySelectorAll(`[data-cci="${i}"]`)];
const data = (e) => J(e, 'r').cc;
/** From the start of a control's text to its end. */
function span(i) {
  const l = parts(i); if (!l.length) return null;
  const at = (n, end) => { const p = n.closest('p'), r = document.createRange(); r.setStart(p, 0); end ? r.setEndAfter(n) : r.setEndBefore(n); let o = 0; for (const c of p.childNodes) { if (c === n) return { p, o: o + (end ? size(c) : 0) }; o += size(c); } return { p, o }; };
  return [at(l[0], false), at(l[l.length - 1], true)];
}
const size = (c) => (c.nodeType === 3 ? c.length : c.nodeName === 'BR' ? (c.classList.contains('ph') ? 0 : 1) : c.classList.contains('atom') ? 1 : c.textContent.length);
const change = (i, patch) => { for (const n of parts(i)) { const r = J(n, 'r'), cc = { ...r.cc, ...patch }; dress(n, { ...r, cc }); } };
function put(i, t, patch = {}) {
  const l = parts(i); if (!l.length) return;
  const r = J(l[0], 'r'), n = renderRun({ ...r, t, cc: { ...r.cc, ph: null, ...patch } }), p = l[0].closest('p');
  l[0].before(n); l.forEach((x) => x.remove()); settle(p);
  const [, b] = span(i); setSel(b); commit(); show();
}
export function insert(kind) {
  if (E.locked) return;
  const s = getSel(), words = !s.empty && s.start.p === s.end.p && kind !== 'check' ? s.start.p.textContent.slice(s.start.o, s.end.o) : '';
  const i = 1 + Math.max(0, ...[...document.querySelectorAll('[data-cci],[data-ctl]')].map((e) => +(e.dataset.cci || e.dataset.ctl) || 0));
  const cc = { i, t: kind, title: '', tag: '', items: kind === 'drop' || kind === 'combo' ? [] : undefined, on: false, ph: kind !== 'check' && !words };
  insertRuns([{ t: kind === 'check' ? OFF : words || PROMPT[kind], cc }]);
  const [a, b] = span(i); if (cc.ph) setSel(a, b); commit(); show();
  if (cc.items) settings(i);
}
export function settings(i = here) {
  const l = i && parts(i); if (!l?.length) return toast('Click inside a content control first.');
  const c = data(l[0]), list = c.t === 'drop' || c.t === 'combo';
  dialog({ title: 'Content control', ok: 'Save', extra: { label: 'Remove control, keep text', run: () => remove(i) }, fields: [{ row: [{ id: 'title', label: 'Title', value: c.title || '' }, { id: 'tag', label: 'Tag', value: c.tag || '' }] }, ...(list ? [{ id: 'items', label: 'Choices, one on each line', type: 'area', rows: 6, value: (c.items || []).join('\n') }] : []), ...(c.t === 'date' ? [{ id: 'fmt', label: 'Show the date as', type: 'select', value: c.fmt || 'd MMMM yyyy', options: ['d MMMM yyyy', 'dd/MM/yyyy', 'M/d/yyyy', 'yyyy-MM-dd', 'dddd, d MMMM yyyy'].map((f) => [f, date(new Date(), f)]) }] : [])],
    done: (v) => { const items = v.items?.split('\n').map((x) => x.trim()).filter(Boolean); if (list && !items.length) return 'Type at least one choice.'; change(i, { title: v.title.trim(), tag: v.tag.trim(), ...(items ? { items } : {}), ...(v.fmt ? { fmt: v.fmt } : {}), raw: null }); commit(); show(); } });
}
export function remove(i = here) { for (const n of parts(i)) { const { cc, ...r } = J(n, 'r'); dress(n, r); } here = null; commit(); show(); }
const date = (d, f) => f.replace(/dddd|MMMM|MMM|yyyy|dd|MM|yy|d|M/g, (k) => ({ dddd: d.toLocaleDateString(D.doc.lang, { weekday: 'long' }), MMMM: d.toLocaleDateString(D.doc.lang, { month: 'long' }), MMM: d.toLocaleDateString(D.doc.lang, { month: 'short' }), yyyy: d.getFullYear(), yy: String(d.getFullYear()).slice(2), dd: String(d.getDate()).padStart(2, '0'), d: d.getDate(), MM: String(d.getMonth() + 1).padStart(2, '0'), M: d.getMonth() + 1 })[k]);
function choose(from) {
  const i = here, c = data(parts(i)[0]);
  if (c.t === 'date') { const n = el('input', { type: 'date', 'aria-label': 'Date' }); n.onchange = () => { if (n.value) { const [y, m, d] = n.value.split('-').map(Number); menu(from, []); put(i, date(new Date(y, m - 1, d), c.fmt || 'd MMMM yyyy')); } }; menu(from, el('div', { style: 'padding:8px' }, n), { label: 'Date' }); setTimeout(() => { n.focus(); try { n.showPicker(); } catch { /* the box itself still takes a date */ } }, 30); return; }
  menu(from, c.items?.length ? c.items.map((t) => ({ label: t, on: parts(i).map((n) => n.textContent).join('') === t, run: () => put(i, t) })) : [{ label: 'Add choices', run: () => settings(i) }]);
}
function show() {
  if (!tag || !D.doc) return;
  for (const n of document.querySelectorAll('.cchere')) n.classList.remove('cchere');
  const s = getSel(), c = !E.locked && (runAt(s.empty ? s.start : { p: s.start.p, o: s.start.o + 1 }).cc || null), l = c ? parts(c.i) : [];
  here = l.length ? c.i : null; tag.hidden = !here; if (!here) return;
  l.forEach((n) => n.classList.add('cchere'));
  const name = c.title || KINDS.find(([k]) => k === c.t)?.[1] || 'Content', pick = ['drop', 'combo', 'date'].includes(c.t);
  tag.replaceChildren(el('span', { textContent: name }), ...(pick ? [el('button', { type: 'button', className: 'caret', 'aria-label': c.t === 'date' ? 'Choose a date' : 'Choose an item', onmousedown: (e) => e.preventDefault(), onclick: (e) => (c.lock?.includes('ontent') ? toast('This field is locked.') : choose(e.currentTarget)) })] : []), el('button', { type: 'button', textContent: 'Edit', 'aria-label': 'Content control settings', onmousedown: (e) => e.preventDefault(), onclick: () => settings(here) }));
  const r = l[0].getClientRects()[0], b = tag.parentNode.getBoundingClientRect(); if (!r) return void (tag.hidden = true);
  tag.style.left = `${(r.left - b.left) / V.zoom}px`; tag.style.top = `${(r.top - b.top) / V.zoom - 23}px`;
}
/** Fields linked to the same stored value say the same thing: the one being typed in tells the others. */
hooks.link = () => {
  if (!here || E.root !== E.body) return; const l = parts(here), c = l.length && data(l[0]); if (!c?.bind) return;
  const t = l.map((n) => n.textContent).join('');
  for (const i of new Set([...E.body.querySelectorAll('[data-cci]')].filter((n) => +n.dataset.cci !== here && data(n).bind === c.bind).map((n) => +n.dataset.cci))) {
    const q = parts(i); if (q.map((n) => n.textContent).join('') === t) continue;
    const r = J(q[0], 'r'), n = renderRun({ ...r, t, cc: { ...r.cc, ph: c.ph } }), p = q[0].closest('p'); q[0].before(n); q.forEach((x) => x.remove()); settle(p);
  }
};
hooks.barred = () => toast('This field is locked. Its text can\'t be changed.');
export function initControls() {
  tag = el('div', { id: 'cctag', hidden: true }); document.getElementById('stack').append(tag);
  on('select', () => { const s = getSel(), c = s.empty && runAt({ p: s.start.p, o: Math.max(s.start.o, 1) }).cc; if (c?.ph && !E.locked && c.i !== here) { const q = span(c.i); if (q) setSel(...q); } show(); });
  onLayout(show);
  document.getElementById('stack').addEventListener('click', (e) => {
    const n = e.target.closest?.('[data-cct=check]'); if (!n || n.dataset.lock || E.locked || !E.root.contains(n)) return;
    const c = data(n), yes = !c.on; put(c.i, yes ? ON : OFF, { on: yes });
  });
}
export const items = () => [{ head: 'Content controls' }, ...KINDS.map(([k, label]) => ({ label, run: () => insert(k) })), { label: 'Control Settings', dis: !here, run: () => settings() }];
