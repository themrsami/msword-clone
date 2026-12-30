//! The document as it travels between the editor and the file on disk.
//! Lengths are points. Colours are `#rrggbb`. `None` means "inherit from the style".
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Mark {
    pub a: String,
    pub d: String,
    /// Shared by the two ends of a move.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mv: Option<String>,
}

macro_rules! sparse {
    ($(#[$m:meta])* pub struct $n:ident { $($(#[$fm:meta])* pub $f:ident : $t:ty),* $(,)? }) => {
        $(#[$m])*
        #[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
        #[serde(default)]
        pub struct $n { $($(#[$fm])* #[serde(skip_serializing_if = "is_default")] pub $f: $t),* }
    };
}
fn is_default<T: Default + PartialEq>(v: &T) -> bool {
    *v == T::default()
}

sparse! {
    pub struct Run {
        pub t: String,
        pub b: Option<bool>,
        pub i: Option<bool>,
        pub u: Option<String>,
        pub s: Option<bool>,
        pub va: Option<String>,
        pub font: Option<String>,
        pub size: Option<f32>,
        pub color: Option<String>,
        pub hl: Option<String>,
        pub caps: Option<bool>,
        pub sc: Option<bool>,
        pub fx: Option<String>,
        /// Letter spacing and the size kerning starts at, in points.
        pub sp: Option<f32>,
        /// How far the text is raised, in points; below 0 is lowered.
        pub pos: Option<f32>,
        pub kern: Option<f32>,
        pub lig: Option<String>,
        pub ds: Option<bool>,
        pub hide: Option<bool>,
        pub uc: Option<String>,
        /// Character style.
        pub st: Option<String>,
        /// Content control this run sits in.
        pub cc: Option<Value>,
        pub href: Option<String>,
        pub bm: Option<String>,
        /// The end of the bookmark of that name.
        pub be: Option<String>,
        /// Small letters over others that say how they are read: `b` the letters, `t` the reading, `pr` the rest as it came.
        pub ruby: Option<Value>,
        pub f: Option<String>,
        pub br: Option<String>,
        pub obj: Option<String>,
        pub note: Option<String>,
        pub math: Option<String>,
        pub ins: Option<Mark>,
        pub del: Option<Mark>,
        /// A tracked change of look: who, when, and how it was.
        pub fc: Option<Value>,
        pub cm: Vec<String>,
    }
}
sparse! {
    pub struct Tab {
        pub p: f32,
        pub a: Option<String>,
        pub l: Option<String>,
    }
}
sparse! {
    /// One side of a cell: line style, width in points, colour.
    pub struct Edge {
        pub s: Option<String>,
        pub w: Option<f32>,
        pub c: Option<String>,
    }
}
sparse! {
    pub struct Edges {
        pub t: Option<Edge>,
        pub l: Option<Edge>,
        pub b: Option<Edge>,
        pub r: Option<Edge>,
    }
}
sparse! {
    pub struct TStyle {
        pub id: String,
        pub name: String,
        pub border: Option<String>,
        pub color: Option<String>,
        pub hf: Option<String>,
        pub hc: Option<String>,
        pub hb: bool,
        pub bf: Option<String>,
        pub bf2: Option<String>,
        pub tf: Option<String>,
        pub tc: Option<String>,
        pub tb: bool,
        pub fb: bool,
    }
}
sparse! {
    /// One level of a list with its own numbering: format, text such as `%1.`, first number.
    pub struct Level {
        pub f: String,
        pub t: String,
        pub s: Option<u32>,
        pub font: Option<String>,
        /// A picture used as the bullet.
        pub pic: Option<String>,
        /// Every number in it is shown as 1, 2, 3.
        pub lgl: bool,
        pub b: Option<bool>,
        /// Indent and first line, when they are not the usual ones.
        pub il: Option<f32>,
        pub fi: Option<f32>,
    }
}
sparse! {
    pub struct Para {
        pub style: Option<String>,
        pub align: Option<String>,
        pub rtl: Option<bool>,
        pub il: Option<f32>,
        pub ir: Option<f32>,
        pub fi: Option<f32>,
        pub sb: Option<f32>,
        pub sa: Option<f32>,
        pub lh: Option<f32>,
        pub lp: Option<f32>,
        pub la: Option<f32>,
        pub tabs: Vec<Tab>,
        pub kn: Option<bool>,
        pub kl: Option<bool>,
        pub wc: Option<bool>,
        pub nl: bool,
        pub nh: bool,
        pub cs: Option<bool>,
        pub bds: Option<String>,
        pub bdw: Option<f32>,
        pub bdc: Option<String>,
        /// Space between border and text: top, left, bottom, right. Unset means 1, 4, 1, 4.
        pub bdp: Option<[f32; 4]>,
        pub shade: Option<String>,
        pub bd: Option<String>,
        pub list: Option<String>,
        pub lvl: u8,
        pub lid: Option<u32>,
        pub pb: bool,
        pub drop: Option<u8>,
        /// Colour, size, height and line of the drop cap, as Word gave them.
        pub dst: Option<Value>,
        /// The space above is left out, as it is where Word starts a new page before a paragraph.
        pub top0: bool,
        /// Content control wrapped round whole paragraphs.
        pub ctl: Option<Value>,
        /// This paragraph ends a section with its own page setup.
        pub sec: Option<Box<Sec>>,
        /// A tracked change of paragraph formatting.
        pub pc: Option<Value>,
        /// The paragraph mark itself was added (`ins`) or deleted (`del`).
        pub pm: Option<Value>,
        pub gen: Option<String>,
        pub runs: Vec<Run>,
    }
}
sparse! {
    pub struct Cell {
        pub cs: Option<u32>,
        pub rs: Option<u32>,
        pub shade: Option<String>,
        pub va: Option<String>,
        pub bd: Option<Edges>,
        pub pad: Vec<f32>,
        pub dir: Option<String>,
        pub blocks: Vec<Block>,
    }
}
sparse! {
    pub struct Table {
        pub ctl: Option<Value>,
        pub cols: Vec<f32>,
        pub align: Option<String>,
        pub border: Option<String>,
        pub color: Option<String>,
        pub header: bool,
        pub total: bool,
        pub bands: bool,
        pub firstcol: bool,
        pub ts: Option<String>,
        pub il: Option<f32>,
        pub lw: Option<f32>,
        /// Dotted or dashed lines.
        pub bs: Option<String>,
        pub pad: Vec<f32>,
        pub alt: Option<String>,
        /// Row heights; 0 is automatic, below 0 is exact.
        pub rh: Vec<f32>,
        /// Rows that stay on one page.
        pub ns: Vec<bool>,
        /// Rows added or deleted while changes were tracked: `ins` or `del`, or null.
        pub rt: Vec<Value>,
        /// How many rows at the top repeat, when it is more than one.
        pub hr: Option<u8>,
        pub rtl: bool,
        pub rows: Vec<Vec<Cell>>,
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "k", rename_all = "lowercase")]
pub enum Block {
    P(Para),
    Table(Table),
}

sparse! {
    pub struct Style {
        pub id: String,
        pub name: String,
        pub font: Option<String>,
        pub size: Option<f32>,
        pub b: Option<bool>,
        pub i: Option<bool>,
        pub color: Option<String>,
        pub caps: Option<bool>,
        pub ls: Option<f32>,
        pub align: Option<String>,
        pub il: Option<f32>,
        pub ir: Option<f32>,
        pub fi: Option<f32>,
        pub sb: Option<f32>,
        pub sa: Option<f32>,
        pub lh: Option<f32>,
        pub shade: Option<String>,
        pub bd: Option<String>,
        pub ol: Option<u8>,
        pub kn: Option<bool>,
        pub based: Option<String>,
        pub next: Option<String>,
        /// `true` for a character style.
        pub ch: bool,
        pub u: Option<String>,
        pub hl: Option<String>,
        /// The list its paragraphs are numbered by: `{list,lvl,lid,il,fi}`.
        pub num: Option<Value>,
    }
}

/// A picture behind the text of every page.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct WmPic { pub src: String, pub w: f32, pub h: f32, pub wash: bool }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Page {
    pub w: f32,
    pub h: f32,
    pub mt: f32,
    pub mr: f32,
    pub mb: f32,
    pub ml: f32,
    pub cols: u32,
    pub gap: f32,
    pub rule: bool,
    pub color: Option<String>,
    pub border: Option<String>,
    pub watermark: Option<String>,
    /// Size, turn, colour, see-through and font of the watermark's text, when it came from Word.
    pub wmst: Option<Value>,
    pub wmpic: Option<Box<WmPic>>,
    pub lines: bool,
    pub hyphen: bool,
    pub gut: f32,
    pub mirror: bool,
    pub va: Option<String>,
    pub hd: Option<f32>,
    pub fd: Option<f32>,
    pub lrun: Option<String>,
    pub lstep: Option<u32>,
    pub lstart: Option<u32>,
    pub bc: Option<String>,
    pub bw: Option<f32>,
    pub bsides: Option<String>,
    pub nfmt: Option<String>,
    pub nstart: Option<u32>,
    pub colw: Vec<f32>,
    /// How the section begins: `continuous`, `evenPage`, `oddPage`, or a new page.
    pub start: Option<String>,
    pub first: bool,
    /// Headers here stand on their own instead of following the section before.
    pub own: bool,
}
sparse! {
    pub struct Sec {
        pub page: Page,
        pub hdr: Vec<Block>,
        pub ftr: Vec<Block>,
        pub hdr1: Vec<Block>,
        pub ftr1: Vec<Block>,
        pub hdr2: Vec<Block>,
        pub ftr2: Vec<Block>,
    }
}
impl Default for Page {
    fn default() -> Self {
        Page {
            w: 595.3, h: 841.9, mt: 72.0, mr: 72.0, mb: 72.0, ml: 72.0,
            cols: 1, gap: 36.0, rule: false, color: None, border: None,
            watermark: None, wmst: None, wmpic: None, lines: false, hyphen: false, gut: 0.0, mirror: false, va: None, hd: None, fd: None,
            lrun: None, lstep: None, lstart: None, bc: None, bw: None, bsides: None, nfmt: None, nstart: None, colw: vec![], start: None, first: false, own: false,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Obj {
    pub kind: String,
    pub w: f32,
    pub h: f32,
    pub wrap: String,
    pub rot: f32,
    /// Where a picture that floats in front of or behind the text sits, from the paragraph's corner.
    pub x: f32,
    pub y: f32,
    /// What x and y are measured from when it isn't the paragraph: "page" or "margin".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rx: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ry: Option<String>,
    /// Lined up rather than measured: left, center, right; top, center, bottom.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ax: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ay: Option<String>,
    pub z: i32,
    /// Part of the picture hidden on each side, as a share of its size: left, top, right, bottom.
    pub crop: Vec<f32>,
    /// Outline that text keeps to, as shares of the size.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub poly: Vec<(f32, f32)>,
    pub fh: bool,
    pub fv: bool,
    pub alt: String,
    /// `data:` URL. For drawn objects this is the raster the editor made for export.
    pub src: String,
    pub data: Value,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Note {
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub nh: bool,
    pub runs: Vec<Run>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Reply {
    pub a: String,
    pub d: String,
    pub t: String,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Comment {
    pub id: String,
    pub a: String,
    pub d: String,
    pub t: String,
    pub done: bool,
    pub replies: Vec<Reply>,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Meta {
    pub title: String,
    pub author: String,
    pub subject: String,
    pub keywords: String,
    pub label: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Doc {
    pub meta: Meta,
    pub page: Page,
    pub lang: String,
    pub styles: Vec<Style>,
    pub blocks: Vec<Block>,
    pub hdr: Vec<Block>,
    pub ftr: Vec<Block>,
    pub first: bool,
    pub hdr1: Vec<Block>,
    pub ftr1: Vec<Block>,
    pub even: bool,
    pub hdr2: Vec<Block>,
    pub ftr2: Vec<Block>,
    pub tstyles: Vec<TStyle>,
    pub lists: BTreeMap<String, Vec<Level>>,
    pub objs: BTreeMap<String, Obj>,
    pub notes: BTreeMap<String, Note>,
    pub comments: Vec<Comment>,
    pub track: bool,
    pub readonly: bool,
    /// Space before and after add up, instead of the larger one counting.
    pub addsp: bool,
    /// Restrict Editing: `edit` is what stays allowed, with the salt and hash of its password.
    pub guard: Value,
    /// Fonts stored in the file, so it looks the same on a computer without them.
    pub fonts: Vec<Font>,
    /// Endnotes stand at the end of their section instead of the end of the document.
    pub endsec: bool,
    /// Data stored beside the text, which form fields can be linked to.
    pub stores: Vec<Store>,
    pub extra: Value,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Store {
    pub id: String,
    pub xml: String,
    pub props: String,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Font {
    pub name: String,
    pub b: bool,
    pub i: bool,
    /// The font file, in base64.
    pub data: String,
}
