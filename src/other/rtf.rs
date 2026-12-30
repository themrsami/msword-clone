//! Rich Text Format, in and out.
use super::{data_url, grid, picture, push_text, style_of, Counter};
use crate::docx_read::Loaded;
use crate::model::*;
use std::collections::HashMap;
use std::fmt::Write;

const HIGH: [char; 32] = ['\u{20ac}', ' ', '\u{201a}', '\u{192}', '\u{201e}', '\u{2026}', '\u{2020}', '\u{2021}', '\u{2c6}', '\u{2030}', '\u{160}', '\u{2039}', '\u{152}', ' ', '\u{17d}', ' ', ' ', '\u{2018}', '\u{2019}', '\u{201c}', '\u{201d}', '\u{2022}', '\u{2013}', '\u{2014}', '\u{2dc}', '\u{2122}', '\u{161}', '\u{203a}', '\u{153}', ' ', '\u{17e}', '\u{178}'];
/// A byte of Windows western text.
pub fn ansi(b: u8) -> char { if (0x80..0xa0).contains(&b) { HIGH[b as usize - 0x80] } else { b as char } }
fn tw(v: f32) -> i32 { (v * 20.0).round() as i32 }

/* ---------- writing ---------- */

struct Out<'a> { d: &'a Doc, lists: Vec<(String, u32, Para)>, fonts: Vec<String>, colors: Vec<String>, count: Counter, s: String }
impl Out<'_> {
    fn font(&mut self, f: &str) -> usize { self.fonts.iter().position(|x| x == f).unwrap_or_else(|| { self.fonts.push(f.into()); self.fonts.len() - 1 }) }
    fn color(&mut self, c: &str) -> usize { 1 + self.colors.iter().position(|x| x == c).unwrap_or_else(|| { self.colors.push(c.into()); self.colors.len() - 1 }) }
    fn text(&mut self, t: &str) {
        for c in t.chars() {
            match c {
                '\\' | '{' | '}' => { self.s.push('\\'); self.s.push(c) }
                '\t' => self.s.push_str("\\tab "), '\u{a0}' => self.s.push_str("\\~"), '\n' => self.s.push_str("\\line "),
                ' '..='~' => self.s.push(c),
                c => for u in c.encode_utf16(&mut [0; 2]) { let _ = write!(self.s, "\\u{}?", *u as i16); },
            }
        }
    }
    fn look(&mut self, r: &Run, st: &Style) {
        let on = |v: Option<bool>, d: Option<bool>| v.or(d) == Some(true);
        let cs = r.st.as_deref().and_then(|i| self.d.styles.iter().find(|s| s.ch && s.id == i)).cloned().unwrap_or_default();
        let f = self.font(r.font.as_deref().or(cs.font.as_deref()).or(st.font.as_deref()).unwrap_or("Calibri"));
        let _ = write!(self.s, "\\f{f}\\fs{}", (r.size.or(cs.size).or(st.size).unwrap_or(11.0) * 2.0).round());
        if on(r.b.or(cs.b), st.b) { self.s.push_str("\\b"); }
        if on(r.i.or(cs.i), st.i) { self.s.push_str("\\i"); }
        if let Some(u) = r.u.as_deref().filter(|u| *u != "none") { self.s.push_str(match u { "double" => "\\uldb", "dotted" => "\\uld", "dashed" => "\\uldash", "wavy" => "\\ulwave", _ => "\\ul" }); }
        if r.s == Some(true) { self.s.push_str("\\strike"); }
        if r.ds == Some(true) { self.s.push_str("\\striked1"); }
        match r.va.as_deref() { Some("sup") => self.s.push_str("\\super"), Some("sub") => self.s.push_str("\\sub"), _ => {} }
        if on(r.caps, st.caps) { self.s.push_str("\\caps"); }
        if r.sc == Some(true) { self.s.push_str("\\scaps"); }
        if r.hide == Some(true) { self.s.push_str("\\v"); }
        if let Some(v) = r.sp { let _ = write!(self.s, "\\expndtw{}", tw(v)); }
        if let Some(c) = r.color.as_deref().or(cs.color.as_deref()).or(st.color.as_deref()).filter(|c| c.len() == 7) { let c = self.color(c); let _ = write!(self.s, "\\cf{c}"); }
        if let Some(c) = r.hl.as_deref().filter(|c| c.len() == 7) { let c = self.color(c); let _ = write!(self.s, "\\chshdng0\\chcbpat{c}\\cb{c}"); }
        self.s.push(' ');
    }
    fn run(&mut self, r: &Run, st: &Style) {
        if r.del.is_some() { return }
        if let Some(b) = &r.bm { let _ = write!(self.s, "{{\\*\\bkmkstart {b}}}{{\\*\\bkmkend {b}}}"); return }
        if let Some(b) = r.br.as_deref() { self.s.push_str(match b { "page" => "\\page ", "column" => "\\column ", _ => "\\line " }); return }
        if let Some(o) = r.obj.as_ref().and_then(|o| self.d.objs.get(o)) {
            if let Some((mime, b)) = picture(&o.src).filter(|p| matches!(p.0, "image/png" | "image/jpeg")) {
                let _ = write!(self.s, "{{\\pict{}\\picwgoal{}\\pichgoal{}\n", if mime == "image/png" { "\\pngblip" } else { "\\jpegblip" }, tw(o.w), tw(o.h));
                for (i, v) in b.iter().enumerate() { let _ = write!(self.s, "{v:02x}"); if i % 64 == 63 { self.s.push('\n'); } }
                self.s.push('}');
            }
            return;
        }
        if let Some(n) = r.note.as_ref().and_then(|n| self.d.notes.get(n)) {
            let _ = write!(self.s, "{{\\super\\chftn{{\\footnote{}\\pard\\plain{{\\super\\chftn}} ", if n.kind == "endnote" { "\\ftnalt" } else { "" });
            let base = Style { size: Some(9.0), ..st.clone() };
            for r in &n.runs { self.run(r, &base); }
            self.s.push_str("}}");
            return;
        }
        let words = r.math.as_deref().unwrap_or(&r.t);
        self.s.push('{');
        self.look(r, st);
        let field = r.f.as_deref().map(|f| match f.split(' ').next() { Some("PAGE" | "NUMPAGES" | "DATE" | "TIME" | "MERGEFIELD" | "TITLE" | "AUTHOR") => f.to_string(), _ => String::new() }).filter(|f| !f.is_empty())
            .or_else(|| r.href.as_ref().map(|h| if let Some(b) = h.strip_prefix('#') { format!("HYPERLINK \\\\l \"{b}\"") } else { format!("HYPERLINK \"{}\"", h.replace(['{', '}', '\\'], "")) }));
        if let Some(f) = &field { let _ = write!(self.s, "{{\\field{{\\*\\fldinst {f}}}{{\\fldrslt "); }
        self.text(words);
        if field.is_some() { self.s.push_str("}}"); }
        self.s.push('}');
    }
    fn para(&mut self, p: &Para, cell: bool, end: &str) {
        let st = style_of(self.d, p.style.as_deref());
        self.s.push_str("\\pard\\plain");
        if cell { self.s.push_str("\\intbl"); }
        if let Some(i) = p.style.as_ref().and_then(|s| self.d.styles.iter().position(|x| x.id == *s)) { let _ = write!(self.s, "\\s{i}"); }
        if let Some(l) = st.ol { let _ = write!(self.s, "\\outlinelevel{l}"); }
        let list = p.list.is_some();
        let il = p.il.or(st.il).unwrap_or(if list { 36.0 + 36.0 * p.lvl as f32 } else { 0.0 });
        let fi = p.fi.or(st.fi).unwrap_or(if list { -18.0 } else { 0.0 });
        let _ = write!(self.s, "\\li{}\\ri{}\\fi{}\\sb{}\\sa{}", tw(il), tw(p.ir.or(st.ir).unwrap_or(0.0)), tw(fi), tw(p.sb.or(st.sb).unwrap_or(0.0)), tw(p.sa.or(st.sa).unwrap_or(0.0)));
        if let Some(v) = p.lp { let _ = write!(self.s, "\\sl-{}\\slmult0", tw(v)); } else if let Some(v) = p.la { let _ = write!(self.s, "\\sl{}\\slmult0", tw(v)); } else if let Some(v) = p.lh.or(st.lh) { let _ = write!(self.s, "\\sl{}\\slmult1", (v * 240.0).round()); }
        self.s.push_str(match p.align.as_deref().or(st.align.as_deref()) { Some("center") => "\\qc", Some("right") => "\\qr", Some("justify") => "\\qj", _ => "\\ql" });
        if p.rtl == Some(true) { self.s.push_str("\\rtlpar"); }
        for (on, w) in [(p.pb, "\\pagebb"), (p.kn.or(st.kn) == Some(true), "\\keepn"), (p.kl == Some(true), "\\keep")] { if on { self.s.push_str(w); } }
        if let Some(l) = &p.list {
            let lid = p.lid.unwrap_or(1);
            let n = self.lists.iter().position(|x| x.0 == *l && x.1 == lid).unwrap_or_else(|| { self.lists.push((l.clone(), lid, p.clone())); self.lists.len() - 1 }) + 1;
            let _ = write!(self.s, "\\ls{n}\\ilvl{}", p.lvl);
        }
        for t in &p.tabs {
            self.s.push_str(match t.a.as_deref() { Some("center") => "\\tqc", Some("right") => "\\tqr", Some("decimal") => "\\tqdec", _ => "" });
            self.s.push_str(match t.l.as_deref() { Some("dot") => "\\tldot", Some("dash") => "\\tlhyph", Some("line") => "\\tlul", _ => "" });
            let _ = write!(self.s, "\\tx{}", tw(t.p));
        }
        if let Some(c) = p.shade.as_deref().or(st.shade.as_deref()).filter(|c| c.len() == 7) { let c = self.color(c); let _ = write!(self.s, "\\cbpat{c}"); }
        for b in p.bd.as_deref().or(st.bd.as_deref()).unwrap_or("").chars() { let _ = write!(self.s, "\\brdr{b}\\brdrs\\brdrw{}", tw(p.bdw.unwrap_or(0.5))); }
        self.s.push(' ');
        if let Some((mark, dot)) = self.count.next(self.d, p) {
            let _ = dot;
            self.s.push_str("{\\listtext\\f0 "); self.text(&mark); self.s.push_str("\\tab}");
        }
        for r in &p.runs { self.run(r, &st); }
        self.s.push_str(end);
        self.s.push('\n');
        if let Some(s) = &p.sec { self.s.push_str("\\sect"); self.page(&s.page); }
    }
    fn table(&mut self, t: &Table) {
        let mut down: HashMap<usize, (u32, u32)> = HashMap::new(); // column -> rows left, width in columns
        let total = t.cols.len();
        for (y, r) in t.rows.iter().enumerate() {
            let mut slots: Vec<(usize, u32, Option<&Cell>, bool)> = vec![];
            let (mut x, mut k) = (0, 0);
            while x < total {
                if let Some((left, w)) = down.get_mut(&x) { let w = *w; *left -= 1; if *left == 0 { down.remove(&x); } slots.push((x, w, None, true)); x += w as usize; continue }
                let Some(c) = r.get(k) else { break }; k += 1;
                let w = c.cs.unwrap_or(1).max(1);
                let tall = c.rs.unwrap_or(1) > 1;
                if tall { down.insert(x, (c.rs.unwrap_or(1) - 1, w)); }
                slots.push((x, w, Some(c), tall)); x += w as usize;
            }
            let _ = write!(self.s, "\\trowd\\trgaph108\\trleft0{}", if y == 0 && t.header { "\\trhdr" } else { "" });
            if let Some(h) = t.rh.get(y).filter(|h| **h != 0.0) { let _ = write!(self.s, "\\trrh{}", tw(*h)); }
            for (x, w, c, tall) in &slots {
                if *tall { self.s.push_str(if c.is_some() { "\\clvmgf" } else { "\\clvmrg" }); }
                if let Some(c) = c {
                    self.s.push_str(match c.va.as_deref() { Some("middle") => "\\clvertalc", Some("bottom") => "\\clvertalb", _ => "\\clvertalt" });
                    if let Some(c) = c.shade.as_deref().filter(|c| c.len() == 7) { let c = self.color(c); let _ = write!(self.s, "\\clcbpat{c}"); }
                }
                if t.border.as_deref() != Some("none") { for b in ["t", "l", "b", "r"] { let _ = write!(self.s, "\\clbrdr{b}\\brdrs\\brdrw10"); } }
                let edge: f32 = t.cols[..(x + *w as usize).min(total)].iter().sum();
                let _ = write!(self.s, "\\cellx{}", tw(edge));
            }
            self.s.push('\n');
            for (_, _, c, _) in &slots {
                let blocks: Vec<&Para> = c.map(|c| flat(&c.blocks)).unwrap_or_default();
                if blocks.is_empty() { self.s.push_str("\\pard\\intbl\\cell\n"); }
                for (i, p) in blocks.iter().enumerate() { self.para(p, true, if i + 1 == blocks.len() { "\\cell" } else { "\\par" }); }
            }
            self.s.push_str("\\row\n");
        }
    }
    fn blocks(&mut self, b: &[Block]) { for b in b { match b { Block::P(p) => self.para(p, false, "\\par"), Block::Table(t) => self.table(t) } } }
    fn page(&mut self, p: &Page) {
        let _ = write!(self.s, "\\sectd\\pgwsxn{}\\pghsxn{}\\margtsxn{}\\margbsxn{}\\marglsxn{}\\margrsxn{}\\headery{}\\footery{}{}{}\n", tw(p.w), tw(p.h), tw(p.mt), tw(p.mb), tw(p.ml), tw(p.mr), tw(p.hd.unwrap_or(p.mt / 2.0)), tw(p.fd.unwrap_or(p.mb / 2.0)),
            if p.w > p.h { "\\lndscpsxn" } else { "" }, if p.cols > 1 { format!("\\cols{}\\colsx{}", p.cols, tw(p.gap)) } else { String::new() });
    }
}
/// The list tables Word reads, so lists stay lists.
fn list_tables(d: &Doc, lists: &[(String, u32, Para)]) -> String {
    if lists.is_empty() { return String::new() }
    let (mut a, mut b) = (String::from("{\\*\\listtable"), String::from("{\\*\\listoverridetable"));
    for (i, (kind, lid, p)) in lists.iter().enumerate() {
        let (own, id) = (d.lists.get(&lid.to_string()), 1000 + i);
        let _ = write!(a, "{{\\list\\listtemplateid{id}");
        for l in 0..9usize {
            let (mark, dot) = Counter::default().next(d, &Para { lvl: l as u8, ..p.clone() }).unwrap_or_default();
            let v = own.and_then(|o| o.get(l));
            let (code, text, places) = if dot {
                let c = mark.chars().next().unwrap_or('\u{2022}');
                (23, format!("\\'01\\u{}?", c as u32 as u16 as i16), String::new())
            } else {
                let many = matches!(kind.as_str(), "multi" | "legal");
                let f = v.map(|v| v.f.as_str()).unwrap_or(match kind.as_str() { "multi" | "legal" => "decimal", "roman" => ["upperRoman", "upperLetter", "decimal"][l % 3], "lower" => ["lowerLetter", "lowerRoman", "decimal"][l % 3], "upper" => ["upperLetter", "decimal", "lowerLetter"][l % 3], _ => ["decimal", "lowerLetter", "lowerRoman"][l % 3] });
                let pattern = v.map(|v| v.t.clone()).unwrap_or_else(|| if many { (1..=l + 1).map(|k| format!("%{k}")).collect::<Vec<_>>().join(".") } else { format!("%{}{}", l + 1, if kind == "paren" { ")" } else { "." }) });
                let (mut out, mut at, mut n) = (String::new(), String::new(), 0);
                let mut ch = pattern.chars().peekable();
                while let Some(c) = ch.next() {
                    n += 1;
                    match (c, ch.peek().and_then(|d| d.to_digit(10)).filter(|d| *d > 0)) { ('%', Some(k)) => { ch.next(); let _ = write!(out, "\\'{:02x}", k - 1); let _ = write!(at, "\\'{n:02x}"); } (c, _) if c.is_ascii() && !matches!(c, '\\' | '{' | '}' | ';') => out.push(c), (c, _) => { let _ = write!(out, "\\u{}?", c as u32 as u16 as i16); } }
                }
                (match f { "upperRoman" => 1, "lowerRoman" => 2, "upperLetter" => 3, "lowerLetter" => 4, "ordinal" => 5, "decimalZero" => 22, _ => 0 }, format!("\\'{n:02x}{out}"), at)
            };
            let _ = write!(a, "{{\\listlevel\\levelnfc{code}\\leveljc0\\levelfollow0\\levelstartat{}{{\\leveltext{text};}}{{\\levelnumbers{places};}}\\fi-360\\li{}}}", v.and_then(|v| v.s).unwrap_or(1), 720 + 720 * l);
        }
        let _ = write!(a, "\\listid{id}}}");
        let _ = write!(b, "{{\\listoverride\\listid{id}\\listoverridecount0\\ls{}}}", i + 1);
    }
    a + "}" + &b + "}"
}
/// Every paragraph in a cell; a table inside a table is written as its lines.
fn flat(b: &[Block]) -> Vec<&Para> { b.iter().flat_map(|b| match b { Block::P(p) => vec![p], Block::Table(t) => t.rows.iter().flatten().flat_map(|c| flat(&c.blocks)).collect() }).collect() }

pub fn write(d: &Doc) -> Vec<u8> {
    let mut o = Out { d, lists: vec![], fonts: vec![], colors: vec![], count: Counter::default(), s: String::new() };
    o.font(style_of(d, None).font.as_deref().unwrap_or("Calibri"));
    let first = d.blocks.iter().find_map(|b| if let Block::P(p) = b { p.sec.as_deref() } else { None });
    o.page(first.map(|s| &s.page).unwrap_or(&d.page));
    let title = if first.map(|s| s.page.first).unwrap_or(d.first) { o.s.push_str("\\titlepg"); true } else { false };
    if d.even { o.s.push_str("\\facingp"); }
    let (h, f, h1, f1, h2, f2) = first.map(|s| (&s.hdr, &s.ftr, &s.hdr1, &s.ftr1, &s.hdr2, &s.ftr2)).unwrap_or((&d.hdr, &d.ftr, &d.hdr1, &d.ftr1, &d.hdr2, &d.ftr2));
    for (tag, b, on) in [("header", h, !d.even), ("headerr", h, d.even), ("footer", f, !d.even), ("footerr", f, d.even), ("headerf", h1, title), ("footerf", f1, title), ("headerl", h2, d.even), ("footerl", f2, d.even)] {
        if on && !b.is_empty() { let _ = write!(o.s, "{{\\{tag} "); o.blocks(b); o.s.push('}'); }
    }
    o.blocks(&d.blocks);
    let mut styles = String::from("{\\stylesheet");
    for (i, s) in d.styles.iter().enumerate().filter(|s| !s.1.ch) {
        let e = style_of(d, Some(&s.id));
        let f = o.font(e.font.as_deref().unwrap_or("Calibri"));
        let c = e.color.as_deref().filter(|c| c.len() == 7).map(|c| format!("\\cf{}", o.color(c))).unwrap_or_default();
        let _ = write!(styles, "{{{}\\f{f}\\fs{}{}{}{c}\\sb{}\\sa{} {};}}", if s.id == "Normal" { "\\s0".into() } else { format!("\\s{i}") }, (e.size.unwrap_or(11.0) * 2.0).round(), if e.b == Some(true) { "\\b" } else { "" }, if e.i == Some(true) { "\\i" } else { "" }, tw(e.sb.unwrap_or(0.0)), tw(e.sa.unwrap_or(0.0)), s.name.replace(['{', '}', '\\', ';'], ""));
    }
    styles.push('}');
    let lists = list_tables(d, &o.lists);
    let fonts: String = o.fonts.iter().enumerate().map(|(i, f)| format!("{{\\f{i}\\fnil {};}}", f.replace(['{', '}', '\\', ';'], ""))).collect();
    let colors: String = o.colors.iter().map(|c| { let v = |i: usize| u8::from_str_radix(c.get(i..i + 2).unwrap_or("0"), 16).unwrap_or(0); format!("\\red{}\\green{}\\blue{};", v(1), v(3), v(5)) }).collect();
    let body = std::mem::take(&mut o.s);
    for (k, t) in [("title", &d.meta.title), ("author", &d.meta.author)] { let _ = write!(o.s, "{{\\{k} "); o.text(t); o.s.push('}'); }
    format!("{{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1{{\\fonttbl{fonts}}}{{\\colortbl;{colors}}}{styles}{lists}{{\\info{}}}\\paperw{}\\paperh{}\n{body}}}", o.s, tw(d.page.w), tw(d.page.h)).into_bytes()
}

/* ---------- reading ---------- */

#[derive(Clone, Copy, PartialEq, Debug)]
enum To { Body, Skip, Fonts, Colors, Styles, Pict, Inst, Title, Author, Mark, Off }
#[derive(Clone)]
struct St { to: To, r: Run, p: Para, uc: usize, cell: bool, style: usize, f: usize }
struct Cx { x: f32, first: bool, cont: bool, shade: Option<String>, va: Option<String> }
#[derive(Default)]
struct Frame { kind: &'static str, depth: usize, blocks: Vec<Block>, runs: Vec<Run>, cell: Vec<Block>, cells: Vec<Vec<Block>>, rows: Vec<Vec<(f32, bool, bool, Cell)>> }
impl Frame {
    fn flush(&mut self) { if !self.rows.is_empty() { self.blocks.push(Block::Table(grid(std::mem::take(&mut self.rows), 0.0))); } }
}

pub fn read(b: &[u8]) -> Result<Loaded, String> {
    if !b.starts_with(b"{\\rtf") { return Err("This file is not Rich Text, whatever its name says.".into()) }
    let mut d = Doc::default();
    let mut st = St { to: To::Body, r: Run::default(), p: Para::default(), uc: 1, cell: false, style: 0, f: 0 };
    let mut stack: Vec<St> = vec![];
    let mut fr = vec![Frame::default()];
    let (mut fonts, mut colors, mut styles): (HashMap<usize, String>, Vec<Option<String>>, HashMap<usize, String>) = Default::default();
    let (mut rgb, mut set, mut name) = ([0u8; 3], false, String::new());
    let mut defs: Vec<Cx> = vec![];
    let mut cur = Cx { x: 0.0, first: false, cont: false, shade: None, va: None };
    let (mut hex, mut pw, mut ph, mut pok) = (Vec::<u8>::new(), 0.0f32, 0.0f32, true);
    let mut fields: Vec<(usize, String, usize)> = vec![]; // depth, instruction, runs before it
    let mut mark = String::new();
    let (mut skip, mut hi, mut star) = (0usize, 0u32, false);
    let mut lost = false;
    let mut brk = false;
    let mut tab = Tab::default();
    let mut i = 0;
    macro_rules! say { ($t:expr) => {{
        let t: String = $t.to_string();
        let t = t.as_str();
        match st.to {
            To::Body => { let f = fr.last_mut().unwrap(); let look = st.r.clone(); push_text(&mut f.runs, &look, t); }
            To::Fonts | To::Styles => for c in t.chars() { if c == ';' { let n = std::mem::take(&mut name).trim().to_string(); if st.to == To::Fonts { fonts.insert(st.f, n); } else { styles.insert(st.style, n); } } else { name.push(c) } },
            To::Colors => for c in t.chars() { if c == ';' { colors.push(set.then(|| format!("#{:02x}{:02x}{:02x}", rgb[0], rgb[1], rgb[2]))); rgb = [0; 3]; set = false; } },
            To::Pict => for c in t.bytes() { if let Some(v) = (c as char).to_digit(16) { if pok { hex.push((v as u8) << 4) } else if let Some(l) = hex.last_mut() { *l |= v as u8 } pok = !pok; } },
            To::Inst => if let Some(f) = fields.last_mut() { f.1.push_str(t) },
            To::Title => d.meta.title.push_str(t), To::Author => d.meta.author.push_str(t), To::Mark => mark.push_str(t),
            To::Skip | To::Off => {}
        }
    }} }
    macro_rules! para { () => {{
        let f = fr.last_mut().unwrap();
        let mut p = st.p.clone();
        if let Some(n) = styles.get(&st.style).map(|s| s.to_lowercase()) { if let Some(l) = n.strip_prefix("heading ").and_then(|l| l.trim().parse::<u8>().ok()) { p.style = Some(format!("Heading{l}")); } else if n == "title" { p.style = Some("Title".into()); } }
        if !mark.is_empty() { let m = std::mem::take(&mut mark); let m = m.trim(); p.list = Some(if m.chars().any(|c| c.is_ascii_alphanumeric()) && m != "o" { "decimal" } else { "bullet" }.into()); p.lid = p.lid.or(Some(1)); } else { p.list = None; p.lid = None; p.lvl = 0; }
        p.pb |= std::mem::take(&mut brk);
        p.runs = std::mem::take(&mut f.runs);
        p
    }} }
    while i < b.len() {
        match b[i] {
            b'{' => { stack.push(st.clone()); if stack.len() > 2000 { return Err("This Rich Text file is damaged.".into()) } star = false; i += 1; }
            b'}' => {
                i += 1;
                let depth = stack.len();
                if st.to == To::Pict && stack.last().is_none_or(|s| s.to != To::Pict) {
                    if let Some(src) = data_url(&hex) {
                        let id = format!("r{}", d.objs.len() + 1);
                        d.objs.insert(id.clone(), Obj { kind: "image".into(), w: if pw > 0.0 { pw } else { 200.0 }, h: if ph > 0.0 { ph } else { 150.0 }, wrap: "inline".into(), src, ..Default::default() });
                        fr.last_mut().unwrap().runs.push(Run { obj: Some(id), ..Default::default() });
                    } else if !hex.is_empty() { lost = true; }
                    hex.clear();
                }
                if fr.len() > 1 && fr.last().unwrap().depth == depth {
                    if !fr.last().unwrap().runs.is_empty() { let p = para!(); fr.last_mut().unwrap().blocks.push(Block::P(p)); }
                    let mut f = fr.pop().unwrap(); f.flush();
                    if f.kind == "footnote" || f.kind == "endnote" {
                        let id = format!("n{}", d.notes.len() + 1);
                        let mut runs = vec![];
                        for (k, b) in f.blocks.into_iter().enumerate() { if let Block::P(p) = b { if k > 0 { runs.push(Run { br: Some("line".into()), ..Default::default() }); } runs.extend(p.runs); } }
                        if let Some(r) = runs.first_mut() { r.t = r.t.trim_start().into(); }
                        runs.retain(|r| !r.t.is_empty() || r.br.is_some());
                        for r in &mut runs { r.va = None; r.size = None; r.font = None; r.color = None; }
                        d.notes.insert(id.clone(), Note { kind: f.kind.into(), style: None, nh: false, runs });
                        fr.last_mut().unwrap().runs.push(Run { note: Some(id), ..Default::default() });
                    } else {
                        match f.kind { "header" | "headerr" => d.hdr = f.blocks, "footer" | "footerr" => d.ftr = f.blocks, "headerf" => d.hdr1 = f.blocks, "footerf" => d.ftr1 = f.blocks, "headerl" => d.hdr2 = f.blocks, "footerl" => d.ftr2 = f.blocks, _ => {} }
                    }
                }
                if fields.last().is_some_and(|f| f.0 == depth) {
                    let (_, inst, from) = fields.pop().unwrap();
                    let runs = &mut fr.last_mut().unwrap().runs;
                    let from = from.min(runs.len());
                    let inst = inst.trim().to_string();
                    let word = inst.split_whitespace().next().unwrap_or("").to_uppercase();
                    if word == "HYPERLINK" {
                        let to = inst.split('"').nth(1).unwrap_or("").to_string();
                        let to = if inst.contains("\\l") { format!("#{to}") } else { to };
                        if to.len() > 1 { for r in &mut runs[from..] { r.href = Some(to.clone()); } }
                    } else if matches!(word.as_str(), "PAGE" | "NUMPAGES" | "DATE" | "TIME" | "MERGEFIELD") {
                        let mut r = runs.get(from).cloned().unwrap_or(st.r.clone());
                        r.t = runs[from..].iter().map(|r| r.t.as_str()).collect(); if r.t.is_empty() { r.t = "1".into(); }
                        r.f = Some(inst.split(" \\*").next().unwrap_or(&inst).to_string()); if word == "PAGE" || word == "NUMPAGES" { r.f = Some(word); }
                        runs.truncate(from); runs.push(r);
                    }
                }
                match stack.pop() { Some(s) => { if s.to != To::Fonts && s.to != To::Styles { name.clear(); } st = s; } None => break }
                if stack.is_empty() { break }
            }
            b'\r' | b'\n' => i += 1,
            b'\\' => {
                i += 1;
                let Some(&c) = b.get(i) else { break };
                if c == b'\'' {
                    let h = b.get(i + 1..i + 3).and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok());
                    i += 3;
                    if skip > 0 { skip -= 1; continue }
                    if let Some(h) = h { say!(ansi(h).encode_utf8(&mut [0; 4])); }
                    continue;
                }
                if !c.is_ascii_alphabetic() {
                    i += 1;
                    match c { b'*' => star = true, b'~' => say!("\u{a0}"), b'_' => say!("\u{2011}"), b'-' => say!("\u{ad}"), b'\\' | b'{' | b'}' => say!((c as char).encode_utf8(&mut [0; 4])), b'\n' | b'\r' => { let p = para!(); fr.last_mut().unwrap().blocks.push(Block::P(p)); } _ => {} }
                    continue;
                }
                let from = i;
                while b.get(i).is_some_and(|c| c.is_ascii_alphabetic()) { i += 1; }
                let w = std::str::from_utf8(&b[from..i]).unwrap_or("");
                let nf = i;
                if b.get(i) == Some(&b'-') { i += 1; }
                while b.get(i).is_some_and(|c| c.is_ascii_digit()) { i += 1; }
                let n: Option<i32> = std::str::from_utf8(&b[nf..i]).ok().and_then(|s| s.parse().ok());
                if b.get(i) == Some(&b' ') { i += 1; }
                let (on, v) = (n != Some(0), n.unwrap_or(0));
                let pt = v as f32 / 20.0;
                let was = std::mem::take(&mut star);
                if w == "bin" { i += v.max(0) as usize; continue }
                if w == "u" {
                    skip = st.uc;
                    let u = v as i16 as u16 as u32;
                    if (0xd800..0xdc00).contains(&u) { hi = u; continue }
                    let c = if (0xdc00..0xe000).contains(&u) && hi > 0 { 0x10000 + ((hi - 0xd800) << 10) + u - 0xdc00 } else { u };
                    hi = 0;
                    if let Some(c) = char::from_u32(c) { say!(c.encode_utf8(&mut [0; 4])); }
                    continue;
                }
                skip = 0;
                if was && !matches!(w, "fldinst" | "shppict" | "bkmkstart" | "pn" | "footnote") { st.to = To::Skip; continue }
                if st.to == To::Skip || st.to == To::Off && !matches!(w, "title" | "author") { continue }
                let color = |v: i32| colors.get(v.max(0) as usize).cloned().flatten();
                match w {
                    "fonttbl" => st.to = To::Fonts, "colortbl" => { st.to = To::Colors; colors.clear(); } "stylesheet" => st.to = To::Styles,
                    "info" | "nonshppict" | "object" | "bkmkstart" | "bkmkend" | "pn" | "listtable" | "listoverridetable" | "generator" | "themedata" | "atnid" | "annotation" | "shpinst" | "shprslt" | "xe" | "tc" => if w == "info" { st.to = To::Off; } else { if matches!(w, "object" | "shpinst" | "annotation") { lost = true; } st.to = To::Skip; },
                    "title" => st.to = To::Title, "author" => st.to = To::Author,
                    "pntext" | "listtext" => { st.to = To::Mark; mark.clear(); }
                    "pict" => { st.to = To::Pict; hex.clear(); pok = true; pw = 0.0; ph = 0.0; }
                    "picwgoal" => pw = pt, "pichgoal" => ph = pt,
                    "field" => fields.push((stack.len(), String::new(), fr.last().unwrap().runs.len())),
                    "fldinst" => st.to = To::Inst, "fldrslt" => st.to = To::Body,
                    "footnote" | "header" | "headerl" | "headerr" | "headerf" | "footer" | "footerl" | "footerr" | "footerf" => {
                        let kind = match w { "footnote" => "footnote", "header" => "header", "headerl" => "headerl", "headerr" => "headerr", "headerf" => "headerf", "footer" => "footer", "footerl" => "footerl", "footerr" => "footerr", _ => "footerf" };
                        fr.push(Frame { kind, depth: stack.len(), ..Default::default() }); st.p = Para::default(); st.r = Run::default(); st.cell = false; st.to = To::Body;
                    }
                    "ftnalt" => if let Some(f) = fr.last_mut() { f.kind = "endnote"; },
                    "red" => { rgb[0] = v as u8; set = true; } "green" => { rgb[1] = v as u8; set = true; } "blue" => { rgb[2] = v as u8; set = true; }
                    "uc" => st.uc = v.max(0) as usize,
                    "f" => { st.f = v.max(0) as usize; if st.to == To::Body { st.r.font = fonts.get(&st.f).filter(|f| !f.is_empty()).cloned(); } }
                    "s" => st.style = v.max(0) as usize,
                    "plain" => st.r = Run::default(),
                    "b" => st.r.b = on.then_some(true), "i" => st.r.i = on.then_some(true), "strike" => st.r.s = on.then_some(true), "striked" => st.r.ds = on.then_some(true),
                    "caps" => st.r.caps = on.then_some(true), "scaps" => st.r.sc = on.then_some(true), "v" => st.r.hide = on.then_some(true),
                    "ul" => st.r.u = on.then(|| "solid".into()), "ulnone" => st.r.u = None, "uldb" => st.r.u = Some("double".into()), "uld" => st.r.u = Some("dotted".into()), "uldash" => st.r.u = Some("dashed".into()), "ulwave" => st.r.u = Some("wavy".into()),
                    "super" => st.r.va = Some("sup".into()), "sub" => st.r.va = Some("sub".into()), "nosupersub" => st.r.va = None,
                    "fs" => st.r.size = Some(v as f32 / 2.0).filter(|s| *s >= 1.0), "expndtw" => st.r.sp = Some(pt).filter(|s| *s != 0.0),
                    "cf" => st.r.color = color(v), "highlight" | "chcbpat" | "cb" => st.r.hl = color(v),
                    "pard" => { st.p = Para::default(); st.cell = false; st.style = 0; }
                    "intbl" => st.cell = true,
                    "ql" => st.p.align = None, "qc" => st.p.align = Some("center".into()), "qr" => st.p.align = Some("right".into()), "qj" => st.p.align = Some("justify".into()),
                    "li" => st.p.il = Some(pt), "ri" => st.p.ir = Some(pt).filter(|v| *v != 0.0), "fi" => st.p.fi = Some(pt).filter(|v| *v != 0.0), "sb" => st.p.sb = Some(pt), "sa" => st.p.sa = Some(pt),
                    "sl" => { st.p.lh = None; st.p.la = None; st.p.lp = None; if v < 0 { st.p.lp = Some(-pt) } else if v > 0 { st.p.la = Some(pt) } }
                    "slmult" => if v == 1 { if let Some(a) = st.p.la.take() { st.p.lh = Some(a / 12.0); } },
                    "rtlpar" => st.p.rtl = Some(true), "keepn" => st.p.kn = Some(true), "keep" => st.p.kl = Some(true), "pagebb" => st.p.pb = true, "cbpat" => st.p.shade = color(v),
                    "ilvl" => st.p.lvl = v.clamp(0, 8) as u8, "ls" => st.p.lid = Some(v.max(1) as u32),
                    "tqc" => tab.a = Some("center".into()), "tqr" => tab.a = Some("right".into()), "tqdec" => tab.a = Some("decimal".into()), "tldot" => tab.l = Some("dot".into()), "tlhyph" => tab.l = Some("dash".into()), "tlul" => tab.l = Some("line".into()),
                    "tx" => { tab.p = pt; st.p.tabs.push(std::mem::take(&mut tab)); }
                    "tab" => say!("\t"), "emdash" => say!("\u{2014}"), "endash" => say!("\u{2013}"), "bullet" => say!("\u{2022}"), "lquote" => say!("\u{2018}"), "rquote" => say!("\u{2019}"), "ldblquote" => say!("\u{201c}"), "rdblquote" => say!("\u{201d}"),
                    "line" => if st.to == To::Body { fr.last_mut().unwrap().runs.push(Run { br: Some("line".into()), ..Default::default() }) },
                    "page" => if fr.last().unwrap().runs.is_empty() { brk = true } else { let p = para!(); fr.last_mut().unwrap().blocks.push(Block::P(p)); brk = true; },
                    "par" | "sect" => if st.to == To::Body {
                        if w == "sect" && fr.last().unwrap().runs.is_empty() { brk = true; continue }
                        let p = para!(); let f = fr.last_mut().unwrap();
                        if st.cell { f.cell.push(Block::P(p)); } else { f.flush(); f.blocks.push(Block::P(p)); }
                    },
                    "cell" => { let p = para!(); let f = fr.last_mut().unwrap(); f.cell.push(Block::P(p)); let c = std::mem::take(&mut f.cell); f.cells.push(c); }
                    "nestcell" => say!("\t"), "nestrow" => { lost = true; }
                    "trowd" => defs.clear(),
                    "clvmgf" => cur.first = true, "clvmrg" => cur.cont = true, "clcbpat" => cur.shade = color(v), "clvertalc" => cur.va = Some("middle".into()), "clvertalb" => cur.va = Some("bottom".into()),
                    "cellx" => { cur.x = pt; defs.push(std::mem::replace(&mut cur, Cx { x: 0.0, first: false, cont: false, shade: None, va: None })); }
                    "row" => {
                        let f = fr.last_mut().unwrap();
                        let cells = std::mem::take(&mut f.cells);
                        let row: Vec<_> = defs.iter().zip(cells).map(|(x, b)| (x.x, x.first, x.cont, Cell { shade: x.shade.clone(), va: x.va.clone(), blocks: b, ..Default::default() })).collect();
                        if !row.is_empty() { f.rows.push(row); }
                    }
                    "paperw" | "pgwsxn" => if (72.0..3000.0).contains(&pt) { d.page.w = pt }, "paperh" | "pghsxn" => if (72.0..3000.0).contains(&pt) { d.page.h = pt },
                    "margl" | "marglsxn" => d.page.ml = pt.max(0.0), "margr" | "margrsxn" => d.page.mr = pt.max(0.0), "margt" | "margtsxn" => d.page.mt = pt.abs(), "margb" | "margbsxn" => d.page.mb = pt.abs(),
                    "cols" => d.page.cols = v.clamp(1, 6) as u32, "colsx" => d.page.gap = pt, "titlepg" => d.first = true, "facingp" => d.even = true,
                    _ => {}
                }
            }
            _ => {
                let from = i;
                while i < b.len() && !matches!(b[i], b'{' | b'}' | b'\\' | b'\r' | b'\n') { i += 1; }
                let mut t = &b[from..i];
                let n = skip.min(t.len()); t = &t[n..]; skip -= n;
                let s: String = t.iter().map(|b| ansi(*b)).collect();
                if !s.is_empty() { say!(&s); }
            }
        }
    }
    if !fr.last().unwrap().runs.is_empty() { let p = para!(); fr.last_mut().unwrap().blocks.push(Block::P(p)); }
    let mut f = fr.swap_remove(0); f.flush();
    d.blocks = f.blocks;
    Ok(Loaded { doc: d, lost: if lost { vec!["Drawings, comments or embedded objects".into()] } else { vec![] } })
}
