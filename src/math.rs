//! Equations. Typed as a small TeX subset, shown as MathML, saved as Office Math.

#[derive(Debug, Clone, PartialEq)]
enum M {
    Row(Vec<M>),
    Id(String),
    Num(String),
    Op(String),
    Text(String),
    Frac(Box<M>, Box<M>),
    /// A fraction in a line of text whose letters keep their full size.
    Full(Box<M>, Box<M>),
    Root(Box<M>, Option<Box<M>>),
    Script(Box<M>, Option<Box<M>>, Option<Box<M>>),
    Accent(Box<M>, char),
    /// Rows of cells, and whether square brackets stand round them.
    Matrix(Vec<Vec<M>>, bool),
    /// Lines of an equation under each other, lined up at the `&`.
    Lines(Vec<Vec<M>>),
    Fence(String, String, Box<M>),
}

const SYMBOLS: &[(&str, &str)] = &[
    ("alpha", "α"), ("beta", "β"), ("gamma", "γ"), ("delta", "δ"), ("epsilon", "ε"), ("zeta", "ζ"),
    ("eta", "η"), ("theta", "θ"), ("iota", "ι"), ("kappa", "κ"), ("lambda", "λ"), ("mu", "μ"),
    ("nu", "ν"), ("xi", "ξ"), ("pi", "π"), ("rho", "ρ"), ("sigma", "σ"), ("tau", "τ"), ("phi", "φ"),
    ("chi", "χ"), ("psi", "ψ"), ("omega", "ω"), ("Gamma", "Γ"), ("Delta", "Δ"), ("Theta", "Θ"),
    ("Lambda", "Λ"), ("Xi", "Ξ"), ("Pi", "Π"), ("Sigma", "Σ"), ("Phi", "Φ"), ("Psi", "Ψ"), ("Omega", "Ω"),
    ("infty", "∞"), ("partial", "∂"), ("nabla", "∇"), ("hbar", "ℏ"), ("ell", "ℓ"), ("angle", "∠"),
    ("emptyset", "∅"), ("degree", "°"),
];
const OPERATORS: &[(&str, &str)] = &[
    ("times", "×"), ("div", "÷"), ("cdot", "⋅"), ("pm", "±"), ("mp", "∓"), ("le", "≤"), ("leq", "≤"),
    ("ge", "≥"), ("geq", "≥"), ("ne", "≠"), ("neq", "≠"), ("approx", "≈"), ("equiv", "≡"), ("sim", "∼"),
    ("propto", "∝"), ("to", "→"), ("rightarrow", "→"), ("leftarrow", "←"), ("Rightarrow", "⇒"),
    ("Leftrightarrow", "⇔"), ("in", "∈"), ("notin", "∉"), ("subset", "⊂"), ("subseteq", "⊆"), ("cup", "∪"),
    ("cap", "∩"), ("forall", "∀"), ("exists", "∃"), ("neg", "¬"), ("land", "∧"), ("lor", "∨"),
    ("perp", "⊥"), ("parallel", "∥"), ("ldots", "…"), ("cdots", "⋯"), ("sum", "∑"), ("prod", "∏"),
    ("int", "∫"), ("iint", "∬"), ("oint", "∮"), ("degree", "°"),
];
const FUNCTIONS: &[&str] = &["sin", "cos", "tan", "cot", "sec", "csc", "log", "ln", "exp", "lim", "max", "min", "det", "gcd"];
const ACCENTS: &[(&str, char)] = &[("bar", '\u{305}'), ("hat", '\u{302}'), ("vec", '\u{20d7}'), ("dot", '\u{307}'), ("tilde", '\u{303}')];

struct P<'a> {
    c: std::iter::Peekable<std::str::Chars<'a>>,
    depth: usize,
}

impl P<'_> {
    fn spaces(&mut self) {
        while self.c.peek().is_some_and(|c| c.is_whitespace()) {
            self.c.next();
        }
    }
    fn group(&mut self) -> Result<M, String> {
        self.spaces();
        if self.c.peek() == Some(&'{') {
            self.c.next();
            let r = self.row()?;
            if self.c.next() != Some('}') {
                return Err("A { is missing its closing }".into());
            }
            Ok(r)
        } else {
            self.atom()?.ok_or_else(|| "Something is missing after the last command".into())
        }
    }
    fn raw(&mut self) -> String {
        self.spaces();
        let mut s = String::new();
        if self.c.peek() == Some(&'{') {
            self.c.next();
            for c in self.c.by_ref() {
                if c == '}' {
                    break;
                }
                s.push(c);
            }
        }
        s
    }
    /// Whether \\right comes next, and not \\rightarrow.
    fn at_right(&self) -> bool {
        let s: String = self.c.clone().take(7).collect();
        s.starts_with("\\right") && !s[6..].starts_with(|c: char| c.is_ascii_alphabetic())
    }
    fn delimiter(&mut self) -> String {
        self.spaces();
        match self.c.next() { Some('\\') => self.c.next().map(String::from), Some('.') => None, c => c.map(String::from) }.unwrap_or_default()
    }
    fn row(&mut self) -> Result<M, String> {
        self.depth += 1;
        if self.depth > 60 {
            return Err("The equation is nested too deeply".into());
        }
        let mut v: Vec<M> = vec![];
        loop {
            self.spaces();
            match self.c.clone().next() {
                None | Some('}') | Some('&') => break,
                Some('\\') if self.c.clone().nth(1) == Some('\\') || self.at_right() => break,
                Some(ch @ ('^' | '_')) => {
                    self.c.next();
                    let arg = Box::new(self.group()?);
                    let base = v.pop().unwrap_or(M::Row(vec![]));
                    let (b, mut sub, mut sup) = match base {
                        M::Script(b, s, p) if (ch == '^' && p.is_none()) || (ch == '_' && s.is_none()) => (b, s, p),
                        other => (Box::new(other), None, None),
                    };
                    if ch == '^' { sup = Some(arg) } else { sub = Some(arg) }
                    v.push(M::Script(b, sub, sup));
                }
                _ => match self.atom()? {
                    Some(a) => v.push(a),
                    None => break,
                },
            }
        }
        self.depth -= 1;
        Ok(if v.len() == 1 { v.pop().unwrap() } else { M::Row(v) })
    }
    fn atom(&mut self) -> Result<Option<M>, String> {
        self.spaces();
        let Some(&c) = self.c.peek() else { return Ok(None) };
        if c == '{' {
            return self.group().map(Some);
        }
        self.c.next();
        if c.is_ascii_digit() || c == '.' {
            let mut s = c.to_string();
            while let Some(&d) = self.c.peek() {
                if !(d.is_ascii_digit() || d == '.') {
                    break;
                }
                s.push(d);
                self.c.next();
            }
            return Ok(Some(M::Num(s)));
        }
        if c != '\\' {
            return Ok(Some(if c.is_alphabetic() || c == '∞' { M::Id(c.into()) } else { M::Op(if c == '-' { "−".into() } else { c.into() }) }));
        }
        let mut name = String::new();
        while let Some(&d) = self.c.peek() {
            if !d.is_ascii_alphabetic() {
                break;
            }
            name.push(d);
            self.c.next();
        }
        if name.is_empty() {
            return Ok(self.c.next().map(|c| if matches!(c, ',' | ';' | ' ') { M::Text(" ".into()) } else { M::Op(c.into()) }));
        }
        Ok(Some(match name.as_str() {
            "frac" => M::Frac(Box::new(self.group()?), Box::new(self.group()?)),
            "dfrac" => M::Full(Box::new(self.group()?), Box::new(self.group()?)),
            "sqrt" => {
                self.spaces();
                let mut deg = None;
                if self.c.peek() == Some(&'[') {
                    self.c.next();
                    let inner: String = self.c.by_ref().take_while(|c| *c != ']').collect();
                    deg = Some(Box::new(parse(&inner)?));
                }
                M::Root(Box::new(self.group()?), deg)
            }
            "text" => M::Text(self.raw()),
            "left" => {
                let l = self.delimiter();
                let inner = self.row()?;
                if !self.at_right() { return Err("\\left is missing its \\right".into()) }
                for _ in 0..6 { self.c.next(); }
                M::Fence(l, self.delimiter(), Box::new(inner))
            }
            "int" | "iint" | "oint" if { self.spaces(); self.c.clone().take(7).eq("\\limits".chars()) } => { for _ in 0..7 { self.c.next(); } M::Op(format!("{}{LIM}", match name.as_str() { "int" => '∫', "iint" => '∬', _ => '∮' })) }
            "right" => return Err("There is a \\right without a \\left".into()),
            "matrix" | "array" | "eqalign" => {
                self.spaces();
                if self.c.next() != Some('{') {
                    return Err("\\matrix needs { }".into());
                }
                let mut rows = vec![vec![]];
                loop {
                    let cell = self.row()?;
                    rows.last_mut().unwrap().push(cell);
                    match self.c.next() {
                        Some('&') => {}
                        Some('\\') => {
                            self.c.next();
                            rows.push(vec![]);
                        }
                        Some('}') => break,
                        _ => return Err("\\matrix is missing its closing }".into()),
                    }
                }
                if name == "eqalign" { M::Lines(rows) } else { M::Matrix(rows, name == "matrix") }
            }
            n => {
                if let Some(a) = ACCENTS.iter().find(|a| a.0 == n) {
                    M::Accent(Box::new(self.group()?), a.1)
                } else if let Some(s) = OPERATORS.iter().find(|s| s.0 == n) {
                    M::Op(s.1.into())
                } else if let Some(s) = SYMBOLS.iter().find(|s| s.0 == n) {
                    M::Id(s.1.into())
                } else if FUNCTIONS.contains(&n) {
                    M::Text(n.into())
                } else {
                    return Err(format!("\\{n} isn't a command this editor knows"));
                }
            }
        }))
    }
}

fn parse(tex: &str) -> Result<M, String> {
    let mut p = P { c: tex.chars().peekable(), depth: 0 };
    let r = p.row()?;
    match p.c.next() {
        None => Ok(r),
        Some('}') => Err("There is a } without a {".into()),
        Some(c) => Err(format!("{c} can only be used inside \\matrix")),
    }
}

pub fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            c if (c as u32) < 32 && !matches!(c, '\t' | '\n' | '\r') => {}
            '\u{fffe}' | '\u{ffff}' => {}
            c => o.push(c),
        }
    }
    o
}

fn is_fn(m: &M) -> bool {
    match m { M::Text(s) => FUNCTIONS.contains(&s.as_str()), M::Script(b, ..) => is_fn(b), _ => false }
}
/// After one of these a minus takes away; after any other sign it belongs to the number that follows.
const CLOSERS: &[&str] = &[")", "]", "}", "|", "⟩", "!", "′", "⋯", "…", "∞", "∂", "∅", "°", "%"];
fn is_sign(m: &M) -> bool { matches!(m, M::Op(s) if ["−", "-", "+", "±", "∓"].contains(&s.as_str())) }
/// Marks an integral whose limits stand above and below it.
const LIM: char = '\u{34f}';
fn is_nary(m: &M) -> bool {
    matches!(m, M::Op(s) if ["∑", "∏", "∫", "∬", "∮"].contains(&s.trim_end_matches(LIM)))
}

fn ml(m: &M) -> String {
    match m {
        M::Row(v) => format!("<mrow>{}</mrow>", v.iter().enumerate().map(|(i, m)| if is_sign(m) && v[..i].iter().rev().find(|m| !matches!(m, M::Text(t) if t.trim().is_empty())).is_none_or(|m| matches!(m, M::Op(o) if !CLOSERS.contains(&o.as_str()))) { ml(m).replacen("<mo", "<mo form=\"prefix\"", 1) } else { ml(m) } + if is_fn(m) && v.get(i + 1).is_some_and(|n| !matches!(n, M::Fence(..) | M::Op(_)) && !matches!(n, M::Text(t) if t.starts_with(char::is_whitespace))) { "<mspace width=\"0.17em\"/>" } else { "" }).collect::<String>()),
        M::Id(s) => format!("<mi>{}</mi>", esc(s)),
        M::Num(s) => format!("<mn>{}</mn>", esc(s)),
        M::Op(s) if ["[", "]", "(", ")", "|", "{", "}", "⟨", "⟩", "⌈", "⌉", "⌊", "⌋", "‖"].contains(&s.as_str()) => format!("<mo stretchy=\"false\">{}</mo>", esc(s)), // only a pair told to grow does so
        M::Op(s) if s == "⋯" || s == "…" => format!("<mi>{s}</mi>"),
        M::Op(s) if s == "/" => "<mo lspace=\"0\" rspace=\"0\">/</mo>".into(),
        M::Op(s) => format!("<mo>{}</mo>", esc(s.trim_end_matches(LIM))),
        M::Text(s) => format!("<mtext>{}</mtext>", esc(s).replace(' ', "\u{a0}")),
        M::Frac(a, b) => format!("<mfrac>{}{}</mfrac>", ml(a), ml(b)),
        M::Full(a, b) => format!("<mfrac displaystyle=\"false\"><mstyle scriptlevel=\"0\">{}</mstyle><mstyle scriptlevel=\"0\">{}</mstyle></mfrac>", ml(a), ml(b)),
        M::Root(a, None) => format!("<msqrt>{}</msqrt>", ml(a)),
        M::Root(a, Some(d)) => format!("<mroot>{}{}</mroot>", ml(a), ml(d)),
        M::Accent(a, c) => {
            let ch = match c { '\u{305}' => "¯", '\u{302}' => "^", '\u{20d7}' => "→", '\u{307}' => "˙", _ => "~" };
            format!("<mover accent=\"true\">{}<mo>{ch}</mo></mover>", ml(a))
        }
        M::Fence(l, r, x) => {
            let side = |c: &str, f: &str| if c.is_empty() { String::new() } else { format!("<mo form=\"{f}\" stretchy=\"true\">{}</mo>", esc(c)) };
            format!("<mrow>{}{}{}</mrow>", side(l, "prefix"), ml(x), side(r, "postfix"))
        }
        M::Lines(r) => format!("<mtable class=\"lines\">{}</mtable>", r.iter().map(|r| format!("<mtr>{}</mtr>", r.iter().map(|c| format!("<mtd>{}</mtd>", ml(c))).collect::<String>())).collect::<String>()),
        M::Matrix(r, b) => format!(
            "<mrow>{}<mtable>{}</mtable>{}</mrow>", if *b { "<mo>[</mo>" } else { "" },
            r.iter().map(|r| format!("<mtr>{}</mtr>", r.iter().map(|c| format!("<mtd>{}</mtd>", ml(c))).collect::<String>())).collect::<String>(), if *b { "<mo>]</mo>" } else { "" }
        ),
        M::Script(b, s, p) => {
            let over = matches!(&**b, M::Op(o) if o == "∑" || o == "∏" || o.ends_with(LIM)) || matches!(&**b, M::Text(o) if ["lim", "max", "min"].contains(&o.as_str()));
            let (one, two, both) = if over { ("munder", "mover", "munderover") } else { ("msub", "msup", "msubsup") };
            match (s, p) {
                (Some(s), Some(p)) => format!("<{both}>{}{}{}</{both}>", ml(b), ml(s), ml(p)),
                (Some(s), None) => format!("<{one}>{}{}</{one}>", ml(b), ml(s)),
                (None, Some(p)) => format!("<{two}>{}{}</{two}>", ml(b), ml(p)),
                _ => ml(b),
            }
        }
    }
}

pub const PLAIN: &str = "<w:rPr><w:rFonts w:ascii=\"Cambria Math\" w:hAnsi=\"Cambria Math\"/></w:rPr>";
/// Stands for the look of letters in a full-size fraction, until the size is known.
pub const FULL: &str = "<w:rPr full=\"1\"/>";
fn mr(s: &str, plain: bool) -> String {
    let p = if plain { "<m:rPr><m:sty m:val=\"p\"/></m:rPr>" } else { "" };
    format!("<m:r>{p}{PLAIN}<m:t xml:space=\"preserve\">{}</m:t></m:r>", esc(s))
}

fn om(m: &M) -> String {
    match m {
        M::Row(v) => {
            let (mut o, mut i) = (String::new(), 0);
            while i < v.len() {
                if let M::Script(b, s, p) = &v[i] {
                    if is_nary(b) {
                        o.push_str(&nary(b, s.as_deref(), p.as_deref(), v.get(i + 1)));
                        i += 2;
                        continue;
                    }
                }
                // An integral with no limits is still one to Word, with what follows inside it.
                if is_nary(&v[i]) && v.get(i + 1).is_some() {
                    o.push_str(&nary(&v[i], None, None, v.get(i + 1)));
                    i += 2;
                    continue;
                }
                // Word sets a function apart from what it acts on only when both are told together.
                if let Some(next) = v.get(i + 1).filter(|n| is_fn(&v[i]) && !matches!(n, M::Op(_))) {
                    let _ = std::fmt::Write::write_fmt(&mut o, format_args!("<m:func><m:fName>{}</m:fName><m:e>{}</m:e></m:func>", om(&v[i]), om(next)));
                    i += 2;
                    continue;
                }
                o.push_str(&om(&v[i]));
                i += 1;
            }
            o
        }
        M::Id(s) | M::Num(s) | M::Op(s) => mr(s.trim_end_matches(LIM), false),
        M::Text(s) => mr(s, true),
        M::Frac(a, b) => format!("<m:f><m:num>{}</m:num><m:den>{}</m:den></m:f>", om(a), om(b)),
        // Word shrinks what is in it by a quarter, so it is told a third more.
        M::Full(a, b) => format!("<m:f><m:num>{}</m:num><m:den>{}</m:den></m:f>", om(a), om(b)).replace(PLAIN, FULL),
        M::Root(a, None) => format!("<m:rad><m:radPr><m:degHide m:val=\"1\"/></m:radPr><m:deg/><m:e>{}</m:e></m:rad>", om(a)),
        M::Root(a, Some(d)) => format!("<m:rad><m:deg>{}</m:deg><m:e>{}</m:e></m:rad>", om(d), om(a)),
        M::Accent(a, c) => format!("<m:acc><m:accPr><m:chr m:val=\"{c}\"/></m:accPr><m:e>{}</m:e></m:acc>", om(a)),
        M::Fence(l, r, x) => format!("<m:d><m:dPr><m:begChr m:val=\"{}\"/><m:endChr m:val=\"{}\"/></m:dPr><m:e>{}</m:e></m:d>", esc(l), esc(r), om(x)),
        M::Lines(r) => format!("<m:eqArr>{}</m:eqArr>", r.iter().map(|r| format!("<m:e>{}</m:e>", r.iter().map(om).collect::<Vec<_>>().join(&format!("<m:r>{PLAIN}<m:t>&amp;</m:t></m:r>")))).collect::<String>()),
        M::Matrix(r, b) => {
            let grid = format!("<m:m>{}</m:m>", r.iter().map(|r| format!("<m:mr>{}</m:mr>", r.iter().map(|c| format!("<m:e>{}</m:e>", om(c))).collect::<String>())).collect::<String>());
            if *b { format!("<m:d><m:dPr><m:begChr m:val=\"[\"/><m:endChr m:val=\"]\"/></m:dPr><m:e>{grid}</m:e></m:d>") } else { grid }
        }
        M::Script(b, Some(s), None) if matches!(&**b, M::Text(o) if ["lim", "max", "min"].contains(&o.as_str())) => format!("<m:limLow><m:e>{}</m:e><m:lim>{}</m:lim></m:limLow>", om(b), om(s)),
        M::Script(b, s, p) if is_nary(b) => nary(b, s.as_deref(), p.as_deref(), None),
        M::Script(b, s, p) => match (s, p) {
            (Some(s), Some(p)) => format!("<m:sSubSup><m:e>{}</m:e><m:sub>{}</m:sub><m:sup>{}</m:sup></m:sSubSup>", om(b), om(s), om(p)),
            (Some(s), None) => format!("<m:sSub><m:e>{}</m:e><m:sub>{}</m:sub></m:sSub>", om(b), om(s)),
            (None, Some(p)) => format!("<m:sSup><m:e>{}</m:e><m:sup>{}</m:sup></m:sSup>", om(b), om(p)),
            _ => om(b),
        },
    }
}

fn nary(op: &M, sub: Option<&M>, sup: Option<&M>, body: Option<&M>) -> String {
    let M::Op(c) = op else { return om(op) };
    let (c, lim) = (c.trim_end_matches(LIM), if c.ends_with(LIM) { "<m:limLoc m:val=\"undOvr\"/>" } else { "" });
    let hide = |x: Option<&M>, n: &str| if x.is_none() { format!("<m:{n}Hide m:val=\"1\"/>") } else { String::new() };
    format!(
        "<m:nary><m:naryPr><m:chr m:val=\"{c}\"/>{lim}{}{}</m:naryPr><m:sub>{}</m:sub><m:sup>{}</m:sup><m:e>{}</m:e></m:nary>",
        hide(sub, "sub"), hide(sup, "sup"),
        sub.map(om).unwrap_or_default(), sup.map(om).unwrap_or_default(), body.map(om).unwrap_or_default()
    )
}

/// Tells every part of an equation its look, so that signs, brackets and gaps have the size of the letters. `look` is a `w:rPr`.
pub fn dress(x: &str, look: &str) -> String {
    let c = format!("<m:ctrlPr>{look}</m:ctrlPr>");
    let mut s = x.replace("<m:rad><m:deg>", "<m:rad><m:radPr></m:radPr><m:deg>");
    for (e, first) in [("f", "num"), ("sSup", "e"), ("sSub", "e"), ("sSubSup", "e"), ("limLow", "e"), ("eqArr", "e"), ("func", "fName"), ("m", "mr")] {
        s = s.replace(&format!("<m:{e}><m:{first}>"), &format!("<m:{e}><m:{e}Pr>{c}</m:{e}Pr><m:{first}>"));
    }
    for e in ["naryPr", "radPr", "dPr", "accPr"] { s = s.replace(&format!("</m:{e}>"), &format!("{c}</m:{e}>")); }
    s
}

pub fn to_mathml(tex: &str) -> Result<String, String> {
    let m = parse(tex)?;
    if m == M::Row(vec![]) {
        return Err("Type an equation first".into());
    }
    Ok(format!("<math xmlns=\"http://www.w3.org/1998/Math/MathML\">{}</math>", ml(&m)))
}

pub fn to_omml(tex: &str) -> String {
    let body = parse(tex).map(|m| om(&m)).unwrap_or_else(|_| mr(tex, true));
    format!("<m:oMath>{body}</m:oMath>")
}

/// Turn Unicode maths text back into something the parser accepts.
pub fn text_to_tex(s: &str, plain: bool) -> String {
    if plain && FUNCTIONS.contains(&s) {
        return format!("\\{s} ");
    }
    if !s.is_empty() && (s.chars().all(char::is_whitespace) || (plain && s.chars().any(|c| c.is_alphabetic()))) {
        return format!("\\text{{{s}}}");
    }
    let mut o = String::new();
    for c in s.chars() {
        let t = c.to_string();
        if let Some(x) = OPERATORS.iter().chain(SYMBOLS).find(|x| x.1 == t) {
            o.push('\\');
            o.push_str(x.0);
            o.push(' ');
        } else {
            match c {
                '−' => o.push('-'),
                c if c.is_whitespace() => o.push_str(&format!("\\text{{{c}}}")),
                '{' | '}' | '&' | '\\' | '_' | '^' => {
                    o.push('\\');
                    o.push(c)
                }
                c => o.push(c),
            }
        }
    }
    o
}

pub fn accent_name(c: &str) -> &'static str {
    ACCENTS.iter().find(|a| a.1.to_string() == c).map(|a| a.0).unwrap_or("hat")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quadratic() {
        let t = r"x=\frac{-b\pm\sqrt{b^2-4ac}}{2a}";
        let m = to_mathml(t).unwrap();
        assert!(m.contains("<mfrac>") && m.contains("<msqrt>") && m.contains("<msup><mi>b</mi><mn>2</mn></msup>"));
        assert!(to_omml(t).contains("<m:rad>"));
    }
    #[test]
    fn mistakes_are_explained() {
        assert!(to_mathml(r"\left( a").unwrap_err().contains("right"));
        assert!(to_mathml(r"\left(\frac{a}{b}\rightarrow c\right.").unwrap().contains("→"));
        assert!(to_mathml(r"\frac{1}").is_err());
        assert!(to_mathml("{a").unwrap_err().contains('}'));
        assert!(to_mathml(r"\nope").unwrap_err().contains("nope"));
        assert!(to_mathml(&"{".repeat(5000)).is_err());
    }
    #[test]
    fn matrix_and_sum() {
        assert!(to_mathml(r"\matrix{a&b\\c&d}").unwrap().matches("<mtr>").count() == 2);
        assert!(to_omml(r"\sum_{i=1}^{n} i").contains("m:nary"));
    }
}
