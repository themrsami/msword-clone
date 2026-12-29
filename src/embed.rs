//! Things kept whole inside a document: Excel sheets and attached files.
use crate::docx_read::{xml, El};
use serde_json::{json, Value};
use std::fmt::Write as _;
use std::io::{Cursor, Read, Write};

const M: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const P: &str = "http://schemas.openxmlformats.org/package/2006";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";

fn esc(s: &str) -> String { s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;") }
pub fn letter(i: usize) -> String { if i > 25 { letter(i / 26 - 1) + &letter(i % 26) } else { ((b'A' + i as u8) as char).to_string() } }

/// A workbook with one sheet. Each entry is what was typed; `vals` holds what the formulas came to.
pub fn book(cells: &Value, vals: &Value) -> Option<Vec<u8>> {
    let mut x = String::new();
    for (r, row) in cells.as_array()?.iter().enumerate() {
        let _ = write!(x, "<row r=\"{}\">", r + 1);
        for (c, v) in row.as_array()?.iter().enumerate() {
            let (v, at) = (v.as_str().unwrap_or(""), format!("{}{}", letter(c), r + 1));
            let number = |s: &str| s.replace(',', "").trim().parse::<f64>().ok().filter(|v| v.is_finite());
            if v.is_empty() { continue }
            if let Some(f) = v.strip_prefix('=') {
                let was = vals[r][c].as_str().and_then(number).map(|v| format!("<v>{v}</v>")).unwrap_or_default();
                let _ = write!(x, "<c r=\"{at}\"><f>{}</f>{was}</c>", esc(f));
            } else if let Some(n) = number(v) { let _ = write!(x, "<c r=\"{at}\"><v>{n}</v></c>"); }
            else { let _ = write!(x, "<c r=\"{at}\" t=\"inlineStr\"><is><t xml:space=\"preserve\">{}</t></is></c>", esc(v)); }
        }
        x.push_str("</row>");
    }
    workbook(&x)
}
pub fn workbook(rows: &str) -> Option<Vec<u8>> {
    let ct = "application/vnd.openxmlformats-officedocument.spreadsheetml";
    let files = [
        ("[Content_Types].xml", format!("{HEAD}<Types xmlns=\"{P}/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"{ct}.sheet.main+xml\"/><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"{ct}.worksheet+xml\"/></Types>")),
        ("_rels/.rels", format!("{HEAD}<Relationships xmlns=\"{P}/relationships\"><Relationship Id=\"rId1\" Type=\"{REL}/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>")),
        ("xl/workbook.xml", format!("{HEAD}<workbook xmlns=\"{M}\" xmlns:r=\"{REL}\"><sheets><sheet name=\"Sheet1\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>")),
        ("xl/_rels/workbook.xml.rels", format!("{HEAD}<Relationships xmlns=\"{P}/relationships\"><Relationship Id=\"rId1\" Type=\"{REL}/worksheet\" Target=\"worksheets/sheet1.xml\"/></Relationships>")),
        ("xl/worksheets/sheet1.xml", format!("{HEAD}<worksheet xmlns=\"{M}\"><sheetData>{rows}</sheetData></worksheet>")),
    ];
    let mut z = zip::ZipWriter::new(Cursor::new(vec![]));
    for (n, b) in files { z.start_file(n, zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated)).ok()?; z.write_all(b.as_bytes()).ok()?; }
    Some(z.finish().ok()?.into_inner())
}

fn words(e: &El, out: &mut String) { for k in e.els() { if k.name == "t" { out.push_str(&k.text()) } else if k.name != "rPh" { words(k, out) } } }
/// The first sheet of a workbook, as typed and as worked out.
pub fn read_book(b: &[u8]) -> Option<Value> {
    let mut z = zip::ZipArchive::new(Cursor::new(b)).ok()?;
    let mut text = |n: &str| { let f = z.by_name(n).ok()?; let mut s = String::new(); f.take(40 << 20).read_to_string(&mut s).ok()?; Some(s) };
    let shared: Vec<String> = text("xl/sharedStrings.xml").and_then(|s| xml(&s).ok()).map(|r| r.find("sst").unwrap_or(&r).els().filter(|k| k.name == "si").map(|k| { let mut s = String::new(); words(k, &mut s); s }).collect()).unwrap_or_default();
    // The sheet listed first is the one shown, whatever its file is called.
    let first = (|| { let w = xml(&text("xl/workbook.xml")?).ok()?; let id = w.find("sheet")?.at("r:id")?.to_string(); let r = xml(&text("xl/_rels/workbook.xml.rels")?).ok()?; let root = r.find("Relationships").unwrap_or(&r); let t = root.els().find(|k| k.at("Id") == Some(&id))?.at("Target")?.to_string(); Some(match t.strip_prefix('/') { Some(t) => t.to_string(), None => format!("xl/{t}") }) })();
    let sheet = xml(&text(first.as_deref().unwrap_or("xl/worksheets/sheet1.xml"))?).ok()?;
    let (mut cells, mut vals): (Vec<Vec<String>>, Vec<Vec<String>>) = (vec![], vec![]);
    for r in sheet.find("sheetData")?.els().take(500) {
        for c in r.els() {
            let at = c.at("r").unwrap_or("A1"); let split = at.find(|k: char| k.is_ascii_digit())?;
            let (x, y) = (at[..split].bytes().fold(0usize, |a, k| a * 26 + (k - b'A') as usize + 1) - 1, at[split..].parse::<usize>().ok()? - 1);
            if x > 25 || y >= 500 { continue }
            let v = c.get("v").map(|v| v.text()).unwrap_or_default();
            let v = match c.at("t") { Some("s") => v.parse::<usize>().ok().and_then(|i| shared.get(i).cloned()).unwrap_or_default(), Some("inlineStr") => { let mut s = String::new(); words(c, &mut s); s } Some("b") => if v == "1" { "TRUE".into() } else { "FALSE".into() }, _ => v };
            let typed = c.get("f").map(|f| f.text()).filter(|f| !f.is_empty()).map(|f| format!("={f}")).unwrap_or(v.clone());
            for (g, t) in [(&mut cells, typed), (&mut vals, v)] { while g.len() <= y { g.push(vec![]) } while g[y].len() <= x { g[y].push(String::new()) } g[y][x] = t; }
        }
    }
    let w = cells.iter().map(|r| r.len()).max().filter(|w| *w > 0)?;
    for g in [&mut cells, &mut vals] { for r in g.iter_mut() { r.resize(w, String::new()) } }
    Some(json!({ "cells": cells, "vals": vals }))
}

/// Any file, in the wrapper Word uses for "Create from File".
pub fn package(name: &str, data: &[u8]) -> Option<Vec<u8>> {
    let safe: String = name.chars().map(|c| if c.is_ascii() && !c.is_control() { c } else { '_' }).collect();
    let mut b: Vec<u8> = vec![2, 0];
    for s in [&safe, &safe] { b.extend(s.as_bytes()); b.push(0); }
    b.extend([0, 0, 3, 0]); b.extend((safe.len() as u32 + 1).to_le_bytes()); b.extend(safe.as_bytes()); b.push(0);
    b.extend((data.len() as u32).to_le_bytes()); b.extend(data);
    // The same three names again in full Unicode.
    for _ in 0..3 { let w: Vec<u16> = name.encode_utf16().collect(); b.extend((w.len() as u32).to_le_bytes()); for c in w { b.extend(c.to_le_bytes()) } }
    let mut f = cfb::CompoundFile::create_with_version(cfb::Version::V3, Cursor::new(vec![])).ok()?;
    f.set_storage_clsid("/", uuid::Uuid::from_u128(0x0003000C_0000_0000_C000_000000000046)).ok()?;
    let mut s = f.create_stream("/\u{1}Ole10Native").ok()?;
    s.write_all(&(b.len() as u32).to_le_bytes()).ok()?; s.write_all(&b).ok()?; drop(s);
    f.flush().ok()?;
    Some(f.into_inner().into_inner())
}
/// The name and contents of an attached file.
pub fn unpack(b: &[u8]) -> Option<(String, Vec<u8>)> {
    let mut f = cfb::CompoundFile::open(Cursor::new(b)).ok()?;
    let mut v = vec![]; f.open_stream("/\u{1}Ole10Native").ok()?.read_to_end(&mut v).ok()?;
    let word = |at: usize, v: &[u8]| Some(u32::from_le_bytes(v.get(at..at + 4)?.try_into().ok()?) as usize);
    let mut at = 6; let mut text = || { let n = v.get(at..)?.iter().position(|c| *c == 0)?; let s = String::from_utf8_lossy(&v[at..at + n]).into_owned(); at += n + 1; Some(s) };
    let name = text()?; text()?;
    at += 4; let n = word(at, &v)?; at += 4 + n;
    let n = word(at, &v)?; let data = v.get(at + 4..at + 4 + n)?.to_vec();
    let mut end = at + 4 + n; let mut wide = || { let n = word(end, &v)?; let s: Vec<u16> = v.get(end + 4..end + 4 + n * 2)?.chunks(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect(); end += 4 + n * 2; String::from_utf16(&s).ok() };
    let _ = wide(); let full = wide().filter(|s| !s.is_empty()).map(|s| s.rsplit(['\\', '/']).next().unwrap_or("").to_string());
    Some((full.unwrap_or(name.rsplit(['\\', '/']).next().unwrap_or("file").to_string()), data))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sheets_and_files_come_back() {
        let (c, v) = (json!([["Item", "2"], ["Sum", "=B1*3"]]), json!([["Item", "2"], ["Sum", "6"]]));
        assert_eq!(read_book(&book(&c, &v).unwrap()).unwrap(), json!({ "cells": c, "vals": v }));
        assert_eq!(unpack(&package("نقشہ plan.txt", b"hello").unwrap()).unwrap(), ("نقشہ plan.txt".to_string(), b"hello".to_vec()));
        assert_eq!((letter(0), letter(27)), ("A".into(), "AB".into()));
    }
}
