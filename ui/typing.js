// What happens around typing and the clipboard: AutoCorrect, paste options, clipboard history, block selection.
import { D, el, J } from './model.js';
import { E, getSel, setSel, ptext, insertText, commit, settleTyping, eachRun, format, fragment, locate, rangeOf, removeSpan, travel, on, plen } from './editor.js';
import { S } from './files.js';
import { dialog, menu, icon, toast, pane, paneIs, repaintPane } from './ui.js';

/* ---------- AutoCorrect ---------- */

const PAIRS = 'abotu about|abouta about a|acheive achieve|accomodate accommodate|accross across|adn and|agian again|ahve have|alot a lot|alwasy always|amoung among|anbd and|apparant apparent|arguement argument|artical article|asthe as the|audeince audience|bakc back|beacuse because|becasue because|becuase because|befoer before|beggining beginning|begining beginning|beleive believe|benifit benefit|buisness business|calender calendar|cant can’t|catagory category|certian certain|chekc check|childern children|claer clear|comittee committee|commitee committee|comming coming|committment commitment|completly completely|concious conscious|couldnt couldn’t|cxan can|decison decision|definately definitely|definitly definitely|desision decision|develope develop|diffrent different|didnt didn’t|doesnt doesn’t|dont don’t|embarass embarrass|enviroment environment|equiptment equipment|esle else|excellant excellent|exmaple example|experiance experience|familar familiar|feild field|finaly finally|foriegn foreign|freind friend|fro for|gaurd guard|gaurantee guarantee|goverment government|gerat great|grammer grammar|hadnt hadn’t|happend happened|hasnt hasn’t|havent haven’t|haev have|hda had|hge he|hlep help|hsa has|hte the|htis this|hwo how|immediatly immediately|importent important|independant independent|inot into|intresting interesting|isnt isn’t|jsut just|juts just|knwo know|knowlege knowledge|laod load|liasion liaison|libary library|liek like|litle little|maintainance maintenance|managment management|mkae make|mroe more|neccessary necessary|necesary necessary|nto not|occured occurred|occurence occurrence|ocasion occasion|oppertunity opportunity|orginal original|otehr other|paralell parallel|peice piece|peopel people|persued pursued|posession possession|prefered preferred|probelm problem|profesional professional|questoin question|reccomend recommend|recieve receive|recieved received|reccommend recommend|refered referred|relevent relevant|responsability responsibility|rythm rhythm|seh she|sentance sentence|seperate separate|seperately separately|shoudl should|shouldnt shouldn’t|similiar similar|sincerly sincerely|soem some|sucess success|sucessful successful|suprise surprise|taht that|teh the|tehy they|thats that’s|theri their|thier their|thign thing|thnig thing|thna than|thne then|tiem time|tihs this|tommorow tomorrow|tomorow tomorrow|truely truly|untill until|usefull useful|usualy usually|waht what|wasnt wasn’t|wehn when|werent weren’t|whcih which|whihc which|wich which|wierd weird|wiht with|wih with|wnat want|wont won’t|wouldnt wouldn’t|writen written|wroking working|yera year|yuo you|youre you’re';
const BASE = new Map(PAIRS.split('|').map((x) => { const i = x.indexOf(' '); return [x.slice(0, i), x.slice(i + 1)]; }));
for (const k of ['fro', 'cant', 'wont', 'juts']) BASE.delete(k); // real words too
const ac = () => (S.settings.ac ||= {});
const fixFor = (w) => { const own = ac().own || {}; return w in own ? own[w] : BASE.get(w); };
const DAYS = /^(monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/, SHORT = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|mr|mrs|ms|dr|prof|no|st|fig|approx|dept|est|al|vol|pp?|jr|sr|inc|ltd|co|[a-z])\.["”’)]*\s+$/i;
/** Called with the character about to be typed; mends the word before it. */
E.fix = (ch) => {
  const s = getSel(), A = ac(), space = /[\s]/.test(ch); if (!s.empty || E.locked || !/[\s.,;:!?)\]}"”/]/.test(ch) || E.smart === false) return;
  const { p, o } = s.start, t = ptext(p).slice(0, o), m = t.match(/[^\s\ufffc]+$/); if (!m) return;
  const at = o - m[0].length, lead = m[0].match(/^[("“‘'[]*/)[0].length, tail = m[0].slice(lead).match(/[.,;:!?)\]"”’]*$/)[0], core = m[0].slice(lead, m[0].length - tail.length); if (!core) return;
  const en = /^en/.test(D.doc.lang || 'en');
  if (space && A.links !== false && /^(https?:\/\/[^\s]+\.[^\s]+|www\.[^\s.]+\.[^\s]+|[\w.+-]+@[\w-]+\.[\w.-]+\w)$/i.test(core)) {
    const a = at + lead, r = { start: { p, o: a }, end: { p, o: a + core.length }, a: { p, o: a }, f: { p, o: a + core.length }, empty: false };
    settleTyping(); eachRun(r, (x) => ({ ...x, href: x.href || (/@/.test(core) && !/^https?:/i.test(core) ? `mailto:${core}` : /^www/i.test(core) ? `https://${core}` : core) })); return setSel({ p, o });
  }
  if (/[@/\\_\d]/.test(core)) return;
  let to = core;
  if (A.swap !== false) { const f = fixFor(core.toLowerCase()); if (f) to = core.length > 1 && core === core.toUpperCase() ? f.toUpperCase() : /^\p{Lu}/u.test(core) ? f[0].toUpperCase() + f.slice(1) : f; }
  if (A.two !== false && /^\p{Lu}{2}\p{Ll}{2,}$/u.test(to)) to = to[0] + to.slice(1).toLowerCase();
  if (en && A.days !== false && DAYS.test(to)) to = to[0].toUpperCase() + to.slice(1);
  if (en && A.i !== false && /^i(’(m|ve|ll|d))?$/.test(to)) to = `I${to.slice(1)}`;
  if (space && A.caps !== false && /^\p{Ll}[\p{Ll}’'-]*$/u.test(to)) { const b = t.slice(0, at); if (!b.trim() && !b.includes('\ufffc') || /[.!?]["”’)]*\s+$/.test(b) && !SHORT.test(b)) to = to[0].toUpperCase() + to.slice(1); }
  if (to === core) return;
  settleTyping(); const a = at + lead; setSel({ p, o: a }, { p, o: a + core.length }); insertText(to); setSel({ p, o: o + to.length - core.length }); commit();
};
export function autoCorrect(save) {
  const A = ac(), own = { ...(A.own || {}) }, box = el('div', { className: 'found acl' }), chk = (k, l) => ({ id: k, type: 'check', label: l, value: A[k] !== false });
  const from = el('input', { 'aria-label': 'Replace', placeholder: 'Replace', spellcheck: false }), to = el('input', { 'aria-label': 'With', placeholder: 'With', spellcheck: false });
  const draw = () => { const q = from.value.trim().toLowerCase(), l = [...new Map([...BASE, ...Object.entries(own)])].filter(([k, v]) => v && k.startsWith(q)).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, 200); box.replaceChildren(...l.map(([k, v]) => el('div', { className: 'frow' }, el('span', { textContent: k }), el('span', { textContent: v }), el('button', { type: 'button', 'aria-label': `Remove ${k}`, title: 'Remove', onclick: () => { own[k] = BASE.has(k) ? '' : undefined; draw(); } }, icon('close'))))); };
  from.oninput = draw; const add = () => { const k = from.value.trim().toLowerCase(), v = to.value.trim(); if (!k || !v || /\s/.test(k)) return toast('Type one word to replace, and what to put in its place.'); own[k] = v; from.value = to.value = ''; draw(); from.focus(); };
  to.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }; draw();
  dialog({ title: 'AutoCorrect', ok: 'Save', wide: true, fields: [chk('caps', 'Start sentences with a capital'), chk('two', 'Correct TWo INitial CApitals'), { row: [chk('i', 'Capital I on its own'), chk('days', 'Capitals for days')] }, chk('links', 'Turn web and email addresses into links'), chk('swap', 'Replace as you type'), el('div', { className: 'row2 acr' }, from, to, el('button', { type: 'button', textContent: 'Add', onclick: add })), box], done: (v) => { Object.assign(A, v, { own: Object.fromEntries(Object.entries(own).filter(([, x]) => x !== undefined)) }); save(); } });
}

/* ---------- block selection: Alt and drag ---------- */

export const block = () => E.block || null;
export const spanOf = (r) => { const a = { p: r.p, o: r.a }, b = { p: r.p, o: r.b }; return { start: a, end: b, a, f: b, empty: false }; };
const show = () => (E.block?.length ? CSS.highlights.set('block', new Highlight(...E.block.map((r) => rangeOf({ p: r.p, o: r.a }, { p: r.p, o: r.b })))) : CSS.highlights.delete('block'));
export function clearBlock() { if (E.block) { E.block = null; show(); } }
export function blockDo(f) { const l = E.block; E.hold = true; try { [...l].reverse().forEach(f); } finally { E.hold = false; } commit(); show(); }
export const blockBlocks = () => E.block.map((r) => ({ k: 'p', runs: fragment(spanOf(r)).flatMap((b) => b.runs || []) }));
export const blockErase = () => { blockDo((r) => removeSpan({ p: r.p, o: r.a }, { p: r.p, o: r.b })); const r = E.block[0]; clearBlock(); setSel({ p: r.p, o: r.a }); };
export const blockFormat = E.blockFormat = (patch) => blockDo((r) => format(patch, spanOf(r)));
const spot = (x, y) => { const c = document.caretPositionFromPoint(x, y); return c && E.root.contains(c.offsetNode) ? locate(c.offsetNode, c.offset) : null; };
export function initBlock() {
  const desk = document.getElementById('desk');
  desk.addEventListener('mousedown', (e) => {
    clearBlock(); if (!e.altKey || e.button || !E.root?.contains(e.target) || e.target.closest('.obj')) return;
    e.preventDefault(); e.stopPropagation(); const x = e.clientX, y = e.clientY, q = spot(x, y); if (q) setSel(q);
    const move = (m) => {
      const [x0, x1] = [Math.min(x, m.clientX), Math.max(x, m.clientX)], [y0, y1] = [Math.min(y, m.clientY), Math.max(y, m.clientY)], out = [];
      for (const p of E.root.querySelectorAll('p')) { const b = p.getBoundingClientRect(); if (b.bottom < y0 || b.top > y1 || !p.textContent) continue; const r = document.createRange(); r.selectNodeContents(p); const lines = [];
        for (const c of r.getClientRects()) { const mid = c.top + c.height / 2; if (c.width && !lines.some((l) => Math.abs(l - mid) < c.height * 0.6)) lines.push(mid); }
        for (const mid of lines) { if (mid < y0 - 4 || mid > y1 + 4) continue; const a = spot(x0, mid), z = spot(x1, mid); if (a?.p === p && z?.p === p && z.o > a.o) out.push({ p, a: a.o, b: z.o }); } }
      E.block = out; show();
    };
    const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); if (!E.block?.length) clearBlock(); };
    addEventListener('mousemove', move); addEventListener('mouseup', up);
  }, true);
  desk.addEventListener('keydown', (e) => {
    if (!E.block || /^(Control|Shift|Alt|Meta)$/.test(e.key)) return;
    if (/^(Delete|Backspace)$/.test(e.key) && !E.locked) { e.preventDefault(); e.stopPropagation(); return blockErase(); }
    if (e.ctrlKey || e.altKey) return;
    if (e.key.length === 1 && !E.locked) { e.preventDefault(); e.stopPropagation(); const l = E.block; blockDo((r) => { const a = { p: r.p, o: r.a }; removeSpan(a, { p: r.p, o: r.b }); setSel(a); insertText(e.key); }); E.block = l.map((r) => ({ p: r.p, a: r.a + 1, b: r.a + 1 })); return clearBlock(); }
    clearBlock();
  }, true);
}

/* ---------- clipboard history ---------- */

const H = [];
let put = null;
export function remember(html, text) { if (!html && !text || H[0]?.text === text && H[0]?.html === html) return; const i = H.findIndex((h) => h.text === text && h.html === html); if (i >= 0) H.splice(i, 1); H.unshift({ html, text }); H.length = Math.min(H.length, 24); repaintPane('clipboard'); }
export function clipboardPane() {
  if (paneIs('clipboard')) return pane(null);
  pane('clipboard', 'Clipboard', (b) => b.replaceChildren(
    el('div', { className: 'chips' }, el('button', { textContent: 'Paste all', disabled: !H.length || E.locked, onclick: () => [...H].reverse().forEach((h) => put(h.html, h.text)) }), el('button', { textContent: 'Clear all', disabled: !H.length, onclick: () => { H.length = 0; repaintPane('clipboard'); } })),
    ...(H.length ? H.map((h, i) => { const pic = h.html?.match(/<img[^>]+src="(data:image\/[^"]+)"/)?.[1]; return el('div', { className: 'clipi' }, el('button', { disabled: E.locked, title: 'Paste', onclick: () => put(h.html, h.text) }, pic ? el('img', { src: pic, alt: 'Picture' }) : el('span', { textContent: h.text.trim().slice(0, 220) || 'Item without text' })), el('button', { className: 'x', 'aria-label': 'Remove from the clipboard list', title: 'Remove', onclick: () => { H.splice(i, 1); repaintPane('clipboard'); } }, icon('close'))); }) : [el('p', { className: 'none', textContent: 'What you copy or cut in Modulus Writer is listed here, up to 24 items, until you close the app.' })])));
}

/* ---------- paste options ---------- */

let chip = null, quiet = false;
const MODES = [['keep', 'Keep Source Formatting', 'paste'], ['merge', 'Merge Formatting', 'painter'], ['text', 'Keep Text Only', 'text']];
export const pasteMode = () => S.settings.paste || 'keep';
export const dropChip = () => { chip?.remove(); chip = null; };
/** Blocks as they should go in: whole, blended with the text around them, or words alone. */
export function blend(blocks, mode) {
  if (mode === 'keep') return blocks;
  const KEEP = mode === 'merge' ? ['t', 'br', 'obj', 'f', 'math', 'href', 'b', 'i', 'u', 'va', 's'] : ['t', 'br'];
  const run = (r) => Object.fromEntries(Object.entries(r).filter(([k, v]) => KEEP.includes(k) && v != null));
  const one = (b) => { if (b.k !== 'table') return { k: 'p', ...(mode === 'merge' && b.list ? { list: b.list, lid: b.lid, lvl: b.lvl } : {}), runs: (b.runs || []).map(run).filter((r) => Object.keys(r).length) }; return mode === 'merge' ? [{ ...b, ts: null, rows: b.rows.map((r) => r.map((c) => ({ ...c, shade: null, bd: null, blocks: c.blocks.flatMap(one) }))) }] : b.rows.map((r) => ({ k: 'p', runs: r.flatMap((c, i) => [...(i ? [{ t: '\t' }] : []), ...c.blocks.flatMap(one).flatMap((x) => x.runs || [])]) })); };
  return blocks.flatMap(one);
}
export function pasted(h, t, mode, where) {
  dropChip(); if (!h || S.settings.pasteChip === false) return;
  const r = getSelection().rangeCount && (getSelection().getRangeAt(0).getClientRects()[0] || getSel().start.p.getBoundingClientRect()); if (!r) return;
  chip = el('button', { className: 'pchip', title: 'Paste Options  (Ctrl)', 'aria-label': 'Paste options', style: `left:${Math.min(r.right + 6, innerWidth - 60)}px;top:${Math.min(r.bottom + 4, innerHeight - 70)}px`, onmousedown: (e) => e.preventDefault(), onclick: () => menu(chip, [{ head: 'Paste Options' }, ...MODES.map(([k, l, i]) => ({ label: l, i, on: mode === k, run: () => { quiet = true; travel(-1); setSel(...where()); quiet = false; put(h, t, k); } })), '-', { label: 'Always paste this way', dis: mode === pasteMode(), run: () => { S.settings.paste = mode; S.saveSettings?.(); toast(`Pasting will ${{ keep: 'keep the source formatting', merge: 'merge formatting', text: 'keep text only' }[mode]} from now on.`); } }]) }, icon('paste'), '(Ctrl)');
  document.body.append(chip);
}
export function initClip(putHtml) { put = putHtml; on('change', () => { if (!quiet) dropChip(); }); document.getElementById('desk').addEventListener('scroll', dropChip, { passive: true }); }
export async function pasteSpecial(addPicture) {
  let html = '', text = '', pic = null;
  try { for (const i of await navigator.clipboard.read()) { for (const t of i.types) { if (t === 'text/html') html = await (await i.getType(t)).text(); else if (t === 'text/plain') text = await (await i.getType(t)).text(); else if (t.startsWith('image/')) pic = await i.getType(t); } } } catch { return toast('Modulus Writer can’t read the clipboard. Copy the item again, then try Paste Special.'); }
  const o = [html && ['keep', 'Formatted text', 'paste', 'Looks as it did where you copied it.'], html && ['merge', 'Match this document', 'painter', 'Keeps bold and italic, and takes the font and size from here.'], (text || html) && ['text', 'Unformatted text', 'text', 'Just the words.'], pic && ['pic', 'Picture', 'image', 'The copied picture.']].filter(Boolean);
  if (!o.length) return toast('There is nothing on the clipboard to paste.');
  dialog({ title: 'Paste Special', ok: 'Paste', fields: [{ id: 'k', type: 'tiles', look: 'row', label: 'Paste as', value: o[0][0], options: o }], done: ({ k }) => { setTimeout(() => (k === 'pic' ? addPicture(pic) : put(html, text, k))); } });
}
void J; void plen;
