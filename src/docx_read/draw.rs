//! Shapes, text boxes, WordArt, charts, SmartArt and groups made in Word. Anything not understood is
//! carried whole, so saving puts it back exactly as it came.
use super::*;
use serde_json::{json, Map};

type Rel = HashMap<String, (String, String)>;

impl El {
    /// The element as text again.
    pub(super) fn src(&self, o: &mut String) {
        use std::fmt::Write;
        let safe = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;");
        let _ = write!(o, "<{}", self.name);
        for (k, v) in &self.attrs { let _ = write!(o, " {k}=\"{}\"", safe(v)); }
        if self.kids.is_empty() { o.push_str("/>"); return }
        o.push('>');
        for k in &self.kids { match k { Node::E(e) => e.src(o), Node::T(t) => o.push_str(&safe(t)) } }
        let _ = write!(o, "</{}>", self.name);
    }
    fn swap_ids(&mut self, m: &HashMap<String, String>) {
        for (k, v) in &mut self.attrs { if k.starts_with("r:") || k == "relId" { if let Some(n) = m.get(v) { *v = n.clone() } } }
        for k in &mut self.kids { if let Node::E(e) = k { e.swap_ids(m) } }
    }
    fn ids(&self, o: &mut Vec<String>) {
        o.extend(self.attrs.iter().filter(|(k, v)| k.starts_with("r:") && !v.is_empty()).map(|a| a.1.clone()));
        self.els().for_each(|e| e.ids(o));
    }
    pub(super) fn all<'a>(&'a self, n: &str, o: &mut Vec<&'a El>) { for e in self.els() { if e.name == n { o.push(e) } else { e.all(n, o) } } }
}
const EMU: f32 = 12700.0;
fn r2(v: f32) -> f32 { (v * 100.0).round() / 100.0 }

/// Where a drawing sits and how text goes round it.
pub(super) fn place(d: &El) -> Obj {
    let ext = |a: &str| r2(d.get("wp:extent").and_then(|e| e.num(a)).unwrap_or(1270000.0) / EMU);
    let off = |a: &str| r2(d.get(a).and_then(|h| h.get("wp:posOffset")).and_then(|o| o.text().trim().parse::<f32>().ok()).unwrap_or(0.0) / EMU);
    let wrap = if d.name == "wp:inline" { "inline" } else if d.get("wp:wrapNone").is_some() { if d.at("behindDoc") == Some("1") { "behind" } else { "front" } } else if d.get("wp:wrapTopAndBottom").is_some() { "block" } else {
        let h = d.get("wp:positionH");
        let sides = ["wp:wrapSquare", "wp:wrapTight", "wp:wrapThrough"].iter().find_map(|n| d.get(n)).and_then(|w| w.at("wrapText")) == Some("bothSides") && h.and_then(|h| h.at("relativeFrom")) != Some("page");
        let (x, w) = (off("wp:positionH"), ext("cx"));
        let right = h.and_then(|h| h.get("wp:align")).map(|a| a.text() == "right").unwrap_or_else(|| off("wp:positionH") > 200.0);
        if sides && (h.and_then(|h| h.get("wp:align")).is_some_and(|a| a.text().trim() == "center") || x > 72.0 && x + w < 340.0) { "both" } else if right { "right" } else { "left" }
    };
    let poly = d.get("wp:wrapTight").or(d.get("wp:wrapThrough")).and_then(|w| w.get("wp:wrapPolygon")).map(|p| p.els().filter_map(|q| Some((q.num("x")? / 21600.0, q.num("y")? / 21600.0))).collect::<Vec<_>>()).map(|mut v| { if v.len() > 3 && v.first() == v.last() { v.pop(); } v }).unwrap_or_default();
    let from = |a: &str| d.get(a).and_then(|h| h.at("relativeFrom")).and_then(|r| match r { "page" => Some("page"), "margin" => Some("margin"), "leftMargin" if a == "wp:positionH" => Some("page"), "topMargin" if a == "wp:positionV" => Some("page"), _ => None }).map(String::from).filter(|_| matches!(wrap, "front" | "behind" | "both"));
    let lined = |a: &str| d.get(a).and_then(|h| h.get("wp:align")).map(|t| match t.text().trim() { "inside" => "left".into(), "outside" => "right".into(), t => t.to_string() }).filter(|_| matches!(wrap, "front" | "behind" | "both"));
    Obj { rx: from("wp:positionH"), ry: from("wp:positionV"), ax: lined("wp:positionH"), ay: lined("wp:positionV"), w: ext("cx"), h: ext("cy"), poly, wrap: wrap.into(), x: off("wp:positionH"), y: off("wp:positionV"), z: d.num("relativeHeight").map(|z| (z / 1024.0) as i32 - 1000).unwrap_or(0).clamp(-999, 999),
        alt: d.get("wp:docPr").and_then(|p| p.at("descr")).unwrap_or("").into(), ..Default::default() }
}

impl R<'_> {
    /// First colour inside an element, with Office's theme names and tints worked out.
    fn paint(&self, e: &El) -> Option<(String, f32)> {
        let c = e.els().find(|c| matches!(c.name.as_str(), "a:srgbClr" | "a:schemeClr" | "a:sysClr" | "a:prstClr" | "w14:srgbClr" | "w14:schemeClr"))?;
        let v = c.at("val").or(c.at("w14:val")).unwrap_or("");
        let base = match c.name.as_str() {
            "a:sysClr" => c.at("lastClr").unwrap_or("000000").to_string(),
            "a:prstClr" => match v { "white" => "FFFFFF", "red" => "FF0000", "blue" => "0000FF", "green" => "008000", "yellow" => "FFFF00", "gray" => "808080", _ => "000000" }.into(),
            n if n.ends_with("schemeClr") => { let k = match v { "tx1" => "dk1", "bg1" => "lt1", "tx2" => "dk2", "bg2" => "lt2", v => v }; self.theme.get(k).cloned().unwrap_or("4472C4".into()) }
            _ => v.to_string(),
        };
        let n = u32::from_str_radix(&base, 16).ok()?;
        let mut rgb = [(n >> 16) as f32, (n >> 8 & 255) as f32, (n & 255) as f32].map(|v| (v % 256.0) / 255.0);
        let mut a = 1.0;
        for m in c.els() {
            let k = m.num("val").or(m.num("w14:val")).unwrap_or(100_000.0) / 100_000.0;
            match m.name.rsplit(':').next().unwrap_or("") {
                "lumMod" => rgb = rgb.map(|v| v * k), "lumOff" => rgb = rgb.map(|v| (v + k).min(1.0)),
                "shade" => rgb = rgb.map(|v| v * k.powf(0.6)), "tint" => rgb = rgb.map(|v| 1.0 - (1.0 - v) * k),
                "alpha" => a = if m.name.starts_with("w14") { 1.0 - k } else { k }, _ => {}
            }
        }
        let h = rgb.map(|v| (v.clamp(0.0, 1.0) * 255.0).round() as u8);
        Some((format!("#{:02x}{:02x}{:02x}", h[0], h[1], h[2]), a))
    }

    /// Outline, fill, line and effects of a shape. `style` holds what the theme gives it.
    fn looks(&self, p: &El, style: Option<&El>, d: &mut Map<String, Value>) -> bool {
        let mut whole = true;
        if let Some(g) = p.get("a:prstGeom") {
            d.insert("prst".into(), json!(g.at("prst").unwrap_or("rect")));
            let adj: Map<String, Value> = g.get("a:avLst").into_iter().flat_map(|a| a.els()).filter_map(|a| Some((a.at("name")?.to_string(), json!(a.at("fmla")?.strip_prefix("val ")?.trim().parse::<i64>().ok()?)))).collect();
            if !adj.is_empty() { d.insert("adj".into(), adj.into()); }
        } else if let Some(g) = p.get("a:custGeom") {
            match curve(g) { Some(v) => { d.insert("path".into(), v); } None => { d.insert("prst".into(), json!("rect")); whole = false; } }
        }
        let idx = |n: &str| style.and_then(|s| s.get(n)).filter(|r| r.at("idx") != Some("0"));
        if let Some(f) = p.get("a:solidFill") {
            if let Some((c, a)) = self.paint(f) { d.insert("fill".into(), json!(c)); if a < 1.0 { d.insert("alpha".into(), json!(r2(a))); } }
        } else if let Some(g) = p.get("a:gradFill") {
            let mut s = vec![]; g.all("a:gs", &mut s);
            let c: Vec<String> = s.iter().filter_map(|x| self.paint(x)).map(|x| x.0).collect();
            if let (Some(a), Some(b)) = (c.first(), c.last()) { d.insert("fill".into(), json!(a)); d.insert("fill2".into(), json!(b)); }
            d.insert("ang".into(), json!(g.get("a:lin").and_then(|l| l.num("ang")).unwrap_or(5_400_000.0) / 60000.0));
            whole &= c.len() == 2;
        } else if p.get("a:blipFill").is_some() || p.get("a:pattFill").is_some() { whole = false }
        else if p.get("a:noFill").is_none() { if let Some((c, _)) = idx("a:fillRef").and_then(|r| self.paint(r)) { d.insert("fill".into(), json!(c)); } }
        let ln = p.get("a:ln");
        let none = ln.is_some_and(|l| l.get("a:noFill").is_some());
        let c = ln.and_then(|l| l.get("a:solidFill")).and_then(|f| self.paint(f)).or_else(|| idx("a:lnRef").and_then(|r| self.paint(r)));
        d.insert("stroke".into(), json!(if none { None } else { c.map(|c| c.0) }));
        d.insert("sw".into(), json!(if none { 0.0 } else { r2(ln.and_then(|l| l.num("w")).unwrap_or(9525.0) / EMU) }));
        if let Some(l) = ln {
            if let Some(v) = l.get("a:prstDash").and_then(|v| v.at("val")).filter(|v| *v != "solid") { d.insert("dash".into(), json!(v)); }
            for (k, t) in [("head", "a:headEnd"), ("tail", "a:tailEnd")] { if l.get(t).and_then(|e| e.at("type")).is_some_and(|t| t != "none") { d.insert(k.into(), json!(true)); } }
        }
        for f in p.get("a:effectLst").into_iter().flat_map(|e| e.els()) {
            match f.name.as_str() { "a:outerShdw" => { d.insert("shadow".into(), json!(true)); } "a:glow" => if let Some(c) = self.paint(f) { d.insert("glow".into(), json!(c.0)); }, "a:softEdge" => { d.insert("soft".into(), json!(true)); } _ => whole = false }
        }
        whole && p.get("a:scene3d").is_none() && p.get("a:sp3d").is_none()
    }

    fn text_box(&mut self, t: &El) -> Vec<Block> {
        let (f, g, c) = (std::mem::take(&mut self.field), self.gen.take(), std::mem::take(&mut self.open_cm));
        let mut b = vec![];
        self.blocks(t, &mut b);
        self.field = f; self.gen = g; self.open_cm = c;
        b
    }

    /// A Word shape, or one from a SmartArt picture (`dsp`).
    fn shape(&mut self, e: &El) -> (Obj, bool) {
        let get = |n: &str| e.els().find(|k| k.name.rsplit(':').next() == Some(n));
        let mut d = Map::new();
        let none = El::default();
        let pr = get("spPr").unwrap_or(&none);
        let mut whole = self.looks(pr, get("style"), &mut d);
        let body = get("bodyPr").or_else(|| get("txBody").and_then(|t| t.get("a:bodyPr")));
        let art = body.and_then(|b| b.get("a:prstTxWarp")).and_then(|w| w.at("prst")).filter(|w| *w != "textNoShape").map(String::from);
        let boxed = get("cNvSpPr").is_some_and(|c| c.at("txBox") == Some("1"));
        let mut o = Obj { kind: if art.is_some() { "art" } else if boxed { "textbox" } else { "shape" }.into(), wrap: "front".into(), ..Default::default() };
        let mut blocks = vec![];
        if let Some(t) = get("txbx").and_then(|t| t.get("w:txbxContent")) { blocks = self.text_box(t); }
        if let Some(t) = get("txBody") {
            for p in t.els().filter(|p| p.name == "a:p") {
                let runs = p.els().filter(|r| r.name == "a:r" || r.name == "a:br").map(|r| if r.name == "a:br" { Run { br: Some("line".into()), ..Default::default() } } else {
                    let q = r.get("a:rPr").unwrap_or(&none);
                    let ink = q.get("a:solidFill").and_then(|f| self.paint(f)).or_else(|| get("style").and_then(|s| s.get("a:fontRef")).and_then(|f| self.paint(f)));
                    Run { t: r.get("a:t").map(|t| t.text()).unwrap_or_default(), size: q.num("sz").map(|v| v / 100.0), b: (q.at("b") == Some("1")).then_some(true), color: ink.map(|c| c.0), ..Default::default() }
                }).collect();
                let q = p.get("a:pPr").unwrap_or(&none);
                blocks.push(Block::P(Para { align: match q.at("algn") { Some("ctr") => Some("center".into()), Some("r") => Some("right".into()), _ => None }, sa: Some(0.0), sb: Some(0.0), lh: Some(1.0), runs, ..Default::default() }));
            }
        }
        while blocks.len() > 1 && matches!(blocks.last(), Some(Block::P(p)) if p.runs.is_empty()) { blocks.pop(); }
        if let Some(b) = body {
            let g = |a: &str, z: f32| r2(b.num(a).map(|v| v / EMU).unwrap_or(z));
            let ins = [g("lIns", 7.2), g("tIns", 3.6), g("rIns", 7.2), g("bIns", 3.6)];
            if ins != [7.2, 3.6, 7.2, 3.6] { d.insert("ins".into(), json!(ins)); }
            if let Some(v) = b.at("anchor") { d.insert("va".into(), json!(v)); }
            if let Some(v) = b.at("vert").filter(|v| *v != "horz") { d.insert("vert".into(), json!(v)); }
            if b.get("a:spAutoFit").is_some() { d.insert("fit".into(), json!(true)); }
        }
        if let Some(w) = art {
            let mut rs = vec![]; e.all("w:r", &mut rs);
            let q = rs.first().and_then(|r| r.get("w:rPr")).unwrap_or(&none);
            let first = blocks.iter().find_map(|b| if let Block::P(p) = b { p.runs.first().cloned() } else { None }).unwrap_or_default();
            let line = q.get("w14:textOutline").and_then(|l| l.get("w14:solidFill")).and_then(|f| self.paint(f)).map(|c| c.0);
            let fill = q.get("w14:textFill").and_then(|l| l.get("w14:solidFill")).and_then(|f| self.paint(f)).map(|c| c.0);
            let thick = q.get("w14:textOutline").and_then(|l| l.num("w14:w")).unwrap_or(0.0) > 15000.0;
            let look = if w.starts_with("textArchUp") { "arch" } else if line.is_some() && fill.as_deref() == Some("#ffffff") { if thick { "inline" } else { "outline" } } else if q.get("w14:shadow").is_some() { "block" } else { "solid" };
            let color = if matches!(look, "inline" | "outline") { line } else { fill }.or(first.color.clone());
            let text: Vec<String> = blocks.iter().filter_map(|b| if let Block::P(p) = b { Some(p.runs.iter().map(|r| r.t.as_str()).collect()) } else { None }).collect();
            whole &= matches!(w.as_str(), "textPlain" | "textArchUp");
            if !matches!(w.as_str(), "textPlain" | "textArchUp") { d.insert("warp".into(), json!(w)); }
            for (k, v) in [("text", json!(text.join("\n"))), ("look", json!(look)), ("color", json!(color.unwrap_or("#185abd".into()))), ("font", json!(first.font.unwrap_or("Calibri".into()))), ("size", json!(first.size))] { d.insert(k.into(), v); }
            d.remove("stroke"); d.remove("sw"); d.remove("prst");
        } else if !blocks.is_empty() {
            // Text without a colour of its own takes the one the shape's style gives it.
            if let Some(c) = get("style").and_then(|s| s.get("a:fontRef")).and_then(|f| self.paint(f)).filter(|c| c.0 != "#000000") {
                for b in &mut blocks { if let Block::P(p) = b { for r in &mut p.runs { if r.color.is_none() { r.color = Some(c.0.clone()) } } } }
            }
            d.insert("blocks".into(), serde_json::to_value(&blocks).unwrap_or_default());
        }
        self.frame(pr.get("a:xfrm"), &mut o);
        o.alt = get("cNvPr").and_then(|c| c.at("descr")).unwrap_or("").into();
        o.data = d.into();
        (o, whole)
    }
    fn frame(&self, x: Option<&El>, o: &mut Obj) {
        let Some(x) = x else { return };
        let g = |t: &str, a: &str| r2(x.get(t).and_then(|e| e.num(a)).unwrap_or(0.0) / EMU);
        (o.x, o.y, o.w, o.h) = (g("a:off", "x"), g("a:off", "y"), g("a:ext", "cx"), g("a:ext", "cy"));
        o.rot = r2(x.num("rot").unwrap_or(0.0) / 60000.0);
        o.fh = x.at("flipH") == Some("1"); o.fv = x.at("flipV") == Some("1");
    }
    fn group(&mut self, e: &El) -> (Obj, bool) {
        let mut o = Obj { kind: "group".into(), wrap: "front".into(), ..Default::default() };
        let x = e.els().find(|k| k.name.ends_with(":grpSpPr")).and_then(|p| p.get("a:xfrm"));
        self.frame(x, &mut o);
        let g = |t: &str, a: &str| x.and_then(|x| x.get(t)).and_then(|e| e.num(a)).unwrap_or(0.0) / EMU;
        let (cx, cy) = (g("a:chOff", "x"), g("a:chOff", "y"));
        let (cw, ch) = (g("a:chExt", "cx"), g("a:chExt", "cy"));
        let (mut kids, mut whole) = (vec![], true);
        for k in e.els() {
            let kid = match k.name.rsplit(':').next().unwrap_or("") {
                "wsp" | "sp" => Some(self.shape(k)),
                "grpSp" => Some(self.group(k)),
                "pic" => k.find("a:blip").and_then(|b| b.at("r:embed").map(String::from)).and_then(|id| self.bytes_of(&id)).map(|src| {
                    let mut o = Obj { kind: "image".into(), src, wrap: "front".into(), ..Default::default() };
                    self.frame(k.find("a:xfrm"), &mut o);
                    if let Some(s) = k.find("a:srcRect") { let c = ["l", "t", "r", "b"].map(|a| s.num(a).unwrap_or(0.0) / 100_000.0); if c.iter().any(|v| *v != 0.0) { o.crop = c.to_vec() } }
                    (o, true)
                }),
                "grpSpPr" | "cNvPr" | "cNvGrpSpPr" | "nvGrpSpPr" | "extLst" | "bg" | "whole" => continue,
                _ => None,
            };
            match kid { Some((mut o, w)) => { o.x = r2(o.x - cx); o.y = r2(o.y - cy); whole &= w; kids.push(o) } None => whole = false }
        }
        o.data = json!({ "w": r2(cw), "h": r2(ch), "kids": kids });
        (o, whole)
    }
    /// A picture part as a `data:` address, when it is a kind that can be shown.
    fn bytes_of(&mut self, rid: &str) -> Option<String> {
        let t = resolve(&self.rel.get(rid)?.1);
        let b = part(&mut self.z, &t)?;
        let mime = mime(&b)?;
        Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&b)))
    }

    /// Everything a piece of the document needs, whole.
    fn keep(&mut self, e: &El, el: &str, needs: &str) -> Value {
        let mut ids = vec![]; e.ids(&mut ids);
        ids.sort(); ids.dedup();
        // The drawn copy of a SmartArt is named inside its data, not in the document.
        let extra: Vec<String> = ids.iter().filter_map(|i| self.rel.get(i)).filter(|r| r.0.ends_with("diagramData")).map(|r| resolve(&r.1)).collect::<Vec<_>>().iter()
            .filter_map(|t| xml_part(&mut self.z, t)).filter_map(|x| { let mut v = vec![]; x.all("dsp:dataModelExt", &mut v); v.first().and_then(|e| e.at("relId").map(String::from)) }).collect();
        ids.extend(extra);
        let map: HashMap<String, String> = ids.iter().enumerate().map(|(i, k)| (k.clone(), format!("@@{i}@@"))).collect();
        let rel = self.rel.clone();
        let parts: Vec<Value> = ids.iter().map(|i| self.pack_part(i, &rel, "word", &map, 0).unwrap_or(json!({}))).collect();
        let mut x = e.clone();
        x.swap_ids(&map);
        let mut s = String::new();
        x.src(&mut s);
        json!({ "el": el, "needs": needs, "xml": s, "parts": parts })
    }
    fn pack_part(&mut self, id: &str, rel: &Rel, dir: &str, map: &HashMap<String, String>, depth: u8) -> Option<Value> {
        let (kind, target) = rel.get(id)?.clone();
        let full = if let Some(a) = target.strip_prefix('/') { a.to_string() } else {
            let mut at: Vec<&str> = dir.split('/').collect();
            for s in target.split('/') { if s == ".." { at.pop(); } else if s != "." { at.push(s) } }
            at.join("/")
        };
        let Some(mut b) = part(&mut self.z, &full) else { return Some(json!({ "id": id, "type": kind, "url": target })) };
        let (d, f) = full.rsplit_once('/').unwrap_or(("", &full));
        let mut ids = false;
        if kind.ends_with("diagramData") {
            if let Ok(t) = String::from_utf8(b.clone()) {
                let mut t = t;
                for (k, v) in map { t = t.replace(&format!("relId=\"{k}\""), &format!("relId=\"{v}\"")); }
                b = t.into_bytes(); ids = true;
            }
        }
        let mut kids = vec![];
        if depth < 6 {
            let sub = rels(&mut self.z, d, f);
            let mut keys: Vec<_> = sub.keys().cloned().collect(); keys.sort();
            for k in keys { if let Some(v) = self.pack_part(&k, &sub, d, map, depth + 1) { kids.push(v) } }
        }
        let ct = self.types.get(&format!("/{full}")).or_else(|| self.types.get(full.rsplit('.').next().unwrap_or(""))).cloned();
        Some(json!({ "id": id, "type": kind, "name": f, "ct": ct, "ids": ids, "data": base64::engine::general_purpose::STANDARD.encode(&b), "parts": kids }))
    }

    pub(super) fn drawing(&mut self, k: &El, needs: &str, base: &Run, out: &mut Vec<Run>) {
        let Some(d) = k.els().next() else { return };
        let mut o = place(d);
        let Some(g) = d.get("a:graphic") else { return };
        let inner = g.get("a:graphicData").and_then(|g| g.els().next());
        let kind = inner.map(|i| i.name.rsplit(':').next().unwrap_or("").to_string()).unwrap_or_default();
        if kind == "pic" {
            if let Some(id) = d.find("a:blip").and_then(|b| b.at("r:embed").map(String::from)) {
                if self.picture(&id, d, o.clone(), base, out) { return }
            }
            o.kind = "kept".into(); o.data = json!({ "label": "Picture in a format that can't be shown", "raw": self.keep(g, "graphic", needs) });
            return self.push_obj(o, base, out);
        }
        let Some(i) = inner else {
            o.kind = "kept".into(); o.data = json!({ "label": "Drawing that can't be read", "raw": self.keep(g, "graphic", needs) });
            return self.push_obj(o, base, out);
        };
        match kind.as_str() {
            "wsp" | "wgp" | "wpc" => {
                let (x, whole) = if kind == "wsp" { self.shape(i) } else { self.group(i) };
                o.kind = x.kind; o.data = x.data; o.fh = x.fh; o.fv = x.fv; o.rot = x.rot;
                if (45.0..135.0).contains(&(o.rot % 180.0)) && kind == "wsp" { (o.w, o.h) = (x.w, x.h) }
                if kind == "wpc" { o.data["w"] = json!(o.w); o.data["h"] = json!(o.h); }
                if !whole || kind == "wpc" { o.data["raw"] = self.keep(g, "graphic", if needs.is_empty() { "wps" } else { needs }); }
            }
            "chart" => {
                let t = i.at("r:id").and_then(|r| self.rel.get(r)).map(|r| resolve(&r.1));
                let (data, whole) = t.and_then(|t| xml_part(&mut self.z, &t)).and_then(|c| self.chart(&c)).unwrap_or((json!({ "label": "Chart" }), false));
                o.kind = if data["label"].is_null() { "chart" } else { "kept" }.into(); o.data = data;
                if !whole { o.data["raw"] = self.keep(g, "graphic", needs); }
            }
            "relIds" => { let (data, own) = self.smart(i); o.kind = if data["label"].is_null() { "diagram" } else { "kept" }.into(); o.data = data; if !own { o.data["raw"] = self.keep(g, "graphic", needs); } }
            _ => { o.kind = "kept".into(); o.data = json!({ "label": "Object", "raw": self.keep(g, "graphic", needs) }); }
        }
        self.push_obj(o, base, out);
    }
    fn push_obj(&mut self, o: Obj, base: &Run, out: &mut Vec<Run>) {
        let key = format!("o{}", self.objs.len() + 1);
        self.objs.insert(key.clone(), o);
        let mut r = base.clone();
        r.obj = Some(key);
        self.emit_obj(r, out);
    }
    fn picture(&mut self, id: &str, d: &El, o: Obj, base: &Run, out: &mut Vec<Run>) -> bool {
        let Some(t) = self.rel.get(id).map(|r| resolve(&r.1)) else { return false };
        if !part(&mut self.z, &t).is_some_and(|b| mime(&b).is_some()) { return false }
        let name = d.get("wp:docPr").and_then(|p| p.at("name")).unwrap_or("").to_string();
        let cut = d.find("a:srcRect").map(|s| ["l", "t", "r", "b"].map(|a| s.num(a).unwrap_or(0.0) / 100_000.0).to_vec()).filter(|c| c.iter().any(|v| *v != 0.0)).unwrap_or_default();
        let x = d.find("a:xfrm");
        let mut m = Map::new();
        if let Some(p) = d.find("pic:spPr") {
            let mut l = Map::new();
            self.looks(p, None, &mut l);
            match l.get("prst").and_then(|v| v.as_str()) { Some("ellipse") => { m.insert("geom".into(), json!("ellipse")); } Some("roundRect") => { m.insert("geom".into(), json!("round")); } _ => {} }
            if let Some(c) = l.get("stroke").filter(|v| v.is_string()) { m.insert("line".into(), c.clone()); m.insert("lw".into(), l["sw"].clone()); }
            if l.contains_key("shadow") { m.insert("shadow".into(), json!(true)); }
        }
        let turned = |a: &str| x.is_some_and(|x| x.at(a) == Some("1"));
        let o = Obj { kind: "image".into(), crop: cut, fh: turned("flipH"), fv: turned("flipV"), rot: x.and_then(|x| x.num("rot")).unwrap_or(0.0) / 60000.0, data: if m.is_empty() { Value::Null } else { m.into() }, ..o };
        self.image(id, o, name.strip_prefix("foolscap:").map(String::from), base, out);
        true
    }

    fn chart(&self, c: &El) -> Option<(Value, bool)> {
        let own = c.find("c:externalData").is_none() || c.find("c:style").is_none() && c.find("mc:AlternateContent").is_none();
        let plot = c.find("c:plotArea")?;
        let kinds: Vec<&El> = plot.els().filter(|e| e.name.ends_with("Chart")).collect();
        let k = kinds.first()?;
        let val = |n: &str| k.get(n).and_then(|e| e.at("val")).unwrap_or("");
        let kind = match k.name.as_str() {
            "c:barChart" | "c:bar3DChart" => if val("c:barDir") == "bar" { "bar" } else if val("c:grouping").contains("tacked") { "stacked" } else { "column" },
            "c:lineChart" | "c:line3DChart" => "line", "c:pieChart" | "c:pie3DChart" | "c:ofPieChart" => "pie", "c:doughnutChart" => "ring", "c:areaChart" | "c:area3DChart" => "area", "c:scatterChart" | "c:bubbleChart" => "scatter", "c:radarChart" => "radar", _ => "column",
        };
        let pts = |e: Option<&El>| -> Vec<(usize, String)> { let mut v = vec![]; if let Some(e) = e { e.all("c:pt", &mut v); } v.iter().filter_map(|p| Some((p.at("idx")?.parse().ok()?, p.get("c:v")?.text()))).collect() };
        let (mut names, mut colors) = (vec![], vec![]);
        let mut rows: Vec<Vec<Value>> = vec![];
        for (i, s) in kinds.iter().flat_map(|k| k.els()).filter(|s| s.name == "c:ser").enumerate().take(12) {
            names.push(pts(s.get("c:tx")).first().map(|p| p.1.clone()).unwrap_or(format!("Series {}", i + 1)));
            colors.push(s.get("c:spPr").and_then(|p| p.get("a:solidFill").or_else(|| p.get("a:ln").and_then(|l| l.get("a:solidFill")))).or_else(|| s.get("c:marker").and_then(|m| m.find("a:solidFill"))).and_then(|f| self.paint(f)).map(|c| c.0));
            let set = |rows: &mut Vec<Vec<Value>>, r: usize, c: usize, v: Value| { if r > 2000 { return } while rows.len() <= r { rows.push(vec![json!("")]) } while rows[r].len() <= c { rows[r].push(Value::Null) } rows[r][c] = v; };
            for (r, t) in pts(s.get("c:cat").or(s.get("c:xVal"))) { if i == 0 { set(&mut rows, r, 0, json!(t)); } }
            for (r, t) in pts(s.get("c:val").or(s.get("c:yVal"))) { set(&mut rows, r, i + 1, json!(t.parse::<f64>().ok())); }
        }
        if names.is_empty() { return None }
        for r in &mut rows { while r.len() <= names.len() { r.push(Value::Null) } }
        let title = c.find("c:chart").and_then(|c| c.get("c:title")).map(|t| { let mut v = vec![]; t.all("a:t", &mut v); v.iter().map(|x| x.text()).collect::<String>() }).unwrap_or_default();
        let mut d = json!({ "type": kind, "title": title, "names": names, "rows": rows });
        if colors.iter().all(|c| c.is_some()) && !matches!(kind, "pie" | "ring") { d["colors"] = json!(colors); }
        if c.find("c:dLbls").and_then(|l| l.get("c:showVal")).is_some_and(|v| v.at("val") == Some("1")) { d["labels"] = json!(true); }
        // Columns and a line together, or a second scale on the right.
        let axes: Vec<&El> = plot.els().filter(|e| e.name == "c:valAx").collect();
        let id = |e: &El| e.get("c:axId").and_then(|a| a.at("val")).unwrap_or("").to_string();
        let far = |k: &El| k.els().filter(|a| a.name == "c:axId").any(|a| axes.iter().any(|x| id(x) == a.at("val").unwrap_or("") && x.get("c:axPos").and_then(|p| p.at("val")) == Some("r")));
        if matches!(kind, "column" | "line") && kinds.iter().all(|k| matches!(k.name.as_str(), "c:barChart" | "c:lineChart")) && (kinds.len() > 1 || axes.iter().any(|a| a.get("c:title").is_some())) {
            let words = |e: Option<&El>| { let mut v = vec![]; if let Some(e) = e { e.all("a:t", &mut v); } v.iter().map(|x| x.text()).collect::<String>() };
            let (mut types, mut right, mut lab) = (vec![], vec![], vec![]);
            for k in &kinds { for s in k.els().filter(|s| s.name == "c:ser") {
                types.push(if k.name == "c:barChart" { "column" } else { "line" }); right.push(far(k));
                let l = s.get("c:dLbls").or(k.get("c:dLbls")).filter(|l| l.get("c:showVal").is_some_and(|v| v.at("val") == Some("1")));
                lab.push(l.map(|l| l.get("c:dLblPos").and_then(|p| p.at("val")).unwrap_or("t").to_string()));
            } }
            let ax = |r: bool| axes.iter().find(|a| (a.get("c:axPos").and_then(|p| p.at("val")) == Some("r")) == r).map(|a| {
                let n = |e: Option<&El>| e.and_then(|v| v.num("val"));
                json!({ "title": words(a.get("c:title")), "max": n(a.get("c:scaling").and_then(|s| s.get("c:max"))), "min": n(a.get("c:scaling").and_then(|s| s.get("c:min"))), "step": n(a.get("c:majorUnit")) })
            });
            d["labels"] = json!(lab.iter().any(|l| l.is_some()));
            d["mix"] = json!({ "types": types, "right": right, "lab": lab, "l": ax(false), "r": ax(true), "gap": kinds[0].get("c:gapWidth").and_then(|g| g.num("val")).unwrap_or(150.0), "frame": c.get("c:spPr").is_none(), "font": c.get("c:txPr").and_then(|t| t.find("a:latin")).and_then(|l| l.at("typeface")) });
        }
        Some((d, own))
    }

    fn smart(&mut self, i: &El) -> (Value, bool) {
        let of = |a: &str| i.at(a).and_then(|r| self.rel.get(r)).map(|r| resolve(&r.1));
        let (dm, lo) = (of("r:dm"), of("r:lo"));
        let Some(m) = dm.and_then(|t| xml_part(&mut self.z, &t)) else { return (json!({ "label": "SmartArt" }), false) };
        let uid = lo.and_then(|t| xml_part(&mut self.z, &t)).and_then(|l| l.at("uniqueId").map(String::from)).unwrap_or_default();
        let mut pts = vec![]; m.all("dgm:pt", &mut pts);
        let mut cx = vec![]; m.all("dgm:cxn", &mut cx);
        let words = |p: &El| { let mut v = vec![]; p.all("a:t", &mut v); v.iter().map(|t| t.text()).collect::<String>() };
        let root = pts.iter().find(|p| p.at("type") == Some("doc")).and_then(|p| p.at("modelId")).unwrap_or("").to_string();
        let mut items = vec![];
        fn walk(at: &str, pts: &[&El], cx: &[&El], words: &dyn Fn(&El) -> String, items: &mut Vec<String>, depth: u8) {
            let mut k: Vec<&&El> = cx.iter().filter(|c| c.at("srcId") == Some(at) && matches!(c.at("type"), None | Some("parOf"))).collect();
            k.sort_by_key(|c| c.at("srcOrd").and_then(|v| v.parse::<u32>().ok()).unwrap_or(0));
            for c in k { let id = c.at("destId").unwrap_or(""); if let Some(p) = pts.iter().find(|p| p.at("modelId") == Some(id)) { items.push(words(p)); if depth < 8 { walk(id, pts, cx, words, items, depth + 1) } } }
        }
        walk(&root, &pts, &cx, &words, &mut items, 0);
        let kind = ["process", "list", "chevrons", "pyramid", "venn", "matrix", "cycle", "tree"].into_iter().find(|k| crate::docx_write::layout_id(k).0 == uid).unwrap_or("list");
        // Word keeps a drawn copy; show that, so it looks as it did there.
        let mut ext = vec![]; m.all("dsp:dataModelExt", &mut ext);
        let copy = ext.first().and_then(|e| e.at("relId")).and_then(|r| self.rel.get(r)).map(|r| resolve(&r.1)).and_then(|t| { let x = xml_part(&mut self.z, &t); if let Some((d, f)) = t.rsplit_once('/') { let old = std::mem::replace(&mut self.rel, rels(&mut self.z, d, f)); let v = x.as_ref().and_then(|x| x.find("dsp:spTree")).map(|s| self.group(s).0); self.rel = old; v } else { None } });
        let mut d = json!({ "layout": kind, "items": items });
        let own = copy.is_none();
        if let Some(c) = copy { d["view"] = c.data["kids"].clone(); }
        (d, own)
    }

    /// The older drawing language: text boxes and simple shapes are read, the rest is carried whole.
    pub(super) fn vml(&mut self, k: &El, base: &Run, out: &mut Vec<Run>) {
        let s = k.els().find(|s| s.name.starts_with("v:") && s.name != "v:shapetype" || s.name == "v:group");
        let st: HashMap<String, String> = s.and_then(|s| s.at("style")).unwrap_or("").split(';').filter_map(|p| p.split_once(':')).map(|(a, b)| (a.trim().to_string(), b.trim().to_string())).collect();
        let len = |n: &str| st.get(n).and_then(|v| { let (num, f) = if let Some(x) = v.strip_suffix("in") { (x, 72.0) } else if let Some(x) = v.strip_suffix("cm") { (x, 28.35) } else if let Some(x) = v.strip_suffix("mm") { (x, 2.835) } else if let Some(x) = v.strip_suffix("px") { (x, 0.75) } else { (v.trim_end_matches("pt"), 1.0) }; num.parse::<f32>().ok().map(|n| r2(n * f)) });
        if let Some(w) = s.filter(|s| s.at("id").is_some_and(|i| i.contains("Watermark") || i.contains("WaterMark")) || self.in_head && s.get("v:textpath").is_some() && st.get("position").is_some_and(|p| p == "absolute")) {
            if let Some(p) = w.get("v:textpath") {
                let see = w.get("v:fill").and_then(|f| f.at("opacity")).and_then(|o| o.strip_suffix('f').and_then(|v| v.parse::<f32>().ok()).map(|v| v / 65536.0).or(o.trim_end_matches('%').parse().ok())).unwrap_or(1.0);
                let font = p.at("style").and_then(|s| s.split("font-family:").nth(1)).map(|f| f.split(';').next().unwrap_or("").replace(['"', '\''], "")).unwrap_or_default();
                self.mark = Some(p.at("string").unwrap_or("").into());
                self.markst = (!w.at("id").is_some_and(|i| i.starts_with("FoolscapWatermark"))).then(|| json!({ "w": len("width").unwrap_or(460.0), "h": len("height").unwrap_or(92.0), "rot": st.get("rotation").and_then(|r| r.parse::<f32>().ok()).unwrap_or(0.0), "color": color(w.at("fillcolor").map(|c| c.split_whitespace().next().unwrap_or("").trim_start_matches('#'))), "see": see, "font": font }));
                return;
            }
            if let Some(i) = w.get("v:imagedata") { if let Some(src) = i.at("r:id").map(String::from).and_then(|id| self.rel.get(&id).map(|r| resolve(&r.1))).and_then(|t| part(&mut self.z, &t)).and_then(|b| crate::other::data_url(&b)) { self.markpic = Some(Box::new(WmPic { src, w: len("width").unwrap_or(300.0), h: len("height").unwrap_or(300.0), wash: i.at("gain").is_some() })); return } }
        }
        let mut o = Obj { w: len("width").unwrap_or(120.0), h: len("height").unwrap_or(60.0), ..Default::default() };
        let floats = st.get("position").is_some_and(|p| p == "absolute");
        o.wrap = if floats { if st.get("z-index").is_some_and(|z| z.starts_with('-')) { "behind" } else { "front" } } else { "inline" }.into();
        (o.x, o.y) = (len("margin-left").unwrap_or(0.0), len("margin-top").unwrap_or(0.0));
        o.alt = s.and_then(|s| s.at("alt")).unwrap_or("").into();
        if k.name == "w:pict" {
            if let Some(id) = k.find("v:imagedata").and_then(|i| i.at("r:id").map(String::from)) {
                if self.rel.get(&id).map(|r| resolve(&r.1)).and_then(|t| part(&mut self.z, &t)).is_some_and(|b| mime(&b).is_some()) { o.kind = "image".into(); return self.image(&id, o, None, base, out) }
            }
            if let Some(s) = s.filter(|s| matches!(s.name.as_str(), "v:rect" | "v:roundrect" | "v:oval" | "v:shape")) {
                let text = s.find("w:txbxContent").map(|t| self.text_box(t));
                if text.is_some() || s.name != "v:shape" {
                    let hue = |a: &str, d: &str| { let c = s.at(a).unwrap_or(d).split_whitespace().next().unwrap_or(""); match c { "white" => Some("#ffffff".into()), "black" => Some("#000000".into()), "red" => Some("#ff0000".to_string()), c => color(Some(c.trim_start_matches('#'))) } };
                    let off = |a: &str| matches!(s.at(a), Some("f" | "false"));
                    o.kind = if text.is_some() { "textbox" } else { "shape" }.into();
                    o.data = json!({ "prst": match s.name.as_str() { "v:oval" => "ellipse", "v:roundrect" => "roundRect", _ => "rect" }, "fill": if off("filled") { None } else { hue("fillcolor", "white") }, "stroke": if off("stroked") { None } else { hue("strokecolor", "black") }, "sw": 0.75 });
                    if let Some(t) = text { o.data["blocks"] = serde_json::to_value(t).unwrap_or_default(); }
                    return self.push_obj(o, base, out);
                }
            }
        }
        if let Some((s, p)) = s.and_then(|s| Some((s, s.get("v:textpath")?))) {
            let font = p.at("style").and_then(|s| s.split("font-family:").nth(1)).map(|f| f.split(';').next().unwrap_or("").replace("&quot;", "").replace(['"', '\''], "")).unwrap_or_default();
            o.kind = "art".into();
            o.data = json!({ "text": p.at("string").unwrap_or(""), "color": color(s.at("fillcolor").map(|c| c.split_whitespace().next().unwrap_or("").trim_start_matches('#'))).unwrap_or("#1f2523".into()), "look": "solid", "font": font, "raw": self.keep(k, "run", "") });
            return self.push_obj(o, base, out);
        }
        let label = match k.find("o:OLEObject").and_then(|x| x.at("ProgID")) { Some(p) if p.starts_with("Excel") => "Excel worksheet".to_string(), Some(p) if p.starts_with("Equation") => "Equation".into(), Some(p) if p.starts_with("Word") => "Word document".into(), Some(p) if p.starts_with("Package") => "Attached file".into(), Some(p) => p.split('.').next().unwrap_or("Object").into(), None => "Drawing".into() };
        if let Some(src) = k.find("v:imagedata").and_then(|i| i.at("r:id").map(String::from)).and_then(|id| self.bytes_of(&id)) { o.src = src; }
        o.kind = "kept".into();
        o.data = json!({ "label": label, "raw": self.keep(k, "run", "") });
        // A sheet or a file this program can open is shown as what it is, and still goes back untouched if it isn't changed.
        if let Some(b) = k.find("o:OLEObject").and_then(|x| x.at("r:id").map(String::from)).and_then(|id| self.rel.get(&id).map(|r| resolve(&r.1))).and_then(|p| part(&mut self.z, &p)) {
            if let Some(mut v) = label.starts_with("Excel").then(|| crate::embed::read_book(&b)).flatten() { v["raw"] = o.data["raw"].take(); v["fit"] = true.into(); o.kind = "sheet".into(); o.data = v; }
            else if let Some((name, _)) = (label == "Attached file").then(|| crate::embed::unpack(&b)).flatten() { o.kind = "file".into(); o.data["name"] = name.into(); }
        }
        self.push_obj(o, base, out);
    }

    /// Two versions of one thing: take the newer when it is understood, and keep both when it is not.
    pub(super) fn either(&mut self, k: &El, base: &Run, out: &mut Vec<Run>) {
        let c = k.get("mc:Choice");
        let needs = c.and_then(|c| c.at("Requires")).unwrap_or("").to_string();
        if let Some(d) = c.and_then(|c| c.get("w:drawing")) {
            if matches!(needs.as_str(), "wps" | "wpg" | "wpc") { return self.drawing(d, &needs, base, out) }
        }
        let mut o = c.and_then(|c| c.find("wp:inline").or(c.find("wp:anchor"))).map(place).unwrap_or(Obj { w: 120.0, h: 60.0, wrap: "inline".into(), ..Default::default() });
        if let Some(id) = k.find("a:blip").and_then(|b| b.at("r:embed").map(String::from)) { o.src = self.bytes_of(&id).unwrap_or_default(); }
        o.kind = "kept".into();
        o.data = json!({ "label": if needs == "wpi" { "Ink" } else { "Object" }, "raw": self.keep(k, "run", "") });
        self.push_obj(o, base, out);
    }
}

pub(super) fn mime(b: &[u8]) -> Option<&'static str> {
    Some(match b {
        [0x89, b'P', ..] => "image/png", [0xff, 0xd8, ..] => "image/jpeg", [b'G', b'I', b'F', ..] => "image/gif",
        [b'B', b'M', ..] => "image/bmp", [b'R', b'I', b'F', b'F', ..] => "image/webp", _ => return None,
    })
}
/// A freeform outline with plain numbers, as `M L C Q Z`.
fn curve(g: &El) -> Option<Value> {
    use std::fmt::Write;
    let p = g.get("a:pathLst")?.els().next()?;
    if g.get("a:pathLst")?.els().count() > 1 { return None }
    let e = |v: &str| v.parse::<f32>().ok().map(|v| r2(v / EMU));
    let mut d = String::new();
    let mut at = (0.0f32, 0.0f32);
    for c in p.els() {
        let pts: Option<Vec<(f32, f32)>> = c.els().map(|p| Some((e(p.at("x")?)?, e(p.at("y")?)?))).collect();
        let pts = pts?;
        let k = match c.name.as_str() { "a:moveTo" => 'M', "a:lnTo" => 'L', "a:cubicBezTo" => 'C', "a:quadBezTo" => 'Q', "a:close" => { d.push('Z'); continue }
            "a:arcTo" => {
                let n = |a: &str| c.num(a);
                let (rx, ry, mut a, sw) = (n("wR")? / EMU, n("hR")? / EMU, (n("stAng")? / 60000.0).to_radians(), (n("swAng")? / 60000.0).to_radians());
                let (cx, cy) = (at.0 - rx * a.cos(), at.1 - ry * a.sin());
                let steps = (sw.abs() / 1.5708).ceil().max(1.0); let s = sw / steps; let q = 4.0 / 3.0 * (s / 4.0).tan();
                for _ in 0..steps as u32 {
                    let b = a + s;
                    let _ = write!(d, "C{} {} {} {} {} {}", r2(cx + rx * (a.cos() - q * a.sin())), r2(cy + ry * (a.sin() + q * a.cos())), r2(cx + rx * (b.cos() + q * b.sin())), r2(cy + ry * (b.sin() - q * b.cos())), r2(cx + rx * b.cos()), r2(cy + ry * b.sin()));
                    a = b;
                }
                at = (cx + rx * a.cos(), cy + ry * a.sin());
                continue
            }
            _ => return None };
        d.push(k);
        for (i, (x, y)) in pts.iter().enumerate() { let _ = write!(d, "{}{x} {y}", if i > 0 { " " } else { "" }); }
        at = *pts.last()?;
    }
    Some(json!({ "w": e(p.at("w")?)?, "h": e(p.at("h")?)?, "d": d, "open": p.at("fill") == Some("none") }))
}
