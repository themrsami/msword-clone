<p align="center"><img src="icons/logo.svg" width="96" alt="Modulus Writer logo"></p>
<h1 align="center">Modulus Writer: a free Microsoft Word alternative for Windows</h1>

<p align="center">
A desktop word processor that opens, edits and saves Word documents (DOCX), with the ribbon you already know.<br>
Works offline, needs no account, and is built with Rust. A product of <a href="https://modulustools.com"><b>modulustools.com</b></a>.<br>
Versions 0.1.0 and 0.1.1 were called Foolscap.
</p>

<p align="center">
<a href="https://github.com/themrsami/msword-clone/releases/latest"><img src="https://img.shields.io/github/v/release/themrsami/msword-clone?label=download&color=6b2fdb" alt="Download the latest release"></a>
<img src="https://img.shields.io/badge/Windows-10%20%7C%2011-6b2fdb" alt="Windows 10 and 11">
<img src="https://img.shields.io/badge/built%20with-Rust%20%2B%20Tauri-c4530a" alt="Built with Rust and Tauri">
</p>

![Modulus Writer, a Microsoft Word alternative, editing a report with a chart and a table](docs/screenshots/microsoft-word-alternative-editor.png)

## Download

1. Get the zip from the [latest release](https://github.com/themrsami/msword-clone/releases/latest).
2. Unzip it anywhere and open `ModulusWriter.exe`. There is nothing to install.

You need 64-bit Windows 10 or 11 with the [WebView2 runtime](https://developer.microsoft.com/microsoft-edge/webview2/), which Windows 11 already has. The program is not code-signed yet, so Windows may show a SmartScreen notice the first time.

## Why Modulus Writer

- **Made for Word files.** DOCX is the native format, so there is no import or export step.
- **Close to Word's own layout.** We compared 36 textbook chapters (25 chemistry, 11 mathematics) with PDFs made by Microsoft Word. On average 99.3% of the text landed on the same page for chemistry and 97.2% for mathematics.
- **Familiar.** The same tabs, the same shortcuts, and KeyTips when you press Alt.
- **Small.** One program of about 15 MB, not a suite.
- **Private.** Documents stay on your computer. The internet is used only when you ask for it: online pictures, translation or opening a link. Dictate uses the voice typing built into Windows.

## Supported file formats

| Format | Open | Save | Notes |
|---|:-:|:-:|---|
| Word document `.docx` | Yes | Yes | The native format |
| Word template `.dotx` | Yes | Yes | Opens as a new document |
| Macro document `.docm` | Yes | Yes | Macros are never run or written |
| Word 97-2003 `.doc` | Yes | Yes | Opens text, formatting, lists and tables; saves as Rich Text inside, which Word opens |
| Rich Text `.rtf` | Yes | Yes | Drawings are saved as pictures |
| OpenDocument `.odt` | Yes | Yes | For LibreOffice and Google Docs; drawings are saved as pictures |
| Plain text `.txt`, Markdown `.md` | Yes | | |
| PDF | | Yes | |

If a file has parts Modulus Writer can't keep, it names them when you open the file and again before you replace it.

## Features

### Write and format
Fonts, sizes, colours, highlighting, text effects, character spacing, styles and style sets, themes, multilevel lists, picture bullets, tab stops with leaders, paragraph borders and shading, right-to-left text, Format Painter, clipboard history, and find and replace by formatting.

![Font dialog with live preview](docs/screenshots/font-dialog.png)

### Tables
28 table styles, banded rows, borders for each cell, merge and split, draw a table, repeated heading rows, formulas, text to table and back, Quick Tables and Excel sheets.

![Table styles in a Word document](docs/screenshots/table-styles.png)

### Equations
A visual editor for fractions, roots, integrals, sums, limits, brackets and matrices. Equations are saved as real Word equations.

![Equation editor for Word documents](docs/screenshots/equation-editor.png)

### Charts, SmartArt, shapes and pictures
9 chart types with a data grid, 8 SmartArt layouts, shapes, WordArt, text boxes, 242 icons, 3D models, cropping, picture corrections, text wrapping, alignment guides and grouping. Charts and shapes stay editable in Word.

![Chart tools](docs/screenshots/chart-editor.png)

### Review
Track changes, comments with replies, compare documents, spelling, English grammar checks, an offline thesaurus, an accessibility checker, and restricted editing with a password.

![Track changes and comments](docs/screenshots/track-changes-comments.png)

### Page layout and references
Sections with their own page setup, columns, headers and footers, page numbers, watermarks, page borders, line numbers, footnotes and endnotes, table of contents, captions, cross-references, citations, bibliography and index.

### Print and export
A full print page with preview, PDF export, and password-encrypted documents.

![Print preview](docs/screenshots/print-preview.png)

### More screenshots

| Insert tab | Dark mode |
|---|---|
| ![Insert tab of the ribbon](docs/screenshots/insert-tab-ribbon.png) | ![Dark mode word processor](docs/screenshots/dark-mode.png) |
| **Templates** | **Save as DOCX, DOC, RTF or ODT** |
| ![Document templates](docs/screenshots/document-templates.png) | ![Save as DOCX, DOC, RTF or ODT](docs/screenshots/save-docx-doc-rtf-odt.png) |

The complete list is in **[docs/FEATURES.md](docs/FEATURES.md)**.

## What it can't do yet

- Two people can't edit one document at the same time.
- Macros don't run.
- Layout is close to Word's, but not every line falls on exactly the same spot.
- Very long documents are slow to open: a 400-page book takes about 20 to 35 seconds.
- Grammar checks and the thesaurus are English only.
- Printing was checked through PDF output, not yet on a range of printers.
- Windows only.

Found a document that looks different from Word? [Open an issue](https://github.com/themrsami/msword-clone/issues) with a screenshot, and the file if it isn't private.

## Questions

**Is Modulus Writer free?** Yes, the download is free, with no account or subscription.

**Can it open DOCX files without Microsoft Word?** Yes. Word does not need to be installed.

**Can people with Microsoft Word open files I save?** Yes. Saved DOCX files were opened in Microsoft Word as part of testing.

**Does it work offline?** Yes. Only online pictures, translation, web links and dictation may need the internet.

**Is it related to Microsoft?** No. See the note at the end.

## Build it yourself

You need [Rust](https://rustup.rs) on Windows.

```sh
git clone https://github.com/themrsami/msword-clone
cd msword-clone
cargo build --release
cargo test
```

The program is `target/release/modulus-writer.exe`; keep `WebView2Loader.dll` beside it if the build puts one there. The interface is plain JavaScript in `ui/` and the file handling is Rust in `src/`. No Node.js is needed.

## Who makes it

Modulus Writer is a product of **[modulustools.com](https://modulustools.com)**, founded by [@themrsami](https://github.com/themrsami). Modulus Tools also makes free Chrome extensions and a WordPress SEO plugin.

If Modulus Writer is useful to you, a star helps other people find it.

## Credits and trademarks

Icons: [Fluent UI System Icons](https://github.com/microsoft/fluentui-system-icons) (MIT, see `licences/`). Thesaurus: Princeton WordNet (see `data/WORDNET-LICENSE.txt`). App framework: [Tauri](https://tauri.app).

Modulus Writer is an independent program. It is not made, endorsed or sponsored by Microsoft. Microsoft, Word, Excel, SmartArt and Windows are trademarks of the Microsoft group of companies and are used here only to describe compatibility.
