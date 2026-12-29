//! Reads the text, common formatting and tables of Word 97-2003 files.
use super::push_text;
use crate::docx_read::Loaded;
use crate::model::*;
use std::io::{Cursor, Read};

fn u16(b: &[u8], i: usize) -> usize { b.get(i..i + 2).map(|v| u16::from_le_bytes([v[0], v[1]]) as usize).unwrap_or(0) }
fn u32(b: &[u8], i: usize) -> usize { b.get(i..i + 4).map(|v| u32::from_le_bytes([v[0], v[1], v[2], v[3]]) as usize).unwrap_or(0) }

/// Each formatting instruction: its code and its value.
fn sprms(mut b: &[u8], mut f: impl FnMut(usize, &[u8])) {
    while b.len() >= 3 {
        let op = u16(b, 0);
        let (skip, n) = match op >> 13 { 0 | 1 => (2, 1), 2 | 4 | 5 => (2, 2), 3 => (2, 4), 7 => (2, 3), _ => if op == 0xd608 { (4, u16(b, 2).saturating_sub(1)) } else { (3, b[2] as usize) } };
        let Some(v) = b.get(skip..skip + n) else { return };
        f(op, v);
        b = &b[skip + n..];
    }
}
/// Stretches of the file and the instructions for each.
fn pages(word: &[u8], table: &[u8], at: usize, para: bool) -> Vec<(usize, usize, usize, Vec<u8>)> {
    let (fc, lcb) = (u32(word, at), u32(word, at + 4));
    let Some(plc) = table.get(fc..fc.saturating_add(lcb)) else { return vec![] };
    let n = lcb.saturating_sub(4) / 8;
    let mut out = vec![];
    for i in 0..n {
        let pn = u32(plc, (n + 1) * 4 + i * 4) & 0x3f_ffff;
        let Some(p) = word.get(pn * 512..pn * 512 + 512) else { continue };
        let runs = p[511] as usize;
        for r in 0..runs {
            let (a, b) = (u32(p, r * 4), u32(p, r * 4 + 4));
            let o = p.get((runs + 1) * 4 + r * if para { 13 } else { 1 }).copied().unwrap_or(0) as usize * 2;
            let (mut style, mut g) = (0, vec![]);
            if o > 0 && o < 511 {
                if para {
                    let (from, len) = if p[o] == 0 { (o + 2, p[o + 1] as usize * 2) } else { (o + 1, p[o] as usize * 2 - 1) };
                    if let Some(x) = p.get(from..(from + len).min(511)).filter(|x| x.len() >= 2) { style = u16(x, 0); g = x[2..].to_vec(); }
                } else { g = p.get(o + 1..(o + 1 + p[o] as usize).min(511)).unwrap_or(&[]).to_vec(); }
            }
            out.push((a, b, style, g));
        }
    }
    out.sort_by_key(|x| x.0);
    out
}
fn at(l: &[(usize, usize, usize, Vec<u8>)], fc: usize) -> Option<&(usize, usize, usize, Vec<u8>)> {
    let i = l.partition_point(|x| x.0 <= fc);
    l.get(i.checked_sub(1)?).filter(|x| fc < x.1)
}

pub fn read(file: &[u8]) -> Result<Loaded, String> {
    let bad = || "This old Word file is damaged or too old to read. Open it in Word and save it as .docx.".to_string();
    let mut c = cfb::CompoundFile::open(Cursor::new(file)).map_err(|_| bad())?;
    let mut word = vec![];
    c.open_stream("/WordDocument").and_then(|mut s| s.read_to_end(&mut word)).map_err(|_| bad())?;
    if u16(&word, 0) != 0xa5ec || u16(&word, 2) < 0xc1 { return Err(bad()) }
    let flags = u16(&word, 10);
    if flags & 0x100 != 0 { return Err("This old Word file has a password. Open it in Word, remove the password, and save it as .docx.".into()) }
    let mut table = vec![];
    c.open_stream(if flags & 0x200 != 0 { "/1Table" } else { "/0Table" }).and_then(|mut s| s.read_to_end(&mut table)).map_err(|_| bad())?;
    let total = u32(&word, 0x4c);
    let clx = table.get(u32(&word, 0x1a2)..).ok_or_else(bad)?;
    let mut i = 0;
    while clx.get(i) == Some(&1) { i += 3 + u16(clx, i + 1); }
    if clx.get(i) != Some(&2) { return Err(bad()) }
    let len = u32(clx, i + 1);
    let plc = clx.get(i + 5..i + 5 + len).ok_or_else(bad)?;
    let n = len.saturating_sub(4) / 12;
    let (chars, paras) = (pages(&word, &table, 0xfa, false), pages(&word, &table, 0x102, true));

    let mut d = Doc::default();
    let (mut runs, mut cell, mut cells, mut rows): (Vec<Run>, Vec<Block>, Vec<Cell>, Vec<Vec<Cell>>) = Default::default();
    let mut field: Vec<bool> = vec![]; // true while inside the hidden half of a field
    let mut lost_pics = false;
    let (mut hi, mut look, mut look_to) = (0u32, Run::default(), (0, 0));
    fn close(rows: &mut Vec<Vec<Cell>>, d: &mut Doc) {
        if rows.is_empty() { return }
        let k = rows.iter().map(|r| r.len()).max().unwrap_or(1).max(1);
        for r in rows.iter_mut() { if let (true, Some(l)) = (r.len() < k, r.len().checked_sub(1)) { r[l].cs = Some((k - l) as u32); } }
        d.blocks.push(Block::Table(Table { cols: vec![450.0 / k as f32; k], border: Some("grid".into()), rows: std::mem::take(rows), ..Default::default() }));
    }
    for p in 0..n {
        let (cp, next) = (u32(plc, p * 4), u32(plc, p * 4 + 4).min(total));
        let raw = u32(plc, (n + 1) * 4 + p * 8 + 2);
        let (small, start) = (raw & 0x4000_0000 != 0, if raw & 0x4000_0000 != 0 { (raw & 0x3fff_ffff) / 2 } else { raw });
        for k in 0..next.saturating_sub(cp) {
            let fc = start + if small { k } else { k * 2 };
            let c = if small { let b = word.get(fc).copied().unwrap_or(0); if (0x80..0xa0).contains(&b) { super::rtf::ansi(b) } else { b as char } } else {
                let v = u16(&word, fc) as u32;
                if (0xd800..0xdc00).contains(&v) { hi = v; continue }
                if (0xdc00..0xe000).contains(&v) && hi > 0 { let u = 0x10000 + ((hi - 0xd800) << 10) + v - 0xdc00; hi = 0; char::from_u32(u).unwrap_or(' ') } else { char::from_u32(v).unwrap_or(' ') }
            };
            match c { '\u{13}' => { field.push(true); continue } '\u{14}' => { if let Some(f) = field.last_mut() { *f = false } continue } '\u{15}' => { field.pop(); continue } _ => {} }
            if field.iter().any(|f| *f) { continue }
            if fc < look_to.0 || fc >= look_to.1 {
                look = Run::default();
                if let Some(x) = at(&chars, fc) {
                    look_to = (x.0, x.1);
                    sprms(&x.3, |op, v| { let on = v.first().is_some_and(|v| *v == 1 || *v == 0x81); match op {
                        0x0835 => look.b = Some(on), 0x0836 => look.i = Some(on), 0x0837 => look.s = on.then_some(true), 0x083a => look.sc = on.then_some(true), 0x083b => look.caps = on.then_some(true), 0x083c => look.hide = on.then_some(true),
                        0x2a3e => look.u = (v[0] != 0).then(|| "solid".into()), 0x2a48 => look.va = match v[0] { 1 => Some("sup".into()), 2 => Some("sub".into()), _ => None },
                        0x4a43 => look.size = Some(u16(v, 0) as f32 / 2.0).filter(|s| *s >= 1.0), 0x6870 => if v[3] == 0 { look.color = Some(format!("#{:02x}{:02x}{:02x}", v[0], v[1], v[2])) },
                        _ => {} } });
                } else { look_to = (0, 0) }
            }
            match c {
                '\r' | '\u{7}' | '\u{c}' => {
                    let mut p = Para { runs: std::mem::take(&mut runs), ..Default::default() };
                    let (mut inside, mut end) = (false, false);
                    if let Some(x) = at(&paras, fc) {
                        if (1..=9).contains(&x.2) { p.style = Some(format!("Heading{}", x.2)); }
                        sprms(&x.3, |op, v| match op {
                            0x2403 | 0x2461 => p.align = match v[0] { 1 => Some("center".into()), 2 => Some("right".into()), 3 => Some("justify".into()), _ => None },
                            0x2416 => inside = v[0] != 0, 0x2417 => end = v[0] != 0, 0x2407 => p.pb = v[0] != 0,
                            0x840f | 0x845e => p.il = Some(u16(v, 0) as u16 as i16 as f32 / 20.0), 0x840e | 0x845d => p.ir = Some(u16(v, 0) as u16 as i16 as f32 / 20.0), 0x8411 | 0x8460 => p.fi = Some(u16(v, 0) as u16 as i16 as f32 / 20.0),
                            0xa413 => p.sb = Some(u16(v, 0) as f32 / 20.0), 0xa414 => p.sa = Some(u16(v, 0) as f32 / 20.0),
                            0x460b => if u16(v, 0) != 0 { p.list = Some("bullet".into()); }, 0x260a => p.lvl = v[0].min(8),
                            _ => {} });
                    }
                    if end { rows.push(std::mem::take(&mut cells)); cell.clear(); continue }
                    if inside || c == '\u{7}' { cell.push(Block::P(p)); if c == '\u{7}' { cells.push(Cell { blocks: std::mem::take(&mut cell), ..Default::default() }); } continue }
                    close(&mut rows, &mut d);
                    let brk = c == '\u{c}';
                    d.blocks.push(Block::P(p));
                    if brk { d.blocks.push(Block::P(Para { pb: true, ..Default::default() })); }
                }
                '\u{b}' => runs.push(Run { br: Some("line".into()), ..Default::default() }),
                '\u{1}' | '\u{8}' => lost_pics = true,
                '\u{1e}' => push_text(&mut runs, &look, "\u{2011}"), '\u{1f}' => push_text(&mut runs, &look, "\u{ad}"),
                '\t' => push_text(&mut runs, &look, "\t"),
                c if c < ' ' => {}
                c => push_text(&mut runs, &look, c.encode_utf8(&mut [0; 4])),
            }
        }
    }
    close(&mut rows, &mut d);
    if !runs.is_empty() { d.blocks.push(Block::P(Para { runs, ..Default::default() })); }
    // A page break holds an empty paragraph: give the break to the text after it instead.
    let mut i = 0;
    while i + 1 < d.blocks.len() {
        let empty = matches!(&d.blocks[i], Block::P(p) if p.pb && p.runs.is_empty());
        if let (true, Block::P(q)) = (empty, &mut d.blocks[i + 1]) { q.pb = true; d.blocks.remove(i); }
        i += 1;
    }
    let mut lost = vec!["Fonts, page setup, headers and footers of the old .doc format".to_string()];
    if lost_pics { lost.push("Pictures and drawings".into()); }
    Ok(Loaded { doc: d, lost })
}
