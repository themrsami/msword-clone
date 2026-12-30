// Equations, edited in place on the page. The equation is a tree of rows; a row holds signs and structures.
import { setMath, fitMath } from './model.js';
import { D, el, J, V0 } from './eqbase.js';
import { E, commit, getSel, setSel, insertRuns } from './editor.js';
import { V, layout } from './layout.js';

const NS = 'http://www.w3.org/1998/Math/MathML', SYM = {}, OPS = {};
for (const p of 'alpha α beta β gamma γ delta δ epsilon ε zeta ζ eta η theta θ iota ι kappa κ lambda λ mu μ nu ν xi ξ pi π rho ρ sigma σ tau τ phi φ chi χ psi ψ omega ω Gamma Γ Delta Δ Theta Θ Lambda Λ Xi Ξ Pi Π Sigma Σ Phi Φ Psi Ψ Omega Ω infty ∞ partial ∂ nabla ∇ hbar ℏ ell ℓ angle ∠ emptyset ∅ degree °'.matchAll(/(\w+) (\S+)/g)) SYM[p[1]] = p[2];
for (const p of 'times × div ÷ cdot ⋅ pm ± mp ∓ le ≤ leq ≤ ge ≥ geq ≥ ne ≠ neq ≠ approx ≈ equiv ≡ sim ∼ propto ∝ to → rightarrow → leftarrow ← Rightarrow ⇒ Leftrightarrow ⇔ in ∈ notin ∉ subset ⊂ subseteq ⊆ cup ∪ cap ∩ forall ∀ exists ∃ neg ¬ land ∧ lor ∨ perp ⊥ parallel ∥ ldots … cdots ⋯ sum ∑ prod ∏ int ∫ iint ∬ oint ∮'.matchAll(/(\w+) (\S+)/g)) OPS[p[1]] = p[2];
const FUN = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'log', 'ln', 'exp', 'lim', 'max', 'min', 'det', 'gcd'], ACC = { bar: '¯', hat: '^', vec: '→', dot: '˙', tilde: '~' };
const NAME = Object.fromEntries([...Object.entries(OPS), ...Object.entries(SYM)].reverse().map(([k, v]) => [v, k])), BIG = '∑∏∫∬∮';

/* ---------- the tree ---------- */

const Row = (n = []) => { const r = { n }; n.forEach((x) => (x.up = r)); return r; };
const node = (k, a, o = {}) => { const s = { k, a, ...o }; a.forEach((r) => r && (r.up = s)); return s; };
const leaf = (c) => ({ t: c, m: /\d|\./.test(c) ? 'mn' : /\p{L}|∞|∂|∇|ℏ|ℓ|∅|°/u.test(c) ? 'mi' : 'mo' }), word = (t, f) => ({ t, m: 'mtext', f });
/** Reads the same small language the Rust side saves. Throws on anything it does not know. */
export function parse(src) {
  let i = 0; const sp = () => { while (/\s/.test(src[i] || '')) i++; }, bad = () => { throw Error('unknown equation'); };
  const arg = () => { sp(); if (src[i] === '{') { i++; const r = row(); if (src[i++] !== '}') bad(); return r; } return Row(atom() || bad()); };
  const mark = () => { sp(); let c = src[i++]; if (c === '\\') c = src[i++]; return c === '.' ? '' : c; };
  const row = () => {
    const l = []; for (;;) {
      sp(); const c = src[i]; if (!c || c === '}' || c === '&' || (c === '\\' && (src[i + 1] === '\\' || /^\\right(?![a-z])/i.test(src.slice(i))))) break;
      if (c === '^' || c === '_') { i++; const v = arg(), k = c === '^' ? 2 : 1, b = l.pop() || []; if (b.length === 1 && b[0].k === 'script' && !b[0].a[k]) { b[0].a[k] = v; v.up = b[0]; l.push(b); } else { const a = [Row(b), null, null]; a[k] = v; l.push([node('script', a)]); } continue; }
      const a = atom(); if (!a) break; l.push(a);
    }
    return Row(l.flat());
  };
  const table = () => { sp(); if (src[i++] !== '{') bad(); const rows = [[]]; for (;;) { rows[rows.length - 1].push(row()); const c = src[i++]; if (c === '}') break; if (c === '\\') { i++; rows.push([]); } else if (c !== '&') bad(); } const w = Math.max(...rows.map((r) => r.length)); rows.forEach((r) => { while (r.length < w) r.push(Row()); }); return [rows.flat(), w]; };
  const atom = () => {
    sp(); const c = src[i]; if (!c) return null; if (c === '{') return arg().n; i++;
    if (c !== '\\') return [leaf(c === '-' ? '−' : c)];
    const m = /^[a-z]+/i.exec(src.slice(i))?.[0]; if (!m) { const x = src[i++]; return x === ',' || x === ';' || x === ' ' ? [word(' ')] : x ? [leaf(x)] : null; } i += m.length;
    if (m === 'frac' || m === 'dfrac') { const f = node('frac', [arg(), arg()]); f.full = m === 'dfrac'; return [f]; }
    if (m === 'sqrt') { sp(); let d = null; if (src[i] === '[') { const e = src.indexOf(']', i); if (e < 0) bad(); d = parse(src.slice(i + 1, e)); i = e + 1; } return [node('root', [arg(), d])]; }
    if (m === 'text') { sp(); const e = src.indexOf('}', i); const t = src.slice(i + 1, e); i = e + 1; return t ? [word(t)] : []; }
    if (m === 'left') { const l = mark(), r = row(); if (!src.startsWith('\\right', i)) bad(); i += 6; return [node('fence', [r], { l, r: mark() })]; }
    if (m === 'matrix' || m === 'array' || m === 'eqalign') { const [a, w] = table(); return [node(m, a, { w })]; }
    if (ACC[m]) return [node('acc', [arg()], { c: m })];
    if (/^(int|iint|oint)$/.test(m)) { sp(); const l = leaf(OPS[m]); if (src.startsWith('\\limits', i)) { i += 7; l.lim = true; } return [l]; }
    if (OPS[m]) return [leaf(OPS[m])]; if (SYM[m]) return [leaf(SYM[m])]; if (FUN.includes(m)) return [word(m, true)]; return bad();
  };
  const r = row(); if (i < src.length) bad(); return r;
}
const mk = (c) => (!c ? '.' : '{}'.includes(c) ? `\\${c}` : c);
const tex = (r) => (r ? r.n.map((x) => {
  if (!x.k) return x.f ? `\\${x.t} ` : x.m === 'mtext' ? `\\text{${x.t.replace(/[{}\\]/g, '')}}` : NAME[x.t] ? `\\${NAME[x.t]} ${x.lim ? '\\limits ' : ''}` : x.t === '−' ? '-' : '{}&\\_^'.includes(x.t) ? `\\${x.t}` : x.t;
  const g = (q) => `{${tex(q)}}`, a = x.a;
  return x.k === 'frac' ? `\\${x.full ? 'd' : ''}frac${g(a[0])}${g(a[1])}` : x.k === 'root' ? `\\sqrt${a[1] ? `[${tex(a[1])}]` : ''}${g(a[0])}` : x.k === 'acc' ? `\\${x.c}${g(a[0])}` : x.k === 'fence' ? `\\left${mk(x.l)}${tex(a[0])}\\right${mk(x.r)}`
    : x.k === 'script' ? `${a[0].n.length === 1 && !a[0].n[0].k ? tex(a[0]).trim() : g(a[0])}${a[1] ? `_${g(a[1])}` : ''}${a[2] ? `^${g(a[2])}` : ''}` : `\\${x.k}{${Array.from({ length: a.length / x.w }, (_, y) => a.slice(y * x.w, (y + 1) * x.w).map(tex).join('&')).join('\\\\')}}`;
}).join('') : '');

/* ---------- drawing it ---------- */

const m = (n, kids = [], at = {}) => { const e = document.createElementNS(NS, n); for (const k in at) e.setAttribute(k, at[k]); e.append(...kids); return e; };
function draw(r) { const fn = (x) => x && (x.f || (x.k === 'script' && x.a[0].n.length === 1 && x.a[0].n[0].f)), e = m('mrow', r.n.length ? r.n.flatMap((x, i) => (fn(x) && r.n[i + 1] && r.n[i + 1].k !== 'fence' && r.n[i + 1].m !== 'mo' ? [one(x), m('mspace', [], { width: '0.17em' })] : [one(x)])) : [m('mi', ['\u2b1a'], { class: 'hole' })]); r.e = e; e.eqRow = r; return e; }
function one(x) {
  const a = x.a, e = !x.k ? m(x.m, [x.m === 'mtext' ? x.t.replace(/ /g, '\u00a0') : x.t], x.m === 'mo' && '[](){}|⟨⟩⌈⌉⌊⌋‖'.includes(x.t) ? { stretchy: 'false' } : {}) : x.k === 'frac' ? (x.full ? m('mfrac', a.map((r) => m('mstyle', [draw(r)], { scriptlevel: '0' })), { displaystyle: 'false' }) : m('mfrac', a.map(draw))) : x.k === 'root' ? (a[1] ? m('mroot', a.map(draw)) : m('msqrt', [draw(a[0])])) : x.k === 'acc' ? m('mover', [draw(a[0]), m('mo', [ACC[x.c]])], { accent: 'true' })
    : x.k === 'fence' ? m('mrow', [x.l ? m('mo', [x.l], { form: 'prefix', stretchy: 'true' }) : '', draw(a[0]), x.r ? m('mo', [x.r], { form: 'postfix', stretchy: 'true' }) : '']) : x.k === 'script' ? script(x) : grid(x);
  x.e = e; e.eqNode = x; return e;
}
const script = ({ a: [b, s, p] }) => { const f = b.n.length === 1 && b.n[0], over = f && (f.lim || f.t === '∑' || f.t === '∏' || f.t === 'lim' || f.t === 'max' || f.t === 'min'), n = over ? ['munder', 'mover', 'munderover'] : ['msub', 'msup', 'msubsup']; return m(s && p ? n[2] : s ? n[0] : p ? n[1] : 'mrow', [b, s, p].filter(Boolean).map((q) => (q === b && f && BIG.includes(f.t) ? Object.assign(one(f), { eqRow: b }) : draw(q)))); };
const grid = (x) => { const t = m('mtable', Array.from({ length: x.a.length / x.w }, (_, y) => m('mtr', x.a.slice(y * x.w, (y + 1) * x.w).map((c) => m('mtd', [draw(c)])))), x.k === 'eqalign' ? { class: 'lines' } : {}); return x.k === 'matrix' ? m('mrow', [m('mo', ['[']), t, m('mo', [']'])]) : t; };
/** A picture of an equation for the galleries. */
export const face = (t, big) => { const e = el('span', { className: `face eqf${big ? ' wide' : ''}` }); e.append(m('math', [draw(parse(t))])); return e; };

/* ---------- editing ---------- */

let on = null, onchange = () => {};
export const active = () => on; export const listen = (f) => (onchange = f);
const slots = (x) => (x.k === 'script' ? [x.a[0], x.a[1], x.a[2]] : x.k === 'root' ? [x.a[1], x.a[0]] : x.a).filter((r) => r && !(x.k === 'script' && r === x.a[0] && r.n.length === 1 && BIG.includes(r.n[0].t)));
const goto = (r, i, j = i) => { on.r = r; on.i = i; on.j = j; };
function paint() {
  on.root.e?.closest('math')?.remove(); const M = m('math', [draw(on.root)], { class: 'live' }); on.node.replaceChildren(M);
  const r = JSON.parse(on.node.dataset.r); on.node.dataset.r = JSON.stringify({ ...r, math: tex(on.root).trim() || '{}' }); caret();
}
function caret() {
  const { r, i, j } = on, z = V.zoom, b = V0().getBoundingClientRect(), box = r.e?.isConnected ? r.e.getBoundingClientRect() : on.node.getBoundingClientRect(), x = (k) => (!r.n.length ? box.left + 1 : k < r.n.length ? (r.n[k].e.getBoundingClientRect().left) : r.n[k - 1].e.getBoundingClientRect().right), h = Math.max(box.height, 13 * z), top = box.top + (box.height - h) / 2;
  const a = x(Math.min(i, j)), c = x(Math.max(i, j)), rs = [on.node, ...on.root.n.map((q) => q.e).filter((e) => e?.isConnected)].map((e) => e.getBoundingClientRect()), edge = (k, f) => f(...rs.map((q) => q[k]));
  const whole = { left: edge('left', Math.min), top: edge('top', Math.min) }; whole.width = edge('right', Math.max) - whole.left; whole.height = edge('bottom', Math.max) - whole.top; // a fraction reaches past its line
  on.bar.style.cssText = `left:${(a - b.left) / z}px;top:${(top - b.top) / z}px;height:${h / z}px;width:${i === j ? '' : `${(c - a) / z}px`}`; on.bar.classList.toggle('sel', i !== j);
  on.frame.style.cssText = `left:${(whole.left - b.left) / z - 5}px;top:${(whole.top - b.top) / z - 3}px;width:${whole.width / z + 10}px;height:${whole.height / z + 6}px`;
  on.ta.style.left = on.bar.style.left; on.ta.style.top = on.bar.style.top;
}
const keep = () => { const t = tex(on.root); if (on.past[on.past.length - 1] !== t) on.past.push(t); };
const cutSel = () => { const a = Math.min(on.i, on.j), c = Math.max(on.i, on.j), l = on.r.n.splice(a, c - a); goto(on.r, a); return l; };
const holes = (r, l = []) => { if (!r.n.length) l.push(r); r.n.forEach((x) => x.k && slots(x).forEach((q) => holes(q, l))); return l; };
const add = (l) => { l.forEach((x) => (x.up = on.r)); on.r.n.splice(on.i, 0, ...l); goto(on.r, on.i + l.length); };
/** Put a structure in. What was selected goes into its first empty place. */
export function insert(t) {
  if (!on) return open(null, t); keep(); const held = cutSel(), got = parse(t); add(got.n.length ? got.n : []); let h = got.n.flatMap((x) => (x.k ? slots(x).flatMap((q) => holes(q)) : []));
  if (held.length && h.length) { h[0].n = held; held.forEach((x) => (x.up = h[0])); h = h.slice(1); } if (h.length) goto(h[0], 0); done1();
}
const done1 = () => { paint(); on.ta.focus({ preventScroll: true }); onchange(); };
const letters = (stop) => { let s = '', k = on.i; while (k > 0 && !on.r.n[k - 1].k && /^[a-z]$/i.test(on.r.n[k - 1].t)) s = on.r.n[--k].t + s; return [s, k, k > 0 && on.r.n[k - 1].t === '\\' && !!stop]; };
/** \alpha and a space gives α; sin and a space gives the function. */
function names() {
  const [s, k, slash] = letters(true); if (!s) return false;
  if (slash) { let t = null; try { t = parse(/^(frac)$/.test(s) ? '\\frac{}{}' : s === 'sqrt' ? '\\sqrt{}' : s === 'matrix' ? '\\matrix{&\\\\&}' : ACC[s] ? `\\${s}{}` : `\\${s}`); } catch { return false; } on.r.n.splice(k - 1, s.length + 1); goto(on.r, k - 1); add(t.n); const h = t.n.flatMap((x) => (x.k ? slots(x).flatMap((q) => holes(q)) : [])); if (h[0]) goto(h[0], 0); return true; }
  const f = FUN.find((q) => q === s); if (!f) return false; on.r.n.splice(k, s.length, Object.assign(word(f, true), { up: on.r })); goto(on.r, k + 1); return true;
}
const out = (after) => { const x = on.r.up; if (!x) return false; const p = x.up, i = p.n.indexOf(x); if (i < 0) return false; goto(p, i + (after ? 1 : 0)); return true; };
function step(d) {
  const { r, i } = on, x = r.n[d > 0 ? i : i - 1];
  if (x) { if (x.k) { const s = slots(x), q = d > 0 ? s[0] : s[s.length - 1]; return goto(q, d > 0 ? 0 : q.n.length); } return goto(r, i + d); }
  if (!r.up) return false; const s = slots(r.up), k = s.indexOf(r) + d; if (s[k]) goto(s[k], d > 0 ? 0 : s[k].n.length); else out(d > 0);
}
function rise(d) {
  for (let r = on.r; r.up; r = r.up.up) { const x = r.up, a = x.a, k = a.indexOf(r); const q = x.k === 'frac' ? a[k + d] : x.k === 'script' ? (d < 0 ? (k === 1 ? a[2] || a[0] : k === 0 ? a[2] : null) : k === 2 ? a[1] || a[0] : k === 0 ? a[1] : null) : x.w ? a[k + d * x.w] : x.k === 'root' ? (d < 0 ? k === 0 && a[1] : k === 1 && a[0]) : null; if (q) return goto(q, Math.min(on.i, q.n.length)); }
  const x = on.r.n[on.i - 1] || on.r.n[on.i]; if (x?.k === 'script' || x?.k === 'frac') { const q = x.k === 'frac' ? x.a[d < 0 ? 0 : 1] : x.a[d < 0 ? 2 : 1]; if (q) goto(q, q.n.length); }
}
function type(c) {
  if (on.i !== on.j && !'/^_('.includes(c)) cutSel();
  if (on.text) { const p = on.r.n[on.i - 1]; if (p?.m === 'mtext' && !p.f) p.t += c; else add([word(c)]); return; }
  if (c === ' ') { if (names()) return; if (on.r.up) out(true); else if (on.i === on.r.n.length) return finish(true); else goto(on.r, on.i + 1); return; }
  if ('/^_(['.includes(c)) names();
  if (c === '/' || c === '^' || c === '_') {
    let l; if (on.i !== on.j) l = cutSel(); else { let k = on.i; if (k && c !== '/') k--; else while (k > 0) { const p = on.r.n[k - 1]; if (!p.k && (p.m === 'mo' || p.f)) break; k--; } l = on.r.n.splice(k, on.i - k); goto(on.r, k); }
    if (c === '/') { const f = node('frac', [Row(l), Row()]); add([f]); return goto(f.a[l.length ? 1 : 0], 0); }
    const w = c === '^' ? 2 : 1; if (l.length === 1 && l[0].k === 'script') { const s = l[0]; if (!s.a[w]) { s.a[w] = Row(); s.a[w].up = s; } add([s]); return goto(s.a[w], s.a[w].n.length); }
    const a = [Row(l), null, null]; a[w] = Row(); const s = node('script', a); add([s]); return goto(l.length ? s.a[w] : s.a[0], 0);
  }
  if (c === '(' || c === '[' || c === '{') { const f = node('fence', [Row(on.i !== on.j ? cutSel() : [])], { l: c, r: { '(': ')', '[': ']', '{': '}' }[c] }); add([f]); return goto(f.a[0], f.a[0].n.length); }
  if (')]}'.includes(c)) { for (let r = on.r; r.up; r = r.up.up) if (r.up.k === 'fence' && r.up.r === c) { goto(r, 0); return out(true); } }
  const p = on.r.n[on.i - 1]?.t, two = { '<=': '≤', '>=': '≥', '!=': '≠', '−>': '→', '+−': '±' }[(p || '') + (c === '-' ? '−' : c)]; if (two) { on.r.n.splice(on.i - 1, 1); goto(on.r, on.i - 1); c = two; }
  add([leaf(c === '-' ? '−' : c === '*' ? '⋅' : c)]);
}
function erase(d) {
  if (on.i !== on.j) return cutSel(); const { r, i } = on, x = r.n[d < 0 ? i - 1 : i];
  if (!x) { if (!r.up) return; const u = r.up, p = u.up, k = p.n.indexOf(u); if (slots(u).every((q) => !q.n.length || (u.k === 'script' && q === u.a[0]))) { const rest = u.k === 'script' ? u.a[0].n : []; if (u.k === 'script' && u.a[1] && u.a[2] && r !== u.a[0]) { u.a[u.a.indexOf(r)] = null; return goto(p, k + 1); } p.n.splice(k, 1, ...rest); rest.forEach((q) => (q.up = p)); return goto(p, k + rest.length); } return out(d > 0); }
  if (x.k) { if (slots(x).some((q) => q.n.length)) { return goto(r, i, d < 0 ? i - 1 : i + 1); } r.n.splice(d < 0 ? i - 1 : i, 1); return goto(r, d < 0 ? i - 1 : i); }
  if (x.m === 'mtext' && !x.f && x.t.length > 1) { x.t = d < 0 ? x.t.slice(0, -1) : x.t.slice(1); return; }
  r.n.splice(d < 0 ? i - 1 : i, 1); goto(r, d < 0 ? i - 1 : i);
}
function key(e) {
  if (e.isComposing) return; const c = e.ctrlKey || e.metaKey, k = e.key;
  if (c && /^[sp]$/i.test(k)) return finish(true); if (/^F\d+$/.test(k) || k === 'Alt') return; e.stopPropagation();
  if (c) { const l = k.toLowerCase(); if (l === 'z') { e.preventDefault(); const t = on.past.pop(); if (t != null) { on.root = parse(t); goto(on.root, on.root.n.length); done1(); } } else if (l === 'a') { e.preventDefault(); goto(on.root, on.root.n.length, 0); caret(); } else if (l === 'c' || l === 'x') { e.preventDefault(); if (on.i !== on.j) { const a = Math.min(on.i, on.j), q = Math.max(on.i, on.j); navigator.clipboard.writeText(tex({ n: on.r.n.slice(a, q) })).catch(() => {}); if (l === 'x') { keep(); cutSel(); done1(); } } } return; }
  if (e.shiftKey && (k === 'ArrowLeft' || k === 'ArrowRight')) { e.preventDefault(); const j = on.i + (k === 'ArrowLeft' ? -1 : 1); if (j >= 0 && j <= on.r.n.length) on.i = j; return caret(); }
  const f = { ArrowLeft: () => (on.i !== on.j ? goto(on.r, Math.min(on.i, on.j)) : step(-1) === false && finish(false)), ArrowRight: () => (on.i !== on.j ? goto(on.r, Math.max(on.i, on.j)) : step(1) === false && finish(true)), ArrowUp: () => rise(-1), ArrowDown: () => rise(1), Home: () => goto(on.r, 0), End: () => goto(on.r, on.r.n.length), Escape: () => finish(true), Enter: () => finish(true), Tab: () => { const h = holes(on.root), at = h.indexOf(on.r), q = h[at + (e.shiftKey ? -1 : 1)] || h[0]; if (q) goto(q, 0); else finish(true); }, Backspace: () => { keep(); erase(-1); }, Delete: () => { keep(); erase(1); } }[k];
  if (f) { e.preventDefault(); f(); if (on) { /^(Backspace|Delete)$/.test(k) ? done1() : caret(); } }
}
function place(x, y) {
  let best = null; const see = (r) => { for (let i = 0; i <= r.n.length; i++) { const b = (r.n[i] || r.n[i - 1])?.e?.getBoundingClientRect() || r.e?.getBoundingClientRect(); if (!b) continue; const px = r.n[i] ? b.left : r.n.length ? b.right : b.left, dy = y < b.top ? b.top - y : y > b.bottom ? y - b.bottom : 0, d = Math.abs(px - x) + dy * 3 - (r.n.length ? 0 : 6); if (!best || d < best[0]) best = [d, r, i]; } r.n.forEach((q) => q.k && slots(q).forEach(see)); };
  see(on.root); goto(best[1], best[2]);
}
const away = (e) => { if (!on || on.node.contains(e.target) || on.ta === e.target) return; if (e.target.closest('#ribbon,#tools,#tabs,#strip,.menu,dialog,[role=menu]')) return; finish(true); };
/** Start editing. Returns false when this equation holds something only the text box can show. */
export function open(n, t = '', at) {
  if (on) finish(true); if (E.locked) return true; let root;
  if (n) { try { root = parse(J(n, 'r').math); } catch { return false; } O_.goTo(n); if (D.doc.track && !J(n, 'r').ins) { const r = J(n, 'r'), s = getSel(); setSel({ p: s.a.p, o: s.a.o - 1 }, s.a); E.hold = true; insertRuns([{ ...r, del: null, ins: null }]); E.hold = false; n = null; } } else { root = parse(t); E.hold = true; insertRuns([{ math: '{}' }]); E.hold = false; }
  if (!n) { const s = getSel().a; let o = 0; for (const c of s.p.childNodes) { o += c.nodeType === 3 ? c.length : c.classList?.contains('atom') || (c.nodeName === 'BR' && !c.classList.contains('ph')) ? 1 : c.textContent.length; if (o >= s.o && c.classList?.contains('math')) { n = c; break; } } n ??= [...s.p.querySelectorAll('.math')].pop(); }
  if (!n) return false;
  const st = V0(), ta = el('textarea', { className: 'eqin', 'aria-label': 'Equation. Type maths; Enter finishes.', autocomplete: 'off', spellcheck: false, rows: 1 }), bar = el('div', { className: 'eqbar' }), frame = el('div', { className: 'eqframe' });
  on = { node: n, root, ta, bar, frame, past: [], was: J(n, 'r').math, text: false }; n.live = true; st.append(frame, bar, ta); const h = holes(root).filter((r) => r !== root)[0]; goto(h || root, h ? 0 : root.n.length);
  ta.addEventListener('keydown', key); ta.addEventListener('input', (e) => { if (e.isComposing) return; keep(); const v = ta.value; ta.value = ''; for (const c of v.replace(/\r?\n/g, ' ')) if (on) type(c); if (on) done1(); });
  ta.addEventListener('paste', (e) => { e.preventDefault(); e.stopPropagation(); const v = e.clipboardData.getData('text/plain').trim().replace(/^\$+|\$+$/g, ''); if (!v) return; keep(); cutSel(); try { add(parse(v).n); } catch { for (const c of v) add([leaf(c)]); } done1(); });
  addEventListener('mousedown', away, true); n.addEventListener('mousedown', (e) => { if (!on || on.node !== n) return; e.preventDefault(); e.stopPropagation(); place(e.clientX, e.clientY); caret(); ta.focus({ preventScroll: true }); });
  if (at) { paint(); place(at.x, at.y); } done1(); return true;
}
export function finish(after = true) {
  if (!on) return; const { node: n, ta, bar, frame, root, was } = on, t = tex(root).trim(); removeEventListener('mousedown', away, true); on = null; [ta, bar, frame].forEach((x) => x.remove()); n.live = false; n.replaceChildren(m('math', [draw(root)]));
  const p = n.closest('p'); if (!p) { onchange(); return; } let o = 0; for (const c of p.childNodes) { if (c === n) break; o += c.nodeType === 3 ? c.length : c.classList?.contains('atom') || (c.nodeName === 'BR' && !c.classList.contains('ph')) ? 1 : c.textContent.length; }
  if (!t) { n.remove(); settle_(p); } setSel({ p, o: o + (t && after ? 1 : 0) }); if (t !== was) commit(); layout(); onchange(); E.root.focus({ preventScroll: true });
}
export const textMode = (v) => { if (on && v !== undefined) { on.text = v; on.ta.focus(); } return !!on?.text; };
export const linear = () => (on ? tex(on.root).trim() : '');
export const replace = (t) => { keep(); on.root = parse(t); goto(on.root, on.root.n.length); done1(); };
let O_, settle_; export const setup = (o, s) => { O_ = o; settle_ = s; };

/* ---------- what the ribbon offers ---------- */

export const READY = [['Area of a circle', 'A=\\pi r^{2}'], ['Quadratic formula', 'x=\\frac{-b\\pm\\sqrt{b^{2}-4ac}}{2a}'], ['Pythagorean theorem', 'a^{2}+b^{2}=c^{2}'], ['Binomial theorem', '\\left(x+a\\right)^{n}=\\sum_{k=0}^{n}\\left(\\array{n\\\\k}\\right)x^{k}a^{n-k}'], ['Expansion of a sum', '\\left(1+x\\right)^{n}=1+\\frac{nx}{1!}+\\frac{n\\left(n-1\\right)x^{2}}{2!}+\\cdots '], ['Taylor expansion', 'e^{x}=1+\\frac{x}{1!}+\\frac{x^{2}}{2!}+\\frac{x^{3}}{3!}+\\cdots '], ['Fourier series', 'f\\left(x\\right)=a_{0}+\\sum_{n=1}^{\\infty }\\left(a_{n}\\cos \\frac{n\\pi x}{L}+b_{n}\\sin \\frac{n\\pi x}{L}\\right)'], ['Trig identity', '\\sin \\alpha \\pm\\sin \\beta =2\\sin \\frac{\\alpha \\pm\\beta }{2}\\cos \\frac{\\alpha \\mp\\beta }{2}']];
const S0 = { Fraction: [['Stacked fraction', '\\frac{}{}'], ['Derivative', '\\frac{dy}{dx}'], ['Partial derivative', '\\frac{\\partial y}{\\partial x}'], ['Pi over 2', '\\frac{\\pi }{2}']], Script: [['Superscript', '{}^{}'], ['Subscript', '{}_{}'], ['Both', '{}_{}^{}'], ['x squared', 'x^{2}'], ['e to a power', 'e^{-i\\omega t}'], ['x sub 1', 'x_{1}']], Radical: [['Square root', '\\sqrt{}'], ['Root with degree', '\\sqrt[]{}'], ['Cube root', '\\sqrt[3]{}'], ['Quadratic root', '\\sqrt{b^{2}-4ac}']], Integral: [['Integral', '\\int{}'], ['With limits', '\\int_{}^{}{}'], ['Double', '\\iint{}'], ['Contour', '\\oint_{}{}'], ['From 0 to 1', '\\int_{0}^{1}xdx']], 'Large\nOperator': [['Sum', '\\sum_{}^{}{}'], ['Sum below', '\\sum_{}{}'], ['Product', '\\prod_{}^{}{}'], ['Sum from 1 to n', '\\sum_{i=1}^{n}x_{i}']], Bracket: [['Round', '\\left(\\right)'], ['Square', '\\left[\\right]'], ['Curly', '\\left\\{\\right\\}'], ['Size of', '\\left|\\right|'], ['Floor', '\\left⌊\\right⌋'], ['Ceiling', '\\left⌈\\right⌉'], ['Angle', '\\left⟨\\right⟩'], ['Cases', '\\left\\{\\array{&\\\\&}\\right.'], ['n over k', '\\left(\\array{\\\\}\\right)']], Function: FUN.filter((f) => !/lim|max|min/.test(f)).map((f) => [f, `\\${f} {}`]), Accent: Object.keys(ACC).map((a) => [{ bar: 'Bar', hat: 'Hat', vec: 'Arrow', dot: 'Dot', tilde: 'Tilde' }[a], `\\${a}{}`]), 'Limit\nand Log': [['Limit', '\\lim_{}'], ['Limit to infinity', '\\lim_{n\\to \\infty }'], ['Maximum', '\\max_{}'], ['Minimum', '\\min_{}'], ['Log with base', '\\log_{}'], ['Natural log', '\\ln ']], Matrix: [['1 by 2', '\\matrix{&}'], ['2 by 1', '\\matrix{\\\\}'], ['2 by 2', '\\matrix{&\\\\&}'], ['3 by 3', '\\matrix{&&\\\\&&\\\\&&}'], ['2 by 2, plain', '\\array{&\\\\&}'], ['2 by 2, round', '\\left(\\array{&\\\\&}\\right)'], ['2 by 2, determinant', '\\left|\\array{&\\\\&}\\right|'], ['Identity', '\\matrix{1&0\\\\0&1}']] };
export const STRUCT = S0;
export const SIGNS = { 'Basic Math': '±∞=≠∼×÷!∝<>≤≥∓≈≡∀∂√∪∩∅%°∃∈+−¬⋅…⋯', 'Greek Letters': 'αβγδεζηθικλμνξπρστφχψωΓΔΘΛΞΠΣΦΨΩ', Operators: '→←⇒⇔∉⊂⊆∧∨⊥∥∇∠ℏℓ' };
export const sign = (c) => (on ? (keep(), cutSel(), add([leaf(c)]), done1()) : insert(NAME[c] ? `\\${NAME[c]} ` : c));
/** Equations standing alone in their paragraph are shown at full size, as Word shows them. Goes over a copy: the live list is made again after every change. */
export const alone = () => { for (const e of [...E.body.getElementsByClassName('math')]) { const p = e.parentNode; const solo = p.nodeName === 'P' && ![...p.childNodes].some((c) => c !== e && !(c.nodeName === 'BR' && c.classList.contains('ph')) && !(c.nodeType === 3 && !c.data)); if (solo !== e.classList.contains('solo')) { e.classList.toggle('solo', solo); setMath(e, solo); } if (solo !== p.classList.contains('eqp') && (solo || !p.querySelector('.solo'))) p.classList.toggle('eqp', solo);} };
void D;
