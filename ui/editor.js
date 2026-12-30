// The editing engine. Positions are {p, o}: a paragraph and an offset inside it,
// where each character counts 1 and each object, field or line break counts 1.
import { D, el, J, clean, dress, dressP, edges, strut, unhang, renderBlocks, renderP, renderRun, readBlocks, readP, readRun, settle, renumber, styleOf, isAtom, splitTabs, hooks } from './model.js';

export const E = { body: null, root: null, pending: null, pendingAt: null, painter: null, author: '', smart: true, locked: false, cells: null, onEraseCells: null };
const listeners = { change: [], select: [], undo: [] };
export const on = (k, f) => listeners[k].push(f);
const fire = (k, ...a) => listeners[k].forEach((f) => f(...a));

/* ---------- positions ---------- */

const len = (c) => (c.nodeType === 3 ? c.length : c.nodeName === 'BR' ? (c.classList.contains('ph') ? 0 : 1) : c.classList?.contains('atom') ? 1 : c.textContent.length);
export const plen = (p) => [...p.childNodes].reduce((s, c) => s + len(c), 0);
export const paraOf = (n) => (n?.nodeType === 1 ? n : n?.parentElement)?.closest?.('p') || null;
export const ptext = (p) => [...p.childNodes].map((c) => (c.nodeType === 3 ? c.data : c.nodeName === 'BR' ? (c.classList.contains('ph') ? '' : '\n') : c.classList.contains('atom') ? '\ufffc' : c.textContent)).join('');

function locate(node, off) {
  let p = paraOf(node);
  if (!p || !E.root.contains(p)) {
    // Between blocks: take the nearest paragraph.
    if (!E.root.contains(node)) return null;
    const kid = node.childNodes[off] || node.childNodes[off - 1] || node;
    const all = kid.nodeName === 'P' ? [kid] : kid.querySelectorAll?.('p');
    if (all?.length) return node.childNodes[off] ? { p: all[0], o: 0 } : { p: all[all.length - 1], o: plen(all[all.length - 1]) };
    p = E.root.querySelector('p');
    return p && { p, o: 0 };
  }
  let o = 0;
  if (node === p) {
    for (let i = 0; i < off && i < p.childNodes.length; i++) o += len(p.childNodes[i]);
    return { p, o };
  }
  let kid = node;
  while (kid.parentNode !== p) kid = kid.parentNode;
  for (let c = kid.previousSibling; c; c = c.previousSibling) o += len(c);
  if (kid.classList?.contains('atom')) return { p, o: o + (off > 0 ? 1 : 0) };
  if (node.nodeType === 3) o += off;
  else if (kid.nodeType === 1 && kid.nodeName !== 'BR') for (let i = 0; i < off; i++) o += node.childNodes[i]?.textContent.length || 0;
  return { p, o: Math.min(o, plen(p)) };
}
export function dom({ p, o }) {
  let left = o;
  for (const c of p.childNodes) {
    const l = len(c);
    if (left <= l && l > 0) {
      if (c.nodeType === 3) return [c, left];
      if (c.nodeName !== 'BR' && !c.classList.contains('atom')) return [c.firstChild, left];
      const i = [...p.childNodes].indexOf(c);
      if (left === 0) return [p, i];
      if (c.nextSibling?.nodeType === 3) return [c.nextSibling, 0];
      return [p, i + 1];
    }
    left -= l;
  }
  return [p, p.lastChild?.classList?.contains('ph') ? p.childNodes.length - 1 : p.childNodes.length];
}
const before = (a, b) => (a.p === b.p ? a.o <= b.o : !!(a.p.compareDocumentPosition(b.p) & 4));

let last = null;
export function getSel() {
  const s = getSelection();
  if (s.rangeCount && E.root?.contains(s.anchorNode)) {
    const a = locate(s.anchorNode, s.anchorOffset);
    const f = s.isCollapsed ? a : locate(s.focusNode, s.focusOffset) || a;
    if (a && f) last = mk(a, f);
  }
  if (!last || !E.root.contains(last.a.p)) {
    const p = E.root.querySelector('p');
    last = mk({ p, o: 0 }, { p, o: 0 });
  }
  const fix = (x) => ({ p: x.p, o: Math.min(x.o, plen(x.p)) });
  return withCells(mk(fix(last.a), fix(last.f)));
}
/** Whole cells can be chosen in any rectangle, which a text selection can't describe. */
function withCells(s) {
  const c = E.cells?.filter((x) => x.isConnected && E.root.contains(x));
  if (!c?.length) { E.cells = null; return s; }
  const all = [...c[c.length - 1].querySelectorAll('p')], a = { p: c[0].querySelector('p'), o: 0 }, f = { p: all[all.length - 1], o: plen(all[all.length - 1]) };
  return { a, f, start: a, end: f, empty: false, cells: c };
}
export function pickCells(cells) { E.cells = cells?.length ? [...cells] : null; fire('select'); }
function mk(a, f) {
  const fwd = before(a, f);
  return { a, f, start: fwd ? a : f, end: fwd ? f : a, empty: a.p === f.p && a.o === f.o };
}
/** A place inside an emoji moves to its end, so that no edit can cut it in half. */
const outside = (x) => { const [n, o] = dom(x); return n.nodeType === 3 && o && /[\udc00-\udfff]/.test(n.data[o] || '') && /[\ud800-\udbff]/.test(n.data[o - 1]) ? { ...x, o: x.o + 1 } : x; };
export function setSel(a, f = a, focus = true) {
  E.cells = null; const one = a === f; a = outside(a); f = one ? a : outside(f);
  last = mk(a, f);
  const [n1, o1] = dom(a), [n2, o2] = dom(f);
  if (focus && document.activeElement !== E.root) E.root.focus({ preventScroll: true });
  getSelection().setBaseAndExtent(n1, o1, n2, o2);
}
export const rangeOf = (a, b) => { const r = document.createRange(); r.setStart(...dom(a)); r.setEnd(...dom(b)); return r; };
export function paras(s = getSel()) {
  if (s.cells) return s.cells.flatMap((c) => [...c.querySelectorAll('p')]);
  if (s.start.p === s.end.p) return [s.start.p];
  const all = [...E.root.querySelectorAll('p')];
  const r = all.slice(all.indexOf(s.start.p), all.indexOf(s.end.p) + 1);
  // Selecting up to the very start of a paragraph doesn't include it.
  if (s.end.o === 0 && r.length > 1) r.pop();
  return r;
}
export function reveal() {
  const s = getSelection();
  if (!s.rangeCount) return;
  let r = s.getRangeAt(0).getBoundingClientRect();
  if (!r.height) r = (paraOf(s.focusNode) || E.root).getBoundingClientRect();
  const d = document.getElementById('desk'), b = d.getBoundingClientRect();
  if (r.bottom > b.bottom - 40) d.scrollTop += r.bottom - b.bottom + 120;
  else if (r.top < b.top + 30) d.scrollTop -= b.top - r.top + 90;
}

/* ---------- history ---------- */

let stack = [], at = -1, timer = 0, saved = 0;
const where = () => { const s = getSel(), all = [...E.root.querySelectorAll('p')]; return [all.indexOf(s.a.p), s.a.o, all.indexOf(s.f.p), s.f.o]; };
function shot() {
  const d = D.doc, marked = hooks.unpush?.();
  const s = { html: E.body.innerHTML, sel: E.root === E.body ? where() : null, side: JSON.stringify({ page: d.page, styles: d.styles, comments: d.comments, hdr: d.hdr, ftr: d.ftr, hdr1: d.hdr1, ftr1: d.ftr1, hdr2: d.hdr2, ftr2: d.ftr2, even: d.even, tstyles: d.tstyles, lists: d.lists, first: d.first, extra: d.extra, lang: d.lang, meta: d.meta }), objs: { ...d.objs } };
  if (marked) hooks.repush?.();
  return s;
}
export function resetHistory() { clearTimeout(timer); timer = 0; stack = [shot()]; at = 0; saved = 0; fire('undo'); }
/** The same writing? The width of a tab and the page number a reference shows are set by the layout, so a change in them is no step to undo. */
function alike(a, b) {
  if (a === b) return true;
  const own = [[' tab-size: ', / tab-size: [\d.]+pt;/y], ['data-t="', /data-t="[^"]*" data-f="PAGEREF [^>]*>[^<]*</y]]; let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && a[i] === b[j]) { i++; j++; continue; }
    let on = false;
    for (const [head, re] of own) for (let back = 0; back < 24 && !on; back++) {
      const x = a.startsWith(head, i - back), y = b.startsWith(head, j - back); if (!x && !y) continue;
      re.lastIndex = i - back; const p = x && re.exec(a); re.lastIndex = j - back; const q = y && re.exec(b);
      if (!p && !q || back && !(p && q)) continue;
      const ni = i - back + (p ? p[0].length : 0), nj = j - back + (q ? q[0].length : 0); if (ni < i || nj < j) continue;
      i = ni; j = nj; on = true;
    }
    if (!on) return false;
  }
  return true;
}
function push() {
  clearTimeout(timer); timer = 0;
  const s = shot();
  if (stack[at] && s.side === stack[at].side && Object.keys(s.objs).every((k) => s.objs[k] === stack[at].objs[k]) && alike(stack[at].html, s.html)) return;
  stack.length = at + 1;
  stack.push(s);
  if (stack.length > 200) { stack.shift(); saved--; }
  at = stack.length - 1;
  fire('undo');
}
export const canUndo = () => at > 0 || !!timer;
export const canRedo = () => at < stack.length - 1;
export const markSaved = () => { if (timer) push(); saved = at; };
export const isDirty = () => !!timer || saved !== at;
/** Changes only the blocks that differ, so that a long document need not be built and set out again. */
function patch(live, want) {
  const a = live.childNodes, b = want.childNodes; let i = 0, j = 0; const n = Math.min(a.length, b.length);
  while (i < n && a[i].isEqualNode(b[i])) i++;
  while (j < n - i && a[a.length - 1 - j].isEqualNode(b[b.length - 1 - j])) j++;
  const old = [...a].slice(i, a.length - j), now = [...b].slice(i, b.length - j);
  if (old.length === now.length) { // the same blocks, some of them changed
    old.forEach((o, k) => { const w = now[k]; if (o.isEqualNode(w)) return; if (o.nodeName === 'DIV' && w.nodeName === 'DIV' && o.cloneNode(false).isEqualNode(w.cloneNode(false))) patch(o, w); else o.replaceWith(w); });
    return;
  }
  const end = a[a.length - j] || null; old.forEach((o) => o.remove()); now.forEach((w) => live.insertBefore(w, end));
}
export function travel(step) {
  if (timer) push();
  const t = stack[at + step];
  if (!t) return;
  at += step;
  E.root = E.body; E.cells = null;
  Object.assign(D.doc, JSON.parse(t.side));
  D.doc.objs = { ...t.objs };
  const want = document.createElement('template'); want.innerHTML = t.html; patch(E.body, want.content);
  hooks.repaint?.(E.body);
  fire('change', 'undo');
  fire('undo');
  if (t.sel?.[0] >= 0) {
    const all = E.body.querySelectorAll('p');
    if (all[t.sel[0]] && all[t.sel[2]]) setSel({ p: all[t.sel[0]], o: t.sel[1] }, { p: all[t.sel[2]], o: t.sel[3] });
  }
  reveal();
}
/** Call after every change. Typing is grouped; everything else is one undo step. */
/** Text in a locked field can't be changed: the caret is in it, or what is chosen touches it. */
export function barred(r) {
  if (!E.root.querySelector('[data-lock]')) return false;
  const s = getSelection(), q = r || (s.rangeCount ? s.getRangeAt(0) : null); if (!q) return false;
  const inside = (n) => (n?.nodeType === 1 ? n : n?.parentNode)?.closest?.('[data-lock]');
  if (inside(q.startContainer) || inside(q.endContainer)) return true;
  if (q.collapsed) return false; const x = document.createRange(); x.setStart(q.startContainer, q.startOffset); x.setEnd(q.endContainer, q.endOffset);
  return [...E.root.querySelectorAll('[data-lock]')].some((n) => x.intersectsNode(n));
}
/** An item moved to another level of its list: a list with measures of its own keeps them. */
export const levelled = (lid, lvl) => { const l = D.doc.lists?.[lid]?.[lvl]; return { lvl, il: l?.il ?? null, fi: l?.fi ?? null }; };
export function commit(kind = 'edit') {
  if (E.hold) return;
  hooks.link?.();
  if (kind === 'type') {
    clearTimeout(timer);
    timer = setTimeout(push, 700);
    if (at === saved) fire('undo');
  } else {
    renumber(E.root);
    for (const t of E.root.querySelectorAll('table')) edges(t);
    unhang(E.root);
    if (E.root === E.body) hooks.notes?.();
    push();
  }
  fire('change', kind);
  fire('select');
}
export const settleTyping = () => { if (timer) push(); };

/* ---------- runs ---------- */

/** Split so that `o` falls between two child nodes; returns the node after it. */
function cut(p, o) {
  let left = o;
  for (const c of [...p.childNodes]) {
    const l = len(c);
    if (left === 0) return c;
    if (left < l) {
      if (c.nodeType === 3) return c.splitText(left);
      const b = c.cloneNode(false);
      b.textContent = c.textContent.slice(left);
      c.textContent = c.textContent.slice(0, left);
      c.after(b);
      return b;
    }
    left -= l;
  }
  return null;
}
function between(p, a, b) {
  const stop = cut(p, b), first = cut(p, a);
  const out = [];
  for (let c = first; c && c !== stop; c = c.nextSibling) if (len(c)) out.push(c);
  return out;
}
/** Every run in a span of the document, already split at the edges. */
function pieces(s) {
  return paras({ ...s, start: s.start, end: s.end }).flatMap((p) => between(p, p === s.start.p ? s.start.o : 0, p === s.end.p ? s.end.o : plen(p)));
}
function tidy(p) {
  let prev = null;
  for (const c of [...p.childNodes]) {
    if (c.nodeType === 3 && !c.data) { c.remove(); continue; }
    if (c.nodeType === 1 && c.nodeName === 'SPAN' && !c.classList.contains('atom') && !c.classList.contains('lead') && !(c.classList.contains('tab') && c.textContent === '\t')) {
      c.classList.remove('tab');
      if (!c.textContent) { c.remove(); continue; }
      if (c.dataset.r === '{}' || !c.dataset.r) { const t = document.createTextNode(c.textContent); c.replaceWith(t); if (prev?.nodeType === 3) { prev.data += t.data; t.remove(); } else prev = t; continue; }
      if (prev?.nodeType === 1 && prev.dataset.r === c.dataset.r && prev.nodeName === 'SPAN' && !prev.classList.contains('atom') && !prev.classList.contains('lead') && !prev.classList.contains('tab')) { prev.textContent += c.textContent; c.remove(); continue; }
    } else if (c.nodeType === 3 && prev?.nodeType === 3) { prev.data += c.data; c.remove(); continue; }
    prev = c;
  }
  settle(p);
}
const TEXT_KEYS = ['b', 'i', 'u', 's', 'va', 'font', 'size', 'color', 'hl', 'caps', 'sc', 'fx', 'sp', 'kern', 'lig', 'ds', 'hide', 'uc', 'st'];
const pickText = (r) => Object.fromEntries(TEXT_KEYS.filter((k) => r[k] != null).map((k) => [k, r[k]]));

export function runAt(pos) {
  let left = pos.o, r = null;
  for (const c of pos.p.childNodes) {
    const l = len(c);
    if (!l) continue;
    r = c;
    if (left <= l) break;
    left -= l;
  }
  return r?.nodeType === 1 ? J(r, 'r') : {};
}
/** What the toolbar should show: run over style over default. */
export function look(s = getSel()) {
  const r = s.empty ? runAt(s.start) : runAt({ p: s.start.p, o: s.start.o + 1 });
  const p = J(s.start.p, 'p'), st = styleOf(p.style), nm = styleOf('Normal');
  const base = { b: !!st.b, i: !!st.i, font: st.font || nm.font || 'Calibri', size: st.size || nm.size || 11, color: st.color };
  const cs = r.st && styleOf(r.st);
  const raw = { ...base, ...(cs?.ch ? clean({ b: cs.b, i: cs.i, font: cs.font, size: cs.size, color: cs.color, u: cs.u }) : {}), ...clean(pickText(r)), ...(E.pending || {}) };
  return { run: raw, link: r.href, del: r.del, ins: r.ins, cm: r.cm, p: { align: st.align || (p.rtl ? 'right' : 'left'), lh: st.lh, sb: st.sb, sa: st.sa, il: st.il, ir: st.ir, fi: st.fi, ...p } };
}
export function format(patch, s = getSel()) {
  if (E.locked) return;
  if (E.block && !E.hold) return E.blockFormat(patch);
  if (s.empty) {
    const word = null;
    E.pending = { ...(E.pending || {}), ...patch };
    E.pendingAt = s.start;
    E.root.focus({ preventScroll: true });
    fire('select');
    return word;
  }
  eachRun(s, (r) => { const n = { ...r, ...(typeof patch === 'function' ? patch(r) : patch) }; return D.doc.track && !r.ins ? noted(n, r, 'fc') : n; });
}
const PLAIN = (r) => { const { t, ins, del, cm, fc, pc, cc, runs, k, sec, obj, note, f, bm, be, ruby, pm, br, ...x } = clean(r); return x; };
const same = (a, b) => { const s = (o) => JSON.stringify(Object.entries(PLAIN(o)).filter(([, v]) => v !== false && v !== 0).sort()); return s(a) === s(b); };
/** With tracking on, a change of look remembers how it was. Back to how it was means no change. */
function noted(now, was, key) { const m = was[key] || { ...mark(), was: PLAIN(was) }; return { ...now, [key]: same(now, m.was) ? null : m }; }
export function eachRun(s, fn, kind) {
  const keep = [s.a, s.f];
  const touched = new Set();
  for (const c of pieces(s)) {
    touched.add(c.parentNode);
    if (c.nodeName === 'BR' || c.classList?.contains('lead')) continue;
    if (c.nodeType === 3) {
      const e = el('span', { textContent: c.data });
      dress(e, fn({}));
      c.replaceWith(e);
    } else {
      const was = J(c, 'r');
      const css = c.classList.contains('obj') ? c.style.cssText : null;
      dress(c, fn(was));
      if (css != null) c.style.cssText = css;
    }
  }
  touched.forEach(tidy);
  setSel(...keep); E.cells = s.cells || null;
  commit(kind);
}
/** A style can bring its own numbering, as headings often do; leaving that style leaves the numbering behind. */
function listed(d, n) {
  if (!('style' in n) || 'list' in n || n.style === d.style) return n;
  const was = styleOf(d.style).num, now = n.style && styleOf(n.style).num, off = { list: null, lid: null, lvl: null, il: null, fi: null };
  return now ? { ...off, ...now, ...n } : was && d.list && d.lid === was.lid ? { ...off, ...n } : n;
}
export function formatPara(patch, ps = paras()) {
  if (E.locked) return;
  const s = getSel();
  ps.forEach((p, i) => { const d = J(p, 'p'); const n = { ...d, ...listed(d, typeof patch === 'function' ? patch(d, i) : patch) }; dressP(p, D.doc.track ? noted(n, d, 'pc') : n); settle(p); });
  setSel(s.a, s.f); E.cells = s.cells || null;
  commit();
}

/* ---------- insert and delete ---------- */

const mark = () => ({ a: E.author || 'Me', d: new Date().toISOString().slice(0, 19) + 'Z' });
const mine = (m) => m && m.a === (E.author || 'Me');

export function insertRuns(runs, s = getSel()) {
  if (!s.empty) s = wipe(s);
  const { p, o } = s.start;
  const next = cut(p, o);
  let n = 0;
  for (const r of runs.flatMap(splitTabs)) {
    const node = renderRun(D.doc.track && !r.bm && !r.be ? { ...r, ins: mark() } : r);
    p.insertBefore(node, next);
    n += len(node);
  }
  tidy(p);
  const pos = { p, o: o + n };
  setSel(pos);
  return pos;
}
export function insertText(t) {
  let s = getSel(), held = null;
  if (!s.empty) {
    held = runAt({ p: s.start.p, o: s.start.o + 1 }).cc;
    const first = pickText(runAt({ p: s.start.p, o: s.start.o + 1 }));
    s = wipe(s);
    E.pending ??= first;
  }
  const from = runAt(s.start);
  const r = { ...pickText(from), ...(E.pending || {}) };
  // Typing inside a link or a commented stretch extends it; typing at its end doesn't.
  const after = runAt({ p: s.start.p, o: s.start.o + 1 });
  if (s.start.o > 0 && s.start.o < plen(s.start.p)) {
    if (from.href && from.href === after.href) r.href = from.href;
    if (from.cm) { const c = from.cm.filter((x) => after.cm?.includes(x)); if (c.length) r.cm = c; }
  }
  // Inside a content control, or at its end, the text belongs to it; the first letter replaces the prompt.
  const cc = held || (s.start.o > 0 && from.cc); if (cc && cc.t !== 'check') r.cc = { ...cc, ph: null };
  E.pending = null;
  insertRuns([{ ...r, t }], getSel());
}

/** Remove a stretch. Returns the collapsed selection left behind. */
function del(a, b) {
  if (D.doc.track && E.root === E.body) return strike(a, b);
  const same = a.p === b.p;
  if (same) between(a.p, a.o, b.o).forEach((c) => c.remove());
  else {
    const all = [...E.root.querySelectorAll('p')];
    const mid = all.slice(all.indexOf(a.p) + 1, all.indexOf(b.p));
    between(a.p, a.o, plen(a.p)).forEach((c) => c.remove());
    between(b.p, 0, b.o).forEach((c) => c.remove());
    const home = a.p.parentNode;
    const tables = new Set();
    for (const p of mid) {
      const t = p.closest('table');
      const inEnd = t && (t.contains(a.p) || t.contains(b.p));
      if (p.parentNode.classList?.contains('notes')) p.replaceChildren();
      else if (t && !inEnd) tables.add(t);
      else if (t) { p.replaceChildren(); settle(p); }
      else p.remove();
    }
    tables.forEach((t) => t.remove());
    if ((b.p.parentNode === home || (flow(home) && flow(b.p.parentNode))) && !b.p.dataset.note) {
      a.p.querySelectorAll(':scope > br.ph').forEach((x) => x.remove());
      const wasEmpty = !plen(a.p);
      a.p.append(...b.p.childNodes);
      if (wasEmpty && a.o === 0) dressP(a.p, { ...J(b.p, 'p'), pb: J(a.p, 'p').pb });
      else if (a.p.dataset.sec || b.p.dataset.sec) dressP(a.p, { ...J(a.p, 'p'), sec: J(b.p, 'p').sec });
      b.p.remove();
    } else tidy(b.p);
  }
  tidy(a.p);
  setSel(a);
  return getSel();
}
function strike(a, b) {
  const s = mk(a, b);
  const ps = new Set();
  let gone = 0;
  for (const c of pieces(s)) {
    ps.add(c.parentNode);
    if (c.nodeName === 'BR') { c.remove(); continue; }
    const r = c.nodeType === 3 ? {} : J(c, 'r');
    if (mine(r.ins)) { if (c.parentNode === a.p) gone += 0; c.remove(); continue; }
    if (r.del) continue;
    const css = c.classList?.contains('obj') ? c.style.cssText : null;
    const e = c.nodeType === 3 ? el('span', { textContent: c.data }) : c;
    dress(e, { ...r, del: mark() });
    if (css != null) e.style.cssText = css;
    if (e !== c) c.replaceWith(e);
  }
  ps.forEach(tidy);
  setSel({ p: a.p, o: Math.min(a.o, plen(a.p)) });
  return getSel();
}
/** Empty the selection: whole cells keep their place, anything else closes up. */
function wipe(s) {
  if (!s.cells) return del(s.start, s.end);
  for (const c of s.cells) for (const p of c.querySelectorAll('p')) if (plen(p)) del({ p, o: 0 }, { p, o: plen(p) });
  if (!D.doc.track) for (const c of s.cells) [...c.children].slice(1).forEach((x) => x.remove());
  setSel({ p: s.cells[0].querySelector('p'), o: 0 });
  return getSel();
}
export function deleteSel() {
  const s = getSel();
  if (s.empty) return;
  wipe(s);
  commit();
}

/** The parts of the page flow: the document, a section, or a stretch with its own columns. */
const flow = (n) => n === E.body || !!n.matches?.('.sec,.run');
const siblingP = (p, dir) => {
  const k = dir < 0 ? 'previousElementSibling' : 'nextElementSibling';
  let n = p;
  while (!n[k] && n.parentNode !== E.body && flow(n.parentNode)) n = n.parentNode;
  n = n[k];
  while (n?.matches('.sec,.run')) n = dir < 0 ? n.lastElementChild : n.firstElementChild;
  return n?.classList.contains('notes') ? null : n;
};
export function erase(type, ranges) {
  const s = getSel(), i = E.root.querySelector('[data-cci]') && (runAt(s.empty ? s.start : { p: s.start.p, o: s.start.o + 1 }).cc), end = i && !s.empty ? runAt(s.end).cc : i;
  strikeOut(type, ranges);
  // A control emptied from inside shows its prompt again.
  if (i && i.t !== 'check' && !i.ph && end?.i === i.i && !E.root.querySelector(`[data-cci="${i.i}"]`)) { const at = getSel().start; insertRuns([{ t: PROMPT[i.t] || PROMPT.rich, cc: { ...i, ph: true } }]); setSel(at, { p: at.p, o: at.o + (PROMPT[i.t] || PROMPT.rich).length }); commit(); }
}
export const PROMPT = { rich: 'Click or tap here to enter text.', text: 'Click or tap here to enter text.', drop: 'Choose an item.', combo: 'Choose an item.', date: 'Click or tap to enter a date.' };
function strikeOut(type, ranges) {
  let s = getSel();
  const back = /Backward/.test(type);
  if (s.empty) {
    const { p, o } = s.start;
    const d = J(p, 'p');
    if (back && o === 0) {
      if (p.dataset.note) return;
      if (d.list) return formatPara({ list: null, lid: null, lvl: null }, [p]);
      if (d.fi > 0) return formatPara({ fi: null }, [p]);
      if (d.il > 0) return formatPara({ il: Math.max(0, d.il - 36) || null }, [p]);
      if (d.pb || d.cb) return formatPara({ pb: null, cb: null }, [p]);
      if (d.drop) return formatPara({ drop: null }, [p]);
      const prev = siblingP(p, -1);
      if (!prev) return;
      if (prev.nodeName === 'TABLE') return pickCells([...prev.rows].flatMap((r) => [...r.cells])); // once to select it, again to delete it
      const at = { p: prev, o: plen(prev) };
      if (!plen(p)) { if (p.dataset.sec || prev.dataset.sec) dressP(prev, { ...J(prev, 'p'), sec: J(p, 'p').sec }); p.remove(); setSel(at); return commit(); }
      if (!at.o) { prev.remove(); setSel({ p, o: 0 }); return commit(); }
      const track = D.doc.track; D.doc.track = false;
      del(at, { p, o: 0 });
      D.doc.track = track;
      return commit();
    }
    if (!back && o === plen(p)) {
      const nx = siblingP(p, 1);
      if (nx?.nodeName === 'TABLE') return pickCells([...nx.rows].flatMap((r) => [...r.cells]));
      if (!nx || nx.nodeName !== 'P' || p.dataset.note) return;
      const track = D.doc.track; D.doc.track = false;
      del({ p, o }, { p: nx, o: 0 });
      D.doc.track = track;
      return commit();
    }
    // The browser knows graphemes and word edges.
    const r = ranges?.[0];
    let a = r && locate(r.startContainer, r.startOffset), b = r && locate(r.endContainer, r.endOffset);
    if (!a || !b || (a.p === b.p && a.o === b.o) || a.p !== p || b.p !== p) { a = { p, o: back ? o - 1 : o }; b = { p, o: back ? o : o + 1 }; }
    const keep = pickText(runAt({ p, o: b.o }));
    del(a, b);
    if (D.doc.track) setSel(back ? a : b);
    if (!plen(p) && Object.keys(keep).length) { E.pending = keep; E.pendingAt = { p, o: 0 }; }
    return commit('type');
  }
  if (s.cells && E.onEraseCells?.(back)) return;
  wipe(s);
  commit();
}
export function enter() {
  let s = getSel();
  if (!s.empty) s = wipe(s);
  const { p, o } = s.start, d = J(p, 'p');
  if (p.dataset.note) { insertRuns([{ br: 'line' }]); return commit(); }
  if (d.list && !plen(p)) return formatPara(d.lvl ? levelled(d.lid, d.lvl - 1) : { list: null, lid: null, il: null, fi: null }, [p]);
  const keep = pickText(runAt(s.start));
  if (keep.st) delete keep.st;
  const first = cut(p, o);
  const q = el('p');
  for (let c = first; c;) { const nx = c.nextSibling; if (!c.classList?.contains('ph')) q.append(c); c = nx; }
  const { pb, cb, drop, gen, pc, ...rest } = d;
  const atEnd = !plen(q), after = atEnd && styleOf(d.style).next;
  const own = styleOf(d.style).num, numbered = own && d.list && d.lid === own.lid && atEnd && (after || styleOf(d.style).ol != null);
  if (numbered) for (const k of ['list', 'lid', 'lvl', 'il', 'fi']) delete rest[k];
  if (after && (!d.list || numbered)) { if (after === 'Normal') delete rest.style; else rest.style = after; } else
  if (atEnd && styleOf(d.style).ol != null || ['Title', 'Subtitle'].includes(d.style) && atEnd) { delete rest.style; }
  dressP(q, rest);
  if (d.sec) dressP(p, { ...J(p, 'p'), sec: null });
  p.after(q);
  tidy(p); tidy(q);
  setSel({ p: q, o: 0 });
  if (atEnd && Object.keys(keep).length && rest.style === d.style) { E.pending = keep; E.pendingAt = { p: q, o: 0 }; }
  commit();
  reveal();
}

/** Put whole blocks in at the caret, joining the edges like any editor would. */
export function insertBlocks(blocks) {
  if (!blocks.length) return;
  let s = getSel();
  if (!s.empty) s = wipe(s);
  if (blocks.length === 1 && blocks[0].k === 'p' && (!blocks[0].style || plen(s.start.p)) && !blocks[0].list) {
    insertRuns(blocks[0].runs?.length ? blocks[0].runs : []);
    return commit();
  }
  const { p, o } = s.start;
  if (p.dataset.note) {
    insertRuns(blocks.flatMap((b) => (b.k === 'p' ? [...(b.runs || []), { br: 'line' }] : [])).slice(0, -1));
    return commit();
  }
  const tail = el('p');
  dressP(tail, { ...J(p, 'p'), pb: null, drop: null });
  if (p.dataset.sec) dressP(p, { ...J(p, 'p'), sec: null });
  for (let c = cut(p, o); c;) { const nx = c.nextSibling; if (!c.classList?.contains('ph')) tail.append(c); c = nx; }
  const frag = renderBlocks(blocks);
  const lastNew = frag.lastElementChild;
  if (plen(tail) || lastNew.nodeName === 'TABLE' || J(tail, 'p').sec) frag.append(tail);
  p.after(frag);
  if (!plen(p)) p.remove(); else tidy(p);
  settle(tail);
  const q = lastNew.nodeName === 'P' ? lastNew : tail;
  setSel({ p: q, o: lastNew.nodeName === 'P' ? plen(q) : 0 });
  commit();
}

/** The selected stretch as blocks, for the clipboard, comments and quick parts. */
export function fragment(s = getSel()) {
  if (s.empty) return [];
  if (s.cells) {
    const t = s.cells[0].closest('table'), whole = readBlocks({ children: [t] })[0], has = new Set(s.cells), rows = [], used = new Set();
    [...t.rows].forEach((r, y) => { const c = [...r.cells].map((x, i) => (has.has(x) ? (used.add(x), whole.rows[y][i]) : null)).filter(Boolean); if (c.length) rows.push(c); });
    const n = Math.max(...rows.map((r) => r.reduce((a, c) => a + (c.cs || 1), 0)));
    return [{ ...whole, rh: null, cols: n === whole.cols.length ? whole.cols : Array(n).fill(whole.cols.reduce((a, b) => a + b, 0) / whole.cols.length), rows }];
  }
  const one = (p) => {
    const m = readP(p), a = p === s.start.p ? s.start.o : 0, b = p === s.end.p ? s.end.o : Infinity;
    let at = 0;
    m.runs = m.runs.flatMap((r) => {
      const l = r.br || isAtom(r) ? 1 : r.t.length, x = Math.max(a - at, 0), y = Math.min(b - at, l);
      at += l;
      if (y <= x) return [];
      return l === 1 && (r.br || isAtom(r)) ? [r] : [{ ...r, t: r.t.slice(x, y) }];
    });
    return m;
  };
  if (s.start.p === s.end.p) { const m = one(s.start.p); return [plen(s.start.p) === s.end.o && !s.start.o ? m : { k: 'p', runs: m.runs }]; }
  const out = [], seen = new Set(), scope = s.start.p.closest('td');
  for (const p of paras(s)) {
    const t = p.closest('table');
    if (t && !(scope && t.contains(scope))) { if (!seen.has(t)) { seen.add(t); out.push(readBlocks({ children: [t] })[0]); } } else out.push(one(p));
  }
  return out;
}

/* ---------- keyboard and pointer input ---------- */

const SMART = [[/\(c\)$/i, '©'], [/\(r\)$/i, '®'], [/\(tm\)$/i, '™'], [/-->$/, '→'], [/([^-])--$/, '$1–'], [/\.\.\.$/, '…'], [/\b1\/2$/, '½'], [/\b1\/4$/, '¼'], [/\b3\/4$/, '¾']];
function smart(ch) {
  const s = getSel();
  if (!s.empty || !E.smart) return false;
  const { p, o } = s.start, t = ptext(p).slice(0, o);
  if (ch === '"' || ch === "'") {
    const open = !t || /[\s([{\u2013\u2014\u201c\u2018]$/.test(t);
    insertText(ch === '"' ? (open ? '“' : '”') : open ? '‘' : '’');
    commit('type');
    return true;
  }
  if (ch !== ' ') return false;
  const d = J(p, 'p');
  if (!d.list && E.root === E.body && !p.dataset.note) {
    const kind = { '*': 'bullet', '-': 'dash', '1.': 'decimal', '1)': 'paren', 'a.': 'lower', 'A.': 'upper', 'I.': 'roman', '1.1': 'multi', '[]': 'check' }[t];
    if (kind) {
      settleTyping();
      del({ p, o: 0 }, { p, o });
      formatPara({ list: kind, lid: newList(), lvl: 0 }, [p]);
      return true;
    }
  }
  for (const [re, to] of SMART) {
    if (re.test(t)) {
      const out = t.replace(re, to);
      let i = 0; while (out[i] === t[i] && i < out.length) i++;
      settleTyping();
      setSel({ p, o: i }, { p, o });
      insertText(out.slice(i) + ' ');
      commit();
      return true;
    }
  }
  return false;
}
export const newList = () => Math.max(0, ...[...E.root.querySelectorAll('p[data-list]')].map((p) => J(p, 'p').lid || 0)) + 1;

let composing = null;
export function attach(root) {
  root.addEventListener('mousedown', () => { if (E.cells) pickCells(null); });
  root.addEventListener('keydown', (e) => { if (E.cells && /^(Arrow|Home|End|Page|Escape)/.test(e.key)) pickCells(null); });
  root.addEventListener('compositionstart', () => { const s = getSel(); if (!s.empty) wipe(s); composing = getSel().start; });
  root.addEventListener('compositionend', () => {
    const s = getSel(), a = composing;
    composing = null;
    if (a && s.start.p === a.p && s.start.o > a.o && (E.pending || D.doc.track)) {
      const patch = { ...(E.pending || {}), ...(D.doc.track ? { ins: mark() } : {}) };
      E.pending = null;
      eachRun(mk(a, s.start), (r) => ({ ...r, ...patch }), 'type');
      setSel(s.start);
    } else { settle(s.start.p); commit('type'); }
  });
  root.addEventListener('beforeinput', (e) => {
    const t = e.inputType;
    if (E.locked && !e.target.closest?.('[data-free]')) return e.preventDefault();
    if (barred(t.startsWith('delete') ? e.getTargetRanges()[0] : null)) { e.preventDefault(); return hooks.barred?.(); }
    if (composing || t === 'insertCompositionText') return;
    if (t === 'insertText') {
      if (e.data?.length === 1) { E.fix?.(e.data); if (smart(e.data)) return e.preventDefault(); }
      const s = getSel(), n = getSelection().anchorNode;
      const plain = s.empty && !E.pending && !D.doc.track && n?.nodeType === 3 && !n.parentNode.closest('.atom,.lead,.tab') && !(n.parentNode.dataset?.href || n.parentNode.dataset?.cm || n.parentNode.dataset?.ins || n.parentNode.dataset?.del || n.parentNode.dataset?.ccp || n.parentNode.dataset?.cct === 'check');
      if (plain) return;
      e.preventDefault();
      insertText(e.data || '');
      return commit('type');
    }
    if (t === 'insertReplacementText') {
      e.preventDefault();
      const r = e.getTargetRanges()[0], x = e.dataTransfer?.getData('text/plain') ?? e.data ?? '';
      if (r) setSel(locate(r.startContainer, r.startOffset), locate(r.endContainer, r.endOffset));
      insertText(x);
      return commit();
    }
    e.preventDefault();
    if (t === 'insertParagraph') { E.fix?.('\n'); return enter(); }
    if (t === 'insertLineBreak') { insertRuns([{ br: 'line' }]); return commit(); }
    if (t.startsWith('delete') && t !== 'deleteByDrag') return erase(t, e.getTargetRanges());
    if (t === 'historyUndo') return travel(-1);
    if (t === 'historyRedo') return travel(1);
  });
  root.addEventListener('input', (e) => {
    if (composing || e.isComposing) return;
    const s = getSel(), p = s.start.p;
    if (p.querySelector(':scope > br.ph') && p.textContent) settle(p);
    else {
      // Letters typed among spaces or beside a lone picture give the line its height back.
      unhang(p); const n = getSelection().anchorNode, r = n?.nodeType === 3 && n.parentNode.closest?.('[data-r]');
      if (p.className === 'pic' || p.className === 'nil' || (r && r.style.lineHeight === '0' && !/^ *$/.test(r.textContent))) { if (r) dress(r, { ...J(r, 'r'), t: r.textContent }); p.classList.remove('nil'); strut(p); setSel(s.start); }
    }
    commit('type');
  });
}
document.addEventListener('selectionchange', () => {
  if (!E.root || !E.root.contains(getSelection().anchorNode)) return;
  const s = getSel();
  if (E.pending && E.pendingAt && (s.start.p !== E.pendingAt.p || s.start.o !== E.pendingAt.o)) E.pending = null;
  fire('select');
});
export { tidy, cut, del as removeSpan, mark, locate, readRun };
