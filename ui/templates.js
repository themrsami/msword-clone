// Starting points and looks. All wording here is sample text to type over.
export const THEMES = {
  Office: { head: 'Calibri', body: 'Calibri', ink: '#0f4761', soft: '#595959', light: true },
  Ledger: { head: 'Calibri', body: 'Calibri', ink: '#14624f', soft: '#4c7a6c' },
  Broadsheet: { head: 'Georgia', body: 'Georgia', ink: '#1f2523', soft: '#6f7873' },
  Harbour: { head: 'Segoe UI', body: 'Segoe UI', ink: '#1b4f7a', soft: '#5b7489' },
  Kiln: { head: 'Rockwell', body: 'Cambria', ink: '#a2431f', soft: '#866455' },
  Orchard: { head: 'Candara', body: 'Candara', ink: '#4b6b1f', soft: '#6e7a58' },
  Typist: { head: 'Consolas', body: 'Consolas', ink: '#262b28', soft: '#6f7873' },
};
export const SETS = {
  Plain: {},
  Ruled: { Heading1: { bd: 'b', sa: 6 }, Title: { bd: 'b' } },
  Compact: { Normal: { size: 10, sa: 4, lh: 1 }, Heading1: { size: 14, sb: 10, sa: 2 }, Heading2: { size: 12, sb: 8, sa: 2 }, Title: { size: 20 } },
  Airy: { Normal: { size: 11.5, sa: 12, lh: 1.4 }, Heading1: { size: 22, sb: 28, sa: 10 }, Heading2: { size: 16, sb: 20, sa: 6 }, Title: { size: 34 } },
  Capitals: { Heading1: { caps: true, ls: 1, size: 14 }, Heading2: { caps: true, ls: 0.6, size: 11.5 }, Title: { caps: true, ls: 2, size: 24 } },
  Shaded: { Heading1: { shade: '#e3ebf3', sb: 14, sa: 6 }, Title: { bd: 'tb' } },
  Lined: { Heading1: { bd: 't', sb: 16 }, Heading2: { bd: 'b' }, Title: { size: 26, bd: 'b' } },
  Italic: { Heading1: { i: true }, Heading2: { i: true }, Title: { i: true, size: 30 } },
  Mono: { Title: { color: '#242424' }, Heading1: { color: '#242424', b: true, size: 14 }, Heading2: { color: '#242424', b: true, size: 12 } },
  Poster: { Title: { size: 44, b: true }, Heading1: { size: 26, b: true }, Heading2: { size: 15 } },
  Spaced: { Title: { ls: 3, size: 24 }, Heading1: { ls: 1.5, size: 16 }, Normal: { lh: 1.5 } },
  Bookish: { Normal: { sa: 0, fi: 18, align: 'justify', lh: 1.2 }, Heading1: { align: 'center', size: 16 }, Title: { align: 'center', size: 26 } },
  Centred: { Title: { align: 'center' }, Subtitle: { align: 'center' }, Heading1: { align: 'center' } },
};
export function makeStyles(theme = 'Office', set = 'Plain') {
  const t = typeof theme === 'string' ? THEMES[theme] || THEMES.Office : theme, H = { font: t.head, color: t.ink, sa: 4, lh: 1.1 };
  const base = [
    { id: 'Normal', name: 'Normal', font: t.body, size: 11, sb: 0, sa: 8, lh: 1.1 },
    { id: 'NoSpacing', name: 'No Spacing', font: t.body, size: 11, sb: 0, sa: 0, lh: 1 },
    { id: 'Heading1', name: 'Heading 1', ...H, size: 18, sb: 18, b: true, ol: 0 },
    { id: 'Heading2', name: 'Heading 2', ...H, size: 14, sb: 14, b: true, ol: 1 },
    { id: 'Heading3', name: 'Heading 3', ...H, size: 12, sb: 10, b: true, color: t.soft, ol: 2 },
    { id: 'Heading4', name: 'Heading 4', ...H, size: 11, sb: 8, i: true, color: t.soft, ol: 3 },
    { id: 'Title', name: 'Title', font: t.head, color: t.ink, size: 28, b: true, sb: 0, sa: 4, lh: 1 },
    { id: 'Subtitle', name: 'Subtitle', font: t.head, color: t.soft, size: 14, sb: 0, sa: 16, lh: 1.1 },
    { id: 'Quote', name: 'Quote', font: t.body, size: 11, i: true, il: 28, ir: 28, sb: 6, sa: 10, lh: 1.2, color: '#3d4541' },
    { id: 'Caption', name: 'Caption', font: t.body, size: 9, i: true, sb: 2, sa: 10, lh: 1, color: '#5b635e' },
  ];
  // The standard look: larger body text and light headings.
  if (t.light) for (const s of base) Object.assign(s, { Normal: { size: 12, lh: 1.15 }, NoSpacing: { size: 12 }, Heading1: { size: 20, b: null }, Heading2: { size: 16, b: null, sb: 8 }, Heading3: { size: 14, b: null, color: t.ink, sb: 8 }, Heading4: { size: 12, color: t.ink }, Title: { b: null, color: '#1f1f1f' }, Subtitle: { ls: 0.7 }, Quote: { size: 12 } }[s.id]);
  return base.map((s) => ({ ...s, ...(SETS[set]?.[s.id] || {}) }));
}
export const A4 = { w: 595.3, h: 841.9, mt: 72, mr: 72, mb: 72, ml: 72, cols: 1, gap: 36, rule: false, lines: false, hyphen: false };
export const blank = (o = {}) => ({ meta: { title: '', author: '', subject: '', keywords: '', label: '' }, page: { ...A4 }, lang: 'en-GB', styles: makeStyles(), blocks: [{ k: 'p', runs: [] }], hdr: [], ftr: [], first: false, hdr1: [], ftr1: [], even: false, hdr2: [], ftr2: [], tstyles: [], lists: {}, objs: {}, notes: {}, comments: [], track: false, readonly: false, extra: { theme: 'Office', set: 'Plain' }, ...o });

const p = (t, o = {}) => ({ k: 'p', ...o, runs: typeof t === 'string' ? (t ? [{ t }] : []) : t });
const h = (t, n = 1) => p(t, { style: `Heading${n}` });
const cell = (t, o = {}) => ({ blocks: [p(t, { sa: 2, sb: 2, ...(o.p || {}) })], ...(o.c || {}) });
const table = (cols, rows, o = {}) => ({ k: 'table', border: 'lines', header: true, cols, rows: rows.map((r, i) => r.map((c, j) => cell(i ? c : [{ t: c, b: true }], { p: o.num?.includes(j) ? { align: 'right' } : {} }))), ...o.t });
const li = (t, kind = 'bullet', lid = 1) => p(t, { list: kind, lid, sa: 3 });
const themed = (theme, set) => ({ styles: makeStyles(theme, set), extra: { theme, set } });

export const TEMPLATES = [
  ['Letter', () => blank({ ...themed('Broadsheet', 'Plain'), blocks: [
    p('Your name', { align: 'right', sa: 0 }), p('House and street', { align: 'right', sa: 0 }), p('Town and postcode', { align: 'right', sa: 24 }),
    p([{ t: '28 December 2026', f: 'DATE \\@ "d MMMM yyyy"' }], { sa: 18 }), p('Recipient name', { sa: 0 }), p('Their address', { sa: 18 }), p('Dear Recipient,'),
    p('Open with the reason you are writing, in one sentence.'), p('Give the details they need in order to act: dates, amounts, reference numbers.'), p('Close with what you would like to happen next, and by when.', { sa: 18 }), p('Yours sincerely,', { sa: 40 }), p('Your name')] })],
  ['Meeting notes', () => blank({ ...themed('Ledger', 'Ruled'), blocks: [
    p('Team meeting', { style: 'Title' }), p('Monday, 10:00, Room 2', { style: 'Subtitle' }), h('Present'), p('Names, separated by commas'), h('Decisions'), li('What was agreed, in one line each', 'decimal'), li('Who it affects and from what date', 'decimal'),
    h('Actions'), table([210, 130, 111], [['Action', 'Owner', 'Due'], ['Book the venue', 'Name', 'Friday'], ['Send the revised budget', 'Name', '12 January']]), p(''), h('Next meeting'), p('Date, time and place')] })],
  ['Report', () => blank({ ...themed('Harbour', 'Plain'), first: true, ftr: [p([{ t: 'Page ' }, { f: 'PAGE', t: '1' }, { t: ' of ' }, { f: 'NUMPAGES', t: '1' }], { align: 'right' })].map(({ k, ...x }) => x), blocks: [
    p('', { sb: 150 }), p('Report title', { style: 'Title' }), p('What it covers, and for whom', { style: 'Subtitle' }), p('Author name', { sa: 0 }), p([{ t: '28 December 2026', f: 'DATE \\@ "d MMMM yyyy"' }]),
    p('Summary', { style: 'Heading1', pb: true }), p('State the finding first, then the recommendation. A reader who stops here should still know what to do.'), h('Background'), p('Why the work was done and what was already known.'), h('Method', 2), p('How the evidence was gathered, and its limits.'), h('Findings'), p('One paragraph for each finding, strongest first.'), h('Recommendations'), li('Action, owner and date', 'decimal', 2), li('Action, owner and date', 'decimal', 2)] })],
  ['CV', () => blank({ ...themed('Kiln', 'Compact'), page: { ...A4, mt: 54, mb: 54 }, blocks: [
    p('Your name', { style: 'Title' }), p('Phone, email, town', { sa: 10 }), h('Profile'), p('Two lines on what you do and what you are looking for.'), h('Experience'), p([{ t: 'Job title', b: true }, { t: ', Employer, 2022 to now' }], { sa: 2 }), li('A result, with the number that proves it'), li('A responsibility someone would ask about'), p([{ t: 'Earlier job', b: true }, { t: ', Employer, 2019 to 2022' }], { sa: 2, sb: 6 }), li('A result, with the number that proves it'), h('Education'), p('Qualification, institution, year'), h('Skills'), p('Tools, languages, licences')] })],
  ['Invoice', () => blank({ ...themed('Orchard', 'Plain'), blocks: [
    p('Invoice', { style: 'Title' }), p('Number 001', { style: 'Subtitle' }), p([{ t: 'To: ', b: true }, { t: 'Customer name and address' }], { sa: 2 }), p([{ t: 'Due: ', b: true }, { t: '14 days from the date above' }], { sa: 18 }),
    table([231, 60, 80, 80], [['Item', 'Qty', 'Price', 'Total'], ['Description of the work', '1', '0.00', '0.00'], ['Materials', '1', '0.00', '0.00'], ['Amount due', '', '', '0.00']], { num: [1, 2, 3] }), p(''), p('Bank name, account name and account number')] })],
  ['Newsletter', () => blank({ ...themed('Harbour', 'Shaded'), page: { ...A4, cols: 2, gap: 28, rule: true, mt: 54, mb: 54 }, blocks: [
    p('Newsletter title', { style: 'Title' }), p('Issue and date', { style: 'Subtitle' }), h('Main story'), p('Write the most important news here. Say what happened, who it affects and what comes next.'), p('Add a second paragraph with a quote or a detail.'), h('Dates to remember'), li('Date and event'), li('Date and event'), h('Contact'), p('Name, phone and email')] })],
  ['Trip checklist', () => blank({ ...themed('Office', 'Lined'), blocks: [
    p('Trip checklist', { style: 'Title' }), p('Place and dates', { style: 'Subtitle' }), h('Before you go', 2), li('Passport or identity card', 'check'), li('Tickets', 'check'), li('Hotel booking', 'check'), h('Pack', 2), li('Chargers', 'check'), li('Medicine', 'check'), h('When you are back', 2), li('Hand in receipts', 'check')] })],
  ['درخواست', () => blank({ lang: 'ur-PK', styles: makeStyles({ head: 'Urdu Typesetting', body: 'Urdu Typesetting', ink: '#1f2523', soft: '#5b635e' }).map((s) => ({ ...s, size: s.size + 5, i: null })), extra: { theme: 'Office', set: 'Plain' }, blocks: [
    p('بخدمت جناب', { rtl: true, align: 'right', sa: 0 }), p('عہدہ اور دفتر کا نام', { rtl: true, align: 'right', sa: 18 }), p('عنوان: درخواست برائے ...', { rtl: true, align: 'center', style: 'Heading1' }), p('جنابِ عالی!', { rtl: true, align: 'right' }),
    p('گزارش ہے کہ یہاں اپنی درخواست کی وجہ مختصر الفاظ میں لکھیں۔', { rtl: true, align: 'right' }), p('براہِ کرم درخواست منظور فرمائی جائے۔ عین نوازش ہوگی۔', { rtl: true, align: 'right', sa: 30 }), p('العارض', { rtl: true, align: 'left', sa: 0 }), p('نام، پتہ اور تاریخ', { rtl: true, align: 'left' })] })],
];

export const COVERS = {
  'Low title': (t, a) => [p('', { sb: 330 }), p(t, { style: 'Title' }), p('Subtitle', { style: 'Subtitle' }), p(a, { sa: 0 }), p([{ t: '', f: 'DATE \\@ "d MMMM yyyy"' }])],
  'Banner': (t, a) => [p(t, { style: 'Title', sb: 40, sa: 0, shade: '#dcefe6', bd: 'tb' }), p('Subtitle', { style: 'Subtitle', sb: 14 }), p(a, { sb: 380, sa: 0 }), p([{ t: '', f: 'DATE \\@ "d MMMM yyyy"' }])],
  'Centred': (t, a) => [p('', { sb: 210 }), p(t, { style: 'Title', align: 'center' }), p('Subtitle', { style: 'Subtitle', align: 'center' }), p(a, { align: 'center', sa: 0 }), p([{ t: '', f: 'DATE \\@ "d MMMM yyyy"' }], { align: 'center' })],
};
