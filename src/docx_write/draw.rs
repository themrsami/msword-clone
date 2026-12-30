//! Shapes, text boxes, WordArt, charts, diagrams and groups, saved as the objects Word itself makes.
use super::*;

const A: &str = "http://schemas.openxmlformats.org/drawingml/2006";
const MS: &str = "http://schemas.microsoft.com/office";
const SERIES: [&str; 5] = ["00805C", "B98A10", "3B78C9", "E0693F", "9A4FA8"];

fn s<'v>(d: &'v Value, k: &str) -> Option<&'v str> { d[k].as_str().filter(|v| !v.is_empty()) }
fn num(d: &Value, k: &str) -> Option<f32> { d[k].as_f64().map(|v| v as f32) }
fn solid(c: &str, alpha: Option<f32>) -> String {
    let a = alpha.filter(|a| *a < 1.0).map(|a| format!("<a:alpha val=\"{}\"/>", (a * 100_000.0) as i64)).unwrap_or_default();
    format!("<a:solidFill><a:srgbClr val=\"{}\">{a}</a:srgbClr></a:solidFill>", hex(c))
}
fn turn(ob: &Obj) -> String {
    let r = if ob.rot == 0.0 { String::new() } else { format!(" rot=\"{}\"", (ob.rot.rem_euclid(360.0) * 60000.0) as i64) };
    format!("{r}{}{}", if ob.fh { " flipH=\"1\"" } else { "" }, if ob.fv { " flipV=\"1\"" } else { "" })
}
/// `M`, `L`, `C`, `Q` and `Z` with absolute points, as this program writes its own outlines.
fn outline(p: &Value) -> Option<String> {
    let (w, h, d) = (num(p, "w")?, num(p, "h")?, s(p, "d")?);
    let e = |v: f32| (v * 12700.0).round() as i64;
    let mut o = format!("<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l=\"0\" t=\"0\" r=\"r\" b=\"b\"/><a:pathLst><a:path w=\"{}\" h=\"{}\"{}>", e(w), e(h), if p["open"] == true { " fill=\"none\"" } else { "" });
    let mut rest = d.trim();
    while let Some(c) = rest.chars().next() {
        let end = rest[1..].find(|c: char| c.is_ascii_alphabetic()).map(|i| i + 1).unwrap_or(rest.len());
        let n: Vec<f32> = rest[1..end].split(|c: char| c == ',' || c.is_whitespace()).filter_map(|v| v.parse().ok()).collect();
        rest = &rest[end..];
        let (tag, k) = match c { 'M' => ("moveTo", 1), 'L' => ("lnTo", 1), 'C' => ("cubicBezTo", 3), 'Q' => ("quadBezTo", 2), 'Z' | 'z' => { o.push_str("<a:close/>"); continue } _ => return None };
        if n.len() < k * 2 { return None }
        for g in n.chunks_exact(k * 2) {
            let _ = write!(o, "<a:{tag}>{}</a:{tag}>", g.chunks(2).map(|c| format!("<a:pt x=\"{}\" y=\"{}\"/>", e(c[0]), e(c[1]))).collect::<String>());
        }
    }
    Some(o + "</a:path></a:pathLst></a:custGeom>")
}
fn effects(d: &Value) -> String {
    let mut e = String::new();
    if let Some(c) = s(d, "glow") { let _ = write!(e, "<a:glow rad=\"76200\"><a:srgbClr val=\"{}\"><a:alpha val=\"60000\"/></a:srgbClr></a:glow>", hex(c)); }
    if d["shadow"].as_bool() == Some(true) || d["shadow"].as_str().is_some() { e.push_str("<a:outerShdw blurRad=\"76200\" dist=\"53882\" dir=\"2700000\" algn=\"tl\" rotWithShape=\"0\"><a:srgbClr val=\"000000\"><a:alpha val=\"40000\"/></a:srgbClr></a:outerShdw>"); }
    if d["soft"].as_bool() == Some(true) { e.push_str("<a:softEdge rad=\"63500\"/>"); }
    if e.is_empty() { e } else { format!("<a:effectLst>{e}</a:effectLst>") }
}
fn shape_props(ob: &Obj, x: f32, y: f32) -> String {
    let d = &ob.data;
    let geom = outline(&d["path"]).unwrap_or_else(|| {
        let adj: String = d["adj"].as_object().map(|m| m.iter().filter_map(|(k, v)| Some(format!("<a:gd name=\"{}\" fmla=\"val {}\"/>", esc(k), v.as_i64()?))).collect()).unwrap_or_default();
        format!("<a:prstGeom prst=\"{}\"><a:avLst>{adj}</a:avLst></a:prstGeom>", esc(s(d, "prst").unwrap_or("rect")))
    });
    let fill = match (s(d, "fill"), s(d, "fill2")) {
        (Some(a), Some(b)) => format!("<a:gradFill rotWithShape=\"1\"><a:gsLst><a:gs pos=\"0\"><a:srgbClr val=\"{}\"/></a:gs><a:gs pos=\"100000\"><a:srgbClr val=\"{}\"/></a:gs></a:gsLst><a:lin ang=\"{}\" scaled=\"0\"/></a:gradFill>", hex(a), hex(b), (num(d, "ang").unwrap_or(90.0) * 60000.0) as i64),
        (Some(a), None) => solid(a, num(d, "alpha")),
        _ => "<a:noFill/>".into(),
    };
    let sw = num(d, "sw").unwrap_or(1.25);
    let ln = match s(d, "stroke").filter(|_| sw > 0.0) {
        Some(c) => format!("<a:ln w=\"{}\">{}{}<a:round/>{}{}</a:ln>", emu(sw), solid(c, None), s(d, "dash").map(|v| format!("<a:prstDash val=\"{}\"/>", esc(v))).unwrap_or_default(),
            if d["head"].as_bool() == Some(true) { "<a:headEnd type=\"triangle\"/>" } else { "" }, if d["tail"].as_bool() == Some(true) { "<a:tailEnd type=\"triangle\"/>" } else { "" }),
        None => "<a:ln><a:noFill/></a:ln>".into(),
    };
    format!("<a:xfrm{}><a:off x=\"{}\" y=\"{}\"/><a:ext cx=\"{}\" cy=\"{}\"/></a:xfrm>{geom}{fill}{ln}{}", turn(ob), emu(x), emu(y), emu(ob.w), emu(ob.h), effects(d))
}

impl W<'_> {
    /// The object as Word's own kind, and the drawing language a reader needs for it. None: save the picture instead.
    pub(super) fn native(&mut self, ob: &Obj) -> Option<(String, &'static str)> {
        if let Some(raw) = ob.data.get("raw").filter(|r| r["el"] == "graphic") {
            if let Some(x) = self.unkeep(raw) { return Some((x, s(raw, "needs").map(|n| match n { "wps" => "wps", "wpg" => "wpg", "wpc" => "wpc", _ => "" }).unwrap_or(""))) }
        }
        let g = |uri: &str, x: String| format!("<a:graphic xmlns:a=\"{A}/main\"><a:graphicData uri=\"{uri}\">{x}</a:graphicData></a:graphic>");
        match ob.kind.as_str() {
            "shape" | "textbox" | "art" => Some((g(&format!("{MS}/word/2010/wordprocessingShape"), self.shape(ob, None)), "wps")),
            "group" => Some((g(&format!("{MS}/word/2010/wordprocessingGroup"), self.group(ob, None)), "wpg")),
            "chart" => { let id = self.chart(ob)?; Some((g(&format!("{A}/chart"), format!("<c:chart xmlns:c=\"{A}/chart\" r:id=\"{id}\"/>")), "")) }
            "diagram" => { let x = self.diagram(ob); Some((g(&format!("{A}/diagram"), x), "")) }
            _ => None,
        }
    }
    /// An Excel sheet or an attached file, with the picture Word shows for it.
    pub(super) fn embedded(&mut self, id: &str, ob: &Obj) -> Option<String> {
        let (prog, ext, ct, kind, b) = match ob.kind.as_str() {
            "sheet" => ("Excel.Sheet.12", "xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "package", crate::embed::book(&ob.data["cells"], &ob.data["vals"])?),
            "file" => ("Package", "bin", "application/vnd.openxmlformats-officedocument.oleObject", "oleObject", crate::embed::package(s(&ob.data, "name")?, &base64::engine::general_purpose::STANDARD.decode(ob.data["file"].as_str()?).ok()?)?),
            _ => return None,
        };
        let pic = self.picture(Some(id), &ob.src)?;
        let n = self.next();
        self.extra.push((format!("word/embeddings/object{n}.{ext}"), b, Some(ct.into())));
        let rid = self.rels.add(kind, &format!("embeddings/object{n}.{ext}"), false);
        let (w, h) = ((ob.w * 20.0) as i32, (ob.h * 20.0) as i32);
        Some(format!("<w:r><w:object w:dxaOrig=\"{w}\" w:dyaOrig=\"{h}\"><v:shape id=\"_fs{n}\" style=\"width:{}pt;height:{}pt\" alt=\"{}\" o:ole=\"\"><v:imagedata r:id=\"{pic}\" o:title=\"\"/></v:shape><o:OLEObject Type=\"Embed\" ProgID=\"{prog}\" ShapeID=\"_fs{n}\" DrawAspect=\"{}\" ObjectID=\"_{}\" r:id=\"{rid}\"/></w:object></w:r>", ob.w, ob.h, esc(&ob.alt), if ob.kind == "file" { "Icon" } else { "Content" }, 1700000000 + n))
    }
    /// Something this program only shows, written back exactly as it came.
    pub(super) fn unkeep(&mut self, raw: &Value) -> Option<String> {
        let mut x = raw["xml"].as_str()?.to_string();
        let no = self.next();
        let mut names = vec![];
        for (i, p) in raw["parts"].as_array().into_iter().flatten().enumerate() {
            let kind = p["type"].as_str()?;
            let id = if let Some(u) = p["url"].as_str() { self.rels.add(kind, u, true) } else { self.rels.add(kind, &format!("kept/{no}/{i}_{}", p["name"].as_str()?), false) };
            names.push((format!("@@{i}@@"), id));
        }
        for (a, b) in &names { x = x.replace(a, b); }
        for (i, p) in raw["parts"].as_array().into_iter().flatten().enumerate() {
            if p["url"].is_string() { continue }
            self.put_kept(p, &format!("word/kept/{no}"), &format!("{i}_"), &names)?;
        }
        Some(x)
    }
    fn put_kept(&mut self, p: &Value, dir: &str, pre: &str, names: &[(String, String)]) -> Option<()> {
        let name = format!("{pre}{}", p["name"].as_str()?);
        let mut b = base64::engine::general_purpose::STANDARD.decode(p["data"].as_str()?).ok()?;
        if p["ids"] == true {
            let mut t = String::from_utf8(b).ok()?;
            for (a, id) in names { t = t.replace(a, id); }
            b = t.into_bytes();
        }
        self.extra.push((format!("{dir}/{name}"), b, p["ct"].as_str().map(Into::into)));
        let Some(kids) = p["parts"].as_array().filter(|k| !k.is_empty()) else { return Some(()) };
        let mut r = format!("{HEAD}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">");
        for (i, k) in kids.iter().enumerate() {
            let t = k["type"].as_str().unwrap_or("");
            let t = if t.starts_with("http") { t.into() } else { format!("{REL}/{t}") };
            let (target, mode) = match k["url"].as_str() { Some(u) => (esc(u), " TargetMode=\"External\""), None => (format!("{name}.d/{i}_{}", esc(k["name"].as_str().unwrap_or("part"))), "") };
            let _ = write!(r, "<Relationship Id=\"{}\" Type=\"{t}\" Target=\"{target}\"{mode}/>", esc(k["id"].as_str().unwrap_or("")));
            if mode.is_empty() { self.put_kept(k, &format!("{dir}/{name}.d"), &format!("{i}_"), names); }
        }
        self.extra.push((format!("{dir}/_rels/{name}.rels"), (r + "</Relationships>").into_bytes(), None));
        Some(())
    }

    fn shape(&mut self, ob: &Obj, at: Option<(f32, f32)>) -> String {
        let d = &ob.data;
        let n = self.next();
        let (x, y) = at.unwrap_or((0.0, 0.0));
        let label = match ob.kind.as_str() { "textbox" => "Text Box", "art" => "WordArt", _ => s(d, "label").unwrap_or("Shape") };
        let head = if at.is_some() { format!("<wps:cNvPr id=\"{n}\" name=\"{} {n}\" descr=\"{}\"/>", esc(label), esc(&ob.alt)) } else { String::new() };
        let blocks: Vec<Block> = serde_json::from_value(d["blocks"].clone()).unwrap_or_default();
        let mut text = String::new();
        let mut warp = String::new();
        if ob.kind == "art" {
            let color = s(d, "color").unwrap_or("#185abd");
            let look = s(d, "look").unwrap_or("solid");
            let fill = |c: &str| format!("<w14:textFill><w14:solidFill><w14:srgbClr w14:val=\"{}\"/></w14:solidFill></w14:textFill>", hex(c));
            let line = |w: i64| format!("<w14:textOutline w14:w=\"{w}\" w14:cap=\"flat\" w14:cmpd=\"sng\" w14:algn=\"ctr\"><w14:solidFill><w14:srgbClr w14:val=\"{}\"/></w14:solidFill><w14:prstDash w14:val=\"solid\"/><w14:round/></w14:textOutline>", hex(color));
            let fx = match look {
                "outline" => line(9525) + &fill("#ffffff"),
                "inline" => line(22225) + &fill("#ffffff"),
                "block" => format!("<w14:shadow w14:blurRad=\"0\" w14:dist=\"38100\" w14:dir=\"2700000\" w14:sx=\"100000\" w14:sy=\"100000\" w14:kx=\"0\" w14:ky=\"0\" w14:algn=\"bl\"><w14:srgbClr w14:val=\"262B28\"><w14:alpha w14:val=\"72000\"/></w14:srgbClr></w14:shadow>{}", fill(color)),
                _ => fill(color),
            };
            let (font, size) = (esc(s(d, "font").unwrap_or("Georgia")), ((num(d, "size").unwrap_or(ob.h * 0.7) * 2.0).round() as i64).clamp(2, 3276));
            text = s(d, "text").unwrap_or("").split('\n').map(|l| format!("<w:p><w:pPr><w:spacing w:before=\"0\" w:after=\"0\" w:line=\"240\" w:lineRule=\"auto\"/><w:jc w:val=\"center\"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii=\"{font}\" w:hAnsi=\"{font}\" w:cs=\"{font}\"/><w:b/><w:color w:val=\"{}\"/><w:sz w:val=\"{size}\"/>{fx}</w:rPr><w:t xml:space=\"preserve\">{}</w:t></w:r></w:p>", hex(color), esc(l))).collect();
            warp = format!("<a:prstTxWarp prst=\"{}\"><a:avLst/></a:prstTxWarp>", s(d, "warp").unwrap_or(if look == "arch" { "textArchUp" } else { "textPlain" }));
        } else if !blocks.is_empty() {
            self.blocks(&blocks, &mut text);
            if !matches!(blocks.last(), Some(Block::P(_))) { text.push_str("<w:p/>"); }
        } else if let Some(t) = s(d, "text") {
            let left = s(d, "align") == Some("left");
            let ps: Vec<Block> = t.split('\n').map(|l| Block::P(Para { sa: Some(0.0), sb: Some(0.0), lh: Some(1.0), align: (!left).then(|| "center".into()),
                runs: vec![Run { t: l.into(), size: num(d, "size").or(Some(12.0)), color: s(d, "ink").map(Into::into), ..Default::default() }], ..Default::default() })).collect();
            self.blocks(&ps, &mut text);
        } else if ob.kind == "textbox" { text.push_str("<w:p/>"); }
        let ins: Vec<f32> = d["ins"].as_array().map(|a| a.iter().filter_map(|v| v.as_f64()).map(|v| v as f32).collect()).filter(|a: &Vec<f32>| a.len() == 4).unwrap_or(if ob.kind == "art" { vec![0.0; 4] } else { vec![7.2, 3.6, 7.2, 3.6] });
        let va = s(d, "va").unwrap_or(if ob.kind == "textbox" { "t" } else { "ctr" });
        let mut shell = ob.clone();
        if ob.kind == "art" { shell.data = serde_json::json!({ "sw": 0, "fill": d["fill"], "shadow": d["shadow"] }); }
        format!("<wps:wsp>{head}<wps:cNvSpPr{}/><wps:spPr>{}</wps:spPr>{}<wps:bodyPr rot=\"0\" vert=\"{}\" wrap=\"{}\" lIns=\"{}\" tIns=\"{}\" rIns=\"{}\" bIns=\"{}\" anchor=\"{}\" anchorCtr=\"0\">{warp}{}</wps:bodyPr></wps:wsp>",
            if ob.kind == "shape" { "" } else { " txBox=\"1\"" }, shape_props(&shell, x, y), if text.is_empty() { String::new() } else { format!("<wps:txbx><w:txbxContent>{text}</w:txbxContent></wps:txbx>") },
            esc(s(d, "vert").unwrap_or("horz")), if ob.kind == "art" { "none" } else { "square" }, emu(ins[0]), emu(ins[1]), emu(ins[2]), emu(ins[3]), esc(va), if d["fit"] == true { "<a:spAutoFit/>" } else { "<a:noAutofit/>" })
    }

    fn group(&mut self, ob: &Obj, at: Option<(f32, f32)>) -> String {
        let kids: Vec<Obj> = serde_json::from_value(ob.data["kids"].clone()).unwrap_or_default();
        let (w0, h0) = (num(&ob.data, "w").unwrap_or(ob.w), num(&ob.data, "h").unwrap_or(ob.h));
        let (x, y) = at.unwrap_or((0.0, 0.0));
        let mut o = String::new();
        for k in &kids {
            match k.kind.as_str() {
                "group" => o.push_str(&self.group(k, Some((k.x, k.y)))),
                "image" => if let Some(rid) = self.picture(None, &k.src) { o.push_str(&self.pic(k, &rid, (k.x, k.y), "Picture")) },
                _ => o.push_str(&self.shape(k, Some((k.x, k.y)))),
            }
        }
        let n = self.next();
        let (tag, name) = if at.is_some() { ("grpSp", format!("<wpg:cNvPr id=\"{n}\" name=\"Group {n}\"/>")) } else { ("wgp", String::new()) };
        format!("<wpg:{tag}>{name}<wpg:cNvGrpSpPr/><wpg:grpSpPr><a:xfrm{}><a:off x=\"{}\" y=\"{}\"/><a:ext cx=\"{}\" cy=\"{}\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"{}\" cy=\"{}\"/></a:xfrm></wpg:grpSpPr>{o}</wpg:{tag}>", turn(ob), emu(x), emu(y), emu(ob.w), emu(ob.h), emu(w0), emu(h0))
    }

    pub(super) fn pic(&mut self, ob: &Obj, rid: &str, at: (f32, f32), name: &str) -> String {
        let n = self.next();
        let d = &ob.data;
        let crop = if ob.crop.len() == 4 { let c = |i: usize| (ob.crop[i] * 100_000.0).round() as i64; format!("<a:srcRect l=\"{}\" t=\"{}\" r=\"{}\" b=\"{}\"/>", c(0), c(1), c(2), c(3)) } else { String::new() };
        let geom = match s(d, "geom") { Some("ellipse") => "ellipse", Some("rect") | None => "rect", _ => "roundRect" };
        let ln = num(d, "lw").filter(|w| *w > 0.0).map(|w| format!("<a:ln w=\"{}\">{}</a:ln>", emu(w), solid(s(d, "line").unwrap_or("#1f2523"), None))).unwrap_or_default();
        format!("<pic:pic><pic:nvPicPr><pic:cNvPr id=\"{n}\" name=\"{0}\" descr=\"{1}\"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed=\"{rid}\"/>{crop}<a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm{2}><a:off x=\"{3}\" y=\"{4}\"/><a:ext cx=\"{5}\" cy=\"{6}\"/></a:xfrm><a:prstGeom prst=\"{geom}\"><a:avLst/></a:prstGeom>{ln}{7}</pic:spPr></pic:pic>",
            esc(name), esc(&ob.alt), turn(ob), emu(at.0), emu(at.1), emu(ob.w.max(1.0)), emu(ob.h.max(1.0)), effects(d))
    }

    fn chart(&mut self, ob: &Obj) -> Option<String> {
        let d = &ob.data;
        let kind = s(d, "type").unwrap_or("column");
        let names: Vec<&str> = d["names"].as_array()?.iter().map(|v| v.as_str().unwrap_or("")).collect();
        let rows: Vec<(String, Vec<Option<f64>>)> = d["rows"].as_array()?.iter().filter_map(|r| r.as_array()).map(|r| (r.first().map(|v| v.as_str().map(Into::into).unwrap_or(v.to_string())).unwrap_or_default(), (0..names.len()).map(|i| r.get(i + 1).and_then(|v| v.as_f64())).collect())).collect();
        let n = self.next();
        let last = rows.len() + 1;
        let col = |i: usize| (b'B' + i.min(24) as u8) as char;
        let paint = |c: &str| format!("<c:spPr><a:solidFill><a:srgbClr val=\"{c}\"/></a:solidFill></c:spPr>");
        let color = |i: usize| d["colors"][i].as_str().map(hex).unwrap_or(SERIES[i % 5].into());
        let cats = format!("<c:strRef><c:f>Sheet1!$A$2:$A${last}</c:f><c:strCache><c:ptCount val=\"{}\"/>{}</c:strCache></c:strRef>", rows.len(), rows.iter().enumerate().map(|(i, r)| format!("<c:pt idx=\"{i}\"><c:v>{}</c:v></c:pt>", esc(&r.0))).collect::<String>());
        let points = |f: String, v: Vec<Option<f64>>| format!("<c:numRef><c:f>{f}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val=\"{}\"/>{}</c:numCache></c:numRef>", v.len(), v.iter().enumerate().filter_map(|(i, x)| x.map(|x| format!("<c:pt idx=\"{i}\"><c:v>{x}</c:v></c:pt>"))).collect::<String>());
        let labels = d["labels"] == true;
        let mix = d.get("mix").filter(|m| matches!(kind, "column" | "line") && m["types"].as_array().is_some_and(|t| t.len() == names.len()));
        let ser = |i: usize| {
            let c = color(i);
            let mut x = format!("<c:ser><c:idx val=\"{i}\"/><c:order val=\"{i}\"/><c:tx><c:strRef><c:f>Sheet1!${0}$1</c:f><c:strCache><c:ptCount val=\"1\"/><c:pt idx=\"0\"><c:v>{1}</c:v></c:pt></c:strCache></c:strRef></c:tx>", col(i), esc(names[i]));
            let marker = format!("<c:marker><c:symbol val=\"circle\"/><c:size val=\"6\"/>{}</c:marker>", paint(&c));
            let kind = match mix { Some(m) => m["types"][i].as_str().unwrap_or("column"), _ => kind };
            let labels = mix.map(|m| m["lab"][i].is_string()).unwrap_or(labels);
            match kind {
                "pie" | "ring" => {
                    let mut by: Vec<usize> = (0..rows.len()).collect();
                    by.sort_by(|a, b| rows[*b].1[i].unwrap_or(0.0).total_cmp(&rows[*a].1[i].unwrap_or(0.0)));
                    let mut rank = vec![0; rows.len()];
                    for (k, r) in by.iter().enumerate() { rank[*r] = k }
                    for (k, r) in rank.iter().enumerate() { let _ = write!(x, "<c:dPt><c:idx val=\"{k}\"/><c:bubble3D val=\"0\"/>{}</c:dPt>", paint(&color(*r))); }
                }
                "line" | "radar" => { let _ = write!(x, "<c:spPr><a:ln w=\"22225\"><a:solidFill><a:srgbClr val=\"{c}\"/></a:solidFill></a:ln></c:spPr>{marker}"); }
                "scatter" => { let _ = write!(x, "<c:spPr><a:ln w=\"19050\"><a:noFill/></a:ln></c:spPr>{marker}"); }
                "area" => { let _ = write!(x, "<c:spPr><a:solidFill><a:srgbClr val=\"{c}\"><a:alpha val=\"45000\"/></a:srgbClr></a:solidFill></c:spPr>"); }
                _ => { x.push_str(&paint(&c)); x.push_str("<c:invertIfNegative val=\"0\"/>"); }
            }
            if labels { let _ = write!(x, "<c:dLbls><c:showLegendKey val=\"0\"/><c:showVal val=\"1\"/><c:showCatName val=\"0\"/><c:showSerName val=\"0\"/><c:showPercent val=\"0\"/><c:showBubbleSize val=\"0\"/></c:dLbls>"); }
            let v = points(format!("Sheet1!${0}$2:${0}${last}", col(i)), rows.iter().map(|r| r.1[i]).collect());
            if kind == "scatter" {
                let _ = write!(x, "<c:xVal>{}</c:xVal><c:yVal>{v}</c:yVal><c:smooth val=\"0\"/>", points(format!("Sheet1!$A$2:$A${last}"), rows.iter().map(|r| r.0.trim().parse().ok()).collect()));
            } else { let _ = write!(x, "<c:cat>{cats}</c:cat><c:val>{v}</c:val>{}", if kind == "line" { "<c:smooth val=\"0\"/>" } else { "" }); }
            x + "</c:ser>"
        };
        let all: String = (0..names.len()).map(ser).collect();
        let axes = "<c:axId val=\"111111\"/><c:axId val=\"222222\"/>";
        let plot = match kind {
            "pie" => format!("<c:pieChart><c:varyColors val=\"1\"/>{all}<c:firstSliceAng val=\"0\"/></c:pieChart>"),
            "ring" => format!("<c:doughnutChart><c:varyColors val=\"1\"/>{all}<c:firstSliceAng val=\"0\"/><c:holeSize val=\"55\"/></c:doughnutChart>"),
            "line" => format!("<c:lineChart><c:grouping val=\"standard\"/><c:varyColors val=\"0\"/>{all}<c:marker val=\"1\"/>{axes}</c:lineChart>"),
            "area" => format!("<c:areaChart><c:grouping val=\"standard\"/><c:varyColors val=\"0\"/>{all}{axes}</c:areaChart>"),
            "radar" => format!("<c:radarChart><c:radarStyle val=\"marker\"/><c:varyColors val=\"0\"/>{all}{axes}</c:radarChart>"),
            "scatter" => format!("<c:scatterChart><c:scatterStyle val=\"lineMarker\"/><c:varyColors val=\"0\"/>{all}{axes}</c:scatterChart>"),
            k => format!("<c:barChart><c:barDir val=\"{}\"/><c:grouping val=\"{}\"/><c:varyColors val=\"0\"/>{all}<c:gapWidth val=\"60\"/>{}{axes}</c:barChart>", if k == "bar" { "bar" } else { "col" }, if k == "stacked" { "stacked" } else { "clustered" }, if k == "stacked" { "<c:overlap val=\"100\"/>" } else { "" }),
        };
        let thin = "<c:spPr><a:ln w=\"9525\"><a:solidFill><a:srgbClr val=\"DDE1DE\"/></a:solidFill></a:ln></c:spPr>";
        let bar = kind == "bar";
        let ax = |tag: &str, id: u32, cross: u32, pos: &str, grid: bool| format!("<c:{tag}><c:axId val=\"{id}\"/><c:scaling><c:orientation val=\"{}\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"{pos}\"/>{}<c:numFmt formatCode=\"General\" sourceLinked=\"1\"/><c:majorTickMark val=\"none\"/><c:minorTickMark val=\"none\"/><c:tickLblPos val=\"{}\"/>{thin}<c:crossAx val=\"{cross}\"/><c:crosses val=\"{}\"/>{}</c:{tag}>",
            if bar && tag == "catAx" { "maxMin" } else { "minMax" }, if grid { format!("<c:majorGridlines>{thin}</c:majorGridlines>") } else { String::new() }, if tag == "catAx" { "low" } else { "nextTo" }, if bar && tag == "valAx" { "max" } else { "autoZero" }, if tag == "catAx" { "<c:auto val=\"1\"/><c:lblAlgn val=\"ctr\"/><c:lblOffset val=\"100\"/><c:noMultiLvlLbl val=\"0\"/>" } else { "<c:crossBetween val=\"between\"/>" });
        let axes = match kind { "pie" | "ring" => String::new(), "scatter" => (ax("valAx", 111111, 222222, "b", false) + &ax("valAx", 222222, 111111, "l", true)).replace("\"between\"", "\"midCat\""), _ => ax("catAx", 111111, 222222, if bar { "l" } else { "b" }, false) + &ax("valAx", 222222, 111111, if bar { "b" } else { "l" }, true) };
        let (plot, axes) = match mix {
            None => (plot, axes),
            // Columns first and lines over them, each with the scale it belongs to.
            Some(m) => {
                let right = |i: usize| m["right"][i] == true;
                let pick = |line: bool, r: bool| -> String { (0..names.len()).filter(|i| (m["types"][*i] == "line") == line && right(*i) == r).map(ser).collect() };
                let ids = |r: bool| if r { "<c:axId val=\"333333\"/><c:axId val=\"444444\"/>" } else { "<c:axId val=\"111111\"/><c:axId val=\"222222\"/>" };
                let mut p = String::new();
                for r in [false, true] { let b = pick(false, r); if !b.is_empty() { let _ = write!(p, "<c:barChart><c:barDir val=\"col\"/><c:grouping val=\"clustered\"/><c:varyColors val=\"0\"/>{b}<c:gapWidth val=\"{}\"/>{}</c:barChart>", m["gap"].as_f64().unwrap_or(150.0) as i32, ids(r)); } }
                for r in [false, true] { let b = pick(true, r); if !b.is_empty() { let _ = write!(p, "<c:lineChart><c:grouping val=\"standard\"/><c:varyColors val=\"0\"/>{b}<c:marker val=\"1\"/>{}</c:lineChart>", ids(r)); } }
                let dress = |x: String, a: &Value| {
                    let n = |k: &str, t: &str| a[k].as_f64().map(|v| format!("<c:{t} val=\"{v}\"/>")).unwrap_or_default();
                    let t = a["title"].as_str().filter(|t| !t.is_empty()).map(|t| format!("<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz=\"900\" b=\"0\"/></a:pPr><a:r><a:rPr lang=\"en-US\" sz=\"900\" b=\"0\"/><a:t>{}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val=\"0\"/></c:title>", esc(t))).unwrap_or_default();
                    x.replacen("<c:orientation val=\"minMax\"/>", &format!("<c:orientation val=\"minMax\"/>{}{}", n("max", "max"), n("min", "min")), 1).replacen("<c:numFmt", &format!("{t}<c:numFmt"), 1).replacen("<c:crossBetween val=\"between\"/>", &format!("<c:crossBetween val=\"between\"/>{}", n("step", "majorUnit")), 1)
                };
                let mut a = ax("catAx", 111111, 222222, "b", false) + &dress(ax("valAx", 222222, 111111, "l", true), &m["l"]);
                if (0..names.len()).any(right) { a += &ax("catAx", 333333, 444444, "b", false).replacen("<c:delete val=\"0\"/>", "<c:delete val=\"1\"/>", 1); a += &dress(ax("valAx", 444444, 333333, "r", false), &m["r"]).replacen("<c:crosses val=\"autoZero\"/>", "<c:crosses val=\"max\"/>", 1); }
                (p, a)
            }
        };
        let title = s(d, "title").map(|t| format!("<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz=\"1300\" b=\"1\"/></a:pPr><a:r><a:rPr lang=\"en-US\" sz=\"1300\" b=\"1\"/><a:t>{}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val=\"0\"/></c:title>", esc(t))).unwrap_or_default();
        let legend = if names.len() > 1 || matches!(kind, "pie" | "ring") { format!("<c:legend><c:legendPos val=\"{}\"/><c:overlay val=\"0\"/></c:legend>", if matches!(kind, "pie" | "ring") { "r" } else { "t" }) } else { String::new() };
        let x = format!("{HEAD}<c:chartSpace xmlns:c=\"{A}/chart\" xmlns:a=\"{A}/main\" xmlns:r=\"{REL}\"><c:date1904 val=\"0\"/><c:roundedCorners val=\"0\"/><c:chart>{title}<c:autoTitleDeleted val=\"{}\"/><c:plotArea><c:layout/>{plot}{axes}</c:plotArea>{legend}<c:plotVisOnly val=\"1\"/><c:dispBlanksAs val=\"gap\"/></c:chart><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz=\"1000\"/></a:pPr><a:endParaRPr lang=\"en-US\"/></a:p></c:txPr><c:externalData r:id=\"rId1\"><c:autoUpdate val=\"0\"/></c:externalData></c:chartSpace>", title.is_empty() as u8);
        let book = sheet(&names, &rows)?;
        self.extra.push((format!("word/charts/chart{n}.xml"), x.into_bytes(), Some("application/vnd.openxmlformats-officedocument.drawingml.chart+xml".into())));
        self.extra.push((format!("word/charts/_rels/chart{n}.xml.rels"), format!("{HEAD}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"{REL}/package\" Target=\"../embeddings/data{n}.xlsx\"/></Relationships>").into_bytes(), None));
        self.extra.push((format!("word/embeddings/data{n}.xlsx"), book, Some("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet".into())));
        Some(self.rels.add("chart", &format!("charts/chart{n}.xml"), false))
    }

    fn diagram(&mut self, ob: &Obj) -> String {
        let d = &ob.data;
        let kind = s(d, "layout").unwrap_or("process");
        let items: Vec<&str> = d["items"].as_array().into_iter().flatten().filter_map(|v| v.as_str()).collect();
        let n = self.next();
        let (uid, cat) = layout_id(kind);
        let mut pts = format!("<dgm:pt modelId=\"1\" type=\"doc\"><dgm:prSet loTypeId=\"{uid}\" loCatId=\"{cat}\" qsTypeId=\"urn:microsoft.com/office/officeart/2005/8/quickstyle/simple1\" qsCatId=\"simple\" csTypeId=\"urn:microsoft.com/office/officeart/2005/8/colors/accent1_2\" csCatId=\"accent1\" phldr=\"0\"/><dgm:spPr/><dgm:t><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang=\"en-US\"/></a:p></dgm:t></dgm:pt>");
        let mut cx = String::new();
        for (i, t) in items.iter().enumerate() {
            let (id, p, sb, c) = (10 + i, 1000 + i, 2000 + i, 3000 + i);
            // A hierarchy hangs everything after the first entry under it.
            let (src, ord) = if kind == "tree" && i > 0 { (10, i - 1) } else { (1, if kind == "tree" { 0 } else { i }) };
            let _ = write!(pts, "<dgm:pt modelId=\"{id}\"><dgm:prSet phldr=\"0\"/><dgm:spPr/><dgm:t><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang=\"en-US\"/><a:t>{}</a:t></a:r></a:p></dgm:t></dgm:pt><dgm:pt modelId=\"{p}\" type=\"parTrans\" cxnId=\"{c}\"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang=\"en-US\"/></a:p></dgm:t></dgm:pt><dgm:pt modelId=\"{sb}\" type=\"sibTrans\" cxnId=\"{c}\"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang=\"en-US\"/></a:p></dgm:t></dgm:pt>", esc(t));
            let _ = write!(cx, "<dgm:cxn modelId=\"{c}\" srcId=\"{src}\" destId=\"{id}\" srcOrd=\"{ord}\" destOrd=\"0\" parTransId=\"{p}\" sibTransId=\"{sb}\"/>");
        }
        let ns = format!("xmlns:dgm=\"{A}/diagram\" xmlns:a=\"{A}/main\" xmlns:r=\"{REL}\"");
        let data = format!("{HEAD}<dgm:dataModel {ns}><dgm:ptLst>{pts}</dgm:ptLst><dgm:cxnLst>{cx}</dgm:cxnLst><dgm:bg/><dgm:whole/></dgm:dataModel>");
        let label = |name: &str, fill: &str, tx: &str| format!("<dgm:styleLbl name=\"{name}\"><dgm:fillClrLst meth=\"repeat\">{fill}</dgm:fillClrLst><dgm:linClrLst meth=\"repeat\"><a:schemeClr val=\"lt1\"/></dgm:linClrLst><dgm:effectClrLst/><dgm:txLinClrLst/><dgm:txFillClrLst meth=\"repeat\"><a:schemeClr val=\"{tx}\"/></dgm:txFillClrLst><dgm:txEffectClrLst/></dgm:styleLbl>");
        let deep = format!("<a:srgbClr val=\"{}\"/>", SERIES[0]);
        let colors = format!("{HEAD}<dgm:colorsDef {ns} uniqueId=\"urn:foolscap:colors:green\"><dgm:title val=\"\"/><dgm:desc val=\"\"/><dgm:catLst><dgm:cat type=\"accent1\" pri=\"11200\"/></dgm:catLst>{}{}{}</dgm:colorsDef>", label("node1", &deep, "lt1"), label("sibTrans2D1", "<a:srgbClr val=\"A9B2AD\"/>", "lt1"), label("vennNode1", "<a:srgbClr val=\"00805C\"><a:alpha val=\"50000\"/></a:srgbClr>", "tx1"));
        let st = |name: &str| format!("<dgm:styleLbl name=\"{name}\"><dgm:scene3d><a:camera prst=\"orthographicFront\"/><a:lightRig rig=\"threePt\" dir=\"t\"/></dgm:scene3d><dgm:sp3d/><dgm:txPr/><dgm:style><a:lnRef idx=\"2\"><a:scrgbClr r=\"0\" g=\"0\" b=\"0\"/></a:lnRef><a:fillRef idx=\"1\"><a:scrgbClr r=\"0\" g=\"0\" b=\"0\"/></a:fillRef><a:effectRef idx=\"0\"><a:scrgbClr r=\"0\" g=\"0\" b=\"0\"/></a:effectRef><a:fontRef idx=\"minor\"><a:schemeClr val=\"lt1\"/></a:fontRef></dgm:style></dgm:styleLbl>");
        let quick = format!("{HEAD}<dgm:styleDef {ns} uniqueId=\"urn:foolscap:quickstyle:plain\"><dgm:title val=\"\"/><dgm:desc val=\"\"/><dgm:catLst><dgm:cat type=\"simple\" pri=\"10100\"/></dgm:catLst><dgm:scene3d><a:camera prst=\"orthographicFront\"/><a:lightRig rig=\"threePt\" dir=\"t\"/></dgm:scene3d>{}{}{}</dgm:styleDef>", st("node1"), st("sibTrans2D1"), st("vennNode1"));
        let layout = format!("{HEAD}<dgm:layoutDef {ns} uniqueId=\"{uid}\"><dgm:title val=\"\"/><dgm:desc val=\"\"/><dgm:catLst><dgm:cat type=\"{cat}\" pri=\"1000\"/></dgm:catLst>{}</dgm:layoutDef>", layout_def(kind));
        let ids: Vec<String> = [("diagramData", "data", data), ("diagramLayout", "layout", layout), ("diagramQuickStyle", "quickStyle", quick), ("diagramColors", "colors", colors)].into_iter().map(|(rel, f, x)| {
            let ct = match f { "data" => "diagramData", "layout" => "diagramLayout", "quickStyle" => "diagramStyle", _ => "diagramColors" };
            self.extra.push((format!("word/diagrams/{f}{n}.xml"), x.into_bytes(), Some(format!("application/vnd.openxmlformats-officedocument.drawingml.{ct}+xml"))));
            self.rels.add(rel, &format!("diagrams/{f}{n}.xml"), false)
        }).collect();
        format!("<dgm:relIds xmlns:dgm=\"{A}/diagram\" r:dm=\"{}\" r:lo=\"{}\" r:qs=\"{}\" r:cs=\"{}\"/>", ids[0], ids[1], ids[2], ids[3])
    }
}

/// The name each layout has in Office, so its own gallery recognises the diagram.
pub fn layout_id(kind: &str) -> (&'static str, &'static str) {
    match kind {
        "list" => ("urn:microsoft.com/office/officeart/2005/8/layout/vList2", "list"),
        "chevrons" => ("urn:microsoft.com/office/officeart/2005/8/layout/chevron1", "process"),
        "pyramid" => ("urn:microsoft.com/office/officeart/2005/8/layout/pyramid1", "pyramid"),
        "venn" => ("urn:microsoft.com/office/officeart/2005/8/layout/venn1", "relationship"),
        "matrix" => ("urn:microsoft.com/office/officeart/2005/8/layout/default", "list"),
        "cycle" => ("urn:microsoft.com/office/officeart/2005/8/layout/cycle2", "cycle"),
        "tree" => ("urn:microsoft.com/office/officeart/2005/8/layout/hierarchy1", "hierarchy"),
        _ => ("urn:microsoft.com/office/officeart/2005/8/layout/process1", "process"),
    }
}
/// A plain arrangement rule for each layout, for programs that read it instead of their own.
fn layout_def(kind: &str) -> String {
    let node = |shape: &str, style: &str| format!("<dgm:layoutNode name=\"node\" styleLbl=\"{style}\"><dgm:varLst><dgm:bulletEnabled val=\"1\"/></dgm:varLst><dgm:alg type=\"tx\"/><dgm:shape type=\"{shape}\" r:blip=\"\"><dgm:adjLst/></dgm:shape><dgm:presOf axis=\"desOrSelf\" ptType=\"node\"/><dgm:constrLst><dgm:constr type=\"tMarg\" refType=\"primFontSz\" fact=\"0.3\"/><dgm:constr type=\"bMarg\" refType=\"primFontSz\" fact=\"0.3\"/><dgm:constr type=\"lMarg\" refType=\"primFontSz\" fact=\"0.3\"/><dgm:constr type=\"rMarg\" refType=\"primFontSz\" fact=\"0.3\"/></dgm:constrLst><dgm:ruleLst><dgm:rule type=\"primFontSz\" val=\"5\" fact=\"NaN\" max=\"NaN\"/></dgm:ruleLst></dgm:layoutNode>");
    let gap = "<dgm:forEach name=\"gaps\" axis=\"followSib\" ptType=\"sibTrans\" cnt=\"1\"><dgm:layoutNode name=\"gap\"><dgm:alg type=\"sp\"/><dgm:shape r:blip=\"\"><dgm:adjLst/></dgm:shape><dgm:presOf/><dgm:constrLst/><dgm:ruleLst/></dgm:layoutNode></dgm:forEach>";
    let (alg, shape, style, extra) = match kind {
        "list" => ("<dgm:alg type=\"lin\"><dgm:param type=\"linDir\" val=\"fromT\"/></dgm:alg>", "roundRect", "node1", "<dgm:constr type=\"h\" for=\"ch\" forName=\"node\" refType=\"h\"/><dgm:constr type=\"h\" for=\"ch\" forName=\"gap\" refType=\"h\" fact=\"0.1\"/>"),
        "cycle" => ("<dgm:alg type=\"cycle\"><dgm:param type=\"stAng\" val=\"0\"/><dgm:param type=\"spanAng\" val=\"360\"/></dgm:alg>", "roundRect", "node1", "<dgm:constr type=\"w\" for=\"ch\" forName=\"node\" refType=\"w\"/><dgm:constr type=\"h\" for=\"ch\" forName=\"node\" refType=\"w\" refFor=\"ch\" refForName=\"node\" fact=\"0.5\"/><dgm:constr type=\"sibSp\" refType=\"w\" refFor=\"ch\" refForName=\"node\" fact=\"0.4\"/>"),
        "venn" => ("<dgm:alg type=\"cycle\"><dgm:param type=\"stAng\" val=\"0\"/><dgm:param type=\"spanAng\" val=\"360\"/></dgm:alg>", "ellipse", "vennNode1", "<dgm:constr type=\"w\" for=\"ch\" forName=\"node\" refType=\"w\"/><dgm:constr type=\"h\" for=\"ch\" forName=\"node\" refType=\"w\" refFor=\"ch\" refForName=\"node\"/><dgm:constr type=\"sibSp\" refType=\"w\" refFor=\"ch\" refForName=\"node\" fact=\"-0.3\"/>"),
        "pyramid" => ("<dgm:alg type=\"pyra\"><dgm:param type=\"linDir\" val=\"fromT\"/></dgm:alg>", "trapezoid", "node1", "<dgm:constr type=\"w\" for=\"ch\" forName=\"node\" refType=\"w\"/><dgm:constr type=\"h\" for=\"ch\" forName=\"node\" refType=\"h\"/>"),
        "matrix" | "tree" => ("<dgm:alg type=\"snake\"><dgm:param type=\"grDir\" val=\"tL\"/><dgm:param type=\"flowDir\" val=\"row\"/><dgm:param type=\"contDir\" val=\"sameDir\"/><dgm:param type=\"off\" val=\"ctr\"/></dgm:alg>", "rect", "node1", "<dgm:constr type=\"w\" for=\"ch\" forName=\"node\" refType=\"w\"/><dgm:constr type=\"h\" for=\"ch\" forName=\"node\" refType=\"w\" refFor=\"ch\" refForName=\"node\" fact=\"0.6\"/><dgm:constr type=\"w\" for=\"ch\" forName=\"gap\" refType=\"w\" refFor=\"ch\" refForName=\"node\" fact=\"0.1\"/><dgm:constr type=\"sp\" refType=\"w\" refFor=\"ch\" refForName=\"gap\"/>"),
        k => ("<dgm:alg type=\"lin\"/>", if k == "chevrons" { "chevron" } else { "roundRect" }, "node1", "<dgm:constr type=\"w\" for=\"ch\" forName=\"node\" refType=\"w\"/><dgm:constr type=\"h\" for=\"ch\" forName=\"node\" refType=\"w\" refFor=\"ch\" refForName=\"node\" fact=\"0.5\"/><dgm:constr type=\"w\" for=\"ch\" forName=\"gap\" refType=\"w\" refFor=\"ch\" refForName=\"node\" fact=\"0.15\"/>"),
    };
    let gaps = if matches!(kind, "cycle" | "venn" | "pyramid") { "" } else { gap };
    format!("<dgm:layoutNode name=\"diagram\"><dgm:varLst><dgm:dir/><dgm:resizeHandles val=\"exact\"/></dgm:varLst>{alg}<dgm:shape r:blip=\"\"><dgm:adjLst/></dgm:shape><dgm:presOf/><dgm:constrLst>{extra}<dgm:constr type=\"primFontSz\" for=\"ch\" ptType=\"node\" op=\"equ\" val=\"65\"/></dgm:constrLst><dgm:ruleLst/><dgm:forEach name=\"nodes\" axis=\"ch\" ptType=\"node\">{}{gaps}</dgm:forEach></dgm:layoutNode>", node(shape, style))
}

/// The figures behind a chart as a small workbook, so Word's Edit Data opens them.
fn sheet(names: &[&str], rows: &[(String, Vec<Option<f64>>)]) -> Option<Vec<u8>> {
    let col = |i: usize| (b'A' + i.min(25) as u8) as char;
    let text = |r: usize, c: usize, t: &str| format!("<c r=\"{}{r}\" t=\"inlineStr\"><is><t xml:space=\"preserve\">{}</t></is></c>", col(c), esc(t));
    let mut x = format!("<row r=\"1\">{}{}</row>", text(1, 0, ""), names.iter().enumerate().map(|(i, n)| text(1, i + 1, n)).collect::<String>());
    for (i, (n, v)) in rows.iter().enumerate() {
        let r = i + 2;
        let first = match n.trim().parse::<f64>() { Ok(v) if v.is_finite() => format!("<c r=\"A{r}\"><v>{v}</v></c>"), _ => text(r, 0, n) };
        let _ = write!(x, "<row r=\"{r}\">{first}{}</row>", v.iter().enumerate().filter_map(|(k, v)| v.map(|v| format!("<c r=\"{}{r}\"><v>{v}</v></c>", col(k + 1)))).collect::<String>());
    }
    crate::embed::workbook(&x)
}
