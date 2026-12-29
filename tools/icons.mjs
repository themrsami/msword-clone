// Packs the Fluent UI System Icons (MIT, Microsoft) this program uses into ui/icons.js.
// node tools/icons.mjs <folder holding the svg files> [sheet.html]
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
const dir = process.argv[2], sheet = process.argv[3];
// name: file[:size] then tints. Tint "b" colours the whole icon; "b1,3" colours parts 1 and 3; "b+" all but the first. b blue, o orange, g green, r red, p purple, y yellow.
const SPEC = `
paste clipboard_paste o0|cut cut|copy copy b1|painter paint_brush o|grow font_increase b1|shrink font_decrease b1|case text_change_case|clear text_clear_formatting p0|bold text_bold|italic text_italic|underline text_underline|strike text_strikethrough|sub text_subscript b1|sup text_superscript b1|effects text_effects b|highlight highlight|color text_color
bullet text_bullet_list_ltr b3,4,5|number text_number_list_ltr b0,1,2|multi text_bullet_list_tree b3,4,5|outdent text_indent_decrease_ltr b1|indent text_indent_increase_ltr b1|ltr text_paragraph_direction_right b1|rtl text_paragraph_direction_left b1|sort text_sort_ascending b1,2|marks text_paragraph|left text_align_left|center text_align_center|right text_align_right|justify text_align_justify|spacing text_line_spacing b0,1|shade paint_bucket b1|border border_all
find search|replace arrow_swap b1|select cursor|dictate mic b1|sensitivity shield_lock b1|editor edit_line_horizontal_3 b
cover document_one_page|blankpage document|pagebreak document_page_break b2,3,4,5,6|table table|image image b|shapes shapes b1|icons icons b1|smartart document_flowchart g+|chart data_bar_vertical b1|screen screenshot g+|video video_clip b+|link link b1,2|bookmark bookmark b|xref document_link b+|comment comment_add g1|header document_header o+|footer document_footer b+|pageno document_page_number b+|textbox textbox b+|parts document_toolbox b+|wordart text_effects b|dropcap text_drop_cap b0|sign signature b1|date calendar_clock b1|object document_arrow_down b1|equation math_formula b1|symbol omega
themes document_theme b+|colors color o+|fonts text_font b1|paraspace text_line_spacing b0,1|default checkmark_circle g|watermark document_text r+|pagecolor color_fill b0,1|pageborder document_border o+
crop crop b|text text_t|textdir text_direction_rotate_90_right b0|group group b|ungroup group_dismiss r|history history b|pen calligraphy_pen b|eraser eraser_medium p|formula math_formula b1
margins document_margins b+|orient orientation b1,3|size document_width b2,3|columns text_column_two b0,1,2,3|breaks document_page_break b2,3,4,5,6|linenums text_number_list_ltr b0,1,2|hyphen text_whole_word b1|position text_position_square b1|wrap text_wrap b1|selpane select_object o4,5,6,7|align align_left b0|rotate rotate_right b1|before text_add_space_before b2|after text_add_space_after b2
toc text_bullet_list_square b+|addtext text_add g1|update arrow_sync b|footnote text_footnote b2|endnote document_endnote b1,2|nextnote arrow_right b|shownotes document_bullet_list b+|cite text_quote g|sources library b1|biblio book_open b|caption image_alt_text b1|figures document_image b1,2|markindex tag g|index document_search b1|markta document_ribbon g1,2|toa document_bullet_list_multiple b+
envelope mail|labels document_table b+|startmerge document_multiple b1|recipients people_list b0,1|editlist people_edit b0,1|hlfields highlight o|address contact_card b+|greeting person_chat b0|field document_data b+|rule branch b|match arrow_swap b1|preview text_proofing_tools_abc b1,2,3|first arrow_previous|prevrec chevron_left|nextrec chevron_right|last arrow_next|findperson person_search b1|checkmerge document_checkmark g1|finish document_arrow_right b1|pdf document_pdf r+
spell text_grammar_checkmark g0|thesaurus book_search b+|wordcount text_word_count b0,4,5|read read_aloud b1,2|access accessibility_checkmark b1|translate translate b1|language local_language b1,2|newcm comment_add g1|delcm comment_dismiss r1|prevcm comment_arrow_left b1|nextcm comment_arrow_right b1|showcm comment_multiple b1|track document_edit b1|markup document_text b+|changes text_bullet_list_square_edit b1|accept document_checkmark g1|reject document_dismiss r1|prevch arrow_left b|nextch arrow_right b|compare column_double_compare b1|lock document_lock o1
readmode book_open|print_l document_text b+|web document_globe b1,2,3,4|outline text_bullet_list_tree b3,4,5|draft text_align_left|focus full_screen_maximize|immersive book_open_microphone b1|vertical arrow_autofit_height b1,2|side dual_screen_span b+|zoom zoom_in b+|z100 document_100 b1,2,3|onepage document|multipage document_multiple|pagewidth arrow_autofit_width b1,2|newwin window_new g+|arrange layout_row_two|split split_horizontal b2|sidebyside layout_column_two|sync arrow_sync|switch window_multiple b1|macros script b|record record r+|play play g|props document_settings b1
save save p|saveplain save|comments comment|solid cube b|forward position_forward o1|backward position_backward o1|undo arrow_undo|redo arrow_redo|home home|new add_circle|open folder_open|share share|info info|saveas save_edit|print print|export document_arrow_right|closedoc folder|account person_circle|options options|back arrow_circle_left|search search|pin pin|pinned pin_off|check checkmark|down chevron_down|up chevron_up|next chevron_right|prev chevron_left|close dismiss|help question_circle|keys keyboard|shield shield|edit edit|doc document_text b+|min subtract|max maximize|restore square_multiple|folderopen folder_open o|mailto mail
cellshade paint_bucket b1|tborder border_all|editobj edit|rowabove table_stack_above b1|rowbelow table_stack_below b1|colleft table_stack_left b1|colright table_stack_right b1|delrow table_delete_row r2|delcol table_delete_column r2|deltable table_dismiss r1|merge table_cells_merge b+|tsplit table_cells_split b+|even table_resize_column b+|tcolor color_line b0|headerrow table_freeze_row b|cellalign textbox_align_middle b+|describe image_alt_text b1|replacepic image_arrow_counterclockwise b1|delete delete r
`.trim().split(/[|\n]/).map((s) => s.trim()).filter(Boolean);

// Split a path into islands: outer shapes with the holes that sit inside them.
function islands(d) {
  let x = 0, y = 0, sx = 0, sy = 0, cur; const subs = [], f = (v) => +v.toFixed(2);
  // Arc flags can be packed together ("a1 1 0 01.5.5"), so arcs are read from the raw text.
  const segs = [...d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)].map(([, k, a]) => [k, a]);
  const nums = (k, a) => { if (!/a/i.test(k)) return (a.match(/-?(?:\d+\.?\d*|\.\d+)/g) || []).map(Number); const o = []; let s = a; const num = /^[\s,]*(-?(?:\d+\.?\d*|\.\d+))/, fl = /^[\s,]*([01])/; while (s.trim()) for (const r of [num, num, num, fl, fl, num, num]) { const m = s.match(r); if (!m) return o; o.push(+m[1]); s = s.slice(m[0].length); } return o; };
  const pt = (px, py) => { cur.p.push([px, py]); cur.b = [Math.min(cur.b[0], px), Math.min(cur.b[1], py), Math.max(cur.b[2], px), Math.max(cur.b[3], py)]; };
  // Points along an arc, so that circles are measured by their true outline.
  const arc = (x1, y1, [rx, ry, , large, sweep], x2, y2) => {
    const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2, k = Math.max(1, Math.sqrt((dx / rx) ** 2 + (dy / ry) ** 2)); rx *= k; ry *= k;
    const q = Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * dy * dy - ry * ry * dx * dx) / (rx * rx * dy * dy + ry * ry * dx * dx || 1))) * (large === sweep ? -1 : 1);
    const cx = (q * rx * dy) / ry + (x1 + x2) / 2, cy = (-q * ry * dx) / rx + (y1 + y2) / 2, t1 = Math.atan2((y1 - cy) / ry, (x1 - cx) / rx); let dt = Math.atan2((y2 - cy) / ry, (x2 - cx) / rx) - t1;
    if (sweep && dt < 0) dt += 2 * Math.PI; if (!sweep && dt > 0) dt -= 2 * Math.PI;
    for (let i = 1; i < 12; i++) pt(cx + rx * Math.cos(t1 + (dt * i) / 12), cy + ry * Math.sin(t1 + (dt * i) / 12));
  };
  const start = () => { cur = { d: `M${f(x)} ${f(y)}`, b: [x, y, x, y], p: [[x, y]] }; subs.push(cur); sx = x; sy = y; };
  let closed = false;
  for (const [k, a] of segs) {
    const K = k.toUpperCase(), rel = k !== K, v = nums(k, a), size = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 }[K];
    if (K === 'Z') { cur.d += 'Z'; x = sx; y = sy; closed = true; continue; }
    for (let j = 0, first = true; j < v.length; j += size, first = false) {
      const p = v.slice(j, j + size), bx = rel ? x : 0, by = rel ? y : 0;
      if (K === 'M' && first) { x = bx + p[0]; y = by + p[1]; start(); closed = false; continue; }
      if (closed) { start(); closed = false; }
      if (K === 'H') { x = bx + p[0]; cur.d += `H${f(x)}`; } else if (K === 'V') { y = by + p[0]; cur.d += `V${f(y)}`; }
      else if (K === 'A') { arc(x, y, p, bx + p[5], by + p[6]); x = bx + p[5]; y = by + p[6]; cur.d += `A${p[0]} ${p[1]} ${p[2]} ${p[3]} ${p[4]} ${f(x)} ${f(y)}`; }
      else { const q = p.map((t, m) => f(t + (m % 2 ? by : bx))); if (K === 'C') for (let t = .1; t < 1; t += .1) { const u = 1 - t, z = (i, o) => u * u * u * o + 3 * u * u * t * q[i] + 3 * u * t * t * q[i + 2] + t * t * t * q[i + 4]; pt(z(0, x), z(1, y)); } x = bx + p[p.length - 2]; y = by + p[p.length - 1]; cur.d += (K === 'M' ? 'L' : K) + q.join(' '); }
      pt(x, y);
    }
  }
  const inside = (a, b) => a !== b && a.b[0] >= b.b[0] - .02 && a.b[1] >= b.b[1] - .02 && a.b[2] <= b.b[2] + .02 && a.b[3] <= b.b[3] + .02 && (b.b[2] - b.b[0]) * (b.b[3] - b.b[1]) > (a.b[2] - a.b[0]) * (a.b[3] - a.b[1]);
  const area = (a) => (a.b[2] - a.b[0]) * (a.b[3] - a.b[1]);
  // A shape drawn the other way round from its surroundings is a hole and stays with them; the rest are parts.
  const turn = (g) => Math.sign(g.p.reduce((t, [x0, y0], i) => { const [x1, y1] = g.p[(i + 1) % g.p.length]; return t + x0 * y1 - x1 * y0; }, 0));
  subs.sort((a, b) => area(b) - area(a)); const out = [];
  for (const s of subs) { const o = out.filter((g) => inside(s, g)).pop(); s.t = turn(s); if (o && s.t !== o.t) o.d += s.d; else out.push(s); }
  return out.map((o) => o.d);
}
const load = (n, sizes, st = 'regular') => { for (const s of sizes) { const p = `${dir}/${n}_${s}_${st}.svg`; if (existsSync(p)) return [s, [...readFileSync(p, 'utf8').matchAll(/ d="([^"]+)"/g)].map((m) => m[1])]; } };
const out = {}, missing = []; let html = '';
for (const s of SPEC) {
  const [name, file, tint = ''] = s.split(' '), e = {};
  for (const [k, sizes] of [['s', [20, 16, 24]], ['l', [32, 28, 24, 48, 20]]]) {
    const g = load(file, sizes); if (!g) { if (k === 's') missing.push(`${name}=${file}`); continue; }
    if (k === 'l') { const lt = load(file, [32], 'light'); if (lt) { g[0] = lt[0]; g[1] = lt[1]; g.light = true; } }
    const parts = g[1].flatMap(islands), hot = tint[1] === '+' ? parts.map((_, i) => i).slice(1) : tint.length > 1 ? tint.slice(1).split(',').map(Number) : tint ? parts.map((_, i) => i) : [];
    e[k] = [g[0], parts.filter((_, i) => !hot.includes(i)).join(''), hot.length ? parts.filter((_, i) => hot.includes(i)).join('') : undefined, tint[0]].map((x) => x ?? 0);
    if (k === 'l') e[k].push(g.light ? 0 : { 24: .55, 28: .45, 32: .65, 20: .3 }[g[0]] || 0);
    if (sheet && (k === 'l' || 1)) html += `<figure><svg viewBox="0 0 ${g[0]} ${g[0]}" width="46">${parts.map((p, i) => `<path d="${p}" fill="${hot.includes(i) ? { b: '#1a73c9', o: '#d9730d', g: '#1b8a45', r: '#c4314b', p: '#8a3fb0' }[tint[0]] : '#3b3b3b'}"/>`).join('')}</svg><figcaption>${name}${k} ${parts.length}</figcaption></figure>`;
  }
  out[name] = e;
}
if (missing.length) console.log('missing', missing.join(' '));
writeFileSync(new URL('../ui/icons.js', import.meta.url), `// Made by tools/icons.mjs from Fluent UI System Icons, (c) Microsoft Corporation, MIT licence (see licences/fluent-icons.txt).\n// name: { s: small, l: large }, each [grid size, plain part, tinted part, tint, thinning].\nexport const ICONS = ${JSON.stringify(out)};\n`);
if (sheet) writeFileSync(sheet, `<style>body{display:grid;grid-template-columns:repeat(26,1fr);gap:6px;font:11px Segoe UI}figure{margin:0;text-align:center}</style>${html}`);
console.log(Object.keys(out).length, 'icons');
