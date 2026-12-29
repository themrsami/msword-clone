//! .docx package -> document model, plus a list of what could not be kept.
use crate::{docx_write::OWN, math, model::*};
use base64::Engine;
use quick_xml::events::Event;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::io::{Cursor, Read};

const MAX_PART: u64 = 256 * 1024 * 1024;
const MAX_DEPTH: usize = 200;

#[derive(Debug, Default, Clone)]
pub(crate) struct El {
    pub(crate) name: String,
    pub(crate) attrs: Vec<(String, String)>,
    pub(crate) kids: Vec<Node>,
}
#[derive(Debug, Clone)]
pub(crate) enum Node {
    E(El),
    T(String),
}
mod draw;
impl El {
    pub(crate) fn at(&self, n: &str) -> Option<&str> {
        self.attrs.iter().find(|a| a.0 == n).map(|a| a.1.as_str())
    }
    pub(crate) fn val(&self) -> Option<&str> {
        self.at("w:val").or(self.at("m:val"))
    }
    pub(crate) fn els(&self) -> impl Iterator<Item = &El> {
        self.kids.iter().filter_map(|k| if let Node::E(e) = k { Some(e) } else { None })
    }
    pub(crate) fn get(&self, n: &str) -> Option<&El> {
        self.els().find(|e| e.name == n)
    }
    pub(crate) fn find(&self, n: &str) -> Option<&El> {
        self.els().find_map(|e| if e.name == n { Some(e) } else { e.find(n) })
    }
    pub(crate) fn text(&self) -> String {
        self.kids.iter().map(|k| match k { Node::T(t) => t.clone(), Node::E(e) => e.text() }).collect()
    }
    pub(crate) fn flag(&self, n: &str) -> Option<bool> {
        self.get(n).map(|e| !matches!(e.val(), Some("0" | "false" | "off" | "none")))
    }
    pub(crate) fn num(&self, a: &str) -> Option<f32> {
        self.at(a)?.trim_end_matches("pt").parse().ok()
    }
}

pub(crate) fn xml(src: &str) -> Result<El, String> {
    let mut rd = quick_xml::Reader::from_str(src);
    let mut st = vec![El::default()];
    let bad = |e: String| format!("The document's XML is damaged ({e})");
    let open = |e: &quick_xml::events::BytesStart| El {
        name: String::from_utf8_lossy(e.name().as_ref()).into_owned(),
        attrs: e.attributes().flatten().map(|a| {
            (String::from_utf8_lossy(a.key.as_ref()).into_owned(), a.unescape_value().map(|v| v.into_owned()).unwrap_or_default())
        }).collect(),
        kids: vec![],
    };
    fn push_text(top: &mut El, s: &str) {
        if let Some(Node::T(t)) = top.kids.last_mut() { t.push_str(s) } else { top.kids.push(Node::T(s.into())) }
    }
    loop {
        match rd.read_event().map_err(|e| bad(e.to_string()))? {
            Event::Start(e) => {
                if st.len() > MAX_DEPTH {
                    return Err("The document is nested too deeply to open".into());
                }
                st.push(open(&e));
            }
            Event::Empty(e) => st.last_mut().unwrap().kids.push(Node::E(open(&e))),
            Event::End(_) => {
                let e = st.pop().unwrap();
                st.last_mut().ok_or_else(|| bad("unbalanced tags".into()))?.kids.push(Node::E(e));
            }
            Event::Text(t) => push_text(st.last_mut().unwrap(), &t.decode().map_err(|e| bad(e.to_string()))?),
            Event::CData(t) => push_text(st.last_mut().unwrap(), &String::from_utf8_lossy(&t)),
            Event::GeneralRef(r) => {
                let c = match r.resolve_char_ref().ok().flatten() {
                    Some(c) => c.to_string(),
                    None => {
                        let n: &[u8] = &r;
                        match n { b"amp" => "&", b"lt" => "<", b"gt" => ">", b"quot" => "\"", b"apos" => "'", _ => "" }.into()
                    },
                };
                push_text(st.last_mut().unwrap(), &c);
            }
            Event::Eof => break,
            _ => {}
        }
    }
    let root = st.swap_remove(0);
    let first = root.els().next().cloned();
    first.ok_or_else(|| bad("no content".into()))
}

type Zip<'a> = zip::ZipArchive<Cursor<&'a [u8]>>;
fn part(z: &mut Zip, name: &str) -> Option<Vec<u8>> {
    let f = z.by_name(name).ok()?;
    let mut b = vec![];
    f.take(MAX_PART).read_to_end(&mut b).ok()?;
    Some(b)
}
fn xml_part(z: &mut Zip, name: &str) -> Option<El> {
    let b = part(z, name)?;
    xml(String::from_utf8_lossy(&b).trim_start_matches('\u{feff}')).ok()
}
fn rels(z: &mut Zip, dir: &str, file: &str) -> HashMap<String, (String, String)> {
    let mut m = HashMap::new();
    if let Some(r) = xml_part(z, &format!("{dir}/_rels/{file}.rels")) {
        for e in r.els() {
            if let (Some(i), Some(t)) = (e.at("Id"), e.at("Target")) {
                let kind = e.at("Type").unwrap_or("");
                let kind = kind.strip_prefix("http://schemas.openxmlformats.org/officeDocument/2006/relationships/").or(kind.strip_prefix("http://purl.oclc.org/ooxml/officeDocument/relationships/")).unwrap_or(kind).to_string();
                m.insert(i.into(), (kind, t.into()));
            }
        }
    }
    m
}

fn pt(tw: f32) -> f32 {
    (tw / 20.0 * 100.0).round() / 100.0
}
fn color(c: Option<&str>) -> Option<String> {
    let c = c?;
    (c.len() == 6 && c.chars().all(|c| c.is_ascii_hexdigit())).then(|| format!("#{}", c.to_lowercase()))
}
fn highlight(n: &str) -> Option<&'static str> {
    Some(match n {
        "yellow" => "#ffff00", "green" => "#00ff00", "cyan" => "#00ffff", "magenta" => "#ff00ff", "blue" => "#0000ff",
        "red" => "#ff0000", "darkBlue" => "#000080", "darkCyan" => "#008080", "darkGreen" => "#008000",
        "darkMagenta" => "#800080", "darkRed" => "#800000", "darkYellow" => "#808000", "darkGray" => "#808080",
        "lightGray" => "#c0c0c0", "black" => "#000000", "white" => "#ffffff", _ => return None,
    })
}

#[derive(Default, Clone)]
struct Props {
    p: Para,
    r: Run,
    ls: Option<f32>,
    ol: Option<u8>,
    num: Option<(u32, u8)>,
}
macro_rules! over {
    ($d:expr, $s:expr, $($f:ident),*) => { $( if $s.$f.is_some() { $d.$f = $s.$f.clone(); } )* };
}
fn merge_run(d: &mut Run, s: &Run) {
    over!(d, s, b, i, u, s, va, font, size, color, hl, caps, sc, fx, sp, pos, kern, lig, ds, hide, uc, st, fc);
}
fn merge(d: &mut Props, s: &Props) {
    merge_run(&mut d.r, &s.r);
    if s.p.lh.is_some() || s.p.lp.is_some() || s.p.la.is_some() { (d.p.lh, d.p.lp, d.p.la) = (None, None, None) }
    over!(d.p, s.p, align, rtl, il, ir, fi, sb, sa, lh, lp, la, shade, bd, bds, bdw, bdc, bdp, kn, kl, wc, cs);
    if !s.p.tabs.is_empty() { d.p.tabs = s.p.tabs.clone(); }
    over!(d, s, ls, ol, num);
}

struct StyleDef {
    name: String,
    based: Option<String>,
    kind: String,
    own: Props,
    borders: Option<String>,
    next: Option<String>,
    look: Option<TStyle>,
}

struct R<'a> {
    z: Zip<'a>,
    defaults: Props,
    styles: HashMap<String, StyleDef>,
    default_style: String,
    /// The version of Word whose layout the file asks for.
    compat: f32,
    fonts: (String, String), // theme major, minor
    nums: HashMap<u32, HashMap<u8, Lvl>>,
    lists: BTreeMap<String, Vec<Level>>,
    tables: Vec<String>,
    toc_depth: Option<u64>,
    rel: HashMap<String, (String, String)>,
    objs: BTreeMap<String, Obj>,
    own_objs: BTreeMap<String, Obj>,
    /// The theme's colours by name, the package's content types, and a watermark met in a header.
    theme: HashMap<String, String>,
    types: HashMap<String, String>,
    mark: Option<String>,
    markpic: Option<Box<WmPic>>,
    controls: u32,
    sections: usize,
    /// Headers and footers of the section before, which the next one repeats unless it has its own.
    margins: Sec,
    by_target: HashMap<String, String>,
    note_kind: HashMap<String, String>,
    used: Vec<String>,
    open_cm: Vec<String>,
    lost: BTreeMap<&'static str, usize>,
    field: Vec<Field>,
    gen: Option<(String, usize)>,
}
#[derive(Default)]
struct Field {
    instr: String,
    result: bool,
    text: String,
    first: Option<Run>,
    kind: FieldKind,
}
#[derive(Default, PartialEq, Clone)]
enum FieldKind { #[default] Inline, Gen, Link(String) }

/// Format, text, left indent, first line, first number, marker font.
type Lvl = (String, String, f32, f32, u32, Option<String>, Option<String>);

pub struct Loaded {
    pub doc: Doc,
    pub lost: Vec<String>,
}

pub fn read(bytes: &[u8]) -> Result<Loaded, String> {
    if bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
        return Err("This file is password-protected or in the old .doc format. Save it as an unprotected .docx first.".into());
    }
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| "This isn't a .docx file, or it is damaged.".to_string())?;
    let document = part(&mut z, "word/document.xml").ok_or("This file has no Word document inside it.")?;
    let document = xml(&String::from_utf8_lossy(&document))?;
    let rel = rels(&mut z, "word", "document.xml");
    let target = |k: &str| rel.values().find(|r| r.0 == k).map(|r| resolve(&r.1));

    let mut fonts = (String::from("Calibri"), String::from("Calibri"));
    if let Some(t) = target("theme").and_then(|t| xml_part(&mut z, &t)) {
        for (tag, slot) in [("a:majorFont", 0), ("a:minorFont", 1)] {
            if let Some(f) = t.find(tag).and_then(|f| f.get("a:latin")).and_then(|l| l.at("typeface")).filter(|f| !f.is_empty()) {
                if slot == 0 { fonts.0 = f.into() } else { fonts.1 = f.into() }
            }
        }
    }
    let mut r = R {
        z, defaults: Props::default(), styles: HashMap::new(), default_style: "Normal".into(), compat: 12.0, fonts, nums: HashMap::new(), lists: BTreeMap::new(), tables: vec![], toc_depth: None,
        rel: rel.clone(), objs: BTreeMap::new(), own_objs: BTreeMap::new(), theme: HashMap::new(), types: HashMap::new(), mark: None, markpic: None, controls: 0, sections: 0, margins: Sec::default(), by_target: HashMap::new(), note_kind: HashMap::new(),
        used: vec!["Normal".into()], open_cm: vec![], lost: BTreeMap::new(), field: vec![], gen: None,
    };
    let mut d = Doc::default();
    if let Some(t) = xml_part(&mut r.z, "[Content_Types].xml") {
        r.types = t.els().filter_map(|e| Some((e.at("PartName").or(e.at("Extension"))?.to_string(), e.at("ContentType")?.to_string()))).collect();
    }
    if let Some(t) = target("theme").and_then(|t| xml_part(&mut r.z, &t)) {
        if let Some(c) = t.find("a:clrScheme") {
            r.theme = c.els().filter_map(|e| { let v = e.els().next()?; Some((e.name.strip_prefix("a:")?.to_string(), v.at("lastClr").or(v.at("val"))?.to_string())) }).collect();
        }
    }

    // Our own extras, if this file came from here.
    let mut own: Option<Value> = None;
    for i in 1..10 {
        if let Some(x) = xml_part(&mut r.z, &format!("customXml/item{i}.xml")) {
            if x.name == "foolscap" {
                own = serde_json::from_str(&x.text()).ok();
            }
        }
    }
    if let Some(v) = &own {
        r.own_objs = v.get("objs").and_then(|o| serde_json::from_value(o.clone()).ok()).unwrap_or_default();
    }

    if let Some(s) = target("styles").and_then(|t| xml_part(&mut r.z, &t)) {
        r.read_styles(&s);
        if let Some(l) = s.find("w:lang").and_then(|l| l.val()) {
            d.lang = l.into();
        }
    }
    if let Some(n) = target("numbering").and_then(|t| xml_part(&mut r.z, &t)) {
        r.read_numbering(&n);
    }

    unkept(&document, &mut r.lost);
    let names: Vec<String> = r.z.file_names().map(String::from).collect();
    for (p, what) in [("_xmlsignatures/", "digital signatures"), ("word/activeX/", "ActiveX controls"), ("docProps/custom.xml", "custom properties"), ("word/webextensions/", "add-ins")] {
        if names.iter().any(|n| n.starts_with(p)) { r.lose(what) }
    }

    if let Some(s) = target("settings").and_then(|t| xml_part(&mut r.z, &t)) {
        if let Some(v) = s.get("w:compat").and_then(|c| c.els().find(|e| e.at("w:name") == Some("compatibilityMode"))).and_then(|e| e.num("w:val")) { r.compat = v }
        d.addsp = s.get("w:compat").and_then(|c| c.flag("w:doNotUseHTMLParagraphAutoSpacing")) == Some(true);
    }
    if let Some(t) = target("fontTable").and_then(|t| xml_part(&mut r.z, &t)) { d.fonts = stored_fonts(&mut r.z, &t); }
    let body = document.get("w:body").ok_or("This Word document has no body.")?;
    r.blocks(body, &mut d.blocks);
    r.field.clear();
    r.gen = None;
    if d.blocks.is_empty() {
        d.blocks.push(Block::P(Para::default()));
    }

    if let Some(s) = body.get("w:sectPr") {
        let x = r.section(s, &rel);
        d.first = x.page.first;
        d.page = Page { first: false, ..x.page };
        (d.hdr, d.ftr, d.hdr1, d.ftr1, d.hdr2, d.ftr2) = (x.hdr, x.ftr, x.hdr1, x.ftr1, x.hdr2, x.ftr2);
    }
    if let Some(c) = document.get("w:background") {
        d.page.color = color(c.at("w:color"));
    }
    if let Some(s) = target("settings").and_then(|t| xml_part(&mut r.z, &t)) {
        d.track = s.flag("w:trackRevisions").unwrap_or(false);
        d.page.hyphen = s.flag("w:autoHyphenation").unwrap_or(false);
        if let Some(p) = s.get("w:documentProtection").filter(|p| matches!(p.at("w:enforcement"), Some("1" | "true"))) {
            let edit = p.at("w:edit").unwrap_or("none");
            d.readonly = matches!(edit, "readOnly" | "comments" | "forms");
            let at = |a: &str, b: &str| p.at(a).or(p.at(b));
            d.guard = serde_json::json!({ "edit": edit, "salt": at("w:salt", "w:saltValue"), "hash": at("w:hash", "w:hashValue"), "spins": at("w:cryptSpinCount", "w:spinCount").and_then(|v| v.parse::<u32>().ok()) });
        }
        d.page.mirror = s.flag("w:mirrorMargins").unwrap_or(false);
        if s.flag("w:evenAndOddHeaders") == Some(true) {
            d.even = true;
        }
    }

    // Notes
    for kind in ["footnote", "endnote"] {
        let Some(t) = target(&format!("{kind}s")) else { continue };
        r.rel = rels(&mut r.z, "word", t.rsplit('/').next().unwrap_or(""));
        if let Some(x) = xml_part(&mut r.z, &t) {
            for n in x.els() {
                let id = format!("{}{}", &kind[..1], n.at("w:id").unwrap_or(""));
                if !r.note_kind.contains_key(&id) {
                    continue;
                }
                let mut b = vec![];
                r.blocks(n, &mut b);
                let mut runs = vec![];
                for b in b {
                    if let Block::P(p) = b {
                        if !runs.is_empty() {
                            runs.push(Run { br: Some("line".into()), ..Default::default() });
                        }
                        runs.extend(p.runs);
                    }
                }
                if let Some(f) = runs.first_mut() {
                    f.t = f.t.trim_start().into();
                }
                runs.retain(|r| *r != Run::default());
                d.notes.insert(id, Note { kind: kind.into(), runs });
            }
        }
    }
    // Comments
    if let Some(x) = target("comments").and_then(|t| xml_part(&mut r.z, &t)) {
        for c in x.els() {
            let mut t = vec![];
            fn paras(e: &El, o: &mut Vec<String>) {
                for k in e.els() {
                    if k.name == "w:p" { o.push(all_text(k)) } else { paras(k, o) }
                }
            }
            paras(c, &mut t);
            d.comments.push(Comment { id: c.at("w:id").unwrap_or("").into(), a: c.at("w:author").unwrap_or("").into(), d: c.at("w:date").unwrap_or("").into(), t: t.join("\n"), ..Default::default() });
        }
    }
    if let Some(c) = xml_part(&mut r.z, "docProps/core.xml") {
        let g = |n: &str| c.get(n).map(|e| e.text()).unwrap_or_default();
        d.meta = Meta { title: g("dc:title"), author: g("dc:creator"), subject: g("dc:subject"), keywords: g("cp:keywords"), label: String::new() };
    }
    if let Some(mut v) = own {
        d.extra = v["extra"].take();
        d.meta.label = v["label"].as_str().unwrap_or("").into();
        d.page.watermark = v["watermark"].as_str().map(Into::into);
        // The full comment threads, matched by position.
        if let Ok(cs) = serde_json::from_value::<Vec<Comment>>(v["comments"].take()) {
            for (c, o) in d.comments.iter_mut().zip(cs) {
                if c.a == o.a && c.t.starts_with(&o.t) {
                    let id = std::mem::take(&mut c.id);
                    *c = Comment { id, ..o };
                }
            }
        }
    } else if let Some(n) = r.toc_depth {
        d.extra = serde_json::json!({ "tocDepth": n });
    }
    if d.page.watermark.is_none() { d.page.watermark = r.mark.take(); }
    d.page.wmpic = r.markpic.take();
    if !d.even { d.hdr2.clear(); d.ftr2.clear(); }
    if part(&mut r.z, "word/vbaProject.bin").is_some() {
        r.lost.insert("macro project", 1);
    }

    d.lists = std::mem::take(&mut r.lists);
    for id in std::mem::take(&mut r.tables) {
        // A style's look can come from the one it is based on.
        let (mut look, mut at) = (TStyle::default(), Some(id.clone()));
        for _ in 0..10 {
            let Some(s) = at.and_then(|a| r.styles.get(&a)) else { break };
            if let Some(l) = &s.look {
                if look.hf.is_none() { look.hf = l.hf.clone() }
                if look.hc.is_none() { look.hc = l.hc.clone() }
                if look.bf.is_none() { look.bf = l.bf.clone() }
                if look.tf.is_none() { look.tf = l.tf.clone() }
                if look.tc.is_none() { look.tc = l.tc.clone() }
                if look.color.is_none() { look.color = l.color.clone() }
                if look.border.is_none() { look.border = l.border.clone() }
                look.hb |= l.hb; look.tb |= l.tb; look.fb |= l.fb;
            }
            at = s.based.clone();
        }
        look.name = r.styles.get(&id).map(|s| s.name.clone()).unwrap_or(id.clone());
        look.id = id;
        d.tstyles.push(look);
    }
    for id in ["Heading1", "Heading2", "Heading3", "Title", "Subtitle", "Quote"] {
        if r.styles.contains_key(id) && !r.used.iter().any(|u| u == id) {
            r.used.push(id.into());
        }
    }
    let used = std::mem::take(&mut r.used);
    for id in used {
        let raw = if id == "Normal" { r.default_style.clone() } else { id.clone() };
        if r.styles.get(&raw).is_some_and(|s| s.kind == "character") {
            let f = r.resolve_style(&raw);
            d.styles.push(Style { name: r.styles[&raw].name.clone(), id, ch: true, font: f.r.font, size: f.r.size, b: f.r.b, i: f.r.i, color: f.r.color, caps: f.r.caps, ls: f.r.sp, u: f.r.u, hl: f.r.hl, ..Default::default() });
            continue;
        }
        let (based, next) = r.styles.get(&raw).map(|s| (s.based.clone(), s.next.clone())).unwrap_or_default();
        let tidy = |x: Option<String>| x.map(|b| if b == r.default_style { "Normal".to_string() } else { b }).filter(|b| b != "Normal" && *b != id);
        let mut f = r.defaults.clone();
        merge(&mut f, &r.resolve_style(&raw));
        d.styles.push(Style {
            name: r.styles.get(&raw).map(|s| s.name.clone()).unwrap_or(id.clone()),
            id: id.clone(), font: f.r.font, size: f.r.size.or(Some(10.0)), b: f.r.b, i: f.r.i, color: f.r.color, caps: f.r.caps, ls: f.ls,
            align: f.p.align, il: f.p.il, ir: f.p.ir, fi: f.p.fi, sb: f.p.sb.or(Some(0.0)), sa: f.p.sa.or(Some(0.0)),
            lh: f.p.lh.or(Some(1.0)), shade: f.p.shade, bd: f.p.bd, ol: f.ol.filter(|o| *o < 9), kn: f.p.kn.filter(|k| *k != f.ol.is_some_and(|o| o < 9)), based: tidy(based), next: next.map(|n| if n == r.default_style { "Normal".into() } else { n }).filter(|n| !(n == "Normal" && (f.ol.is_some() || raw == "Title" || raw == "Subtitle"))), ..Default::default()
        });
    }
    d.objs = std::mem::take(&mut r.objs);
    let lost = r.lost.iter().map(|(k, n)| if *n == 1 { k.to_string() } else { format!("{k} ({n})") }).collect();
    Ok(Loaded { doc: d, lost })
}

fn resolve(t: &str) -> String {
    if let Some(a) = t.strip_prefix('/') { a.into() } else if let Some(u) = t.strip_prefix("../") { u.into() } else { format!("word/{t}") }
}
fn all_text(e: &El) -> String {
    let mut s = String::new();
    for k in e.els() {
        match k.name.as_str() {
            "w:t" => s += &k.text(),
            "w:tab" => s.push('\t'),
            _ => s += &all_text(k),
        }
    }
    s
}
fn pbdr(e: &El) -> Option<String> {
    let mut s = String::new();
    for (n, c) in [("w:top", 't'), ("w:left", 'l'), ("w:bottom", 'b'), ("w:right", 'r')] {
        if e.flag(n) == Some(true) && e.get(n).and_then(|b| b.val()) != Some("nil") {
            s.push(c);
        }
    }
    Some(s)
}

/// What a document holds that this program would drop on saving, so the person can be told first.
fn unkept(e: &El, lost: &mut std::collections::BTreeMap<&'static str, usize>) {
    for k in e.els() {
        let what = match k.name.as_str() {
            // Kept whole, whatever is inside.
            "w:drawing" | "w:pict" | "w:object" | "mc:AlternateContent" => continue,
            "w:ruby" => "reading guides over letters",
            "w:permStart" => "editing permissions",
            "w:altChunk" => "a whole file placed inside this one",
            "w:subDoc" => "linked subdocuments",
            "w:framePr" if k.at("w:dropCap").is_none_or(|d| d == "none") => "text frames",
            "w:em" if k.val() != Some("none") => "emphasis marks",
            "w:fitText" => "text squeezed to a width",
            "w:eastAsianLayout" => "East Asian text layout",
            "w:emboss" | "w:imprint" => "embossed or engraved text",
            "w:bdr" if !matches!(k.val(), Some("nil" | "none") | None) => "borders around words",
            "w:cellIns" | "w:cellDel" | "w:tblPrChange" | "w:trPrChange" | "w:tcPrChange" => "tracked changes to tables",
            "w:sectPrChange" => "tracked changes to page setup",
            "w:tblpPr" => "text flowing around tables",
            "w:bidiVisual" => "right-to-left tables",
            "w:ffData" => "old-style form fields",
            "w:dataBinding" => "links between form fields and stored data",
            "w15:repeatingSection" => "repeating form sections",
            _ => { unkept(k, lost); continue }
        };
        *lost.entry(what).or_insert(0) += 1;
        unkept(k, lost);
    }
}
impl R<'_> {
    fn lose(&mut self, what: &'static str) {
        *self.lost.entry(what).or_insert(0) += 1;
    }

    fn run_props(&self, e: &El) -> Run {
        let mut r = Run { b: e.flag("w:b"), i: e.flag("w:i"), s: e.flag("w:strike"), ds: e.flag("w:dstrike"), hide: e.flag("w:vanish"), caps: e.flag("w:caps"), sc: e.flag("w:smallCaps"), ..Default::default() };
        if let Some(f) = e.get("w:rFonts") {
            let rtl = e.flag("w:rtl") == Some(true);
            let theme = |a: &str| f.at(a).map(|t| if t.starts_with("major") { self.fonts.0.clone() } else { self.fonts.1.clone() });
            r.font = if rtl { f.at("w:cs").map(Into::into) } else { None }
                .or(theme("w:asciiTheme")).or(f.at("w:ascii").map(Into::into)).or(f.at("w:hAnsi").map(Into::into));
        }
        let rtl = e.flag("w:rtl") == Some(true);
        r.size = (if rtl { e.get("w:szCs") } else { None }).or(e.get("w:sz")).and_then(|s| s.num("w:val")).map(|v| v / 2.0);
        r.color = color(e.get("w:color").and_then(|c| c.val()));
        r.u = e.get("w:u").and_then(|u| u.val()).map(|u| match u {
            "none" => "none", "double" => "double", "wave" | "wavyHeavy" | "wavyDouble" => "wavy", "single" | "words" | "thick" => "solid",
            u if u.starts_with("dott") => "dotted", _ => "dashed",
        }.into());
        r.hl = e.get("w:highlight").and_then(|h| highlight(h.val()?)).map(Into::into)
            .or(color(e.get("w:shd").and_then(|s| s.at("w:fill"))));
        r.uc = e.get("w:u").and_then(|u| color(u.at("w:color")));
        r.sp = e.get("w:spacing").and_then(|s| s.num("w:val")).map(pt);
        r.pos = e.get("w:position").and_then(|s| s.num("w:val")).map(|v| v / 2.0).filter(|v| *v != 0.0);
        r.kern = e.get("w:kern").and_then(|s| s.num("w:val")).map(|v| v / 2.0);
        r.lig = e.get("w14:ligatures").and_then(|l| l.at("w14:val")).map(|v| match v { "none" => "none", "all" => "all", _ => "standard" }.into());
        if e.get("w14:glow").is_some() { r.fx = Some("glow".into()) }
        if e.get("w14:reflection").is_some() { r.fx = Some("reflection".into()) }
        if e.get("w14:textFill").is_some_and(|f| f.get("w14:gradFill").is_some()) { r.fx = Some("gradient".into()) }
        r.va = e.get("w:vertAlign").and_then(|v| match v.val() { Some("subscript") => Some("sub".into()), Some("superscript") => Some("sup".into()), _ => None });
        if e.flag("w:outline") == Some(true) { r.fx = Some("outline".into()) }
        if e.flag("w:shadow") == Some(true) { r.fx = Some("shadow".into()) }
        if let Some(c) = e.get("w:rPrChange") { r.fc = Some(serde_json::json!({ "a": c.at("w:author").unwrap_or(""), "d": c.at("w:date").unwrap_or(""), "was": c.get("w:rPr").map(|p| self.run_props(p)).unwrap_or_default() })); }
        r
    }

    fn para_props(&self, e: &El) -> Props {
        let mut o = Props::default();
        let p = &mut o.p;
        p.rtl = e.flag("w:bidi");
        p.align = e.get("w:jc").and_then(|j| j.val()).map(|j| match j {
            "both" | "distribute" => "justify", "center" => "center", "right" | "end" => "right", _ => "left",
        }.to_string());
        if let Some(i) = e.get("w:ind") {
            p.il = i.num("w:left").or(i.num("w:start")).map(pt);
            p.ir = i.num("w:right").or(i.num("w:end")).map(pt);
            p.fi = i.num("w:hanging").map(|h| -pt(h)).or(i.num("w:firstLine").map(pt));
        }
        if let Some(s) = e.get("w:spacing") {
            let auto = |a: &str| matches!(s.at(a), Some("1" | "true"));
            p.sb = if auto("w:beforeAutospacing") { Some(14.0) } else { s.num("w:before").map(pt) };
            p.sa = if auto("w:afterAutospacing") { Some(14.0) } else { s.num("w:after").map(pt) };
            if let Some(l) = s.num("w:line") {
                match s.at("w:lineRule") {
                    Some("exact") => p.lp = Some(pt(l)),
                    Some("atLeast") => p.la = Some(pt(l)),
                    _ => p.lh = Some((l / 240.0 * 10000.0).round() / 10000.0),
                }
            }
        }
        p.shade = color(e.get("w:shd").and_then(|s| s.at("w:fill")));
        p.bd = e.get("w:pBdr").and_then(pbdr).filter(|b| !b.is_empty());
        if let Some(b) = e.get("w:pBdr").and_then(|b| b.els().find(|x| x.val().is_some_and(|v| v != "nil" && v != "none"))) {
            let g = edge(b);
            p.bds = g.s.filter(|s| s != "single");
            p.bdw = g.w.filter(|w| (*w - 0.75).abs() > 0.01);
            p.bdc = g.c;
            let gap = |k: &str| e.get("w:pBdr").and_then(|b| b.get(k)).map_or(0.0, |s| s.num("w:space").unwrap_or(0.0));
            let g = [gap("w:top"), gap("w:left"), gap("w:bottom"), gap("w:right")];
            // The usual distances go without saying.
            let on = p.bd.clone().unwrap_or_default();
            let usual = [('t', 1.0), ('l', 4.0), ('b', 1.0), ('r', 4.0)].iter().zip(g).all(|(&(s, u), v)| !on.contains(s) || (v - u as f32).abs() < 0.01);
            p.bdp = if usual { None } else { Some(g) };
        }
        p.kn = e.flag("w:keepNext");
        p.kl = e.flag("w:keepLines");
        p.wc = e.flag("w:widowControl");
        p.cs = e.flag("w:contextualSpacing");
        p.nl = e.flag("w:suppressLineNumbers") == Some(true);
        p.nh = e.flag("w:suppressAutoHyphens") == Some(true);
        if let Some(t) = e.get("w:tabs") {
            p.tabs = t.els().filter(|t| !matches!(t.val(), Some("clear" | "num"))).map(|t| Tab {
                p: pt(t.num("w:pos").unwrap_or(0.0)),
                a: t.val().map(|v| match v { "end" => "right", "start" => "left", v => v }).filter(|v| *v != "left").map(Into::into),
                l: match t.at("w:leader") { Some("dot" | "middleDot") => Some("dot".into()), Some("hyphen") => Some("dash".into()), Some("underscore" | "heavy") => Some("line".into()), _ => None },
            }).collect();
        }
        p.pb = e.flag("w:pageBreakBefore") == Some(true);
        o.ol = e.get("w:outlineLvl").and_then(|v| v.val()?.parse().ok());
        o.num = e.get("w:numPr").map(|n| {
            let g = |t: &str| n.get(t).and_then(|v| v.val()?.parse::<u32>().ok());
            (g("w:numId").unwrap_or(0), g("w:ilvl").unwrap_or(0).min(8) as u8)
        });
        o
    }

    fn read_styles(&mut self, s: &El) {
        if let Some(dd) = s.get("w:docDefaults") {
            if let Some(p) = dd.find("w:pPr") { self.defaults = self.para_props(p); }
            if let Some(r) = dd.find("w:rPr") { self.defaults.r = self.run_props(r); }
        }
        for e in s.els().filter(|e| e.name == "w:style") {
            let id = e.at("w:styleId").unwrap_or("").to_string();
            let kind = e.at("w:type").unwrap_or("paragraph").to_string();
            let mut own = e.get("w:pPr").map(|p| self.para_props(p)).unwrap_or_default();
            if let Some(r) = e.get("w:rPr") {
                own.r = self.run_props(r);
                own.ls = r.get("w:spacing").and_then(|s| s.num("w:val")).map(pt);
            }
            if kind == "paragraph" && matches!(e.at("w:default"), Some("1" | "true")) {
                self.default_style = id.clone();
            }
            let tb = e.get("w:tblPr").and_then(|t| t.get("w:tblBorders"));
            let borders = tb.map(table_border);
            let look = (kind == "table").then(|| {
                let mut l = TStyle { border: borders.clone(), color: color(tb.and_then(|b| b.els().find_map(|x| x.at("w:color")))), ..Default::default() };
                for c in e.els().filter(|c| c.name == "w:tblStylePr") {
                    let fill = c.get("w:tcPr").and_then(|t| t.get("w:shd")).and_then(|s| color(s.at("w:fill")));
                    let ink = c.get("w:rPr").and_then(|t| t.get("w:color")).and_then(|s| color(s.val()));
                    let bold = c.get("w:rPr").and_then(|t| t.flag("w:b")) == Some(true);
                    match c.at("w:type") {
                        Some("firstRow") => (l.hf, l.hc, l.hb) = (fill, ink, bold),
                        Some("lastRow") => (l.tf, l.tc, l.tb) = (fill, ink, bold),
                        Some("firstCol") => l.fb = bold,
                        Some("band1Horz") => l.bf = fill,
                        _ => {}
                    }
                }
                l
            });
            self.styles.insert(id, StyleDef {
                name: e.get("w:name").and_then(|n| n.val()).unwrap_or("").into(),
                based: e.get("w:basedOn").and_then(|b| b.val()).map(Into::into), kind, own, borders, look,
                next: e.get("w:next").and_then(|b| b.val()).map(Into::into),
            });
        }
    }

    fn resolve_style(&self, id: &str) -> Props {
        let (mut chain, mut at) = (vec![], Some(id.to_string()));
        while let Some(s) = at.and_then(|i| self.styles.get(&i)) {
            chain.push(&s.own);
            if chain.len() > 20 { break }
            at = s.based.clone();
        }
        let mut o = Props::default();
        for p in chain.iter().rev() {
            merge(&mut o, p);
        }
        o
    }

    fn read_numbering(&mut self, n: &El) {
        let rel = rels(&mut self.z, "word", "numbering.xml");
        let mut pics: HashMap<String, String> = HashMap::new();
        for p in n.els().filter(|e| e.name == "w:numPicBullet") {
            let Some(t) = p.find("v:imagedata").and_then(|i| i.at("r:id")).and_then(|i| rel.get(i)).map(|r| resolve(&r.1)) else { continue };
            let mime = match t.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() { "png" => "image/png", "gif" => "image/gif", "jpg" | "jpeg" => "image/jpeg", "bmp" => "image/bmp", _ => continue };
            if let Some(b) = part(&mut self.z, &t) { pics.insert(p.at("w:numPicBulletId").unwrap_or("").into(), format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(b))); }
        }
        let mut abs: HashMap<String, HashMap<u8, Lvl>> = HashMap::new();
        for a in n.els().filter(|e| e.name == "w:abstractNum") {
            let mut m = HashMap::new();
            for l in a.els().filter(|e| e.name == "w:lvl") {
                let g = |t: &str| l.get(t).and_then(|v| v.val()).unwrap_or("").to_string();
                let ind = l.get("w:pPr").map(|p| self.para_props(p).p).unwrap_or_default();
                m.insert(l.at("w:ilvl").and_then(|v| v.parse().ok()).unwrap_or(0), (g("w:numFmt"), g("w:lvlText"), ind.il.unwrap_or(36.0), ind.fi.unwrap_or(-18.0),
                    g("w:start").parse().unwrap_or(1), l.get("w:rPr").and_then(|r| r.get("w:rFonts")).and_then(|f| f.at("w:ascii")).map(Into::into), pics.get(&g("w:lvlPicBulletId")).cloned()));
            }
            abs.insert(a.at("w:abstractNumId").unwrap_or("").into(), m);
        }
        for e in n.els().filter(|e| e.name == "w:num") {
            if let (Some(id), Some(m)) = (e.at("w:numId").and_then(|v| v.parse().ok()), e.get("w:abstractNumId").and_then(|a| abs.get(a.val()?))) {
                let mut m = m.clone();
                for o in e.els().filter(|o| o.name == "w:lvlOverride") {
                    let at = o.at("w:ilvl").and_then(|v| v.parse().ok()).unwrap_or(0u8);
                    if let (Some(l), Some(s)) = (m.get_mut(&at), o.get("w:startOverride").and_then(|s| s.val()?.parse().ok())) { l.4 = s }
                }
                self.nums.insert(id, m);
            }
        }
    }

    fn control(&mut self, e: &El) -> Value {
        let none = El::default();
        let p = e.get("w:sdtPr").unwrap_or(&none);
        self.controls += 1;
        let find = |n: &str| p.get(n);
        let list = find("w:dropDownList").or(find("w:comboBox"));
        let t = if find("w14:checkbox").is_some() { "check" } else if find("w:dropDownList").is_some() { "drop" } else if find("w:comboBox").is_some() { "combo" } else if find("w:date").is_some() { "date" } else if find("w:text").is_some() { "text" } else if find("w:picture").is_some() { "picture" } else if find("w:docPartObj").is_some() { "part" } else { "rich" };
        let items: Vec<&str> = list.into_iter().flat_map(|l| l.els()).filter_map(|i| i.at("w:displayText").or(i.at("w:value"))).filter(|i| !i.is_empty()).collect();
        let mut raw = String::new();
        p.src(&mut raw);
        let v = |n: &str| find(n).and_then(|e| e.val()).unwrap_or("");
        serde_json::json!({ "i": self.controls, "t": t, "title": v("w:alias"), "tag": v("w:tag"), "items": items, "raw": raw, "ph": find("w:showingPlcHdr").is_some(),
            "on": find("w14:checkbox").and_then(|c| c.get("w14:checked")).is_some_and(|c| matches!(c.at("w14:val"), Some("1" | "true"))), "fmt": find("w:date").and_then(|d| d.get("w:dateFormat")).and_then(|f| f.val()) })
    }
    fn blocks(&mut self, e: &El, out: &mut Vec<Block>) {
        for k in e.els() {
            match k.name.as_str() {
                "w:p" => self.para(k, out),
                "w:tbl" => {
                    let t = self.table(k, e.name != "w:tc");
                    out.push(Block::Table(t));
                }
                "w:sdt" => {
                    if let Some(c) = k.get("w:sdtContent") {
                        let (at, v) = (out.len(), self.control(k));
                        self.blocks(c, out);
                        for b in &mut out[at..] { match b { Block::P(p) => { p.ctl.get_or_insert_with(|| v.clone()); } Block::Table(t) => { t.ctl.get_or_insert_with(|| v.clone()); } } }
                    }
                }
                "w:ins" | "w:smartTag" | "w:customXml" => self.blocks(k, out),
                _ => {}
            }
        }
    }

    fn para(&mut self, e: &El, out: &mut Vec<Block>) {
        let empty = El::default();
        let ppr = e.get("w:pPr").unwrap_or(&empty);
        let direct = self.para_props(ppr);
        let raw = ppr.get("w:pStyle").and_then(|s| s.val()).unwrap_or("").to_string();
        let sid = if raw.is_empty() || raw == self.default_style || !self.styles.contains_key(&raw) { "Normal".to_string() } else { raw };
        let st = self.resolve_style(if sid == "Normal" { &self.default_style } else { &sid });
        if !self.used.contains(&sid) {
            self.used.push(sid.clone());
        }
        let mut p = direct.p.clone();
        if sid != "Normal" {
            p.style = Some(sid);
        }
        if let Some((id, lvl)) = direct.num.or(st.num).filter(|n| n.0 != 0) {
            if let Some((f, t, il, fi, ..)) = self.nums.get(&id).and_then(|m| m.get(&lvl)).cloned() {
                let kind = list_kind(&f, &t, lvl);
                p.list = Some(kind.into());
                // Remember a list that counts or looks different from the built-in kind.
                if !self.lists.contains_key(&id.to_string()) {
                    let m = &self.nums[&id];
                    let symbol = |t: &str| t.chars().any(|c| ('\u{f000}'..='\u{f0ff}').contains(&c));
                    let odd = m.iter().any(|(i, l)| { if l.6.is_some() { return true } let (a, b) = crate::docx_write::level(kind, *i as usize); l.4 != 1 || (*i == lvl && (a != l.0 || b != l.1) && !symbol(&l.1) && !(l.0 == "bullet" && l.1 == "o")) });
                    if odd {
                        let v = (0..9u8).map(|i| m.get(&i).map(|l| Level { f: l.0.clone(), t: if symbol(&l.1) { crate::docx_write::level("bullet", i as usize).1 } else { l.1.clone() }, s: (l.4 != 1).then_some(l.4), font: l.5.clone().filter(|_| !symbol(&l.1) && l.0 == "bullet"), pic: l.6.clone() }).unwrap_or_default()).collect();
                        self.lists.insert(id.to_string(), v);
                    }
                }
                p.lvl = lvl;
                p.lid = Some(id);
                let (il, fi) = (p.il.unwrap_or(il), p.fi.unwrap_or(fi));
                let (dl, df) = (36.0 + 36.0 * lvl as f32, -18.0);
                p.il = ((il - dl).abs() > 0.5).then_some(il);
                p.fi = ((fi - df).abs() > 0.5 && p.list.as_deref() != Some("multi")).then_some(fi);
            }
        }
        if p.rtl.or(st.p.rtl).or(self.defaults.p.rtl) == Some(true) {
            p.align = Some(match p.align.as_deref() { Some("left") | None => "right", Some("right") => "left", Some(a) => a }.into());
        }
        // An equation on a line of its own says itself where it stands; Word centres it if it doesn't.
        if let Some(m) = e.get("m:oMathPara").filter(|_| p.align.is_none()) {
            p.align = match m.find("m:jc").and_then(|j| j.at("m:val")) { Some("left") => None, Some("right") => Some("right".into()), _ => Some("center".into()) };
        }
        if let Some(c) = ppr.get("w:pPrChange") {
            let old = c.get("w:pPr").unwrap_or(&empty);
            let mut was = self.para_props(old).p;
            was.style = old.get("w:pStyle").and_then(|s| s.val()).filter(|s| *s != self.default_style).map(Into::into);
            p.pc = Some(serde_json::json!({ "a": c.at("w:author").unwrap_or(""), "d": c.at("w:date").unwrap_or(""), "was": was }));
        }
        if let Some(s) = ppr.get("w:sectPr") {
            let rel = self.rel.clone();
            p.sec = Some(Box::new(self.section(s, &rel)));
        }
        let gen_start = self.gen.as_ref().map(|g| g.0.clone());
        let mut runs = vec![];
        self.inline(e, &Run::default(), &mut runs);
        p.gen = gen_start.or(self.gen.as_ref().map(|g| g.0.clone())).or_else(|| runs.iter().find_map(|r| r.f.as_ref()?.strip_prefix("\u{1}").map(String::from)));
        if p.gen.is_some() { p.tabs.clear(); }
        runs.retain(|r| !r.f.as_deref().unwrap_or("").starts_with('\u{1}'));

        // A drop cap comes back together with the paragraph it belongs to.
        if let Some(f) = ppr.get("w:framePr").filter(|f| f.at("w:dropCap").is_some_and(|d| d != "none")) {
            let t: String = runs.iter().map(|r| r.t.as_str()).collect();
            out.push(Block::P(Para { drop: Some(f.at("w:lines").and_then(|l| l.parse().ok()).unwrap_or(3)), gen: Some("\u{1}drop".into()), runs: vec![Run { t, ..Default::default() }], ..Default::default() }));
            return;
        }
        if let Some(Block::P(d)) = out.last() {
            if d.gen.as_deref() == Some("\u{1}drop") {
                let (t, n) = (d.runs[0].t.clone(), d.drop);
                out.pop();
                p.drop = n;
                match runs.first_mut() {
                    Some(r) if r.f.is_none() && r.obj.is_none() => r.t.insert_str(0, &t),
                    _ => runs.insert(0, Run { t, ..Default::default() }),
                }
            }
        }
        p.runs = join(runs);
        out.push(Block::P(p));
    }

    fn emit(&mut self, r: Run, out: &mut Vec<Run>) {
        if let Some(f) = self.field.iter_mut().rev().find(|f| f.kind == FieldKind::Inline) {
            if f.result {
                f.text += &r.t;
                if f.first.is_none() { f.first = Some(r) }
            }
            return;
        }
        let mut r = r;
        if let Some(FieldKind::Link(h)) = self.field.iter().rev().map(|f| f.kind.clone()).find(|k| matches!(k, FieldKind::Link(_))) {
            r.href = Some(h);
        }
        out.push(r);
    }

    fn classify(&mut self, instr: &str) -> FieldKind {
        let i = instr.trim();
        let word = i.split_whitespace().next().unwrap_or("").to_uppercase();
        let gen = match word.as_str() {
            "TOC" if i.contains("\\c") => Some(match i.split("\\c").nth(1).and_then(|r| r.split('"').nth(1)) { Some(l) if l != "Figure" => format!("tof:{l}"), _ => "tof".to_string() }),
            "TOC" => {
                self.toc_depth = i.split("\\o").nth(1).and_then(|r| r.split('"').nth(1)).and_then(|r| r.rsplit('-').next()?.trim().parse().ok());
                Some("toc".into())
            }
            "INDEX" => Some("index".into()),
            "TOA" => Some("toa".into()),
            "BIBLIOGRAPHY" => Some("bib".into()),
            "ADDIN" => i.strip_prefix(OWN).and_then(|r| r.strip_prefix("GEN ")).map(|g| g.trim().into()),
            _ => None,
        };
        if let Some(g) = gen {
            self.gen = Some((g, self.field.len()));
            return FieldKind::Gen;
        }
        if word == "HYPERLINK" {
            let mut q = i.split('"');
            let head = q.next().unwrap_or("");
            let h = q.next().unwrap_or("").to_string();
            return FieldKind::Link(if head.contains("\\l") { format!("#{h}") } else { h });
        }
        FieldKind::Inline
    }

    fn inline(&mut self, e: &El, ctx: &Run, out: &mut Vec<Run>) {
        for k in e.els() {
            match k.name.as_str() {
                "w:r" => self.run(k, ctx, out),
                "w:hyperlink" => {
                    let mut c = ctx.clone();
                    c.href = k.at("r:id").and_then(|i| self.rel.get(i)).map(|r| r.1.clone()).or(k.at("w:anchor").map(|a| format!("#{a}")));
                    self.inline(k, &c, out);
                }
                "w:ins" | "w:moveTo" | "w:del" | "w:moveFrom" => {
                    let m = Some(Mark { a: k.at("w:author").unwrap_or("").into(), d: k.at("w:date").unwrap_or("").into(), mv: k.name.starts_with("w:move").then(|| "m".into()) });
                    let mut c = ctx.clone();
                    if matches!(k.name.as_str(), "w:ins" | "w:moveTo") { c.ins = m } else { c.del = m }
                    self.inline(k, &c, out);
                }
                "w:commentRangeStart" => self.open_cm.extend(k.at("w:id").map(String::from)),
                "w:commentRangeEnd" => {
                    let id = k.at("w:id").unwrap_or("").to_string();
                    self.open_cm.retain(|c| *c != id);
                }
                "w:bookmarkStart" => {
                    if let Some(n) = k.at("w:name").filter(|n| !n.starts_with("_GoBack") && !n.starts_with("_Toc") && !n.starts_with("_Hlk")) {
                        out.push(Run { bm: Some(n.into()), ..Default::default() });
                    }
                }
                "w:fldSimple" => {
                    let i = k.at("w:instr").unwrap_or("").trim().to_string();
                    let mut inner = vec![];
                    self.inline(k, ctx, &mut inner);
                    let t: String = inner.iter().map(|r| r.t.as_str()).collect();
                    let mut r = inner.into_iter().next().unwrap_or(ctx.clone());
                    r.t = t;
                    r.f = Some(i);
                    self.emit(r, out);
                }
                "m:oMath" => {
                    // An equation has one size and colour here: those of its letters outside any fraction.
                    let look = k.get("m:r").or(k.find("m:ctrlPr")).or(k.find("m:r")).and_then(|r| r.get("w:rPr")).map(|p| self.run_props(p)).unwrap_or_default();
                    let r = Run { math: Some(from_omml(k).trim().into()), size: look.size.or(ctx.size), color: look.color.or(ctx.color.clone()), b: all_bold(k).then_some(true), ins: ctx.ins.clone(), del: ctx.del.clone(), ..Default::default() };
                    self.emit(r, out);
                }
                "w:sdt" => if let Some(c) = k.get("w:sdtContent") {
                    let mut n = ctx.clone();
                    n.cc = Some(self.control(k));
                    self.inline(c, &n, out);
                },
                "w:smartTag" | "w:customXml" | "m:oMathPara" | "w:dir" | "w:bdo" => self.inline(k, ctx, out),
                _ => {}
            }
        }
    }

    fn run(&mut self, e: &El, ctx: &Run, out: &mut Vec<Run>) {
        let mut base = Run { href: ctx.href.clone(), ins: ctx.ins.clone(), del: ctx.del.clone(), cc: ctx.cc.clone(), cm: self.open_cm.clone(), ..Default::default() };
        if let Some(pr) = e.get("w:rPr") {
            if let Some(s) = pr.get("w:rStyle").and_then(|s| s.val()) {
                if !["Hyperlink", "NoteReference", "FootnoteReference", "EndnoteReference"].contains(&s) && self.styles.get(s).is_some_and(|d| d.kind == "character") {
                    base.st = Some(s.into());
                    if !self.used.iter().any(|u| u == s) { self.used.push(s.into()); }
                }
            }
            let own = self.run_props(pr);
            merge_run(&mut base, &own);
        }
        // Word underlines a link only when its style says so.
        if base.href.is_some() && base.u.is_none() && base.st.is_none() && e.get("w:rPr").and_then(|p| p.get("w:rStyle")).is_none() { base.u = Some("none".into()) }
        self.run_kids(e, &base, out);
    }

    fn run_kids(&mut self, e: &El, base: &Run, out: &mut Vec<Run>) {
        for k in e.els() {
            let with = |f: &dyn Fn(&mut Run)| {
                let mut r = base.clone();
                f(&mut r);
                r
            };
            match k.name.as_str() {
                "w:t" | "w:delText" => {
                    let t = k.text();
                    self.emit(with(&|r| r.t = t.clone()), out);
                }
                "w:tab" | "w:ptab" => self.emit(with(&|r| r.t = "\t".into()), out),
                "w:noBreakHyphen" => self.emit(with(&|r| r.t = "\u{2011}".into()), out),
                "w:softHyphen" => self.emit(with(&|r| r.t = "\u{ad}".into()), out),
                "w:sym" => {
                    let c = k.at("w:char").and_then(|c| u32::from_str_radix(c, 16).ok()).and_then(char::from_u32).unwrap_or('□');
                    let f = k.at("w:font").map(String::from);
                    self.emit(with(&|r| { r.t = c.to_string(); r.font = f.clone(); }), out);
                }
                "w:br" | "w:cr" => {
                    let t = match k.at("w:type") { Some(t @ ("page" | "column")) => t, _ => "line" }.to_string();
                    self.emit(with(&|r| r.br = Some(t.clone())), out);
                }
                "w:footnoteReference" | "w:endnoteReference" => {
                    let kind = if k.name.contains("foot") { "footnote" } else { "endnote" };
                    let id = format!("{}{}", &kind[..1], k.at("w:id").unwrap_or(""));
                    self.note_kind.insert(id.clone(), kind.into());
                    self.emit(with(&|r| { r.note = Some(id.clone()); r.va = None; }), out);
                }
                "w:drawing" => self.drawing(k, "", base, out),
                "w:object" | "w:pict" => self.vml(k, base, out),
                "mc:AlternateContent" => self.either(k, base, out),
                "w:fldChar" => match k.at("w:fldCharType") {
                    Some("begin") => self.field.push(Field::default()),
                    Some("separate") => {
                        if let Some(i) = self.field.last().map(|f| f.instr.clone()) {
                            let kind = self.classify(&i);
                            let f = self.field.last_mut().unwrap();
                            f.kind = kind;
                            f.result = true;
                        }
                    }
                    Some("end") => {
                        let Some(f) = self.field.pop() else { continue };
                        match f.kind {
                            FieldKind::Inline => {
                                let mut r = f.first.unwrap_or(base.clone());
                                let i = f.instr.trim();
                                r.f = Some(i.strip_prefix(OWN).unwrap_or(i).trim().into());
                                r.t = f.text;
                                r.br = None;
                                self.emit(r, out);
                            }
                            FieldKind::Gen => {
                                if let Some((g, d)) = self.gen.take() {
                                    if d == self.field.len() + 1 {
                                        // Leave a marker so the paragraph the field ends in still counts.
                                        out.push(Run { f: Some(format!("\u{1}{g}")), ..Default::default() });
                                    } else {
                                        self.gen = Some((g, d));
                                    }
                                }
                            }
                            FieldKind::Link(_) => {}
                        }
                    }
                    _ => {}
                },
                "w:instrText" | "w:delInstrText" => {
                    let t = k.text();
                    if let Some(f) = self.field.last_mut().filter(|f| !f.result) {
                        f.instr += &t;
                    }
                }
                _ => {}
            }
        }
    }

    fn image(&mut self, rid: &str, mut o: Obj, own: Option<String>, base: &Run, out: &mut Vec<Run>) {
        let Some(target) = self.rel.get(rid).map(|r| resolve(&r.1)) else { return self.lose("linked picture") };
        let mut key = format!("o{}", self.objs.len() + 1);
        if let Some(saved) = own.as_ref().and_then(|i| self.own_objs.get(i)) {
            key = own.clone().unwrap();
            o = Obj { w: o.w, h: o.h, wrap: o.wrap, rot: o.rot, x: o.x, y: o.y, z: o.z, alt: o.alt, fh: o.fh, fv: o.fv, ..saved.clone() };
        }
        while self.objs.contains_key(&key) {
            key.push('x');
        }
        let src = match self.by_target.get(&target) {
            Some(s) => s.clone(),
            None => {
                let Some(b) = part(&mut self.z, &target) else { return self.lose("linked picture") };
                let Some(mime) = draw::mime(&b) else { return self.lose("picture in a format this editor can't show") };
                let s = format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&b));
                self.by_target.insert(target, s.clone());
                s
            }
        };
        o.src = src;
        self.objs.insert(key.clone(), o);
        let mut r = base.clone();
        r.obj = Some(key);
        self.emit_obj(r, out);
    }
    fn emit_obj(&mut self, r: Run, out: &mut Vec<Run>) {
        // Pictures inside a field result (INCLUDEPICTURE) stay as pictures.
        out.push(r);
    }

    fn table(&mut self, e: &El, outer: bool) -> Table {
        let mut t = Table::default();
        let empty = El::default();
        let pr = e.get("w:tblPr").unwrap_or(&empty);
        if let Some(g) = e.get("w:tblGrid") {
            t.cols = g.els().filter(|c| c.name == "w:gridCol").map(|c| pt(c.num("w:w").unwrap_or(1440.0))).collect();
        }
        t.align = pr.get("w:jc").and_then(|j| j.val()).map(|j| match j { "center" => "center", "right" | "end" => "right", _ => "left" }.into());
        let style = pr.get("w:tblStyle").and_then(|s| s.val()).unwrap_or("").to_string();
        let styled = || {
            let mut at = self.styles.get(&style);
            for _ in 0..10 {
                let s = at?;
                if s.borders.is_some() { return s.borders.clone() }
                at = self.styles.get(s.based.as_ref()?);
            }
            None
        };
        let direct = pr.get("w:tblBorders");
        t.border = Some(direct.map(table_border).or_else(styled).unwrap_or_else(|| {
            // Borders set cell by cell
            if e.find("w:tcBorders").is_some() { "grid".into() } else { "none".into() }
        }));
        if let Some(s) = self.styles.get(&style).filter(|s| s.look.is_some()) {
            if s.name != "Table Grid" && s.name != "Normal Table" {
                t.ts = Some(style.clone());
                if !self.tables.contains(&style) { self.tables.push(style.clone()); }
            }
        }
        if let Some(l) = pr.get("w:tblLook") {
            let bits = l.val().and_then(|v| u32::from_str_radix(v, 16).ok()).unwrap_or(0);
            let on = |a: &str, b: u32| l.at(a).map(|v| v == "1" || v == "true").unwrap_or(bits & b != 0);
            if t.ts.is_some() {
                t.total = on("w:lastRow", 0x40);
                t.firstcol = on("w:firstColumn", 0x80);
                t.bands = !on("w:noHBand", 0x200);
                t.header = on("w:firstRow", 0x20);
            }
        }
        t.il = pr.get("w:tblInd").and_then(|i| i.num("w:w")).map(pt).filter(|v| *v != 0.0);
        t.pad = pr.get("w:tblCellMar").and_then(|m| cell_margins(m, &[0.0, 5.4, 0.0, 5.4])).unwrap_or_default();
        // Before Word 2013 a table hung out by its cell margin, so that its text lined up with the text around it.
        if outer && self.compat < 15.0 && t.align.as_deref().unwrap_or("left") == "left" {
            let first = e.find("w:tc").and_then(|c| c.get("w:tcPr")).and_then(|p| p.get("w:tcMar")).and_then(|m| m.get("w:left").or(m.get("w:start"))).and_then(|v| v.num("w:w")).map(pt);
            t.il = Some(t.il.unwrap_or(0.0) - first.or(t.pad.get(3).copied()).unwrap_or(5.4)).filter(|v| *v != 0.0)
        }
        t.lw = direct.and_then(|b| b.els().find_map(|x| x.num("w:sz"))).map(|v| v / 8.0).filter(|v| *v != 0.5);
        t.alt = pr.get("w:tblDescription").and_then(|d| d.val()).map(Into::into);
        t.color = color(direct.and_then(|b| b.els().find_map(|x| x.at("w:color"))));

        // (column, row index, cell index) of merges still open
        let mut open: HashMap<usize, (usize, usize)> = HashMap::new();
        let mut rows = vec![];
        flat_rows(e, &mut rows);
        for (ri, row) in rows.iter().enumerate() {
            if ri == 0 && row.get("w:trPr").and_then(|p| p.flag("w:tblHeader")) == Some(true) {
                t.header = true;
            }
            t.rh.push(row.get("w:trPr").and_then(|p| p.get("w:trHeight")).map(|h| pt(h.num("w:val").unwrap_or(0.0)) * if h.at("w:hRule") == Some("exact") { -1.0 } else { 1.0 }).unwrap_or(0.0));
            t.ns.push(row.get("w:trPr").and_then(|p| p.flag("w:cantSplit")) == Some(true));
            let mut cells = vec![];
            let mut x = row.get("w:trPr").and_then(|p| p.get("w:gridBefore")).and_then(|g| g.num("w:val")).unwrap_or(0.0) as usize;
            for _ in 0..x.min(64) {
                cells.push(Cell { blocks: vec![Block::P(Para::default())], ..Default::default() });
            }
            let mut tcs = vec![];
            flat_cells(row, &mut tcs);
            for c in tcs {
                let pr = c.get("w:tcPr").unwrap_or(&empty);
                let span = pr.get("w:gridSpan").and_then(|g| g.num("w:val")).unwrap_or(1.0).clamp(1.0, 64.0) as usize;
                if let Some(v) = pr.get("w:vMerge") {
                    if v.val() != Some("restart") {
                        if let Some(&(r, i)) = open.get(&x) {
                            let c: &mut Cell = &mut t.rows[r][i];
                            c.rs = Some(c.rs.unwrap_or(1) + 1);
                            x += span;
                            continue;
                        }
                    }
                    open.insert(x, (ri, cells.len()));
                } else {
                    open.remove(&x);
                }
                let mut blocks = vec![];
                self.blocks(c, &mut blocks);
                if blocks.is_empty() { blocks.push(Block::P(Para::default())) }
                cells.push(Cell {
                    cs: (span > 1).then_some(span as u32), rs: None,
                    shade: color(pr.get("w:shd").and_then(|s| s.at("w:fill"))),
                    va: pr.get("w:vAlign").and_then(|v| v.val()).filter(|v| *v != "top").map(|v| if v == "center" { "middle".into() } else { v.into() }),
                    bd: pr.get("w:tcBorders").map(|b| { let g = |n: &str| b.get(n).map(edge); Edges { t: g("w:top"), l: g("w:left").or(g("w:start")), b: g("w:bottom"), r: g("w:right").or(g("w:end")) } }).filter(|e| *e != Edges::default()),
                    pad: pr.get("w:tcMar").and_then(|m| cell_margins(m, &if t.pad.len() == 4 { [t.pad[0], t.pad[1], t.pad[2], t.pad[3]] } else { [0.0, 5.4, 0.0, 5.4] })).unwrap_or_default(),
                    dir: pr.get("w:textDirection").and_then(|d| d.val()).and_then(|d| match d { "btLr" => Some("bt".into()), "tbRl" | "tbRlV" => Some("tb".into()), _ => None }),
                    blocks,
                });
                x += span;
            }
            while t.cols.len() < x { t.cols.push(72.0) }
            t.rows.push(cells);
        }
        if t.rh.iter().all(|h| *h == 0.0) { t.rh.clear(); }
        if !t.ns.contains(&true) { t.ns.clear(); }
        t
    }

    fn section(&mut self, s: &El, rel: &HashMap<String, (String, String)>) -> Sec {
        let mut d = Sec { page: Page::default(), ..std::mem::take(&mut self.margins) };
        let p = &mut d.page;
        p.start = s.get("w:type").and_then(|t| t.val()).filter(|t| *t != "nextPage").map(Into::into);
        if let Some(z) = s.get("w:pgSz") {
            p.w = z.num("w:w").map(pt).unwrap_or(p.w).clamp(72.0, 3000.0);
            p.h = z.num("w:h").map(pt).unwrap_or(p.h).clamp(72.0, 3000.0);
        }
        if let Some(m) = s.get("w:pgMar") {
            let g = |a: &str| m.num(a).map(|v| pt(v.abs())).unwrap_or(72.0);
            (p.mt, p.mr, p.mb, p.ml) = (g("w:top"), g("w:right"), g("w:bottom"), g("w:left"));
            p.gut = m.num("w:gutter").map(pt).unwrap_or(0.0);
            p.hd = m.num("w:header").map(pt).filter(|h| (*h - p.mt / 2.0).abs() > 0.1);
            p.fd = m.num("w:footer").map(pt).filter(|h| (*h - p.mb / 2.0).abs() > 0.1);
        }
        if let Some(c) = s.get("w:cols") {
            p.cols = c.num("w:num").unwrap_or(1.0).clamp(1.0, 6.0) as u32;
            p.gap = c.num("w:space").map(pt).unwrap_or(36.0);
            p.rule = matches!(c.at("w:sep"), Some("1" | "true"));
        }
        if let Some(c) = s.get("w:cols").filter(|c| matches!(c.at("w:equalWidth"), Some("0" | "false"))) {
            p.colw = c.els().filter(|k| k.name == "w:col").filter_map(|k| k.num("w:w")).map(pt).collect();
            if let Some(g) = c.els().find_map(|k| k.num("w:space")) { p.gap = pt(g) }
            if p.colw.len() != p.cols as usize { p.colw.clear() }
        }
        if let Some(l) = s.get("w:lnNumType") {
            p.lines = true;
            p.lrun = matches!(l.at("w:restart"), Some("continuous" | "newSection")).then(|| "cont".into());
            p.lstep = l.num("w:countBy").map(|v| v as u32).filter(|v| *v > 1);
            p.lstart = l.num("w:start").map(|v| v as u32 + 1).filter(|v| *v > 1);
        }
        if let Some(n) = s.get("w:pgNumType") {
            p.nfmt = n.at("w:fmt").filter(|f| *f != "decimal").map(Into::into);
            p.nstart = n.num("w:start").map(|v| v as u32);
        }
        p.va = s.get("w:vAlign").and_then(|v| v.val()).filter(|v| *v != "top").map(|v| match v { "center" => "middle", "both" => "justify", v => v }.into());
        if let Some(b) = s.get("w:pgBorders") {
            let shown: Vec<&El> = b.els().filter(|x| x.val().is_some_and(|v| v != "nil" && v != "none")).collect();
            let art = shown.first().and_then(|x| x.val()).is_some_and(|v| v != "dotted" && art_border(v));
            p.bc = shown.first().and_then(|x| color(x.at("w:color")));
            p.bw = shown.first().and_then(|x| x.num("w:sz")).map(|v| if art { v } else { v / 8.0 }).filter(|v| if p.border.as_deref() == Some("thick") { *v != 3.0 } else { ![0.75, 1.0].contains(v) });
            let sides: String = [("w:top", 't'), ("w:left", 'l'), ("w:bottom", 'b'), ("w:right", 'r')].iter().filter(|(n, _)| shown.iter().any(|x| x.name == *n)).map(|x| x.1).collect();
            p.bsides = (sides.len() < 4).then_some(sides);
        }
        p.border = s.get("w:pgBorders").and_then(|b| b.els().next()).map(|b| match b.val() {
            Some("double") => "double", Some("dotted") => "dotted", Some("wave") => "wavy", Some(v) if v.starts_with("dash") => "dashed", Some(v) if art_border(v) => return format!("art:{v}"), _ if b.num("w:sz").unwrap_or(0.0) > 12.0 => "thick", _ => "thin",
        }.into());
        p.first = s.flag("w:titlePg") == Some(true);
        p.own = self.sections > 0 && s.els().any(|r| r.name == "w:headerReference" || r.name == "w:footerReference");
        self.sections += 1;
        let was = self.rel.clone();
        for r in s.els().filter(|r| r.name == "w:headerReference" || r.name == "w:footerReference") {
            let Some(t) = r.at("r:id").and_then(|i| rel.get(i)).map(|r| resolve(&r.1)) else { continue };
            self.rel = rels(&mut self.z, "word", t.rsplit('/').next().unwrap_or(""));
            let Some(x) = xml_part(&mut self.z, &t) else { continue };
            let mut b = vec![];
            self.blocks(&x, &mut b);
            self.field.clear();
            let mut ps = b;
            while matches!(ps.last(), Some(Block::P(p)) if p.runs.is_empty()) && !matches!(ps.iter().rev().nth(1), Some(Block::Table(_))) { ps.pop(); }
            let head = r.name == "w:headerReference";
            match r.at("w:type") {
                Some("first") => if head { d.hdr1 = ps } else { d.ftr1 = ps },
                Some("even") => if head { d.hdr2 = ps } else { d.ftr2 = ps },
                _ => if head { d.hdr = ps } else { d.ftr = ps },
            }
        }
        self.rel = was;
        self.margins = Sec { page: Page::default(), ..d.clone() };
        d
    }
}

fn edge(b: &El) -> Edge {
    Edge {
        s: b.val().map(|v| match v { "nil" | "none" => "none", "double" | "triple" => "double", "dotted" => "dotted", "thick" => "thick", v if v.starts_with("dash") || v.starts_with("dot") => "dashed", v if v.starts_with("wav") => "wavy", _ => "single" }.into()),
        w: b.num("w:sz").map(|v| v / 8.0),
        c: color(b.at("w:color")),
    }
}
/// Top, right, bottom, left; `None` when they match what surrounds them.
/// Fonts in the file are scrambled with the id beside them: the first 32 bytes, against its 16 bytes backwards.
pub fn scramble(b: &mut [u8], id: &str) -> Option<()> {
    let h: String = id.chars().filter(char::is_ascii_hexdigit).collect();
    if h.len() != 32 || b.len() < 32 { return None }
    let key: Vec<u8> = (0..16).rev().filter_map(|i| u8::from_str_radix(&h[i * 2..i * 2 + 2], 16).ok()).collect();
    for i in 0..32 { b[i] ^= key[i % 16] }
    Some(())
}
fn stored_fonts(z: &mut Zip, t: &El) -> Vec<Font> {
    use base64::Engine;
    let rel = rels(z, "word", "fontTable.xml");
    let (mut out, mut room) = (vec![], 24usize << 20);
    for f in t.els().filter(|f| f.name == "w:font") {
        for (tag, b, i) in [("w:embedRegular", false, false), ("w:embedBold", true, false), ("w:embedItalic", false, true), ("w:embedBoldItalic", true, true)] {
            let Some(e) = f.get(tag) else { continue };
            let Some(mut data) = e.at("r:id").and_then(|i| rel.get(i)).and_then(|r| part(z, &resolve(&r.1))) else { continue };
            if data.len() > room { continue }
            if let Some(k) = e.at("w:fontKey") { let _ = scramble(&mut data, k); }
            if !(data.starts_with(&[0, 1, 0, 0]) || data.starts_with(b"OTTO") || data.starts_with(b"true")) { continue }
            room -= data.len();
            out.push(Font { name: f.at("w:name").unwrap_or("").into(), b, i, data: base64::engine::general_purpose::STANDARD.encode(data) });
        }
    }
    out
}
fn cell_margins(m: &El, d: &[f32; 4]) -> Option<Vec<f32>> {
    let g = |a: &str, b: &str, i: usize| m.get(a).or(m.get(b)).and_then(|e| e.num("w:w")).map(pt).unwrap_or(d[i]);
    let v = vec![g("w:top", "w:top", 0), g("w:right", "w:end", 1), g("w:bottom", "w:bottom", 2), g("w:left", "w:start", 3)];
    (v != d.to_vec()).then_some(v)
}
fn flat_rows<'a>(e: &'a El, o: &mut Vec<&'a El>) {
    for k in e.els() {
        match k.name.as_str() {
            "w:tr" => o.push(k),
            "w:sdt" | "w:sdtContent" | "w:customXml" => flat_rows(k, o),
            _ => {}
        }
    }
}
fn flat_cells<'a>(e: &'a El, o: &mut Vec<&'a El>) {
    for k in e.els() {
        match k.name.as_str() {
            "w:tc" => o.push(k),
            "w:sdt" | "w:sdtContent" | "w:customXml" => flat_cells(k, o),
            _ => {}
        }
    }
}
fn table_border(b: &El) -> String {
    let on = |n: &str| b.get(n).and_then(|x| x.val()).is_some_and(|v| v != "nil" && v != "none");
    match (on("w:top") || on("w:left"), on("w:left"), on("w:insideH"), on("w:insideV")) {
        (_, _, true, true) => "grid",
        (_, _, true, false) => "lines",
        (true, true, false, _) => "box",
        (true, false, false, _) => "lines",
        _ => "none",
    }.into()
}
fn list_kind(fmt: &str, text: &str, lvl: u8) -> &'static str {
    if text.matches('%').count() > 1 {
        return "multi";
    }
    let base = |k: &'static str| if crate::docx_write::level(k, lvl as usize).0 == fmt { Some(k) } else { None };
    match fmt {
        "bullet" => match text.trim() { "◦" | "o" if lvl == 0 => "circle", "▪" | "\u{f0a7}" if lvl == 0 => "square", "–" | "-" => "dash", "✓" | "\u{f0fc}" => "check", _ => "bullet" },
        _ if text.ends_with(')') => "paren",
        _ => ["decimal", "lower", "upper", "roman"].into_iter().find_map(base).unwrap_or(match fmt { "lowerLetter" => "lower", "upperLetter" => "upper", "upperRoman" | "lowerRoman" => "roman", _ => "decimal" }),
    }
}
/// Neighbouring runs that look the same become one.
fn join(runs: Vec<Run>) -> Vec<Run> {
    let mut o: Vec<Run> = vec![];
    for r in runs {
        if let Some(l) = o.last_mut() {
            let plain = |r: &Run| r.f.is_none() && r.br.is_none() && r.obj.is_none() && r.note.is_none() && r.bm.is_none() && r.math.is_none();
            if plain(l) && plain(&r) {
                let t = std::mem::take(&mut l.t);
                let same = *l == Run { t: String::new(), ..r.clone() };
                l.t = t;
                if same {
                    l.t += &r.t;
                    continue;
                }
            }
        }
        o.push(r);
    }
    o
}

/// Borders made of little pictures, whose width is in points and not eighths.
fn art_border(v: &str) -> bool { !(["single", "thick", "double", "triple", "nil", "none", "inset", "outset", "dotDash", "dotDotDash", "wave", "doubleWave"].contains(&v) || v.starts_with("thinThick") || v.starts_with("thickThin") || v.starts_with("threeD") || v.starts_with("dash")) }
/// Whether every letter of an equation is bold.
fn all_bold(e: &El) -> bool {
    fn see(e: &El, any: &mut bool) -> bool {
        e.els().all(|k| if k.name == "m:r" { if !k.els().any(|t| t.name == "m:t" && t.text().chars().any(char::is_alphanumeric)) { return true } *any = true; matches!(k.find("m:sty").and_then(|x| x.val()), Some("b" | "bi")) } else { see(k, any) })
    }
    let mut any = false;
    see(e, &mut any) && any
}

fn from_omml(e: &El) -> String {
    let kid = |e: &El, n: &str| e.get(n).map(from_omml).unwrap_or_default();
    let mut s = String::new();
    for k in e.els() {
        match k.name.as_str() {
            "m:r" => {
                let plain = matches!(k.find("m:sty").and_then(|x| x.val()), Some("p" | "b")) || k.find("m:nor").is_some();
                let t: String = k.els().filter(|x| x.name == "m:t").map(|x| x.text()).collect();
                s += &math::text_to_tex(&t, plain);
            }
            "m:f" => {
                let size = |e: Option<&El>| e.and_then(|e| e.find("w:sz")).and_then(|z| z.num("w:val"));
                let full = matches!((size(k.get("m:fPr")), size(k.get("m:num"))), (a, Some(b)) if b > a.unwrap_or(20.0) * 1.2);
                s += &format!("\\{}{{{}}}{{{}}}", if full { "dfrac" } else { "frac" }, kid(k, "m:num"), kid(k, "m:den"))
            }
            "m:rad" => {
                let d = kid(k, "m:deg");
                s += &if d.is_empty() { format!("\\sqrt{{{}}}", kid(k, "m:e")) } else { format!("\\sqrt[{d}]{{{}}}", kid(k, "m:e")) };
            }
            "m:sSup" => s += &format!("{{{}}}^{{{}}}", kid(k, "m:e"), kid(k, "m:sup")),
            "m:sSub" => s += &format!("{{{}}}_{{{}}}", kid(k, "m:e"), kid(k, "m:sub")),
            "m:sSubSup" => s += &format!("{{{}}}_{{{}}}^{{{}}}", kid(k, "m:e"), kid(k, "m:sub"), kid(k, "m:sup")),
            "m:nary" => {
                s += &math::text_to_tex(k.find("m:chr").and_then(|c| c.val()).unwrap_or("∫"), false);
                let (a, b) = (kid(k, "m:sub"), kid(k, "m:sup"));
                if !a.is_empty() { s += &format!("_{{{a}}}") }
                if !b.is_empty() { s += &format!("^{{{b}}}") }
                s += &kid(k, "m:e");
            }
            "m:acc" => s += &format!("\\{}{{{}}}", math::accent_name(k.find("m:chr").and_then(|c| c.val()).unwrap_or("\u{302}")), kid(k, "m:e")),
            "m:d" => {
                let g = |n: &str, d: &str| k.get("m:dPr").and_then(|p| p.get(n)).and_then(|c| c.val()).unwrap_or(d).to_string();
                let inner: Vec<String> = k.els().filter(|x| x.name == "m:e").map(from_omml).collect();
                let (l, r) = (g("m:begChr", "("), g("m:endChr", ")"));
                let only = k.get("m:e").filter(|e| e.els().filter(|x| x.name != "m:ctrlPr").count() == 1).and_then(|e| e.get("m:m"));
                if let Some(m) = only.filter(|_| l == "[" && r == "]") { s += &matrix(m, "matrix"); continue }
                let side = |c: &str| match c { "" => ".".to_string(), "{" | "}" => format!("\\{c}"), c => c.into() };
                s += &format!("\\left{}{}\\right{}", side(&l), inner.join(","), side(&r));
            }
            "m:m" => s += &matrix(k, "array"),
            "m:eqArr" => s += &format!("\\eqalign{{{}}}", k.els().filter(|x| x.name == "m:e").map(|x| from_omml(x).replace("\\&", "&")).collect::<Vec<_>>().join("\\\\")),
            "m:limLow" => s += &format!("{{{}}}_{{{}}}", kid(k, "m:e"), kid(k, "m:lim")),
            "m:limUpp" => s += &format!("{{{}}}^{{{}}}", kid(k, "m:e"), kid(k, "m:lim")),
            "m:bar" => s += &format!("\\bar{{{}}}", kid(k, "m:e")),
            _ => s += &from_omml(k),
        }
    }
    s
}
fn matrix(m: &El, name: &str) -> String {
    let rows: Vec<String> = m.els().filter(|r| r.name == "m:mr").map(|r| r.els().map(from_omml).collect::<Vec<_>>().join("&")).collect();
    format!("\\{name}{{{}}}", rows.join("\\\\"))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn t(s: &str) -> Run { Run { t: s.into(), ..Default::default() } }
    fn p(runs: Vec<Run>) -> Para { Para { runs, ..Default::default() } }
    fn control(kind: &str, i: u32) -> serde_json::Value { serde_json::json!({ "i": i, "t": kind, "title": "Name", "tag": "n", "on": kind == "check", "ph": false }) }
    fn trip(d: &Doc) -> Loaded { read(&crate::docx_write::write(d).unwrap()).unwrap() }

    #[test]
    fn moved_text_is_not_written_as_deleted() {
        let mk = |v: Option<&str>| Some(Mark { a: "A".into(), d: "2026-12-28T09:00:00Z".into(), mv: v.map(Into::into) });
        let mut d = Doc::default();
        d.blocks = vec![Block::P(p(vec![Run { del: mk(Some("m1")), ..t("away") }, Run { del: mk(None), ..t("gone") }, Run { ins: mk(Some("m1")), ..t("away") }]))];
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(crate::docx_write::write(&d).unwrap())).unwrap();
        let mut x = String::new();
        std::io::Read::read_to_string(&mut z.by_name("word/document.xml").unwrap(), &mut x).unwrap();
        assert!(x.contains("<w:moveFrom ") && x.contains("<w:t xml:space=\"preserve\">away") && x.contains("<w:delText xml:space=\"preserve\">gone") && !x.contains("<w:delText xml:space=\"preserve\">away"));
    }
    #[test]
    fn everything_survives_a_round_trip() {
        let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
        let mk = |a: &str| Some(Mark { a: a.into(), d: "2026-12-28T09:00:00Z".into(), mv: None });
        let mut d = Doc { lang: "en-GB".into(), ..Default::default() };
        d.styles = vec![
            Style { id: "Normal".into(), name: "Normal".into(), font: Some("Calibri".into()), size: Some(11.0), sa: Some(8.0), sb: Some(0.0), lh: Some(1.08), ..Default::default() },
            Style { id: "Heading1".into(), name: "heading 1".into(), font: Some("Georgia".into()), size: Some(20.0), b: Some(true), color: Some("#14624f".into()), sb: Some(18.0), sa: Some(4.0), lh: Some(1.0), ol: Some(0), ..Default::default() },
        ];
        d.objs.insert("o1".into(), Obj { kind: "image".into(), w: 100.0, h: 50.0, wrap: "behind".into(), x: 12.0, y: -8.0, z: 3, rot: 90.0, alt: "A \"dot\" & more".into(), src: png.into(), ..Default::default() });
        d.objs.insert("c9".into(), Obj { kind: "chart".into(), w: 200.0, h: 120.0, wrap: "inline".into(), src: png.into(), data: serde_json::json!({"type":"bar","title":"Costs","names":["Cost"],"rows":[["a",1.0]],"colors":["#185abd"]}), ..Default::default() });
        d.notes.insert("f1".into(), Note { kind: "footnote".into(), runs: vec![t("See the ledger.")] });
        d.comments = vec![Comment { id: "0".into(), a: "Ayesha Khan".into(), d: "2026-12-28T09:00:00Z".into(), t: "Check <this>".into(), done: true, replies: vec![Reply { a: "Bilal".into(), d: "".into(), t: "Done".into() }] }];
        d.blocks = vec![
            Block::P(Para { style: Some("Heading1".into()), runs: vec![t("Boundary survey")], ..Default::default() }),
            Block::P(p(vec![
                Run { t: "Bold ".into(), b: Some(true), u: Some("wavy".into()), ..Default::default() },
                Run { t: "a < b & \"c\"\tcol".into(), hl: Some("#ffe08a".into()), size: Some(13.5), ..Default::default() },
                Run { note: Some("f1".into()), ..Default::default() },
                Run { t: "noted".into(), cm: vec!["0".into()], ..Default::default() },
                Run { br: Some("line".into()), ..Default::default() },
                Run { t: "added".into(), ins: mk("Ayesha"), ..Default::default() },
                Run { t: "gone".into(), del: mk("Ayesha"), ..Default::default() },
                Run { t: "site".into(), href: Some("https://example.com/?a=1&b=2".into()), ..Default::default() },
                Run { obj: Some("o1".into()), ..Default::default() },
                Run { obj: Some("c9".into()), ..Default::default() },
                Run { f: Some("MERGEFIELD First_Name".into()), t: "«First_Name»".into(), ..Default::default() },
                Run { f: Some("CITE k1".into()), t: "(Khan, 2024)".into(), ..Default::default() },
                Run { math: Some(r"x=\frac{a}{b}".into()), ..Default::default() },
                Run { bm: Some("place".into()), ..Default::default() },
            ])),
            Block::P(Para { rtl: Some(true), align: Some("right".into()), runs: vec![t("درخواست فارم")], ..Default::default() }),
            Block::P(Para { list: Some("multi".into()), lvl: 1, lid: Some(1), runs: vec![t("clause")], ..Default::default() }),
            Block::P(Para { list: Some("check".into()), lid: Some(2), runs: vec![t("tick")], ..Default::default() }),
            Block::P(Para { drop: Some(3), runs: vec![t("Once")], ..Default::default() }),
            Block::P(Para { gen: Some("toc".into()), runs: vec![t("Boundary survey\t1")], ..Default::default() }),
            Block::P(Para { gen: Some("toc".into()), runs: vec![t("Costs\t2")], ..Default::default() }),
            Block::P(Para { pb: true, il: Some(36.0), fi: Some(-18.0), sb: Some(6.0), lh: Some(1.5), shade: Some("#eef2ef".into()), bd: Some("tb".into()), runs: vec![t("next page")], ..Default::default() }),
            Block::Table(Table { cols: vec![100.0, 80.0, 60.0], border: Some("grid".into()), align: Some("center".into()), header: true, color: Some("#8a8f8c".into()), rows: vec![
                vec![Cell { cs: Some(2), blocks: vec![Block::P(p(vec![t("wide")]))], ..Default::default() }, Cell { rs: Some(2), shade: Some("#dfe8e3".into()), va: Some("middle".into()), blocks: vec![Block::P(p(vec![t("tall")]))], ..Default::default() }],
                vec![Cell { blocks: vec![Block::P(p(vec![t("a")]))], ..Default::default() }, Cell { blocks: vec![Block::P(p(vec![t("b")]))], ..Default::default() }],
            ], ..Default::default() }),
            Block::P(Para { list: Some("decimal".into()), lid: Some(3), runs: vec![t("custom")], ..Default::default() }),
            Block::P(Para { tabs: vec![Tab { p: 100.0, ..Default::default() }, Tab { p: 300.0, a: Some("right".into()), l: Some("dot".into()) }], kn: Some(true), kl: Some(true), wc: Some(false), la: Some(20.0), nl: true, bd: Some("tb".into()), bds: Some("double".into()), bdw: Some(1.5), bdc: Some("#c0392b".into()), runs: vec![
                Run { t: "wide".into(), sp: Some(2.0), kern: Some(14.0), lig: Some("standard".into()), ds: Some(true), u: Some("solid".into()), uc: Some("#c0392b".into()), ..Default::default() },
                Run { t: "hidden".into(), hide: Some(true), ..Default::default() }, Run { t: "glow".into(), fx: Some("glow".into()), ..Default::default() }, Run { t: "grad".into(), fx: Some("gradient".into()), ..Default::default() },
            ], ..Default::default() }),
            Block::Table(Table { cols: vec![100.0, 80.0], border: Some("grid".into()), align: Some("left".into()), color: Some("#8a8f8c".into()), ts: Some("GridBlue".into()), header: true, bands: true, total: true, il: Some(12.0), lw: Some(1.5), pad: vec![2.0, 6.0, 2.0, 6.0], alt: Some("Prices".into()), rh: vec![30.0, -24.0], rows: vec![
                vec![Cell { bd: Some(Edges { t: Some(Edge { s: Some("double".into()), w: Some(1.5), c: Some("#c0392b".into()) }), b: Some(Edge { s: Some("none".into()), w: Some(0.5), c: None }), ..Default::default() }), pad: vec![1.0, 1.0, 1.0, 1.0], dir: Some("bt".into()), blocks: vec![Block::P(p(vec![t("a")]))], ..Default::default() }, Cell { blocks: vec![Block::P(p(vec![t("b")]))], ..Default::default() }],
                vec![Cell { blocks: vec![Block::P(p(vec![t("c")]))], ..Default::default() }, Cell { blocks: vec![Block::P(p(vec![t("d")]))], ..Default::default() }],
            ] , ..Default::default() }),
            Block::P(p(vec![t("Name: "), Run { t: "Ayesha".into(), cc: Some(control("text", 1)), ..Default::default() }, t("."), Run { t: "\u{2612}".into(), cc: Some(control("check", 2)), ..Default::default() }])),
            Block::P(Para { ctl: Some(control("rich", 3)), runs: vec![t("whole line")], ..Default::default() }),
            Block::P(Para { sec: Some(Box::new(Sec { page: Page { first: true, cols: 3, ..Default::default() }, hdr: vec![Block::P(p(vec![t("One")]))], hdr1: vec![Block::P(p(vec![t("Front")]))], ..Default::default() })), runs: vec![t("ends one")], ..Default::default() }),
            Block::P(Para { sec: Some(Box::new(Sec { page: Page { w: 841.9, h: 595.3, start: Some("evenPage".into()), ..Default::default() }, hdr: vec![Block::P(p(vec![t("One")]))], hdr1: vec![Block::P(p(vec![t("Front")]))], ..Default::default() })), runs: vec![t("ends two")], ..Default::default() }),
            Block::P(p(vec![t("end")])),
        ];
        d.page = Page { w: 792.0, h: 612.0, cols: 2, rule: true, watermark: Some("DRAFT".into()), border: Some("double".into()), color: Some("#fffaf0".into()), lines: true, hyphen: true, gut: 18.0, mirror: true, va: Some("middle".into()), hd: Some(20.0), fd: Some(22.0), lrun: Some("cont".into()), lstep: Some(5), lstart: Some(3), bc: Some("#185abd".into()), bsides: Some("tb".into()), nfmt: Some("lowerRoman".into()), nstart: Some(4), colw: vec![200.0, 300.0], own: true, start: Some("continuous".into()), ..Default::default() };
        d.hdr = vec![Block::P(Para { align: Some("center".into()), runs: vec![t("Header")], ..Default::default() }), Block::Table(Table { cols: vec![100.0], border: Some("grid".into()), align: Some("left".into()), color: Some("#8a8f8c".into()), rows: vec![vec![Cell { blocks: vec![Block::P(p(vec![t("in header")]))], ..Default::default() }]], ..Default::default() }), Block::P(p(vec![]))]; // Word always has a paragraph after a table
        d.ftr = vec![Block::P(p(vec![t("Page "), Run { f: Some("PAGE".into()), t: "1".into(), ..Default::default() }]))];
        d.even = true;
        d.hdr2 = vec![Block::P(p(vec![t("Even")]))];
        d.first = true;
        d.hdr1 = vec![Block::P(p(vec![t("Cover")]))];
        d.lists.insert("3".into(), (0..9).map(|i| Level { f: "decimal".into(), t: format!("Step %{}:", i + 1), pic: None, s: (i == 0).then_some(5), font: None }).collect());
        d.tstyles = vec![TStyle { id: "GridBlue".into(), name: "Grid Blue".into(), border: Some("grid".into()), color: Some("#9cc3ec".into()), hf: Some("#185abd".into()), hc: Some("#ffffff".into()), hb: true, bf: Some("#dbe9f8".into()), tb: true, fb: true, ..Default::default() }];
        d.meta = Meta { title: "T".into(), author: "A & B".into(), label: "Confidential".into(), ..Default::default() };
        d.extra = serde_json::json!({"sources":[{"tag":"k1"}]});
        let l = trip(&d);
        assert_eq!(l.lost, Vec::<String>::new());
        let g = l.doc;
        assert_eq!(g.page, d.page);
        assert_eq!((&g.hdr, &g.ftr, &g.hdr1, &g.hdr2), (&d.hdr, &d.ftr, &d.hdr1, &d.hdr2));
        assert_eq!(g.tstyles, d.tstyles);
        assert_eq!(g.lists.values().next(), d.lists.values().next());
        assert_eq!((&g.meta, &g.extra, &g.lang), (&d.meta, &d.extra, &d.lang));
        assert_eq!(g.comments, d.comments);
        assert_eq!(g.objs.values().find(|o| o.kind == "chart").unwrap().data, d.objs["c9"].data);
        assert_eq!(g.objs.values().find(|o| o.kind == "image").unwrap().alt, d.objs["o1"].alt);
        assert_eq!(g.notes.values().next(), d.notes.values().next());
        assert_eq!(g.styles[1], d.styles[1]);
        for (i, (a, b)) in g.blocks.iter().zip(&d.blocks).enumerate() {
            let mut a = a.clone();
            if let (Block::P(a), Block::P(b)) = (&mut a, b) {
                for (x, y) in a.runs.iter_mut().zip(&b.runs) {
                    if x.obj.is_some() { x.obj = y.obj.clone() }
                }
                // A control comes back with its source and its unused parts beside what was set.
                let bare = |c: &mut Option<serde_json::Value>| if let Some(serde_json::Value::Object(m)) = c { for k in ["raw", "items", "fmt"] { m.remove(k); } };
                bare(&mut a.ctl);
                a.runs.iter_mut().for_each(|r| bare(&mut r.cc));
            }
            assert_eq!(&a, b, "block {i}");
        }
        assert_eq!(g.blocks.len(), d.blocks.len());
    }

    /// An embedded sheet, a picture of it and the drawing round them all come back, twice over.
    #[test]
    fn layout_details_survive_a_round_trip() {
        let eq = |m: &str, b: Option<bool>| Run { math: Some(m.into()), size: Some(9.0), color: Some("#15803d".into()), b, ..Default::default() };
        let mut d = Doc { addsp: true, ..Default::default() };
        d.blocks = vec![
            Block::P(Para { bd: Some("tb".into()), bdp: Some([3.0, 0.0, 5.0, 0.0]), runs: vec![Run { t: "low".into(), pos: Some(-4.0), ..Default::default() }], ..Default::default() }),
            Block::P(p(vec![eq("P=\\dfrac{M}{V}", None), t(" and "), eq("PV=\\frac{1}{3}Nm", Some(true)), t(" or "), eq("a\\text{  }b", None)])),
            Block::Table(Table { cols: vec![100.0], border: Some("grid".into()), align: Some("left".into()), color: Some("#8a8f8c".into()), ns: vec![true, false], rows: vec![vec![Cell { blocks: vec![Block::P(p(vec![t("one")]))], ..Default::default() }], vec![Cell { blocks: vec![Block::P(p(vec![t("two")]))], ..Default::default() }]], ..Default::default() }),
            Block::P(p(vec![t("end")])),
        ];
        let g = trip(&d).doc;
        assert!(g.addsp);
        assert_eq!(g.blocks, d.blocks);
    }

    #[test]
    fn what_is_not_understood_is_carried_whole() {
        let b = |s: &str| base64::engine::general_purpose::STANDARD.encode(s);
        let part = |id: &str, kind: &str, name: &str, ct: &str| serde_json::json!({ "id": id, "type": kind, "name": name, "ct": ct, "ids": false, "data": b(name), "parts": [] });
        let mut d = Doc::default();
        d.objs.insert("k".into(), Obj { kind: "kept".into(), w: 90.0, h: 40.0, wrap: "inline".into(), data: serde_json::json!({ "label": "Excel worksheet", "raw": { "el": "run", "needs": "",
            "xml": "<w:object><v:shape style=\"width:90pt;height:40pt\"><v:imagedata r:id=\"@@0@@\"/></v:shape><o:OLEObject Type=\"Embed\" ProgID=\"Excel.Sheet.12\" r:id=\"@@1@@\"/></w:object>",
            "parts": [part("rId8", "image", "image2.emf", "image/x-emf"), part("rId9", "package", "Book.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")] } }), ..Default::default() });
        d.blocks = vec![Block::P(p(vec![Run { obj: Some("k".into()), ..Default::default() }]))];
        for _ in 0..2 {
            d = trip(&d).doc;
            let o = d.objs.values().next().expect("the sheet is still there");
            assert_eq!((o.kind.as_str(), &o.data["label"]), ("kept", &serde_json::json!("Excel worksheet")));
            let got: Vec<_> = o.data["raw"]["parts"].as_array().unwrap().iter().map(|p| p["data"].clone()).collect();
            assert_eq!(got.len(), 2);
            assert!(got.contains(&b("image2.emf").into()) && got.contains(&b("Book.xlsx").into()));
        }
    }

    #[test]
    fn bad_files_are_refused_politely() {
        assert!(read(b"hello").is_err());
        assert!(read(&[0xD0, 0xCF, 0x11, 0xE0, 0]).err().unwrap().contains("password"));
        assert!(xml(&"<a>".repeat(100_000)).is_err());
    }
}
