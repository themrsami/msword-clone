// Insert windows: symbols, fields, building blocks and picture bullets.
import { D, el, J, clean, renderBlocks, styleOf, FMT } from './model.js';
import { E, commit, insertRuns, insertBlocks, fragment, formatPara, getSel, newList, paras } from './editor.js';
import { addObject } from './objects.js';
import { dialog, toast } from './ui.js';
import * as O from './ops.js';
import { S } from './files.js';

const saveSettings = () => S.saveSettings();

/* ---------- symbols ---------- */

const SETS = [['Often used', '©®™§¶†‡•–—…“”‘’«»€£₨¥¢°±×÷≈≠≤≥∞√∑∫πΩµ←→↑↓⇒✓✗★☆♦½¼¾²³¹ﷺ﷽،؛؟'], ['Latin letters', [[0xa1, 0x17f]]], ['Greek', [[0x391, 0x3a1], [0x3a3, 0x3a9], [0x3b1, 0x3c9]]], ['Cyrillic', [[0x410, 0x44f]]], ['Arabic and Urdu', [[0x621, 0x63a], [0x641, 0x64a], [0x660, 0x669], [0x679, 0x67e], [0x686, 0x686], [0x688, 0x688], [0x691, 0x691], [0x698, 0x698], [0x6a9, 0x6a9], [0x6af, 0x6af], [0x6ba, 0x6ba], [0x6be, 0x6be], [0x6c1, 0x6c3], [0x6cc, 0x6cc], [0x6d2, 0x6d4], [0x6f0, 0x6f9]]], ['Currency', [[0x20a0, 0x20bf]]], ['Punctuation', [[0x2010, 0x2027], [0x2030, 0x205e]]], ['Superscripts and subscripts', [[0x2070, 0x2071], [0x2074, 0x208e], [0x2090, 0x209c]]], ['Number forms', [[0x2150, 0x2188]]], ['Letterlike', [[0x2100, 0x214f]]], ['Arrows', [[0x2190, 0x21ff]]], ['Maths', [[0x2200, 0x22ff]]], ['Boxes and shapes', [[0x2500, 0x25ff]]], ['Signs', [[0x2600, 0x26ff]]], ['Ornaments', [[0x2701, 0x27be]]]];
const SPECIAL = [['Em dash', '\u2014'], ['En dash', '\u2013'], ['Non-breaking hyphen', '\u2011'], ['Optional hyphen', '\u00ad'], ['Em space', '\u2003'], ['En space', '\u2002'], ['Thin space', '\u2009'], ['Non-breaking space', '\u00a0'], ['Copyright', '©'], ['Registered', '®'], ['Trademark', '™'], ['Section', '§'], ['Paragraph', '¶'], ['Ellipsis', '…'], ['Zero-width non-joiner', '\u200c'], ['Zero-width joiner', '\u200d'], ['Left-to-right mark', '\u200e'], ['Right-to-left mark', '\u200f']];
const PIC = ['Wingdings', 'Wingdings 2', 'Wingdings 3', 'Webdings', 'Symbol'];
export function symbolDialog(fonts) {
  let picks = [], hot = null, font = ''; const grid = el('div', { className: 'symgrid', role: 'listbox', 'aria-label': 'Symbols' }), info = el('p', { className: 'note', 'aria-live': 'polite' }), tray = el('div', { className: 'symtray', 'aria-label': 'Symbols to insert' });
  const showTray = () => { tray.replaceChildren(...(picks.length ? picks.map((q, i) => el('button', { type: 'button', textContent: q.shown || q.t, style: q.font ? `font-family:"${q.font}"` : '', title: 'Take this one out', onclick: () => { picks.splice(i, 1); showTray(); } })) : [el('span', { textContent: 'Click a symbol to add it here, then press Insert.' })])); };
  const cell = (c, name, shown) => el('button', { type: 'button', textContent: shown || c, title: name || '', 'aria-label': name || c, style: font ? `font-family:"${font}"` : '', onmouseenter: () => tell(c, name), onfocus: () => tell(c, name), onclick: () => { picks.push(clean({ t: c, font: font || null, shown })); showTray(); } });
  const tell = (c, name) => { hot = c; info.textContent = `${name ? `${name}, ` : ''}character code ${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`; };
  const fill = ({ f, s, u }) => {
    font = f === '(normal text)' ? '' : f; const sign = PIC.includes(font), set = SETS.find((x) => x[0] === s); let l;
    if (sign) l = Array.from({ length: 224 }, (_, i) => cell(String.fromCodePoint(0xf020 + i), '')); else if (s === 'Special characters') l = SPECIAL.map(([n, c]) => cell(c, n, /\s|\u00ad|[\u200c-\u200f]/.test(c) ? n.split(' ').map((w) => w[0]).join('').toUpperCase() : '')); else if (s === 'Recently used') l = (S.settings.symbols || []).map((c) => cell(c)); else l = (typeof set[1] === 'string' ? [...set[1]] : set[1].flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => String.fromCodePoint(a + i)))).map((c) => cell(c));
    grid.replaceChildren(...(l.length ? l : [el('p', { className: 'note', textContent: 'Symbols you insert will be listed here.' })])); void u; void hot;
  };
  const q = dialog({ title: 'Symbol', wide: true, ok: 'Insert', fields: [{ row: [{ id: 'f', label: 'Font', type: 'select', value: '(normal text)', options: ['(normal text)', ...PIC, ...fonts.filter((f) => !PIC.includes(f))], live: fill }, { id: 's', label: 'Set', type: 'select', value: 'Often used', options: [...SETS.map((x) => x[0]), 'Special characters', 'Recently used'], live: fill }, { id: 'u', label: 'Or a character code', hint: '2713' }] }, grid, info, tray], done: ({ u }) => {
    if (u.trim()) { const n = parseInt(u.trim().replace(/^(u\+|0x)/i, ''), 16); if (!n || n > 0x10ffff || (n >= 0xd800 && n < 0xe000)) return 'A character code is made of 0 to 9 and A to F, such as 2713.'; picks.push(clean({ t: String.fromCodePoint(n), font: font || null })); }
    if (!picks.length) return 'Choose a symbol first.'; insertRuns(picks.map(({ shown, ...r }) => (void shown, r))); commit(); S.settings.symbols = [...new Set([...picks.filter((p) => !p.font && !p.shown).map((p) => p.t), ...(S.settings.symbols || [])])].slice(0, 40); saveSettings();
  } }); showTray(); fill(q.values());
}

/* ---------- fields ---------- */

const F = {
  'Date and time': [['DATE', 'Today’s date', 'date'], ['TIME', 'The time now', 'time']],
  'About this document': [['TITLE', 'Title'], ['AUTHOR', 'Author'], ['SUBJECT', 'Subject'], ['KEYWORDS', 'Keywords'], ['FILENAME', 'File name'], ['NUMPAGES', 'Number of pages'], ['NUMWORDS', 'Number of words'], ['NUMCHARS', 'Number of characters']],
  Numbering: [['PAGE', 'Page number', 'num'], ['SECTION', 'Section number'], ['SECTIONPAGES', 'Pages in this section'], ['SEQ', 'A running number', 'seq']],
  'Links and text': [['STYLEREF', 'Nearest text in a style', 'style'], ['REF', 'Text of a bookmark', 'mark'], ['PAGEREF', 'Page of a bookmark', 'mark'], ['=', 'A sum', 'sum']],
};
const DATES = ['d MMMM yyyy', 'dddd, d MMMM yyyy', 'd MMM yyyy', 'dd/MM/yyyy', 'MM/dd/yyyy', 'yyyy-MM-dd', 'MMMM yyyy', 'd MMMM yyyy, h:mm am/pm'], TIMES = ['h:mm am/pm', 'HH:mm', 'HH:mm:ss'];
export function fieldDialog() {
  const all = Object.entries(F).flatMap(([g, l]) => l.map((x) => [...x, g])), more = el('div', { className: 'flds' }), pv = el('p', { className: 'note', 'aria-live': 'polite' }); let get = () => '', kind = '';
  const opt = (label, list) => { const s = el('select', { 'aria-label': label, onchange: show }, list.map(([v, l]) => el('option', { value: v, textContent: l }))); more.append(el('div', { className: 'fld' }, el('label', { textContent: label }), s)); return () => s.value; }, box = (label, v) => { const i = el('input', { 'aria-label': label, value: v, oninput: () => show() }); more.append(el('div', { className: 'fld' }, el('label', { textContent: label }), i)); return () => i.value.trim(); };
  const code = () => { const v = get(); return { date: `DATE \\@ "${v}"`, time: `TIME \\@ "${v}"`, num: v ? `PAGE \\* ${v}` : 'PAGE', seq: `SEQ ${v.replace(/[^\p{L}\p{N}_]/gu, '')} \\* ARABIC`, style: `STYLEREF "${v}"`, mark: `${kind} ${v} \\h`, sum: `= ${v.replace(/^=/, '')}` }[all.find((x) => x[0] === kind)[2]] || kind; };
  function show() { let t = ''; try { t = O.fieldText(code(), getSel().start.p); } catch { t = ''; } pv.textContent = t ? `Shows: ${t}` : ''; }
  const pick = ({ k }) => { kind = k; more.replaceChildren(); const w = all.find((x) => x[0] === k)[2]; get = w === 'date' || w === 'time' ? opt('Looks like', (w === 'date' ? DATES : TIMES).map((p) => [p, O.dateText(p)])) : w === 'num' ? opt('Numbers', [['', 'As the pages are numbered'], ['Arabic', '1, 2, 3'], ['roman', 'i, ii, iii'], ['ROMAN', 'I, II, III'], ['alphabetic', 'a, b, c'], ['ALPHABETIC', 'A, B, C']]) : w === 'seq' ? box('Name of the series', 'Item') : w === 'style' ? opt('Style', D.doc.styles.filter((s) => s.kind !== 'c').map((s) => [s.name, s.name])) : w === 'mark' ? opt('Bookmark', O.bookmarkNames().map((b) => [b, b])) : w === 'sum' ? box('Formula', '2*3') : () => ''; show(); };
  const q = dialog({ title: 'Field', wide: true, ok: 'Insert', fields: [{ type: 'note', label: 'A field is text that works itself out and stays up to date.' }, { id: 'k', label: 'Field', type: 'select', value: 'DATE', options: all.map((x) => [x[0], `${x[3]}: ${x[1]}`]), live: pick }, more, pv], done: () => { const w = all.find((x) => x[0] === kind)[2]; if (/mark|seq|sum|style/.test(w || '') && !get()) return w === 'mark' ? 'Add a bookmark first (Insert, Bookmark).' : 'Fill in the box first.'; insertRuns([{ f: code(), t: O.fieldText(code(), getSel().start.p) || '' }]); O.refresh(); commit(); } }); pick(q.values());
}

/* ---------- building blocks ---------- */

export const putBlock = (part) => { const b = structuredClone(part), map = {}; for (const [i, o] of Object.entries(b.objs || {})) map[i] = addObject(o); const w = (x) => { if (x.k === 'table') x.rows.flat().forEach((c) => c.blocks.forEach(w)); else x.runs?.forEach((r) => { if (r.obj) r.obj = map[r.obj]; }); }; b.blocks.forEach(w); insertBlocks(b.blocks); };
export function saveBlock(forClip) {
  const b = fragment(); if (!b.length) return toast('Select the text to keep first.'); const q = S.settings.parts || {};
  dialog({ title: 'New building block', ok: 'Save', fields: [{ id: 'n', label: 'Name' }, { id: 'c', label: 'Group', value: 'Quick Parts', list: [...new Set(['Quick Parts', 'Tables', 'Text', ...Object.values(q).map((x) => x.cat).filter(Boolean)])] }, { id: 'd', label: 'Description', hint: 'Optional' }], done: ({ n, c, d }) => { n = n.trim(); if (!n) return 'Give it a name.'; if (q[n]) return 'That name is taken. Choose another, or delete the old one in the organizer first.'; S.settings.parts = { ...q, [n]: clean({ ...forClip(b), cat: c.trim() || 'Quick Parts', about: d.trim() || null }) }; saveSettings(); toast(`Saved “${n}”`); } });
}
export function organizer() {
  let now = null; const list = el('div', { className: 'bblist', role: 'listbox', 'aria-label': 'Building blocks' }), pv = el('div', { className: 'bbview paper' }), del = el('button', { type: 'button', textContent: 'Delete', onclick: () => { const q = { ...S.settings.parts }, was = now, kept = q[was]; delete q[was]; S.settings.parts = q; saveSettings(); now = null; draw(); toast(`Deleted “${was}”`, { label: 'Undo', run: () => { S.settings.parts = { ...S.settings.parts, [was]: kept }; saveSettings(); } }); } });
  const draw = () => {
    const q = S.settings.parts || {}, names = Object.keys(q).sort((a, b) => (q[a].cat || 'Quick Parts').localeCompare(q[b].cat || 'Quick Parts') || a.localeCompare(b)); if (!q[now]) now = names[0] || null; del.disabled = !now; let cat = '';
    list.replaceChildren(...(names.length ? names.flatMap((n) => { const c = q[n].cat || 'Quick Parts', b = el('button', { type: 'button', role: 'option', 'aria-selected': String(n === now), onclick: () => { now = n; draw(); } }, el('b', { textContent: n }), q[n].about ? el('small', { textContent: q[n].about }) : null); return c === cat ? [b] : [el('span', { textContent: (cat = c) }), b]; }) : [el('p', { className: 'note', textContent: 'Nothing saved yet. Select some text, then choose Save Selection to Quick Part Gallery.' })]));
    pv.replaceChildren(); if (now) { const had = D.doc.objs; try { D.doc.objs = { ...had, ...q[now].objs }; pv.append(renderBlocks(structuredClone(q[now].blocks))); } finally { D.doc.objs = had; } }
  };
  draw(); dialog({ title: 'Building Blocks Organizer', wide: true, ok: 'Insert', fields: [el('div', { className: 'bbgrid' }, list, pv), del], done: () => { if (!now) return 'Choose a building block first.'; if (E.locked) return 'Editing is off. Switch to Editing first.'; putBlock(S.settings.parts[now]); } });
}

/* ---------- a picture as a bullet ---------- */

export async function bulletPic(src) {
  const i = new Image(); i.src = src; try { await i.decode(); } catch { return toast('That picture could not be read. Try a PNG or JPEG.'); }
  const k = 64 / Math.max(i.naturalWidth, i.naturalHeight), c = el('canvas', { width: 64, height: 64 }), w = i.naturalWidth * k, h = i.naturalHeight * k; c.getContext('2d').drawImage(i, (64 - w) / 2, (64 - h) / 2, w, h);
  const pic = c.toDataURL('image/png'), d = J(getSel().start.p, 'p'), id = newList(), base = D.doc.lists?.[d.lid] || Array.from({ length: 9 }, (_, l) => ({ f: 'bullet', t: ['•', 'o', '▪'][l % 3] })), at = d.list ? d.lvl || 0 : 0;
  D.doc.lists = { ...D.doc.lists, [id]: base.map((x, l) => (l === at ? { f: 'bullet', t: '•', pic } : x)) };
  const mine = d.list ? O.bodyParas().filter((p) => J(p, 'p').lid === d.lid) : paras(); formatPara((x) => ({ list: 'bullet', lid: id, lvl: x.lvl || 0 }), mine.length ? mine : paras());
}
void styleOf; void FMT;
