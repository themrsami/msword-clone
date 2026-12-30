// Opening, saving, exporting, recovery and the start screen.
import * as FP from './fileplus.js';
import { choose } from './picker.js';
import { D, el, renderBlocks, renumber, textOf, dressP, useFonts, ready } from './model.js';
import { E, on, resetHistory, isDirty, markSaved, getSel, setSel, plen, commit, settleTyping } from './editor.js';
import { V, layout, pageOf, restyle, closeMargin, printMode, schedule, tabStops, countWords } from './layout.js';
import { rasterise, forWord } from './objects.js';
import * as O from './ops.js';
import { blank, TEMPLATES, makeStyles } from './templates.js';
import { ask, dialog, toast, fail, icon, pane } from './ui.js';

const T = window.__TAURI__;
const invoke = (c, a) => T.core.invoke(c, a);
/** Half of an emoji cannot be written to a file, and one would stop the whole document from saving. */
const sound = (o) => { for (const k in o) { const v = o[k]; if (typeof v === 'string') { if (!v.isWellFormed()) o[k] = v.toWellFormed(); } else if (v && typeof v === 'object') sound(v); } return o; };
export const call = (c, a) => (c === 'pick' ? choose(a, invoke) : invoke(c, /^(save_|keep_)/.test(c) && a ? sound(a) : a));
const $ = (id) => document.getElementById(id);
export const S = { path: null, pass: null, lost: [], untitled: 'Document1', settings: {}, autosave: false };
export const nameOf = (p) => p?.split(/[\\/]/).pop() || S.untitled;

export function title() {
  const n = nameOf(S.path).replace(/\.(docx|docm|dotx|doc|rtf|odt)$/i, ''), dirty = isDirty(), label = D.doc?.meta.label;
  T.window.getCurrentWindow().setTitle(`${n}${label ? ` (${label})` : ''} – Modulus Writer`).catch(() => {});
  $('fname').textContent = `${n}  -  Modulus Writer`;
  $('st-save').textContent = !D.doc ? '' : dirty ? 'Unsaved changes' : S.path ? 'Saved' : '';
}

export function show(doc, path = null, lost = [], pass = null) {
  S.view = null;
  useFonts(doc.fonts).then((fresh) => { if (fresh && D.doc?.fonts?.length) restyle(); });
  const base = blank();
  D.doc = { ...base, ...doc, meta: { ...base.meta, ...doc.meta }, page: { ...base.page, ...doc.page }, extra: doc.extra && typeof doc.extra === 'object' ? doc.extra : {} };
  if (!D.doc.styles.length) D.doc.styles = makeStyles();
  // Give files from elsewhere the styles they don't define, matched to their own body text.
  const nm = D.doc.styles.find((s) => s.id === 'Normal') || { font: 'Calibri', size: 11 };
  for (const s of makeStyles({ head: nm.font || 'Calibri', body: nm.font || 'Calibri', ink: '#1f2523', soft: '#56605b' })) if (!D.doc.styles.some((x) => x.id === s.id)) D.doc.styles.push(s);
  S.path = path; S.lost = lost; S.pass = pass; S.passNew = false;
  document.querySelectorAll('#toasts .bad').forEach((t) => t.remove());
  closeMarginQuiet();
  O.M.on = false; O.M.at = 0;
  $('app').hidden = false; $('home').hidden = true;
  $('docstyles').textContent = '';
  E.body.replaceChildren(renderBlocks(D.doc.blocks));
  if (E.body.lastElementChild?.nodeName !== 'P') E.body.append(dressP(el('p'), {}), '');
  renumber(E.body);
  D.doc.blocks = [];
  O.syncNotes();
  E.fresh = true; restyle(); E.fresh = false; const moved = O.refresh();
  pane(null);
  E.locked = false;
  $('desk').scrollTop = 0;
  const p = E.body.querySelector('p'); setSel({ p, o: 0 });
  resetHistory(); title(); shown.forEach((f) => f());
  if (moved) tabStops();
  if (document.fonts.status !== 'loaded') document.fonts.ready.then(() => schedule(50));
  if (lost.length) toast(`This file has parts Modulus Writer can’t keep: ${lost.join(', ')}. Your original stays as it is unless you replace it.`, null, true);
}
const shown = []; export const onShow = (f) => shown.push(f);
function closeMarginQuiet() { if (E.root !== E.body) { E.root = E.body; $('stack').classList.remove('margins'); } }

async function busyless() { settleTyping(); if (E.root !== E.body) closeMargin(); }
/** The same document as another window has it, with the caret left where it was. */
export function adopt(doc, path, clean) {
  const all = () => [...E.body.querySelectorAll('p')], s = getSel(), was = all(), [a, b] = [s.a, s.f].map((x) => [Math.max(0, was.indexOf(x.p)), x.o]);
  closeMarginQuiet();
  D.doc = { ...doc, blocks: [] }; E.body.replaceChildren(renderBlocks(doc.blocks)); if (E.body.lastElementChild?.nodeName !== 'P') E.body.append(dressP(el('p'), {}));
  renumber(E.body); O.syncNotes(); restyle(); O.refresh();
  const now = all(), at = ([i, o]) => { const p = now[Math.min(i, now.length - 1)]; return { p, o: Math.min(o, plen(p)) }; };
  setSel(at(a), at(b), false); commit(); if (clean) markSaved(); S.path = path; title();
}
export async function pack() {
  await busyless();
  const d = O.readDoc(), objs = {};
  for (const [k, o] of Object.entries(d.objs)) objs[k] = { ...forWord(o), src: await rasterise(o) };
  return { ...d, objs };
}
const SAVES = /\.(docx|docm|dotx|doc|rtf|odt)$/i;
export async function save(as = false, quiet = false, kind = null) {
  if (!D.doc) return false;
  try {
    let path = S.path;
    if (path && !SAVES.test(path)) { as = true; path = path.replace(/\.\w+$/, '.docx'); }
    const ext0 = path?.match(SAVES)?.[1].toLowerCase();
    if (kind) { as = true; path = `${(path || guess()).replace(SAVES, '')}.${kind}`; }
    if (path && !as && S.lost.length) {
      if (quiet) return false;
      const a = await ask(`Replace ${nameOf(path)}?`, `Saving over it will remove: ${S.lost.join(', ')}. A copy keeps your original whole.`, [[null, 'Cancel'], ['replace', 'Replace original'], ['copy', 'Save a copy', 'fill']]);
      if (!a) return false;
      if (a === 'copy') { as = true; path = path.replace(SAVES, ' (Modulus Writer).$1'); }
    }
    const ext = kind || ext0 || 'docx', gone = FP.wontKeep(ext);
    if (gone.length && (quiet || S.warned !== path)) {
      if (quiet) return false;
      const a = await ask('Some things won’t be kept', `This kind of file can’t hold ${gone.join(', ')}. Save as a Word document to keep everything.`, [[null, 'Cancel'], ['go', 'Save anyway'], ['docx', 'Save as Word document', 'fill']]);
      if (!a) return false;
      if (a === 'docx') return save(true, false, 'docx');
    }
    if (as || !path) {
      path = await call('pick', { kind: ext, save: true, name: path || `${guess()}.${ext}`, small: !as }); if (!path) return false;
      const e2 = path.match(SAVES)?.[1].toLowerCase(), less = e2 !== ext ? FP.wontKeep(e2) : [];
      if (less.length && (await ask('Some things won’t be kept', `This kind of file can’t hold ${less.join(', ')}.`, [[null, 'Cancel'], ['go', 'Save anyway', 'fill']])) !== 'go') return false;
    }
    const doc = await pack();
    markSaved();
    try { await call('save_doc', { path, doc, password: S.pass }); } catch (e) { S.failed = true; throw e; }
    S.failed = false; S.path = path; S.lost = []; S.passNew = false; S.warned = path;
    // One version every few minutes while autosave runs, and one for each save by hand. Locked files are left out: a copy would not be locked.
    if (!S.pass && (!quiet || Date.now() - (S.kept || 0) > 6e5)) { S.kept = Date.now(); call('keep_version', { path, at: S.kept, doc }).catch(() => {}); }
    call('keep_recovery', { value: null });
    title(); return true;
  } catch (e) { fail(e); $('st-save').textContent = 'Not saved'; return false; }
}
const guess = () => (D.doc.meta.title || O.headings()[0]?.text || O.bodyParas().find((p) => p.textContent.trim())?.textContent || S.untitled).replace(/[\\/:*?"<>|\n]/g, ' ').trim().slice(0, 60) || S.untitled;

/** True when it is fine to leave the current document. */
export async function safe() {
  if (!D.doc || $('app').hidden || !(isDirty() || S.failed)) return true;
  const a = await ask(`Save changes to ${nameOf(S.path)}?`, 'They will be lost if you don’t.', [[null, 'Keep editing'], ['no', 'Don’t save'], ['yes', 'Save', 'fill']]);
  if (a === 'yes') return save();
  if (a === 'no') call('keep_recovery', { value: null });
  return a === 'no';
}
export async function openPath(path) {
  let password = null, wrong = null;
  for (;;) {
    let note = null; const wait = setTimeout(() => { note = toast(`Opening ${nameOf(path)}. A long document takes a while.`, null, true); }, 600);
    try {
      const r = await call('open_doc', { path, password }), b = blank();
      const tpl = /\.dotx$|\.dotm$|\.ott$/i.test(path);
      await useFonts(r.doc.fonts); await ready(r.doc); clearTimeout(wait);
      show(r.doc.styles.length ? r.doc : { ...b, ...r.doc, styles: b.styles, lang: r.doc.lang || b.lang }, tpl ? null : r.path, tpl ? [] : r.lost, tpl ? null : password);
      if (tpl) toast('A new document from this template. The template itself stays as it is.');
      return true;
    } catch (e) {
      const t = String(e?.message || e);
      if (t !== 'NEEDS PASSWORD' && !(password && /password/i.test(t))) { fail(e); return false; }
      wrong = password ? t : null;
      clearTimeout(wait); note?.remove(); password = await FP.askPassword(nameOf(path), wrong); if (!password) return false;
    } finally { clearTimeout(wait); note?.remove(); }
  }
}
async function openVersion(at) { if (!(await safe())) return; try { const r = await call('open_version', { path: S.path, at }), n = nameOf(S.path); show(r.doc, null, []); S.failed = true; toast(`An earlier version of ${n}. Save it to keep it; the current file is unchanged.`, null, true); title(); } catch (e) { fail(e); } }
export async function openFile() { const p = await call('pick', { kind: 'open', save: false }).catch(fail); if (p && (await safe())) await openPath(p); }
export async function fresh(make = blank) { if (await safe()) { const d = make(); d.meta.author = E.author; show(d); } }

export async function exportPdf(path) {
  const p = path || (await call('pick', { kind: 'pdf', save: true, name: `${S.path ? S.path.replace(/\.\w+$/, '') : guess()}.pdf` }).catch(fail)); if (!p) return;
  $('st-save').textContent = 'Making the PDF';
  try { await busyless(); const wait = () => new Promise((r) => setTimeout(r, 60)), pages = printMode(true), runs = V.runs; await wait();
    if (V.mixed) { for (const [part, r] of runs.entries()) { printMode(true, part); await wait(); await call('export_pdf', { path: p, w: r.w, h: r.h, pages: r.n, part }); } await call('join_pdf', { path: p, parts: runs.length }); } // the browser shrinks everything when one sheet is wider, so each paper size is made by itself
    else await call('export_pdf', { path: p, w: D.doc.page.w, h: D.doc.page.h, pages, mixed: !!V.mirrored }); toast(`Saved ${nameOf(p)}, ${pages} ${pages === 1 ? 'page' : 'pages'}`); } catch (e) { fail(e); } finally { printMode(false); title(); }
}
/** Printing starts from the app's own page: preview, printer, copies. */
export async function print() { await busyless(); await home('print'); }
export async function exportText(html) {
  const p = await call('pick', { kind: html ? 'html' : 'txt', save: true, name: `${guess()}.${html ? 'html' : 'txt'}` }).catch(fail); if (!p) return;
  const d = await pack();
  const lines = (b) => (b.k === 'table' ? b.rows.map((r) => r.map((c) => c.blocks.map(lines).join(' ')).join('\t')).join('\r\n') : textOf(b.runs));
  try { await call('save_text', { path: p, text: html ? `<!doctype html><html lang="${d.lang}"><meta charset="utf-8"><title>${esc(d.meta.title || guess())}</title><style>body{max-width:42em;margin:3em auto;padding:0 1em}table{border-collapse:collapse}td{border:1px solid #aaa;padding:4px 8px}</style>${toHtml(d.blocks, d)}</html>` : d.blocks.map(lines).join('\r\n') }); toast(`Saved ${nameOf(p)}`); } catch (e) { fail(e); }
}
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export function toHtml(blocks, d = D.doc) {
  let out = '', list = null;
  const run = (r) => {
    if (r.br) return '<br>'; if (r.bm) return `<a id="${esc(r.bm)}"></a>`;
    if (r.obj) { const o = d.objs[r.obj]; return o?.src ? `<img src="${o.src}" alt="${esc(o.alt)}" width="${Math.round((o.w * 4) / 3)}" height="${Math.round((o.h * 4) / 3)}">` : ''; }
    let t = esc(r.math || r.t).replace(/\t/g, '&emsp;'); if (!t) return '';
    if (r.b) t = `<b>${t}</b>`; if (r.i) t = `<i>${t}</i>`; if (r.u && r.u !== 'none') t = `<u>${t}</u>`; if (r.s) t = `<s>${t}</s>`; if (r.va) t = `<${r.va}>${t}</${r.va}>`; if (r.ins) t = `<ins>${t}</ins>`; if (r.del) t = `<del>${t}</del>`;
    const c = [r.font && `font-family:'${r.font.replace(/['"<>;]/g, '')}'`, r.size && `font-size:${r.size}pt`, r.color && `color:${r.color}`, r.hl && `background:${r.hl}`].filter(Boolean).join(';');
    if (c) t = `<span style="${esc(c)}">${t}</span>`; return r.href ? `<a href="${esc(r.href)}">${t}</a>` : t;
  };
  for (const b of blocks) {
    const kind = b.list ? (/bullet|circle|square|dash|check/.test(b.list) ? 'ul' : 'ol') : null;
    if (list && list !== kind) { out += `</${list}>`; list = null; } if (kind && !list) { out += `<${kind}>`; list = kind; }
    if (b.k === 'table') { out += `<table>${b.rows.map((r) => `<tr>${r.map((c) => `<td${c.cs ? ` colspan="${c.cs}"` : ''}${c.rs ? ` rowspan="${c.rs}"` : ''}>${toHtml(c.blocks, d)}</td>`).join('')}</tr>`).join('')}</table>`; continue; }
    const tag = kind ? 'li' : { Title: 'h1', Heading1: 'h1', Heading2: 'h2', Heading3: 'h3', Heading4: 'h4', Quote: 'blockquote' }[b.style] || 'p', a = [b.align && `text-align:${b.align}`].filter(Boolean).join(';');
    out += `<${tag}${b.rtl ? ' dir="rtl"' : ''}${a ? ` style="${a}"` : ''}>${(b.runs || []).map(run).join('') || (kind ? '' : '<br>')}</${tag}>`;
  }
  return out + (list ? `</${list}>` : '');
}

/* ---------- start screen ---------- */

const ago = (s) => { const d = Date.now() / 1000 - s, dt = new Date(s * 1000); return d < 60 ? 'Just now' : d < 3600 ? `${Math.floor(d / 60)} min ago` : d < 86400 && dt.getDate() === new Date().getDate() ? dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : dt.toLocaleDateString([], { weekday: d < 6 * 86400 ? 'long' : undefined, day: d < 6 * 86400 ? undefined : 'numeric', month: d < 6 * 86400 ? undefined : 'short', year: d > 3e7 ? 'numeric' : undefined }); };
const thumb = ([n, make]) => {
  const keep = D.doc, d = make(), box = el('div', { className: 'paper' }), root = el('div'), cut = d.blocks.findIndex((b) => b.pb);
  D.doc = { ...d };
  root.append(renderBlocks(d.blocks.slice(0, cut > 0 ? cut : 18))); renumber(root); O.refresh(root);
  for (const p of root.querySelectorAll('p')) { const s = d.styles.find((x) => x.id === p.dataset.s) || d.styles[0]; p.style.cssText = `font-family:"${s.font}";font-size:${s.size}pt;font-weight:${s.b ? 700 : 400};${s.color ? `color:${s.color};` : ''}${s.shade ? `background:${s.shade};` : ''}${s.caps ? 'text-transform:uppercase;' : ''}margin-bottom:${s.sa}pt;padding-top:${s.sb}pt;${p.style.cssText}`; }
  if (d.page.cols > 1) root.style.columns = d.page.cols;
  D.doc = keep; box.append(root);
  return el('button', { onclick: () => fresh(make) }, el('span', { className: 'thumb', 'aria-hidden': 'true' }, box), el('span', { textContent: n }));
};
export const shareItems = () => [{ label: 'Save as PDF', i: 'pdf', run: () => exportPdf() }, { label: 'Copy file path', i: 'copy', dis: !S.path, run: () => navigator.clipboard.writeText(S.path).then(() => toast('File path copied')) }, { label: 'Show in folder', i: 'folderopen', dis: !S.path, run: () => call('show_file', { path: S.path }).catch(fail) }];
/** The page the caret is on, counted from 1. */
const hereNow = () => { const s = getSelection(), r = s.rangeCount && E.root.contains(s.anchorNode) ? s.getRangeAt(0) : null; return pageOf(r?.getClientRects().length ? r : getSel().f.p); };
const leaveHome = () => { const v = S.view; S.view = null; $('home').hidden = true; $('app').hidden = false; if (v) S.run(v); layout(); E.root.focus({ preventScroll: true }); };

let sec = 'home', only = 'recent', query = '';
export async function home(to = 'home') {
  sec = to; if (to === 'home') query = '';
  const h = $('home'), doc = D.doc, files = await call('recents');
  const go = (id, ic, label, act) => el('button', { onclick: act || (() => home(id)), 'aria-current': !act && sec === id ? 'page' : null }, icon(ic), label);
  const cmd = (id) => () => { leaveHome(); S.run(id); };
  const rail = el('nav', { id: 'rail', 'aria-label': 'File' },
    doc ? el('button', { className: 'back', 'aria-label': 'Back to the document', title: 'Back  (Esc)', onclick: leaveHome }, icon('back')) : null,
    go('home', 'home', 'Home'), go('new', 'new', 'New'), go('open', 'open', 'Open', openFile),
    ...(doc ? [go('share', 'share', 'Share'), el('hr'), go('info', 'info', 'Info'), go('save', 'saveplain', 'Save', cmd('save')), go('saveas', 'saveas', 'Save As'), go('print', 'print', 'Print'), go('export', 'export', 'Export'), go('close', 'closedoc', 'Close', async () => { if (await safe()) { D.doc = null; S.path = null; home(); } })] : []),
    el('span', { className: 'gap' }), el('hr'), go('account', 'account', 'Account', () => S.account()), go('options', 'options', 'Options', () => S.run('options')),
    el('button', { className: 'by', title: 'Open modulustools.com in the browser', onclick: () => S.openLink('https://modulustools.com') }, 'By modulus', el('wbr'), 'tools.com'));
  const page = el('div', { id: 'page' });
  const acts = (l) => el('div', { className: 'acts2' }, l.map(([ic, t, note, f, dis]) => el('button', { onclick: f, disabled: !!dis }, icon(ic, true), el('span', {}, el('b', { textContent: t }), el('small', { textContent: note })))));
  const temps = (all) => el('div', { className: `temps${all ? ' large' : ''}` }, [['Blank document', blank], ...TEMPLATES].slice(0, all ? undefined : 8).map(thumb));
  if (sec === 'home') page.append(el('div', { className: 'hd2' }, el('h1', { textContent: 'New' }), el('button', { className: 'go2', onclick: () => home('new') }, 'More templates', icon('nextch'))), temps(), ...fileList(files));
  if (sec === 'new') page.append(el('div', { className: 'hd2' }, el('h1', { textContent: 'New' })), temps(true));
  if (sec === 'share') page.append(el('h1', { textContent: 'Share' }), acts([['pdf', 'Save as PDF', 'A copy anyone can read and print.', () => { leaveHome(); exportPdf(); }], ['copy', 'Copy file path', S.path || 'Save the document first.', () => shareItems()[1].run(), !S.path], ['folderopen', 'Show in folder', 'Open the folder that holds this file, ready to attach or move.', () => shareItems()[2].run(), !S.path]]));
  if (sec === 'saveas') page.append(el('h1', { textContent: 'Save As' }), acts(FP.KINDS.map(([k, t, n]) => [k === 'docx' ? 'saveas' : 'doc', `${t} (.${k})`, n, () => { leaveHome(); save(true, false, k); }])));
  if (sec === 'print') FP.printPage(page, { call, now: hereNow, view: (v) => { S.view = v; }, back: leaveHome, pdf: exportPdf, run: S.run });
  if (sec === 'export') page.append(el('h1', { textContent: 'Export' }), acts([['pdf', 'PDF', 'Keeps the layout exactly as you see it.', () => { leaveHome(); exportPdf(); }], ['web', 'Web page', 'One HTML file with its pictures inside.', () => { leaveHome(); exportText(true); }], ['doc', 'Plain text', 'Words only, without formatting.', () => { leaveHome(); exportText(); }]]));
  if (sec === 'info') { const c = countWords(), m = doc.meta, f = files.find((x) => x.path === S.path); page.append(el('h1', { textContent: nameOf(S.path) }), el('div', { className: 'infos' }, acts([['lock', doc.readonly || doc.guard?.edit ? 'Stop protection' : 'Restrict editing', doc.readonly || doc.guard?.edit ? 'Editing is limited in this document.' : 'Stop accidental changes to this document.', cmd('lock')], ['lock', S.pass ? 'Change or remove password' : 'Encrypt with password', S.pass ? 'This file needs a password to open.' : 'Ask for a password before anyone can open the file.', () => { leaveHome(); FP.lockFile(S, title); }], ['history', 'Version history', 'Open an earlier save of this file.', () => { leaveHome(); FP.versionsDialog(S, call, openVersion); }], ['info', 'Inspect document', 'Find comments, names and hidden text before you send it.', () => { leaveHome(); FP.inspect(); }], ['access', 'Check accessibility', 'Find parts that are hard to read with a screen reader.', cmd('access')], ['props', 'Edit properties', 'Title, author, subject and keywords.', cmd('props')]]), el('div', { className: 'infocard' }, el('h2', { textContent: 'About this document' }), el('dl', { className: 'facts' }, [['Location', S.path || 'Not saved yet'], f && ['Last opened', ago(f.opened)], ['Pages', V.count], ['Words', c.words.toLocaleString()], ['Title', m.title || 'None'], ['Author', m.author || 'None'], ['Label', m.label || 'None']].filter(Boolean).flatMap(([a, b]) => [el('dt', { textContent: a }), el('dd', { textContent: b })]))))); }
  h.className = doc ? 'full' : '';
  h.replaceChildren(el('div', { className: 'top', 'data-tauri-drag-region': '' }, el('span', { className: 'logo' }), doc ? `${nameOf(S.path).replace(/\.docx$/i, '')}  -  Modulus Writer` : 'Modulus Writer'), rail, page);
  h.hidden = false; $('app').hidden = true;
}
function fileList(files) {
  const list = el('div'), show2 = () => {
    const l = files.filter((f) => (only === 'recent' || f.pinned) && f.path.toLowerCase().includes(query.toLowerCase()));
    list.replaceChildren(...(l.length ? l.map((f) => {
      const n = nameOf(f.path), pin = el('button', { 'aria-label': f.pinned ? `Remove ${n} from favorites` : `Add ${n} to favorites`, title: f.pinned ? 'Remove from favorites' : 'Add to favorites', 'aria-pressed': String(f.pinned), onclick: async () => { f.pinned = !f.pinned; await call('change_recent', { path: f.path, pin: f.pinned }); show2(); } }, icon('pin'));
      return el('div', { className: 'rw' }, el('button', { className: 'go', disabled: f.missing, title: f.path, onclick: async () => { if (await safe()) await openPath(f.path); } }, icon('doc', true), el('span', { className: 'nm', textContent: n }), el('small', { textContent: f.missing ? 'Moved or deleted' : f.path.split(/[\\/]/).slice(0, -1).slice(-3).join(' » ') })), pin, el('button', { 'aria-label': `Remove ${n} from this list`, title: 'Remove from list', onclick: async () => { files.splice(files.indexOf(f), 1); await call('change_recent', { path: f.path, pin: null }); show2(); } }, icon('close')), el('time', { textContent: ago(f.opened) }));
    }) : [el('p', { className: 'none', style: 'padding:14px 0', textContent: query ? `No file matches “${query}”` : only === 'recent' ? 'Files you open or save will be listed here.' : 'Pin a file to keep it here.' })]));
  };
  const pills = el('div', { className: 'pills' }), paint = () => pills.replaceChildren(...[['recent', 'Recent'], ['fav', 'Favorites']].map(([k, l]) => el('button', { textContent: l, 'aria-pressed': String(only === k), onclick: () => { only = k; paint(); show2(); } })));
  paint(); show2();
  return [el('div', { className: 'hd2', style: 'margin:0' }, pills, el('div', { className: 'seek' }, icon('search'), el('input', { type: 'search', placeholder: 'Search for a file', 'aria-label': 'Search for a file', oninput: (e) => { query = e.target.value; show2(); } })), el('button', { className: 'fill openb', title: 'Open a file from this computer (Ctrl+O)', onclick: openFile }, icon('folderopen'), 'Open file')), el('div', { className: 'hdr' }, el('span', { textContent: 'Name' }), el('span', { textContent: 'Last opened' })), list];
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('home').hidden && D.doc && !document.querySelector('dialog[open]')) { e.stopImmediatePropagation(); leaveHome(); } }, true);

/* ---------- autosave and recovery ---------- */

let rt = 0;
on('undo', title);
on('change', () => {
  if (!D.doc) return;
  title();
  clearTimeout(rt);
  rt = setTimeout(async () => {
    if (!isDirty()) return;
    if (S.settings.autosave && S.path && !S.lost.length && E.root === E.body && !document.querySelector('dialog')) return save(false, true);
    try { const d = O.readDoc(); await call('keep_recovery', { value: { doc: d, path: S.path, at: Date.now() } }); } catch { /* next change tries again */ }
  }, 4000);
});
export async function recover() {
  const l = await call('take_recovery').catch(() => []);
  const when = (r) => new Date(r.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }), open = async (r) => { if (!(await safe())) return; show(r.doc, r.path); S.failed = true; call('drop_recovery', { file: r.file }); title(); };
  if (l.length === 1) return toast(`Unsaved work on ${nameOf(l[0].path)} was kept from ${when(l[0])}.`, { label: 'Open it', run: () => open(l[0]) }, 'stay');
  if (l.length) toast(`Unsaved work on ${l.length} documents was kept.`, { label: 'See them', run: () => { const row = (r) => el('div', { className: 'keptrow' }, el('span', { textContent: nameOf(r.path) }), el('small', { textContent: when(r) }), el('button', { type: 'button', textContent: 'Open', onclick: () => { q.d.close(); open(r); } }), el('button', { type: 'button', textContent: 'Discard', onclick: (e) => { call('drop_recovery', { file: r.file }); l.splice(l.indexOf(r), 1); e.target.closest('.keptrow').remove(); if (!l.length) q.d.close(); } })), q = dialog({ title: 'Unsaved work', cancel: 'Close', fields: l.map(row) }); } }, 'stay');
}
