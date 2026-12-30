//! What the Open and Save windows need: the usual places, what a folder holds, and turning a typed name into a file.
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

#[derive(Serialize)]
pub struct Entry { pub name: String, pub path: String, pub dir: bool, pub size: u64, pub time: u64 }

#[cfg(windows)]
fn hidden(m: &std::fs::Metadata) -> bool { use std::os::windows::fs::MetadataExt; m.file_attributes() & 0x6 != 0 }
#[cfg(not(windows))]
fn hidden(_: &std::fs::Metadata) -> bool { false }

fn fits(name: &str, ext: &[&str]) -> bool {
    ext[0] == "*" || Path::new(name).extension().is_some_and(|e| ext.iter().any(|x| e.eq_ignore_ascii_case(x)))
}
/// Folders first, then files of the kinds asked for. `only_dirs` is for choosing a folder.
pub fn list(dir: &Path, ext: &[&str], only_dirs: bool) -> std::io::Result<Vec<Entry>> {
    let mut l: Vec<Entry> = std::fs::read_dir(dir)?.flatten().filter_map(|e| {
        let name = e.file_name().to_string_lossy().into_owned();
        let m = std::fs::metadata(e.path()).ok()?;
        if hidden(&e.metadata().ok()?) || name.starts_with("~$") || (!m.is_dir() && (only_dirs || !fits(&name, ext))) { return None }
        Some(Entry { path: e.path().to_string_lossy().into_owned(), dir: m.is_dir(), size: m.len(), time: m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs()), name })
    }).collect();
    l.sort_by_key(|e| (!e.dir, e.name.to_lowercase()));
    Ok(l)
}
pub fn bad_name(n: &str) -> Option<String> {
    let base = n.split('.').next().unwrap_or("").to_uppercase();
    if n.trim().is_empty() { return Some("Type a name for the file.".into()) }
    if let Some(c) = n.chars().find(|c| "\\/:*?\"<>|".contains(*c) || c.is_control()) { return Some(format!("A file name can’t have {} in it.", if c.is_control() { "that character".into() } else { c.to_string() })) }
    if matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL") || (base.len() == 4 && (base.starts_with("COM") || base.starts_with("LPT")) && base.ends_with(|c: char| c.is_ascii_digit())) { return Some(format!("Windows keeps the name {base} for itself. Choose another.")) }
    None
}
/// %USERPROFILE% and the like, as in Windows' own address bar.
fn expand(name: &str) -> String {
    let Some((var, rest)) = name.strip_prefix('%').and_then(|n| n.split_once('%')) else { return name.into() };
    std::env::var(var).map_or_else(|_| name.into(), |v| v + rest)
}
pub enum Found { File(PathBuf), Folder(PathBuf) }
/// `name` is what was typed: a plain name, or a whole path.
pub fn resolve(dir: &Path, name: &str, ext: &[&str], save: bool) -> Result<Found, String> {
    let name = &expand(name.trim().trim_matches('"'));
    let whole = Path::new(name).is_absolute();
    let mut p = if whole { PathBuf::from(name) } else { dir.join(name) };
    if !name.is_empty() && p.is_dir() { return Ok(Found::Folder(p)) }
    let last = if whole { p.file_name().map(|f| f.to_string_lossy().into_owned()).unwrap_or_default() } else { name.to_string() };
    if let Some(e) = bad_name(&last) { return Err(e) }
    if save {
        if !fits(&last, ext) { p = p.with_file_name(format!("{}.{}", last.trim_end_matches(['.', ' ']), ext[0])); }
        if !p.parent().is_some_and(|d| d.is_dir()) { return Err("That folder isn’t there. Choose another.".into()) }
    } else if !p.is_file() {
        let q = ext.iter().map(|x| p.with_file_name(format!("{last}.{x}"))).find(|q| q.is_file());
        p = q.ok_or_else(|| format!("There is no file called {last} here."))?;
    } else if !fits(&last, ext) { return Err(format!("Modulus Writer can’t use that kind of file here. It takes {}.", ext.iter().map(|x| format!(".{x}")).collect::<Vec<_>>().join(", "))) }
    Ok(Found::File(p))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names_become_the_right_files() {
        let d = std::env::temp_dir().join(format!("foolscap-browse-{}", std::process::id()));
        std::fs::create_dir_all(d.join("Letters")).unwrap();
        std::fs::write(d.join("One.docx"), "x").unwrap();
        std::fs::write(d.join("two.exe"), "x").unwrap();
        std::fs::write(d.join("~$One.docx"), "x").unwrap();
        let file = |n: &str, s| match resolve(&d, n, &["docx", "rtf"], s) { Ok(Found::File(p)) => Ok(p.file_name().unwrap().to_string_lossy().into_owned()), Ok(Found::Folder(_)) => Ok("folder".into()), Err(e) => Err(e) };
        assert_eq!(list(&d, &["docx"], false).unwrap().iter().map(|e| e.name.as_str()).collect::<Vec<_>>(), ["Letters", "One.docx"]);
        assert_eq!(file("One", false).unwrap(), "One.docx");
        assert_eq!(file("Letters", false).unwrap(), "folder");
        assert_eq!(file("v1.2 notes", true).unwrap(), "v1.2 notes.docx");
        assert_eq!(file("New.RTF", true).unwrap(), "New.RTF");
        assert!(file("two.exe", false).is_err() && file("a?b", true).is_err() && file("con", true).is_err() && file("", true).is_err() && file("..\\up", true).is_err());
        std::fs::remove_dir_all(&d).unwrap();
    }
}
