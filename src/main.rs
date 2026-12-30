#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod browse;
mod embed;
mod mail;
mod words;
#[cfg(test)]
mod torture;
mod docx_read;
mod docx_write;
mod math;
mod model;
mod other;
mod store;

use base64::Engine;
use model::Doc;
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{atomic::{AtomicU32, Ordering}, Mutex};
use store::{explain, write_safely, Recent, Store};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

struct App {
    store: Store,
    /// Files the person chose. The page can only read or write these.
    allowed: Mutex<HashSet<PathBuf>>,
    /// What each new window should open.
    start: Mutex<HashMap<String, Value>>,
    next: AtomicU32,
}
impl App {
    fn allow(&self, p: &str) {
        self.allowed.lock().unwrap().insert(PathBuf::from(p));
    }
    fn check(&self, p: &str) -> Result<PathBuf, String> {
        let b = PathBuf::from(p);
        let known = self.allowed.lock().unwrap().contains(&b) || self.store.recents().iter().any(|r| r.path == p);
        if known { Ok(b) } else { Err("Choose that file with Open or Save as first.".into()) }
    }
}

#[derive(Serialize)]
struct Opened {
    doc: Doc,
    lost: Vec<String>,
    path: String,
}

fn load(path: &Path, pass: Option<&str>) -> Result<Opened, String> {
    let mut bytes = std::fs::read(path).map_err(|e| explain(path, &e))?;
    // Old Word files and locked new ones share a container.
    let mut old = false;
    if bytes.starts_with(&[0xd0, 0xcf, 0x11, 0xe0]) {
        let c = cfb::CompoundFile::open(std::io::Cursor::new(&bytes)).ok();
        if c.as_ref().is_some_and(|c| c.exists("/EncryptedPackage")) {
            bytes = other::lock::open(&bytes, pass.ok_or("NEEDS PASSWORD")?)?;
        } else { old = c.is_some_and(|c| c.exists("/WordDocument")); }
    }
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let (doc, lost) = if matches!(ext.as_str(), "txt" | "md" | "csv" | "log") {
        let text = decode(&bytes);
        let blocks = text.lines().map(|l| model::Block::P(model::Para { runs: if l.is_empty() { vec![] } else { vec![model::Run { t: l.into(), ..Default::default() }] }, ..Default::default() })).collect();
        (Doc { blocks, ..Default::default() }, vec![])
    } else {
        let l = if old { other::doc::read(&bytes)? } else if bytes.starts_with(b"{\\rtf") { other::rtf::read(&bytes)? } else if ext == "odt" || ext == "ott" { other::odt::read(&bytes)? } else { docx_read::read(&bytes)? };
        (l.doc, l.lost)
    };
    Ok(Opened { doc, lost, path: path.to_string_lossy().into_owned() })
}
fn decode(b: &[u8]) -> String {
    match b {
        [0xff, 0xfe, r @ ..] => String::from_utf16_lossy(&r.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>()),
        [0xfe, 0xff, r @ ..] => String::from_utf16_lossy(&r.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect::<Vec<_>>()),
        _ => String::from_utf8_lossy(b).trim_start_matches('\u{feff}').into(),
    }
}

#[tauri::command]
async fn open_doc(app: State<'_, App>, path: String, password: Option<String>) -> Result<Opened, String> {
    let p = app.check(&path)?;
    let o = load(&p, password.as_deref())?;
    app.store.touch(&path);
    Ok(o)
}
#[tauri::command]
async fn save_doc(app: State<'_, App>, path: String, doc: Doc, password: Option<String>) -> Result<(), String> {
    let p = app.check(&path)?;
    let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let pass = password.filter(|p| !p.is_empty());
    let bytes = match ext.as_str() {
        "rtf" | "doc" | "odt" if pass.is_some() => return Err("Only Word files (.docx, .docm, .dotx) can have a password. Save as one of those, or remove the password.".into()),
        // Word has always opened Rich Text under the .doc name.
        "rtf" | "doc" => other::rtf::write(&doc),
        "odt" => other::odt::write(&doc)?,
        e => docx_write::write_as(&doc, e)?,
    };
    write_safely(&p, &match pass { Some(w) => other::lock::shut(&bytes, &w)?, None => bytes })?;
    app.store.touch(&path);
    Ok(())
}
#[tauri::command]
async fn save_text(app: State<'_, App>, path: String, text: String) -> Result<(), String> {
    write_safely(&app.check(&path)?, text.as_bytes())
}
#[tauri::command]
async fn read_csv(app: State<'_, App>, path: String) -> Result<Vec<Vec<String>>, String> {
    let p = app.check(&path)?;
    Ok(store::parse_csv(&decode(&std::fs::read(&p).map_err(|e| explain(&p, &e))?)))
}
/// A file to keep inside a document, up to 40 MB.
#[tauri::command]
async fn read_file(app: State<'_, App>, path: String) -> Result<Value, String> {
    let p = app.check(&path)?;
    if std::fs::metadata(&p).map_err(|e| explain(&p, &e))?.len() > 40 << 20 { return Err("That file is over 40 MB, too big to keep inside a document. Add a link to it instead.".into()) }
    let b = std::fs::read(&p).map_err(|e| explain(&p, &e))?;
    let sheet = p.extension().is_some_and(|e| e.eq_ignore_ascii_case("xlsx")).then(|| embed::read_book(&b)).flatten();
    Ok(serde_json::json!({ "name": p.file_name().map(|n| n.to_string_lossy().into_owned()), "data": base64::engine::general_purpose::STANDARD.encode(&b), "sheet": sheet }))
}
/// Save a copy of a file kept inside a document.
#[tauri::command]
async fn write_file(app: State<'_, App>, path: String, data: String) -> Result<(), String> {
    let p = app.check(&path)?;
    std::fs::write(&p, base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?).map_err(|e| explain(&p, &e))
}
#[tauri::command]
async fn synonyms(word: String) -> Option<Value> { words::look_up(&word) }
/// One draft for each person, into a folder chosen a moment ago.
#[tauri::command]
async fn write_drafts(app: State<'_, App>, dir: String, mails: Vec<mail::Mail>) -> Result<usize, String> {
    let d = app.check(&dir)?;
    mail::write_all(&d, &mails).map_err(|(p, e)| explain(&p, &e))
}
#[tauri::command]
async fn read_image(app: State<'_, App>, path: String) -> Result<String, String> {
    let p = app.check(&path)?;
    let b = std::fs::read(&p).map_err(|e| explain(&p, &e))?;
    if b.len() > 60 * 1024 * 1024 {
        return Err("That picture is over 60 MB. Make it smaller first.".into());
    }
    let mime = match p.extension().map(|e| e.to_string_lossy().to_lowercase()).as_deref() {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("bmp") => "image/bmp",
        Some("webp") => "image/webp",
        _ => "image/png",
    };
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(b)))
}

fn filters(kind: &str) -> (&'static str, &'static [&'static str]) {
    match kind {
        "docx" => ("Word document", &["docx"]),
        "dotx" => ("Word template", &["dotx"]),
        "docm" => ("Word document that may hold macros", &["docm"]),
        "doc" => ("Word 97-2003 document", &["doc"]),
        "model" => ("3D model", &["stl", "obj"]),
        "any" => ("Any file", &["*"]),
        "xlsx" => ("Excel workbook", &["xlsx"]),
        "rtf" => ("Rich Text", &["rtf"]),
        "odt" => ("OpenDocument text", &["odt"]),
        "folder" => ("Folder", &["*"]),
        "open" => ("Documents", &["docx", "docm", "dotx", "dotm", "doc", "rtf", "odt", "txt", "md"]),
        "pdf" => ("PDF", &["pdf"]),
        "txt" => ("Plain text", &["txt"]),
        "html" => ("Web page", &["html"]),
        "csv" => ("Recipient list", &["csv", "txt", "tsv"]),
        _ => ("Pictures", &["png", "jpg", "jpeg", "gif", "bmp", "webp"]),
    }
}
#[tauri::command]
async fn pick(window: WebviewWindow, app: State<'_, App>, kind: String, save: bool, name: Option<String>) -> Result<Option<String>, String> {
    if out_of_sight() { return Ok(None) }
    let (label, ext) = filters(&kind);
    let mut d = rfd::AsyncFileDialog::new().set_parent(&window).add_filter(label, ext);
    if let Some(n) = name {
        let p = Path::new(&n);
        if let Some(dir) = p.parent().filter(|d| d.is_dir()) {
            d = d.set_directory(dir);
        }
        d = d.set_file_name(p.file_name().map(|f| f.to_string_lossy().into_owned()).unwrap_or(n.clone()));
    }
    let f = if kind == "folder" { d.pick_folder().await } else if save { d.save_file().await } else { d.pick_file().await };
    Ok(f.map(|f| {
        let mut p = f.path().to_path_buf();
        if save && ext[0] != "*" && !p.extension().is_some_and(|e| ext.iter().any(|x| e.eq_ignore_ascii_case(x))) {
            let mut s = p.into_os_string();
            s.push(format!(".{}", ext[0]));
            p = s.into();
        }
        let s = p.to_string_lossy().into_owned();
        app.allow(&s);
        s
    }))
}

#[tauri::command]
fn places(app: AppHandle) -> Vec<(&'static str, String)> {
    let p = app.path();
    let mut l: Vec<_> = [("Desktop", p.desktop_dir()), ("Documents", p.document_dir()), ("Downloads", p.download_dir()), ("Pictures", p.picture_dir())].into_iter().filter_map(|(n, d)| d.ok().filter(|d| d.is_dir()).map(|d| (n, d.to_string_lossy().into_owned()))).collect();
    if let Ok(d) = std::env::var("OneDrive") { if Path::new(&d).is_dir() { l.push(("OneDrive", d)) } }
    l
}
/// Drives, asked for only when someone opens This PC: one that is asleep can take a while to answer.
#[tauri::command]
async fn drives() -> Vec<browse::Entry> {
    ('A'..='Z').filter(|c| *c > 'B').map(|c| format!("{c}:\\")).filter(|d| Path::new(d).is_dir()).map(|d| browse::Entry { name: format!("Drive {}", &d[..2]), path: d, dir: true, size: 0, time: 0 }).collect()
}
#[tauri::command]
async fn list_dir(dir: String, kind: String) -> Result<Vec<browse::Entry>, String> {
    let p = PathBuf::from(&dir);
    browse::list(&p, filters(&kind).1, kind == "folder").map_err(|e| if e.kind() == std::io::ErrorKind::PermissionDenied { "Windows won’t let you look in this folder.".into() } else { explain(&p, &e) })
}
#[tauri::command]
async fn make_dir(dir: String, name: String) -> Result<String, String> {
    if let Some(e) = browse::bad_name(&name) { return Err(e.replace("the file", "the folder").replace("A file", "A folder")) }
    let p = Path::new(&dir).join(name.trim());
    if p.exists() { return Err("There is already something with that name here.".into()) }
    std::fs::create_dir(&p).map_err(|e| explain(&p, &e))?;
    Ok(p.to_string_lossy().into_owned())
}
/// Settles on a file or folder picked in Modulus Writer's own window. From here on the page may use it.
#[tauri::command]
async fn choose(app: State<'_, App>, dir: String, name: String, kind: String, save: bool) -> Result<Value, String> {
    if kind == "folder" { if !Path::new(&dir).is_dir() { return Err("That folder isn’t there any more.".into()) } app.allow(&dir); return Ok(serde_json::json!({ "path": dir })) }
    Ok(match browse::resolve(Path::new(&dir), &name, filters(&kind).1, save)? {
        browse::Found::Folder(p) => serde_json::json!({ "folder": p.to_string_lossy() }),
        browse::Found::File(p) => { let s = p.to_string_lossy().into_owned(); app.allow(&s); serde_json::json!({ "path": s, "exists": save && p.exists() }) }
    })
}

#[tauri::command]
fn recents(app: State<App>) -> Vec<Recent> {
    app.store.recents()
}
#[tauri::command]
fn change_recent(app: State<App>, path: String, pin: Option<bool>) {
    app.store.change_recent(&path, pin)
}
#[tauri::command]
fn get_settings(app: State<App>) -> Value {
    let mut v = app.store.load("settings.json");
    if !v.is_object() {
        v = serde_json::json!({});
    }
    if v.get("name").is_none() {
        v["name"] = std::env::var("USERNAME").unwrap_or_default().into();
    }
    v
}
#[tauri::command]
async fn set_settings(app: State<'_, App>, value: Value) -> Result<(), String> {
    app.store.save("settings.json", &value)
}

/// Earlier saves of a file, newest first, kept in the app's own folder.
fn versions_dir(app: &App, path: &str) -> PathBuf {
    use sha2::Digest;
    let h = sha2::Sha256::digest(path.to_lowercase().as_bytes());
    app.store.dir.join("versions").join(h.iter().take(12).map(|b| format!("{b:02x}")).collect::<String>())
}
fn version_list(dir: &Path) -> Vec<(u64, PathBuf)> {
    let mut l: Vec<_> = std::fs::read_dir(dir).into_iter().flatten().flatten().filter_map(|e| Some((e.path().file_stem()?.to_str()?.parse().ok()?, e.path()))).collect();
    l.sort_by_key(|v| std::cmp::Reverse(v.0));
    l
}
#[tauri::command]
async fn keep_version(app: State<'_, App>, path: String, at: u64, doc: Doc) -> Result<(), String> {
    app.check(&path)?;
    let dir = versions_dir(&app, &path);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    write_safely(&dir.join(format!("{at}.docx")), &docx_write::write(&doc)?)?;
    for (_, p) in version_list(&dir).into_iter().skip(25) { let _ = std::fs::remove_file(p); }
    Ok(())
}
#[tauri::command]
async fn versions(app: State<'_, App>, path: String) -> Result<Vec<(u64, u64)>, String> {
    Ok(version_list(&versions_dir(&app, &path)).into_iter().map(|(t, p)| (t, p.metadata().map(|m| m.len()).unwrap_or(0))).collect())
}
#[tauri::command]
async fn open_version(app: State<'_, App>, path: String, at: u64) -> Result<Opened, String> {
    load(&versions_dir(&app, &path).join(format!("{at}.docx")), None)
}
#[tauri::command]
async fn drop_versions(app: State<'_, App>, path: String) -> Result<(), String> {
    for (_, p) in version_list(&versions_dir(&app, &path)) { std::fs::remove_file(p).map_err(|e| e.to_string())?; }
    Ok(())
}
#[tauri::command]
async fn guard(password: String) -> Result<Value, String> { other::lock::guard(&password) }
#[tauri::command]
async fn unguard(guard: Value, password: String) -> Result<bool, String> { other::lock::passes(&guard, &password) }

/// Every font family Windows can show.
#[tauri::command]
async fn fonts() -> Vec<String> {
    use windows::Win32::{Foundation::LPARAM, Graphics::Gdi::*};
    unsafe extern "system" fn each(f: *const LOGFONTW, _: *const TEXTMETRICW, _: u32, out: LPARAM) -> i32 {
        let n = unsafe { &(*f).lfFaceName };
        let s = String::from_utf16_lossy(&n[..n.iter().position(|c| *c == 0).unwrap_or(n.len())]);
        if !s.starts_with('@') { unsafe { (*(out.0 as *mut std::collections::BTreeSet<String>)).insert(s); } }
        1
    }
    let mut set = std::collections::BTreeSet::new();
    unsafe {
        let dc = GetDC(None);
        let all = LOGFONTW { lfCharSet: DEFAULT_CHARSET, ..Default::default() };
        EnumFontFamiliesExW(dc, &all, Some(each), LPARAM(&mut set as *mut _ as isize), 0);
        ReleaseDC(None, dc);
    }
    set.into_iter().collect()
}
#[tauri::command]
async fn printers() -> Value {
    use windows::{core::PWSTR, Win32::Graphics::Printing::*};
    let mut names = vec![];
    let mut own = String::new();
    unsafe {
        let (mut need, mut n) = (0, 0);
        let kind = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        let _ = EnumPrintersW(kind, None, 4, None, &mut need, &mut n);
        let mut b = vec![0u64; need as usize / 8 + 1];
        let bytes = std::slice::from_raw_parts_mut(b.as_mut_ptr() as *mut u8, need as usize);
        if need > 0 && EnumPrintersW(kind, None, 4, Some(bytes), &mut need, &mut n).is_ok() {
            for p in std::slice::from_raw_parts(b.as_ptr() as *const PRINTER_INFO_4W, n as usize) { if let Ok(s) = p.pPrinterName.to_string() { names.push(s) } }
        }
        let mut len = 0;
        let _ = GetDefaultPrinterW(None, &mut len);
        let mut d = vec![0u16; len as usize + 1];
        if GetDefaultPrinterW(Some(PWSTR(d.as_mut_ptr())), &mut len).as_bool() { own = PWSTR(d.as_mut_ptr()).to_string().unwrap_or_default(); }
    }
    names.sort();
    serde_json::json!({ "names": names, "own": own })
}
#[derive(serde::Deserialize)]
struct Job { printer: String, copies: i32, pages: String, w: f64, h: f64, sides: i32, gray: bool, collate: bool }
#[tauri::command]
async fn print_job(window: WebviewWindow, job: Job) -> Result<(), String> {
    use webview2_com::{Microsoft::Web::WebView2::Win32::*, PrintCompletedHandler};
    use windows::core::{Interface, HSTRING};
    let (tx, rx) = std::sync::mpsc::channel::<Result<(), String>>();
    window.with_webview(move |v| {
        let sent = tx.clone();
        let go = || -> windows::core::Result<()> { unsafe {
            let core: ICoreWebView2_16 = v.controller().CoreWebView2()?.cast()?;
            let s = v.environment().cast::<ICoreWebView2Environment6>()?.CreatePrintSettings()?;
            let land = job.w > job.h;
            s.SetOrientation(if land { COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE } else { COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT })?;
            s.SetPageWidth(if land { job.h } else { job.w } / 72.0)?;
            s.SetPageHeight(if land { job.w } else { job.h } / 72.0)?;
            (s.SetMarginTop(0.0)?, s.SetMarginBottom(0.0)?, s.SetMarginLeft(0.0)?, s.SetMarginRight(0.0)?);
            s.SetShouldPrintBackgrounds(true)?; s.SetShouldPrintHeaderAndFooter(false)?;
            let t: ICoreWebView2PrintSettings2 = s.cast()?;
            t.SetPrinterName(&HSTRING::from(&job.printer))?; t.SetCopies(job.copies.clamp(1, 999))?; t.SetPageRanges(&HSTRING::from(&job.pages))?;
            t.SetDuplex(match job.sides { 1 => COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_LONG_EDGE, 2 => COREWEBVIEW2_PRINT_DUPLEX_TWO_SIDED_SHORT_EDGE, _ => COREWEBVIEW2_PRINT_DUPLEX_ONE_SIDED })?;
            t.SetColorMode(if job.gray { COREWEBVIEW2_PRINT_COLOR_MODE_GRAYSCALE } else { COREWEBVIEW2_PRINT_COLOR_MODE_COLOR })?;
            t.SetCollation(if job.collate { COREWEBVIEW2_PRINT_COLLATION_COLLATED } else { COREWEBVIEW2_PRINT_COLLATION_UNCOLLATED })?;
            let name = job.printer.clone();
            core.Print(&s, &PrintCompletedHandler::create(Box::new(move |r, st| {
                let _ = sent.send(match r { Ok(()) if st == COREWEBVIEW2_PRINT_STATUS_SUCCEEDED => Ok(()), Ok(()) if st == COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE => Err(format!("{name} isn't answering. Check that it is on and connected, or choose another printer.")), _ => Err(format!("{name} didn't take the job. Try again, or save a PDF and print that.")) });
                Ok(())
            })))
        } };
        if let Err(e) = go() { let _ = tx.send(Err(e.message())); }
    }).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_secs(180))).await.map_err(|e| e.to_string())?.map_err(|_| "The printer took too long to answer.".to_string())?
}

/// Unsaved work, one file per window, removed on save or a clean close.
#[tauri::command]
async fn keep_recovery(window: WebviewWindow, app: State<'_, App>, value: Option<Value>) -> Result<(), String> {
    let name = format!("recovery-{}-{}.json", std::process::id(), window.label());
    match value {
        Some(v) => app.store.save(&name, &v),
        None => {
            let _ = std::fs::remove_file(app.store.dir.join(name));
            Ok(())
        }
    }
}
#[tauri::command]
async fn take_recovery(app: State<'_, App>) -> Result<Vec<Value>, String> {
    let mine = format!("recovery-{}-", std::process::id());
    let mut out = vec![];
    for e in std::fs::read_dir(&app.store.dir).into_iter().flatten().flatten() {
        let n = e.file_name().to_string_lossy().into_owned();
        if n.starts_with("recovery-") && n.ends_with(".json") && !n.starts_with(&mine) {
            // Another copy of the app may still be using it: only take files that have gone quiet.
            let quiet = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|d| d.as_secs() > 45);
            if quiet {
                let mut v = app.store.load(&n);
                if v.is_object() {
                    v["file"] = n.into();
                    if let Some(p) = v["path"].as_str() { app.allow(p) }
                    out.push(v);
                }
            }
        }
    }
    Ok(out)
}
#[tauri::command]
fn drop_recovery(app: State<App>, file: String) {
    if file.starts_with("recovery-") && !file.contains(['/', '\\']) {
        let _ = std::fs::remove_file(app.store.dir.join(file));
    }
}

/// Every equation of a document in one go; one that can't be read comes back empty.
#[tauri::command]
async fn equations(list: Vec<String>) -> Vec<String> {
    list.iter().map(|t| math::to_mathml(t).unwrap_or_default()).collect()
}

#[tauri::command]
fn equation(tex: String) -> Result<String, String> {
    math::to_mathml(&tex)
}

#[tauri::command]
async fn export_pdf(window: WebviewWindow, app: State<'_, App>, path: String, w: f64, h: f64, pages: u32, mixed: Option<bool>, part: Option<u32>) -> Result<(), String> {
    let mut p = app.check(&path)?;
    if let Some(i) = part { p = pdf_part(&app, i); }
    if mixed == Some(true) { return mixed_pdf(window, p, pages).await; }
    let (tx, rx) = std::sync::mpsc::channel::<Result<(), String>>();
    let target = p.clone();
    window.with_webview(move |v| {
        if let Err(e) = unsafe { print_to_pdf(v, &target, w, h, pages, tx.clone()) } {
            let _ = tx.send(Err(e.message()));
        }
    }).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_secs(120)))
        .await.map_err(|e| e.to_string())?
        .map_err(|_| "Making the PDF took too long and was stopped.".to_string())?
}
fn pdf_part(app: &App, i: u32) -> PathBuf { app.store.dir.join(format!("part-{}-{i}.pdf", std::process::id())) }
/// Puts the parts made one paper size at a time into one file.
#[tauri::command]
async fn join_pdf(app: State<'_, App>, path: String, parts: u32) -> Result<(), String> {
    let p = app.check(&path)?;
    let files: Vec<PathBuf> = (0..parts.min(500)).map(|i| pdf_part(&app, i)).collect();
    let made = join_parts(&files);
    for f in &files { let _ = std::fs::remove_file(f); }
    let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    std::fs::write(&p, made.ok_or("The PDF could not be put together. Try again.")?).map_err(|_| format!("Couldn't write {name}. If it is open in another program, close it there and try again."))
}
fn join_parts(files: &[PathBuf]) -> Option<Vec<u8>> {
    use lopdf::{dictionary, Document, Object};
    let mut out = Document::with_version("1.7");
    let root = out.new_object_id();
    let mut kids: Vec<Object> = vec![];
    for f in files {
        let mut d = Document::load(f).ok()?;
        d.renumber_objects_with(out.max_id + 1);
        out.max_id = d.max_id;
        for (_, id) in d.get_pages() {
            if let Ok(page) = d.get_object_mut(id).and_then(Object::as_dict_mut) { page.set("Parent", root); }
            kids.push(id.into());
        }
        out.objects.extend(d.objects);
    }
    let n = kids.len() as i64;
    out.objects.insert(root, dictionary! { "Type" => "Pages", "Kids" => kids, "Count" => n }.into());
    let cat = out.add_object(dictionary! { "Type" => "Catalog", "Pages" => root });
    out.trailer.set("Root", cat);
    out.prune_objects();
    let mut v = vec![];
    out.save_to(&mut v).ok()?;
    Some(v)
}
/// Pages of more than one size: only the protocol call follows the size each page asks for.
async fn mixed_pdf(window: WebviewWindow, path: PathBuf, pages: u32) -> Result<(), String> {
    use base64::Engine;
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows::core::HSTRING;
    let (tx, rx) = std::sync::mpsc::channel::<Result<String, String>>();
    window.with_webview(move |v| {
        let sent = tx.clone();
        let done = unsafe {
            v.controller().CoreWebView2().and_then(|c| c.CallDevToolsProtocolMethod(
                &HSTRING::from("Page.printToPDF"),
                &HSTRING::from(serde_json::json!({ "preferCSSPageSize": true, "printBackground": true, "marginTop": 0, "marginBottom": 0, "marginLeft": 0, "marginRight": 0, "pageRanges": format!("1-{pages}") }).to_string()),
                &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |r, json| { let _ = sent.send(r.map(|_| json).map_err(|e| e.message())); Ok(()) })),
            ))
        };
        if let Err(e) = done { let _ = tx.send(Err(e.message())); }
    }).map_err(|e| e.to_string())?;
    let json = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_secs(120)))
        .await.map_err(|e| e.to_string())?
        .map_err(|_| "Making the PDF took too long and was stopped.".to_string())??;
    let data = serde_json::from_str::<serde_json::Value>(&json).ok().and_then(|v| v["data"].as_str().and_then(|d| base64::engine::general_purpose::STANDARD.decode(d).ok())).ok_or("The PDF could not be made. Try again, or give every section the same paper size.")?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    std::fs::write(&path, data).map_err(|_| format!("Couldn't write {name}. If it is open in another program, close it there and try again."))
}
unsafe fn print_to_pdf(v: tauri::webview::PlatformWebview, path: &Path, w: f64, h: f64, pages: u32, tx: std::sync::mpsc::Sender<Result<(), String>>) -> windows::core::Result<()> {
    use webview2_com::{Microsoft::Web::WebView2::Win32::*, PrintToPdfCompletedHandler};
    use windows::core::{Interface, HSTRING};
    let core: ICoreWebView2_7 = v.controller().CoreWebView2()?.cast()?;
    let env: ICoreWebView2Environment6 = v.environment().cast()?;
    let s = env.CreatePrintSettings()?;
    s.SetPageWidth(w / 72.0)?;
    s.SetPageHeight(h / 72.0)?;
    s.SetMarginTop(0.0)?;
    s.SetMarginBottom(0.0)?;
    s.SetMarginLeft(0.0)?;
    s.SetMarginRight(0.0)?;
    s.SetShouldPrintBackgrounds(true)?;
    s.SetShouldPrintHeaderAndFooter(false)?;
    s.cast::<ICoreWebView2PrintSettings2>()?.SetPageRanges(&HSTRING::from(format!("1-{pages}")))?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    core.PrintToPdf(&HSTRING::from(path.as_os_str()), &s, &PrintToPdfCompletedHandler::create(Box::new(move |r, ok| {
        let _ = tx.send(match r {
            Ok(()) if ok => Ok(()),
            _ => Err(format!("Couldn't write {name}. If it is open in another program, close it there and try again.")),
        });
        Ok(())
    })))
}

/// True while the automatic tests run: nothing may then open on the real desktop.
fn out_of_sight() -> bool { cfg!(debug_assertions) && std::env::var_os("FOOLSCAP_HIDE").is_some() }
/// Shows a document the person already uses in its folder.
#[tauri::command]
fn show_file(app: State<App>, path: String) -> Result<(), String> {
    let p = app.check(&path)?;
    if out_of_sight() { return Ok(()) }
    std::process::Command::new("explorer.exe").arg("/select,").arg(p).spawn().map(|_| ()).map_err(|e| e.to_string())
}
/// Web and mail links only. Never files or other programs.
#[tauri::command]
fn open_link(url: String) -> Result<(), String> {
    let u = url.trim();
    let l = u.to_lowercase();
    if !["https://", "http://", "mailto:"].iter().any(|p| l.starts_with(p)) || u.chars().any(|c| c.is_control()) {
        return Err("Only web and email links can be opened.".into());
    }
    shell(u)
}
fn shell(u: &str) -> Result<(), String> {
    if out_of_sight() { return Ok(()) }
    use windows::{core::{w, HSTRING}, Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL}};
    let r = unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(u), None, None, SW_SHOWNORMAL) };
    if r.0 as usize > 32 { Ok(()) } else { Err("Windows couldn't open that.".into()) }
}
#[tauri::command]
fn screen_clip() -> Result<(), String> {
    shell("ms-screenclip:")
}
/// Windows' own voice typing panel (Win+H) types into the focused document.
#[tauri::command]
fn voice_typing() -> Result<(), String> {
    if out_of_sight() { return Ok(()) }
    use windows::Win32::UI::Input::KeyboardAndMouse::*;
    let key = |k: VIRTUAL_KEY, up: bool| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: k, dwFlags: if up { KEYEVENTF_KEYUP } else { KEYBD_EVENT_FLAGS(0) }, ..Default::default() } } };
    let seq = [key(VK_LWIN, false), key(VK_H, false), key(VK_H, true), key(VK_LWIN, true)];
    let n = unsafe { SendInput(&seq, std::mem::size_of::<INPUT>() as i32) };
    if n == 4 { Ok(()) } else { Err("Windows blocked voice typing. Press the Windows key and H instead.".into()) }
}

fn spawn(app: &AppHandle, start: Value) -> Result<(), String> {
    let st = app.state::<App>();
    let label = format!("doc-{}", st.next.fetch_add(1, Ordering::Relaxed));
    st.start.lock().unwrap().insert(label.clone(), start);
    let w = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title("Modulus Writer").inner_size(1360.0, 860.0).min_inner_size(760.0, 480.0)
        .center().decorations(false).shadow(true).enable_clipboard_access().disable_drag_drop_handler();
    // The automatic tests run out of sight, so that they never cover someone's work.
    let w = if out_of_sight() { w.position(20000.0, 0.0).skip_taskbar(true).focused(false) } else { w };
    w.build().map_err(|e| e.to_string())
        // The browser's own keys (its print window, find bar, reload) have no place in a word processor.
        .and_then(|w| w.with_webview(|v| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
            use windows::core::Interface;
            let _ = v.controller().CoreWebView2().and_then(|c| c.Settings()).and_then(|s| s.cast::<ICoreWebView2Settings3>()).and_then(|s| s.SetAreBrowserAcceleratorKeysEnabled(false));
        }).map_err(|e| e.to_string()))
}
#[tauri::command]
async fn new_window(app: AppHandle, start: Value) -> Result<(), String> {
    spawn(&app, start)
}
#[tauri::command]
fn start_with(window: WebviewWindow, app: State<App>) -> Value {
    app.start.lock().unwrap().remove(window.label()).unwrap_or(Value::Null)
}
#[tauri::command]
fn windows_open(app: AppHandle) -> Vec<(String, String)> {
    let mut v: Vec<_> = app.webview_windows().into_iter().map(|(l, w)| (l, w.title().unwrap_or_default())).collect();
    v.sort();
    v
}
#[tauri::command]
fn focus_window(app: AppHandle, label: String) {
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}
#[tauri::command]
fn arrange_windows(app: AppHandle, side: bool) -> Result<(), String> {
    if out_of_sight() { return Ok(()) }
    let mut v: Vec<_> = app.webview_windows().into_iter().collect();
    v.sort_by(|a, b| a.0.cmp(&b.0));
    let Some(m) = v.first().and_then(|w| w.1.current_monitor().ok().flatten()) else { return Ok(()) };
    let a = m.work_area();
    let n = v.len() as i32;
    for (i, (_, w)) in v.iter().enumerate() {
        let i = i as i32;
        let (ww, wh) = (a.size.width as i32, a.size.height as i32);
        let (x, y, w2, h2) = if side { (ww * i / n, 0, ww / n, wh) } else { (0, wh * i / n, ww, wh / n) };
        let _ = w.unmaximize();
        let _ = w.set_position(tauri::PhysicalPosition::new(a.position.x + x, a.position.y + y));
        let _ = w.set_size(tauri::PhysicalSize::new(w2 as u32, h2 as u32));
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = std::env::var_os("FOOLSCAP_DATA").map(PathBuf::from).unwrap_or(app.path().app_data_dir()?);
            app.manage(App { store: Store { dir }, allowed: Default::default(), start: Default::default(), next: AtomicU32::new(1) });
            let file = std::env::args_os().nth(1).map(PathBuf::from).filter(|p| p.is_file()).and_then(|p| std::path::absolute(p).ok());
            let start = match file {
                Some(p) => {
                    let s = p.to_string_lossy().into_owned();
                    app.state::<App>().allow(&s);
                    serde_json::json!({ "path": s })
                }
                None => Value::Null,
            };
            spawn(app.handle(), start)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_doc, save_doc, save_text, read_csv, read_image, pick, places, drives, list_dir, make_dir, choose, recents, change_recent, get_settings, set_settings,
            keep_version, versions, open_version, drop_versions, guard, unguard, fonts, printers, print_job, join_pdf, read_file, write_file, synonyms, write_drafts, keep_recovery, take_recovery, drop_recovery, equations, equation, export_pdf, open_link, show_file, screen_clip, voice_typing,
            new_window, start_with, windows_open, focus_window, arrange_windows
        ])
        .run(tauri::generate_context!())
        .expect("Modulus Writer could not start");
}
