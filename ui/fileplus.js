// The File screen's larger jobs: file kinds, passwords, earlier versions, inspection, printing.
import { D, el } from './model.js';
import { E, commit } from './editor.js';
import { V, printMode, layout, sections, sect, setPage } from './layout.js';
import { dialog, tiles, toast, ask, icon } from './ui.js';
import * as ART from './art.js';
import * as O from './ops.js';

export const KINDS = [['docx', 'Word document', 'Keeps everything. The usual choice.'], ['dotx', 'Word template', 'Opens as a new document each time.'], ['docm', 'Word document that may hold macros', 'Modulus Writer doesn’t write macros into it.'], ['doc', 'Word 97-2003 document', 'For old programs. Saved as Rich Text inside, which Word opens as usual.'], ['rtf', 'Rich Text', 'Opens almost anywhere. Drawings are kept as pictures.'], ['odt', 'OpenDocument text', 'For LibreOffice and Google Docs. Drawings are kept as pictures.']];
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
    const box = el('div', { className: 'found' }, l.length ? l.map(([t]) => el('div', { className: 'frow' }, icon('history'), el('span', { textContent: new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) }), el('button', { type: 'button', textContent: 'Open a copy', onclick: async () => { q.d.close(); await open(t); } }))) : el('p', { className: 'none', textContent: 'No earlier versions yet. Modulus Writer keeps one each time you save, up to 25.' }));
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
  const choose = (k, label, options, cols, look) => tiles({ label, value: typeof set[k] === 'boolean' ? +set[k] : set[k], options, cols, look, live: (v) => { set[k] = isNaN(+v) ? v : +v; paint(); } });
  const part = (title, ...kids) => el('section', { className: 'setcard' }, el('h2', { textContent: title }), ...kids);
  const view = el('div', { className: 'pview' }), stage = el('div', { className: 'pstage', tabIndex: 0, 'aria-label': 'Preview' }), err = el('p', { className: 'err', role: 'alert' }), pages = el('input', { value: set.pages, placeholder: 'Such as 1-3, 5', 'aria-label': 'Pages to print', oninput: () => { set.pages = pages.value; err.textContent = ''; sum(); } });
  const g = sect().page, at = { i: Math.max(0, Math.min(sheets.length - 1, here - 1)), z: 0 };
  const want0 = () => (set.what === 'all' ? `1-${V.count}` : set.what === 'now' ? String(at.i + 1) : range(set.pages, V.count));
  const count = (w) => (w || '').split(',').filter(Boolean).reduce((n, x) => { const [a, b = a] = x.split('-').map(Number); return n + b - a + 1; }, 0), some = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
  const go = el('button', { className: 'fill bigprint', disabled: !set.printer, onclick: async () => {
    const want = want0();
    if (!want) { err.textContent = `Type pages between 1 and ${V.count}, such as 1-3, 5.`; return pages.focus(); }
    go.disabled = true; back();
    try { await send(call, set, want); toast(`Sent to ${set.printer}`); } catch (e) { toast(String(e)); }
  } }, icon('print'), 'Print');
  const show = () => {
    // The page itself, drawn from the same layout.
    const s = sheets[at.i]; if (!s) return;
    const { w, h } = s, room = stage.getBoundingClientRect(), full = Math.min((room.width - 48) / w, (room.height - 48) / h, 1.6), k = at.z || full, c = st.cloneNode(true);
    c.querySelectorAll('#tblui,#cctag,#grips,.boxedit').forEach((x) => x.remove()); c.removeAttribute('contenteditable'); c.querySelectorAll('[contenteditable]').forEach((x) => x.removeAttribute('contenteditable')); c.inert = true; c.style.zoom = 1; c.style.margin = 0; c.classList.remove('marks', 'grid'); c.style.position = 'absolute'; c.style.left = `${-s.x}px`; c.style.top = `${-s.y}px`;
    for (const [a, b] of [...st.querySelectorAll('*')].map((x, i) => [x, i]).filter(([x]) => x.shadowRoot)) { void b; const t = c.querySelector(`[data-o="${CSS.escape(a.closest('[data-o]')?.dataset.o || '')}"] .objtext`); if (t && !t.shadowRoot) { const r = t.attachShadow({ mode: 'open' }); r.adoptedStyleSheets = a.shadowRoot.adoptedStyleSheets; r.innerHTML = a.shadowRoot.innerHTML; } }
    const win = el('div', { className: 'pwin', style: `width:${w}px;height:${h}px;zoom:${k}` }, c);
    stage.replaceChildren(win); shown = k; paint();
  };
  let shown = 1; const btn = (ic, label, f) => el('button', { className: 'i', title: label, 'aria-label': label, onclick: f }, ic.length > 1 ? icon(ic) : ic), step = (d) => { at.i = Math.max(0, Math.min(V.count - 1, at.i + d)); show(); stage.scrollTop = 0; }, zoom = (z) => { at.z = z && Math.max(.2, Math.min(3, z)); show(); };
  const prev = btn('prev', 'Previous page', () => step(-1)), next = btn('next', 'Next page', () => step(1)), no = el('input', { inputMode: 'numeric', 'aria-label': 'Page shown', onchange: () => { at.i = Math.max(0, Math.min(V.count - 1, (parseInt(no.value, 10) || 1) - 1)); show(); }, onfocus: () => no.select() }), pct = el('button', { className: 'pct', title: 'Fit the whole page', onclick: () => zoom(0) });
  const less = el('button', { className: 'i', title: 'Fewer copies', 'aria-label': 'Fewer copies', textContent: '−', onclick: () => copies(set.copies - 1) }), more = el('button', { className: 'i', title: 'More copies', 'aria-label': 'More copies', textContent: '+', onclick: () => copies(set.copies + 1) }), many = el('input', { inputMode: 'numeric', 'aria-label': 'Copies', onchange: () => copies(parseInt(many.value, 10)), onfocus: () => many.select() }), copies = (n) => { set.copies = Math.max(1, Math.min(999, n || 1)); paint(); };
  many.onkeydown = (e) => { const d = { ArrowUp: 1, ArrowDown: -1 }[e.key]; if (d) { e.preventDefault(); copies(set.copies + d); } };
  const total = el('p', { className: 'total', role: 'status' }), orders = part('Order', choose('collate', 'Order', [[1, 'Whole sets', ART.order(true), '1 2 3, then 1 2 3'], [0, 'Page by page', ART.order(false), '1 1, then 2 2, then 3 3']], 2));
  const sum = () => { const n = count(want0()), sheetsN = Math.ceil(n / (set.sides ? 2 : 1)) * set.copies; total.textContent = n ? `${some(n, 'page')}${set.copies > 1 ? `, ${set.copies} copies` : ''}, on ${some(sheetsN, 'sheet')} of paper` : `Type pages between 1 and ${V.count}, such as 1-3, 5.`; };
  const paint = () => { pages.hidden = set.what !== 'some'; orders.hidden = set.copies < 2; many.value = set.copies; less.disabled = set.copies < 2; prev.disabled = !at.i; next.disabled = at.i >= V.count - 1; no.value = at.i + 1; pct.textContent = `${Math.round(shown * 100)}%`; pct.setAttribute('aria-pressed', String(!at.z)); stage.classList.toggle('mono', !!set.gray); sum(); };
  const near = (a, b) => Math.abs(a - b) < 2, name = [['A4', 595.3, 841.9], ['Letter', 612, 792], ['Legal', 612, 1008], ['A3', 841.9, 1190.6], ['A5', 419.5, 595.3], ['B5', 498.9, 708.7], ['Executive', 522, 756]].find(([, w, h]) => near(Math.min(g.w, g.h), w) && near(Math.max(g.w, g.h), h))?.[0] || 'Custom size', mm = (x) => Math.round((x / 72) * 25.4), wide = g.w > g.h;
  const from = el('select', { 'aria-label': 'Printer', onchange: () => { set.printer = from.value; } }, p.names.map((n) => el('option', { value: n, textContent: n, selected: n === set.printer })));
  page.classList.add('printing2'); view.append(stage, el('div', { className: 'pnav' }, prev, no, el('span', { textContent: `of ${V.count}` }), next, el('span', { className: 'gap' }), btn('−', 'Smaller', () => zoom(shown / 1.25)), pct, btn('+', 'Larger', () => zoom(shown * 1.25))));
  stage.onkeydown = (e) => { const d = { PageDown: 1, PageUp: -1, ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); step(d); } };
  stage.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); zoom(shown * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); } }, { passive: false });
  page.append(el('div', { className: 'pset' }, el('div', { className: 'ptop' }, el('h1', { textContent: 'Print' }), el('div', { className: 'pgo' }, go, el('div', { className: 'stepper', role: 'group', 'aria-label': 'Copies' }, less, many, more)), total, err),
    part('Printer', p.names.length ? el('div', { className: 'pfrom' }, icon('print', true), from) : el('p', { className: 'none', textContent: 'No printer is set up in Windows. Add one in Settings, or save a PDF.' })),
    part('Pages', choose('what', 'Pages', [['all', 'All', ART.pages('all')], ['now', 'This page', ART.pages('now')], ['some', 'Choose', ART.pages('some')]], 3), pages),
    part('Sides', choose('sides', 'Sides', [[0, 'One side', ART.sides(0)], [1, 'Both, long edge', ART.sides(1), 'Turns like a book'], [2, 'Both, short edge', ART.sides(2), 'Turns like a wall calendar']], 3)), orders,
    part('Colour', choose('gray', 'Colour', [[0, 'Colour', ART.ink(false)], [1, 'Black and white', ART.ink(true)]], 2)),
    part('Paper', el('div', { className: 'paperline' }, ART.turn(wide ? 'l' : 'p'), el('span', {}, el('b', { textContent: `${name}, ${wide ? 'landscape' : 'portrait'}` }), el('small', { textContent: `${mm(g.w)} × ${mm(g.h)} mm` })), el('button', { className: 'line', onclick: () => { back(); run('pagesetup'); } }, 'Change'))),
    el('button', { className: 'line withic', onclick: () => { back(); pdf(); } }, icon('pdf'), 'Save as PDF instead')), view);
  paint(); show(); go.focus({ focusVisible: false });
}
