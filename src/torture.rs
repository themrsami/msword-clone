//! Damaged files must give a clear message, never a crash or a hang.
//! TORTURE=folder cargo test torture -- --nocapture
use std::io::{Read, Write};
use std::time::{Duration, Instant};

thread_local! { static AT: std::cell::RefCell<String> = const { std::cell::RefCell::new(String::new()) }; }
struct Rng(u64);
impl Rng {
    fn n(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17;
        (self.0 % n.max(1) as u64) as usize
    }
}
const ODD: [&str; 14] = ["", "-1", "0", "99999999999999999999", "-2147483648", "4294967296", "NaN", "1e999", "abc", "٣", "#GGGGGG", "éé", "auto", "0.0000001"];

/// Changes the text of an XML part: odd values, lost or repeated pieces, wrong nesting.
fn spoil_xml(x: &str, r: &mut Rng) -> String {
    let mut s = x.to_string();
    for _ in 0..1 + r.n(6) {
        if s.is_empty() { break }
        let mut at = r.n(s.len());
        while !s.is_char_boundary(at) { at -= 1; }
        match r.n(5) {
            0 | 1 => if let Some(a) = s[at..].find("=\"").map(|i| at + i + 2) { if let Some(b) = s[a..].find('"') { s.replace_range(a..a + b, ODD[r.n(ODD.len())]); } },
            2 => if let Some(a) = s[at..].find('<').map(|i| at + i) { if let Some(b) = s[a..].find('>') { s.replace_range(a..=a + b, ""); } },
            3 => if let Some(a) = s[at..].find('<').map(|i| at + i) { if let Some(b) = s[a..].find('>') { let t = s[a..=a + b].repeat(1 + r.n(40)); s.insert_str(a, &t); } },
            _ => s.truncate(at),
        }
    }
    s
}
fn spoil(b: &[u8], r: &mut Rng) -> Vec<u8> {
    if r.n(4) > 0 {
        if let Ok(mut z) = zip::ZipArchive::new(std::io::Cursor::new(b)) {
            let mut w = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
            let hit = r.n(z.len());
            let main = r.n(2) == 0;
            for i in 0..z.len() {
                let Ok(mut f) = z.by_index(i) else { continue };
                let name = f.name().to_string();
                let mut d = vec![];
                let _ = f.read_to_end(&mut d);
                let chosen = if main { name == "word/document.xml" || name == "content.xml" } else { i == hit };
                if chosen {
                    if r.n(12) == 0 { continue }
                    if let Ok(x) = std::str::from_utf8(&d) { d = spoil_xml(x, r).into_bytes(); } else { d.truncate(r.n(d.len())); }
                }
                let _ = w.start_file(name, zip::write::SimpleFileOptions::default());
                let _ = w.write_all(&d);
            }
            return w.finish().map(|c| c.into_inner()).unwrap_or_default();
        }
    }
    let mut v = b.to_vec();
    for _ in 0..1 + r.n(20) { if v.is_empty() { break } let i = r.n(v.len()); if r.n(8) == 0 { v.truncate(i) } else { v[i] = r.n(256) as u8 } }
    v
}
fn read(ext: &str, b: &[u8]) -> Result<crate::docx_read::Loaded, String> {
    match ext { "rtf" => crate::other::rtf::read(b), "odt" => crate::other::odt::read(b), "doc" => crate::other::doc::read(b), _ => crate::docx_read::read(b) }
}
#[test]
fn torture() {
    let Ok(dir) = std::env::var("TORTURE") else { return };
    let files: Vec<_> = std::fs::read_dir(dir).unwrap().flatten().filter_map(|e| {
        let p = e.path(); let x = p.extension()?.to_str()?.to_lowercase();
        (matches!(x.as_str(), "docx" | "rtf" | "odt" | "doc") && e.metadata().ok()?.len() < 400_000).then(|| (p.file_name().unwrap().to_string_lossy().into_owned(), x, std::fs::read(&p).unwrap()))
    }).collect();
    let end = Instant::now() + Duration::from_secs(std::env::var("SECS").ok().and_then(|s| s.parse().ok()).unwrap_or(40));
    std::panic::set_hook(Box::new(|p| if let Some(l) = p.location() { AT.with(|a| *a.borrow_mut() = format!("{}:{}", l.file(), l.line())) }));
    let found = std::sync::Mutex::new(std::collections::BTreeMap::<String, (usize, String)>::new());
    let count = std::sync::atomic::AtomicUsize::new(0);
    let opened = std::sync::atomic::AtomicUsize::new(0);
    std::thread::scope(|s| for t in 0..4u64 {
        let (files, found, count, opened) = (&files, &found, &count, &opened);
        std::thread::Builder::new().stack_size(8 << 20).spawn_scoped(s, move || {
            let mut k = t;
            while Instant::now() < end {
                k += 4;
                let mut r = Rng(0x9E37_79B9 ^ (k + 1).wrapping_mul(0x2545_F491_4F6C_DD1D));
                let (name, ext, b) = &files[r.n(files.len())];
                let bad = spoil(b, &mut r);
                let t0 = Instant::now();
                let out = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| match read(ext, &bad) {
                    Ok(l) => { opened.fetch_add(1, std::sync::atomic::Ordering::Relaxed); crate::docx_write::write(&l.doc).and_then(|b| crate::docx_read::read(&b)).map(|_| ()).map_err(|e| format!("opened, but what it saved can't be read: {e}")) }
                    Err(e) if e.trim().is_empty() => Err("empty message".into()),
                    Err(_) => Ok(()),
                }));
                count.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let what = match out {
                    Err(p) => format!("PANIC at {} {}", AT.with(|a| a.borrow().clone()), p.downcast_ref::<String>().cloned().or(p.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default()),
                    Ok(Err(e)) => e,
                    Ok(Ok(())) if t0.elapsed() > Duration::from_secs(4) => format!("slow {:?}", t0.elapsed().as_secs()),
                    _ => continue,
                };
                let mut f = found.lock().unwrap();
                let e = f.entry(what.chars().take(110).collect()).or_insert((0, format!("{name} #{k}")));
                e.0 += 1;
            }
        }).unwrap();
    });
    let _ = std::panic::take_hook();
    let f = found.into_inner().unwrap();
    println!("{} damaged files, {} still opened", count.into_inner(), opened.into_inner());
    for (w, (n, at)) in &f { println!("{n}x {w}   first: {at}"); }
    assert!(f.is_empty());
}
