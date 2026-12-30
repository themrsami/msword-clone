//! File kinds other than plain .docx.
pub mod doc;
pub mod lock;
pub mod odt;
pub mod rtf;

use crate::model::*;

/// A style with everything it takes from the ones it is based on.
pub fn style_of(d: &Doc, id: Option<&str>) -> Style {
    let id = id.unwrap_or("Normal");
    let mut chain = vec![];
    let mut at = Some(id.to_string());
    while let Some(s) = at.and_then(|i| d.styles.iter().find(|s| s.id == i)) {
        if chain.len() > 10 { break }
        chain.push(s);
        at = s.based.clone();
    }
    if id != "Normal" && chain.last().is_none_or(|s| s.id != "Normal") { chain.extend(d.styles.iter().find(|s| s.id == "Normal")); }
    let mut o = Style::default();
    for s in chain.iter().rev() {
        macro_rules! take { ($($f:ident),*) => { $(if s.$f.is_some() { o.$f = s.$f.clone(); })* } }
        take!(font, size, b, i, color, caps, ls, align, il, ir, fi, sb, sa, lh, shade, bd, kn, ol);
    }
    o.id = id.into();
    o.name = chain.first().map(|s| s.name.clone()).unwrap_or_default();
    o
}

/// Counts list paragraphs the way the page does, for formats that write the number out.
#[derive(Default)]
pub struct Counter { at: std::collections::HashMap<(u32, String), [u32; 9]> }
impl Counter {
    /// The marker and whether it is a bullet.
    pub fn next(&mut self, d: &Doc, p: &Para) -> Option<(String, bool)> {
        let kind = p.list.clone()?;
        let l = p.lvl.min(8) as usize;
        let own = p.lid.and_then(|i| d.lists.get(&i.to_string()));
        if let Some(v) = own.and_then(|o| o.get(l)) {
            if v.f == "bullet" { return Some((v.t.clone(), true)) }
        } else if !matches!(kind.as_str(), "decimal" | "multi" | "roman" | "alpha" | "upper") && kind != "legal" {
            return Some((match kind.as_str() { "check" => "\u{2610}", "dash" => "\u{2013}", "square" => "\u{25aa}", "circle" => "o", _ => "\u{2022}" }.into(), true));
        }
        let n = self.at.entry((p.lid.unwrap_or(1), kind.clone())).or_default();
        let first = own.and_then(|o| o.get(l)).and_then(|v| v.s).unwrap_or(1);
        n[l] = if n[l] == 0 { first } else { n[l] + 1 };
        n[l + 1..].fill(0);
        if let Some(v) = own.and_then(|o| o.get(l)) {
            let mut t = v.t.clone();
            for i in 0..=l { t = t.replace(&format!("%{}", i + 1), &number(n[i].max(1), own.and_then(|o| o.get(i)).map(|v| v.f.as_str()).unwrap_or("decimal"))); }
            return Some((t, false));
        }
        Some((if kind == "multi" || kind == "legal" { n[..=l].iter().map(|v| v.max(&1).to_string()).collect::<Vec<_>>().join(".") + "." } else {
            number(n[l], match kind.as_str() { "roman" => "lowerRoman", "alpha" => "lowerLetter", "upper" => "upperLetter", _ => ["decimal", "lowerLetter", "lowerRoman"][l % 3] }) + "."
        }, false))
    }
}
pub fn number(n: u32, f: &str) -> String {
    let roman = |mut n: u32| { let mut s = String::new(); for (v, t) in [(1000, "m"), (900, "cm"), (500, "d"), (400, "cd"), (100, "c"), (90, "xc"), (50, "l"), (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")] { while n >= v { s += t; n -= v; } } s };
    let alpha = |n: u32| ((b'a' + ((n.max(1) - 1) % 26) as u8) as char).to_string().repeat(((n.max(1) - 1) / 26 + 1) as usize);
    match f { "lowerRoman" => roman(n), "upperRoman" => roman(n).to_uppercase(), "lowerLetter" => alpha(n), "upperLetter" => alpha(n).to_uppercase(), "decimalZero" => format!("{n:02}"), _ => n.to_string() }
}
/// The picture inside a `data:` address.
pub fn picture(src: &str) -> Option<(&str, Vec<u8>)> {
    use base64::Engine;
    let (mime, data) = src.strip_prefix("data:")?.split_once(";base64,")?;
    Some((mime, base64::engine::general_purpose::STANDARD.decode(data).ok()?))
}
pub fn data_url(b: &[u8]) -> Option<String> {
    use base64::Engine;
    let mime = match b { [0x89, b'P', ..] => "image/png", [0xff, 0xd8, ..] => "image/jpeg", [b'G', b'I', b'F', ..] => "image/gif", [b'B', b'M', ..] => "image/bmp", _ => return None };
    Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(b)))
}
/// Joins neighbours that look the same.
pub fn push_text(runs: &mut Vec<Run>, look: &Run, t: &str) {
    if t.is_empty() { return }
    if let Some(l) = runs.last_mut() {
        if !l.t.is_empty() && l.f.is_none() && l.br.is_none() && l.obj.is_none() && l.note.is_none() && l.math.is_none() {
            let was = std::mem::take(&mut l.t);
            let same = *l == Run { t: String::new(), ..look.clone() };
            l.t = was;
            if same { l.t.push_str(t); return }
        }
    }
    runs.push(Run { t: t.into(), ..look.clone() });
}
/// Turns rows of (right edge, starts a merge down, continues a merge down, cell) into a table with spans.
pub fn grid(rows: Vec<Vec<(f32, bool, bool, Cell)>>, left: f32) -> Table {
    let mut edges: Vec<f32> = rows.iter().flatten().map(|c| c.0).collect();
    edges.sort_by(f32::total_cmp);
    edges.dedup_by(|a, b| (*a - *b).abs() < 1.5);
    let near = |x: f32| edges.iter().position(|e| (e - x).abs() < 1.6).unwrap_or(0);
    let mut cols = vec![]; let mut at = left;
    for e in &edges { cols.push((e - at).max(4.0)); at = *e; }
    let mut out: Vec<Vec<(usize, bool, Cell)>> = vec![];
    for r in rows {
        let mut from = 0; let mut row: Vec<(usize, bool, Cell)> = vec![];
        for (x, first, cont, mut c) in r {
            let to = near(x) + 1; let n = to.saturating_sub(from).max(1);
            if cont && !first {
                // grow the cell above
                for up in out.iter_mut().rev() { if let Some(k) = up.iter_mut().find(|k| k.0 == from) { if !k.1 { k.2.rs = Some(k.2.rs.unwrap_or(1) + 1); break } } }
                row.push((from, true, Cell::default()));
            } else { if n > 1 { c.cs = Some(n as u32); } if c.blocks.is_empty() { c.blocks.push(Block::P(Para::default())); } row.push((from, false, c)); }
            from = to;
        }
        out.push(row);
    }
    Table { cols, border: Some("grid".into()), rows: out.into_iter().map(|r| r.into_iter().filter(|c| !c.1).map(|c| c.2).collect()).collect(), ..Default::default() }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn t(s: &str) -> Run { Run { t: s.into(), ..Default::default() } }
    pub fn sample() -> Doc {
        let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
        let mut d = Doc { styles: vec![
            Style { id: "Normal".into(), name: "Normal".into(), font: Some("Calibri".into()), size: Some(11.0), sa: Some(8.0), ..Default::default() },
            Style { id: "Heading1".into(), name: "heading 1".into(), size: Some(20.0), color: Some("#14624f".into()), ol: Some(0), ..Default::default() }], ..Default::default() };
        d.objs.insert("o1".into(), Obj { kind: "image".into(), w: 100.0, h: 50.0, wrap: "inline".into(), alt: "Dot".into(), src: png.into(), ..Default::default() });
        d.notes.insert("f1".into(), Note { kind: "footnote".into(), runs: vec![t("See the ledger.")], ..Default::default() });
        let c = |s: &str| Cell { blocks: vec![Block::P(Para { runs: vec![t(s)], ..Default::default() })], ..Default::default() };
        d.blocks = vec![
            Block::P(Para { style: Some("Heading1".into()), runs: vec![t("Survey")], ..Default::default() }),
            Block::P(Para { align: Some("center".into()), sb: Some(6.0), il: Some(36.0), runs: vec![t("plain "), Run { t: "bold {x} \\ ".into(), b: Some(true), ..Default::default() }, Run { t: "red\tbig".into(), color: Some("#c0392b".into()), size: Some(15.0), i: Some(true), u: Some("solid".into()), hl: Some("#ffe08a".into()), font: Some("Georgia".into()), ..Default::default() }, Run { br: Some("line".into()), ..Default::default() }, t("\u{062f}\u{0631} \u{1f4c4}"), Run { note: Some("f1".into()), ..Default::default() }], ..Default::default() }),
            Block::P(Para { list: Some("bullet".into()), lid: Some(1), runs: vec![t("dot")], ..Default::default() }),
            Block::P(Para { list: Some("decimal".into()), lid: Some(2), runs: vec![t("one")], ..Default::default() }),
            Block::P(Para { list: Some("decimal".into()), lid: Some(2), lvl: 1, runs: vec![t("deeper")], ..Default::default() }),
            Block::Table(Table { cols: vec![100.0, 80.0, 60.0], border: Some("grid".into()), rows: vec![
                vec![Cell { cs: Some(2), shade: Some("#dfe8e3".into()), ..c("wide") }, Cell { rs: Some(2), ..c("tall") }], vec![c("a"), c("b")]], ..Default::default() }),
            Block::P(Para { runs: vec![Run { t: "site".into(), href: Some("https://example.com/?a=1&b=2".into()), ..Default::default() }, Run { obj: Some("o1".into()), ..Default::default() }], ..Default::default() }),
            Block::P(Para { pb: true, runs: vec![t("last")], ..Default::default() }),
        ];
        d.page = Page { w: 792.0, h: 612.0, ml: 54.0, ..Default::default() };
        d.hdr = vec![Block::P(Para { runs: vec![t("Head")], ..Default::default() })];
        d.ftr = vec![Block::P(Para { runs: vec![t("Page "), Run { f: Some("PAGE".into()), t: "1".into(), ..Default::default() }], ..Default::default() })];
        d.meta.title = "A & B".into();
        d
    }
    fn words(b: &[Block]) -> Vec<String> { b.iter().flat_map(|b| match b { Block::P(p) => vec![p.runs.iter().map(|r| if r.br.is_some() { "\n" } else { &r.t }).collect()], Block::Table(t) => t.rows.iter().flatten().flat_map(|c| words(&c.blocks)).collect() }).collect() }
    fn same(d: &Doc, g: &Doc) {
        assert_eq!(words(&g.blocks), words(&d.blocks));
        assert_eq!((g.page.w, g.page.h, g.page.ml), (792.0, 612.0, 54.0));
        assert_eq!((words(&g.hdr), words(&g.ftr)[0].starts_with("Page ")), (words(&d.hdr), true));
        assert!(matches!(&g.ftr[0], Block::P(p) if p.runs.iter().any(|r| r.f.as_deref() == Some("PAGE"))));
        assert_eq!(g.meta.title, "A & B");
        assert_eq!(g.notes.values().next().map(|n| n.runs[0].t.as_str()), Some("See the ledger."));
        assert_eq!(g.objs.len(), 1);
        assert_eq!((g.objs.values().next().unwrap().w.round(), &g.objs.values().next().unwrap().src), (100.0, &d.objs["o1"].src));
        let p = |i: usize| if let Block::P(p) = &g.blocks[i] { p.clone() } else { panic!("not a paragraph") };
        assert_eq!(p(0).style.as_deref(), Some("Heading1"));
        assert_eq!((p(1).align.as_deref(), p(1).il, p(1).sb), (Some("center"), Some(36.0), Some(6.0)));
        assert_eq!(p(1).runs.iter().find(|r| r.t.contains("bold")).unwrap().b, Some(true));
        let r = p(1).runs.iter().find(|r| r.t.contains("big")).unwrap().clone();
        assert_eq!((r.color.as_deref(), r.size, r.i, r.u.as_deref(), r.font.as_deref()), (Some("#c0392b"), Some(15.0), Some(true), Some("solid"), Some("Georgia")));
        assert_eq!((p(2).list.as_deref(), p(3).list.as_deref(), p(4).lvl), (Some("bullet"), Some("decimal"), 1));
        if let Block::Table(t) = &g.blocks[5] { assert_eq!((t.cols.len(), t.rows[0][0].cs, t.rows[0][1].rs, t.rows[0][0].shade.as_deref()), (3, Some(2), Some(2), Some("#dfe8e3"))) } else { panic!("no table") }
        assert_eq!(p(6).runs[0].href.as_deref(), Some("https://example.com/?a=1&b=2"));
        assert!(p(7).pb);
    }
    #[test]
    fn rich_text_comes_back() { let d = sample(); same(&d, &rtf::read(&rtf::write(&d)).unwrap().doc); }
    #[test]
    fn opendocument_comes_back() { let d = sample(); same(&d, &odt::read(&odt::write(&d).unwrap()).unwrap().doc); }
    #[test]
    fn a_password_locks_and_opens() {
        let secret = b"PK the whole file, longer than one block of sixteen bytes".repeat(200);
        let shut = lock::shut(&secret, "l\u{e9}dger 7").unwrap();
        assert!(!shut.windows(9).any(|w| w == b"the whole"));
        assert_eq!(lock::open(&shut, "l\u{e9}dger 7").unwrap(), secret);
        assert!(lock::open(&shut, "wrong").is_err());
    }
}
