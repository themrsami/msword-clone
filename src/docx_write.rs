//! Document model -> .docx package.
use crate::{math::{esc, to_omml, FULL, PLAIN}, model::*};
use base64::Engine;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;
use std::io::{Cursor, Write as _};
use zip::write::SimpleFileOptions;

const NS: &str = r#"xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" xmlns:wpi="http://schemas.microsoft.com/office/word/2010/wordprocessingInk" xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" xmlns:w10="urn:schemas-microsoft-com:office:word" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml" xmlns:w16se="http://schemas.microsoft.com/office/word/2015/wordml/symex" xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex" xmlns:cx1="http://schemas.microsoft.com/office/drawing/2015/9/8/chartex" xmlns:am3d="http://schemas.microsoft.com/office/drawing/2017/model3d" xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" mc:Ignorable="w14 w15 w16se wp14""#;
mod draw;
pub use draw::layout_id;

const HEAD: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
pub const OWN: &str = "ADDIN FOOLSCAP ";
/// Field kinds that only this program understands; other programs show the cached text.
const OWN_FIELDS: &[&str] = &["CITE ", "IFX "];

fn tw(pt: f32) -> i32 {
    (pt * 20.0).round() as i32
}
fn emu(pt: f32) -> i64 {
    (pt as f64 * 12700.0).round() as i64
}
fn hex(c: &str) -> String {
    let h: String = c.trim_start_matches('#').chars().filter(|c| c.is_ascii_hexdigit()).take(6).collect();
    if h.len() == 6 { h.to_uppercase() } else { "auto".into() }
}
fn on(tag: &str, v: Option<bool>) -> String {
    match v {
        Some(true) => format!("<w:{tag}/>"),
        Some(false) => format!("<w:{tag} w:val=\"0\"/>"),
        None => String::new(),
    }
}
fn is_rtl_char(c: char) -> bool {
    matches!(c as u32, 0x590..=0x8FF | 0xFB1D..=0xFDFF | 0xFE70..=0xFEFF)
}

#[derive(Default)]
struct Rels {
    items: Vec<(String, String, bool)>, // type, target, external
}
impl Rels {
    fn add(&mut self, kind: &str, target: &str, external: bool) -> String {
        if let Some(i) = self.items.iter().position(|x| x.0 == kind && x.1 == target) {
            return format!("rId{}", i + 1);
        }
        self.items.push((kind.into(), target.into(), external));
        format!("rId{}", self.items.len())
    }
    fn xml(&self) -> String {
        let mut s = format!("{HEAD}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">");
        for (i, (k, t, e)) in self.items.iter().enumerate() {
            let kind = if k.starts_with("http") { k.clone() } else { format!("{REL}/{k}") };
            let _ = write!(s, "<Relationship Id=\"rId{}\" Type=\"{kind}\" Target=\"{}\"{}/>", i + 1, esc(t), if *e { " TargetMode=\"External\"" } else { "" });
        }
        s + "</Relationships>"
    }
}

struct W<'a> {
    d: &'a Doc,
    rels: Rels,
    media: Vec<(String, Vec<u8>)>,
    /// Other parts of the package: path, content, content type.
    extra: Vec<(String, Vec<u8>, Option<String>)>,
    media_of: HashMap<String, String>,
    lists: Vec<(u32, String)>,
    /// How a line that is nothing but an equation is aligned.
    solo: Option<String>,
    id: u32,
    note_ids: HashMap<String, u32>,
    notes: Vec<(String, u32)>,
    cm: HashMap<String, (usize, usize)>,
    cm_no: HashMap<String, usize>,
    run_no: usize,
    margins: usize,
    held: std::collections::HashSet<String>,
    sections: usize,
    main: bool,
    /// A paragraph is being written: headers and text boxes inside it hold runs that comments don't count.
    busy: bool,
    counted: bool,
    moves: HashMap<(bool, String), usize>,
    /// A move whose paragraph mark moved too ends after the paragraph.
    after: String,
    /// Bookmarks whose end is somewhere else than their start: names still to come, and ids of those begun.
    ends: std::collections::HashSet<String>,
    begun: Vec<(String, u32)>,
    /// The numbers of the replies to each comment.
    replies: HashMap<usize, Vec<usize>>,
}

/// The kind of Word file, from its ending: a document, a template, or one that may hold macros.
pub fn write_as(d: &Doc, ext: &str) -> Result<Vec<u8>, String> {
    let kind = match ext { "dotx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml", "docm" => "application/vnd.ms-word.document.macroEnabled.main+xml", "dotm" => "application/vnd.ms-word.template.macroEnabledTemplate.main+xml", _ => "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml" };
    build(d, kind)
}
pub fn write(d: &Doc) -> Result<Vec<u8>, String> { write_as(d, "docx") }
fn build(d: &Doc, main: &str) -> Result<Vec<u8>, String> {
    let mut cm = HashMap::new();
    let mut n = 0;
    count_comments(&d.blocks, &mut n, &mut cm);
    let mut w = W {
        d, rels: Rels::default(), media: vec![], extra: vec![], media_of: HashMap::new(), lists: vec![], solo: None, id: 100,
        note_ids: HashMap::new(), notes: vec![], cm, run_no: 0, margins: 0, held: Default::default(), sections: 0, main: true, busy: false, counted: false, moves: HashMap::new(), after: String::new(), ends: Default::default(), begun: vec![], replies: reply_ids(d),
        cm_no: d.comments.iter().enumerate().map(|(i, c)| (c.id.clone(), i)).collect(),
    };
    for (k, t) in [("styles", "styles.xml"), ("numbering", "numbering.xml"), ("settings", "settings.xml"), ("footnotes", "footnotes.xml"), ("endnotes", "endnotes.xml"), ("comments", "comments.xml")] {
        w.rels.add(k, t, false);
    }
    w.fonts();
    let mut body = String::new();
    walk_runs(&d.blocks, &mut |r| { if let Some(b) = &r.be { w.ends.insert(b.clone()); } });
    for s in &d.styles { if let Some((lid, k, _)) = style_list(s) { w.list_no(lid, k); } }
    w.blocks(&d.blocks, &mut body);
    for (_, n) in std::mem::take(&mut w.begun) { let _ = write!(body, "<w:bookmarkEnd w:id=\"{n}\"/>"); }
    w.stores();
    if !matches!(d.blocks.last(), Some(Block::P(_))) {
        body.push_str("<w:p/>");
    }

    let last = Sec { page: Page { first: d.first, ..d.page.clone() }, hdr: d.hdr.clone(), ftr: d.ftr.clone(), hdr1: d.hdr1.clone(), ftr1: d.ftr1.clone(), hdr2: d.hdr2.clone(), ftr2: d.ftr2.clone() };
    let sect = w.section(&last);
    if threads(d) {
        w.rels.add("http://schemas.microsoft.com/office/2011/relationships/commentsExtended", "commentsExtended.xml", false);
        w.extra.push(("word/commentsExtended.xml".into(), comments_more(d).into_bytes(), Some("application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml".into())));
    }
    let (foot, foot_rels) = w.notes_part("footnote");
    let (end, end_rels) = w.notes_part("endnote");

    let bg = d.page.color.as_ref().map(|c| format!("<w:background w:color=\"{}\"/>", hex(c))).unwrap_or_default();
    let document = format!("{HEAD}<w:document {NS}>{bg}<w:body>{body}{}</w:body></w:document>", sect);

    let mut types = String::new();
    let wml = "application/vnd.openxmlformats-officedocument.wordprocessingml";
    for (p, t) in [("styles", "styles"), ("numbering", "numbering"), ("settings", "settings"), ("footnotes", "footnotes"), ("endnotes", "endnotes"), ("comments", "comments")] {
        let _ = write!(types, "<Override PartName=\"/word/{p}.xml\" ContentType=\"{wml}.{t}+xml\"/>");
    }
    let _ = write!(types, "<Override PartName=\"/word/document.xml\" ContentType=\"{main}\"/>");
    for (n, _, t) in &w.extra {
        if let Some(t) = t { let _ = write!(types, "<Override PartName=\"/{}\" ContentType=\"{}\"/>", esc(n), esc(t)); }
    }
    let content_types = format!(
        "{HEAD}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Default Extension=\"png\" ContentType=\"image/png\"/><Default Extension=\"jpeg\" ContentType=\"image/jpeg\"/><Default Extension=\"gif\" ContentType=\"image/gif\"/><Default Extension=\"bmp\" ContentType=\"image/bmp\"/>{types}<Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/></Types>"
    );
    let mut root = Rels::default();
    root.add("officeDocument", "word/document.xml", false);
    root.add("http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml", false);
    w.rels.add("customXml", "../customXml/item1.xml", false);

    let (number, number_rels) = numbering(&w.lists, d, &mut w.media);
    let mut files: Vec<(String, Vec<u8>)> = vec![
        ("[Content_Types].xml".into(), content_types.into_bytes()),
        ("_rels/.rels".into(), root.xml().into_bytes()),
        ("word/document.xml".into(), document.into_bytes()),
        ("word/_rels/document.xml.rels".into(), w.rels.xml().into_bytes()),
        ("word/styles.xml".into(), styles(d, &w.lists).into_bytes()),
        ("word/numbering.xml".into(), number.into_bytes()),
        ("word/_rels/numbering.xml.rels".into(), number_rels.into_bytes()),
        ("word/settings.xml".into(), settings(d).into_bytes()),
        ("word/footnotes.xml".into(), foot.into_bytes()),
        ("word/_rels/footnotes.xml.rels".into(), foot_rels.into_bytes()),
        ("word/endnotes.xml".into(), end.into_bytes()),
        ("word/_rels/endnotes.xml.rels".into(), end_rels.into_bytes()),
        ("word/comments.xml".into(), comments(d).into_bytes()),
        ("docProps/core.xml".into(), core(d).into_bytes()),
        ("customXml/item1.xml".into(), extras(d)?.into_bytes()),
    ];
    files.extend(w.extra.into_iter().map(|(n, b, _)| (n, b)));
    for (n, b) in w.media {
        files.push((format!("word/{n}"), b));
    }
    let mut z = zip::ZipWriter::new(Cursor::new(vec![]));
    let opt = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (n, b) in files {
        z.start_file(n, opt).map_err(|e| e.to_string())?;
        z.write_all(&b).map_err(|e| e.to_string())?;
    }
    Ok(z.finish().map_err(|e| e.to_string())?.into_inner())
}

/// Things Word has no slot for, kept in a custom XML part so our own files reopen exactly.
fn extras(d: &Doc) -> Result<String, String> {
    let objs: BTreeMap<_, _> = d.objs.iter().filter(|(_, o)| o.kind == "signature").map(|(k, o)| (k, Obj { src: String::new(), ..o.clone() })).collect();
    let v = serde_json::json!({ "extra": d.extra, "objs": objs, "label": d.meta.label, "watermark": d.page.watermark, "comments": d.comments, "readonly": d.readonly, "track": d.track });
    Ok(format!("{HEAD}<foolscap xmlns=\"urn:foolscap:extras\">{}</foolscap>", esc(&serde_json::to_string(&v).map_err(|e| e.to_string())?)))
}

fn count_comments(blocks: &[Block], n: &mut usize, out: &mut HashMap<String, (usize, usize)>) {
    for b in blocks {
        match b {
            Block::P(p) => for r in &p.runs {
                for c in &r.cm {
                    out.entry(c.clone()).or_insert((*n, *n)).1 = *n;
                }
                *n += 1;
            },
            Block::Table(t) => for c in t.rows.iter().flatten() {
                count_comments(&c.blocks, n, out);
            },
        }
    }
}

fn walk_runs(blocks: &[Block], f: &mut dyn FnMut(&Run)) {
    for b in blocks { match b { Block::P(p) => p.runs.iter().for_each(&mut *f), Block::Table(t) => for c in t.rows.iter().flatten() { walk_runs(&c.blocks, f) } } }
}
fn polygon(p: &[(f32, f32)]) -> String {
    let pts: String = p.iter().chain(p.first()).enumerate().map(|(i, (x, y))| format!("<wp:{} x=\"{}\" y=\"{}\"/>", if i == 0 { "start" } else { "lineTo" }, (x * 21600.0).round() as i64, (y * 21600.0).round() as i64)).collect();
    format!("<wp:wrapTight wrapText=\"bothSides\"><wp:wrapPolygon edited=\"1\">{pts}</wp:wrapPolygon></wp:wrapTight>")
}
fn threads(d: &Doc) -> bool { d.comments.iter().any(|c| c.done || !c.replies.is_empty()) }
fn reply_ids(d: &Doc) -> HashMap<usize, Vec<usize>> {
    let mut n = d.comments.len();
    d.comments.iter().enumerate().map(|(i, c)| (i, c.replies.iter().map(|_| { n += 1; n - 1 }).collect())).collect()
}
fn para_id(n: usize) -> String { format!("{:08X}", 0x3F00_0001 + n) }
fn comments_more(d: &Doc) -> String {
    let ids = reply_ids(d);
    let mut x = format!("{HEAD}<w15:commentsEx xmlns:w15=\"http://schemas.microsoft.com/office/word/2012/wordml\">");
    for (i, c) in d.comments.iter().enumerate() {
        let _ = write!(x, "<w15:commentEx w15:paraId=\"{}\" w15:done=\"{}\"/>", para_id(i), c.done as u8);
        for n in &ids[&i] { let _ = write!(x, "<w15:commentEx w15:paraId=\"{}\" w15:paraIdParent=\"{}\" w15:done=\"{}\"/>", para_id(*n), para_id(i), c.done as u8); }
    }
    x + "</w15:commentsEx>"
}
/// A tracked mark as an empty element, for a paragraph mark or a row.
fn flagged(v: &Value, para: bool) -> String {
    ["ins", "del"].iter().filter(|k| v[**k].is_object()).map(|k| {
        let tag = match (v[*k]["mv"].is_string() && para, *k) { (true, "ins") => "moveTo", (true, _) => "moveFrom", (_, k) => k };
        format!("<w:{tag} w:id=\"{}\"{}/>", change_id(), who(&v[*k]))
    }).collect()
}
fn change_id() -> usize { static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(500_000); N.fetch_add(1, std::sync::atomic::Ordering::Relaxed) }
fn who(c: &Value) -> String { format!(" w:author=\"{}\"{}", esc(c["a"].as_str().unwrap_or("")), c["d"].as_str().filter(|d| !d.is_empty()).map(|d| format!(" w:date=\"{}\"", esc(d))).unwrap_or_default()) }
fn rpr(r: &Run) -> String {
    let mut s = String::new();
    if r.href.as_ref().is_some_and(|h| !h.starts_with("#Ref") && !h.starts_with("#_Toc")) {
        s.push_str("<w:rStyle w:val=\"Hyperlink\"/>");
    }
    if r.note.is_some() {
        s.push_str("<w:rStyle w:val=\"NoteReference\"/>");
    }
    if let Some(c) = r.st.as_ref().filter(|_| s.is_empty()) {
        let _ = write!(s, "<w:rStyle w:val=\"{}\"/>", esc(c));
    }
    if let Some(f) = &r.font {
        let f = esc(f);
        let _ = write!(s, "<w:rFonts w:ascii=\"{f}\" w:hAnsi=\"{f}\" w:cs=\"{f}\"/>");
    }
    s += &on("b", r.b);
    s += &on("bCs", r.b);
    s += &on("i", r.i);
    s += &on("iCs", r.i);
    s += &on("caps", r.caps);
    s += &on("smallCaps", r.sc);
    s += &on("strike", r.s);
    s += &on("dstrike", r.ds);
    match r.fx.as_deref() {
        Some("outline") => s.push_str("<w:outline/>"),
        Some("shadow") => s.push_str("<w:shadow/>"),
        _ => {}
    }
    s += &on("vanish", r.hide);
    if let Some(c) = &r.color {
        let _ = write!(s, "<w:color w:val=\"{}\"/>", hex(c));
    }
    if let Some(v) = r.sp { let _ = write!(s, "<w:spacing w:val=\"{}\"/>", tw(v)); }
    if let Some(v) = r.pos { let _ = write!(s, "<w:position w:val=\"{}\"/>", (v * 2.0).round() as i32); }
    if let Some(v) = r.kern { let _ = write!(s, "<w:kern w:val=\"{}\"/>", (v * 2.0).round() as i32); }
    if let Some(z) = r.size {
        let z = (z * 2.0).round() as i32;
        let _ = write!(s, "<w:sz w:val=\"{z}\"/><w:szCs w:val=\"{z}\"/>");
    }
    if let Some(u) = &r.u {
        let u = match u.as_str() { "double" => "double", "dotted" => "dotted", "dashed" => "dash", "wavy" => "wave", "none" => "none", _ => "single" };
        let _ = write!(s, "<w:u w:val=\"{u}\"{}/>", r.uc.as_ref().map(|c| format!(" w:color=\"{}\"", hex(c))).unwrap_or_default());
    }
    if let Some(h) = &r.hl {
        let _ = write!(s, "<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{}\"/>", hex(h));
    }
    match r.va.as_deref() {
        Some("sub") => s.push_str("<w:vertAlign w:val=\"subscript\"/>"),
        Some("sup") => s.push_str("<w:vertAlign w:val=\"superscript\"/>"),
        _ => {}
    }
    if r.t.chars().any(is_rtl_char) {
        s.push_str("<w:rtl/>");
    }
    let ink = r.color.as_deref().map(hex).unwrap_or("185ABD".into());
    match r.fx.as_deref() {
        Some("glow") => { let _ = write!(s, "<w14:glow w14:rad=\"101600\"><w14:srgbClr w14:val=\"{ink}\"><w14:alpha w14:val=\"60000\"/></w14:srgbClr></w14:glow>"); }
        Some("reflection") => s.push_str("<w14:reflection w14:blurRad=\"6350\" w14:stA=\"55000\" w14:stPos=\"0\" w14:endA=\"300\" w14:endPos=\"45500\" w14:dist=\"0\" w14:dir=\"5400000\" w14:fadeDir=\"5400000\" w14:sx=\"100000\" w14:sy=\"-100000\" w14:kx=\"0\" w14:ky=\"0\" w14:algn=\"bl\"/>"),
        Some("gradient") => { let _ = write!(s, "<w14:textFill><w14:gradFill><w14:gsLst><w14:gs w14:pos=\"0\"><w14:srgbClr w14:val=\"{ink}\"/></w14:gs><w14:gs w14:pos=\"100000\"><w14:srgbClr w14:val=\"9A4FA8\"/></w14:gs></w14:gsLst><w14:lin w14:ang=\"0\" w14:scaled=\"0\"/></w14:gradFill></w14:textFill>"); }
        _ => {}
    }
    if let Some(l) = &r.lig { let _ = write!(s, "<w14:ligatures w14:val=\"{}\"/>", if l == "all" { "all" } else if l == "none" { "none" } else { "standard" }); }
    if let Some(c) = &r.fc { let _ = write!(s, "<w:rPrChange w:id=\"{}\"{}>{}</w:rPrChange>", change_id(), who(c), Some(rpr(&serde_json::from_value::<Run>(c["was"].clone()).unwrap_or_default())).filter(|x| !x.is_empty()).unwrap_or("<w:rPr/>".into())); }
    if s.is_empty() { s } else { format!("<w:rPr>{s}</w:rPr>") }
}

fn line_kind(s: Option<&str>) -> &'static str {
    match s { Some("double") => "double", Some("dotted") => "dotted", Some("dashed") => "dashed", Some("thick") => "thick", Some("wavy") => "wave", Some("none") => "nil", _ => "single" }
}
fn eighths(w: Option<f32>, d: f32) -> i32 {
    ((w.unwrap_or(d) * 8.0).round() as i32).clamp(2, 96)
}
fn borders(spec: &str, color: &str, style: Option<&str>, width: Option<f32>, gap: Option<[f32; 4]>) -> String {
    let mut s = String::from("<w:pBdr>");
    for ((c, n), g) in [('t', "top"), ('l', "left"), ('b', "bottom"), ('r', "right")].into_iter().zip(gap.unwrap_or([1.0, 4.0, 1.0, 4.0])) {
        if spec.contains(c) {
            let _ = write!(s, "<w:{n} w:val=\"{}\" w:sz=\"{}\" w:space=\"{}\" w:color=\"{color}\"/>", line_kind(style), eighths(width, 0.75), g.round().clamp(0.0, 31.0) as i32);
        }
    }
    s + "</w:pBdr>"
}

fn spacing(sb: Option<f32>, sa: Option<f32>, lh: Option<f32>, lp: Option<f32>, la: Option<f32>) -> String {
    let mut a = String::new();
    if let Some(v) = sb { let _ = write!(a, " w:before=\"{}\"", tw(v)); }
    if let Some(v) = sa { let _ = write!(a, " w:after=\"{}\"", tw(v)); }
    if let Some(v) = lp {
        let _ = write!(a, " w:line=\"{}\" w:lineRule=\"exact\"", tw(v));
    } else if let Some(v) = la {
        let _ = write!(a, " w:line=\"{}\" w:lineRule=\"atLeast\"", tw(v));
    } else if let Some(v) = lh {
        let _ = write!(a, " w:line=\"{}\" w:lineRule=\"auto\"", (v * 240.0).round() as i32);
    }
    if a.is_empty() { a } else { format!("<w:spacing{a}/>") }
}
fn indent(il: Option<f32>, ir: Option<f32>, fi: Option<f32>) -> String {
    let mut a = String::new();
    if let Some(v) = il { let _ = write!(a, " w:left=\"{}\"", tw(v)); }
    if let Some(v) = ir { let _ = write!(a, " w:right=\"{}\"", tw(v)); }
    if let Some(v) = fi {
        let _ = if v < 0.0 { write!(a, " w:hanging=\"{}\"", tw(-v)) } else { write!(a, " w:firstLine=\"{}\"", tw(v)) };
    }
    if a.is_empty() { a } else { format!("<w:ind{a}/>") }
}
/// In a right-to-left paragraph Word's "left" means the leading (right) edge.
fn jc(a: &str, rtl: bool) -> &str {
    match (a, rtl) {
        ("justify", _) => "both",
        ("left", true) => "right",
        ("right", true) => "left",
        (a, _) => a,
    }
}

impl W<'_> {
    fn next(&mut self) -> u32 {
        self.id += 1;
        self.id
    }

    /// A list of its own look is one list whatever its levels are like; the built-in kinds are told apart.
    fn list_no(&mut self, lid: u32, kind: &str) -> usize {
        let own = self.d.lists.contains_key(&lid.to_string());
        self.lists.iter().position(|x| x.0 == lid && (own || x.1 == kind)).unwrap_or_else(|| { self.lists.push((lid, kind.into())); self.lists.len() - 1 })
    }

    fn blocks(&mut self, blocks: &[Block], o: &mut String) {
        let gen_of = |b: Option<&Block>| match b {
            Some(Block::P(p)) => p.gen.clone(),
            _ => None,
        };
        let held = |b: Option<&Block>| match b { Some(Block::P(p)) => p.ctl.clone(), Some(Block::Table(t)) => t.ctl.clone(), None => None };
        for (i, b) in blocks.iter().enumerate() {
            let (here, no) = (held(Some(b)), |c: &Option<Value>| c.as_ref().map(|c| c["i"].clone()));
            if here.is_some() && (i == 0 || no(&held(blocks.get(i - 1))) != no(&here)) { let n = self.next(); let c = here.as_ref().unwrap(); let again = !self.held.insert(c["i"].to_string()); o.push_str(&control(c, n, again)); }
            match b {
                Block::Table(t) => {
                    self.table(t, o);
                    // Two tables in a row would merge in Word.
                    if matches!(blocks.get(i + 1), Some(Block::Table(_))) {
                        o.push_str("<w:p/>");
                    }
                }
                Block::P(p) => {
                    let (mut pre, mut post) = (String::new(), String::new());
                    if let Some(g) = &p.gen {
                        let same = |x: Option<String>| x.as_ref() == Some(g);
                        let code = match g.as_str() {
                            "toc" => format!("TOC \\o &quot;1-{}&quot; \\h \\z \\u", self.d.extra["tocDepth"].as_u64().unwrap_or(3).clamp(1, 9)),
                            g if g == "tof" || g.starts_with("tof:") => format!("TOC \\h \\z \\c &quot;{}&quot;", esc(g.strip_prefix("tof:").unwrap_or("Figure"))),
                            "index" => "INDEX \\c &quot;1&quot;".into(),
                            "toa" => "TOA \\h \\c &quot;1&quot;".into(),
                            g => format!("{OWN}GEN {}", esc(g)),
                        };
                        if i == 0 || !same(gen_of(blocks.get(i - 1))) {
                            pre = format!("<w:r><w:fldChar w:fldCharType=\"begin\"/></w:r><w:r><w:instrText xml:space=\"preserve\"> {code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType=\"separate\"/></w:r>");
                        }
                        if !same(gen_of(blocks.get(i + 1))) {
                            post = "<w:r><w:fldChar w:fldCharType=\"end\"/></w:r>".into();
                        }
                    }
                    self.para(p, o, &pre, &post);
                }
            }
            if here.is_some() && no(&held(blocks.get(i + 1))) != no(&here) { o.push_str("</w:sdtContent></w:sdt>"); }
        }
    }

    fn para(&mut self, p: &Para, o: &mut String, pre: &str, post: &str) {
        let was = (self.busy, self.counted);
        self.counted = self.main && !self.busy;
        self.busy = true;
        self.para_in(p, o, pre, post);
        (self.busy, self.counted) = was;
    }
    /// Word knows a move by a pair of named ranges, one round each end.
    fn moved(&mut self, runs: &[Run], pm: Option<&Value>) -> Vec<(usize, usize, String, String, bool)> {
        let kind = |r: &Run| if r.del.as_ref().is_some_and(|m| m.mv.is_some()) { Some(false) } else if r.ins.as_ref().is_some_and(|m| m.mv.is_some()) { Some(true) } else { None };
        let mut out = vec![];
        let mut i = 0;
        while i < runs.len() {
            let Some(to) = kind(&runs[i]) else { i += 1; continue };
            let mut j = i;
            while j + 1 < runs.len() && kind(&runs[j + 1]) == Some(to) { j += 1; }
            let text: String = runs[i..=j].iter().map(|r| r.t.as_str()).collect();
            let n = self.moves.entry((to, text.clone())).or_insert(0);
            *n += 1;
            let mut h: u64 = 1469598103934665603;
            for b in text.trim().bytes().chain([*n as u8]) { h = (h ^ b as u64).wrapping_mul(1099511628211); }
            let m = if to { runs[i].ins.as_ref() } else { runs[i].del.as_ref() }.unwrap();
            let tag = if to { "moveTo" } else { "moveFrom" };
            let id = self.next();
            let date = if m.d.is_empty() { "2000-01-01T00:00:00Z" } else { &m.d };
            let whole = j + 1 == runs.len() && pm.is_some_and(|v| v[if to { "ins" } else { "del" }]["mv"].is_string());
            out.push((i, j, format!("<w:{tag}RangeStart w:id=\"{id}\" w:author=\"{}\" w:date=\"{}\" w:name=\"move{}\"/>", esc(&m.a), esc(date), h % 1_000_000_000), format!("<w:{tag}RangeEnd w:id=\"{id}\"/>"), whole));
            i = j + 1;
        }
        out
    }

    fn para_in(&mut self, p: &Para, o: &mut String, pre: &str, post: &str) {
        self.solo = matches!(&p.runs[..], [r] if r.math.is_some() && p.list.is_none()).then(|| match p.align.as_deref() { Some("center") => "center", Some("right") => "right", _ => "left" }.into());
        let rtl = p.rtl == Some(true);
        let mut head = String::new();
        if let Some(s) = p.style.as_deref().filter(|s| *s != "Normal") {
            let _ = write!(head, "<w:pStyle w:val=\"{}\"/>", esc(s));
        }
        head += &on("keepNext", p.kn);
        head += &on("keepLines", p.kl);
        if p.pb {
            head.push_str("<w:pageBreakBefore/>");
        }
        let frame_at = head.len();
        head += &on("widowControl", p.wc);
        let mut tail = String::new();
        if let Some(k) = &p.list {
            let n = self.list_no(p.lid.unwrap_or(1), k);
            let _ = write!(tail, "<w:numPr><w:ilvl w:val=\"{}\"/><w:numId w:val=\"{}\"/></w:numPr>", p.lvl.min(8), n + 1);
        }
        // A numbered style with the number taken off this paragraph.
        else if self.d.styles.iter().any(|s| s.num.is_some() && Some(&s.id) == p.style.as_ref()) { tail.push_str("<w:numPr><w:ilvl w:val=\"0\"/><w:numId w:val=\"0\"/></w:numPr>"); }
        if p.nl { tail.push_str("<w:suppressLineNumbers/>"); }
        if let Some(b) = &p.bd {
            tail += &borders(b, &p.bdc.as_deref().map(hex).unwrap_or("auto".into()), p.bds.as_deref(), p.bdw, p.bdp);
        }
        if let Some(c) = &p.shade {
            let _ = write!(tail, "<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{}\"/>", hex(c));
        }
        if !p.tabs.is_empty() {
            tail.push_str("<w:tabs>");
            for t in &p.tabs {
                let _ = write!(tail, "<w:tab w:val=\"{}\"{} w:pos=\"{}\"/>", t.a.as_deref().unwrap_or("left"), match t.l.as_deref() { Some("dot") => " w:leader=\"dot\"", Some("dash") => " w:leader=\"hyphen\"", Some("line") => " w:leader=\"underscore\"", _ => "" }, tw(t.p));
            }
            tail.push_str("</w:tabs>");
        } else if p.gen.as_deref().is_some_and(|g| matches!(g, "toc" | "index" | "toa") || g.starts_with("tof")) {
            let pg = &self.d.page;
            let _ = write!(tail, "<w:tabs><w:tab w:val=\"right\" w:leader=\"dot\" w:pos=\"{}\"/></w:tabs>", tw(pg.w - pg.ml - pg.mr));
        }
        if p.nh { tail.push_str("<w:suppressAutoHyphens/>"); }
        if let Some(r) = p.rtl {
            tail += if r { "<w:bidi/>" } else { "<w:bidi w:val=\"0\"/>" };
        }
        let sp = spacing(p.sb, p.sa, p.lh, p.lp, p.la);
        let mut end = indent(p.il, p.ir, p.fi) + &on("contextualSpacing", p.cs);
        if let Some(a) = &p.align {
            let _ = write!(end, "<w:jc w:val=\"{}\"/>", jc(a, rtl));
        }

        if let Some(m) = p.pm.as_ref().filter(|_| self.main) { let _ = write!(end, "<w:rPr>{}</w:rPr>", flagged(m, true)); }
        let mut runs = p.runs.clone();
        let base = self.run_no;
        let counted = self.counted;
        if counted { self.run_no += runs.len(); }
        let moves = if self.main { self.moved(&runs, p.pm.as_ref()) } else { vec![] };
        // A drop cap is its own framed paragraph in Word.
        if let (Some(lines), Some(first)) = (p.drop, runs.iter().position(|r| !r.t.is_empty())) {
            let c = runs[first].t.remove(0);
            let mut r = runs[first].clone();
            r.t = c.to_string();
            let st = self.d.styles.iter().find(|s| Some(&s.id) == p.style.as_ref()).and_then(|s| s.size);
            let size = r.size.or(st).unwrap_or(11.0);
            let own = |k: &str| p.dst.as_ref().and_then(|d| d[k].as_f64()).map(|v| v as f32);
            r.size = own("size").or(Some((size * 1.22 * lines as f32 * 0.92).round()));
            if let Some(d) = &p.dst { r.pos = own("pos"); r.color = d["color"].as_str().map(Into::into).or(r.color); r.font = d["font"].as_str().map(Into::into).or(r.font); }
            let _ = write!(
                o,
                "<w:p><w:pPr>{}<w:framePr w:dropCap=\"drop\" w:lines=\"{lines}\" w:wrap=\"around\" w:vAnchor=\"text\" w:hAnchor=\"text\"/><w:spacing w:before=\"0\" w:after=\"0\" w:line=\"{}\" w:lineRule=\"exact\"/></w:pPr><w:r>{}<w:t>{}</w:t></w:r></w:p>",
                &head[..frame_at], tw(own("line").unwrap_or(size * 1.3 * lines as f32)), rpr(&r), esc(&r.t)
            );
        }
        let _ = write!(o, "<w:p>");
        if let Some(s) = p.sec.as_ref().filter(|_| self.main) { end += &self.section(s); }
        if let Some(c) = &p.pc {
            let was = Para { runs: vec![], pc: None, pm: None, sec: None, gen: None, ctl: None, drop: None, ..serde_json::from_value(c["was"].clone()).unwrap_or_default() };
            let mut x = String::new(); self.para(&was, &mut x, "", "");
            let inner = x.split_once("<w:pPr>").and_then(|(_, r)| r.split_once("</w:pPr>")).map(|(a, _)| a).unwrap_or("");
            let _ = write!(end, "<w:pPrChange w:id=\"{}\"{}><w:pPr>{inner}</w:pPr></w:pPrChange>", change_id(), who(c));
        }
        if !(head.is_empty() && tail.is_empty() && sp.is_empty() && end.is_empty()) {
            let _ = write!(o, "<w:pPr>{head}{tail}{sp}{end}</w:pPr>");
        }
        o.push_str(pre);
        let mut held: Option<&Value> = None;
        for (i, r) in runs.iter().enumerate() {
            let at = base + i;
            if held.map(|h| &h["i"]) != r.cc.as_ref().map(|h| &h["i"]) {
                if held.is_some() { o.push_str("</w:sdtContent></w:sdt>"); }
                held = r.cc.as_ref();
                if let Some(c) = held { let again = !self.held.insert(c["i"].to_string()); o.push_str(&control(c, self.next(), again)); }
            }
            for m in &moves { if m.0 == i { o.push_str(&m.2); } }
            if counted {
                for c in &r.cm {
                    if let (Some((a, _)), Some(n)) = (self.cm.get(c), self.cm_no.get(c)) {
                        if *a == at {
                            let _ = write!(o, "<w:commentRangeStart w:id=\"{n}\"/>");
                            for n in self.replies.get(n).into_iter().flatten() { let _ = write!(o, "<w:commentRangeStart w:id=\"{n}\"/>"); }
                        }
                    }
                }
            }
            self.run(r, o);
            for m in &moves { if m.1 == i { if m.4 { self.after.push_str(&m.3); } else { o.push_str(&m.3); } } }
            if counted {
                for c in &r.cm {
                    if let (Some((_, b)), Some(n)) = (self.cm.get(c), self.cm_no.get(c)) {
                        if *b == at {
                            for n in std::iter::once(n).chain(self.replies.get(n).into_iter().flatten()) { let _ = write!(o, "<w:commentRangeEnd w:id=\"{n}\"/><w:r><w:commentReference w:id=\"{n}\"/></w:r>"); }
                        }
                    }
                }
            }
        }
        if held.is_some() { o.push_str("</w:sdtContent></w:sdt>"); }
        o.push_str(post);
        o.push_str("</w:p>");
        o.push_str(&std::mem::take(&mut self.after));
    }

    fn run(&mut self, r: &Run, o: &mut String) {
        if let Some(b) = &r.bm {
            let n = self.next();
            let _ = write!(o, "<w:bookmarkStart w:id=\"{n}\" w:name=\"{}\"/>", esc(b));
            if self.main && self.ends.contains(b) && !self.begun.iter().any(|x| x.0 == *b) { self.begun.push((b.clone(), n)); } else { let _ = write!(o, "<w:bookmarkEnd w:id=\"{n}\"/>"); }
            return;
        }
        if let Some(b) = &r.be {
            if let Some(i) = self.begun.iter().position(|x| x.0 == *b) { let _ = write!(o, "<w:bookmarkEnd w:id=\"{}\"/>", self.begun.remove(i).1); }
            return;
        }
        if let Some(m) = &r.math {
            let mut x = to_omml(m);
            let look = |k: f32| rpr(&Run { font: Some("Cambria Math".into()), size: if k > 1.0 { Some(r.size.unwrap_or(11.0) * k) } else { r.size }, color: r.color.clone(), b: r.b, ..Default::default() });
            x = x.replace(FULL, &look(4.0 / 3.0));
            if r.size.is_some() || r.color.is_some() {
                x = x.replace(PLAIN, &look(1.0));
                x = crate::math::dress(&x, &look(1.0));
            }
            if r.b == Some(true) {
                x = x.replace("<m:sty m:val=\"p\"/>", "<m:sty m:val=\"b\"/>").replace("<m:r><w:rPr", "<m:r><m:rPr><m:sty m:val=\"bi\"/></m:rPr><w:rPr");
            }
            if let Some(j) = &self.solo { let _ = write!(o, "<m:oMathPara><m:oMathParaPr><m:jc m:val=\"{j}\"/></m:oMathParaPr>{x}</m:oMathPara>"); } else { o.push_str(&x); }
            return;
        }
        let pr = rpr(r);
        let mut x = String::new();
        if let Some(b) = r.br.as_deref() {
            let _ = match b {
                "page" | "column" => write!(x, "<w:r><w:br w:type=\"{b}\"/></w:r>"),
                _ => write!(x, "<w:r>{pr}<w:br/></w:r>"),
            };
        } else if let Some(v) = &r.ruby {
            let g = |k: &str| esc(v[k].as_str().unwrap_or(""));
            let del = if r.del.is_some() { "delText" } else { "t" };
            let kana = rpr(&Run { font: v["font"].as_str().map(Into::into), size: v["size"].as_f64().map(|v| v as f32).or(r.size.map(|s| s / 2.0)).or(Some(5.0)), ..Default::default() });
            let head = v["pr"].as_str().filter(|p| !p.is_empty()).map(String::from).unwrap_or_else(|| { let s = (r.size.unwrap_or(11.0) * 2.0) as i32; format!("<w:rubyPr><w:rubyAlign w:val=\"distributeSpace\"/><w:hps w:val=\"{}\"/><w:hpsRaise w:val=\"{}\"/><w:hpsBaseText w:val=\"{s}\"/><w:lid w:val=\"ja-JP\"/></w:rubyPr>", s / 2, s * 9 / 10) });
            let _ = write!(x, "<w:r>{pr}<w:ruby>{head}<w:rt><w:r>{kana}<w:{del}>{}</w:{del}></w:r></w:rt><w:rubyBase><w:r>{pr}<w:{del}>{}</w:{del}></w:r></w:rubyBase></w:ruby></w:r>", g("t"), g("b"));
        } else if let Some(id) = &r.obj {
            x = self.drawing(id);
            // A picture lowered or raised on its line stays so.
            if let Some(v) = r.pos { x = x.replacen("<w:r><w:drawing>", &format!("<w:r><w:rPr><w:position w:val=\"{}\"/></w:rPr><w:drawing>", (v * 2.0).round() as i32), 1); }
        } else if let Some(id) = &r.note {
            let d = self.d;
            let Some(note) = d.notes.get(id) else { return };
            let kind = if note.kind == "endnote" { "endnote" } else { "footnote" };
            let n = match self.note_ids.get(id) {
                Some(n) => *n,
                None => {
                    let n = self.notes.len() as u32 + 1;
                    self.notes.push((id.clone(), n));
                    self.note_ids.insert(id.clone(), n);
                    n
                }
            };
            let _ = write!(x, "<w:r>{pr}<w:{kind}Reference w:id=\"{n}\"/></w:r>");
        } else {
            // Word calls a file damaged when moved-away text is written the way deleted text is.
            let gone = r.del.as_ref().is_some_and(|m| m.mv.is_none() || !self.main);
            let text = |t: &str| {
                let tag = if gone { "delText" } else { "t" };
                let mut s = String::new();
                for (i, part) in t.split('\t').enumerate() {
                    if i > 0 {
                        s.push_str("<w:tab/>");
                    }
                    if !part.is_empty() {
                        let _ = write!(s, "<w:{tag} xml:space=\"preserve\">{}</w:{tag}>", esc(part));
                    }
                }
                s
            };
            if let Some(f) = &r.f {
                let own = if OWN_FIELDS.iter().any(|p| f.starts_with(p)) { OWN } else { "" };
                let instr = if gone { "delInstrText" } else { "instrText" };
                // A field inside this one's code stands between two marks.
                let mut code = String::new();
                for c in format!(" {own}{f} ").split_inclusive(['\u{13}', '\u{15}']) {
                    let t = c.trim_end_matches(['\u{13}', '\u{15}']);
                    if !t.is_empty() { let _ = write!(code, "<w:r>{pr}<w:{instr} xml:space=\"preserve\">{}</w:{instr}></w:r>", esc(t)); }
                    if c.ends_with('\u{13}') { let _ = write!(code, "<w:r>{pr}<w:fldChar w:fldCharType=\"begin\"/></w:r>"); }
                    if c.ends_with('\u{15}') { let _ = write!(code, "<w:r>{pr}<w:fldChar w:fldCharType=\"end\"/></w:r>"); }
                }
                let _ = write!(
                    x,
                    "<w:r>{pr}<w:fldChar w:fldCharType=\"begin\"/></w:r>{code}<w:r>{pr}<w:fldChar w:fldCharType=\"separate\"/></w:r><w:r>{pr}{}</w:r><w:r>{pr}<w:fldChar w:fldCharType=\"end\"/></w:r>",
                    text(&r.t)
                );
            } else if !r.t.is_empty() {
                let _ = write!(x, "<w:r>{pr}{}</w:r>", text(&r.t));
            }
        }
        if x.is_empty() {
            return;
        }
        for (tag, m) in [("ins", &r.ins), ("del", &r.del)] {
            if let Some(m) = m {
                let tag = if m.mv.is_some() && self.main { if tag == "ins" { "moveTo" } else { "moveFrom" } } else { tag };
                let n = self.next();
                let date = if m.d.is_empty() { String::new() } else { format!(" w:date=\"{}\"", esc(&m.d)) };
                x = format!("<w:{tag} w:id=\"{n}\" w:author=\"{}\"{date}>{x}</w:{tag}>", esc(&m.a));
            }
        }
        if let Some(h) = &r.href {
            x = if let Some(a) = h.strip_prefix('#') {
                format!("<w:hyperlink w:anchor=\"{}\">{x}</w:hyperlink>", esc(a))
            } else {
                let id = self.rels.add("hyperlink", h, true);
                format!("<w:hyperlink r:id=\"{id}\">{x}</w:hyperlink>")
            };
        }
        // Neighbouring runs of one link are one link.
        if let Some(at) = r.href.as_ref().and_then(|_| x.find('>')) {
            if let Some(i) = o.rfind("<w:hyperlink ") { if o.ends_with("</w:hyperlink>") && o[i..].starts_with(&x[..=at]) { o.truncate(o.len() - 14); o.push_str(&x[at + 1..]); return; } }
        }
        o.push_str(&x);
    }

    /// Stores a picture and gives its relationship, reusing one already stored.
    fn picture(&mut self, id: Option<&str>, src: &str) -> Option<String> {
        let path = match id.and_then(|i| self.media_of.get(i)) {
            Some(p) => p.clone(),
            None => {
                let (mime, data) = src.strip_prefix("data:")?.split_once(";base64,")?;
                let ext = match mime { "image/jpeg" => "jpeg", "image/gif" => "gif", "image/bmp" => "bmp", _ => "png" };
                let bytes = base64::engine::general_purpose::STANDARD.decode(data).ok()?;
                let p = format!("media/image{}.{ext}", self.media.len() + 1);
                self.media.push((p.clone(), bytes));
                if let Some(i) = id { self.media_of.insert(i.into(), p.clone()); }
                p
            }
        };
        Some(self.rels.add("image", &path, false))
    }

    fn drawing(&mut self, id: &str) -> String {
        let d = self.d;
        let Some(ob) = d.objs.get(id) else { return String::new() };
        if let Some(raw) = ob.data.get("raw").filter(|r| r["el"] == "run") {
            if let Some(x) = self.unkeep(raw) { return format!("<w:r>{x}</w:r>") }
        }
        if let Some(x) = self.embedded(id, ob) { return x }
        let native = self.native(ob);
        let mut old = None;
        if native.as_ref().is_none_or(|n| !n.1.is_empty()) {
            if let Some(rid) = self.picture(Some(id), &ob.src) {
                let name = if ob.kind == "signature" { format!("foolscap:{id}") } else { format!("Picture {}", self.id) };
                let bare;
                let ob = if ob.kind == "image" { ob } else { bare = Obj { rot: 0.0, fh: false, fv: false, data: Default::default(), ..ob.clone() }; &bare };
                let pic = self.pic(ob, &rid, (0.0, 0.0), &name);
                old = Some(self.placed(ob, &name, &format!("<a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/picture\">{pic}</a:graphicData></a:graphic>")));
            }
        }
        match native {
            Some((g, needs)) => {
                let name = match ob.kind.as_str() { "textbox" => "Text Box", "art" => "WordArt", "chart" => "Chart", "diagram" => "Diagram", "group" => "Group", "kept" => "Object", _ => "Shape" };
                let x = self.placed(ob, &format!("{name} {}", self.id), &g);
                if needs.is_empty() { return format!("<w:r>{x}</w:r>") }
                format!("<w:r><mc:AlternateContent><mc:Choice Requires=\"{needs}\">{x}</mc:Choice>{}</mc:AlternateContent></w:r>", old.map(|o| format!("<mc:Fallback>{o}</mc:Fallback>")).unwrap_or_default())
            }
            None => old.map(|o| format!("<w:r>{o}</w:r>")).unwrap_or_default(),
        }
    }
    /// Stored data goes back beside the text, with what was typed into the fields linked to it.
    fn stores(&mut self) {
        let d = self.d;
        let mut said: Vec<(String, String, String)> = vec![];
        let mut see = |r: &Run| {
            let Some(c) = r.cc.as_ref().filter(|c| c["ph"] != true) else { return };
            let (Some(b), i) = (c["bind"].as_str(), c["i"].to_string()) else { return };
            match said.iter_mut().find(|s| s.0 == i) { Some(s) => s.2 += &r.t, None => said.push((i, b.into(), r.t.clone())) }
        };
        for b in [&d.blocks, &d.hdr, &d.ftr, &d.hdr1, &d.ftr1] { walk_runs(b, &mut see); }
        for (n, s) in d.stores.iter().enumerate() {
            let mut xml = s.xml.clone();
            for (_, b, t) in &said {
                if let Some((_, p)) = b.split_once('|').filter(|(id, _)| id.eq_ignore_ascii_case(&s.id)) { if let Some(x) = crate::docx_read::set_at(&xml, p, t) { xml = x } }
            }
            let n = n + 2;
            let mut r = Rels::default();
            r.add("customXmlProps", &format!("itemProps{n}.xml"), false);
            self.extra.push((format!("customXml/item{n}.xml"), xml.into_bytes(), None));
            self.extra.push((format!("customXml/itemProps{n}.xml"), s.props.clone().into_bytes(), Some("application/vnd.openxmlformats-officedocument.customXmlProperties+xml".into())));
            self.extra.push((format!("customXml/_rels/item{n}.xml.rels"), r.xml().into_bytes(), None));
            self.rels.add("customXml", &format!("../customXml/item{n}.xml"), false);
        }
    }
    /// Fonts that came with the file go back into it.
    fn fonts(&mut self) {
        use base64::Engine;
        let (mut rel, mut list) = (Rels::default(), std::collections::BTreeMap::<&str, String>::new());
        for (n, f) in self.d.fonts.iter().enumerate() {
            let Ok(mut b) = base64::engine::general_purpose::STANDARD.decode(&f.data) else { continue };
            let mut key = [0u8; 16];
            if getrandom::fill(&mut key).is_err() { continue }
            let id = format!("{{{}}}", uuid::Builder::from_random_bytes(key).into_uuid().to_string().to_uppercase());
            if crate::docx_read::scramble(&mut b, &id).is_none() { continue }
            let r = rel.add("font", &format!("fonts/font{}.odttf", n + 1), false);
            let kind = match (f.b, f.i) { (false, false) => "Regular", (true, false) => "Bold", (false, true) => "Italic", _ => "BoldItalic" };
            let _ = write!(list.entry(&f.name).or_default(), "<w:embed{kind} r:id=\"{r}\" w:fontKey=\"{id}\"/>");
            self.extra.push((format!("word/fonts/font{}.odttf", n + 1), b, Some("application/vnd.openxmlformats-officedocument.obfuscatedFont".into())));
        }
        if list.is_empty() { return }
        let all: String = list.iter().map(|(n, e)| format!("<w:font w:name=\"{}\">{e}</w:font>", esc(n))).collect();
        self.extra.push(("word/fontTable.xml".into(), format!("{HEAD}<w:fonts {NS}>{all}</w:fonts>").into_bytes(), Some("application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml".into())));
        self.extra.push(("word/_rels/fontTable.xml.rels".into(), rel.xml().into_bytes(), None));
        self.rels.add("fontTable", "fontTable.xml", false);
    }
    fn placed(&mut self, ob: &Obj, name: &str, pic: &str) -> String {
        let n = self.next();
        let (cx, cy) = (emu(ob.w.max(1.0)), emu(ob.h.max(1.0)));
        let props = format!("<wp:docPr id=\"{n}\" name=\"{}\" descr=\"{}\"/><wp:cNvGraphicFramePr/>", esc(name), esc(&ob.alt));
        let body = match ob.wrap.as_str() {
            "front" | "behind" | "both" => {
                let (wrap, dist, lap) = if ob.wrap == "both" { (if ob.poly.len() > 2 { polygon(&ob.poly) } else { "<wp:wrapSquare wrapText=\"bothSides\"/>".into() }, "distT=\"45720\" distB=\"45720\" distL=\"91440\" distR=\"91440\"", 1) } else { ("<wp:wrapNone/>".to_string(), "distT=\"0\" distB=\"0\" distL=\"0\" distR=\"0\"", 1) };
                let from = |r: &Option<String>, d: &'static str| match r.as_deref() { Some("page") => "page", Some("margin") => "margin", _ => d };
                let at = |a: &Option<String>, v: f32| match a.as_deref() { Some(a @ ("left" | "center" | "right" | "top" | "bottom")) => format!("<wp:align>{a}</wp:align>"), _ => format!("<wp:posOffset>{}</wp:posOffset>", emu(v)) };
                let (behind, z) = (ob.wrap == "behind", (1000 + ob.z).max(0) as u32 * 1024 + n);
                format!("<wp:anchor {dist} simplePos=\"0\" relativeHeight=\"{z}\" behindDoc=\"{}\" locked=\"0\" layoutInCell=\"1\" allowOverlap=\"{lap}\"><wp:simplePos x=\"0\" y=\"0\"/><wp:positionH relativeFrom=\"{}\">{}</wp:positionH><wp:positionV relativeFrom=\"{}\">{}</wp:positionV><wp:extent cx=\"{cx}\" cy=\"{cy}\"/><wp:effectExtent l=\"0\" t=\"0\" r=\"0\" b=\"0\"/>{wrap}{props}{pic}</wp:anchor>", behind as u8, from(&ob.rx, "column"), at(&ob.ax, ob.x), from(&ob.ry, "paragraph"), at(&ob.ay, ob.y))
            }
            "left" | "right" | "block" => {
                let close = (ob.poly.len() > 2).then(|| polygon(&ob.poly));
                let (align, wrap) = if ob.wrap == "block" { ("center", "<wp:wrapTopAndBottom/>".to_string()) } else { (ob.wrap.as_str(), close.unwrap_or("<wp:wrapSquare wrapText=\"bothSides\"/>".into())) };
                format!("<wp:anchor distT=\"45720\" distB=\"45720\" distL=\"114300\" distR=\"114300\" simplePos=\"0\" relativeHeight=\"{n}\" behindDoc=\"0\" locked=\"0\" layoutInCell=\"1\" allowOverlap=\"0\"><wp:simplePos x=\"0\" y=\"0\"/><wp:positionH relativeFrom=\"column\"><wp:align>{align}</wp:align></wp:positionH><wp:positionV relativeFrom=\"paragraph\"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx=\"{cx}\" cy=\"{cy}\"/><wp:effectExtent l=\"0\" t=\"0\" r=\"0\" b=\"0\"/>{wrap}{props}{pic}</wp:anchor>")
            }
            _ => format!("<wp:inline distT=\"0\" distB=\"0\" distL=\"0\" distR=\"0\"><wp:extent cx=\"{cx}\" cy=\"{cy}\"/><wp:effectExtent l=\"0\" t=\"0\" r=\"0\" b=\"0\"/>{props}{pic}</wp:inline>"),
        };
        format!("<w:drawing>{body}</w:drawing>")
    }

    fn table(&mut self, t: &Table, o: &mut String) {
        let ncol = t.cols.len().max(1);
        let total: f32 = t.cols.iter().sum();
        let c = t.color.as_deref().map(hex).unwrap_or("8A8F8C".into());
        let sz = eighths(t.lw, 0.5);
        let line = |n: &str, show: bool| format!("<w:{n} w:val=\"{}\" w:sz=\"{sz}\" w:space=\"0\" w:color=\"{c}\"/>", if show { match t.bs.as_deref() { Some("dotted") => "dotted", Some("dashed") => "dashed", _ => "single" } } else { "nil" });
        let (outer, vert, horiz) = match t.border.as_deref() {
            Some("none") => (false, false, false),
            Some("lines") => (false, false, true),
            Some("box") => (true, false, false),
            _ => (true, true, true),
        };
        let edge = outer || horiz;
        let _ = write!(
            o,
            "<w:tbl><w:tblPr>{}{}<w:tblW w:w=\"{}\" w:type=\"dxa\"/><w:jc w:val=\"{}\"/>{}<w:tblBorders>{}{}{}{}{}{}</w:tblBorders><w:tblLayout w:type=\"fixed\"/>{}<w:tblLook w:val=\"0000\" w:firstRow=\"{}\" w:lastRow=\"{}\" w:firstColumn=\"{}\" w:lastColumn=\"0\" w:noHBand=\"{}\" w:noVBand=\"1\"/>{}</w:tblPr><w:tblGrid>",
            t.ts.as_ref().map(|s| format!("<w:tblStyle w:val=\"{}\"/>", esc(s))).unwrap_or_default(),
            if t.rtl { "<w:bidiVisual/>" } else { "" }, tw(total), t.align.as_deref().unwrap_or("left"), t.il.map(|v| format!("<w:tblInd w:w=\"{}\" w:type=\"dxa\"/>", tw(v))).unwrap_or_default(),
            line("top", edge), line("left", outer), line("bottom", edge), line("right", outer), line("insideH", horiz), line("insideV", vert),
            margins("tblCellMar", if t.pad.len() == 4 { &t.pad } else { &[0.0, 5.4, 0.0, 5.4] }),
            t.header as u8, t.total as u8, t.firstcol as u8, !t.bands as u8, t.alt.as_ref().map(|a| format!("<w:tblDescription w:val=\"{}\"/>", esc(a))).unwrap_or_default()
        );
        for w in &t.cols {
            let _ = write!(o, "<w:gridCol w:w=\"{}\"/>", tw(*w));
        }
        o.push_str("</w:tblGrid>");
        // column -> (rows still covered, colspan) for cells merged downwards
        let mut open: Vec<(u32, u32)> = vec![(0, 1); ncol];
        for (ri, row) in t.rows.iter().enumerate() {
            o.push_str("<w:tr>");
            let h = t.rh.get(ri).copied().unwrap_or(0.0);
            let whole = t.ns.get(ri).copied().unwrap_or(false);
            let top = t.header && ri < t.hr.unwrap_or(1).max(1) as usize;
            let mark = t.rt.get(ri).map(|v| flagged(v, false)).unwrap_or_default();
            if h != 0.0 || whole || top || !mark.is_empty() {
                o.push_str("<w:trPr>");
                if whole { o.push_str("<w:cantSplit/>"); }
                if h != 0.0 { let _ = write!(o, "<w:trHeight w:val=\"{}\" w:hRule=\"{}\"/>", tw(h.abs()), if h < 0.0 { "exact" } else { "atLeast" }); }
                if top { o.push_str("<w:tblHeader/>"); }
                o.push_str(&mark);
                o.push_str("</w:trPr>");
            }
            let mut cells = row.iter();
            let mut x = 0;
            while x < ncol {
                if open[x].0 > 0 {
                    let span = (open[x].1 as usize).clamp(1, ncol - x);
                    let w: f32 = t.cols[x..x + span].iter().sum();
                    let _ = write!(o, "<w:tc><w:tcPr><w:tcW w:w=\"{}\" w:type=\"dxa\"/>{}<w:vMerge/></w:tcPr><w:p/></w:tc>", tw(w), if span > 1 { format!("<w:gridSpan w:val=\"{span}\"/>") } else { String::new() });
                    open[x].0 -= 1;
                    x += span;
                    continue;
                }
                let empty = Cell::default();
                let cell = cells.next().unwrap_or(&empty);
                let span = (cell.cs.unwrap_or(1).max(1) as usize).min(ncol - x);
                let w: f32 = t.cols.get(x..x + span).map(|s| s.iter().sum()).unwrap_or(72.0);
                let _ = write!(o, "<w:tc><w:tcPr><w:tcW w:w=\"{}\" w:type=\"dxa\"/>", tw(w));
                if span > 1 {
                    let _ = write!(o, "<w:gridSpan w:val=\"{span}\"/>");
                }
                if let Some(rs) = cell.rs.filter(|r| *r > 1) {
                    o.push_str("<w:vMerge w:val=\"restart\"/>");
                    open[x] = (rs - 1, span as u32);
                }
                if let Some(b) = &cell.bd {
                    o.push_str("<w:tcBorders>");
                    for (n, e) in [("top", &b.t), ("left", &b.l), ("bottom", &b.b), ("right", &b.r)] {
                        if let Some(e) = e { let _ = write!(o, "<w:{n} w:val=\"{}\" w:sz=\"{}\" w:space=\"0\" w:color=\"{}\"/>", line_kind(e.s.as_deref()), eighths(e.w, 0.5), e.c.as_deref().map(hex).unwrap_or("auto".into())); }
                    }
                    o.push_str("</w:tcBorders>");
                }
                if let Some(s) = &cell.shade {
                    let _ = write!(o, "<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{}\"/>", hex(s));
                }
                if cell.pad.len() == 4 { o.push_str(&margins("tcMar", &cell.pad)); }
                if let Some(v) = &cell.dir { let _ = write!(o, "<w:textDirection w:val=\"{}\"/>", if v == "bt" { "btLr" } else { "tbRl" }); }
                if let Some(v) = &cell.va {
                    let _ = write!(o, "<w:vAlign w:val=\"{}\"/>", if v == "middle" { "center" } else { v });
                }
                o.push_str("</w:tcPr>");
                self.blocks(&cell.blocks, o);
                if !matches!(cell.blocks.last(), Some(Block::P(_))) {
                    o.push_str("<w:p/>");
                }
                o.push_str("</w:tc>");
                x += span;
            }
            o.push_str("</w:tr>");
        }
        o.push_str("</w:tbl>");
    }

    /// Headers and footers each carry their own relationships.
    fn margin_parts(&mut self, sec: &Sec) -> String {
        let marks = sec.page.watermark.is_some() || sec.page.wmpic.is_some();
        let (first, even) = (sec.page.first, self.d.even);
        let mut refs = String::new();
        self.sections += 1;
        // With nothing of its own, Word repeats the headers of the section before.
        if self.sections > 1 && !sec.page.own { return refs; }
        let was = std::mem::replace(&mut self.main, false);
        for (kind, which, on, blocks) in [("header", "default", !sec.hdr.is_empty() || marks, &sec.hdr), ("header", "first", first, &sec.hdr1), ("footer", "default", !sec.ftr.is_empty(), &sec.ftr), ("footer", "first", first, &sec.ftr1), ("header", "even", even, &sec.hdr2), ("footer", "even", even, &sec.ftr2)] {
            // A section after the first says so even when it has nothing, or Word would repeat the one before.
            if !on && !(self.sections > 1 && which == "default") { continue }
            self.margins += 1;
            let name = format!("{kind}{}.xml", self.margins);
            let saved = std::mem::take(&mut self.rels);
            let mut x = String::new();
            self.blocks(blocks, &mut x);
            if matches!(blocks.last(), Some(Block::Table(_))) { x.push_str("<w:p/>"); }
            if kind == "header" && marks { x.push_str(&self.watermark(&sec.page)); } else if x.is_empty() { x.push_str("<w:p/>"); }
            let own = std::mem::replace(&mut self.rels, saved);
            let tag = if kind == "header" { "hdr" } else { "ftr" };
            self.extra.push((format!("word/{name}"), format!("{HEAD}<w:{tag} {NS}>{x}</w:{tag}>").into_bytes(), Some(format!("application/vnd.openxmlformats-officedocument.wordprocessingml.{kind}+xml"))));
            self.extra.push((format!("word/_rels/{name}.rels"), own.xml().into_bytes(), None));
            let id = self.rels.add(kind, &name, false);
            let _ = write!(refs, "<w:{kind}Reference w:type=\"{which}\" r:id=\"{id}\"/>");
        }
        self.main = was;
        refs
    }

    fn section(&mut self, sec: &Sec) -> String {
        let refs = self.margin_parts(sec);
        let p = &sec.page;
        let kind = p.start.as_deref().filter(|k| ["continuous", "evenPage", "oddPage", "nextColumn"].contains(k)).map(|k| format!("<w:type w:val=\"{k}\"/>")).unwrap_or_default();
        let mut s = format!(
            "<w:sectPr>{refs}{kind}<w:pgSz w:w=\"{}\" w:h=\"{}\"{}/><w:pgMar w:top=\"{}\" w:right=\"{}\" w:bottom=\"{}\" w:left=\"{}\" w:header=\"{}\" w:footer=\"{}\" w:gutter=\"{}\"/>",
            tw(p.w), tw(p.h), if p.w > p.h { " w:orient=\"landscape\"" } else { "" },
            tw(p.mt), tw(p.mr), tw(p.mb), tw(p.ml), tw(p.hd.unwrap_or(p.mt / 2.0)), tw(p.fd.unwrap_or(p.mb / 2.0)), tw(p.gut)
        );
        if let Some(b) = &p.border {
            let art = b.strip_prefix("art:");
            let (kind, size) = if let Some(a) = art { (a, 16) } else { match b.as_str() { "double" => ("double", 6), "thick" => ("single", 24), "dashed" => ("dashed", 8), "dotted" => ("dotted", 8), "wavy" => ("wave", 6), _ => ("single", 6) } };
            s.push_str("<w:pgBorders w:offsetFrom=\"page\">");
            let color = p.bc.as_deref().map(hex).unwrap_or("auto".into());
            let size = p.bw.map(|v| if art.is_some() { v.clamp(1.0, 31.0) as _ } else { eighths(Some(v), 0.75) }).unwrap_or(size);
            for n in ["top", "left", "bottom", "right"] {
                if p.bsides.as_ref().is_some_and(|x| !x.contains(&n[..1])) { continue }
                let _ = write!(s, "<w:{n} w:val=\"{}\" w:sz=\"{size}\" w:space=\"24\" w:color=\"{color}\"/>", esc(kind));
            }
            s.push_str("</w:pgBorders>");
        }
        if p.lines {
            let _ = write!(s, "<w:lnNumType w:countBy=\"{}\"{} w:restart=\"{}\"/>", p.lstep.unwrap_or(1), p.lstart.map(|v| format!(" w:start=\"{}\"", v.saturating_sub(1))).unwrap_or_default(), if p.lrun.as_deref() == Some("cont") { "continuous" } else { "newPage" });
        }
        if p.nfmt.is_some() || p.nstart.is_some() {
            let _ = write!(s, "<w:pgNumType{}{}/>", p.nfmt.as_ref().map(|f| format!(" w:fmt=\"{}\"", esc(f))).unwrap_or_default(), p.nstart.map(|v| format!(" w:start=\"{v}\"")).unwrap_or_default());
        }
        if p.colw.len() == p.cols as usize && p.cols > 1 {
            let _ = write!(s, "<w:cols w:num=\"{}\" w:equalWidth=\"0\"{}>", p.cols, if p.rule { " w:sep=\"1\"" } else { "" });
            for (i, w) in p.colw.iter().enumerate() { let _ = write!(s, "<w:col w:w=\"{}\" w:space=\"{}\"/>", tw(*w), if i + 1 < p.colw.len() { tw(p.gap) } else { 0 }); }
            s.push_str("</w:cols>");
        } else { let _ = write!(s, "<w:cols w:num=\"{}\" w:space=\"{}\"{}/>", p.cols.max(1), tw(p.gap), if p.rule { " w:sep=\"1\"" } else { "" }); }
        if let Some(v) = &p.va { let _ = write!(s, "<w:vAlign w:val=\"{}\"/>", match v.as_str() { "middle" => "center", "justify" => "both", v => v }); }
        if p.first {
            s.push_str("<w:titlePg/>");
        }
        s + "</w:sectPr>"
    }

    fn watermark(&mut self, page: &Page) -> String {
        if let Some(p) = page.wmpic.clone() {
            let Some(id) = self.picture(None, &p.src) else { return "<w:p/>".into() };
            let n = self.next();
            return format!("<w:p><w:r><w:pict><v:shape id=\"WordPictureWatermark{n}\" o:spid=\"_x0000_s{}\" type=\"#_x0000_t75\" style=\"position:absolute;margin-left:0;margin-top:0;width:{}pt;height:{}pt;z-index:-251658752;mso-position-horizontal:center;mso-position-horizontal-relative:margin;mso-position-vertical:center;mso-position-vertical-relative:margin\" o:allowincell=\"f\"><v:imagedata r:id=\"{id}\" o:title=\"\"{}/></v:shape></w:pict></w:r></w:p>", 2048 + n, p.w, p.h, if p.wash { " gain=\"19661f\" blacklevel=\"22938f\"" } else { "" });
        }
        let t = esc(page.watermark.as_deref().unwrap_or(""));
        let n = self.next();
        let width = (t.chars().count() as f32 * 48.0).clamp(160.0, 460.0);
        let own = page.wmst.clone().unwrap_or_default();
        let num = |k: &str, d: f32| own[k].as_f64().map(|v| v as f32).unwrap_or(d);
        let (width, tall, turn, ink, see) = (num("w", width), num("h", 92.0), num("rot", 315.0), own["color"].as_str().unwrap_or("#d5d8d6").to_string(), num("see", 1.0));
        let face = esc(own["font"].as_str().filter(|f| !f.is_empty()).unwrap_or("Calibri"));
        let id = if own.is_object() { "PowerPlusWaterMarkObject" } else { "FoolscapWatermark" };
        let fade = if see < 1.0 { format!("<v:fill opacity=\"{}f\"/>", (see * 65536.0).round() as i32) } else { String::new() };
        format!("<w:p><w:r><w:pict><v:shapetype id=\"_x0000_t136\" coordsize=\"21600,21600\" o:spt=\"136\" adj=\"10800\" path=\"m@7,l@8,m@5,21600l@6,21600e\"><v:formulas><v:f eqn=\"sum #0 0 10800\"/><v:f eqn=\"prod #0 2 1\"/><v:f eqn=\"sum 21600 0 @1\"/><v:f eqn=\"sum 0 0 @2\"/><v:f eqn=\"sum 21600 0 @3\"/><v:f eqn=\"if @0 @3 0\"/><v:f eqn=\"if @0 21600 @1\"/><v:f eqn=\"if @0 0 @2\"/><v:f eqn=\"if @0 @4 21600\"/></v:formulas><v:path textpathok=\"t\" o:connecttype=\"rect\"/><v:textpath on=\"t\" fitshape=\"t\"/></v:shapetype><v:shape id=\"{id}{n}\" type=\"#_x0000_t136\" style=\"position:absolute;margin-left:0;margin-top:0;width:{width}pt;height:{tall}pt;rotation:{turn};z-index:-251658752;mso-position-horizontal:center;mso-position-horizontal-relative:margin;mso-position-vertical:center;mso-position-vertical-relative:margin\" o:allowincell=\"f\" fillcolor=\"{ink}\" stroked=\"f\">{fade}<v:textpath style=\"font-family:&quot;{face}&quot;;font-size:1pt\" string=\"{t}\"/></v:shape></w:pict></w:r></w:p>")
    }

    fn notes_part(&mut self, kind: &str) -> (String, String) {
        let saved = std::mem::take(&mut self.rels);
        let flat = "<w:pPr><w:spacing w:before=\"0\" w:after=\"0\" w:line=\"240\" w:lineRule=\"auto\"/></w:pPr>";
        let mut x = format!("{HEAD}<w:{kind}s {NS}><w:{kind} w:type=\"separator\" w:id=\"-1\"><w:p>{flat}<w:r><w:separator/></w:r></w:p></w:{kind}><w:{kind} w:type=\"continuationSeparator\" w:id=\"0\"><w:p>{flat}<w:r><w:continuationSeparator/></w:r></w:p></w:{kind}>");
        let d = self.d;
        for (id, n) in self.notes.clone() {
            let Some(note) = d.notes.get(&id) else { continue };
            if (note.kind == "endnote") != (kind == "endnote") {
                continue;
            }
            let style = esc(note.style.as_deref().filter(|s| d.styles.iter().any(|x| x.id == *s && !x.ch)).or(d.styles.iter().find(|s| s.name == "footnote text").map(|s| s.id.as_str())).unwrap_or("NoteText"));
            let _ = write!(x, "<w:{kind} w:id=\"{n}\"><w:p><w:pPr><w:pStyle w:val=\"{style}\"/></w:pPr><w:r><w:rPr><w:rStyle w:val=\"NoteReference\"/></w:rPr><w:{kind}Ref/></w:r><w:r><w:t xml:space=\"preserve\"> </w:t></w:r>");
            for r in &note.runs {
                if r.br.as_deref() == Some("para") { let _ = write!(x, "</w:p><w:p><w:pPr><w:pStyle w:val=\"{style}\"/></w:pPr>"); continue }
                self.run(r, &mut x);
            }
            let _ = write!(x, "</w:p></w:{kind}>");
        }
        let own = std::mem::replace(&mut self.rels, saved);
        (format!("{x}</w:{kind}s>"), own.xml())
    }
}

/// The opening of a content control, from what it was or from what it is now.
fn control(c: &Value, id: u32, again: bool) -> String {
    let g = |k: &str| c[k].as_str().unwrap_or("");
    let on = c["on"] == true;
    let pr = if let Some(raw) = c["raw"].as_str() {
        let mut r = raw.to_string();
        if c["ph"] != true { r = r.replace("<w:showingPlcHdr/>", ""); }
        for v in ["0", "1", "true", "false"] { r = r.replace(&format!("<w14:checked w14:val=\"{v}\"/>"), if on { "<w14:checked w14:val=\"_1\"/>" } else { "<w14:checked w14:val=\"_0\"/>" }); }
        // A copy of a control needs a number of its own, or Word calls the file damaged.
        if again { if let Some(a) = r.find("<w:id ") { if let Some(b) = r[a..].find("/>") { r.replace_range(a..a + b + 2, &format!("<w:id w:val=\"{}\"/>", 700_000 + id)); } } }
        r.replace("\"_1\"", "\"1\"").replace("\"_0\"", "\"0\"")
    } else {
        let items: String = c["items"].as_array().into_iter().flatten().filter_map(|i| i.as_str()).map(|i| format!("<w:listItem w:displayText=\"{0}\" w:value=\"{0}\"/>", esc(i))).collect();
        let kind = match g("t") {
            "check" => format!("<w14:checkbox><w14:checked w14:val=\"{}\"/><w14:checkedState w14:val=\"2612\" w14:font=\"MS Gothic\"/><w14:uncheckedState w14:val=\"2610\" w14:font=\"MS Gothic\"/></w14:checkbox>", on as u8),
            "drop" => format!("<w:dropDownList>{items}</w:dropDownList>"),
            "combo" => format!("<w:comboBox>{items}</w:comboBox>"),
            "date" => format!("<w:date><w:dateFormat w:val=\"{}\"/><w:lid w:val=\"en-US\"/><w:storeMappedDataAs w:val=\"dateTime\"/><w:calendar w:val=\"gregorian\"/></w:date>", esc(if g("fmt").is_empty() { "d MMMM yyyy" } else { g("fmt") })),
            "text" => "<w:text w:multiLine=\"1\"/>".into(),
            _ => String::new(),
        };
        let name = |t: &str, k: &str| if g(k).is_empty() { String::new() } else { format!("<w:{t} w:val=\"{}\"/>", esc(g(k))) };
        format!("<w:sdtPr>{}{}<w:id w:val=\"{}\"/>{}{kind}</w:sdtPr>", name("alias", "title"), name("tag", "tag"), 700_000 + id, if c["ph"] == true { "<w:showingPlcHdr/>" } else { "" })
    };
    format!("<w:sdt>{pr}<w:sdtContent>")
}
fn margins(tag: &str, p: &[f32]) -> String {
    format!("<w:{tag}><w:top w:w=\"{}\" w:type=\"dxa\"/><w:left w:w=\"{}\" w:type=\"dxa\"/><w:bottom w:w=\"{}\" w:type=\"dxa\"/><w:right w:w=\"{}\" w:type=\"dxa\"/></w:{tag}>", tw(p[0]), tw(p[3]), tw(p[2]), tw(p[1]))
}
fn table_style(t: &TStyle) -> String {
    let c = t.color.as_deref().map(hex).unwrap_or("8A8F8C".into());
    let line = |n: &str, y: bool| if y { format!("<w:{n} w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"{c}\"/>") } else { String::new() };
    let (o, h, v) = match t.border.as_deref() { Some("none") => (false, false, false), Some("lines") => (false, true, false), Some("box") => (true, false, false), _ => (true, true, true) };
    let part = |kind: &str, fill: &Option<String>, ink: &Option<String>, bold: bool| {
        if fill.is_none() && ink.is_none() && !bold { return String::new() }
        format!("<w:tblStylePr w:type=\"{kind}\"><w:rPr>{}{}</w:rPr><w:tcPr>{}</w:tcPr></w:tblStylePr>", if bold { "<w:b/><w:bCs/>" } else { "" },
            ink.as_ref().map(|c| format!("<w:color w:val=\"{}\"/>", hex(c))).unwrap_or_default(), fill.as_ref().map(|c| format!("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{}\"/>", hex(c))).unwrap_or_default())
    };
    format!("<w:style w:type=\"table\" w:styleId=\"{}\"><w:name w:val=\"{}\"/><w:tblPr><w:tblStyleRowBandSize w:val=\"1\"/><w:tblBorders>{}{}{}{}{}{}</w:tblBorders></w:tblPr>{}{}{}{}{}</w:style>", esc(&t.id), esc(&t.name),
        line("top", o || h), line("left", o), line("bottom", o || h), line("right", o), line("insideH", h), line("insideV", v),
        part("firstRow", &t.hf, &t.hc, t.hb), part("lastRow", &t.tf, &t.tc, t.tb), part("firstCol", &None, &None, t.fb), part("band1Horz", &t.bf, &None, false), part("band2Horz", &t.bf2, &None, false))
}
/// The list a style's paragraphs belong to: its number, kind and level.
fn style_list(s: &Style) -> Option<(u32, &str, u64)> { let v = s.num.as_ref()?; Some((v["lid"].as_u64()? as u32, v["list"].as_str()?, v["lvl"].as_u64().unwrap_or(0).min(8))) }
fn list_at(lists: &[(u32, String)], d: &Doc, lid: u32, kind: &str) -> Option<usize> { let own = d.lists.contains_key(&lid.to_string()); lists.iter().position(|x| x.0 == lid && (own || x.1 == kind)) }

fn styles(d: &Doc, lists: &[(u32, String)]) -> String {
    let normal = d.styles.iter().find(|s| s.id == "Normal").cloned().unwrap_or_default();
    let font = esc(normal.font.as_deref().unwrap_or("Calibri"));
    let size = (normal.size.unwrap_or(11.0) * 2.0).round() as i32;
    let lang = if d.lang.is_empty() { "en-US" } else { &d.lang };
    let mut x = format!("{HEAD}<w:styles {NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii=\"{font}\" w:hAnsi=\"{font}\" w:eastAsia=\"{font}\" w:cs=\"{font}\"/><w:sz w:val=\"{size}\"/><w:szCs w:val=\"{size}\"/><w:lang w:val=\"{}\"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>", esc(lang));
    let name = |s: &Style| match s.id.as_str() {
        "Normal" => "Normal".to_string(),
        "NoSpacing" => "No Spacing".into(),
        "ListParagraph" => "List Paragraph".into(),
        id if id.starts_with("Heading") => format!("heading {}", &id[7..]),
        id if id.starts_with("TOC") => format!("toc {}", &id[3..]),
        _ if s.name.is_empty() => s.id.clone(),
        _ => s.name.clone(),
    };
    for s in &d.styles {
        if s.ch {
            let r = rpr(&Run { font: s.font.clone(), size: s.size, b: s.b, i: s.i, caps: s.caps, color: s.color.clone(), sp: s.ls, u: s.u.clone(), hl: s.hl.clone(), ..Default::default() });
            let _ = write!(x, "<w:style w:type=\"character\" w:customStyle=\"1\" w:styleId=\"{}\"><w:name w:val=\"{}\"/><w:qFormat/>{r}</w:style>", esc(&s.id), esc(&name(s)));
            continue;
        }
        let known = |i: &String| d.styles.iter().any(|x| x.id == *i && !x.ch);
        let base = if s.id == "Normal" { String::new() } else { format!("<w:basedOn w:val=\"{}\"/>", esc(s.based.as_ref().filter(|b| known(b) && **b != s.id).map(|b| b.as_str()).unwrap_or("Normal"))) };
        let next = if let Some(n) = s.next.as_ref().filter(|n| known(n)) { format!("<w:next w:val=\"{}\"/>", esc(n)) } else if s.ol.is_some() || s.id == "Title" || s.id == "Subtitle" { "<w:next w:val=\"Normal\"/>".into() } else { String::new() };
        let mut p = String::new();
        if s.kn.unwrap_or(s.ol.is_some()) { p += "<w:keepNext/>"; }
        if let Some((lid, k, l)) = style_list(s) { if let Some(n) = list_at(lists, d, lid, k) { let _ = write!(p, "<w:numPr>{}<w:numId w:val=\"{}\"/></w:numPr>", if l > 0 { format!("<w:ilvl w:val=\"{l}\"/>") } else { String::new() }, n + 1); } }
        if let Some(b) = &s.bd { p += &borders(b, "auto", None, None, None); }
        if let Some(c) = &s.shade { let _ = write!(p, "<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{}\"/>", hex(c)); }
        p += &spacing(s.sb, s.sa, s.lh, None, None);
        p += &indent(s.il, s.ir, s.fi);
        if let Some(a) = &s.align { let _ = write!(p, "<w:jc w:val=\"{}\"/>", jc(a, false)); }
        if let Some(o) = s.ol { let _ = write!(p, "<w:outlineLvl w:val=\"{o}\"/>"); }
        let run = Run { font: s.font.clone(), size: None, b: s.b, i: s.i, caps: s.caps, ..Default::default() };
        let mut r = rpr(&run).replace("<w:rPr>", "").replace("</w:rPr>", "");
        if let Some(c) = &s.color { let _ = write!(r, "<w:color w:val=\"{}\"/>", hex(c)); }
        if let Some(v) = s.ls { let _ = write!(r, "<w:spacing w:val=\"{}\"/>", tw(v)); }
        if let Some(z) = s.size { let z = (z * 2.0).round() as i32; let _ = write!(r, "<w:sz w:val=\"{z}\"/><w:szCs w:val=\"{z}\"/>"); }
        let _ = write!(x, "<w:style w:type=\"paragraph\"{} w:styleId=\"{}\"><w:name w:val=\"{}\"/>{base}{next}<w:qFormat/><w:pPr>{p}</w:pPr><w:rPr>{r}</w:rPr></w:style>", if s.id == "Normal" { " w:default=\"1\"" } else { "" }, esc(&s.id), esc(&name(s)));
    }
    if !d.styles.iter().any(|s| s.id == "NoteText" || s.name == "footnote text") {
        x += "<w:style w:type=\"paragraph\" w:styleId=\"NoteText\"><w:name w:val=\"footnote text\"/><w:basedOn w:val=\"Normal\"/><w:pPr><w:spacing w:before=\"0\" w:after=\"0\"/></w:pPr><w:rPr><w:sz w:val=\"18\"/><w:szCs w:val=\"18\"/></w:rPr></w:style>";
    }
    for t in &d.tstyles { x += &table_style(t); }
    x += "<w:style w:type=\"character\" w:styleId=\"NoteReference\"><w:name w:val=\"footnote reference\"/><w:rPr><w:vertAlign w:val=\"superscript\"/></w:rPr></w:style>";
    x += "<w:style w:type=\"character\" w:styleId=\"Hyperlink\"><w:name w:val=\"Hyperlink\"/><w:rPr><w:color w:val=\"0B5C8A\"/><w:u w:val=\"single\"/></w:rPr></w:style></w:styles>";
    x
}

/// (number format, level text) for a list kind at a nesting level.
pub fn level(kind: &str, l: usize) -> (&'static str, String) {
    let n = l + 1;
    let cycle = |a: [&'static str; 3]| a[l % 3];
    match kind {
        "bullet" => ("bullet", ["•", "◦", "▪"][l % 3].into()),
        "circle" => ("bullet", "◦".into()),
        "square" => ("bullet", "▪".into()),
        "dash" => ("bullet", "–".into()),
        "check" => ("bullet", "✓".into()),
        "paren" => (cycle(["decimal", "lowerLetter", "lowerRoman"]), format!("%{n})")),
        "lower" => (cycle(["lowerLetter", "lowerRoman", "decimal"]), format!("%{n}.")),
        "upper" => (cycle(["upperLetter", "decimal", "lowerLetter"]), format!("%{n}.")),
        "roman" => (cycle(["upperRoman", "upperLetter", "decimal"]), format!("%{n}.")),
        "multi" => ("decimal", (1..=n).map(|i| format!("%{i}")).collect::<Vec<_>>().join(".")),
        _ => (cycle(["decimal", "lowerLetter", "lowerRoman"]), format!("%{n}.")),
    }
}

fn numbering(lists: &[(u32, String)], d: &Doc, media: &mut Vec<(String, Vec<u8>)>) -> (String, String) {
    let mut x = format!("{HEAD}<w:numbering {NS}>");
    let (mut rels, mut pics): (Rels, Vec<&str>) = (Rels::default(), vec![]);
    for p in lists.iter().filter_map(|l| d.lists.get(&l.0.to_string())).flatten().filter_map(|l| l.pic.as_deref()) {
        if pics.contains(&p) { continue }
        let Some((mime, b)) = p.strip_prefix("data:").and_then(|p| p.split_once(";base64,")).and_then(|(m, b)| Some((m, base64::engine::general_purpose::STANDARD.decode(b).ok()?))) else { continue };
        let name = format!("media/bullet{}.{}", pics.len() + 1, match mime { "image/jpeg" => "jpeg", "image/gif" => "gif", "image/bmp" => "bmp", _ => "png" });
        let r = rels.add("image", &name, false);
        media.push((name, b));
        let _ = write!(x, "<w:numPicBullet w:numPicBulletId=\"{0}\"><w:pict><v:shape id=\"_pb{0}\" style=\"width:40pt;height:40pt\" o:bullet=\"t\"><v:imagedata r:id=\"{r}\" o:title=\"\"/></v:shape></w:pict></w:numPicBullet>", pics.len());
        pics.push(p);
    }
    for (i, (lid, kind)) in lists.iter().enumerate() {
        let own = d.lists.get(&lid.to_string());
        let _ = write!(x, "<w:abstractNum w:abstractNumId=\"{i}\"><w:multiLevelType w:val=\"multilevel\"/>");
        for l in 0..9 {
            let (f, t) = level(kind, l);
            let me = own.and_then(|o| o.get(l)).filter(|v| !v.f.is_empty());
            let (f, t) = me.map(|v| (v.f.clone(), esc(&v.t))).unwrap_or((f.into(), t));
            let start = me.and_then(|v| v.s).unwrap_or(1);
            let t = if me.is_some_and(|v| v.pic.is_some()) { "\u{f0b7}".into() } else { t };
            let pic = me.and_then(|v| v.pic.as_deref()).and_then(|p| pics.iter().position(|q| *q == p)).map(|i| format!("<w:lvlPicBulletId w:val=\"{i}\"/>")).unwrap_or_default();
            let mark = me.and_then(|v| v.font.as_ref()).map(|f| format!("<w:rPr><w:rFonts w:ascii=\"{0}\" w:hAnsi=\"{0}\" w:cs=\"{0}\" w:hint=\"default\"/></w:rPr>", esc(f)));
            let mark = match (me.and_then(|v| v.b), mark) { (Some(b), m) => Some(format!("<w:rPr>{}{}{}</w:rPr>", m.unwrap_or_default().replace("<w:rPr>", "").replace("</w:rPr>", ""), on("b", Some(b)), on("bCs", Some(b)))), (_, m) => m };
            let (il, hang) = (me.and_then(|v| v.il).map(tw).unwrap_or(720 + 720 * l as i32), me.and_then(|v| v.fi).map(|v| -tw(v)).unwrap_or(if kind == "multi" { 360 + 144 * l as i32 } else { 360 }));
            let ps = d.styles.iter().find(|s| style_list(s).is_some_and(|(a, k, v)| v == l as u64 && list_at(lists, d, a, k) == Some(i))).map(|s| format!("<w:pStyle w:val=\"{}\"/>", esc(&s.id))).unwrap_or_default();
            let lgl = if me.is_some_and(|v| v.lgl) { "<w:isLgl/>" } else { "" };
            let ind = if hang < 0 { format!("w:firstLine=\"{}\"", -hang) } else { format!("w:hanging=\"{hang}\"") };
            let font = if !pic.is_empty() { "<w:rPr><w:rFonts w:ascii=\"Symbol\" w:hAnsi=\"Symbol\" w:hint=\"default\"/></w:rPr>" } else if let Some(m) = &mark { m.as_str() } else if kind == "check" { "<w:rPr><w:rFonts w:ascii=\"Segoe UI Symbol\" w:hAnsi=\"Segoe UI Symbol\"/></w:rPr>" } else { "" };
            let _ = write!(x, "<w:lvl w:ilvl=\"{l}\"><w:start w:val=\"{start}\"/><w:numFmt w:val=\"{f}\"/>{ps}{lgl}<w:lvlText w:val=\"{t}\"/>{pic}<w:lvlJc w:val=\"left\"/><w:pPr><w:ind w:left=\"{il}\" {ind}/></w:pPr>{font}</w:lvl>");
        }
        x += "</w:abstractNum>";
    }
    for i in 0..lists.len() {
        let _ = write!(x, "<w:num w:numId=\"{}\"><w:abstractNumId w:val=\"{i}\"/></w:num>", i + 1);
    }
    (x + "</w:numbering>", rels.xml())
}

fn settings(d: &Doc) -> String {
    let mut x = format!("{HEAD}<w:settings {NS}>");
    if d.page.color.is_some() { x += "<w:displayBackgroundShape/>"; }
    if !d.fonts.is_empty() { x += "<w:embedTrueTypeFonts/>"; }
    if d.page.mirror { x += "<w:mirrorMargins/>"; }
    if d.track { x += "<w:trackRevisions/>"; }
    let edit = d.guard["edit"].as_str().filter(|e| ["readOnly", "comments", "forms", "trackedChanges"].contains(e)).or(d.readonly.then_some("readOnly"));
    if let Some(e) = edit {
        let key = match (d.guard["salt"].as_str(), d.guard["hash"].as_str()) { (Some(s), Some(h)) => format!(" w:cryptProviderType=\"rsaAES\" w:cryptAlgorithmClass=\"hash\" w:cryptAlgorithmType=\"typeAny\" w:cryptAlgorithmSid=\"14\" w:cryptSpinCount=\"{}\" w:hash=\"{}\" w:salt=\"{}\"", d.guard["spins"].as_u64().unwrap_or(100_000), esc(h), esc(s)), _ => String::new() };
        x += &format!("<w:documentProtection w:edit=\"{e}\" w:enforcement=\"1\"{key}/>");
    }
    x += "<w:defaultTabStop w:val=\"720\"/>";
    if d.page.hyphen { x += "<w:autoHyphenation/>"; }
    if d.even { x += "<w:evenAndOddHeaders/>"; }
    let add = if d.addsp { "<w:doNotUseHTMLParagraphAutoSpacing/>" } else { "" };
    let end = if d.endsec { "<w:pos w:val=\"sectEnd\"/>" } else { "" };
    x + "<w:footnotePr><w:footnote w:id=\"-1\"/><w:footnote w:id=\"0\"/></w:footnotePr><w:endnotePr>" + end + "<w:endnote w:id=\"-1\"/><w:endnote w:id=\"0\"/></w:endnotePr><w:compat>" + add + "<w:compatSetting w:name=\"compatibilityMode\" w:uri=\"http://schemas.microsoft.com/office/word\" w:val=\"15\"/></w:compat></w:settings>"
}

fn comments(d: &Doc) -> String {
    let mut x = format!("{HEAD}<w:comments {NS}>");
    let ids = reply_ids(d);
    let mut one = |n: usize, a: &str, when: &str, t: &str| {
        let initials: String = a.split_whitespace().filter_map(|w| w.chars().next()).take(3).collect();
        let _ = write!(x, "<w:comment w:id=\"{n}\" w:author=\"{}\" w:initials=\"{}\"{}>", esc(a), esc(&initials), if when.is_empty() { String::new() } else { format!(" w:date=\"{}\"", esc(when)) });
        let l: Vec<&str> = t.lines().collect();
        for (i, t) in if l.is_empty() { vec![""] } else { l.clone() }.iter().enumerate() {
            // The last paragraph is the one that threads go by.
            let id = if i + 1 >= l.len() { format!(" w14:paraId=\"{}\"", para_id(n)) } else { String::new() };
            let _ = write!(x, "<w:p{id}><w:r><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p>", esc(t));
        }
        x += "</w:comment>";
    };
    for (i, c) in d.comments.iter().enumerate() {
        one(i, &c.a, &c.d, &c.t);
        for (r, n) in c.replies.iter().zip(&ids[&i]) { one(*n, &r.a, &r.d, &r.t); }
    }
    x + "</w:comments>"
}

fn core(d: &Doc) -> String {
    let m = &d.meta;
    format!("{HEAD}<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><dc:title>{}</dc:title><dc:subject>{}</dc:subject><dc:creator>{}</dc:creator><cp:keywords>{}</cp:keywords></cp:coreProperties>", esc(&m.title), esc(&m.subject), esc(&m.author), esc(&m.keywords))
}
