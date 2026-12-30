// The File screen's larger jobs: file kinds, passwords, earlier versions, inspection, printing.
import { D, el } from './model.js';
import { E, commit } from './editor.js';
import { V, printMode, layout, sections, sect, setPage } from './layout.js';
import { dialog, toast, ask, icon } from './ui.js';
import * as O from './ops.js';

export const KINDS = [['docx', 'Word document', 'Keeps everything. The usual choice.'], ['dotx', 'Word template', 'Opens as a new document each time.'], ['docm', 'Word document that may hold macros', 'Foolscap doesn’t write macros into it.'], ['doc', 'Word 97-2003 document', 'For old programs. Saved as Rich Text inside, which Word opens as usual.'], ['rtf', 'Rich Text', 'Opens almost anywhere. Drawings are kept as pictures.'], ['odt', 'OpenDocument text', 'For LibreOffice and Google Docs. Drawings are kept as pictures.']];
/** What a file of this kind can't hold, from what the document has in it. */
export function wontKeep(ext) {
  if (!/^(rtf|doc|odt)$/.test(ext)) return [];
  const d = D.doc, kinds = new Set(Object.values(d.objs).map((o) => o.kind)), has = (s) => !!E.body.querySelector(s), o = [];
  if (['shape', 'textbox', 'art', 'chart', 'diagram', 'group'].some((k) => kinds.has(k))) o.push('shapes, charts and diagrams you can edit (they become pictures)');
  if (has('.math')) o.push('equations (they become plain text)'); if (d.comments.length) o.push('comments'); if (has('[data-ins],[data-del]')) o.push('tracked changes (they are accepted)');
  if (has('[data-cci]')) o.push('content controls'); if (d.page.watermark || d.page.wmpic) o.push('the watermark'); if (d.page.border) o.push('page borders');
  return o;
}

/* ---------- passwords ---------- */

export const askPassword = (name, wrong) => new Promise((res) => { let got = null; const q = dialog({ title: 'Password', ok: 'Open', fields: [{ id: 'p', type: 'password', label: `Password for ${name}` }], done: ({ p }) => { if (!p) return 'Type the password.'; got = p; } }); if (wrong) q.error(wrong); q.closed.then(() => res(got)); });
export function lockFile(S, title) {
  dialog({ title: 'Encrypt with password', ok: S.pass ? 'Change password' : 'Set password', extra: S.pass ? { label: 'Remove password', run: () => { S.pass = null; S.passNew = true; title(); toast('The password goes when you next save.'); } } : null,
    fields: [{ id: 'a', type: 'password', label: 'Password' }, { id: 'b', type: 'password', label: 'Type it again' }, { type: 'note', label: 'Nobody can open the file without this password, and it can’t be recovered. Keep it somewhere safe.' }],
    done: ({ a, b }) => { if (!a) return 'Type a password.'; if (a !== b) return 'The two passwords are different. Type them again.'; S.pass = a; S.passNew = true; title(); toast('The file is locked with this password when you next save.'); } });
}
export function restrict(call, setLock) {
  const d = D.doc, g = d.guard?.edit ? d.guard : null;
  if (g || d.readonly) {
    const off = () => { d.guard = null; const forced = g?.edit === 'trackedChanges'; d.readonly = false; setLock(false); commit(); toast(forced ? 'Track Changes can be turned off again' : 'Editing is on'); };
    if (!g?.hash) return off();
    return dialog({ title: 'Stop protection', ok: 'Stop protection', fields: [{ id: 'p', type: 'password', label: 'Password' }], done: async ({ p }) => { if (!(await call('unguard', { guard: g, password: p }))) return 'That password is not the one this document was protected with.'; off(); } });
  }
  dialog({ title: 'Restrict editing', ok: 'Start protection', fields: [{ id: 'edit', type: 'select', label: 'Others may', value: 'readOnly', options: [['readOnly', 'Only read it'], ['trackedChanges', 'Edit, with every change tracked'], ['forms', 'Only fill in its content controls']] }, { row: [{ id: 'a', type: 'password', label: 'Password, if you want one' }, { id: 'b', type: 'password', label: 'Type it again' }] }, { type: 'note', label: 'This stops accidental changes. It does not encrypt the file.' }],
    done: async ({ edit, a, b }) => { if (a !== b) return 'The two passwords are different. Type them again.'; d.guard = { edit, ...(a ? await call('guard', { password: a }) : {}) }; d.readonly = edit !== 'trackedChanges'; if (edit === 'trackedChanges') d.track = true; setLock(d.readonly); commit(); toast(d.readonly ? 'Editing is restricted' : 'Every change is now tracked'); } });
}

/* ---------- inspect ---------- */

export function findings() {
  const d = D.doc, n = (s) => E.body.querySelectorAll(s).length, side = sections().some((s) => ['hdr', 'ftr', 'hdr1', 'ftr1', 'hdr2', 'ftr2'].some((k) => s[k]?.some((b) => b.k === 'table' || b.runs?.some((r) => r.t?.trim() || r.f || r.obj))));
  const m = d.meta, props = ['title', 'author', 'subject', 'keywords'].filter((k) => m[k]);
  return [
    ['Comments', d.comments.length, () => { for (const c of [...d.comments]) O.dropComment(c.id); }],
    ['Tracked changes', O.changes().length, () => O.resolve(O.changes(), true), 'Accept all'],
    ['Author and other properties', props.length, () => { for (const k of props) m[k] = ''; }],
    ['Hidden text', n('[data-hide]'), () => { for (const e of E.body.querySelectorAll('[data-hide]')) e.remove(); }],
    ['Headers and footers', side ? 1 : 0, () => { for (let i = 0; i < sections().length; i++) { const s = sect(i); for (const k of ['hdr', 'ftr', 'hdr1', 'ftr1', 'hdr2', 'ftr2']) s[k] = []; } }],
    ['Watermark', sections().some((s) => s.page.watermark || s.page.wmpic) ? 1 : 0, () => setPage({ watermark: null, wmst: null, wmpic: null }, true)],
    ['Bookmarks', n('.bm[data-bm]:not([data-bm^=_])'), () => { for (const e of E.body.querySelectorAll('.bm:not([data-bm^=_], [data-be^=_])')) e.remove(); }],
    ['Mailing list kept in the file', d.extra?.merge?.rows?.length || 0, () => { d.extra = { ...d.extra, merge: undefined }; }],
  ];
}
export function inspect() {
  const box = el('div', { className: 'found' }), draw = () => box.replaceChildren(...findings().map(([l, k, go, verb]) => el('div', { className: 'frow' }, icon(k ? 'info' : 'check'), el('span', { textContent: k ? `${l}: ${k === 1 && /Headers|Watermark/.test(l) ? 'found' : k}` : `${l}: none` }), k && !E.locked ? el('button', { type: 'button', textContent: verb || 'Remove', onclick: () => { go(); commit(); layout(); draw(); } }) : null)));
  draw(); dialog({ title: 'Inspect document', cancel: null, ok: 'Done', done: () => {}, fields: [el('p', { className: 'note', textContent: 'Check for things you may not want to send with the file. Undo brings back what you remove here.' }), box] });
}

/* ---------- versions ---------- */

export function versionsDialog(S, call, open) {
  if (!S.path) return toast('Save the document first. Each save after that is kept here.');
  call('versions', { path: S.path }).then((l) => {
    const box = el('div', { className: 'found' }, l.length ? l.map(([t]) => el('div', { className: 'frow' }, icon('history'), el('span', { textContent: new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) }), el('button', { type: 'button', textContent: 'Open a copy', onclick: async () => { q.d.close(); await open(t); } }))) : el('p', { className: 'none', textContent: 'No earlier versions yet. Foolscap keeps one each time you save, up to 25.' }));
    const q = dialog({ title: 'Version history', cancel: null, ok: 'Done', done: () => {}, extra: l.length ? { label: 'Delete all versions', run: async () => { if (await ask('Delete all earlier versions?', 'The document itself stays as it is. This can’t be undone.', [[null, 'Cancel'], ['y', 'Delete versions', 'fill']])) { await call('drop_versions', { path: S.path }); toast('Earlier versions deleted'); } } } : null, fields: [el('p', { className: 'note', textContent: 'Kept on this computer only.' }), box] });
  }).catch((e) => toast(String(e)));
}

/* ---------- printing ---------- */

const J0 = { printer: '', copies: 1, what: 'all', pages: '', sides: 0, gray: false, collate: true };
/** "1-3, 5" -> tidy text, or null when it makes no sense for this many pages. */
export function range(t, n) {
  const o = [];
  for (const p of t.split(/[,;]/).map((x) => x.trim()).filter(Boolean)) { const m = p.match(/^(\d+)(?:\s*-\s*(\d+))?$/); if (!m) return null; const a = +m[1], b = +(m[2] || a); if (a < 1 || b < a || a > n) return null; o.push(a === b ? `${a}` : `${a}-${Math.min(b, n)}`); }
  return o.length ? o.join(',') : null;
}
/** "1-3,5" and stretches of same-sized pages -> what to ask the printer for, stretch by stretch. */
export function jobs(want, runs) {
  const all = want.split(',').flatMap((p) => { const [a, b = a] = p.split('-').map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i); });
  let from = 0; return runs.map((r, i) => { const l = [...new Set(all.filter((n) => n > from && n <= from + r.n).map((n) => n - from))].sort((a, b) => a - b); from += r.n; return { i, w: r.w, h: r.h, pages: l.join(',') }; }).filter((j) => j.pages);
}
async function send(call, set, want) {
  const wait = () => new Promise((r) => setTimeout(r, 60)), job = (o) => call('print_job', { job: { printer: set.printer, copies: set.copies, sides: set.sides, gray: !!set.gray, collate: !!set.collate, ...o } });
  try {
    printMode(true); await wait(); const runs = V.runs;
    if (runs.length < 2) return await job({ pages: want, w: runs[0].w, h: runs[0].h });
    const list = jobs(want, runs), sets = set.collate ? set.copies : 1; // the printer can't collate across paper sizes, so whole sets are sent one after another
    for (let k = 0; k < sets; k++) for (const { i, ...j } of list) { printMode(true, i); await wait(); await job({ ...j, copies: set.collate ? 1 : set.copies }); }
  } finally { printMode(false); }
}
export async function printPage(page, { call, now, view: later, back, pdf, run }) {
  // Measured while the document is on screen; this page hides it.
  const app = document.getElementById('app'), was = app.hidden, st = document.getElementById('stack'); app.hidden = false;
  // Only the page view has pages to show; the view in use comes back on leaving.
  if (V.mode !== 'print' && V.mode !== 'side') { later(`v_${V.mode}`); run('v_print'); } else layout();
  const here = now();
  const sheets = [...st.querySelectorAll('.sheet')].map((s) => ({ x: s.offsetLeft, y: s.offsetTop, w: s.offsetWidth, h: s.offsetHeight }));
  app.hidden = was;
  const p = await call('printers').catch(() => ({ names: [], own: '' })), set = J0;
  if (!p.names.includes(set.printer)) set.printer = p.own || p.names[0] || '';
  const field = (label, c) => el('label', { className: 'fld' }, el('span', { textContent: label }), c);
  const pick = (k, l) => el('select', { onchange: (e) => { set[k] = isNaN(+e.target.value) || k === 'printer' ? e.target.value : +e.target.value; paint(); } }, l.map(([v, t]) => el('option', { value: v, textContent: t, selected: String(set[k]) === String(v) })));
  const view = el('div', { className: 'pview' }), err = el('p', { className: 'err', role: 'alert' }), pages = el('input', { value: set.pages, placeholder: '1-3, 5', 'aria-label': 'Pages', oninput: () => { set.pages = pages.value; err.textContent = ''; } });
  const pr = field('Pages', el('span', { className: 'two' }, pick('what', [['all', 'All pages'], ['now', 'This page'], ['some', 'Choose pages']]), pages));
  const g = sect().page, at = { i: Math.max(0, Math.min(sheets.length - 1, here - 1)) };
  const go = el('button', { className: 'fill', disabled: !set.printer, onclick: async () => {
    const want = set.what === 'all' ? `1-${V.count}` : set.what === 'now' ? String(at.i + 1) : range(set.pages, V.count);
    if (!want) { err.textContent = `Type pages between 1 and ${V.count}, such as 1-3, 5.`; return pages.focus(); }
    go.disabled = true; go.textContent = 'Printing'; back();
    try { await send(call, set, want); toast(`Sent to ${set.printer}`); } catch (e) { toast(String(e)); }
  } }, 'Print');
  const show = () => {
    // The page itself, drawn from the same layout.
    const s = sheets[at.i]; if (!s) return;
    const { w, h } = s, room = view.getBoundingClientRect(), k = Math.min((room.width - 40) / w, (room.height - 70) / h, 1.2), c = st.cloneNode(true);
    c.querySelectorAll('#tblui,#cctag,#grips,.boxedit').forEach((x) => x.remove()); c.removeAttribute('contenteditable'); c.querySelectorAll('[contenteditable]').forEach((x) => x.removeAttribute('contenteditable')); c.inert = true; c.style.zoom = 1; c.style.margin = 0; c.classList.remove('marks', 'grid'); c.style.position = 'absolute'; c.style.left = `${-s.x}px`; c.style.top = `${-s.y}px`;
    for (const [a, b] of [...st.querySelectorAll('*')].map((x, i) => [x, i]).filter(([x]) => x.shadowRoot)) { void b; const t = c.querySelector(`[data-o="${CSS.escape(a.closest('[data-o]')?.dataset.o || '')}"] .objtext`); if (t && !t.shadowRoot) { const r = t.attachShadow({ mode: 'open' }); r.adoptedStyleSheets = a.shadowRoot.adoptedStyleSheets; r.innerHTML = a.shadowRoot.innerHTML; } }
    const win = el('div', { className: 'pwin', style: `width:${w}px;height:${h}px;zoom:${k}` }, c);
    const step = (d) => { at.i = Math.max(0, Math.min(V.count - 1, at.i + d)); show(); };
    view.replaceChildren(win, el('div', { className: 'pnav' }, el('button', { 'aria-label': 'Previous page', disabled: !at.i, onclick: () => step(-1) }, icon('prevch')), el('span', { textContent: `${at.i + 1} of ${V.count}` }), el('button', { 'aria-label': 'Next page', disabled: at.i >= V.count - 1, onclick: () => step(1) }, icon('nextch'))));
  };
  const paint = () => { pages.hidden = set.what !== 'some'; };
  page.classList.add('printing2');
  page.append(el('div', { className: 'pset' }, el('h1', { textContent: 'Print' }), el('div', { className: 'two' }, go, field('Copies', el('input', { type: 'number', min: 1, max: 999, value: set.copies, onchange: (e) => { set.copies = Math.max(1, Math.min(999, +e.target.value || 1)); e.target.value = set.copies; } }))), err,
    field('Printer', p.names.length ? pick('printer', p.names.map((n) => [n, n])) : el('p', { className: 'none', textContent: 'No printer is set up in Windows. Add one in Settings, or save a PDF.' })), pr,
    field('Sides', pick('sides', [[0, 'Print on one side'], [1, 'Both sides, flip on long edge'], [2, 'Both sides, flip on short edge']])),
    field('Order', pick('collate', [[1, 'Collated: 1,2,3  1,2,3'], [0, 'Uncollated: 1,1,1  2,2,2']])), field('Colour', pick('gray', [[0, 'Colour'], [1, 'Black and white']])),
    el('p', { className: 'note', textContent: `Paper: ${Math.round((g.w / 72) * 254) / 10} × ${Math.round((g.h / 72) * 254) / 10} mm, ${g.w > g.h ? 'landscape' : 'portrait'}` }), el('div', { className: 'two' }, el('button', { onclick: () => { back(); run('pagesetup'); } }, 'Page setup'), el('button', { onclick: () => { back(); pdf(); } }, 'Save as PDF'))), view);
  paint(); show(); go.focus({ focusVisible: false });
}
