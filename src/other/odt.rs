//! OpenDocument text, in and out.
use super::{data_url, picture, push_text, style_of, Counter};
use crate::docx_read::{xml, El, Loaded, Node};
use crate::model::*;
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;
use std::io::{Cursor, Read, Write as _};

const HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>";
const NS: &str = "xmlns:office=\"urn:oasis:names:tc:opendocument:xmlns:office:1.0\" xmlns:style=\"urn:oasis:names:tc:opendocument:xmlns:style:1.0\" xmlns:text=\"urn:oasis:names:tc:opendocument:xmlns:text:1.0\" xmlns:table=\"urn:oasis:names:tc:opendocument:xmlns:table:1.0\" xmlns:draw=\"urn:oasis:names:tc:opendocument:xmlns:drawing:1.0\" xmlns:fo=\"urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:meta=\"urn:oasis:names:tc:opendocument:xmlns:meta:1.0\" xmlns:svg=\"urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0\" office:version=\"1.3\"";
fn esc(s: &str) -> String { s.chars().filter(|c| *c >= ' ' || *c == '\t').fold(String::new(), |mut o, c| { match c { '&' => o += "&amp;", '<' => o += "&lt;", '>' => o += "&gt;", '"' => o += "&quot;", c => o.push(c) } o }) }

/* ---------- writing ---------- */

struct Out<'a> { d: &'a Doc, auto: BTreeMap<String, String>, media: Vec<(String, Vec<u8>, String)>, n: usize, prefix: &'static str, lists: Vec<String> }
fn text_props(font: Option<&str>, size: Option<f32>, b: Option<bool>, i: Option<bool>, color: Option<&str>) -> String {
    let mut s = String::new();
    if let Some(f) = font { let _ = write!(s, " fo:font-family=\"'{}'\"", esc(&f.replace('\'', ""))); }
    if let Some(v) = size { let _ = write!(s, " fo:font-size=\"{v}pt\""); }
    if let Some(v) = b { s += if v { " fo:font-weight=\"bold\"" } else { " fo:font-weight=\"normal\"" }; }
    if let Some(v) = i { s += if v { " fo:font-style=\"italic\"" } else { " fo:font-style=\"normal\"" }; }
    if let Some(c) = color { let _ = write!(s, " fo:color=\"{c}\""); }
    s
}
fn para_props(p: &Para) -> String {
    let mut s = String::new();
    if let Some(a) = p.align.as_deref() { let _ = write!(s, " fo:text-align=\"{}\"", match a { "left" => "start", "right" => "end", a => a }); }
    for (k, v) in [("fo:margin-left", p.il), ("fo:margin-right", p.ir), ("fo:text-indent", p.fi), ("fo:margin-top", p.sb), ("fo:margin-bottom", p.sa), ("fo:line-height", p.lp), ("style:line-height-at-least", p.la)] { if let Some(v) = v { let _ = write!(s, " {k}=\"{v}pt\""); } }
    if let Some(v) = p.lh { let _ = write!(s, " fo:line-height=\"{}%\"", (v * 100.0).round()); }
    if p.pb { s += " fo:break-before=\"page\""; }
    if p.rtl == Some(true) { s += " style:writing-mode=\"rl-tb\""; }
    if p.kn == Some(true) { s += " fo:keep-with-next=\"always\""; }
    if p.kl == Some(true) { s += " fo:keep-together=\"always\""; }
    if let Some(c) = &p.shade { let _ = write!(s, " fo:background-color=\"{c}\""); }
    for (k, n) in [('t', "top"), ('l', "left"), ('b', "bottom"), ('r', "right")] { if p.bd.as_deref().is_some_and(|b| b.contains(k)) { let _ = write!(s, " fo:border-{n}=\"{}pt {} {}\"", p.bdw.unwrap_or(0.75), match p.bds.as_deref() { Some("double") => "double", Some("dashed") => "dashed", Some("dotted") => "dotted", _ => "solid" }, p.bdc.as_deref().unwrap_or("#000000")); } }
    s
}
impl Out<'_> {
    /// One automatic style for each distinct look.
    fn style(&mut self, family: &str, head: &str, body: String) -> String {
        let key = format!("style:family=\"{family}\"{head}>{body}");
        let n = self.auto.len() + 1;
        let p = self.prefix;
        self.auto.entry(key).or_insert_with(|| format!("{p}{n}")).clone()
    }
    fn words(&self, t: &str) -> String {
        let mut o = String::new(); let mut gap = 0;
        for (i, c) in t.chars().enumerate() {
            if c == ' ' && (gap > 0 || i == 0) { o += "<text:s/>"; gap += 1; continue }
            gap = (c == ' ') as u32;
            match c { '\t' => o += "<text:tab/>", '\n' => o += "<text:line-break/>", c => o += &esc(c.encode_utf8(&mut [0; 4])) }
        }
        o
    }
    fn run(&mut self, r: &Run, o: &mut String) {
        if r.del.is_some() { return }
        if let Some(b) = &r.bm { let _ = write!(o, "<text:bookmark text:name=\"{}\"/>", esc(b)); return }
        if r.br.is_some() { o.push_str("<text:line-break/>"); return }
        if let Some(ob) = r.obj.as_ref().and_then(|i| self.d.objs.get(i)) {
            if let Some((mime, b)) = picture(&ob.src) {
                let name = format!("Pictures/{}{}.{}", self.prefix, self.media.len() + 1, match mime { "image/jpeg" => "jpg", "image/gif" => "gif", "image/bmp" => "bmp", _ => "png" });
                let anchor = if ob.wrap == "inline" || ob.wrap.is_empty() { "as-char".to_string() } else { format!("char\" svg:x=\"{}pt\" svg:y=\"{}pt\" draw:z-index=\"{}", ob.x, ob.y, ob.z.max(0)) };
                let _ = write!(o, "<draw:frame text:anchor-type=\"{anchor}\" svg:width=\"{}pt\" svg:height=\"{}pt\"><draw:image xlink:href=\"{name}\" xlink:type=\"simple\" xlink:show=\"embed\" xlink:actuate=\"onLoad\"/><svg:desc>{}</svg:desc></draw:frame>", ob.w, ob.h, esc(&ob.alt));
                self.media.push((name, b, mime.into()));
            }
            return;
        }
        if let Some(n) = r.note.as_ref().and_then(|n| self.d.notes.get(n)) {
            self.n += 1;
            let (id, kind) = (self.n, if n.kind == "endnote" { "endnote" } else { "footnote" });
            let mut x = String::new(); for r in &n.runs { self.run(r, &mut x); }
            let _ = write!(o, "<text:note text:id=\"n{id}\" text:note-class=\"{kind}\"><text:note-citation>{id}</text:note-citation><text:note-body><text:p>{x}</text:p></text:note-body></text:note>");
            return;
        }
        let cs = r.st.as_deref().and_then(|i| self.d.styles.iter().find(|s| s.ch && s.id == i)).cloned().unwrap_or_default();
        let mut s = text_props(r.font.as_deref().or(cs.font.as_deref()), r.size.or(cs.size), r.b.or(cs.b), r.i.or(cs.i), r.color.as_deref().or(cs.color.as_deref()));
        if let Some(u) = r.u.as_deref() { s += &if u == "none" { " style:text-underline-style=\"none\"".into() } else { format!(" style:text-underline-style=\"{}\"{} style:text-underline-color=\"{}\"", match u { "dotted" => "dotted", "dashed" => "dash", "wavy" => "wave", _ => "solid" }, if u == "double" { " style:text-underline-type=\"double\"" } else { "" }, r.uc.as_deref().unwrap_or("font-color")) }; }
        if r.s == Some(true) || r.ds == Some(true) { s += " style:text-line-through-style=\"solid\""; if r.ds == Some(true) { s += " style:text-line-through-type=\"double\""; } }
        if let Some(c) = &r.hl { let _ = write!(s, " fo:background-color=\"{c}\""); }
        if let Some(v) = &r.va { s += if v == "sup" { " style:text-position=\"super 58%\"" } else { " style:text-position=\"sub 58%\"" }; }
        if r.caps == Some(true) { s += " fo:text-transform=\"uppercase\""; }
        if r.sc == Some(true) { s += " fo:font-variant=\"small-caps\""; }
        if r.hide == Some(true) { s += " text:display=\"none\""; }
        if let Some(v) = r.sp { let _ = write!(s, " fo:letter-spacing=\"{v}pt\""); }
        let t = r.math.as_deref().unwrap_or(&r.t);
        let mut x = match r.f.as_deref().and_then(|f| f.split(' ').next()) { Some("PAGE") => format!("<text:page-number text:select-page=\"current\">{}</text:page-number>", esc(t)), Some("NUMPAGES") => format!("<text:page-count>{}</text:page-count>", esc(t)), _ => self.words(t) };
        if !s.is_empty() { let n = self.style("text", "", format!("<style:text-properties{s}/>")); x = format!("<text:span text:style-name=\"{n}\">{x}</text:span>"); }
        if let Some(h) = &r.href { x = format!("<text:a xlink:type=\"simple\" xlink:href=\"{}\">{x}</text:a>", esc(h)); }
        o.push_str(&x);
    }
    fn para(&mut self, p: &Para, master: Option<&str>, o: &mut String) {
        let parent = p.style.as_deref().unwrap_or("Normal");
        let mut body = para_props(p);
        if let Some(m) = master { if m != "MP1" { body = body.replace(" fo:break-before=\"page\"", ""); } }
        let tabs: String = p.tabs.iter().map(|t| format!("<style:tab-stop style:position=\"{}pt\"{}{}/>", t.p, t.a.as_deref().map(|a| format!(" style:type=\"{}\"{}", if a == "decimal" { "char" } else { a }, if a == "decimal" { " style:char=\".\"" } else { "" })).unwrap_or_default(), match t.l.as_deref() { Some("dot") => " style:leader-style=\"dotted\" style:leader-text=\".\"", Some("dash") => " style:leader-style=\"dash\" style:leader-text=\"-\"", Some("line") => " style:leader-style=\"solid\" style:leader-text=\"_\"", _ => "" })).collect();
        let body = if body.is_empty() && tabs.is_empty() { String::new() } else { format!("<style:paragraph-properties{body}>{}</style:paragraph-properties>", if tabs.is_empty() { String::new() } else { format!("<style:tab-stops>{tabs}</style:tab-stops>") }) };
        let name = if body.is_empty() && master.is_none() { esc(parent) } else { self.style("paragraph", &format!(" style:parent-style-name=\"{}\"{}", esc(parent), master.map(|m| format!(" style:master-page-name=\"{m}\"")).unwrap_or_default()), body) };
        let level = style_of(self.d, p.style.as_deref()).ol;
        let tag = if level.is_some() { "text:h" } else { "text:p" };
        let _ = write!(o, "<{tag} text:style-name=\"{name}\"{}>", level.map(|l| format!(" text:outline-level=\"{}\"", l + 1)).unwrap_or_default());
        for r in &p.runs { self.run(r, o); }
        let _ = write!(o, "</{tag}>");
    }
    fn blocks(&mut self, blocks: &[Block], mut master: usize, o: &mut String) {
        let mut turn = master > 0;
        let mut count = Counter::default();
        for b in blocks {
            let m = turn.then(|| format!("MP{master}"));
            match b {
                Block::P(p) => {
                    turn = false;
                    if p.list.is_some() {
                        let key = format!("L_{}_{}", p.list.as_deref().unwrap_or(""), p.lid.unwrap_or(1));
                        if !self.lists.contains(&key) { self.lists.push(key.clone()); let l = self.list_style(&key, p); self.auto.insert(l, key.clone()); }
                        count.next(self.d, p);
                        let n = p.lvl as usize + 1;
                        let _ = write!(o, "<text:list text:style-name=\"{key}\" text:continue-numbering=\"true\">{}", "<text:list-item><text:list>".repeat(n - 1));
                        o.push_str("<text:list-item>");
                        self.para(p, m.as_deref(), o);
                        let _ = write!(o, "</text:list-item>{}</text:list>", "</text:list></text:list-item>".repeat(n - 1));
                    } else { self.para(p, m.as_deref(), o); }
                    if p.sec.is_some() && master > 0 { master += 1; turn = true; }
                }
                Block::Table(t) => {
                    if turn { self.para(&Para { sa: Some(0.0), lp: Some(1.0), ..Default::default() }, m.as_deref(), o); turn = false; }
                    self.table(t, o);
                }
            }
        }
    }
    fn list_style(&self, _: &str, p: &Para) -> String {
        let own = p.lid.and_then(|i| self.d.lists.get(&i.to_string()));
        let mut s = String::from("LIST");
        for l in 0..9u8 {
            let q = Para { lvl: l, ..p.clone() };
            let (mark, dot) = Counter::default().next(self.d, &q).unwrap_or_default();
            let at = format!("<style:list-level-properties text:list-level-position-and-space-mode=\"label-alignment\"><style:list-level-label-alignment text:label-followed-by=\"listtab\" fo:margin-left=\"{0}pt\" fo:text-indent=\"-18pt\" text:list-tab-stop-position=\"{0}pt\"/></style:list-level-properties>", 36 + 36 * l as u32);
            if dot { let _ = write!(s, "<text:list-level-style-bullet text:level=\"{}\" text:bullet-char=\"{}\">{at}</text:list-level-style-bullet>", l + 1, esc(&mark.chars().take(1).collect::<String>())); }
            else {
                let v = own.and_then(|o| o.get(l as usize));
                let f = v.map(|v| v.f.as_str()).unwrap_or(match p.list.as_deref() { Some("multi" | "legal") => "decimal", Some("roman") => "lowerRoman", Some("alpha") => "lowerLetter", Some("upper") => "upperLetter", _ => ["decimal", "lowerLetter", "lowerRoman"][l as usize % 3] });
                let own_mark = format!("%{}", l + 1);
                let (pre, post) = v.and_then(|v| v.t.split_once(&own_mark)).map(|(a, b)| (a.rsplit('%').next().unwrap_or("").trim_start_matches(|c: char| c.is_ascii_digit()).trim_start_matches('.').to_string(), b.to_string())).unwrap_or(("".into(), ".".into()));
                let deep = if matches!(p.list.as_deref(), Some("multi" | "legal")) || v.is_some_and(|v| v.t.matches('%').count() > 1) { format!(" text:display-levels=\"{}\"", l + 1) } else { String::new() };
                let _ = write!(s, "<text:list-level-style-number text:level=\"{}\" style:num-format=\"{}\" style:num-prefix=\"{}\" style:num-suffix=\"{}\"{deep}{}>{at}</text:list-level-style-number>", l + 1, match f { "lowerLetter" => "a", "upperLetter" => "A", "lowerRoman" => "i", "upperRoman" => "I", _ => "1" }, esc(&pre), esc(&post), v.and_then(|v| v.s).map(|s| format!(" text:start-value=\"{s}\"")).unwrap_or_default());
            }
        }
        s
    }
    fn table(&mut self, t: &Table, o: &mut String) {
        let ts = self.style("table", "", format!("<style:table-properties style:width=\"{}pt\" table:align=\"{}\"/>", t.cols.iter().sum::<f32>(), match t.align.as_deref() { Some("center") => "center", Some("right") => "right", _ => "left" }));
        let _ = write!(o, "<table:table table:style-name=\"{ts}\">");
        for c in &t.cols { let n = self.style("table-column", "", format!("<style:table-column-properties style:column-width=\"{c}pt\"/>")); let _ = write!(o, "<table:table-column table:style-name=\"{n}\"/>"); }
        let mut down: HashMap<usize, (u32, u32)> = HashMap::new();
        for (y, r) in t.rows.iter().enumerate() {
            if y == 0 && t.header { o.push_str("<table:table-header-rows>"); }
            let h = t.rh.get(y).copied().unwrap_or(0.0);
            let rs = if h != 0.0 { let n = self.style("table-row", "", format!("<style:table-row-properties style:{}row-height=\"{}pt\"/>", if h > 0.0 { "min-" } else { "" }, h.abs())); format!(" table:style-name=\"{n}\"") } else { String::new() };
            let _ = write!(o, "<table:table-row{rs}>");
            let (mut x, mut k) = (0, 0);
            while x < t.cols.len() {
                if let Some((left, w)) = down.get_mut(&x) { let w = *w; *left -= 1; if *left == 0 { down.remove(&x); } o.push_str(&"<table:covered-table-cell/>".repeat(w as usize)); x += w as usize; continue }
                let Some(c) = r.get(k) else { break }; k += 1;
                let (w, tall) = (c.cs.unwrap_or(1).max(1), c.rs.unwrap_or(1).max(1));
                if tall > 1 { down.insert(x, (tall - 1, w)); }
                let mut s = if t.border.as_deref() == Some("none") { " fo:border=\"none\"".to_string() } else { format!(" fo:border=\"{}pt solid {}\"", t.lw.unwrap_or(0.5), t.color.as_deref().unwrap_or("#000000")) };
                if let Some(c) = &c.shade { let _ = write!(s, " fo:background-color=\"{c}\""); }
                if let Some(v) = &c.va { let _ = write!(s, " style:vertical-align=\"{v}\""); }
                s += " fo:padding-left=\"5.4pt\" fo:padding-right=\"5.4pt\"";
                let n = self.style("table-cell", "", format!("<style:table-cell-properties{s}/>"));
                let _ = write!(o, "<table:table-cell table:style-name=\"{n}\"{}{}>", if w > 1 { format!(" table:number-columns-spanned=\"{w}\"") } else { String::new() }, if tall > 1 { format!(" table:number-rows-spanned=\"{tall}\"") } else { String::new() });
                self.blocks(&c.blocks, 0, o);
                o.push_str("</table:table-cell>");
                o.push_str(&"<table:covered-table-cell/>".repeat(w as usize - 1));
                x += w as usize;
            }
            o.push_str("</table:table-row>");
            if y == 0 && t.header { o.push_str("</table:table-header-rows>"); }
        }
        o.push_str("</table:table>");
    }
    fn autos(&self) -> String {
        self.auto.iter().map(|(k, n)| if let Some(l) = k.strip_prefix("LIST") { format!("<text:list-style style:name=\"{n}\">{l}</text:list-style>") } else { let (head, body) = k.split_once('>').unwrap_or((k, "")); format!("<style:style style:name=\"{n}\" {head}>{body}</style:style>") }).collect()
    }
}

pub fn write(d: &Doc) -> Result<Vec<u8>, String> {
    let mut o = Out { d, auto: BTreeMap::new(), media: vec![], n: 0, prefix: "A", lists: vec![] };
    let mut body = String::new();
    o.blocks(&d.blocks, 1, &mut body);
    let content = format!("{HEAD}<office:document-content {NS}><office:automatic-styles>{}</office:automatic-styles><office:body><office:text>{body}</office:text></office:body></office:document-content>", o.autos());
    let mut named = String::new();
    for s in d.styles.iter().filter(|s| !s.ch) {
        let p = Para { align: s.align.clone(), il: s.il, ir: s.ir, fi: s.fi, sb: s.sb, sa: s.sa, lh: s.lh, shade: s.shade.clone(), bd: s.bd.clone(), kn: s.kn, ..Default::default() };
        let parent = s.based.clone().or((s.id != "Normal").then(|| "Normal".into())).map(|b| format!(" style:parent-style-name=\"{}\"", esc(&b))).unwrap_or_default();
        let _ = write!(named, "<style:style style:name=\"{}\" style:display-name=\"{}\" style:family=\"paragraph\"{parent}{}><style:paragraph-properties{}/><style:text-properties{}/></style:style>", esc(&s.id), esc(&s.name), s.ol.map(|l| format!(" style:default-outline-level=\"{}\"", l + 1)).unwrap_or_default(), para_props(&p), text_props(s.font.as_deref(), s.size, s.b, s.i, s.color.as_deref()));
    }
    // One master page for each section.
    let last = Sec { page: Page { first: d.first, ..d.page.clone() }, hdr: d.hdr.clone(), ftr: d.ftr.clone(), hdr1: d.hdr1.clone(), ftr1: d.ftr1.clone(), hdr2: d.hdr2.clone(), ftr2: d.ftr2.clone() };
    let secs: Vec<&Sec> = d.blocks.iter().filter_map(|b| if let Block::P(p) = b { p.sec.as_deref() } else { None }).chain([&last]).collect();
    o.auto.clear(); o.lists.clear(); o.prefix = "S";
    let (mut layouts, mut masters) = (String::new(), String::new());
    for (i, s) in secs.iter().enumerate() {
        let p = &s.page;
        let _ = write!(layouts, "<style:page-layout style:name=\"PL{0}\"><style:page-layout-properties fo:page-width=\"{1}pt\" fo:page-height=\"{2}pt\" style:print-orientation=\"{3}\" fo:margin-top=\"{4}pt\" fo:margin-bottom=\"{5}pt\" fo:margin-left=\"{6}pt\" fo:margin-right=\"{7}pt\"{8}>{9}</style:page-layout-properties><style:header-style><style:header-footer-properties fo:min-height=\"{10}pt\" fo:margin-bottom=\"0pt\"/></style:header-style><style:footer-style><style:header-footer-properties fo:min-height=\"{11}pt\" fo:margin-top=\"0pt\"/></style:footer-style></style:page-layout>",
            i + 1, p.w, p.h, if p.w > p.h { "landscape" } else { "portrait" }, if s.hdr.is_empty() { p.mt } else { p.hd.unwrap_or(p.mt / 2.0) }, if s.ftr.is_empty() { p.mb } else { p.fd.unwrap_or(p.mb / 2.0) }, p.ml + p.gut, p.mr, p.color.as_ref().map(|c| format!(" fo:background-color=\"{c}\"")).unwrap_or_default(),
            if p.cols > 1 { format!("<style:columns fo:column-count=\"{}\" fo:column-gap=\"{}pt\"/>", p.cols, p.gap) } else { String::new() }, (p.mt - p.hd.unwrap_or(p.mt / 2.0)).max(0.0), (p.mb - p.fd.unwrap_or(p.mb / 2.0)).max(0.0));
        let _ = write!(masters, "<style:master-page style:name=\"MP{0}\" style:page-layout-name=\"PL{0}\">", i + 1);
        for (tag, b, on) in [("header", &s.hdr, true), ("header-left", &s.hdr2, d.even), ("header-first", &s.hdr1, p.first), ("footer", &s.ftr, true), ("footer-left", &s.ftr2, d.even), ("footer-first", &s.ftr1, p.first)] {
            if on && !(b.is_empty() && matches!(tag, "header" | "footer")) { let mut x = String::new(); o.blocks(b, 0, &mut x); let _ = write!(masters, "<style:{tag}>{x}</style:{tag}>"); }
        }
        masters += "</style:master-page>";
    }
    let styles = format!("{HEAD}<office:document-styles {NS}><office:styles>{named}</office:styles><office:automatic-styles>{layouts}{}</office:automatic-styles><office:master-styles>{masters}</office:master-styles></office:document-styles>", o.autos());
    let meta = format!("{HEAD}<office:document-meta {NS}><office:meta><dc:title>{}</dc:title><dc:creator>{}</dc:creator></office:meta></office:document-meta>", esc(&d.meta.title), esc(&d.meta.author));
    const KIND: &str = "application/vnd.oasis.opendocument.text";
    let mut man = format!("{HEAD}<manifest:manifest xmlns:manifest=\"urn:oasis:names:tc:opendocument:xmlns:manifest:1.0\" manifest:version=\"1.3\"><manifest:file-entry manifest:full-path=\"/\" manifest:version=\"1.3\" manifest:media-type=\"{KIND}\"/>");
    for n in ["content.xml", "styles.xml", "meta.xml"] { let _ = write!(man, "<manifest:file-entry manifest:full-path=\"{n}\" manifest:media-type=\"text/xml\"/>"); }
    for (n, _, m) in &o.media { let _ = write!(man, "<manifest:file-entry manifest:full-path=\"{n}\" manifest:media-type=\"{m}\"/>"); }
    man += "</manifest:manifest>";
    let mut z = zip::ZipWriter::new(Cursor::new(vec![]));
    let bad = |e: String| format!("The file could not be put together: {e}");
    let mut add = |n: &str, b: &[u8], flat: bool| -> Result<(), String> {
        z.start_file(n, zip::write::SimpleFileOptions::default().compression_method(if flat { zip::CompressionMethod::Stored } else { zip::CompressionMethod::Deflated })).map_err(|e| bad(e.to_string()))?;
        z.write_all(b).map_err(|e| bad(e.to_string()))
    };
    add("mimetype", KIND.as_bytes(), true)?;
    for (n, x) in [("content.xml", &content), ("styles.xml", &styles), ("meta.xml", &meta), ("META-INF/manifest.xml", &man)] { add(n, x.as_bytes(), false)?; }
    for (n, b, _) in &o.media { add(n, b, false)?; }
    z.finish().map(|c| c.into_inner()).map_err(|e| bad(e.to_string()))
}

/* ---------- reading ---------- */

/// A length in points.
fn len(s: &str) -> Option<f32> {
    let i = s.find(|c: char| c.is_ascii_alphabetic() || c == '%')?;
    let v: f32 = s[..i].parse().ok()?;
    Some(((v * match &s[i..] { "pt" => 1.0, "in" => 72.0, "cm" => 28.3465, "mm" => 2.83465, "pc" => 12.0, "px" => 0.75, _ => return None }) * 100.0).round() / 100.0)
}
#[derive(Default, Clone)]
struct Look { parent: String, auto: bool, name: String, r: Run, p: Para, master: String, width: Option<f32>, height: Option<f32>, shade: Option<String>, va: Option<String>, bare: bool, level: Option<u8> }
struct In { looks: HashMap<String, Look>, lists: HashMap<String, Vec<bool>>, d: Doc, z: zip::ZipArchive<Cursor<Vec<u8>>>, lids: Vec<String>, lost: bool }

fn part(z: &mut zip::ZipArchive<Cursor<Vec<u8>>>, n: &str) -> Option<Vec<u8>> {
    let mut f = z.by_name(n).ok()?;
    if f.size() > 400 << 20 { return None }
    let mut b = vec![]; f.read_to_end(&mut b).ok()?; Some(b)
}
fn hue(e: &El, n: &str) -> Option<String> { e.at(n).filter(|c| c.len() == 7 && c.starts_with('#')).map(|c| c.to_lowercase()) }

impl In {
    fn learn(&mut self, root: &El) {
        for (group, auto) in [("office:styles", false), ("office:automatic-styles", true)] {
            let Some(g) = root.get(group) else { continue };
            for s in g.els() {
                let Some(name) = s.at("style:name") else { continue };
                if s.name == "text:list-style" { self.lists.insert(name.into(), s.els().map(|l| l.name.ends_with("bullet")).collect()); continue }
                if s.name != "style:style" { continue }
                let mut k = Look { auto, name: s.at("style:display-name").unwrap_or(name).into(), parent: s.at("style:parent-style-name").unwrap_or("").into(), master: s.at("style:master-page-name").unwrap_or("").into(), level: s.at("style:default-outline-level").and_then(|l| l.parse().ok()), ..Default::default() };
                if let Some(t) = s.get("style:text-properties") {
                    let r = &mut k.r;
                    r.font = t.at("fo:font-family").or(t.at("style:font-name")).map(|f| f.trim_matches('\'').to_string());
                    r.size = t.at("fo:font-size").and_then(len);
                    r.b = t.at("fo:font-weight").map(|w| w == "bold" || w.parse().is_ok_and(|v: u32| v >= 600));
                    r.i = t.at("fo:font-style").map(|w| w != "normal");
                    r.color = hue(t, "fo:color"); r.hl = hue(t, "fo:background-color");
                    r.u = t.at("style:text-underline-style").map(|u| match (u, t.at("style:text-underline-type")) { (_, Some("double")) => "double", ("dotted", _) => "dotted", ("dash" | "long-dash", _) => "dashed", ("wave", _) => "wavy", ("none", _) => "none", _ => "solid" }.into());
                    r.s = t.at("style:text-line-through-style").filter(|s| *s != "none").map(|_| true);
                    r.va = t.at("style:text-position").and_then(|v| if v.starts_with("super") || v.trim_start_matches('-').len() == v.len() && v.starts_with(|c: char| c.is_ascii_digit() && c != '0') { Some("sup".into()) } else if v.starts_with("sub") || v.starts_with('-') { Some("sub".into()) } else { None });
                    r.caps = t.at("fo:text-transform").filter(|v| *v == "uppercase").map(|_| true); r.sc = t.at("fo:font-variant").filter(|v| *v == "small-caps").map(|_| true);
                    r.hide = t.at("text:display").filter(|v| *v == "none").map(|_| true); r.sp = t.at("fo:letter-spacing").and_then(len).filter(|v| *v != 0.0);
                }
                if let Some(t) = s.get("style:paragraph-properties") {
                    let p = &mut k.p;
                    p.align = t.at("fo:text-align").map(|a| match a { "end" | "right" => "right", "center" => "center", "justify" => "justify", _ => "left" }.into());
                    let l = |n: &str| t.at(n).and_then(len);
                    (p.il, p.ir, p.fi, p.sb, p.sa, p.la) = (l("fo:margin-left"), l("fo:margin-right"), l("fo:text-indent"), l("fo:margin-top"), l("fo:margin-bottom"), l("style:line-height-at-least"));
                    if let Some(h) = t.at("fo:line-height") { if let Some(v) = h.strip_suffix('%').and_then(|v| v.parse::<f32>().ok()) { p.lh = Some(v / 100.0) } else { p.lp = len(h) } }
                    p.pb = t.at("fo:break-before") == Some("page"); p.rtl = t.at("style:writing-mode").filter(|w| w.starts_with("rl")).map(|_| true);
                    p.kn = t.at("fo:keep-with-next").filter(|v| *v == "always").map(|_| true); p.kl = t.at("fo:keep-together").filter(|v| *v == "always").map(|_| true);
                    p.shade = hue(t, "fo:background-color");
                    let has = |n: &str| t.at(n).or(t.at("fo:border")).is_some_and(|b| b != "none");
                    let bd: String = [('t', "top"), ('l', "left"), ('b', "bottom"), ('r', "right")].iter().filter(|(_, n)| has(&format!("fo:border-{n}"))).map(|x| x.0).collect();
                    p.bd = Some(bd).filter(|b| !b.is_empty());
                    if let Some(ts) = t.get("style:tab-stops") { p.tabs = ts.els().filter_map(|s| Some(Tab { p: s.at("style:position").and_then(len)?, a: s.at("style:type").filter(|a| *a != "left").map(|a| if a == "char" { "decimal" } else { a }.into()), l: match s.at("style:leader-style") { Some("dotted") => Some("dot".into()), Some("dash") => Some("dash".into()), Some("solid") => Some("line".into()), _ => None } })).collect(); }
                }
                k.width = s.get("style:table-column-properties").and_then(|c| c.at("style:column-width")).and_then(len);
                k.height = s.get("style:table-row-properties").and_then(|c| c.at("style:min-row-height").and_then(len).or(c.at("style:row-height").and_then(len).map(|h| -h)));
                if let Some(c) = s.get("style:table-cell-properties") { k.shade = hue(c, "fo:background-color"); k.va = c.at("style:vertical-align").filter(|v| matches!(*v, "middle" | "bottom")).map(Into::into); k.bare = c.at("fo:border") == Some("none"); }
                self.looks.insert(format!("{}/{name}", s.at("style:family").unwrap_or("")), k);
            }
        }
    }
    /// The paragraph style this ends in, the formatting on top of it, and its text look.
    fn para_look(&self, name: &str) -> (Para, Run, Look) {
        let (mut p, mut r) = (Para::default(), Run::default());
        let mut at = name.to_string(); let mut first = Look::default();
        for i in 0..12 {
            let Some(k) = self.looks.get(&format!("paragraph/{at}")) else { break };
            if i == 0 { first = k.clone(); }
            if !k.auto {
                let n = k.name.to_lowercase().replace('_', " ");
                if let Some(l) = k.level.or_else(|| n.strip_prefix("heading ").and_then(|l| l.trim().parse().ok())) { p.style = Some(format!("Heading{}", l.clamp(1, 9))); break }
                if n == "title" || n == "subtitle" { p.style = Some(if n == "title" { "Title" } else { "Subtitle" }.into()); break }
                if n == "normal" { break }
            }
            macro_rules! take { ($a:ident, $b:expr, $($f:ident),*) => { $(if $a.$f.is_none() { $a.$f = $b.$f.clone(); })* } }
            take!(p, k.p, align, il, ir, fi, sb, sa, lh, lp, la, rtl, kn, kl, shade, bd);
            take!(r, k.r, font, size, b, i, color, u, s, caps, sc, hl);
            if p.tabs.is_empty() { p.tabs = k.p.tabs.clone(); }
            p.pb |= k.p.pb && i == 0;
            if k.parent.is_empty() || k.parent == at { break }
            at = k.parent.clone();
        }
        (p, r, first)
    }
    fn inline(&mut self, e: &El, look: &Run, out: &mut Vec<Run>) {
        for n in &e.kids {
            let k = match n { Node::T(t) => { let mut s = String::new(); let mut gap = out.last().is_none_or(|r| r.br.is_some()); for c in t.chars() { if c.is_whitespace() && c != '\u{a0}' { if !gap { s.push(' '); } gap = true } else { s.push(c); gap = false } } push_text(out, look, &s); continue } Node::E(k) => k };
            match k.name.as_str() {
                "text:span" => { let mut l = look.clone(); if let Some(k) = self.looks.get(&format!("text/{}", k.at("text:style-name").unwrap_or(""))) {
                    macro_rules! over { ($($f:ident),*) => { $(if k.r.$f.is_some() { l.$f = k.r.$f.clone(); })* } } over!(font, size, b, i, color, hl, u, s, va, caps, sc, hide, sp); }
                    self.inline(k, &l, out); }
                "text:s" => push_text(out, look, &" ".repeat(k.at("text:c").and_then(|c| c.parse().ok()).unwrap_or(1).min(500))),
                "text:tab" => push_text(out, look, "\t"), "text:line-break" => out.push(Run { br: Some("line".into()), ..Default::default() }),
                "text:a" => { let l = Run { href: k.at("xlink:href").map(Into::into), ..look.clone() }; self.inline(k, &l, out); }
                "text:bookmark" | "text:bookmark-start" => out.push(Run { bm: k.at("text:name").map(Into::into), ..Default::default() }),
                "text:page-number" => out.push(Run { f: Some("PAGE".into()), t: k.text(), ..look.clone() }), "text:page-count" => out.push(Run { f: Some("NUMPAGES".into()), t: k.text(), ..look.clone() }),
                "text:note" => {
                    let mut runs = vec![];
                    if let Some(b) = k.get("text:note-body") { for (i, p) in b.els().enumerate() { if i > 0 { runs.push(Run { br: Some("line".into()), ..Default::default() }); } self.inline(p, &Run::default(), &mut runs); } }
                    let id = format!("n{}", self.d.notes.len() + 1);
                    self.d.notes.insert(id.clone(), Note { kind: k.at("text:note-class").unwrap_or("footnote").into(), style: None, nh: false, runs });
                    out.push(Run { note: Some(id), ..Default::default() });
                }
                "draw:frame" => {
                    let l = |n: &str| k.at(n).and_then(len);
                    let src = k.get("draw:image").and_then(|i| i.at("xlink:href")).map(|h| h.trim_start_matches("./").to_string()).and_then(|h| part(&mut self.z, &h)).and_then(|b| data_url(&b));
                    let Some(src) = src else { if let Some(t) = k.get("draw:text-box") { for p in t.els() { self.inline(p, look, out); } } self.lost = true; continue };
                    let id = format!("d{}", self.d.objs.len() + 1);
                    let float = !matches!(k.at("text:anchor-type"), None | Some("as-char"));
                    self.d.objs.insert(id.clone(), Obj { kind: "image".into(), w: l("svg:width").unwrap_or(200.0), h: l("svg:height").unwrap_or(150.0), wrap: if float { "front" } else { "inline" }.into(), x: l("svg:x").unwrap_or(0.0), y: l("svg:y").unwrap_or(0.0), alt: k.get("svg:desc").map(|t| t.text()).unwrap_or_default(), src, ..Default::default() });
                    out.push(Run { obj: Some(id), ..Default::default() });
                }
                n if n.starts_with("draw:") || n == "office:annotation" => self.lost = true,
                "text:tracked-changes" | "text:soft-page-break" => {}
                _ => self.inline(k, look, out),
            }
        }
    }
    fn blocks(&mut self, e: &El, list: Option<(&str, u8)>, out: &mut Vec<Block>) {
        let mut first = true;
        for k in e.els() {
            match k.name.as_str() {
                "text:p" | "text:h" => {
                    let (mut p, look, k0) = self.para_look(k.at("text:style-name").unwrap_or(""));
                    if k.name == "text:h" { p.style = Some(format!("Heading{}", k.at("text:outline-level").and_then(|l| l.parse::<u8>().ok()).unwrap_or(1).clamp(1, 9))); }
                    if !k0.master.is_empty() && !out.is_empty() { p.pb = true; }
                    if let Some((name, l)) = list {
                        let dot = self.lists.get(name).and_then(|v| v.get(l as usize)).copied().unwrap_or(true);
                        if first { let i = self.lids.iter().position(|x| x == name).unwrap_or_else(|| { self.lids.push(name.into()); self.lids.len() - 1 }); p.list = Some(if dot { "bullet" } else { "decimal" }.into()); p.lid = Some(i as u32 + 1); p.lvl = l; p.il = None; p.fi = None; } else { p.il = p.il.or(Some(36.0 * (l as f32 + 1.0))); }
                        first = false;
                    }
                    self.inline(k, &look, &mut p.runs);
                    if let Some(r) = p.runs.last_mut() { if r.br.is_none() && r.f.is_none() && r.t.ends_with(' ') && k.kids.last().is_some_and(|n| matches!(n, Node::T(t) if t.ends_with('\n'))) { r.t.pop(); } }
                    out.push(Block::P(p));
                }
                "text:list" => {
                    let (name, l) = match list { Some((n, l)) => (k.at("text:style-name").unwrap_or(n).to_string(), (l + 1).min(8)), None => (k.at("text:style-name").unwrap_or("").to_string(), 0) };
                    for i in k.els() { self.blocks(i, Some((&name, l)), out); }
                }
                "table:table" => { let t = self.table(k); out.push(Block::Table(t)); }
                "text:section" | "text:index-body" | "text:table-of-content" | "text:alphabetical-index" | "text:index-title" | "text:bibliography" | "text:illustration-index" => self.blocks(k, None, out),
                "text:sequence-decls" | "text:variable-decls" | "office:forms" | "text:user-field-decls" => {}
                "text:tracked-changes" => self.lost = true,
                _ => {}
            }
        }
    }
    fn table(&mut self, e: &El) -> Table {
        let mut t = Table { border: Some("grid".into()), ..Default::default() };
        fn cols(e: &El, s: &In, t: &mut Table) { for c in e.els() { match c.name.as_str() { "table:table-column" => { let w = s.looks.get(&format!("table-column/{}", c.at("table:style-name").unwrap_or(""))).and_then(|k| k.width).unwrap_or(80.0); for _ in 0..c.at("table:number-columns-repeated").and_then(|n| n.parse().ok()).unwrap_or(1usize).min(64) { t.cols.push(w); } } "table:table-columns" | "table:table-header-columns" | "table:table-column-group" => cols(c, s, t), _ => {} } } }
        cols(e, self, &mut t);
        fn rows<'a>(e: &'a El, head: bool, out: &mut Vec<(&'a El, bool)>) { for r in e.els() { match r.name.as_str() { "table:table-row" => out.push((r, head)), "table:table-header-rows" => rows(r, true, out), "table:table-rows" | "table:table-row-group" => rows(r, head, out), _ => {} } } }
        let mut rs = vec![]; rows(e, false, &mut rs);
        for (r, head) in rs {
            t.header |= head;
            t.rh.push(self.looks.get(&format!("table-row/{}", r.at("table:style-name").unwrap_or(""))).and_then(|k| k.height).unwrap_or(0.0));
            let mut row = vec![];
            for c in r.els().filter(|c| c.name == "table:table-cell") {
                let k = self.looks.get(&format!("table-cell/{}", c.at("table:style-name").unwrap_or(""))).cloned().unwrap_or_default();
                if k.bare { t.border = Some("none".into()); }
                let n = |a: &str| c.at(a).and_then(|v| v.parse().ok()).filter(|v| *v > 1u32);
                let mut b = vec![]; self.blocks(c, None, &mut b); if b.is_empty() { b.push(Block::P(Para::default())); }
                row.push(Cell { cs: n("table:number-columns-spanned"), rs: n("table:number-rows-spanned"), shade: k.shade, va: k.va, blocks: b, ..Default::default() });
            }
            t.rows.push(row);
        }
        if t.rh.iter().all(|h| *h == 0.0) { t.rh.clear(); }
        t
    }
}

pub fn read(b: &[u8]) -> Result<Loaded, String> {
    let bad = |_| "This OpenDocument file is damaged and can't be opened.".to_string();
    let mut z = zip::ZipArchive::new(Cursor::new(b.to_vec())).map_err(|e| bad(e.to_string()))?;
    let mut get = |n: &str| part(&mut z, n).map(|b| String::from_utf8_lossy(&b).into_owned()).and_then(|t| xml(&t).ok());
    let content = get("content.xml").ok_or("This OpenDocument file is damaged, or it is locked with a password.")?;
    let (styles, meta) = (get("styles.xml"), get("meta.xml"));
    let mut s = In { looks: HashMap::new(), lists: HashMap::new(), d: Doc::default(), z, lids: vec![], lost: false };
    if let Some(m) = &meta { s.d.meta.title = m.find("dc:title").map(|t| t.text()).unwrap_or_default(); s.d.meta.author = m.find("dc:creator").or(m.find("meta:initial-creator")).map(|t| t.text()).unwrap_or_default(); }
    if let Some(st) = &styles {
        s.learn(st);
        let first = st.get("office:master-styles").and_then(|m| m.els().find(|e| e.name == "style:master-page" && matches!(e.at("style:name"), Some("MP1" | "Standard"))).or_else(|| m.get("style:master-page")));
        if let Some(m) = first {
            let lay = m.at("style:page-layout-name").and_then(|n| st.get("office:automatic-styles")?.els().find(|e| e.name == "style:page-layout" && e.at("style:name") == Some(n)));
            let (mut head, mut foot) = (0.0, 0.0);
            if let Some(l) = lay {
                let more = |n: &str| l.get(n).and_then(|h| h.get("style:header-footer-properties")).map(|h| h.at("fo:min-height").and_then(len).unwrap_or(0.0) + h.at("fo:margin-bottom").and_then(len).unwrap_or(0.0) + h.at("fo:margin-top").and_then(len).unwrap_or(0.0)).unwrap_or(0.0);
                (head, foot) = (more("style:header-style"), more("style:footer-style"));
                if let Some(p) = l.get("style:page-layout-properties") {
                    let v = |n: &str, d: f32| p.at(n).and_then(len).unwrap_or(d);
                    let g = &mut s.d.page;
                    (g.w, g.h) = (v("fo:page-width", g.w).clamp(72.0, 3000.0), v("fo:page-height", g.h).clamp(72.0, 3000.0));
                    (g.mt, g.mb, g.ml, g.mr) = (v("fo:margin-top", 72.0), v("fo:margin-bottom", 72.0), v("fo:margin-left", 72.0), v("fo:margin-right", 72.0));
                    if let Some(c) = p.get("style:columns") { g.cols = c.at("fo:column-count").and_then(|n| n.parse().ok()).unwrap_or(1).clamp(1, 6); g.gap = c.at("fo:column-gap").and_then(len).unwrap_or(g.gap); }
                }
            }
            for (tag, i) in [("style:header", 0), ("style:footer", 1), ("style:header-first", 2), ("style:footer-first", 3), ("style:header-left", 4), ("style:footer-left", 5)] {
                let Some(h) = m.get(tag) else { continue };
                let mut b = vec![]; s.blocks(h, None, &mut b);
                match i { 0 => { s.d.hdr = b; s.d.page.hd = Some(s.d.page.mt); s.d.page.mt += head; } 1 => { s.d.ftr = b; s.d.page.fd = Some(s.d.page.mb); s.d.page.mb += foot; } 2 => { s.d.hdr1 = b; s.d.first = true } 3 => { s.d.ftr1 = b; s.d.first = true } 4 => { s.d.hdr2 = b; s.d.even = true } _ => { s.d.ftr2 = b; s.d.even = true } }
            }
        }
    }
    s.learn(&content);
    let mut out = vec![];
    if let Some(t) = content.find("office:text") { s.blocks(t, None, &mut out); }
    s.d.blocks = out;
    Ok(Loaded { doc: s.d, lost: if s.lost { vec!["Drawings, comments or tracked changes".into()] } else { vec![] } })
}
