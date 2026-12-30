// Dialogs for the finer settings: paragraphs, tab stops, pages, borders, tables, fonts and styles.
import { D, el, J, clean, styleOf, PT, renderP, renderBlocks, dressTable, setCols, getCols, dressCell } from './model.js';
import { E, look, format, formatPara, commit, getSel, setSel, plen, paras, newList, insertBlocks, insertRuns, pickCells } from './editor.js';
import { layout, restyle, sect, setPage, sections, secIndex, ART_BORDERS, artFrame } from './layout.js';
import { dialog, ask, toast, menu, pane, repaintPane, icon } from './ui.js';
import * as O from './ops.js';
import { TSTYLES } from './tables.js';
import * as ART from './art.js';

export const per = () => (E.metric !== false ? 28.3465 : 72), unit = () => (E.metric !== false ? 'cm' : 'in');
export const cm = (pt) => +(pt / per()).toFixed(2), pts = (c) => +(c * per()).toFixed(2);
const doc = () => D.doc, n = (id, label, v, o) => ({ id, label, type: 'number', value: v, ...o }), u = (t) => `${t}, ${unit()}`;
const sel = (id, label, value, options, o) => ({ id, label, type: 'select', value, options, ...o }), chk = (id, label, value) => ({ id, label, type: 'check', value });
export const LINES = [['single', 'Single'], ['double', 'Double'], ['dotted', 'Dotted'], ['dashed', 'Dashed'], ['thick', 'Thick'], ['wavy', 'Wavy']];
const pg = (patch, all) => { setPage(patch, all); commit(); layout(); };

export function paraDialog() {
  const l = look().p, rule = l.lp != null ? 'exact' : l.la != null ? 'least' : 'multi', hang = (l.fi || 0) < 0;
  const st = styleOf(getSel().start.p.dataset.s);
  const ink = el('p', { className: 'pvp' }), pv = el('div', { className: 'pvbox para', 'aria-hidden': 'true' }, el('p'), ink, el('p')); ink.textContent = 'The quick survey of the river took most of the morning, and the notes were written up before lunch while the measurements were still fresh in mind. '.repeat(2); for (const x of [pv.firstChild, pv.lastChild]) x.textContent = 'Other text around this paragraph stays as it is. '.repeat(3);
  dialog({ title: 'Paragraph', wide: true, cls: 'fixed', extra: { label: 'Tabs…', run: tabsDialog }, live: (v) => { const k = 0.55 * per(), s = ink.style; s.textAlign = v.align; s.marginLeft = `${(v.il || 0) * k}px`; s.marginRight = `${(v.ir || 0) * k}px`; s.textIndent = `${v.sp ? (v.fi || 0) * k * (v.sp === 'hang' ? -1 : 1) : 0}px`; if (v.sp === 'hang') s.marginLeft = `${((v.il || 0) + (v.fi || 0)) * k}px`; s.marginTop = `${(v.sb || 0) * 0.55}px`; s.marginBottom = `${(v.sa || 0) * 0.55}px`; s.lineHeight = v.rule === 'multi' ? String(Math.min(v.lh || 1, 6) * 1.2) : `${Math.max(5, (v.lh || 12) * 0.6)}px`; }, fields: [
    { tab: 'Indents and Spacing', fields: [
      { head: 'General' }, { row: [sel('align', 'Alignment', l.align || 'left', [['left', 'Left'], ['center', 'Centred'], ['right', 'Right'], ['justify', 'Justified']]), el('span')] },
      { head: 'Indentation' }, { row: [n('il', u('Before text'), cm((l.il || 0) + (hang ? l.fi : 0)), { min: -5, max: 40, step: 0.1 }), n('ir', u('After text'), cm(l.ir || 0), { min: -5, max: 40, step: 0.1 }), sel('sp', 'Special', hang ? 'hang' : l.fi ? 'first' : '', [['', 'None'], ['first', 'First line'], ['hang', 'Hanging']]), n('fi', u('By'), cm(Math.abs(l.fi || 0)), { min: 0, max: 30, step: 0.1 })] },
      { head: 'Spacing' }, { row: [n('sb', 'Before, pt', l.sb || 0, { min: 0, max: 400 }), n('sa', 'After, pt', l.sa || 0, { min: 0, max: 400 }), sel('rule', 'Line spacing', rule, [['multi', 'Multiple'], ['least', 'At least, pt'], ['exact', 'Exactly, pt']]), n('lh', 'At', rule === 'exact' ? l.lp : rule === 'least' ? l.la : l.lh || 1, { min: 0.1, max: 400 })] },
      chk('cs', 'Don’t add space between paragraphs of the same style', l.cs), { head: 'Preview' }, pv] },
    { tab: 'Line and Page Breaks', fields: [{ head: 'Pagination' }, chk('wc', 'Widow and orphan control', l.wc !== false), chk('kn', 'Keep with next', l.kn ?? st.kn ?? st.ol != null), chk('kl', 'Keep lines together', l.kl), chk('pb', 'Page break before', l.pb), { head: 'Formatting exceptions' }, chk('nl', 'Suppress line numbers', l.nl), chk('nh', 'Don’t hyphenate', l.nh)] }],
  done: (v) => { const fi = v.sp ? pts(v.fi || 0) * (v.sp === 'hang' ? -1 : 1) : 0, il = pts(v.il || 0) - (v.sp === 'hang' ? fi : 0); if (v.rule === 'multi' && v.lh > 20) return 'A multiple above 20 lines leaves the page empty. Choose “Exactly” to give points.';
    formatPara({ ...(v.align !== (l.align || 'left') ? { align: v.align } : {}), il: il || null, ir: pts(v.ir || 0) || null, fi: fi || null, sb: v.sb, sa: v.sa, lh: v.rule === 'multi' ? v.lh || 1 : null, la: v.rule === 'least' ? v.lh || 12 : null, lp: v.rule === 'exact' ? v.lh || 12 : null, pb: v.pb || null, kn: v.kn === (st.kn ?? st.ol != null) ? null : v.kn, kl: v.kl || null, wc: v.wc ? null : false, nl: v.nl || null, nh: v.nh || null, cs: v.cs || null }); } });
}
export function tabsDialog() {
  let list = [...(J(getSel().start.p, 'p').tabs || [])];
  const box = el('div', { className: 'chips', 'aria-live': 'polite' }), name = (t) => `${cm(t.p)} ${unit()} ${t.a || 'left'}${t.l ? `, ${{ dot: 'dots', dash: 'dashes', line: 'line' }[t.l]}` : ''}`;
  const draw = () => box.replaceChildren(...(list.length ? list.map((t) => el('button', { type: 'button', textContent: `${name(t)}  ×`, 'aria-label': `Remove the stop at ${name(t)}`, onclick: () => { list = list.filter((x) => x !== t); draw(); } })) : [el('span', { className: 'none', textContent: 'No tab stops yet.' })]));
  draw(); let q;
  const add = () => { const v = q.values(); if (v.p == null) return false; const p = pts(v.p); list = [...list.filter((x) => Math.abs(x.p - p) > 0.5), clean({ p, a: v.a === 'left' ? null : v.a, l: v.l || null })].sort((a, b) => a.p - b.p); draw(); return true; };
  q = dialog({ title: 'Tabs', ok: 'Save', fields: [{ row: [n('p', u('Position'), '', { min: 0, max: 55 }), sel('a', 'Alignment', 'left', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['decimal', 'Decimal']]), sel('l', 'Leader', '', [['', 'None'], ['dot', 'Dots'], ['dash', 'Dashes'], ['line', 'Line']])] }, el('div', { className: 'chips' }, el('button', { type: 'button', textContent: 'Set', onclick: () => add() || q.error('Type a position first.') }), el('button', { type: 'button', textContent: 'Clear all', onclick: () => { list = []; draw(); } })), box], done: () => { add(); formatPara({ tabs: list.length ? list : null }); } });
}
const SIDES = [['t', 'Top'], ['l', 'Left'], ['b', 'Bottom'], ['r', 'Right']];
export function paraBorderDialog() {
  const l = J(getSel().start.p, 'p'), s = l.bd || '', pic = el('div', { className: 'bpic', 'aria-hidden': 'true', textContent: (getSel().start.p.textContent.trim() || 'This is how the paragraph will look.').replace(/^(.{70}\S*)[^]+$/, '$1 …') });
  dialog({ title: 'Paragraph borders', live: (v) => { for (const [k, side] of SIDES) pic.style[`border${side}`] = v[k] ? `${Math.max(1, (v.bds === 'thick' ? 2 : 1) * (v.bdw || 0.75) * PT)}px ${{ single: 'solid', thick: 'solid', wavy: 'dashed' }[v.bds] || v.bds} ${v.bdc}` : '1px solid transparent'; }, fields: [{ type: 'edges', value: s, pic }, { row: [sel('bds', 'Style', l.bds || 'single', LINES), n('bdw', 'Width, pt', l.bdw || 0.75, { min: 0.25, max: 12 }), { id: 'bdc', label: 'Colour', type: 'color', value: l.bdc || '#1f2523' }] }], done: (v) => { const bd = ['t', 'l', 'b', 'r'].filter((k) => v[k]).join(''); formatPara({ bd: bd || null, bds: bd && v.bds !== 'single' ? v.bds : null, bdw: bd && v.bdw !== 0.75 ? v.bdw : null, bdc: bd ? v.bdc : null }); } });
}
export function pageDialog() {
  const p = sect().page, f = (id, label, v = p[id]) => n(id, u(label), cm(v || 0), { min: 0, max: 60 });
  const SIZES = [['A4', 595.3, 841.9], ['Letter', 612, 792], ['Legal', 612, 1008], ['A3', 841.9, 1190.6], ['A5', 419.5, 595.3], ['B5', 498.9, 708.7], ['Executive', 522, 756]], near = (a, b) => Math.abs(a - b) < 1.5, sizeNow = SIZES.find(([, w, h]) => (near(p.w, w) && near(p.h, h)) || (near(p.w, h) && near(p.h, w)))?.[0] || '';
  const pv = () => el('div', { className: 'pvbox page', 'aria-hidden': 'true' }, el('div', { className: 'pg' }, el('i'))), P = [pv(), pv(), pv()]; let D0 = null; const set = (k, x) => { const c = D0.querySelector(`#f-${k}`); c.value = cm(x); };
  const many = sections().length > 1, own = sel('to', 'Apply to', 'here', [['here', 'This section'], ['all', 'Whole document']]);
  dialog({ title: 'Page Setup', wide: true, cls: 'fixed', extra: { label: 'Line numbers…', run: lineDialog }, live: (v) => { const k = 118 / Math.max(v.w || 1, v.h || 1); for (const x of P) { const g = x.firstChild, s = g.firstChild.style; g.style.cssText = `width:${(v.w || 1) * k}px;height:${(v.h || 1) * k}px`; s.inset = `${(v.mt || 0) * k}px ${(v.mr || 0) * k}px ${(v.mb || 0) * k}px ${((v.ml || 0) + (v.gut || 0)) * k}px`; s.columns = v.cols || 1; } }, fields: [
    { tab: 'Margins', fields: [{ head: 'Margins' }, { row: [f('mt', 'Top'), f('mb', 'Bottom'), f('gut', 'Gutter')] }, { row: [f('ml', 'Left'), f('mr', 'Right'), el('span')] }, chk('mirror', 'Mirror margins on facing pages', p.mirror), sel('turn', 'Orientation', p.w > p.h ? 'l' : 'p', [['p', 'Portrait'], ['l', 'Landscape']], { live: (v) => { if ((v.w > v.h ? 'l' : 'p') !== v.turn) { set('w', pts(v.h)); set('h', pts(v.w)); } } }), { head: 'Preview' }, P[0]] },
    { tab: 'Paper', fields: [{ head: 'Paper size' }, sel('size', 'Size', sizeNow, [...SIZES.map(([k]) => [k, k]), ['', 'Custom size']], { live: (v) => { const s = SIZES.find((x) => x[0] === v.size); if (s) { const l = v.turn === 'l'; set('w', s[l ? 2 : 1]); set('h', s[l ? 1 : 2]); } } }), { row: [f('w', 'Width'), f('h', 'Height')] }, { head: 'Preview' }, P[1]] },
    { tab: 'Layout', fields: [...(many ? [{ head: 'Section' }, { row: [own, secIndex() ? sel('start', 'Section starts', p.start || '', [['', 'On a new page'], ['continuous', 'On the same page'], ['evenPage', 'On an even page'], ['oddPage', 'On an odd page']]) : el('span')] }] : []), { head: 'Headers and footers' }, { row: [f('hd', 'Header from edge', p.hd ?? p.mt / 2), f('fd', 'Footer from edge', p.fd ?? p.mb / 2)] }, { row: [chk('even', 'Different odd and even', doc().even), chk('first', 'Different first page', sect().first)] }, { head: 'Page' }, sel('va', 'Vertical alignment', p.va || '', [['', 'Top'], ['middle', 'Centre'], ['bottom', 'Bottom'], ['justify', 'Justified']])] },
    { tab: 'Columns', fields: [{ head: 'Columns' }, { row: [n('cols', 'Number of columns', p.cols, { min: 1, max: 6, step: 1 }), f('gap', 'Space between'), { id: 'colw', label: u('Widths, if not equal'), value: (p.colw || []).map(cm).join(', '), hint: '6, 10' }] }, chk('rule', 'Line between columns', p.rule), { head: 'Preview' }, P[2]] }],
  onopen: (d) => { D0 = d; },
  done: (v) => { const q = Object.fromEntries(['mt', 'mb', 'ml', 'mr', 'w', 'h', 'gap', 'gut'].map((k) => [k, pts(v[k] || 0)])); if (q.w < 72 || q.h < 72) return 'The paper must be at least 1 inch (2.6 cm) each way.'; if (q.w - q.ml - q.mr - q.gut < 36 || q.h - q.mt - q.mb < 36) return 'These margins leave no room for text.';
    const w = v.colw.split(/[,;\s]+/).filter(Boolean).map((x) => pts(parseFloat(x))), room = q.w - q.ml - q.mr - q.gut - q.gap * ((v.cols || 1) - 1); if (w.length && (w.length !== v.cols || w.some((x) => !(x > 10)))) return `Give ${v.cols} widths, or leave the box empty for equal columns.`; const k = room / w.reduce((a, b) => a + b, 0);
    doc().even = v.even; if (v.to === 'all') for (let i = 0; i < sections().length; i++) sect(i).first = v.first; else sect().first = v.first; if (v.start != null) setPage({ start: v.start || null }); pg({ ...q, hd: Math.abs(pts(v.hd) - q.mt / 2) < 0.5 ? null : pts(v.hd), fd: Math.abs(pts(v.fd) - q.mb / 2) < 0.5 ? null : pts(v.fd), va: v.va || null, mirror: v.mirror, cols: v.cols || 1, rule: v.rule, colw: w.map((x) => +(x * k).toFixed(1)) }, v.to === 'all'); } });
}
export function lineDialog() { const p = sect().page; dialog({ title: 'Line numbers', fields: [{ ...chk('lines', 'Number the lines', p.lines), note: 'Numbers stand in the left margin, beside each line of text.' }, { id: 'lrun', type: 'tiles', cols: 2, label: 'Counting', value: p.lrun || '', options: [['', 'Start again on each page', ART.numbered(false)], ['cont', 'Carry on through the document', ART.numbered(true)]] }, { row: [n('lstart', 'Start at', p.lstart || 1, { min: 1, max: 9999, step: 1 }), n('lstep', 'Show every … lines', p.lstep || 1, { min: 1, max: 100, step: 1 })] }], done: (v) => { pg({ lines: v.lines, lstart: v.lstart > 1 ? v.lstart : null, lstep: v.lstep > 1 ? v.lstep : null, lrun: v.lrun || null }); } }); }
export function pageBorderDialog() {
  const p = sect().page, s = p.bsides || 'tlbr', art = p.border?.startsWith('art:'), own = art && !ART_BORDERS.some((a) => `art:${a[0]}` === p.border); const size = (v) => { const i = document.getElementById('f-bw'), a = v.border.startsWith('art:'); if (a !== was && i) i.value = a ? 16 : 0.75; was = a; }; let was = art;
  const G = sect().page, sheet = el('div', { className: 'bpic sheet', 'aria-hidden': 'true' }), draw = (v) => { const sides = SIDES.filter(([k]) => v[k]).map(([k]) => k).join(''); sheet.replaceChildren(); sheet.style.position = 'relative'; if (!sides) return; if (v.border.startsWith('art:')) { const f = artFrame({ border: v.border, bw: v.bw || 16, bc: v.bc === '#1f2523' ? null : v.bc, bsides: sides }, { w: G.w * PT, h: G.w * PT * 1.34 }); f.style.cssText += `;position:absolute;inset:0;width:${G.w * PT}px;height:${G.w * PT * 1.34}px;zoom:${100 / (G.w * PT)}`; sheet.append(f); return; } const b = el('i', { style: 'position:absolute;inset:6px' }); for (const [k, side] of SIDES) if (v[k]) b.style[`border${side}`] = `${v.border === 'double' ? 3 : Math.max(1, Math.min(5, (v.border === 'thick' ? 2 : 1) * (v.bw || 0.75) * 0.9))}px ${{ thin: 'solid', thick: 'solid', wavy: 'dashed' }[v.border] || v.border} ${v.bc}`; sheet.append(b); };
  dialog({ title: 'Page borders', live: draw, extra: { label: 'No border', run: () => pg({ border: null, bc: null, bw: null, bsides: null }) }, fields: [{ row: [sel('border', 'Style', p.border || 'thin', [['thin', 'Single'], ['thick', 'Thick'], ['double', 'Double'], ['dashed', 'Dashed'], ['dotted', 'Dotted'], ['wavy', 'Wavy'], ...ART_BORDERS.map(([k, l]) => [`art:${k}`, `Art: ${l}`]), ...(own ? [[p.border, `Art: ${p.border.slice(4)}`]] : [])], { live: size }), n('bw', 'Width, pt', p.bw || (art ? 16 : 0.75), { min: 0.25, max: 31 }), { id: 'bc', label: 'Colour', type: 'color', value: p.bc || '#1f2523' }] }, { type: 'edges', value: s, pic: sheet }, { type: 'note', label: own ? 'This design came from Word. It is kept exactly, and shown here as squares.' : 'Word draws its own pictures for the art designs, so they look a little different there. They take 1 to 31 pt.' }],
    done: (v) => { const k = ['t', 'l', 'b', 'r'].filter((q) => v[q]).join(''), a = v.border.startsWith('art:'); if (!a && v.bw > 12) return 'A line border can be up to 12 pt wide.'; if (a && v.bw < 4) return 'An art border needs at least 4 pt.'; pg(k ? { border: v.border, bw: v.bw, bc: a && v.bc === '#1f2523' ? null : v.bc, bsides: k.length < 4 ? k : null } : { border: null }); } });
}
export function pageNoDialog() { const p = sect().page; dialog({ title: 'Page number format', fields: [{ id: 'nfmt', type: 'tiles', look: 'text', label: 'Number format', value: p.nfmt || 'decimal', options: [['decimal', '1, 2, 3'], ['decimalZero', '01, 02, 03'], ['lowerLetter', 'a, b, c'], ['upperLetter', 'A, B, C'], ['lowerRoman', 'i, ii, iii'], ['upperRoman', 'I, II, III']] }, n('nstart', 'First page is number', p.nstart ?? 1, { min: 0, max: 9999, step: 1 })], done: (v) => { pg({ nfmt: v.nfmt === 'decimal' ? null : v.nfmt, nstart: v.nstart === 1 || v.nstart == null ? null : v.nstart }); O.refresh(); } }); }

export function fontDialog(FONTS) {
  const l = look().run, un = l.u && l.u !== 'none' ? l.u : 'none';
  const pv = el('div', { className: 'pvbox font', 'aria-hidden': 'true' }, el('span', { textContent: (getSelection().toString().trim().split(/\n/)[0] || 'The quick brown fox').slice(0, 40) })), sty = l.b ? (l.i ? 'Bold Italic' : 'Bold') : l.i ? 'Italic' : 'Regular', FACE = (o) => `${/Bold/.test(o) ? 'font-weight:700;' : ''}${/Italic/.test(o) ? 'font-style:italic' : ''}`;
  const show = (v) => { const s = pv.firstChild.style, d = [v.u !== 'none' && 'underline', (v.s || v.ds) && 'line-through'].filter(Boolean).join(' '); s.cssText = `font-family:"${v.font.replace(/["\\]/g, '')}";font-size:${Math.min(v.size || 12, 72) * 1.333}px;${FACE(v.style)};color:${v.color};text-decoration:${d || 'none'} ${v.u !== 'none' ? v.u : 'solid'} ${v.uc};letter-spacing:${(v.sp || 0) * 1.333}px;font-variant-caps:${v.sc ? 'small-caps' : 'normal'};text-transform:${v.caps ? 'uppercase' : 'none'};opacity:${v.hide ? 0.4 : 1};font-kerning:${v.kern ? 'normal' : 'auto'}`; };
  dialog({ title: 'Font', wide: true, cls: 'fixed', live: show, fields: [
    { tab: 'Font', fields: [{ row: [{ id: 'font', label: 'Font', type: 'combo', value: l.font, options: FONTS, style: (o) => `font-family:"${o}"` }, { id: 'style', label: 'Font style', type: 'combo', fixed: true, value: sty, options: ['Regular', 'Italic', 'Bold', 'Bold Italic'], style: FACE }, { id: 'size', label: 'Size', type: 'combo', num: true, value: l.size, options: ['8', '9', '10', '11', '12', '14', '16', '18', '20', '22', '24', '26', '28', '36', '48', '72'] }] },
      { row: [{ id: 'color', label: 'Font color', type: 'color', value: l.color || '#1f2523' }, sel('u', 'Underline style', un, [['none', 'None'], ['solid', 'Single'], ['double', 'Double'], ['dotted', 'Dotted'], ['dashed', 'Dashed'], ['wavy', 'Wavy']]), { id: 'uc', label: 'Underline color', type: 'color', value: l.uc || l.color || '#1f2523' }] },
      { head: 'Effects' }, { row: [chk('s', 'Strikethrough', l.s), chk('sc', 'Small caps', l.sc)] }, { row: [chk('ds', 'Double strikethrough', l.ds), chk('caps', 'All caps', l.caps)] }, chk('hide', 'Hidden', l.hide)] },
    { tab: 'Advanced', fields: [{ head: 'Character spacing' }, { row: [n('sp', 'Letter spacing, pt', l.sp || 0, { min: -20, max: 100, step: 0.1 }), el('span')] }, chk('kern', 'Kerning', l.kern != null && l.kern > 0), { head: 'OpenType features' }, { row: [sel('lig', 'Ligatures', l.lig || '', [['', 'Font’s own'], ['none', 'None'], ['standard', 'Standard'], ['all', 'All']]), el('span')] }] }],
  onopen: (d) => d.querySelector('.dpages').after(el('div', { className: 'pvdock' }, el('h3', { className: 'dhead', textContent: 'Preview' }), pv)),
  done: (v) => { const c0 = l.color || '#1f2523'; if (v.size != null && v.size > 1638) return 'The largest size is 1638 pt.'; v.b = /Bold/.test(v.style); v.i = /Italic/.test(v.style); format({ font: v.font.trim() || l.font, size: v.size || l.size, ...(v.color !== c0 ? { color: v.color } : {}), ...(v.u !== un ? { u: v.u === 'none' ? null : v.u } : {}), uc: v.u !== 'none' && v.uc !== v.color && v.uc !== c0 ? v.uc : null, b: v.b, i: v.i, s: v.s || null, ds: v.ds || null, sc: v.sc || null, caps: v.caps || null, hide: v.hide || null, sp: v.sp || null, kern: v.kern ? l.kern || 1 : null, lig: v.lig || null }); } });
}

/* ---------- styles ---------- */

export const setStyles = (l) => { D.doc.styles = l; restyle(); commit(); };
export function styleDialog(id, FONTS, then) {
  const s = styleOf(id) || styleOf('Normal'), others = doc().styles.filter((x) => !x.ch && x.id !== s.id).map((x) => [x.id, x.name]);
  dialog({ title: `Modify ${s.name}`, ok: 'Save style', wide: true, fields: [{ id: 'name', label: 'Name', value: s.name }, { row: [{ id: 'font', label: 'Font', value: s.font, list: FONTS }, n('size', 'Size', s.size, { min: 1, max: 400 }), { id: 'color', label: 'Colour', type: 'color', value: s.color || '#1f2523' }] },
    s.ch ? null : { row: [sel('align', 'Alignment', s.align || 'left', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['justify', 'Justify']]), sel('based', 'Based on', s.based || '', [['', 'Normal'], ...others.filter((x) => x[0] !== 'Normal')]), sel('next', 'Style for the next paragraph', s.next || '', [['', 'Automatic'], ...others, [s.id, s.name]])] },
    s.ch ? null : { row: [n('sb', 'Space before', s.sb, { min: 0 }), n('sa', 'Space after', s.sa, { min: 0 }), n('lh', 'Line spacing', s.lh, { min: 0.5, max: 10 })] }, { row: [chk('b', 'Bold', s.b), chk('i', 'Italic', s.i), chk('caps', 'All caps', s.caps), s.ch ? null : chk('kn', 'Keep with next', s.kn ?? s.ol != null)].filter(Boolean) }],
  done: (v) => { const name = v.name.trim(); if (!name) return 'Give the style a name.'; if (doc().styles.some((x) => x.id !== s.id && x.name === name)) return 'Another style already has that name.'; const { kn, ...r } = v; setStyles(doc().styles.map((x) => (x.id === s.id ? clean({ ...x, ...r, name, based: v.based || null, next: v.next || null, color: v.color === '#1f2523' && !s.color ? null : v.color, ...(kn == null ? {} : { kn: kn === (x.ol != null) ? null : kn }) }) : x))); then?.(); } });
}
export async function dropStyle(id) {
  const s = styleOf(id); if (id === 'Normal') return toast('Normal is the base of every style, so it stays.');
  if (!(await ask(`Delete ${s.name}?`, 'Text in this style goes back to Normal.', [[null, 'Cancel'], ['y', 'Delete style', 'fill']]))) return;
  const { dressP, dress } = await import('./model.js');
  for (const p of E.body.querySelectorAll('p')) if (J(p, 'p').style === id) dressP(p, { ...J(p, 'p'), style: null });
  for (const r of E.body.querySelectorAll('span[data-r]')) if (J(r, 'r').st === id) dress(r, { ...J(r, 'r'), st: null });
  setStyles(doc().styles.filter((x) => x.id !== id).map((x) => clean({ ...x, based: x.based === id ? null : x.based, next: x.next === id ? null : x.next })));
}
export const useStyle = (s) => { if (s.ch) { if (getSel().empty) return toast('Select some text first.'); format({ st: look().run.st === s.id ? null : s.id }); } else formatPara({ style: s.id === 'Normal' ? null : s.id }); };
export function stylesPane(FONTS, run) {
  pane('styles', 'Styles', (b) => {
    const now = getSel().start.p.dataset.s, cs = look().run.st;
    b.replaceChildren(el('div', { className: 'chips' }, el('button', { textContent: 'New style', onclick: () => run('stylenew') }), el('button', { textContent: 'Clear formatting', onclick: () => run('clear') })), ...doc().styles.map((s) => { const more = el('button', { className: 'caret', 'aria-label': `Options for ${s.name}`, onclick: () => menu(more, [{ label: 'Modify', run: () => styleDialog(s.id, FONTS, () => repaintPane('styles')) }, { label: 'Select all in this style', run: () => run('similar') , dis: s.id !== now }, { label: 'Delete', dis: s.id === 'Normal', run: () => dropStyle(s.id).then(() => repaintPane('styles')) }]) });
      return el('div', { className: 'srow' }, el('button', { 'aria-pressed': String(s.ch ? s.id === cs : s.id === now), onclick: () => { useStyle(s); repaintPane('styles'); }, textContent: s.name, style: `${s.b ? 'font-weight:700;' : ''}${s.i ? 'font-style:italic;' : ''}${s.color ? `color:light-dark(${s.color}, color-mix(in oklab, ${s.color} 30%, #fff));` : ''}` }), el('small', { textContent: s.ch ? 'a' : '¶', title: s.ch ? 'Character style' : 'Paragraph style' }), more); }));
  });
}

/* ---------- lists ---------- */

const FORMS = [['decimal', '1, 2, 3'], ['decimalZero', '01, 02, 03'], ['lowerLetter', 'a, b, c'], ['upperLetter', 'A, B, C'], ['lowerRoman', 'i, ii, iii'], ['upperRoman', 'I, II, III'], ['ordinal', '1st, 2nd, 3rd'], ['bullet', 'Symbol']];
/** Every paragraph of the list the caret is in. */
const members = () => { const d = J(getSel().start.p, 'p'); return d.list ? O.bodyParas().filter((p) => J(p, 'p').lid === d.lid) : null; };
export function listDialog() {
  const cur = J(getSel().start.p, 'p'), ps = members() || paras(), have = doc().lists[cur.lid];
  const ex = (l) => have?.[l] || { f: ['decimal', 'lowerLetter', 'lowerRoman'][l % 3], t: `%${l + 1}.` };
  dialog({ title: 'Define list', wide: true, ok: 'Apply', fields: [{ type: 'note', label: 'In the text box, %1 stands for the number of the first level, %2 for the second. For a symbol, type or paste the symbol itself.' }, ...[0, 1, 2, 3].map((l) => ({ row: [sel(`f${l}`, `Level ${l + 1}`, ex(l).f, FORMS), { id: `t${l}`, label: 'Text', value: ex(l).t }, n(`s${l}`, 'Start at', ex(l).s ?? 1, { min: 0, max: 9999, step: 1 })] }))],
    done: (v) => { for (let l = 0; l < 4; l++) if (!v[`t${l}`].trim()) return `Level ${l + 1} needs some text, such as %${l + 1}.`; const id = cur.list ? cur.lid : newList(), def = Array.from({ length: 9 }, (_, i) => { const l = i % 4, f = v[`f${l}`]; return clean({ f, t: f === 'bullet' ? v[`t${l}`].trim() : i < 4 ? v[`t${l}`] : `%${i + 1}.`, s: v[`s${l}`] !== 1 && i < 4 ? v[`s${l}`] : null }); }); doc().lists = { ...doc().lists, [id]: def }; formatPara((d) => ({ list: v.f0 === 'bullet' ? 'bullet' : 'decimal', lid: id, lvl: d.lvl || 0 }), ps); } });
}
export function listValue() {
  const p = getSel().start.p, d = J(p, 'p'); if (!d.list) return toast('Click in a numbered list first.');
  dialog({ title: 'Set numbering value', fields: [{ id: 'how', type: 'tiles', cols: 2, label: 'This list', value: 'new', options: [['new', 'Start a new list here', ART.lists(false)], ['on', 'Continue from the list above', ART.lists(true)]], live: (v) => { document.getElementById('f-v').disabled = v.how === 'on'; } }, n('v', 'Start at', 1, { min: 0, max: 9999, step: 1 })], done: ({ how, v }) => {
    const all = O.bodyParas(), i = all.indexOf(p), rest = all.slice(i).filter((q) => J(q, 'p').lid === d.lid);
    if (how === 'on') { const prev = all.slice(0, i).reverse().find((q) => J(q, 'p').list && J(q, 'p').lid !== d.lid); if (!prev) return 'There is no earlier list to continue.'; const x = J(prev, 'p'); return void formatPara({ lid: x.lid, list: x.list }, rest); }
    const id = newList(), l = d.lvl || 0, F = { decimal: ['decimal', '%n.'], paren: ['decimal', '%n)'], lower: ['lowerLetter', '%n.'], upper: ['upperLetter', '%n.'], roman: ['upperRoman', '%n.'] }[d.list] || ['decimal', '%n.'], base = doc().lists[d.lid] || (d.list === 'multi' ? Array.from({ length: 9 }, (_, k) => ({ f: 'decimal', t: `${Array.from({ length: k + 1 }, (_, j) => `%${j + 1}`).join('.')}.` })) : Array.from({ length: 9 }, (_, k) => ({ f: k ? ['decimal', 'lowerLetter', 'lowerRoman'][k % 3] : F[0], t: (k ? '%n.' : F[1]).replace('n', k + 1) })));
    if (v !== 1) doc().lists = { ...doc().lists, [id]: base.map((q, k) => (k === l ? { ...q, s: v ?? 1 } : q)) }; else if (doc().lists[d.lid]) doc().lists = { ...doc().lists, [id]: base.map((q, k) => (k === l ? clean({ ...q, s: null }) : q)) };
    formatPara({ lid: id }, rest);
  } });
}

/* ---------- tables ---------- */

export function tableStyle(s) {
  const t = O.tableNow(); if (!t) return;
  if (!s) { const { ts, bands, total, firstcol, ...d } = J(t, 't'); dressTable(t, { ...d, border: 'grid' }); return commit(); }
  if (!doc().tstyles.some((x) => x.id === s.id)) { doc().tstyles = [...doc().tstyles, s]; restyle(); }
  const d = J(t, 't'); dressTable(t, { ...d, ts: s.id, border: s.border, color: s.color || null, lw: null, bands: d.ts ? d.bands : !!s.bf, header: d.ts ? d.header : true, firstcol: d.ts ? d.firstcol : false }); commit();
}
const SIDE = { t: 'top', r: 'right', b: 'bottom', l: 'left' };
/** which: any of t r b l (outside of the chosen block), h v (lines inside it); '' removes them all. */
export function cellBorders(which, line) {
  const t = O.tableNow(); if (!t) return; const ch = O.chosen(t), b = O.cellBox(t, ch[0], ch[ch.length - 1]), keep = E.cells, none = { s: 'none' };
  const spot = (c) => { for (let y = b.y0; y < b.y1; y++) { const x = b.g[y].indexOf(c); if (x >= 0) return [y, x]; } return [b.y0, b.x0]; };
  const set = (c, k, e) => { const d = J(c, 'c'), bd = { ...(d.bd || {}) }; bd[k] = e; dressCell(c, { ...d, bd, cs: c.colSpan, rs: c.rowSpan }); };
  for (const c of b.cells) { const [y, x] = spot(c), edge = { t: y === b.y0, l: x === b.x0, b: y + c.rowSpan >= b.y1, r: x + c.colSpan >= b.x1 };
    for (const k of 'trbl') { const inner = k === 't' || k === 'b' ? 'h' : 'v', on = which.includes(edge[k] ? k : inner); if (on || which === '') { set(c, k, on ? line : none);
      const [ny, nx, nk] = { t: [y - 1, x, 'b'], b: [y + c.rowSpan, x, 't'], l: [y, x - 1, 'r'], r: [y, x + c.colSpan, 'l'] }[k], o = b.g[ny]?.[nx]; if (o && !b.cells.includes(o)) set(o, nk, on ? line : none); } } }
  E.cells = keep; commit(); void SIDE;
}
export function borderDialog(pen) { dialog({ title: 'Borders for the chosen cells', fields: [{ id: 'w', type: 'tiles', cols: 4, label: 'Apply to', value: 'trblhv', options: [['trblhv', 'All lines'], ['trbl', 'Outside'], ['hv', 'Inside'], ['', 'No border'], ['t', 'Top'], ['b', 'Bottom'], ['l', 'Left'], ['r', 'Right']].map(([k, l]) => [k, l, ART.cells(k)]) }, { row: [sel('s', 'Style', pen.s, LINES), n('p', 'Width, pt', pen.w, { min: 0.25, max: 12 }), { id: 'c', label: 'Colour', type: 'color', value: pen.c }] }], done: (v) => { Object.assign(pen, { s: v.s, w: v.p || 0.5, c: v.c }); cellBorders(v.w, { ...pen }); } }); }
export function tableProps() {
  const t = O.tableNow(); if (!t) return; const d = J(t, 't'), c = O.cellNow(), cd = J(c, 'c'), tr = c.parentNode, h = +tr.dataset.h || 0, cols = getCols(t), g = O.gridOf(t), x = Math.max(0, g[tr.rowIndex].indexOf(c)), pad = d.pad?.length === 4 ? d.pad : [0, 5.4, 0, 5.4], W = cols.reduce((a, b) => a + b, 0);
  dialog({ title: 'Table properties', wide: true, ok: 'Save', fields: [{ row: [n('w', u('Table width'), cm(W), { min: 0.5, max: 60 }), sel('align', 'Alignment', d.align || 'left', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]), n('il', u('Indent from left'), cm(d.il || 0), { min: -10, max: 30 })] },
    { row: [n('h', u('Row height'), h ? cm(Math.abs(h)) : '', { min: 0, max: 50 }), sel('hr', 'Row height is', h < 0 ? 'exact' : 'least', [['least', 'At least'], ['exact', 'Exactly']]), n('cw', u('Column width'), cm(cols[x]), { min: 0.3, max: 60 })] },
    { row: [n('pt', u('Cell margin, top'), cm(pad[0]), { min: 0, max: 5 }), n('pr', u('Right'), cm(pad[1]), { min: 0, max: 5 }), n('pb', u('Bottom'), cm(pad[2]), { min: 0, max: 5 }), n('pl', u('Left'), cm(pad[3]), { min: 0, max: 5 })] },
    { row: [sel('va', 'Text in chosen cells', cd.va || '', [['', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']]), sel('dir', 'Text direction', cd.dir || '', [['', 'Across'], ['tb', 'Down'], ['bt', 'Up']])] }, chk('header', 'Repeat the first row on every page', d.header), { id: 'alt', label: 'Description for screen readers', value: d.alt }],
  done: (v) => { const p = [v.pt, v.pr, v.pb, v.pl].map((q) => pts(q || 0)), same = p.every((q, i) => Math.abs(q - [0, 5.4, 0, 5.4][i]) < 0.2);
    O.chosen(t).forEach((k) => { O.setRow(k.parentNode, pts(v.h || 0)); if (v.h && v.hr === 'exact') k.parentNode.dataset.h = -pts(v.h); dressCell(k, { ...J(k, 'c'), va: v.va || null, dir: v.dir || null, cs: k.colSpan, rs: k.rowSpan }); });
    cols[x] = pts(v.cw || cm(cols[x])); const now = cols.reduce((a, b) => a + b, 0), k = v.w && Math.abs(pts(v.w) - W) > 0.5 ? pts(v.w) / now : 1; setCols(t, cols.map((q) => +(q * k).toFixed(2)));
    dressTable(t, { ...d, align: v.align, il: pts(v.il || 0) || null, header: v.header, alt: v.alt.trim() || null, pad: same ? null : p }); commit(); } });
}
export function formulaDialog() {
  if (!O.cellNow()) return toast(IN_TABLE);
  const c = O.cellNow(), g = O.gridOf(O.tableNow()), y = c.parentNode.rowIndex, x = g[y].indexOf(c), num = (q) => q && /\d/.test(q.textContent);
  dialog({ title: 'Formula', ok: 'Insert', fields: [{ id: 'f', label: 'Formula', value: num(g[y - 1]?.[x]) ? '=SUM(ABOVE)' : num(g[y][x - 1]) ? '=SUM(LEFT)' : '=', help: 'SUM, AVERAGE, COUNT, MAX, MIN, PRODUCT, ROUND, with ABOVE, LEFT or cells such as A1:B4.' }, sel('n', 'Number format', '', [['', 'As it is'], ['#,##0', '1,234'], ['#,##0.00', '1,234.50'], ['0%', '12%'], ['0.00%', '12.50%']])],
    done: ({ f, n: pic }) => { f = f.trim(); if (!f.startsWith('=')) f = `=${f}`; const src = `${f}${pic ? ` \\# "${pic}"` : ''}`, r = O.calc(src, c); if (/^!/.test(r)) return `${r.slice(1)}. Check the brackets and cell names.`; insertRuns([{ f: src, t: r }]); commit(); } });
}
export const splitDialog = () => { const c = O.cellNow(); if (!c) return toast(IN_TABLE); dialog({ title: 'Split cells', ok: 'Split', fields: [{ row: [n('c', 'Columns', Math.max(2, c.colSpan), { min: 1, max: 30, step: 1 }), n('r', 'Rows', c.rowSpan, { min: 1, max: 60, step: 1 })] }], done: (v) => { if ((v.r || 1) * (v.c || 1) < 2) return 'Choose at least two columns or two rows.'; O.splitCell(v.r || 1, v.c || 1); } }); };
const SEP = [['\t', 'Tabs'], [',', 'Commas'], [';', 'Semicolons'], ['|', 'Vertical bars']];
export const toTableDialog = () => dialog({ title: 'Text to table', ok: 'Make table', fields: [{ id: 's', type: 'tiles', cols: 4, label: 'Text is separated by', value: '\t', options: SEP.map(([v, l]) => [v, l, ART.parts(v)]) }], done: ({ s }) => O.toTable(s) });
export const toTextDialog = () => dialog({ title: 'Table to text', ok: 'Convert', fields: [{ id: 's', type: 'tiles', cols: 4, label: 'Separate the cells with', value: '\t', options: SEP.map(([v, l]) => [v, l, ART.parts(v)]) }], done: ({ s }) => { O.toText(s); } });
const IN_TABLE = 'Click inside a table first.';
export const sizeDialog = () => { if (!O.cellNow()) return toast(IN_TABLE); const t = O.tableNow(), c = O.cellNow(), h = +c.parentNode.dataset.h || 0; dialog({ title: 'Row height', fields: [{ row: [n('h', u('Height'), h ? cm(Math.abs(h)) : '', { min: 0, max: 50 }), sel('r', 'Row height is', h < 0 ? 'exact' : 'least', [['least', 'At least'], ['exact', 'Exactly']])] }], done: (v) => { new Set(O.chosen(t).map((k) => k.parentNode)).forEach((tr) => { O.setRow(tr, pts(v.h || 0)); if (v.h && v.r === 'exact') tr.dataset.h = -pts(v.h); }); commit(); } }); };
const cell = (t, o = {}) => ({ blocks: [{ k: 'p', sa: 0, ...o, runs: t ? [{ t }] : [] }] });
export function quickTables() {
  const today = new Date(), y = today.getFullYear(), m = today.getMonth(), lead = (new Date(y, m, 1).getDay() + 6) % 7, days = new Date(y, m + 1, 0).getDate(), slots = [...Array(lead).fill(''), ...Array.from({ length: days }, (_, i) => String(i + 1))]; while (slots.length % 7) slots.push('');
  const loc = doc().lang, wk = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, i + 1).toLocaleDateString(loc, { weekday: 'short' })), rows = [wk]; for (let i = 0; i < slots.length; i += 7) rows.push(slots.slice(i, i + 7));
  const W = 451, mk = (r, st, o = {}) => ({ k: 'table', border: st.border, color: st.color, ts: st.id, header: true, bands: !!st.bf, cols: Array(r[0].length).fill(W / r[0].length), rows: r.map((l) => l.map((t) => cell(t, o))) }), S = (id) => TSTYLES.find((x) => x.id === id);
  return [[`Calendar, ${today.toLocaleDateString(loc, { month: 'long', year: 'numeric' })}`, S('GridTable4Blue'), (s) => mk(rows, s, { align: 'center' })], ['Price list', S('ListTable3Green'), (s) => mk([['Item', 'Quantity', 'Price', 'Total'], ['First item', '2', '10.00', '20.00'], ['Second item', '1', '15.00', '15.00'], ['Total', '', '', '35.00']], s)], ['Timetable', S('GridTable1LightOrange'), (s) => mk([['Time', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'], ...['9:00', '10:00', '11:00', '12:00'].map((t) => [t, '', '', '', '', ''])], s)], ['Comparison', S('PlainTable2'), (s) => mk([['', 'Option A', 'Option B'], ['Cost', '', ''], ['Time', '', ''], ['Risk', '', '']], s)]]
    .map(([label, s, f]) => ({ label, st: s, run: () => { if (!doc().tstyles.some((x) => x.id === s.id)) { doc().tstyles = [...doc().tstyles, s]; restyle(); } insertBlocks([f(s)]); } }));
}
void icon; void setSel; void plen; void PT; void renderP; void renderBlocks; void pickCells;
