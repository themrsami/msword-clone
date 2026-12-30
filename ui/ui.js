// Menus, dialogs, side panes and notices.
import { el } from './model.js';
import { getSel, setSel, E } from './editor.js';
import { ICONS } from './icons.js';

const $ = (id) => document.getElementById(id);

/** An icon at its small (20px) or large (32px) size. Coarser drawings are thinned so every line matches. */
let uid = 0;
export function icon(n, large) {
  const [box, plain, tinted, tint, thin] = (large && ICONS[n]?.l) || ICONS[n]?.s || [20, ''];
  const id = `i${++uid}`, d = `${plain}${tinted || ''}`;
  const t = document.createElement('template');
  t.innerHTML = `<svg class="ic${large ? ' big' : ''}" viewBox="0 0 ${box} ${box}" aria-hidden="true">${large && thin ? `<mask id="${id}"><path d="${d}" fill="#fff" stroke="#000" stroke-width="${thin}"/></mask>` : ''}<g${large && thin ? ` mask="url(#${id})"` : ''}>${plain ? `<path d="${plain}"/>` : ''}${tinted ? `<path class="t-${tint}" d="${tinted}"/>` : ''}</g></svg>`;
  return t.content.firstChild;
}

/* ---------- menus ---------- */

let open = null;
export function closeMenu(back = true) {
  if (!open) return;
  const { m, from } = open; open = null;
  m.remove(); from?.setAttribute('aria-expanded', 'false');
  if (back) from?.isConnected && from.matches(':focus-visible') ? from.focus() : null;
}
/** items: {label, run, on, key, dis, note} | '-' | {head} | Element */
export function menu(from, items, { label, wide, at } = {}) {
  if (open?.from && open.from === from) return closeMenu();
  const r = at ? { left: at.x, right: at.x, top: at.y, bottom: at.y } : from.getBoundingClientRect(); // before closing: the opener may sit in the menu that closes
  closeMenu(false);
  const m = el('div', { className: `menu${wide ? ' wide' : ''}`, role: items instanceof Element ? 'dialog' : 'menu', 'aria-label': label || from?.getAttribute('aria-label') || from?.textContent });
  if (items instanceof Element) m.append(items);
  else for (const i of items.filter(Boolean)) {
    if (i === '-') m.append(el('hr'));
    else if (i instanceof Element) m.append(i);
    else if (i.head) m.append(el('div', { className: 'head', textContent: i.head }));
    else m.append(el('button', { type: 'button', role: i.on == null ? 'menuitem' : 'menuitemradio', 'aria-checked': i.on == null ? null : String(!!i.on), disabled: i.dis, tabIndex: -1, onclick: () => { closeMenu(); i.run(); } },
      i.on == null ? null : el('span', { className: 'tick' }, i.on ? icon('check') : null), i.i ? (typeof i.i === 'string' ? icon(i.i) : i.i) : null, i.face || el('span', { className: 'lb', textContent: i.label }), i.key ? el('kbd', { textContent: i.key }) : null));
  }
  document.body.append(m);
  const h = m.offsetHeight, w = m.offsetWidth;
  const up = r.bottom + h + 8 > innerHeight && r.top > innerHeight - r.bottom;
  m.style.maxHeight = `${(up ? r.top : innerHeight - r.bottom) - 12}px`;
  m.style.left = `${Math.max(6, Math.min(r.left, innerWidth - w - 6))}px`;
  if (up) { m.style.bottom = `${innerHeight - r.top + 4}px`; m.style.transformOrigin = 'bottom left'; } else m.style.top = `${r.bottom + 4}px`;
  from?.setAttribute('aria-expanded', 'true');
  open = { m, from };
  m.addEventListener('keydown', (e) => {
    const b = [...m.querySelectorAll('button:not(:disabled),input,select')], i = b.indexOf(document.activeElement);
    const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: m.querySelector('.cells,.gall') ? 1 : 0, ArrowLeft: m.querySelector('.cells,.gall') ? -1 : 0 }[e.key];
    if (step && document.activeElement.nodeName === 'BUTTON') { e.preventDefault(); b[(i + step + b.length) % b.length]?.focus(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); (from?.isConnected && from.closest('#tools,#tabs') ? from : E.root)?.focus(); }
    if (e.key === 'Tab') closeMenu();
  });
  if (from?.matches?.(':focus-visible') || m.querySelector('input') && !m.querySelector('.pop')) (m.querySelector('input,button:not(:disabled)'))?.focus({ preventScroll: true });
  return m;
}
addEventListener('mousedown', (e) => { if (open && !open.m.contains(e.target) && !open.from?.contains(e.target)) closeMenu(false); }, true);
addEventListener('resize', () => closeMenu(false));

/* ---------- dialogs ---------- */

/**
 * fields: {id,label,type:text|number|select|check|area|note,value,options,help,min,max,step,list} | Element
 * done(values) may return a string (shown as an error) or false to keep the dialog open.
 */
/** The bar along the top of a window: its name, a close button, and somewhere to drag it by. */
function bar(d, id, title) {
  const h = el('header', { className: 'dbar' }, el('h2', { id, textContent: title }), el('button', { type: 'button', className: 'x', 'aria-label': 'Close', title: 'Close', onclick: () => d.close('cancel') }, icon('close'))); let at = [0, 0];
  h.onpointerdown = (e) => {
    if (e.button || e.target.closest('button')) return; const r = d.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY, [a, b] = at; h.setPointerCapture(e.pointerId);
    h.onpointermove = (m) => { const x = Math.max(60 - r.width, Math.min(innerWidth - 60, r.left + m.clientX - x0)), y = Math.max(0, Math.min(innerHeight - 40, r.top + m.clientY - y0)); at = [a + x - r.left, b + y - r.top]; d.style.translate = `${at[0]}px ${at[1]}px`; };
    h.onpointerup = h.onpointercancel = () => { h.onpointermove = null; };
  };
  return h;
}
/** Sheets of a window, one showing at a time. side: names down the left, for long lists of settings. */
function sheets(list, build, side) {
  const tabs = el('div', { className: side ? 'dside' : 'dtabs', role: 'tablist', 'aria-orientation': side ? 'vertical' : null }), pages = list.map((s) => el('div', { className: 'flds', role: 'tabpanel', 'aria-label': s.tab }, s.about ? el('p', { className: 'about', textContent: s.about }) : null, s.fields.filter(Boolean).map(build)));
  const show = (i, focus) => { [...tabs.children].forEach((b, k) => { b.setAttribute('aria-selected', String(k === i)); b.tabIndex = k === i ? 0 : -1; if (k === i && focus) b.focus(); }); pages.forEach((p, k) => p.classList.toggle('off', k !== i)); };
  tabs.append(...list.map((s, i) => el('button', { type: 'button', role: 'tab', onclick: () => show(i) }, s.icon ? icon(s.icon) : null, s.tab)));
  tabs.onkeydown = (e) => { const n = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (n) { e.preventDefault(); show(([...tabs.children].indexOf(document.activeElement) + n + list.length) % list.length, true); } };
  show(0); return { tabs, pages: el('div', { className: 'dpages' }, pages), reveal: (n) => { const i = pages.findIndex((p) => p.contains(n)); if (i >= 0) show(i); } };
}
/**
 * A choice shown as pictures instead of a closed list. options: [value, label, picture (icon name or element), note]
 * look: '' picture over its name, 'row' picture beside name and note, 'list' a tall scrolling list, 'text' names only
 */
export function tiles({ id, label, value, options, cols, look = '', live }) {
  const g = el('div', { id, className: `tiles ${look}`.trim(), role: 'radiogroup', 'aria-label': label, style: cols ? `--n:${cols}` : '' }), all = []; let now = value;
  const paint = () => { const i = Math.max(0, all.findIndex((b) => b.v === String(now))); all.forEach((b, k) => { b.setAttribute('aria-checked', String(b.v === String(now))); b.tabIndex = k === i ? 0 : -1; }); };
  const take = (b, focus) => { now = b.v; paint(); if (focus) b.focus(); b.scrollIntoView({ block: 'nearest' }); g.dispatchEvent(new Event('input', { bubbles: true })); live?.(now); };
  for (const [v, name, art, note] of options) {
    const b = el('button', { type: 'button', className: 'tile', role: 'radio', title: note && look !== 'row' && look !== 'list' ? note : null, onclick: () => take(b) }, art ? (typeof art === 'string' ? icon(art, look === 'row') : art) : null, el('span', {}, el('b', { textContent: name }), note && (look === 'row' || look === 'list') ? el('small', { textContent: note }) : null));
    b.v = String(v); all.push(b);
  }
  g.append(...all);
  g.onkeydown = (e) => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key], l = all.filter((b) => !b.hidden), i = l.indexOf(document.activeElement); if (!d || i < 0) return; e.preventDefault(); take(l[(i + d + l.length) % l.length], true); };
  Object.defineProperty(g, 'value', { get: () => now, set: (v) => { now = v; paint(); } }); paint(); return g;
}
export function dialog({ title, fields = [], ok = 'OK', done, wide, cancel = 'Cancel', extra, onopen, danger, cls = '', side, live }) {
  closeMenu(false);
  const keep = E.root?.querySelector('p') && getSel();
  const err = el('p', { className: 'err', role: 'alert' });
  const box = {};
  const build = (f) => {
    if (f instanceof Element) return f;
    if (f.row) return el('div', { className: 'row2' }, f.row.map(build));
    if (f.head) return el('h3', { className: 'dhead', textContent: f.head });
    if (f.type === 'note') return el('p', { className: 'note', textContent: f.label });
    const id = `f-${f.id}`;
    let c;
    if (f.type === 'check') { c = el('input', { type: 'checkbox', id, checked: !!f.value }); box[f.id] = () => c.checked; return f.note ? el('label', { className: 'chk set' }, el('span', {}, el('b', { textContent: f.label }), el('small', { textContent: f.note })), c) : el('label', { className: 'chk' }, c, f.label); }
    if (f.type === 'tiles') { c = tiles({ ...f, id, live: () => { err.textContent = ''; f.live?.(values()); } }); box[f.id] = () => c.value; return el('div', { className: 'fld' }, f.label ? el('span', { className: 'lbl', textContent: f.label }) : null, c, f.help ? el('small', { textContent: f.help }) : null); }
    if (f.type === 'edges') return el('div', { className: 'edgebox' }, ...[['t', 'Top'], ['l', 'Left'], ['r', 'Right'], ['b', 'Bottom']].map(([k, l]) => { const x = build({ id: k, type: 'check', label: l, value: f.value.includes(k) }); x.classList.add(`e-${k}`); return x; }), f.pic);
    if (f.type === 'select') { c = el('select', { id }, f.options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return el('option', { value: v, textContent: l, selected: String(v) === String(f.value) }); })); }
    else if (f.type === 'combo') { // a box to type in over a list to pick from
      c = el('input', { id, type: 'text', value: f.value ?? '', autocomplete: 'off', spellcheck: false, readOnly: !!f.fixed }); const l = el('div', { className: 'combo', role: 'listbox', 'aria-label': f.label }, f.options.map((o) => el('div', { role: 'option', textContent: o, style: f.style?.(o) || '', onclick: () => { c.value = o; near(false); c.dispatchEvent(new Event('input', { bubbles: true })); c.focus(); } })));
      const near = (move = true) => { const v = c.value.trim().toLowerCase(); let hit = null; for (const n of l.children) { const on = n.textContent.toLowerCase() === v; n.setAttribute('aria-selected', String(on)); if (on) hit = n; } hit ??= move && v ? [...l.children].find((n) => n.textContent.toLowerCase().startsWith(v)) : null; if (hit && move) l.scrollTop = hit.offsetTop - 2; };
      c.addEventListener('input', () => near()); c.addEventListener('keydown', (e) => { const n = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!n) return; e.preventDefault(); const i = [...l.children].findIndex((x) => x.getAttribute('aria-selected') === 'true'), t = l.children[Math.max(0, Math.min(l.children.length - 1, i + n))]; if (t) { c.value = t.textContent; c.dispatchEvent(new Event('input', { bubbles: true })); c.select(); } });
      box[f.id] = () => (f.num ? (c.value.trim() === '' || !(+c.value > 0) ? null : +c.value) : c.value); setTimeout(() => near()); c.addEventListener('input', () => { err.textContent = ''; }); return el('div', { className: 'fld cb' }, el('label', { htmlFor: id, textContent: f.label }), c, l);
    }
    else if (f.type === 'area') c = el('textarea', { id, rows: f.rows || 4, value: f.value ?? '', placeholder: f.hint || '' });
    else c = el('input', { id, type: f.type || 'text', value: f.value ?? '', placeholder: f.hint || '', min: f.min, max: f.max, step: f.step || (f.type === 'number' ? 'any' : null), autocomplete: 'off', spellcheck: false });
    if (f.dir) c.dir = f.dir;
    if (f.list) { const l = el('datalist', { id: `${id}-l` }, f.list.map((v) => el('option', { value: v }))); c.setAttribute('list', l.id); c.after(l); d.append(l); }
    box[f.id] = () => (f.type === 'number' ? (c.value === '' ? null : +c.value) : c.value);
    c.addEventListener('input', () => { err.textContent = ''; f.live?.(values()); });
    return el('div', { className: 'fld' }, el('label', { htmlFor: id, textContent: f.label }), c, f.help ? el('small', { textContent: f.help }) : null);
  };
  const d = el('dialog', { className: `${wide ? 'wide ' : ''}${side ? 'sided ' : ''}${cls}`.trim(), 'aria-labelledby': 'dlg-t' });
  const values = () => Object.fromEntries(Object.entries(box).map(([k, v]) => [k, v()]));
  const go = el('button', { type: 'submit', className: `fill${danger ? ' danger' : ''}`, textContent: ok });
  const tabbed = fields[0]?.tab ? sheets(fields, build, side) : null;
  const form = el('form', { method: 'dialog', noValidate: true, onsubmit: async (e) => {
    e.preventDefault();
    for (const c of form.querySelectorAll('input[type=number]')) if (!c.checkValidity()) { err.textContent = `${form.querySelector(`label[for="${c.id}"]`)?.textContent}: ${c.validationMessage}`; tabbed?.reveal(c); return c.focus(); }
    if (go.disabled) return;
    go.disabled = true;
    try { if (keep && keep.a.p.isConnected) setSel(keep.a, keep.f, false); const r = await done?.(values()); if (typeof r === 'string') { err.textContent = r; return; } if (r === false) return; d.close(); } catch (x) { err.textContent = String(x?.message || x); } finally { go.disabled = false; }
  } }, bar(d, 'dlg-t', title), tabbed ? el('div', { className: 'dbody tabbed' }, tabbed.tabs, tabbed.pages) : el('div', { className: 'dbody' }, el('div', { className: 'flds' }, fields.filter(Boolean).map(build))), err,
  el('div', { className: 'acts' }, extra ? el('button', { type: 'button', className: 'plain', textContent: extra.label, onclick: () => { d.close(); extra.run(values()); } }) : null, el('span', { className: 'gap' }), done || !cancel ? go : null, cancel ? el('button', { type: 'button', textContent: cancel, onclick: () => d.close('cancel') }) : null));
  d.append(form);
  document.body.append(d);
  d.addEventListener('mousedown', (e) => { if (e.target === d) d.close('cancel'); });
  const closed = new Promise((res) => d.addEventListener('close', () => { d.remove(); if (keep?.a.p.isConnected) setSel(keep.a, keep.f); res(d.returnValue); }));
  if (live) { form.addEventListener('input', () => live(values())); live(values()); }
  d.showModal();
  onopen?.(d, values);
  const first = form.querySelector('.flds:not(.off) input:not([type=checkbox], [type=color]),.flds:not(.off) textarea,.flds:not(.off) select');
  (first || go).focus({ focusVisible: false }); first?.select?.();
  return { d, closed, values, error: (t) => (err.textContent = t) };
}
/** One question with named answers. Resolves to the chosen key, or null. */
export function ask(title, text, answers) {
  return new Promise((res) => {
    let r = null;
    const d = el('dialog', { className: 'asks', 'aria-labelledby': 'ask-t' }); d.append(el('form', { method: 'dialog' }, bar(d, 'ask-t', title), el('p', { className: 'say', textContent: text }),
      el('div', { className: 'acts' }, el('span', { className: 'gap' }), [...answers].sort((x, y) => (y[2] === 'fill') - (x[2] === 'fill') || (x[0] == null) - (y[0] == null)).map(([k, l, kind]) => el('button', { className: kind || '', textContent: l, onclick: () => (r = k) })))));
    document.body.append(d);
    d.addEventListener('close', () => { d.remove(); res(r); });
    d.showModal();
    d.querySelector('button.fill')?.focus();
  });
}

/** bad: true for a problem, 'stay' for a notice that waits to be answered. */
export function toast(text, action, bad) {
  const t = el('div', { className: `toast${bad === true ? ' bad' : ''}` }, el('span', { textContent: text }), action ? el('button', { textContent: action.label, onclick: () => { t.remove(); action.run(); } }) : null, el('button', { className: 'x', 'aria-label': 'Dismiss', onclick: () => t.remove() }, icon('close')));
  const box = $('toasts');
  while (box.children.length > 2) box.firstChild.remove();
  box.append(t);
  if (!bad) setTimeout(() => { if (!t.matches(':hover,:focus-within')) t.remove(); }, action ? 9000 : 4500);
  return t;
}
export const fail = (e) => toast(String(e?.message || e), null, true);

/* ---------- side pane ---------- */

let paneName = null, repaint = null;
export function pane(name, title, build) {
  const p = $('pane');
  if (!name) { p.hidden = true; paneName = repaint = null; p.replaceChildren(); return; }
  paneName = name;
  const body = el('div', { className: 'body' });
  p.setAttribute('aria-label', title);
  p.replaceChildren(el('header', {}, el('h2', { textContent: title }), el('button', { className: 'x', 'aria-label': `Close ${title.toLowerCase()}`, onclick: () => { pane(null); E.root.focus(); } }, icon('close'))), body);
  p.hidden = false;
  repaint = () => build(body);
  build(body);
}
export const paneIs = (n) => paneName === n;
export const repaintPane = (n) => { if (paneName === n) repaint?.(); };

/* ---------- colour picker ---------- */

const RAMP = ['#000000', '#3d4541', '#6f7873', '#a9b0ac', '#dfe3e0', '#ffffff', '#7a1f1f', '#c0392b', '#e0693f', '#e9a23b', '#f3d34a', '#fdf0b0', '#0c4336', '#14624f', '#4c9a7f', '#a8d3bf', '#dcefe6', '#d7e6df', '#143a66', '#2a66ad', '#3b78c9', '#9cc3ec', '#dbe9f8', '#e8ddf0', '#5a2e6b', '#9a4fa8', '#c86f98', '#efc4d6', '#6b4a2b', '#c9a77a'];
export const MARKERS = ['#fff176', '#b7f0a5', '#a6e3f0', '#ffc6dd', '#ffd199', '#d9c8f5', '#e3e6e4', '#ff9d8a'];
export function colours(run, { none, now, list = RAMP, theme = [] } = {}) {
  const pick = (c) => { closeMenu(); run(c); };
  const cell = (c) => el('button', { type: 'button', className: 'sw', style: `background:${c}`, 'aria-label': c, title: c, 'aria-pressed': String(c === now), onclick: () => pick(c) });
  const own = el('input', { type: 'color', value: /^#[0-9a-f]{6}$/.test(now) ? now : '#14624f', 'aria-label': 'Other colour' });
  own.addEventListener('change', () => pick(own.value));
  return el('div', { className: 'cols' }, theme.length ? el('div', { className: 'cells' }, theme.map(cell)) : null, el('div', { className: 'cells' }, list.map(cell)), el('div', { className: 'more' }, none ? el('button', { type: 'button', textContent: none, onclick: () => pick(null) }) : null, el('label', {}, 'Other colour', own)));
}
