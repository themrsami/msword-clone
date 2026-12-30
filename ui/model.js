// Model <-> page. Every paragraph is a flat list of runs, so formatting never nests.
//   <p data-p='{para}'> [text | <span data-r='{run}'>text</span> | <span class=atom data-r> | <br>] </p>

export const D = { doc: null };            // the open document
const blobs = new Map();                   // data: URL -> blob: URL, so undo history stays small
export const PT = 96 / 72;

export const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && !k.startsWith('aria') && k !== 'list') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((k) => k != null && k !== false));
  return e;
};
export const J = (e, k) => JSON.parse(e?.dataset?.[k] || '{}');
export const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length)));

/* ---------- styles ---------- */

/** The page's rules again, for text that lives inside shapes. */
/** Fills a style element. Writing the same rules again would make the browser work out the look of the whole document afresh. */
export const rules = (e, css) => { if (e.textContent !== css) e.textContent = css; };
export const boxSheet = new CSSStyleSheet();
export const boxRules = () => boxSheet.replaceSync(`.paper{min-width:0;font-family:Calibri,sans-serif;color:#242424;line-height:normal;text-align:start;white-space:normal}${[...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } }).filter((r) => /^\\.(paper|atom|obj|lead|tab|field)/.test(r.selectorText || '')).map((r) => r.cssText).join('')}${styleCss()}`);

const ratios = new Map();
let probe;
export function lineRatio(font) {
  if (!ratios.has(font)) {
    probe ??= document.body.appendChild(el('span', { style: 'position:absolute;left:-40000px;top:-40000px;visibility:hidden;line-height:normal;font-size:8000px;white-space:nowrap', textContent: 'Hg' }));
    probe.style.fontFamily = `"${font.replace(/["\\]/g, '')}", Calibri, sans-serif`;
    ratios.set(font, Math.max(0.9, Math.min(2.6, probe.offsetHeight / 8000)));
    tune(font);
  }
  return ratios.get(font);
}
/* Word sets a font's spare height above its letters; the browser splits it above and below. The same font, told where its letters stand, lines up with Word. */
const RISE = new Map(), tuned = new Map(), pen = document.createElement('canvas').getContext('2d');
/** How far letters reach above and below the line, and the whole line, in ems. */
export function metrics(font) {
  if (RISE.has(font)) return RISE.get(font);
  pen.font = `1000px ${family(font)}`; const m = pen.measureText('Hg'), a = m.fontBoundingBoxAscent / 1000, d = m.fontBoundingBoxDescent / 1000, r = { a: Math.max(a, lineRatio(font) - d), d }; RISE.set(font, r); return r;
}
const stand = (a, d) => ({ ascentOverride: `${(a * 100).toFixed(2)}%`, descentOverride: `${(d * 100).toFixed(2)}%`, lineGapOverride: '0%' });
// Word gives Calibri's wide spaces 0.905 and 0.497 em. This holds those two spaces and nothing else.
const SPACES = 'AAEAAAAKAIAAAwAgT1MvMmW+5GwAAAEoAAAAYGNtYXAADCBWAAABlAAAADRnbHlmAAAAAAAAAdAAAAABaGVhZC3G94YAAACsAAAANmhoZWEDugKAAAAA5AAAACRobXR4B24AAAAAAYgAAAAMbG9jYQAAAAAAAAHIAAAACG1heHAABAACAAABCAAAACBuYW1lLr4RIQAAAdQAAAB4cG9zdGjZbwUAAAJMAAAALgABAAAAAQAAOO2e7l8PPPUAAwPoAAAAAOdYW1MAAAAA51hbUwAAAAAAAAAAAAAAAwACAAAAAAAAAAEAAAO4/vMAAAOJAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAADAAEAAAADAAAAAAAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAwJ6AZAABQAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAAAAAAAAAAAAAAAAAAAAPz8/PwAAIAIgAwO4/vMAAAO4AQ0AAAAAAAAAAAAAAAAAAAAgAAAB9AAAAfEAAAOJAAAAAAACAAAAAwAAABQAAwABAAAAFAAEACAAAAAEAAQAAQAAIAP//wAAIAL//9//AAEAAAAAAAAAAAAAAAAAAAAAAAAABAA2AAEAAAAAAAEADwAAAAEAAAAAAAIABwAPAAMAAQQJAAEAHgAWAAMAAQQJAAIADgA0Rm9vbHNjYXAgU3BhY2VzUmVndWxhcgBGAG8AbwBsAHMAYwBhAHAAIABTAHAAYQBjAGUAcwBSAGUAZwB1AGwAYQByAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwAAAQIBAwJlbgJlbQAA';
function tune(font) {
  if (!tuned.has(font) && !own.some((f) => f.family.replace(/"/g, '') === font)) tuned.set(font, makeTuned(font));
  return tuned.get(font);
}
let quiet = false; // while a file is being made ready there is nothing on the page to set out again
async function makeTuned(font) {
  const { a, d } = metrics(font), q = font.replace(/["\\]/g, ''), cuts = [['', '400', 'normal'], [' Bold', '700', 'normal'], [' Italic', '400', 'italic'], [' Bold Italic', '700', 'italic']];
  const faces = cuts.map(([n, weight, style]) => new FontFace(q, `local("${q}${n}")`, { weight, style, ...stand(a, d) }));
  if (font === 'Calibri') faces.push(...cuts.map(([, weight, style]) => new FontFace(q, Uint8Array.from(atob(SPACES), (c) => c.charCodeAt(0)), { weight, style, unicodeRange: 'U+2002-2003', ...stand(a, d) })));
  try { await Promise.all(faces.map((f) => f.load())); } catch { return; } // a font without all four cuts stays as Windows gives it
  faces.forEach((f) => document.fonts.add(f)); if (!quiet) hooks.refont?.();
}
/** Fonts that came inside the file, ready before its text is drawn. */
let own = [], ownKey = '';
export async function useFonts(list = []) {
  const key = list.map((f) => f.name + f.b + f.i + f.data.length).join(); if (key === ownKey) return false; ownKey = key;
  for (const f of own) document.fonts.delete(f);
  const mine = own = [];
  await Promise.all(list.map(async (f, i) => {
    const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)), t = new FontFace(`fs-try-${i}`, bytes);
    try { await t.load(); } catch { return; }
    document.fonts.add(t); const s = el('span', { style: `position:absolute;left:-40000px;top:-40000px;visibility:hidden;line-height:normal;font:8000px/normal "fs-try-${i}";white-space:nowrap`, textContent: 'Hg' }); document.body.append(s);
    pen.font = `1000px "fs-try-${i}"`; const m = pen.measureText('Hg'), d = m.fontBoundingBoxDescent / 1000, a = s.offsetHeight / 8000 - d; s.remove(); document.fonts.delete(t);
    const face = new FontFace(f.name, bytes, { weight: f.b ? '700' : '400', style: f.i ? 'italic' : 'normal', ...stand(a, d) }); await face.load(); if (mine === own) { own.push(face); document.fonts.add(face); }
  }));
  ratios.clear(); RISE.clear(); return true;
}
export const family = (f) => `"${String(f).replace(/["\\;{}<>]/g, '')}", Calibri, sans-serif`;
const colour = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : 'inherit');
const n = (v) => +Number(v).toFixed(2), n4 = (v) => +Number(v).toFixed(4); // a hundredth lost on every line is two points down the page

export const styleOf = (id) => D.doc.styles.find((s) => s.id === (id || 'Normal')) || D.doc.styles[0];

const LINE = { single: 'solid', double: 'double', dotted: 'dotted', dashed: 'dashed', thick: 'solid', wavy: 'solid', none: 'none' };
function paraCss(p, font) {
  let c = '';
  const boxed = p.shade || p.bd;
  if (p.align) c += `text-align:${p.align};`;
  // A border stands outside the indents, so that the text keeps its place.
  const gap = p.bdp || [1, 4, 1, 4], out = (k, i) => (p.bd?.includes(k) ? gap[i] + thick({ w: p.bdw || 0.75, s: p.bds }) : 0), start = out(p.rtl ? 'r' : 'l', p.rtl ? 3 : 1), end = out(p.rtl ? 'l' : 'r', p.rtl ? 1 : 3);
  if (p.il != null || start) c += `margin-inline-start:calc(${n((p.il || 0) - start)}pt + var(--${p.rtl ? 'cr' : 'cl'}, 0px));`;
  if (p.ir != null || end) c += `margin-inline-end:calc(${n((p.ir || 0) - end)}pt + var(--${p.rtl ? 'cl' : 'cr'}, 0px));`;
  if (p.fi != null) c += `text-indent:${n(p.fi)}pt;`;
  if (p.sb != null) c += boxed || !D.doc.addsp ? `margin-top:${n(p.sb)}pt;` : `padding-top:${n(p.sb)}pt;`;
  if (p.sa != null) c += `margin-bottom:${n(p.sa)}pt;`;
  if (p.lp != null) c += `line-height:${n(p.lp)}pt;min-height:${n(p.lp)}pt;--lf:${n(p.lp)}pt;`;
  else if (p.la != null) c += `line-height:max(${n(p.la)}pt, ${n4(lineRatio(font))}em);--lr:${n4(lineRatio(font))};--lf:initial;--lh:1;`;
  else if (p.lh != null) c += `top:${p.lh > 1 && !boxed ? n4((-(p.lh - 1) * lineRatio(font)) / 2) : 0}em;line-height:calc(${n4(p.lh * lineRatio(font))}em + .008px);--lr:${n4(lineRatio(font))};--lf:initial;--lh:${n4(p.lh)};`;
  if (p.shade) c += `background:${colour(p.shade)};`;
  if (p.bd != null) c += [['t', 'top'], ['l', 'left'], ['b', 'bottom'], ['r', 'right']].map(([k, s], i) => (p.bd.includes(k) ? `border-${s}:${n(p.bdw || 0.75)}pt ${LINE[p.bds] || 'solid'} ${p.bdc ? colour(p.bdc) : 'currentColor'};padding-${s}:${n(gap[i])}pt;` : '')).join('');
  if (p.kn != null) c += `break-after:${p.kn ? 'avoid' : 'auto'};`;
  if (p.kl) c += 'break-inside:avoid;';
  if (p.wc === false) c += 'orphans:1;widows:1;';
  if (p.nh) c += 'hyphens:manual;';
  return c;
}
export function styleCss() {
  const s = D.doc.styles.map((s) => {
    if (s.ch) return `.paper [data-cs="${CSS.escape(s.id)}"]{${runCss({ font: s.font, size: s.size, b: s.b, i: s.i, color: s.color, caps: s.caps, sp: s.ls, u: s.u, hl: s.hl })}}`;
    const font = s.font || styleOf('Normal').font || 'Calibri';
    let c = paraCss(s, font) + `font-family:${family(font)};--lr:${n4(lineRatio(font))};`;
    if (s.size) c += `font-size:${n(s.size)}pt;`;
    c += `font-weight:${s.b ? 700 : 400};font-style:${s.i ? 'italic' : 'normal'};`;
    c += `color:${s.color ? colour(s.color) : 'inherit'};`;
    if (s.caps) c += 'text-transform:uppercase;';
    if (s.ls) c += `letter-spacing:${n(s.ls)}pt;`;
    if (s.ol != null) c += 'break-after:avoid;';
    return `.paper p[data-s="${CSS.escape(s.id)}"]{${c}}`;
  });
  for (const t of D.doc.tstyles || []) {
    const q = `.paper table[data-ts="${CSS.escape(t.id)}"]`, cell = (sel, fill, ink, bold) => `${q}${sel}{${fill ? `background-color:${colour(fill)};` : ''}}${q}${sel}>p{${ink ? `color:${colour(ink)};` : ''}${bold ? 'font-weight:700;' : ''}}`;
    if (t.bf) s.push(cell('[data-bands]>tbody>tr[data-bn="1"]>td', t.bf)); if (t.bf2) s.push(cell('[data-bands]>tbody>tr[data-bn="2"]>td', t.bf2));
    if (t.fb) s.push(cell('[data-firstcol]>tbody>tr>td:first-child', null, null, true));
    s.push(cell('[data-total]>tbody>tr:last-child>td', t.tf, t.tc, t.tb), cell('[data-header]>tbody>tr:not([data-bn])>td', t.hf, t.hc, t.hb));
  }
  return s.join('\n');
}

/* ---------- lists ---------- */

const alpha = (i) => { let s = ''; for (; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(97 + ((i - 1) % 26)) + s; return s; };
export const roman = (i) => [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((s, [v, r]) => { while (i >= v) { s += r; i -= v; } return s; }, '');
const num = (f, i) => ({ d: String(i), a: alpha(i), i: roman(i), A: alpha(i).toUpperCase(), I: roman(i).toUpperCase() })[f];
export const BULLETS = { bullet: '•◦▪', circle: '◦◦◦', square: '▪▪▪', dash: '–––', check: '✓✓✓' };
const CYCLES = { decimal: 'dai', paren: 'dai', lower: 'aid', upper: 'Ada', roman: 'IAd' };
const ord = (i) => i + (['th', 'st', 'nd', 'rd'][(i % 100 >> 3 ^ 1) && i % 10] || 'th');
export const FMT = { decimal: String, lowerLetter: (i) => alpha(i), upperLetter: (i) => alpha(i).toUpperCase(), lowerRoman: (i) => roman(i), upperRoman: (i) => roman(i).toUpperCase(), decimalZero: (i) => String(i).padStart(2, '0'), ordinal: ord, none: () => '' };
export const pageText = (i) => { const q = hooks.pageNo?.(i), p = D.doc.page; return q ? (FMT[q.fmt] || String)(q.no) : (FMT[p.nfmt] || String)(i + (p.nstart ?? 1) - 1); };
export function marker(kind, lvl, counts, def) {
  if (def?.[lvl]?.f) return def[lvl].f === 'bullet' ? def[lvl].t || '•' : (def[lvl].t || '').replace(/%(\d)/g, (_, k) => ((!def[lvl].lgl && FMT[def[k - 1]?.f]) || String)(counts[k - 1] ?? 1));
  if (BULLETS[kind]) return BULLETS[kind][lvl % 3];
  if (kind === 'multi') return counts.slice(0, lvl + 1).map((c) => c || 1).join('.');
  return num((CYCLES[kind] || 'dai')[lvl % 3], counts[lvl]) + (kind === 'paren' ? ')' : '.');
}
let picRule = null, picKey = '';
/** Picture bullets live in one style sheet, so the text itself stays light. */
function bulletPics() {
  const l = Object.entries(D.doc.lists || {}).flatMap(([id, v]) => (v || []).map((x, i) => x?.pic && [`${id}-${i}`, x.pic])).filter(Boolean), k = l.map((x) => x[0] + x[1].length + x[1].slice(-24)).join(); if (k === picKey) return; picKey = k;
  picRule ??= document.head.appendChild(el('style')); picRule.textContent = l.map(([k, p]) => (/^data:image\/(png|jpeg|gif|bmp);base64,[\w+/=]+$/.test(p) ? `.paper p[data-mkp="${k}"]::before{content:"";height:.8em;background:url(${p}) left center/.8em .8em no-repeat}` : '')).join('');
}
export function renumber(root) {
  // "Don't add space between paragraphs of the same style"
  const close = new Set(D.doc.styles.filter((s) => s.cs).map((s) => s.id)), near = (p) => p?.nodeName === 'P' && p;
  const tight = (p) => (close.has(p.dataset.s) ? !p.dataset.p.includes('"cs":false') : p.dataset.p.includes('"cs":true'));
  if (close.size || root.querySelector('p[data-p*=\'"cs":true\']')) for (const p of root.querySelectorAll('p')) {
    const on = tight(p), up = near(p.previousElementSibling), dn = near(p.nextElementSibling);
    p.toggleAttribute('data-ct', !!(on && up && up.dataset.s === p.dataset.s)); p.toggleAttribute('data-cd', !!(on && dn && dn.dataset.s === p.dataset.s));
  }
  bulletPics();
  // An empty paragraph that only ends a section takes no room of its own after text.
  for (const p of root.querySelectorAll('p[data-sec]')) p.classList.toggle('nil', p.previousElementSibling?.nodeName === 'P' && !p.textContent && !p.querySelector(':scope > :not(br)'));
  const lists = new Map();
  for (const p of root.querySelectorAll('p[data-list]')) {
    const d = J(p, 'p');
    const c = lists.get(d.lid) || lists.set(d.lid, []).get(d.lid);
    const l = d.lvl || 0;
    const def = D.doc.lists?.[d.lid], first = (i) => def?.[i]?.s ?? 1;
    c[l] = (c[l] ?? first(l) - 1) + 1;
    c.length = l + 1;
    for (let i = 0; i < l; i++) c[i] ??= first(i);
    const m = marker(d.list, l, c, def), font = def?.[l]?.font, bold = def?.[l]?.b;
    if (bold == null) p.style.removeProperty('--mkw'); else p.style.setProperty('--mkw', bold ? 700 : 400);
    if (p.dataset.mk !== m) p.dataset.mk = m;
    if (def?.[l]?.pic) p.dataset.mkp = `${d.lid}-${l}`; else if (p.dataset.mkp) delete p.dataset.mkp;
    if (font) p.style.setProperty('--mkf', family(font)); else p.style.removeProperty('--mkf');
  }
}

/* ---------- runs ---------- */

/** Each tab is a piece of its own, so it can be stretched to its stop. */
export const splitTabs = (r) => (!isAtom(r) && r.t?.includes('\t') && r.t !== '\t' ? r.t.split(/(\t)/).filter(Boolean).map((t) => ({ ...r, t })) : [r]);
export const isAtom = (r) => !!(r.obj || r.note || r.f || r.math || r.bm || r.be || r.ruby);
export function runCss(r) {
  let c = '';
  if (r.b != null) c += `font-weight:${r.b ? 700 : 400};`;
  if (r.i != null) c += `font-style:${r.i ? 'italic' : 'normal'};`;
  const under = r.u && r.u !== 'none', odd = under && (r.s || r.ds) && (r.uc || r.u !== (r.ds ? 'double' : 'solid')), lines = [under && 'underline', (r.s || r.ds) && !odd && 'line-through'].filter(Boolean);
  if (r.href && r.u === 'none') c += `text-decoration:none;${r.color ? '' : 'color:inherit;'}`;
  if (lines.length) c += `text-decoration:${lines.join(' ')} ${r.u && r.u !== 'none' ? r.u : r.ds ? 'double' : 'solid'}${r.uc ? ' ' + colour(r.uc) : ''};`;
  if (r.sp) c += `letter-spacing:${n(r.sp)}pt;`;
  if (r.kern != null) c += `font-kerning:${r.kern ? 'normal' : 'none'};`;
  if (r.lig) c += `font-variant-ligatures:${{ none: 'none', all: 'common-ligatures discretionary-ligatures historical-ligatures contextual' }[r.lig] || 'common-ligatures'};`;
  const odder = r.t && /[\u2700-\u27bf]/.test(r.t);
  // Word sets every line to a twentieth of a point; without that a full page ends a point away from where it should.
  const tall = (v) => `line-height:var(--lf, calc(var(--lh, 1) * ${v} * 1em + .008px));`;
  if (odder && !r.font) c += tall(n4(lineRatio('Segoe UI Symbol'))); // these signs come from a taller font
  else if (r.size && !r.font) c += tall(`var(--lr, ${n4(lineRatio('Calibri'))})`);
  if (r.font) c += `font-family:${family(r.font)};${tall(n4(Math.max(lineRatio(r.font), odder ? lineRatio('Segoe UI Symbol') : 0)))}`; // each font brings its own line height
  if (r.size) c += `font-size:${n(r.size)}pt;`;
  if (r.color) c += `color:${colour(r.color)};`;
  if (r.hl) c += `background:${colour(r.hl)};`;
  if (odd) c += `background-image:linear-gradient(currentColor,currentColor)${r.ds ? ',linear-gradient(currentColor,currentColor)' : ''};background-repeat:repeat-x;background-size:100% .06em;background-position:0 ${r.ds ? '52%,0 64%' : '58%'};`;
  if (r.caps != null) c += `text-transform:${r.caps ? 'uppercase' : 'none'};`;
  if (r.sc) c += 'font-variant-caps:small-caps;';
  if (r.fx === 'shadow') c += 'text-shadow:.06em .06em .08em rgb(0 0 0/.45);';
  if (r.fx === 'outline') c += '-webkit-text-stroke:.03em currentColor;-webkit-text-fill-color:#fff;';
  if (r.fx === 'glow') c += `text-shadow:0 0 .12em ${r.color ? colour(r.color) : '#185abd'}, 0 0 .3em ${r.color ? colour(r.color) : '#185abd'}99;`;
  if (r.fx === 'reflection') c += 'display:inline-block;-webkit-box-reflect:below -.28em linear-gradient(transparent 45%, rgb(0 0 0/.35));';
  if (r.fx === 'gradient') c += `background:linear-gradient(90deg, ${r.color ? colour(r.color) : '#185abd'}, #9a4fa8);-webkit-background-clip:text;-webkit-text-fill-color:transparent;`;
  if (r.va) c += `vertical-align:${r.va === 'sub' ? '-.17em' : '.45em'};font-size:${r.size ? `${n(r.size * 0.65)}pt` : '.65em'};line-height:0;`;
  if (r.pos && !r.va) c += `vertical-align:${n(r.pos)}pt;`;
  return c;
}
export const stamp = (m) => (m ? `${m.a || 'Someone'}${m.d ? ', ' + new Date(m.d).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : ''}` : '');
export function dress(e, r) {
  const { t, ...rest } = clean(r);
  e.dataset.r = JSON.stringify(rest);
  e.style.cssText = runCss(t && /[\u2700-\u27bf]/.test(t) ? { ...rest, t } : rest) + (t && /^ +$/.test(t) ? 'line-height:0;' : ''); // spaces never make a line taller
  for (const [k, v] of [['ins', rest.ins && 1], ['del', rest.del && 1], ['fc', rest.fc && 1], ['mv', (rest.ins || rest.del)?.mv && 1], ['cm', rest.cm?.join(' ')], ['href', rest.href], ['cs', rest.st], ['hide', rest.hide && 1], ['cci', rest.cc?.i], ['cct', rest.cc?.t], ['lock', /content/i.test(rest.cc?.lock || '') && 1], ['ccp', rest.cc?.ph && 1]]) {
    if (v) e.dataset[k] = v; else delete e.dataset[k];
  }
  const title = (rest.ins || rest.del)?.mv ? `Moved by ${stamp(rest.ins || rest.del)}` : rest.ins ? `Added by ${stamp(rest.ins)}` : rest.del ? `Deleted by ${stamp(rest.del)}` : rest.href ? (rest.href[0] === '#' ? 'Ctrl+click to go there' : `${rest.href}\nCtrl+click to follow`) : rest.fc ? `Formatted by ${stamp(rest.fc)}` : '';
  if (title) e.title = title; else e.removeAttribute('title');
  return e;
}
export const hooks = { object: () => el('span'), field: (f, t) => t };

export function renderRun(r) {
  if (r.br) return el('br', r.br === 'para' ? { className: 'np' } : {});
  if (r.t === '\t' && !isAtom(r)) return dress(el('span', { className: 'tab', textContent: '\t' }), r);
  if (!isAtom(r)) return Object.keys(clean({ ...r, t: null })).length ? dress(el('span', { textContent: r.t || '' }), r) : document.createTextNode(r.t || '');
  const e = dress(el('span', { className: 'atom', contentEditable: 'false' }), r);
  if (r.t) e.dataset.t = r.t;
  if (r.obj) {
    const o = D.doc.objs[r.obj];
    e.classList.add('obj');
    e.dataset.o = r.obj;
    if (o) placeObject(e, o);
  } else if (r.note) {
    e.classList.add('noteref');
    e.dataset.note = r.note;
  } else if (r.bm) {
    e.classList.add('bm');
    e.dataset.bm = r.bm;
    e.title = `Bookmark: ${r.bm}`;
  } else if (r.be) {
    e.classList.add('bm'); e.dataset.be = r.be;
  } else if (r.ruby) {
    const { b, t, size, font } = r.ruby, rt = el('rt', { textContent: t, style: `font-size:${n(size || (r.size || 11) / 2)}pt;${font ? `font-family:${family(font)}` : ''}` }), q = el('ruby', { textContent: b }); q.append(rt); e.classList.add('ruby'); e.append(q); e.title = 'Double-click to change the letters or how they are read';
  } else if (r.math) {
    e.classList.add('math');
    paintMath(e, r.math, r.b, r.size);
  } else {
    e.classList.add('field');
    e.dataset.f = r.f;
    e.textContent = hooks.field(r.f, r.t || '');
  }
  return e;
}
const mathCache = new Map();
const RELATED = '=<>≤≥≠≈≡∈∉⊂⊆⊃⊇∼≅∝→←↔⇒⇐⇔⟶⟹⟺⇌', JOINING = '+−-×÷⋅·∗±∓∪∩∘∧∨';
/** Bold letters of an equation are letters of their own in the font. */
const strong = (s, slant) => [...s].map((c) => { const k = c.codePointAt(0), at = (from, to) => String.fromCodePoint(to + k - from); return k >= 48 && k < 58 ? at(48, 0x1d7ce) : k >= 65 && k < 91 ? at(65, slant ? 0x1d468 : 0x1d400) : k >= 97 && k < 123 ? at(97, slant ? 0x1d482 : 0x1d41a) : k >= 0x391 && k < 0x3aa ? at(0x391, slant ? 0x1d71c : 0x1d6a8) : k >= 0x3b1 && k < 0x3ca ? at(0x3b1, slant ? 0x1d736 : 0x1d6c2) : c; }).join('');
const INK = new Map(), PLAIN_FN = /^(lim|max|min)$/;
/** How far a letter of the maths font reaches above and below its line, in em. */
const ink = (s) => { let v = INK.get(s); if (!v) { pen.font = '1000px "Cambria Math"'; const m = pen.measureText(s.length === 1 && /[a-zα-ω]/i.test(s) ? strong(s, true) : s); v = [m.actualBoundingBoxAscent / 1000, m.actualBoundingBoxDescent / 1000]; if (document.fonts.status === 'loaded') INK.set(s, v); } return v; };
const HEIGHTS = { '(': [0.927, 1.208, 1.65, 1.976, 2.55, 2.956, 3.717, 4.336], width: { '(': [0.415, 0.449, 0.49, 0.494, 0.574, 0.609, 0.682, 0.733], '[': [0.35, 0.356, 0.365, 0.379, 0.384, 0.399, 0.408, 0.421], '{': [0.387, 0.387, 0.424, 0.387, 0.498, 0.396, 0.595, 0.646], '|': [0.316, 0.316, 0.321, 0.323, 0.329, 0.332, 0.34, 0.346] } };
/**
 * Heights as Word reckons them, from the constants of the maths font: `a` above the line, `t` the same with the strip Word leaves free above it, `d` below.
 * Sizes are in em of the equation; `i` is the depth of the script, `g` marks the larger letters of a full-size fraction.
 */
function measure(e, o) {
  const n = e.localName, kids = [...e.children], { solo, pt } = o, flr = (v) => (pt ? Math.floor(v * pt * 2 + 0.001) / 2 / pt : v * 0.98);
  const size = (i, g) => (i ? flr((g ? 4 / 3 : 1) * (i === 1 ? 0.73 : 0.6)) : g ? 4 / 3 : 1), s = size(o.i, o.g), c = size(o.i, false), go = (k, q) => measure(k, { ...o, ...q });
  const box = (a, d, z = s) => ({ a, d, f: 0, t: a + 0.1465 * Math.min(z, 1) }), join = (v) => v.reduce((x, y) => ({ a: Math.max(x.a, y.a), d: Math.max(x.d, y.d), t: Math.max(x.t, y.t), f: Math.max(x.f || 0, y.f || 0) }), { a: 0, d: 0, t: 0, f: 0 }); // `f`: how far a fraction reaches below
  const set = (k, v) => (k.dataset[solo ? 'd' : 'i'] = v);
  if (!kids.length) {
    if (e.classList.contains('over')) return box(0.7041 * s, 0);
    const q = [...e.textContent].filter((x) => x.trim() && x !== '\u00a0').map(ink); if (!q.length) return box(0, 0);
    if (n === 'mo' && e.classList.contains('nary')) { const all = e.textContent === '∑' || e.textContent === '∏' ? 1.91 : 2.151, h = solo && !o.i ? all : q[0][0] + q[0][1]; return box((0.2856 + h / 2) * s, (h / 2 - 0.2856) * s); }
    return box(Math.max(...q.map((x) => x[0])) * s, Math.max(0, ...q.map((x) => x[1])) * s);
  }
  if (n === 'mfrac') {
    const big = o.g || kids[0].localName === 'mstyle', show = solo && !o.i && !o.in, q = solo ? { g: big, in: 1 } : { i: Math.min(2, o.i + 1), g: big }, up = go(kids[0], big ? { ...q, cr: true } : q), dn = go(kids[1], { ...q, cr: true }), gap = (show ? 0.127 : 0.0649) + 0.0325;
    const u = Math.max((show ? 0.7568 : 0.5859) * c, (0.2856 + gap) * c + up.d), w = Math.max((show ? 0.6689 : 0.5029) * c, dn.a + (gap - 0.2856) * c); return { a: u + up.a, t: u + up.t, d: w + dn.d, f: w };
  }
  if (n === 'msqrt' || n === 'mroot') {
    const x = n === 'mroot' ? go(kids[0], { cr: true }) : join(kids.map((k) => go(k, { cr: true }))), gap = (solo && !o.i && !o.in ? 0.1685 : 0.0811) + 0.0649, need = x.a + x.d + gap * c, h = [0.963, 1.242, 2.231, 3.334, 4.458, 5.581].find((v) => v * c >= (x.a + x.f + gap * c) * 0.99) || need / c;
    const top = h === 0.963 ? 0.741 * c + 0.21 * x.a : x.a + gap * c + (h * c - need) / 2;
    if (kids[0].localName === 'mpadded') { const up = h === 0.963 ? top - (gap - 0.0649) * c - 0.0649 * c : x.a; set(kids[0], `${n4(up / s)} ${n4(Math.max(0, h === 0.963 ? h * c - up - gap * c - 0.03 * c : x.d) / s)}`); } // the sign is chosen by what stands above the line
    return { a: top + 0.0649 * c, t: top + 0.0649 * c + 0.1465 * Math.min(s, 1), d: Math.max(x.d, h * c - top) };
  }
  if (/^m(sub|sup|subsup|under|over|underover)$/.test(n)) {
    if (e.getAttribute('accent')) { const x = go(kids[0]); return box(Math.max(x.a, 0.7041 * s) + (kids[0].textContent.length > 1 ? 0.12 * s : 0), x.d); }
    const x = go(kids[0]), sub = /sub|under/.test(n) && go(kids[1], { i: Math.min(2, o.i + 1) }), sup = /sup|over/.test(n) && go(kids[kids.length - 1], { i: Math.min(2, o.i + 1) }), sign = kids[0].textContent, one = !o.g && sign !== '∫' && (!kids[0].children.length || kids[0].classList.contains('low') || x.small);
    let u = 0, w = 0;
    if (/under|over/.test(n) && ((solo && !o.i) || PLAIN_FN.test(sign))) { if (sup) u = x.a + Math.max(0.0649 * s + sup.d, 0.2441 * s); if (sub) w = PLAIN_FN.test(sign) ? Math.max(0.6055 * s, 0.0649 * s + sub.a) : x.d + Math.max(0.6055 * s, 0.0649 * s + sub.a); }
    else { if (sup) u = Math.max((o.cr ? 0.306 : 0.3662) * c, one ? 0 : x.a - 0.2246 * c, sup.d + 0.1167 * c); if (sub) w = Math.max(0.2041 * c, sub.a - 0.3711 * c, '∑∏'.includes(sign) && sign ? 0.24 * c : one ? 0 : x.d + 0.1562 * c); }
    if (sup && sub && !/under/.test(n)) { u = Math.max(u, sup.d + 0.3735 * s); w = Math.max(w, sub.a > 0.8 ? sub.t - 0.227 * s : sub.a - 0.26 * s); }
    return join([x, sup ? { a: u + sup.a, t: u + sup.t, d: sup.d - u } : x, sub ? { a: sub.a - w, t: sub.t - w, d: sub.d + w } : x]);
  }
  if (n === 'mtable') {
    const rows = kids.map((r) => join([...r.children].map((k) => go(k)))); let y = 0; const at = rows.map((r, i) => (y += i ? Math.max(1.1733 * s + 0.95 * (r.t - 0.821 * s) + 0.15 * rows[i - 1].d, rows[i - 1].d + r.t + 0.15 * s) : 0)), last = rows.length - 1, up = rows[0].a, down = at[last] + rows[last].d, mid = 0.2856 * s + (up + down) / 2;
    [...kids].forEach((r, i) => [...r.children].forEach((k) => { const q = k.firstElementChild; if (q?.localName === 'mpadded') set(q, `${n4((i ? at[i] - at[i - 1] - rows[i - 1].d : rows[0].a) / s)} ${n4(rows[i].d / s)}`); }));
    return { a: mid, t: mid + rows[0].t - rows[0].a, d: up + down - mid };
  }
  if (n === 'mpadded') { const x = join(kids.map((k) => go(k))); const low = e.classList.contains('low'); set(e, `${n4(low ? Math.min(x.a / s, 0.58) : x.a / s)} ${n4(low ? Math.min(x.d / s, 0.04) : x.d / s)}`); return x; }
  const v = kids.map((k) => (k.localName === 'mo' && k.getAttribute('stretchy') === 'true' ? null : go(k)));
  // Next to a fraction, or to something in tall brackets, there is a thin space.
  if (solo || !o.i) {
    const deep = (k) => k.localName === 'mfrac' || (k.localName === 'mrow' && +(k.firstElementChild?.dataset[solo ? 'd' : 'i'] || '0').split(' ')[0] > 0 && k.firstElementChild.localName === 'mo'), stop = (k) => k.localName === 'mspace' || (k.localName === 'mo' && (/\b(rel|bin|nary)\b/.test(k.getAttribute('class') || '') || '()[]{}|⟨⟩⌈⌉⌊⌋‖'.includes(k.textContent))) || !!k.querySelector?.(':scope > .nary');
    kids.forEach((k, j) => { const b = kids[j - 1]; if (b && (deep(b) || deep(k)) && !stop(b) && !stop(k)) k.classList.add(solo ? 'gapd' : 'gapi'); });
  }
  if (v.includes(null)) {
    const x = join(v.filter(Boolean)), want = (2 * Math.max(x.a - 0.2856 * s, x.d + 0.2856 * s)) / s, H = HEIGHTS['(']; let i = 0; while (i < 7 && H[i] < want * 0.795) i++;
    kids.forEach((k, j) => { if (!v[j]) set(k, `${i ? H[i] : 0} ${(HEIGHTS.width[{ ')': '(', ']': '[', '}': '{' }[k.textContent] || k.textContent] || HEIGHTS.width['('])[i]}`); });
    const h = H[i] * s; return { small: !i, f: x.f, a: Math.max(x.a, 0.2856 * s + h / 2), t: Math.max(x.t, i ? 0.2856 * s + h / 2 + 0.1 * s : 0), d: Math.max(x.d, h / 2 - 0.2856 * s) };
  }
  return v.length === 1 ? v[0] : join(v);
}
/** Gives a drawn equation the heights that belong to where it stands: in a line of text, or alone. */
export function setMath(e, solo) {
  for (const k of e.querySelectorAll('[data-i]')) {
    const [a, b] = k.dataset[solo ? 'd' : 'i'].split(' ').map(Number);
    if (k.localName === 'mo') { k.setAttribute('stretchy', a ? 'true' : 'false'); if (a) { k.setAttribute('minsize', `${a - 0.004}em`); k.setAttribute('maxsize', `${a - 0.004}em`); } k.style.width = `${b}em`; } else { k.setAttribute('height', `${a}em`); k.setAttribute('depth', `${b}em`); }
  }
}
/** Sizes and side spaces of an equation, as Word sets them: `i` classes for one in a line of text, `d` classes for one on its own line. */
export function fitMath(root) {
  const cls = (e, ...c) => e.classList.add(...c), big = (e) => e.localName === 'mfrac' && e.firstElementChild?.localName === 'mstyle';
  for (const k of root.querySelectorAll('mi')) if (RELATED.includes(k.textContent) && k.textContent) { const q = document.createElementNS(k.namespaceURI, 'mo'); q.textContent = k.textContent; k.replaceWith(q); }
  const walk = (e, li, ld, g) => {
    const t = e.localName, kids = [...e.children], sub = (k, i, d, now) => { cls(k, `i${Math.min(i, 2)}`, `d${Math.min(d, 2)}`); if (now) cls(k, 'g'); walk(k, i, d, now); };
    const wrap = (k) => { const q = document.createElementNS(e.namespaceURI, 'mpadded'); if (k.length) { k[0].before(q); q.append(...k); } else e.append(q); return q; };
    if (t === 'mtd' && kids[0]?.localName !== 'mpadded') kids.splice(0, kids.length, wrap(kids));
    if (t === 'mfrac') { if (ld || e.parentNode.closest?.('mfrac')) cls(e, 'small'); return kids.forEach((k) => sub(k, li + 1, ld, g || big(e))); }
    if (t === 'msqrt' && kids[0]?.localName !== 'mpadded') { const q = document.createElementNS(e.namespaceURI, 'mpadded'); q.append(...kids); e.append(q); kids.splice(0, kids.length, q); }
    if (t === 'msqrt' && g) { cls(e, 'root', `i${Math.min(li, 2)}`, `d${Math.min(ld, 2)}`); return kids.forEach((k) => sub(k, li, ld, g)); }
    if (/^m(sub|sup|under|over)/.test(t) && !e.getAttribute('accent')) { if (li === 0 && kids[0].localName === 'mi') cls(kids[0], t === 'msup' ? 'lean2' : t === 'msubsup' ? 'lean1' : 'lean0'); walk(kids[0], li, ld, g); if (/^m(sub|sup|subsup)$/.test(t) && [...kids[0].textContent].length === 1 && kids[0].localName !== 'mpadded' && !'∫∬∮∑∏'.includes(kids[0].textContent)) cls(wrap([kids[0]]), 'low'); return kids.slice(1).forEach((k) => sub(k, li + 1, ld + 1, g)); }
    if (t === 'mroot') { walk(kids[0], li, ld, g); return sub(kids[1], 2, 2, g); }
    if (t === 'mover' && kids[0].localName === 'mi' && [...kids[0].textContent].length === 1) {
      const c = kids[0].textContent, m = { '^': '\u0302', '→': '\u20d7', '¯': '\u0305', '~': '\u0303', '˙': '\u0307' }[kids[1].textContent] || kids[1].textContent; pen.font = '1000px "Cambria Math"'; const wide = pen.measureText(strong(c, true)).width / 1000, q = document.createElementNS(e.namespaceURI, 'mrow'), up = Math.max(0, ink(c)[0] - 0.4766);
      kids[1].textContent = m; kids[1].setAttribute('stretchy', 'false'); kids[1].setAttribute('lspace', '0'); kids[1].setAttribute('rspace', '0'); kids[1].style.cssText = `width:0;transform:translate(${n4(0.05 - wide / 2 + (m === '\u20d7' ? -0.166 : 0.141))}em,${n4(-up)}em)`; cls(kids[1], 'over'); e.replaceWith(q); q.append(...kids); return;
    }
    if (t === 'mover') { kids[1].setAttribute('stretchy', kids[0].textContent.length > 1 ? 'true' : 'false'); kids[1].setAttribute('lspace', '0'); kids[1].setAttribute('rspace', '0'); return walk(kids[0], li, ld, g); }
    if (t === 'mi' && li === 0 && [...e.textContent].length === 1 && /\p{L}/u.test(e.textContent)) { const q = e.nextElementSibling; if (q?.localName !== 'mi' || !/\p{L}/u.test(q.textContent)) cls(e, 'lean'); }
    if (t === 'mtext' && !e.textContent.trim() && e.previousElementSibling?.textContent === ',' && !/\u2009/.test(e.textContent)) e.textContent = '';
    if (t === 'mo') {
      const c = e.textContent, sign = e.getAttribute('form') === 'prefix', none = () => { e.setAttribute('lspace', '0'); e.setAttribute('rspace', '0'); };
      if ('∫∬∮∑∏'.includes(c)) { none(); cls(e, 'nary'); if (/^m(sub|sup|under|over)/.test(e.parentNode.localName)) cls(e.parentNode, 'hasnary'); }
      else if (RELATED.includes(c) || JOINING.includes(c)) { none(); if (!sign) cls(e, RELATED.includes(c) ? 'rel' : 'bin', li ? 'in1' : 'in0', ld ? 'on1' : 'on0'); }
      else if ('()[]{}|⟨⟩⌈⌉⌊⌋‖'.includes(c)) { none(); if (!e.hasAttribute('stretchy') && [...e.parentNode.children].some((k) => k.localName === 'mtable')) e.setAttribute('stretchy', 'true'); }
    }
    kids.forEach((k) => walk(k, li, ld, g));
  };
  walk(root, 0, 0, false);
}
let blank;
/** An equation is shown in pieces that end after a sign, as Word carries a long one over to the next line there. */
function pieces(m, pt) {
  const top = m.children.length === 1 && m.firstElementChild.localName === 'mrow' ? m.firstElementChild : m, kids = [...top.children], out = [[]], NS = m.namespaceURI;
  kids.forEach((k, i) => {
    out[out.length - 1].push(k); if (k.localName !== 'mo' || !i || i === kids.length - 1 || k.getAttribute('form') === 'prefix') return;
    const c = k.textContent, room = RELATED.includes(c) ? 5 / 18 : JOINING.includes(c) ? 4 / 18 : 0; if (!room) return;
    k.setAttribute('form', 'infix'); k.classList.remove('in0', 'on0'); k.classList.add(room > 0.25 ? 'relend' : 'binend'); out[out.length - 1].room = room; out.push([]);
  });
  if (blank == null) { pen.font = '1000px "Cambria Math"'; blank = pen.measureText(' ').width / 1000; }
  return out.filter((q) => q.length).flatMap((q) => { const x = document.createElementNS(NS, 'math'), row = document.createElementNS(NS, 'mrow'); row.append(...q); const pad = document.createElementNS(NS, 'mpadded'); pad.append(row); x.append(pad); for (const solo of [false, true]) { const z = measure(row, { solo, pt, i: 0, g: false }); pad.dataset[solo ? 'd' : 'i'] = `${n4(z.t - 0.0345)} ${n4(z.d + 0.0345)}`; } return q.room ? [x, el('span', { className: 'mgap', style: `word-spacing:${n4(q.room - blank)}em`, textContent: ' ' })] : [x]; });
}
/** Gets every font and equation of a document ready at once, so that its pages are set out only once. */
export async function ready(doc) {
  const want = new Set(), fonts = new Set(['Calibri']), walk = (x) => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === 'object') for (const k in x) { const v = x[k]; if (typeof v === 'string') { if (k === 'math' && !mathCache.has(v)) want.add(v); else if (k === 'font' && v) fonts.add(v); } else if (v && typeof v === 'object') walk(v); } };
  walk(doc.blocks); walk(doc.styles); quiet = true; for (const f of fonts) lineRatio(f);
  try { await Promise.all([...fonts].map(tune)); } finally { quiet = false; }
  if (!want.size) return; const list = [...want];
  try { (await window.__TAURI__.core.invoke('equations', { list })).forEach((x, i) => mathCache.set(list[i], x)); } catch { /* each is asked for on its own instead */ }
}
async function paintMath(e, tex, bold, pt) {
  let x = mathCache.get(tex);
  if (x == null) {
    e.textContent = tex;
    try { x = await window.__TAURI__.core.invoke('equation', { tex }); } catch { x = ''; }
    mathCache.set(tex, x);
    if (e.live || !J(e, 'r').math || J(e, 'r').math !== tex) return;
  }
  if (x) {
    const m = new DOMParser().parseFromString(x, 'application/xml').documentElement;
    const own = document.importNode(m, true);
    if (bold) for (const q of own.querySelectorAll('mi,mn,mtext')) q.textContent = strong(q.textContent, q.localName === 'mi' && [...q.textContent].length === 1);
    fitMath(own); e.classList.toggle('mbold', !!bold); e.replaceChildren('\u2060', ...pieces(own, pt), '\u2060'); setMath(e, e.classList.contains('solo'));
  } else e.textContent = tex;
}
export function placeObject(e, o) {
  e.dataset.wrap = o.wrap || 'inline';
  // The room a turned object needs is the box around its corners.
  const a = ((o.rot || 0) * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)), d = o.data || {};
  e.style.cssText = `width:${n(o.w * c + o.h * s)}pt;height:${n(o.w * s + o.h * c)}pt;`;
  if (/front|behind|both/.test(o.wrap)) e.style.cssText += `left:${n(o.x || 0)}pt;top:${n(o.y || 0)}pt;z-index:${o.wrap === 'front' ? 100 + (o.z || 0) : o.wrap === 'both' ? 1 : -1};`;
  if (o.kind === 'image' && (o.wrap || 'inline') === 'inline') e.style.verticalAlign = `${n(J(e, 'r').pos || 0)}pt`; // pictures stand on the line, as in Word
  if (o.rx || o.ry || o.ax || o.ay) hooks.anchor?.(e, o);
  let inner = hooks.object(o);
  if (o.crop?.length === 4 && o.kind === 'image') {
    const [l, t, r, b] = o.crop, w = o.w / Math.max(0.01, 1 - l - r), h = o.h / Math.max(0.01, 1 - t - b), pic = inner;
    pic.style.cssText = `position:absolute;left:${n(-l * w)}pt;top:${n(-t * h)}pt;width:${n(w)}pt;height:${n(h)}pt;max-width:none;`;
    inner = el('span', { className: 'cropped' }, pic);
  }
  if (o.poly?.length > 2 && /left|right/.test(o.wrap)) { const pt = o.poly.map(([x, y]) => `${n(x * 100)}% ${n(y * 100)}%`).join(','); e.style.cssText += `shape-outside:polygon(${pt}) content-box;shape-margin:6pt;margin:0;`; }
  inner.style.cssText += `;width:${n(o.w)}pt;height:${n(o.h)}pt;`;
  if (o.kind === 'image') { if (d.geom) inner.style.borderRadius = d.geom === 'ellipse' ? '50%' : `${n(Math.min(o.w, o.h) * 0.167)}pt`; if (d.lw) inner.style.outline = `${n(d.lw)}pt solid ${d.line || '#1f2523'}`; if (d.shadow) inner.style.boxShadow = '3pt 3pt 6pt rgb(0 0 0/.4)'; }
  if (o.rot || o.fh || o.fv) inner.style.transform = `${o.rot ? `translate(-50%,-50%) rotate(${o.rot}deg)` : ''} ${o.fh || o.fv ? `scale(${o.fh ? -1 : 1},${o.fv ? -1 : 1})` : ''}`;
  e.classList.toggle('turned', !!o.rot);
  if (o.alt) { inner.setAttribute('aria-label', o.alt); inner.setAttribute('role', 'img'); }
  e.replaceChildren(inner);
}
export function blobOf(src) {
  if (!src?.startsWith('data:')) return src || '';
  if (!blobs.has(src)) {
    const [h, b] = src.split(',');
    const bytes = Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
    blobs.set(src, URL.createObjectURL(new Blob([bytes], { type: h.slice(5).split(';')[0] })));
  }
  return blobs.get(src);
}

/* ---------- paragraphs, tables ---------- */

export function dressP(p, d) {
  d = clean(d);
  if (!d.lvl) delete d.lvl;
  if (!d.pb) delete d.pb;
  if (!d.cb) delete d.cb;
  for (const k of ['nl', 'nh']) if (!d[k]) delete d[k];
  delete d.runs; delete d.k;
  p.dataset.p = JSON.stringify(d);
  const style = styleOf(d.style);
  p.dataset.s = style.id;
  let own = d;
  if (d.list) own = { ...d, il: d.il ?? 36 + 36 * (d.lvl || 0), fi: d.fi ?? -18 };
  p.style.cssText = paraCss(own, style.font || styleOf('Normal').font || 'Calibri');
  if (d.list) p.style.setProperty('--hang', `${n(Math.max(-own.fi, 0))}pt`);
  p.dir = d.rtl ? 'rtl' : '';
  if (!d.rtl) p.removeAttribute('dir');
  for (const [k, v] of [['list', d.list], ['gen', d.gen], ['pb', d.pb && 1], ['sec', d.sec && 1], ['pc', d.pc && 1], ['pm', d.pm && (d.pm.del ? 'del' : 'ins')], ['ctl', d.ctl?.i], ['cb', d.cb && 1], ['drop', d.drop], ['top0', d.top0 && d.pb && 1], ['tabs', d.tabs?.length && 1]]) {
    if (v) p.dataset[k] = v; else delete p.dataset[k];
  }
  if (d.drop) p.style.setProperty('--drop', d.drop);
  if (d.drop && d.dst?.color) p.style.setProperty('--dropc', colour(d.dst.color)); else p.style.removeProperty('--dropc');
  if (!d.list) delete p.dataset.mk;
  return strut(p);
}
/** Word makes a line as tall as what is on it; the browser never makes it lower than the paragraph's own font. So that font follows the text. */
export function strut(p) {
  if (p.className === 'tail' && p.textContent) p.classList.remove('tail');
  let small = Infinity, big = 0, face = '', mixed = false, pic = 0; const st = styleOf(p.dataset.s), base = st.size || 11;
  for (const c of p.childNodes) {
    if (c.nodeType === 3 ? !c.data : c.nodeType !== 1 || c.classList.contains('bm') || c.nodeName === 'BR') continue;
    const r = c.nodeType === 1 && c.dataset.r ? J(c, 'r') : {}; if (r.va) continue;
    if (/^ +$/.test(c.textContent)) { if (!r.size) mixed = true; continue; }
    if (r.obj) { if ((c.dataset.wrap || 'inline') === 'inline') pic = Math.max(pic, (r.size || base) * lineRatio(r.font || st.font || 'Calibri')); continue; }
    if (!r.size) mixed = true;
    const s = r.size || base; small = Math.min(small, s); if (s > big) { big = s; face = r.font || ''; }
  }
  // A picture alone on its line sets the height, with only the extra line spacing under it.
  const alone = pic && small === Infinity, d = alone && J(p, 'p'), lh = alone && d.lp == null && d.la == null ? d.lh ?? (st.lp == null && st.la == null ? st.lh ?? 1 : 1) : 1;
  if (alone && lh > 1) p.style.setProperty('--pe', `${n((lh - 1) * pic)}pt`); else p.style.removeProperty('--pe');
  p.classList.toggle('pic', !!alone);
  if (small === base) small = Infinity;
  p.classList.toggle('mix', mixed && small < Infinity);
  if (mixed && small < Infinity) for (const c of [...p.childNodes]) if (c.nodeType === 3 && c.data) { const s = el('span'); s.dataset.r = '{}'; if (/^ +$/.test(c.data)) s.style.lineHeight = 0; c.before(s); s.append(c); }
  const exact = /--lf:\s*[\d.]/.test(p.style.cssText), size = small === Infinity ? 0 : exact && big ? big : small, s = p.style;
  if (exact && big && !/background|border/.test(p.style.cssText)) { const lp = parseFloat(s.getPropertyValue('--lf')), m = metrics(face || styleOf(p.dataset.s).font || 'Calibri'); s.top = `${n(lp * 0.3 - ((m.a - m.d) / 2) * big)}pt`; } else if (exact) s.top = '';
  if (size) { s.fontSize = `${n(size)}pt`; s.setProperty('--ms', `${n(base)}pt`); if (exact && face) s.fontFamily = family(face); else if (s.fontFamily) s.fontFamily = ''; }
  else if (s.fontSize) { s.fontSize = ''; s.fontFamily = ''; s.removeProperty('--ms'); }
  if (!p.classList.length) p.removeAttribute('class');
  return p;
}
// Word lets a wide space hang over the end of a line, as it does ordinary spaces; the browser moves the word before it down.
// So the wide space is drawn with no width, and the ordinary space after it is drawn that much wider.
function hung(r, font) {
  if (isAtom(r) || r.sp || !r.t?.includes('\u2003 ')) return [renderRun(r)];
  const part = (t, k) => { const e = dress(el('span', { textContent: t, className: k + (font === 'Calibri' ? ' cal' : '') }), { ...r, t }); return e; };
  return r.t.split(/(\u2003 )/).filter(Boolean).flatMap((t) => (t === '\u2003 ' ? [part('\u2003', 'ez'), part(' ', 'es')] : [renderRun({ ...r, t })]));
}
/** A pair that editing has broken up goes back to plain drawing. */
export function unhang(root) {
  for (const e of root.querySelectorAll('.ez, .es')) {
    const z = e.classList.contains('ez'), o = z ? e.nextSibling : e.previousSibling;
    if (e.textContent !== (z ? '\u2003' : ' ') || !o?.classList?.contains(z ? 'es' : 'ez') || o.textContent !== (z ? ' ' : '\u2003') || o.style.fontSize !== e.style.fontSize) { e.classList.remove('ez', 'es', 'cal'); if (!e.classList.length) e.removeAttribute('class'); }
  }
}
export function renderP(d) {
  const p = dressP(el('p'), d);
  for (const r of d.runs || []) p.append(...(d.gen && !d.tabs?.length && !r.f && r.t?.includes('\t') ? [leader(r)] : splitTabs(r).flatMap((q) => hung(q, r.font || styleOf(d.style).font || 'Calibri'))));
  return settle(p);
}
// "Title <tab> 4" in a contents list: the tab stretches and carries the dots.
function leader(r) {
  const f = document.createDocumentFragment();
  r.t.split('\t').forEach((t, i) => {
    if (i) f.append(el('span', { className: 'lead', textContent: '\t' }));
    if (t) f.append(renderRun({ ...r, t }));
  });
  return f;
}
/** Keep an empty paragraph (or one ending in a line break) tall enough to click. */
export function settle(p) {
  for (const b of p.querySelectorAll(':scope > br.ph')) b.remove();
  const last = [...p.childNodes].reverse().find((c) => c.nodeType !== 3 || c.data);
  if (!last || last.nodeName === 'BR' || (!p.textContent && !p.querySelector('.obj,.math,.noteref'))) p.append(el('br', { className: 'ph' }));
  return strut(p);
}
export function renderBlocks(blocks) {
  const f = document.createDocumentFragment();
  let next = {};
  for (const b of blocks) {
    if (b.k === 'table') { f.append(renderTable(b)); continue; }
    // Page breaks inside a paragraph become "start on a new page" on what follows.
    let cur = { ...b, ...next, runs: [] };
    next = {};
    const parts = [cur];
    for (const r of b.runs || []) {
      if (r.br === 'page' || r.br === 'column') {
        const flag = r.br === 'page' ? { pb: true } : { cb: true };
        if (!cur.runs.length && r.br === 'column') { cur.cb = true; continue; }
        cur = { ...b, pb: false, top0: false, drop: null, dst: null, ...flag, runs: [] };
        parts.push(cur);
      } else cur.runs.push(r);
    }
    if (parts.length > 1 && !cur.runs.length) { next = cur.pb ? { pb: true } : { cb: true }; parts.pop(); }
    f.append(...parts.map(renderP));
  }
  if (next.pb || next.cb) f.append(renderP(next));
  return f;
}
/** A row added or deleted while changes are tracked. */
export function markRow(tr, m) { if (m?.ins || m?.del) { tr.dataset.tr = JSON.stringify(m); tr.dataset.trk = m.del ? 'del' : 'ins'; } else { delete tr.dataset.tr; delete tr.dataset.trk; } }
export function renderTable(t) {
  const { rows, cols, k, rh, ns, rt, ...d } = t;
  const e = el('table');
  e.append(el('colgroup'), el('tbody'));
  setCols(e, cols?.length ? cols : [100]);
  dressTable(e, d);
  for (const r of rows) {
    const tr = el('tr');
    for (const c of r) {
      const td = dressCell(el('td'), c);
      td.append(renderBlocks(c.blocks?.length ? c.blocks : [{ k: 'p' }])); if (td.lastElementChild.nodeName !== 'P') td.append(renderP({})); // a cell always ends in a paragraph
      tr.append(td);
    }
    e.tBodies[0].append(tr);
    const h = rh?.[e.tBodies[0].rows.length - 1]; if (h) { tr.dataset.h = h; tr.style.height = `${Math.abs(h)}pt`; }
    if (ns?.[e.tBodies[0].rows.length - 1]) tr.dataset.ns = 1;
    markRow(tr, rt?.[e.tBodies[0].rows.length - 1]);
  }
  return edges(e);
}
/**
 * Word draws the lines between rows inside the margins and only the outer ones on top; the browser adds them all, rounded to whole dots.
 * The padding is worked out so that a row comes to the height Word gives it, at any zoom.
 */
export function edges(t) {
  const rows = [...t.rows], key = t.dataset.t + rows.map((r) => [...r.cells].map((c) => `${c.dataset.c},${c.colSpan},${c.rowSpan}`).join('|')).join('/');
  for (const r of rows) for (const c of r.cells) { const l = c.lastElementChild; if (l?.nodeName === 'P') l.classList.toggle('tail', l.previousElementSibling?.nodeName === 'TABLE' && !l.textContent && !l.querySelector(':scope > :not(br)')); }
  // A row whose text stays with the next paragraph stays with the next row.
  const kept = (r) => { const p = r.cells[0]?.querySelector(':scope > p'); return !!p && (p.dataset.p.includes('"kn":true') || (!p.dataset.p.includes('"kn":false') && !!styleOf(p.dataset.s).kn)); };
  for (const r of rows) r.toggleAttribute('data-kn', kept(r)); t.toggleAttribute('data-kn', !!rows.length && kept(rows[rows.length - 1]));
  const top = t.hasAttribute('data-header') ? J(t, 't').hr || 1 : 0; rows.forEach((r, i) => { if (i < top) r.removeAttribute('data-bn'); else r.dataset.bn = ((i - top) % 2) + 1; });
  if (t.edged === key) return t; t.edged = key;
  const d = J(t, 't'), kind = d.border || 'grid', lw = d.lw || (d.lw === undefined ? 0.75 : 0.5), base = d.pad?.length === 4 ? d.pad : [0, 5.4, 0, 5.4], grid = rows.map(() => []), all = [];
  rows.forEach((r, y) => { let x = 0; for (const c of r.cells) { while (grid[y][x]) x++; const q = { c, x, y, w: c.colSpan, h: c.rowSpan, d: J(c, 'c') }; all.push(q); for (let j = y; j < Math.min(rows.length, y + q.h); j++) for (let i = x; i < x + q.w; i++) grid[j][i] = q; x += q.w; } });
  const wide = Math.max(0, ...grid.map((g) => g.length));
  const own = (q, k) => { if (!q) return 0; const e = q.d.bd?.[k]; if (e) return e.s === 'none' ? 0 : thick(e); const out = { t: q.y === 0, b: q.y + q.h >= rows.length, l: q.x === 0, r: q.x + q.w >= wide }[k]; return kind === 'grid' || (kind === 'lines' && (k === 't' || k === 'b')) || (kind === 'box' && out) ? lw : 0; };
  const over = (q, k) => { let m = own(q, k); const s = { t: 'b', b: 't', l: 'r', r: 'l' }[k]; if (k === 't' || k === 'b') for (let i = q.x; i < q.x + q.w; i++) m = Math.max(m, own(grid[k === 't' ? q.y - 1 : q.y + q.h]?.[i], s)); else for (let j = q.y; j < q.y + q.h; j++) m = Math.max(m, own(grid[j]?.[k === 'l' ? q.x - 1 : q.x + q.w], s)); return m; };
  const tops = rows.map(() => 0), above = rows.map(() => 0), below = rows.map(() => 0); for (const q of all) { const m = q.d.pad?.length === 4 ? q.d.pad : base, e = Math.min(rows.length, q.y + q.h) - 1; above[q.y] = Math.max(above[q.y], m[0]); below[e] = Math.max(below[e], m[2]); } // the largest margin holds for the whole row
  for (const q of all) q.e = ['t', 'r', 'b', 'l'].map((k) => over(q, k)); for (const q of all) tops[q.y] = Math.max(tops[q.y], q.e[0]);
  // A line that only the lower cell asks for takes room of its own; one that the row above draws lies inside the margin.
  const lone = rows.map(() => 0); for (const q of all) if (q.y) { let up = 0; for (let i = q.x; i < q.x + q.w; i++) up = Math.max(up, own(grid[q.y - 1]?.[i], 'b')); if (!up) lone[q.y] = Math.max(lone[q.y], own(q, 't')); }
  const foot = Math.max(0, ...all.filter((q) => q.y + q.h >= rows.length).map((q) => q.e[2]));
  const half = (w) => (w ? `${dots(w)} / 2` : '0px');
  for (const q of all) {
    const m = q.d.pad?.length === 4 ? q.d.pad : base, [bt, br, bb, bl] = q.e, under = below[Math.min(rows.length, q.y + q.h) - 1];
    if (!(bt || br || bb || bl || tops[q.y] || m[0] !== above[q.y] || m[2] !== under || (foot && q.y + q.h >= rows.length))) continue;
    const first = q.y === 0, last = q.y + q.h >= rows.length, low = last && foot ? `${n(under + foot)}pt - ${half(foot)} - ${half(bb)}` : bb ? `${n(under)}pt - ${half(bb)}` : `${n(under)}pt`, tp = tops[q.y];
    const head = first ? `${n(above[q.y] + tp)}pt - ${half(tp)}` : `${n(lone[q.y] ? above[q.y] + lone[q.y] : Math.max(above[q.y], tp))}pt${tp ? ` - max(0px, ${half(tp)} - ${n(below[q.y - 1] + above[q.y - 1])}pt)` : ''}`;
    q.c.style.padding = `max(0px, ${head} - ${half(bt)}${bb || (last && foot) ? ` + min(0px, ${low})` : ''}) max(0px, ${n(m[1])}pt - ${half(br)}${q.x + q.w >= wide ? ` - ${half(br)}` : ''}) max(0px, ${low}) max(0px, ${n(m[3])}pt - ${half(bl)}${q.x ? '' : ` - ${half(bl)}`})`;
  }
  return t;
}
export function dressTable(e, d) {
  e.dataset.t = JSON.stringify(clean(d));
  e.dataset.border = d.border || 'grid';
  e.dataset.align = d.align || 'left';
  for (const [k, v] of [['header', d.header], ['total', d.total], ['bands', d.bands], ['firstcol', d.firstcol]]) e.toggleAttribute(`data-${k}`, !!v);
  if (d.ts) e.dataset.ts = d.ts; else delete e.dataset.ts;
  const st = d.ts && D.doc.tstyles?.find((s) => s.id === d.ts);
  e.style.setProperty('--line', d.color ? colour(d.color) : st?.color ? colour(st.color) : '#8a8f8c');
  if (d.bs) e.style.setProperty('--ls', d.bs); else e.style.removeProperty('--ls');
  e.style.setProperty('--lw', dots(d.lw || (d.lw === undefined ? 0.75 : 0.5)));
  e.style.marginLeft = d.il && (d.align || 'left') === 'left' ? `calc(${n(d.il)}pt + var(--cl, 0px))` : '';
  e.style.maxWidth = d.il < 0 && (d.align || 'left') === 'left' ? `calc(100% + ${n(-d.il)}pt)` : '';
  if (d.pad?.length === 4) e.style.setProperty('--pad', d.pad.map((v) => `${n(v)}pt`).join(' ')); else e.style.removeProperty('--pad');
  if (d.rtl) e.dir = 'rtl'; else e.removeAttribute('dir');
  if (d.alt) e.setAttribute('aria-label', d.alt); else e.removeAttribute('aria-label');
  return e;
}
/** A line's width in whole dots of the screen or the page, never less than one. */
const dots = (w) => `max(1px / var(--k, 1), round(${n(w)}pt, 1px / var(--k, 1)))`;
/** How much room a line takes. The width of a double line is that of each stroke, with a gap as wide between them. */
const thick = (e) => (e.s === 'double' ? Math.max((e.w || 0.5) * 3, 1.5) : Math.max(e.w || 0.5, 0.25));
export function dressCell(td, c) {
  if (c.cs > 1) td.colSpan = c.cs; else td.removeAttribute('colspan');
  if (c.rs > 1) td.rowSpan = c.rs; else td.removeAttribute('rowspan');
  td.style.background = c.shade ? colour(c.shade) : '';
  td.style.verticalAlign = c.va || '';
  for (const [k, side] of [['t', 'top'], ['r', 'right'], ['b', 'bottom'], ['l', 'left']]) {
    const e = c.bd?.[k];
    if (e) td.style.setProperty(`border-${side}`, e.s === 'none' ? 'none' : `${dots(thick(e))} ${LINE[e.s] || 'solid'} ${e.c ? colour(e.c) : '#1f2523'}`, 'important'); else td.style.removeProperty(`border-${side}`);
  }
  const own = td.closest('table'); if (own) own.edged = null;
  td.style.padding = c.pad?.length === 4 ? c.pad.map((v) => `${n(v)}pt`).join(' ') : '';
  td.style.writingMode = c.dir ? (c.dir === 'bt' ? 'sideways-lr' : 'vertical-rl') : '';
  td.dataset.c = JSON.stringify(clean({ shade: c.shade, va: c.va, bd: c.bd && Object.keys(clean(c.bd)).length ? clean(c.bd) : null, pad: c.pad, dir: c.dir }));
  return td;
}
export function setCols(t, cols) {
  t.querySelector('colgroup').replaceChildren(...cols.map((w) => el('col', { style: `width:${n(w)}pt` })));
  t.dataset.cols = JSON.stringify(cols.map(n));
  t.style.width = `${n(cols.reduce((a, b) => a + b, 0))}pt`;
}
export const getCols = (t) => JSON.parse(t.dataset.cols);

/* ---------- page -> model ---------- */

export function readRun(c) {
  if (c.nodeType === 3) return c.data ? { t: c.data } : null;
  if (c.nodeName === 'BR') return c.classList.contains('ph') ? null : { br: c.classList.contains('np') ? 'para' : 'line' };
  if (c.nodeType !== 1) return null;
  const r = J(c, 'r');
  if (c.classList.contains('atom')) return r.f ? { ...r, t: c.dataset.t ?? c.textContent } : r;
  return c.textContent ? { ...r, t: c.textContent } : null;
}
export function readP(p) {
  const { cb, ...d } = J(p, 'p');
  d.runs = [];
  for (const c of p.childNodes) {
    const r = readRun(c), l = d.runs[d.runs.length - 1]; if (!r) continue;
    // Tabs are separate on the page; in the file they rejoin the text around them.
    if (l && l.t != null && r.t != null && !isAtom(l) && !isAtom(r) && !l.br && !r.br && JSON.stringify({ ...l, t: 0 }) === JSON.stringify({ ...r, t: 0 })) l.t += r.t; else d.runs.push(r);
  }
  if (cb) d.runs.unshift({ br: 'column' });
  return { k: 'p', ...d };
}
export function readTable(t) {
  const rh = [...t.rows].map((r) => +r.dataset.h || 0), ns = [...t.rows].map((r) => !!r.dataset.ns), rt = [...t.rows].map((r) => (r.dataset.tr ? JSON.parse(r.dataset.tr) : null));
  return { k: 'table', ...J(t, 't'), ...(rh.some(Boolean) ? { rh } : {}), ...(ns.some(Boolean) ? { ns } : {}), ...(rt.some(Boolean) ? { rt } : {}), cols: getCols(t), rows: [...t.rows].map((r) => [...r.cells].map((c) => clean({ ...J(c, 'c'), cs: c.colSpan > 1 ? c.colSpan : null, rs: c.rowSpan > 1 ? c.rowSpan : null, blocks: readBlocks(c) }))) };
}
export function readBlocks(root) {
  const o = [];
  for (const c of root.children) {
    if (c.nodeName === 'P') o.push(readP(c));
    else if (c.nodeName === 'TABLE') o.push(readTable(c));
    else if (c.matches('.sec,.run')) o.push(...readBlocks(c));
  }
  return o;
}
export const textOf = (runs) => (runs || []).map((r) => r.t || (r.br ? '\n' : '')).join('');
