//! Small JSON files in the app's data folder: settings, recent files, crash recovery.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{fs, path::{Path, PathBuf}, time::{SystemTime, UNIX_EPOCH}};

/// Write beside the target, then swap in, so a crash never leaves half a file.
pub fn write_safely(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let name = path.file_name().ok_or("That isn't a file name")?.to_string_lossy();
    let tmp = path.with_file_name(format!(".{name}.{}.tmp", std::process::id()));
    fs::write(&tmp, bytes).map_err(|e| explain(path, &e))?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        explain(path, &e)
    })
}

pub fn explain(path: &Path, e: &std::io::Error) -> String {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    match e.kind() {
        std::io::ErrorKind::NotFound => format!("{name} isn't there any more. It may have been moved or renamed."),
        std::io::ErrorKind::PermissionDenied => format!("Windows won't allow changes to {name}. Close it in other programs, or save under another name."),
        _ if e.raw_os_error() == Some(32) => format!("{name} is open in another program. Close it there and try again."),
        _ => format!("{name}: {e}"),
    }
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
pub struct Recent {
    pub path: String,
    pub opened: u64,
    pub pinned: bool,
    pub missing: bool,
}

pub struct Store {
    pub dir: PathBuf,
}
impl Store {
    pub fn load(&self, name: &str) -> Value {
        fs::read(self.dir.join(name)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null)
    }
    pub fn save(&self, name: &str, v: &Value) -> Result<(), String> {
        fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        write_safely(&self.dir.join(name), &serde_json::to_vec(v).map_err(|e| e.to_string())?)
    }
    pub fn recents(&self) -> Vec<Recent> {
        let mut v: Vec<Recent> = serde_json::from_value(self.load("recent.json")).unwrap_or_default();
        for r in &mut v {
            r.missing = !Path::new(&r.path).exists();
        }
        v
    }
    pub fn touch(&self, path: &str) {
        let mut v = self.recents();
        let pinned = v.iter().any(|r| r.path == path && r.pinned);
        v.retain(|r| r.path != path);
        v.insert(0, Recent { path: path.into(), opened: now(), pinned, missing: false });
        let mut unpinned = 0;
        v.retain(|r| r.pinned || { unpinned += 1; unpinned <= 40 });
        let _ = self.save("recent.json", &serde_json::to_value(v).unwrap_or_default());
    }
    pub fn change_recent(&self, path: &str, pin: Option<bool>) {
        let mut v = self.recents();
        match pin {
            Some(p) => v.iter_mut().filter(|r| r.path == path).for_each(|r| r.pinned = p),
            None => v.retain(|r| r.path != path),
        }
        let _ = self.save("recent.json", &serde_json::to_value(v).unwrap_or_default());
    }
}

/// Comma, semicolon or tab separated text, with quoted fields.
pub fn parse_csv(s: &str) -> Vec<Vec<String>> {
    let s = s.trim_start_matches('\u{feff}');
    let first = s.lines().next().unwrap_or("");
    let sep = [',', ';', '\t'].into_iter().max_by_key(|c| first.matches(*c).count()).unwrap_or(',');
    let (mut rows, mut row, mut cell, mut quoted) = (vec![], vec![], String::new(), false);
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '"' if quoted && it.peek() == Some(&'"') => {
                it.next();
                cell.push('"');
            }
            '"' if quoted || cell.is_empty() => quoted = !quoted,
            c if c == sep && !quoted => row.push(std::mem::take(&mut cell).trim().to_string()),
            '\n' if !quoted => {
                row.push(std::mem::take(&mut cell).trim().to_string());
                rows.push(std::mem::take(&mut row));
            }
            c => cell.push(c),
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell.trim().to_string());
        rows.push(row);
    }
    rows.retain(|r| r.iter().any(|c| !c.is_empty()));
    rows
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn csv() {
        let r = parse_csv("\u{feff}Name;City\r\n\"Khan; A\";\"La\"\"hore\"\r\n;\r\n");
        assert_eq!(r, vec![vec!["Name", "City"], vec!["Khan; A", "La\"hore"]]);
    }
    #[test]
    fn saving_replaces_the_old_file() {
        let p = std::env::temp_dir().join(format!("foolscap-test-{}.txt", std::process::id()));
        write_safely(&p, b"one").unwrap();
        write_safely(&p, b"two").unwrap();
        assert_eq!(fs::read(&p).unwrap(), b"two");
        fs::remove_file(&p).unwrap();
    }
}
