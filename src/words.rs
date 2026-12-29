//! The thesaurus. The word list is made from WordNet (see data/WORDNET-LICENSE.txt).
use serde_json::{json, Value};
use std::{collections::HashMap, io::Read, sync::OnceLock};

struct Words { text: &'static str, sets: Vec<(u32, u32)>, index: HashMap<&'static str, &'static str> }
fn words() -> Option<&'static Words> {
    static W: OnceLock<Option<Words>> = OnceLock::new();
    W.get_or_init(|| {
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(&include_bytes!("../data/thesaurus.zip")[..])).ok()?;
        let mut s = String::new();
        z.by_index(0).ok()?.read_to_string(&mut s).ok()?;
        let text: &'static str = Box::leak(s.into_boxed_str());
        let cut = text.find("\n\n")?;
        let mut at = 0u32;
        let sets = text[..cut].split('\n').map(|l| { let r = (at, at + l.len() as u32); at = r.1 + 1; r }).collect();
        Some(Words { text, sets, index: text[cut + 2..].lines().filter_map(|l| l.split_once(':')).collect() })
    }).as_ref()
}
/// The word itself, or the plain form it was made from.
fn root(w: &str, has: impl Fn(&str) -> bool) -> Option<String> {
    if has(w) { return Some(w.into()) }
    for (end, to) in [("ies", "y"), ("ied", "y"), ("ier", "y"), ("iest", "y"), ("ily", "y"), ("es", ""), ("es", "e"), ("s", ""), ("ing", ""), ("ing", "e"), ("ed", ""), ("ed", "e"), ("er", ""), ("er", "e"), ("est", ""), ("est", "e"), ("ly", "")] {
        let Some(b) = w.strip_suffix(end).filter(|b| b.chars().count() > 1) else { continue };
        let t = format!("{b}{to}");
        if has(&t) { return Some(t) }
        // running, stopped
        let mut c = b.chars().rev();
        if to.is_empty() && c.next() == c.next() { let short = &b[..b.len() - b.chars().last()?.len_utf8()]; if has(short) { return Some(short.into()) } }
    }
    None
}
pub fn look_up(word: &str) -> Option<Value> {
    let w = words()?;
    let word = word.trim().to_lowercase().replace('’', "'");
    let r = root(&word, |x| w.index.contains_key(x))?;
    let groups: Vec<Value> = w.index[r.as_str()].split(',').filter_map(|i| w.sets.get(i.parse::<usize>().ok()?)).map(|(a, b)| {
        let p: Vec<&str> = w.text[*a as usize..*b as usize].split('|').collect();
        let list = |i: usize| p.get(i).unwrap_or(&"").split(',').filter(|x| !x.is_empty() && *x != r).collect::<Vec<_>>();
        json!([p[0], list(1), list(2), list(3)])
    }).collect();
    Some(json!({ "word": r, "groups": groups }))
}
#[cfg(test)]
mod tests {
    #[test]
    fn finds_words_and_their_forms() {
        let t = super::look_up("Happier").unwrap().to_string();
        assert!(t.contains("\"happy\"") && t.contains("glad") && t.contains("unhappy"));
        assert_eq!(super::look_up("jogged").unwrap()["word"], "jog");
        assert!(super::look_up("qqzx").is_none());
    }
}
