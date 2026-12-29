// Side panes: find, comments, changes, writing check, accessibility, navigation, sources, recipients.
import * as PR from './proof.js';
import { rich, commentDialog } from './review.js';
import { D, el, J, styleOf, readP, isAtom } from './model.js';
import { E, getSel, setSel, commit, insertText, ptext, rangeOf, plen, reveal, on, formatPara, mark, format, enter, deleteSel } from './editor.js';
import { pane, paneIs, repaintPane, icon, toast, dialog, menu } from './ui.js';
import * as O from './ops.js';
import { V, layout, openMargin, closeMargin } from './layout.js';

const $ = (id) => document.getElementById(id);
const btn = (t, f, o = {}) => el('button', { type: 'button', textContent: t, onclick: f, ...o });
const paint = (n, r) => (r.length ? CSS.highlights.set(n, new Highlight(...r)) : CSS.highlights.delete(n));
const when = (d) => (d ? new Date(d).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');

/* ---------- find ---------- */

const F = { q: '', to: '', kase: false, word: false, re: false, side: true, fmt: {}, tofmt: {}, hits: [], at: -1 };
const PB = '\u2029', SPECIAL = [['^p', 'Paragraph Mark', PB], ['^t', 'Tab Character', '\\t'], ['^?', 'Any Character', `[^${PB}\\n]`], ['^#', 'Any Digit', '\\p{Nd}'], ['^$', 'Any Letter', '\\p{L}'], ['^l', 'Manual Line Break', '\\n'], ['^s', 'Nonbreaking Space', '\\u00a0'], ['^~', 'Nonbreaking Hyphen', '\\u2011'], ['^-', 'Optional Hyphen', '\\u00ad'], ['^+', 'Em Dash', '\u2014'], ['^=', 'En Dash', '\u2013'], ['^g', 'Picture, Field or Note', '\ufffc'], ['^w', 'White Space', '[ \\t\\u00a0]+'], ['^^', 'Caret Character', '\\^']];
const PUT = { '^p': PB, '^t': '\t', '^l': '\n', '^s': '\u00a0', '^~': '\u2011', '^-': '\u00ad', '^+': '\u2014', '^=': '\u2013', '^^': '^' };
const safe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const FMTS = [['b', 'Bold'], ['i', 'Italic'], ['u', 'Underline'], ['s', 'Strikethrough'], ['sup', 'Superscript'], ['sub', 'Subscript'], ['hl', 'Highlight']];
const wears = (p, r) => { const st = styleOf(p.dataset.s), w = F.fmt; const on = { b: r.b ?? st.b, i: r.i ?? st.i, u: r.u && r.u !== 'none', s: r.s, sup: r.va === 'sup', sub: r.va === 'sub', hl: r.hl }; return Object.entries(w).every(([k, v]) => (k === 'font' ? (r.font || st.font || '').toLowerCase() === v.toLowerCase() : k === 'size' ? (r.size || st.size) === v : k === 'color' ? (r.color || st.color || '').toLowerCase() === v : k === 'style' ? st.id === v || r.st === v : !!on[k])); };
const segs = (p) => { let at = 0; return readP(p).runs.map((r) => { const n = r.br || isAtom(r) ? 1 : (r.t || '').length, a = at; at += n; return { a, b: at, r }; }); };
/** All the paragraphs to look through: the text and notes, then one copy of each header and footer. */
function places() {
  const l = [{ ps: [...E.body.querySelectorAll('p')] }];
  if (F.side && V.mode === 'print') { const seen = new Set(); for (const z of document.querySelectorAll('#sheets [data-slot]')) { const k = `${z.dataset.sec}/${z.dataset.slot}`; if (seen.has(k) || !z.textContent.trim()) continue; seen.add(k); l.push({ ps: [...z.querySelectorAll('p')], slot: z.dataset.slot, sheet: +z.closest('.sheet').dataset.i }); } }
  return l;
}
function search() {
  F.hits = []; F.err = ''; const fmt = Object.keys(F.fmt).length;
  if (F.q || fmt) {
    let re = null;
    if (F.q) try { const s = F.re ? F.q : F.q.split(/(\^.)/).map((x) => SPECIAL.find((y) => y[0] === x)?.[2] ?? safe(x)).join(''); re = new RegExp(F.word ? `(?<![\\p{L}\\p{N}_])(?:${s})(?![\\p{L}\\p{N}_])` : s, `gu${F.kase ? '' : 'i'}`); } catch { F.err = "That pattern isn't complete."; }
    if (re || !F.q) for (const w of places()) {
      const { ps } = w, cache = new Map(), of = (p) => cache.get(p) || cache.set(p, segs(p)).get(p);
      const add = (p, o, q, e) => F.hits.length < 5000 && F.hits.push({ p, o, q, e, slot: w.slot, sheet: w.sheet, pi: ps.indexOf(p), qi: ps.indexOf(q) });
      if (!re) { for (const p of ps) { let run = null; for (const s of of(p)) { if (s.b > s.a && wears(p, s.r)) { if (run && run.b === s.a) run.b = s.b; else { if (run) add(p, run.a, p, run.b); run = { a: s.a, b: s.b }; } } } if (run) add(p, run.a, p, run.b); } continue; }
      const across = !F.re && /\^p/.test(F.q), text = ps.map(ptext), starts = []; let n = 0; for (const t of text) { starts.push(n); n += t.length + 1; }
      const spot = (k) => { let a = 0, b = starts.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (starts[m] <= k) a = m; else b = m - 1; } return [ps[a], k - starts[a]]; };
      const fine = (p, o, q, e) => !fmt || (p === q ? of(p).filter((s) => s.b > o && s.a < e).every((s) => wears(p, s.r)) : wears(p, of(p).pop()?.r || {}));
      if (across) { for (const m of text.join(PB).matchAll(re)) if (m[0]) { const [p, o] = spot(m.index), [q, e] = spot(m.index + m[0].length); if (fine(p, o, q, e)) add(p, o, q, e); } } else ps.forEach((p, i) => { for (const m of text[i].matchAll(re)) if (m[0] && fine(p, m.index, p, m.index + m[0].length)) add(p, m.index, p, m.index + m[0].length); });
    }
  }
  paint('found', F.hits.map((h) => rangeOf({ p: h.p, o: h.o }, { p: h.q, o: h.e })));
}
function show(i) {
  if (!F.hits.length) { paint('now', []); return; }
  F.at = (i + F.hits.length) % F.hits.length;
  const h = F.hits[F.at], r = rangeOf({ p: h.p, o: h.o }, { p: h.q, o: h.e });
  paint('now', [r]);
  const b = r.getBoundingClientRect(), d = $('desk').getBoundingClientRect();
  if (b.top < d.top + 20 || b.bottom > d.bottom - 40) $('desk').scrollTop += b.top - d.top - d.height / 3;
}
/** Put the replacement where the match is. Matches in a margin are changed in the margin itself. */
function replaceHit(h) {
  let p = h.p, q = h.q; const t = p === q ? ptext(p).slice(h.o, h.e) : '';
  if (h.slot) { openMargin(h.slot, h.sheet); const l = [...E.root.querySelectorAll('p')]; p = l[h.pi]; q = l[h.qi]; if (!p || !q) return closeMargin(); }
  let x = F.to; if (F.re) { try { x = t.replace(new RegExp(F.q, `u${F.kase ? '' : 'i'}`), F.to); } catch { /* keep literal */ } } else x = x.split(/(\^.)/).map((y) => (y === '^&' ? t : PUT[y] ?? y)).join('');
  const parts = x.split(PB), a = { p, o: h.o }; setSel(a, { p: q, o: h.e }, false);
  if (parts[0]) insertText(parts[0]); else deleteSel();
  for (const s of parts.slice(1)) { enter(); if (s) insertText(s); }
  if (Object.keys(F.tofmt).length && x) { const f = getSel().end, { sup, sub, style, ...o } = F.tofmt; if (sup || sub) o.va = sup ? 'sup' : 'sub'; if (o.u) o.u = 'solid'; if (o.hl) o.hl = '#ffff00'; const c = style && D.doc.styles.find((s) => s.id === style); if (c?.ch) o.st = style; else if (c) formatPara({ style: style === 'Normal' ? null : style }, [p]); const s = { start: a, end: f, a, f, empty: false }; if (Object.keys(o).length && a.p === f.p) format(o, s); setSel(f, f, false); }
  if (h.slot) closeMargin();
}
const nameFmt = (f) => Object.entries(f).map(([k, v]) => (k === 'font' ? v : k === 'size' ? `${v} pt` : k === 'color' ? `Colour ${v}` : k === 'style' ? `Style: ${styleOf(v).name}` : FMTS.find((x) => x[0] === k)?.[1])).join(', ');
export function find(replace) {
  const s = getSel();
  if (!s.empty && s.start.p === s.end.p && s.end.o - s.start.o < 80) F.q = ptext(s.start.p).slice(s.start.o, s.end.o).replace(/\^/g, '^^').replace(/\t/g, '^t').replace(/\n/g, '^l').replace(/\ufffc/g, '^g');
  const near = () => Math.max(0, F.hits.findIndex((h) => h.p === s.start.p ? h.o >= s.start.o : !!(s.start.p.compareDocumentPosition(h.p) & 4)));
  pane('find', replace ? 'Find and replace' : 'Find', (b) => {
    const count = el('p', { className: 'none', role: 'status' });
    const tell = () => { const h = F.hits[F.at]; count.textContent = F.err || (!F.q && !Object.keys(F.fmt).length ? '' : F.hits.length ? `${F.at + 1} of ${F.hits.length}${h?.slot ? `, in the ${h.slot.startsWith('hdr') ? 'header' : 'footer'}` : ''}` : F.q ? `Nothing matches “${F.q}”` : 'Nothing has that formatting'); };
    const go = (n) => { show(n); tell(); };
    const redo = () => { search(); go(near()); };
    const q = el('input', { value: F.q, 'aria-label': 'Find', placeholder: 'Find', oninput: () => { F.q = q.value; redo(); }, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); go(F.at + (e.shiftKey ? -1 : 1)); } } });
    const to = el('input', { value: F.to, 'aria-label': 'Replace with', placeholder: 'Replace with', oninput: () => (F.to = to.value) }); let last = q; q.onfocus = () => (last = q); to.onfocus = () => (last = to);
    const opt = (k, l) => el('label', { className: 'chk' }, el('input', { type: 'checkbox', checked: F[k], onchange: (e) => { F[k] = e.target.checked; redo(); } }), l);
    const all = (l) => { const n = l.length; E.hold = true; try { [...l].reverse().forEach(replaceHit); } finally { E.hold = false; } commit(); return n; };
    const chosen = el('div', { className: 'fmts' }), chip = (k, l) => { const t = nameFmt(F[k]); return t ? el('span', { className: 'tagx' }, `${l}: ${t}`, el('button', { type: 'button', 'aria-label': `Clear ${l.toLowerCase()}`, onclick: () => { F[k] = {}; draw(); redo(); } }, icon('close'))) : null; };
    const draw = () => chosen.replaceChildren(...[chip('fmt', 'Looks like'), replace && chip('tofmt', 'Change to')].filter(Boolean));
    const flip = (k, f, v = true) => { const o = { ...F[k] }; if (o[f] === v) delete o[f]; else o[f] = v; F[k] = o; draw(); redo(); };
    const looks = (k) => [...FMTS.map(([f, l]) => ({ label: l, on: !!F[k][f], run: () => flip(k, f) })), '-', { label: 'Font, size and colour', run: () => dialog({ title: k === 'fmt' ? 'Find formatting' : 'Replace with formatting', fields: [{ id: 'font', label: 'Font', value: F[k].font || '' }, { id: 'size', label: 'Size', type: 'number', min: 1, max: 1638, value: F[k].size ?? '' }, { id: 'usec', type: 'check', label: 'Only this colour', value: !!F[k].color }, { id: 'color', label: 'Colour', type: 'color', value: F[k].color || '#c00000' }], done: (v) => { const { font, size, color, ...o } = F[k]; void font; void size; void color; F[k] = { ...o, ...(v.font.trim() ? { font: v.font.trim() } : {}), ...(v.size ? { size: v.size } : {}), ...(v.usec ? { color: v.color } : {}) }; draw(); redo(); } }) }, { label: 'Style', run: () => dialog({ title: 'Style', fields: [{ id: 'st', label: 'Style', type: 'select', value: F[k].style || 'Normal', options: D.doc.styles.map((x) => [x.id, x.name]) }], done: ({ st }) => { F[k] = { ...F[k], style: st }; draw(); redo(); } }) }];
    const fm = btn('Format', () => menu(fm, replace ? [{ head: 'Find text that is' }, ...looks('fmt'), { head: 'Change it to' }, ...looks('tofmt')] : looks('fmt')), { className: 'caret' });
    const sp = btn('Special', () => menu(sp, SPECIAL.filter(([k]) => last === q || PUT[k] || k === '^&').concat(last === q ? [] : [['^&', 'What Was Found']]).map(([k, l]) => ({ label: l, key: k, run: () => { last.setRangeText(k, last.selectionStart, last.selectionEnd, 'end'); F[last === q ? 'q' : 'to'] = last.value; last.focus(); redo(); } }))), { className: 'caret' });
    b.replaceChildren(el('div', { className: 'stackf' }, q, replace ? to : null), chosen,
      el('div', { className: 'chips' }, btn('Previous', () => go(F.at - 1)), btn('Next', () => go(F.at + 1)), replace ? btn('Replace', () => { if (E.locked || !F.hits[F.at]) return; const at = F.at; all([F.hits[at]]); search(); go(Math.min(at, F.hits.length - 1)); q.focus(); }) : null,
        replace ? btn('Replace all', () => { if (E.locked || !F.hits.length) return; const n = all(F.hits); layout(); search(); go(0); toast(`Replaced ${n} ${n === 1 ? 'match' : 'matches'}`); }) : null),
      el('div', { className: 'chips' }, fm, sp), count, opt('kase', 'Match capitals'), opt('word', 'Whole words'), opt('side', 'Headers and footers too'), opt('re', 'Use a pattern (regular expression)'));
    draw(); redo(); setTimeout(() => { q.focus(); q.select(); });
  });
}
export const clearFind = () => { if (!paneIs('find')) { paint('found', []); paint('now', []); } };

/* ---------- comments ---------- */

export function comments(focus) {
  pane('comments', 'Comments', (b) => {
    const pos = (c) => { const e = E.body.querySelector(`[data-cm~="${CSS.escape(c.id)}"]`); return [c, e]; };
    const list = D.doc.comments.map(pos).sort((a, x) => (!a[1] ? 1 : !x[1] ? -1 : a[1].compareDocumentPosition(x[1]) & 4 ? -1 : 1));
    const here = new Set(E.body.contains(getSelection().anchorNode) ? getSelection().anchorNode?.parentElement?.closest('[data-cm]')?.dataset.cm.split(' ') : []);
    const set = (id, patch) => { D.doc.comments = D.doc.comments.map((c) => (c.id === id ? { ...c, ...patch } : c)); commit(); };
    b.replaceChildren(list.length ? '' : el('p', { className: 'none', textContent: 'Select some words, then choose New comment.' }), ...list.map(([c, e]) => {
      const box = el('div', { className: `item${c.done ? ' done' : ''}${here.has(c.id) || focus === c.id ? ' now' : ''}` },
        el('div', { className: 'who', textContent: `${c.a || 'Someone'}, ${when(c.d)}` }), rich(c.t),
        c.replies.map((r) => el('div', { className: 'reply' }, el('div', { className: 'who', textContent: `${r.a}, ${when(r.d)}` }), rich(r.t))),
        el('div', { className: 'do' }, e ? btn('Show', () => { O.goTo(e); }) : null, btn('Reply', () => commentDialog('Reply', 'Reply', (t) => { set(c.id, { replies: [...c.replies, { ...mark(), t }] }); })), btn(c.done ? 'Reopen' : 'Resolve', () => set(c.id, { done: !c.done })), btn('Delete', () => O.dropComment(c.id))));
      return box;
    }));
  });
}
export function stepComment(d) {
  const all = [...new Set([...E.body.querySelectorAll('[data-cm]')].map((e) => e.dataset.cm.split(' ')[0]))];
  if (!all.length) return 'There are no comments in this document.';
  stepComment.at = ((stepComment.at ?? (d > 0 ? -1 : 0)) + d + all.length) % all.length;
  const id = all[stepComment.at];
  O.goTo(E.body.querySelector(`[data-cm~="${id}"]`)); comments(id);
}

/* ---------- tracked changes ---------- */

export function review() {
  pane('changes', 'Changes', (b) => {
    const c = O.changes();
    b.replaceChildren(c.length ? el('div', { className: 'chips' }, btn('Accept all', () => O.resolve(O.changes(), true)), btn('Reject all', () => O.resolve(O.changes(), false))) : el('p', { className: 'none', textContent: D.doc.track ? 'Nothing has changed yet.' : 'Turn on Track changes, and edits will be listed here.' }),
      ...c.slice(0, 300).map((x) => el('div', { className: 'item' }, el('div', { className: 'who', textContent: `${{ ins: x.mv ? 'Moved here' : 'Added', del: x.mv ? 'Moved away' : 'Deleted', fmt: 'Formatted', para: 'Paragraph changed' }[x.kind]} by ${x.a || 'someone'}, ${when(x.d)}` }), el('p', { textContent: x.t.trim() ? x.t.slice(0, 160) : '(space or object)' }), el('div', { className: 'do' }, btn('Show', () => O.goTo(x.els[0])), btn('Accept', () => O.resolve([x], true)), btn('Reject', () => O.resolve([x], false))))),
      c.length > 300 ? el('p', { className: 'none', textContent: `${c.length - 300} more are not listed.` }) : '');
  });
}

/* ---------- writing check ---------- */

export const writing = () => PR.writing(reveal);

/* ---------- accessibility ---------- */

const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
export function accessIssues() {
  const o = [];
  for (const e of E.body.querySelectorAll('.obj')) if (!D.doc.objs[e.dataset.o]?.alt) o.push(['Picture has no description', 'People using a screen reader won’t know what it shows.', e, 'alt']);
  let last = -1;
  for (const h of O.headings()) { if (h.lvl > last + 1) o.push([`Heading level jumps to ${h.lvl + 1}`, h.text, h.p]); last = h.lvl; }
  for (const t of E.body.querySelectorAll('table')) if (!t.hasAttribute('data-header') && t.rows.length > 1) o.push(['Table has no header row', 'Mark the first row as a header.', t.querySelector('p'), 'header']);
  const seen = new Set();
  for (const e of E.body.querySelectorAll('span[data-r]')) {
    const r = J(e, 'r'), bg = r.hl || J(e.closest('p'), 'p').shade || J(e.closest('td') || el('i'), 'c').shade || D.doc.page.color || '#ffffff', fg = r.color || styleOf(e.closest('p').dataset.s).color || '#1f2523';
    if ((r.color || r.hl) && e.textContent.trim() && contrast(fg, bg) < ((r.size || 11) >= 18 ? 3 : 4.5) && !seen.has(fg + bg)) { seen.add(fg + bg); o.push(['Text is hard to read against its background', e.textContent.slice(0, 80), e]); }
    if (r.href && /^(click here|here|link|more|https?:\S{40,})$/i.test(e.textContent.trim())) o.push(['Link text doesn’t say where it goes', e.textContent, e]);
  }
  if (!D.doc.meta.title) o.push(['Document has no title', 'Add one in File, Properties.', null, 'title']);
  return o;
}
export function access(run) {
  pane('access', 'Accessibility', (b) => {
    const l = accessIssues();
    b.replaceChildren(el('p', { className: 'none', textContent: l.length ? `${l.length} to look at` : 'No problems found.' }), ...l.map(([t, d, e, fix]) => el('div', { className: 'item' }, el('strong', { textContent: t }), el('p', { textContent: d }), el('div', { className: 'do' }, e ? btn('Show', () => O.goTo(e)) : null, fix ? btn({ alt: 'Describe', header: 'Mark first row', title: 'Properties' }[fix], () => run(fix, e)) : null))));
  });
}

/* ---------- navigation and outline ---------- */

export function navigation(show = $('nav').hidden) {
  const n = $('nav'); n.hidden = !show; if (!show) return;
  const hs = O.headings(), here = getSel().start.p;
  let cur = null; for (const h of hs) if (h.p === here || h.p.compareDocumentPosition(here) & 4) cur = h;
  const lvl = (d) => { if (cur && !E.locked) { const s = ['Heading1', 'Heading2', 'Heading3', 'Heading4'], i = Math.max(0, Math.min(3, cur.lvl + d)); if (!D.doc.styles.some((x) => x.id === s[i])) return; formatPara({ style: s[i] }, [cur.p]); navigation(true); } };
  const move = (d) => {
    if (!cur || E.locked) return; const i = hs.indexOf(cur), sec = (k) => { const o = []; for (let e = hs[k].p; e && (e === hs[k].p || !hs.some((h) => h.p === e && h.lvl <= hs[k].lvl)) && !e.classList.contains('notes'); e = e.nextElementSibling) o.push(e); return o; };
    let j = i + d; while (hs[j] && hs[j].lvl > cur.lvl) j += d; if (!hs[j] || hs[j].lvl < cur.lvl || hs[j].p.parentNode !== cur.p.parentNode) return;
    const mine = sec(i), other = sec(j); if (d < 0) other[0].before(...mine); else other[other.length - 1].after(...mine);
    setSel({ p: cur.p, o: 0 }); commit(); navigation(true);
  };
  const small = (i, l, f) => el('button', { className: 'i', 'aria-label': l, title: l, disabled: !cur, onclick: f }, icon(i));
  n.replaceChildren(el('header', {}, el('h2', { textContent: 'Navigation' }), el('button', { className: 'x', 'aria-label': 'Close navigation', onclick: () => navigation(false) }, icon('close'))),
    hs.length ? el('div', { className: 'ed' }, small('outdent', 'Raise heading level', () => lvl(-1)), small('indent', 'Lower heading level', () => lvl(1)), btn('Move up', () => move(-1), { disabled: !cur }), btn('Move down', () => move(1), { disabled: !cur })) : null,
    el('div', { className: 'body' }, hs.length ? hs.map((h) => el('button', { textContent: h.text, title: h.text, style: `padding-left:${9 + h.lvl * 14}px`, 'aria-current': h === cur ? 'true' : null, onclick: () => { O.goTo(h.p); navigation(true); } })) : el('p', { className: 'none', style: 'padding:0 8px', textContent: 'Headings you add will be listed here.' })));
}

/* ---------- sources ---------- */

const f = (id, label, hint) => ({ id, label, hint }), WHO = f('author', 'Author', 'Khan, Ayesha; Malik, Omar'), WEB = { row: [f('url', 'Web address or DOI'), f('seen', 'Date you read it', '28 December 2026')] };
export const TYPES = {
  book: ['Book', [WHO, f('title', 'Title'), { row: [f('year', 'Year'), f('edition', 'Edition', '2nd')] }, { row: [f('city', 'City'), f('publisher', 'Publisher')] }, f('url', 'Web address or DOI')]],
  chapter: ['Chapter in a book', [WHO, f('title', 'Chapter title'), f('within', 'Book title'), { row: [f('year', 'Year'), f('pages', 'Pages', '10-24')] }, { row: [f('city', 'City'), f('publisher', 'Publisher')] }]],
  journal: ['Journal article', [WHO, f('title', 'Article title'), f('within', 'Journal'), { row: [f('year', 'Year'), f('volume', 'Volume'), f('issue', 'Issue'), f('pages', 'Pages', '10-24')] }, f('url', 'Web address or DOI')]],
  web: ['Website', [WHO, f('title', 'Page title'), f('within', 'Name of the site'), f('year', 'Year'), WEB]],
  news: ['Newspaper or magazine', [WHO, f('title', 'Article title'), f('within', 'Newspaper or magazine'), { row: [f('year', 'Date or year'), f('pages', 'Pages')] }, f('url', 'Web address')]],
  conference: ['Conference paper', [WHO, f('title', 'Paper title'), f('within', 'Conference'), { row: [f('year', 'Year'), f('pages', 'Pages')] }, { row: [f('city', 'City'), f('publisher', 'Publisher')] }, f('url', 'Web address or DOI')]],
  report: ['Report', [WHO, f('title', 'Title'), { row: [f('year', 'Year'), f('publisher', 'Organisation')] }, f('url', 'Web address')]],
  thesis: ['Thesis', [WHO, f('title', 'Title'), { row: [f('year', 'Year'), f('publisher', 'University')] }, f('url', 'Web address')]],
  film: ['Film or video', [{ ...WHO, label: 'Director or maker' }, f('title', 'Title'), { row: [f('year', 'Year'), f('publisher', 'Studio or channel')] }, f('url', 'Web address')]],
  interview: ['Interview', [{ ...WHO, label: 'Person interviewed' }, f('title', 'Title or subject'), { row: [f('year', 'Date or year'), f('publisher', 'Interviewer')] }]],
  patent: ['Patent', [{ ...WHO, label: 'Inventor' }, f('title', 'Title'), { row: [f('year', 'Year'), f('publisher', 'Patent number')] }]],
};
export function editSource(s, then, kind = s?.type || 'book', held = s || {}) {
  const fill = (x) => (x.row ? { row: x.row.map(fill) } : { ...x, value: held[x.id] ?? '' }); let swap = null;
  const pick = el('select', { 'aria-label': 'Type of source', onchange: () => { swap = pick.value; const v = q.values(); q.d.close('cancel'); setTimeout(() => editSource(s, then, swap, { ...held, ...v })); } }, Object.entries(TYPES).map(([k, [l]]) => el('option', { value: k, textContent: l, selected: k === kind })));
  const q = dialog({ title: s ? 'Edit source' : 'New source', ok: s ? 'Save source' : 'Add source', fields: [el('div', { className: 'fld' }, el('label', { textContent: 'Type of source' }), pick), ...TYPES[kind][1].map(fill)], done: (v) => {
    if (!v.title.trim()) return 'A source needs a title.';
    const l = O.X().sources || [], n = { ...Object.fromEntries(Object.entries(v).filter(([, x]) => x)), type: kind, tag: s?.tag || `s${Date.now().toString(36)}` };
    O.X().sources = s ? l.map((x) => (x.tag === s.tag ? n : x)) : [...l, n];
    O.refresh(); O.bibliography() || commit(); then?.(n);
  } });
}
export function sources() {
  pane('sources', 'Sources', (b) => {
    const l = O.X().sources || [];
    b.replaceChildren(el('div', { className: 'chips' }, btn('New source', () => editSource(null, () => repaintPane('sources')))), l.length ? '' : el('p', { className: 'none', textContent: 'Sources you cite are kept with this document.' }), ...l.map((s) => el('div', { className: 'item' }, el('p', { textContent: s.title }), el('div', { className: 'who', textContent: [s.author, s.year].filter(Boolean).join(', ') }), el('div', { className: 'do' }, btn('Cite', () => cite(s.tag)), btn('Edit', () => editSource(s, () => repaintPane('sources'))), btn('Delete', () => { O.X().sources = l.filter((x) => x !== s); O.refresh(); commit(); })))));
  });
}
export function cite(tag, page = '') { insertRuns([{ f: `CITE ${tag}${page ? ` ${page}` : ''}`, t: O.cite(tag, page) }]); commit(); }
import { insertRuns } from './editor.js';

let lt = 0;
on('change', (k) => {
  clearTimeout(lt);
  lt = setTimeout(() => {
    ['comments', 'changes', 'writing', 'access', 'sources'].forEach(repaintPane);
    if (!$('nav').hidden) navigation(true);
    if (paneIs('find')) search(); else clearFind();
    if (!paneIs('writing')) paint('flag', []);
  }, k === 'type' ? 500 : 30);
});

