// Changes to a picture itself: light and colour, frame, size of the file, and going back.
import { D, el } from './model.js';
import { dialog, menu, toast } from './ui.js';
import { gallery } from './gallery.js';
import * as O from './ops.js';

const first = new Map(); // each picture as it was before its first change, for this session
const load = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; };
const css = (v) => `brightness(${100 + v.br}%) contrast(${100 + v.co}%) saturate(${v.sa}%)${v.tint === 'gray' ? ' grayscale(1)' : v.tint === 'sepia' ? ' sepia(1)' : v.tint === 'invert' ? ' invert(1)' : ''}`;
async function bake(src, v) {
  const i = await load(src), c = el('canvas', { width: i.naturalWidth, height: i.naturalHeight }), x = c.getContext('2d');
  x.filter = css(v); x.drawImage(i, 0, 0);
  if (v.tint === 'wash') { x.filter = 'none'; x.fillStyle = 'rgb(255 255 255/.65)'; x.globalCompositeOperation = 'source-atop'; x.fillRect(0, 0, c.width, c.height); }
  return c.toDataURL(/^data:image\/jpe?g/.test(src) ? 'image/jpeg' : 'image/png', 0.92);
}
const set = (id, src, extra) => { if (!first.has(id)) first.set(id, D.doc.objs[id].src); O.setObject(id, { src, ...extra }); };
const ZERO = { br: 0, co: 0, sa: 100, tint: '' };
export function corrections(id) {
  const o = D.doc.objs[id], face = (v) => el('span', { className: 'face', style: 'width:76px;height:56px' }, el('img', { src: o.src, alt: '', style: `max-width:100%;max-height:100%;filter:${css(v)}` }));
  const P = [['As it is', {}], ['Brighter', { br: 20 }], ['Darker', { br: -20 }], ['More contrast', { co: 25 }], ['Softer', { co: -25 }], ['Vivid', { sa: 160 }], ['Grayscale', { tint: 'gray' }], ['Sepia', { tint: 'sepia' }], ['Washout', { tint: 'wash' }], ['Black and white', { tint: 'gray', co: 100 }]].map(([l, v]) => [l, { ...ZERO, ...v }]);
  const go = (v) => bake(o.src, v).then((s) => set(id, s)).catch(() => toast('That picture can’t be changed.', null, true));
  return [gallery(P.slice(1).map(([l, v]) => ({ face: face(v), label: l, run: () => go(v) })), { cols: 3, label: 'Corrections' }), '-', { label: 'More Options', run: () => { const pv = el('img', { src: o.src, alt: '', style: 'max-width:100%;max-height:240px' }), n = (k, l, a, b, v) => ({ id: k, label: l, type: 'range', min: a, max: b, value: v, live: (q) => (pv.style.filter = css(num(q))) }), num = (q) => ({ br: +q.br, co: +q.co, sa: +q.sa, tint: q.tint }); dialog({ title: 'Picture corrections', ok: 'Apply', fields: [el('div', { className: 'preview' }, pv), n('br', 'Brightness', -90, 100, 0), n('co', 'Contrast', -90, 100, 0), n('sa', 'Saturation', 0, 300, 100), { id: 'tint', label: 'Colour', type: 'select', options: [['', 'As it is'], ['gray', 'Grayscale'], ['sepia', 'Sepia'], ['wash', 'Washout'], ['invert', 'Inverted']], live: (q) => (pv.style.filter = css(num(q))) }], done: async (v) => { set(id, await bake(o.src, num(v))); } }); } },
    { label: 'Set Transparent Colour', run: () => { const c = el('input', { type: 'color', value: '#ffffff' }); void c; dialog({ title: 'Transparent colour', ok: 'Remove colour', fields: [{ id: 'c', label: 'Colour to clear', type: 'color', value: '#ffffff' }, { id: 't', label: 'How close a match, 0 to 100', type: 'number', min: 0, max: 100, value: 12 }], done: async ({ c: k, t }) => { set(id, await clear(o.src, k, t ?? 12)); } }); } }, { label: 'Remove Background', run: () => cutout(o.src).then((s) => set(id, s)).then(() => toast('Cleared the plain area around the edges. Reset Picture brings it back.')).catch(() => toast('That picture can’t be changed.', null, true)) }];
}
async function pixels(src) { const i = await load(src), c = el('canvas', { width: i.naturalWidth, height: i.naturalHeight }), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(i, 0, 0); return { c, x, d: x.getImageData(0, 0, c.width, c.height) }; }
async function clear(src, hex, tol) { const { c, x, d } = await pixels(src), [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), p = d.data, lim = (tol * 4.4) ** 2; for (let i = 0; i < p.length; i += 4) if ((p[i] - r) ** 2 + (p[i + 1] - g) ** 2 + (p[i + 2] - b) ** 2 <= lim) p[i + 3] = 0; x.putImageData(d, 0, 0); return c.toDataURL('image/png'); }
/** Clears the area joined to the edges whose colour changes only gradually. Suits plain backgrounds. */
async function cutout(src) {
  const { c, x, d } = await pixels(src), p = d.data, W = c.width, H = c.height, seen = new Uint8Array(W * H), q = [];
  const start = (i) => { if (!seen[i]) { seen[i] = 1; q.push(i); } }; for (let i = 0; i < W; i++) { start(i); start((H - 1) * W + i); } for (let j = 0; j < H; j++) { start(j * W); start(j * W + W - 1); }
  const near = (a, b) => Math.abs(p[a * 4] - p[b * 4]) + Math.abs(p[a * 4 + 1] - p[b * 4 + 1]) + Math.abs(p[a * 4 + 2] - p[b * 4 + 2]) < 24;
  while (q.length) { const i = q.pop(), u = i % W; for (const j of [u ? i - 1 : -1, u < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < W * H && !seen[j] && near(i, j)) { seen[j] = 1; q.push(j); } }
  for (let i = 0; i < seen.length; i++) if (seen[i]) p[i * 4 + 3] = 0; x.putImageData(d, 0, 0); return c.toDataURL('image/png');
}
export function picStyles(id) {
  const o = D.doc.objs[id], S = [['No Frame', {}], ['Thin Line', { lw: 0.75, line: '#1f2523' }], ['Thick White', { lw: 6, line: '#ffffff', shadow: true }], ['Thick Black', { lw: 6, line: '#1f2523' }], ['Rounded', { geom: 'round' }], ['Rounded, Shadow', { geom: 'round', shadow: true }], ['Oval', { geom: 'ellipse' }], ['Oval, Line', { geom: 'ellipse', lw: 3, line: '#185abd' }], ['Drop Shadow', { shadow: true }]];
  return [gallery(S.map(([l, d]) => ({ label: l, face: el('span', { className: 'face', style: 'width:84px;height:64px;border:0;background:#e9ebea' }, el('img', { src: o.src, alt: '', style: `width:58px;height:42px;object-fit:cover;${d.geom ? `border-radius:${d.geom === 'ellipse' ? '50%' : '8px'};` : ''}${d.lw ? `outline:${Math.max(1, d.lw / 2)}px solid ${d.line};` : ''}${d.shadow ? 'box-shadow:2px 2px 5px rgb(0 0 0/.45);' : ''}` })), run: () => O.setObject(id, { data: d }) })), { cols: 3, label: 'Picture styles' }), '-', { label: 'Border Options', run: () => { const d = o.data || {}; dialog({ title: 'Picture border', fields: [{ row: [{ id: 'lw', label: 'Width, pt', type: 'number', min: 0, max: 30, value: d.lw || 0 }, { id: 'line', label: 'Colour', type: 'color', value: d.line || '#1f2523' }, { id: 'geom', label: 'Shape', type: 'select', value: d.geom || '', options: [['', 'Rectangle'], ['round', 'Rounded'], ['ellipse', 'Oval']] }] }, { id: 'shadow', type: 'check', label: 'Shadow', value: d.shadow }], done: (v) => { O.setObject(id, { data: { ...(v.lw ? { lw: v.lw, line: v.line } : {}), ...(v.geom ? { geom: v.geom } : {}), ...(v.shadow ? { shadow: true } : {}) } }); } }); } }];
}
export function compress(id) {
  const shrink = async (all, dpi) => {
    let was = 0, now = 0;
    for (const k of all ? Object.keys(D.doc.objs).filter((k) => D.doc.objs[k].kind === 'image') : [id]) {
      const o = D.doc.objs[k], [l, t, r, b] = o.crop?.length === 4 ? o.crop : [0, 0, 0, 0], i = await load(o.src), sw = i.naturalWidth * (1 - l - r), sh = i.naturalHeight * (1 - t - b), s = Math.min(1, ((o.w / 72) * dpi) / sw), c = el('canvas', { width: Math.max(1, Math.round(sw * s)), height: Math.max(1, Math.round(sh * s)) });
      c.getContext('2d').drawImage(i, i.naturalWidth * l, i.naturalHeight * t, sw, sh, 0, 0, c.width, c.height);
      const out = c.toDataURL(/^data:image\/jpe?g/.test(o.src) ? 'image/jpeg' : 'image/png', 0.85); was += o.src.length; if (out.length < o.src.length || o.crop) { set(k, out, { crop: null }); now += out.length; } else now += o.src.length;
    }
    toast(now < was ? `Pictures are ${Math.round((1 - now / was) * 100)}% smaller` : 'Already as small as it can be at this quality');
  };
  return [{ head: 'This picture' }, { label: 'Print quality, 220 dpi', run: () => shrink(false, 220) }, { label: 'Screen quality, 150 dpi', run: () => shrink(false, 150) }, { label: 'Email quality, 96 dpi', run: () => shrink(false, 96) }, { head: 'Every picture' }, { label: 'Print quality, 220 dpi', run: () => shrink(true, 220) }, { label: 'Email quality, 96 dpi', run: () => shrink(true, 96) }];
}
export function resetPic(id) { const o = D.doc.objs[id], [l, t, r, b] = o.crop?.length === 4 ? o.crop : [0, 0, 0, 0]; O.setObject(id, { src: first.get(id) || o.src, crop: null, data: {}, rot: 0, fh: false, fv: false, w: +(o.w / (1 - l - r)).toFixed(1), h: +(o.h / (1 - t - b)).toFixed(1) }); }
void menu;
