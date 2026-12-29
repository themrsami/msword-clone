//! Email drafts for mail merge. Each is a plain .eml file that mail programs open ready to send.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;

#[derive(Deserialize)]
pub struct Mail { pub to: String, pub subject: String, pub html: String }

fn wrap(b: &[u8]) -> String { STANDARD.encode(b).as_bytes().chunks(76).map(|c| std::str::from_utf8(c).unwrap_or("")).collect::<Vec<_>>().join("\r\n") }
/// A header written so that any language survives, with nothing that could start another header.
fn word(s: &str) -> String {
    let s: String = s.chars().filter(|c| !c.is_control()).collect();
    if s.is_ascii() && s.len() < 900 { return s }
    s.chars().collect::<Vec<_>>().chunks(12).map(|c| format!("=?utf-8?B?{}?=", STANDARD.encode(c.iter().collect::<String>()))).collect::<Vec<_>>().join("\r\n ")
}
pub fn draft(m: &Mail) -> String {
    // Mail programs do not show pictures written into the page, so each becomes an attached part.
    let (mut html, mut pics, mut rest) = (String::new(), vec![], m.html.as_str());
    while let Some(i) = rest.find("src=\"data:") {
        let Some(end) = rest[i + 5..].find('"') else { break };
        let data = &rest[i + 10..i + 5 + end];
        html += &rest[..i];
        match data.split_once(";base64,").and_then(|(t, b)| Some((t, STANDARD.decode(b).ok()?))).filter(|(t, _)| t.starts_with("image/") && t.chars().all(|c| c.is_ascii_alphanumeric() || "/+.-".contains(c))) {
            Some((t, b)) => { pics.push((t, b)); html += &format!("src=\"cid:pic{}@foolscap\"", pics.len()); }
            None => html += "src=\"\"",
        }
        rest = &rest[i + 6 + end..];
    }
    html += rest;
    let mut o = format!("To: {}\r\nSubject: {}\r\nX-Unsent: 1\r\nMIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=\"=_part\"\r\n\r\n--=_part\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n{}\r\n", word(&m.to), word(&m.subject), wrap(html.as_bytes()));
    for (i, (t, b)) in pics.iter().enumerate() {
        o += &format!("--=_part\r\nContent-Type: {t}\r\nContent-Transfer-Encoding: base64\r\nContent-ID: <pic{}@foolscap>\r\nContent-Disposition: inline\r\n\r\n{}\r\n", i + 1, wrap(b));
    }
    o + "--=_part--\r\n"
}
pub fn write_all(dir: &std::path::Path, mails: &[Mail]) -> Result<usize, (std::path::PathBuf, std::io::Error)> {
    for m in mails { let p = name(dir, &m.to); std::fs::write(&p, draft(m)).map_err(|e| (p.clone(), e))?; }
    Ok(mails.len())
}
/// A file name made from the address, never one that is taken.
fn name(dir: &std::path::Path, to: &str) -> std::path::PathBuf {
    let base: String = to.chars().map(|c| if c.is_alphanumeric() || "@.-_".contains(c) { c } else { '_' }).take(80).collect();
    (0..).map(|i| dir.join(if i == 0 { format!("{base}.eml") } else { format!("{base} ({i}).eml") })).find(|p| !p.exists()).unwrap()
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn two_drafts_to_one_address_are_both_kept() {
        let d = std::env::temp_dir().join(format!("foolscap-mail-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let m = |s: &str| Mail { to: "a/b@c.pk".into(), subject: s.into(), html: "x".into() };
        assert_eq!(write_all(&d, &[m("One"), m("Two")]).unwrap(), 2);
        assert!(std::fs::read_to_string(d.join("a_b@c.pk.eml")).unwrap().contains("Subject: One"));
        assert!(std::fs::read_to_string(d.join("a_b@c.pk (1).eml")).unwrap().contains("Subject: Two"));
        std::fs::remove_dir_all(&d).unwrap();
    }
    #[test]
    fn drafts_are_safe_and_whole() {
        let d = draft(&Mail { to: "a@b.pk\r\nBcc: x@y.z".into(), subject: "دعوت نامہ".into(), html: "<p>Hi</p><img src=\"data:image/png;base64,QUJD\" alt=\"\">".into() });
        assert!(d.starts_with("To: a@b.pkBcc: x@y.z\r\n") && d.contains("=?utf-8?B?") && d.contains("Content-ID: <pic1@foolscap>\r\n") && d.contains("QUJD") && !d.contains("data:image"));
    }
}
