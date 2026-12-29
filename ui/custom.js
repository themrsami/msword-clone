// Customize Ribbon: show and hide tabs and groups, reorder tabs, and make tabs of one's own.
import { el } from './model.js';
import { dialog, icon, toast } from './ui.js';
import { S } from './files.js';

const cfg = () => (S.settings.ribbon ||= { order: [], off: [], groups: {}, mine: [] });
export const custom = () => S.settings.ribbon?.mine || [];
export function order(names) { const c = S.settings.ribbon; if (!c) return names; const all = [...names, ...(c.mine || []).map((m) => m.name)], o = [...(c.order || []).filter((n) => all.includes(n)), ...all.filter((n) => !(c.order || []).includes(n))]; return o.filter((n) => !(c.off || []).includes(n)); }
export const hiddenIn = (tab) => S.settings.ribbon?.groups?.[tab] || [];
/** cmds: every command by id. groupsOf(tab): the names of a tab's groups. */
export function customize({ base, cmds, groupsOf, redo }) {
  const c = structuredClone(cfg()); c.order = [...new Set([...(c.order || []).filter((n) => base.includes(n) || c.mine.some((m) => m.name === n)), ...base, ...c.mine.map((m) => m.name)])]; let at = c.order[0];
  const left = el('div', { className: 'bblist', role: 'listbox', 'aria-label': 'Tabs' }), right = el('div', { className: 'bblist' }), acts = el('div', { className: 'chips' });
  const list = Object.entries(cmds).filter(([, v]) => v[0]).map(([id, v]) => [id, v[0].replace(/\n/g, ' ')]).sort((a, b) => a[1].localeCompare(b[1]));
  const tick = (label, on, f) => el('label', { className: 'chk' }, el('input', { type: 'checkbox', checked: on, onchange: (e) => f(e.target.checked) }), label), flip = (l, n, on) => (on ? l.filter((x) => x !== n) : [...l, n]);
  const draw = () => {
    left.replaceChildren(...c.order.map((n) => el('div', { className: `rbrow${n === at ? ' on' : ''}` }, el('input', { type: 'checkbox', checked: !c.off.includes(n), 'aria-label': `Show ${n}`, disabled: n === 'Home', onchange: (e) => { c.off = flip(c.off, n, e.target.checked); } }), el('button', { type: 'button', textContent: n, 'aria-pressed': String(n === at), onclick: () => { at = n; draw(); } }))));
    const m = c.mine.find((x) => x.name === at); right.replaceChildren();
    if (m) {
      const pick = el('select', { 'aria-label': 'Command to add' }, list.map(([id, l]) => el('option', { value: id, textContent: l })));
      right.append(el('span', { textContent: 'Commands on this tab' }), ...m.cmds.map((id, i) => el('div', { className: 'rbrow' }, el('b', { textContent: (cmds[id]?.[0] || id).replace(/\n/g, ' ') }), el('button', { type: 'button', className: 'i', 'aria-label': `Remove ${cmds[id]?.[0] || id}`, onclick: () => { m.cmds.splice(i, 1); draw(); } }, icon('close')))), el('div', { className: 'rbadd' }, pick, el('button', { type: 'button', textContent: 'Add', onclick: () => { if (pick.value && !m.cmds.includes(pick.value)) m.cmds.push(pick.value); const v = pick.value; draw(); right.querySelector('select').value = v; } })), el('button', { type: 'button', textContent: 'Delete this tab', onclick: () => { c.mine = c.mine.filter((x) => x !== m); c.order = c.order.filter((x) => x !== m.name); at = c.order[0]; draw(); } }));
    } else right.append(el('span', { textContent: 'Groups on this tab' }), ...groupsOf(at).map((g) => tick(g, !(c.groups[at] || []).includes(g), (on) => { c.groups[at] = flip(c.groups[at] || [], g, on); })));
  };
  const move = (d) => { const i = c.order.indexOf(at), j = i + d; if (j < 0 || j >= c.order.length) return; [c.order[i], c.order[j]] = [c.order[j], c.order[i]]; draw(); }, name = el('input', { 'aria-label': 'Name of the new tab', placeholder: 'Name of a new tab', autocomplete: 'off' });
  const b = (l, f) => el('button', { type: 'button', textContent: l, onclick: f });
  const make = () => { const n = name.value.trim().slice(0, 24); if (!n) return name.focus(); if (c.order.some((x) => x.toLowerCase() === n.toLowerCase())) return q.error('A tab with that name already exists.'); c.mine.push({ name: n, cmds: [] }); c.order.push(n); at = n; name.value = ''; draw(); };
  acts.append(b('Move up', () => move(-1)), b('Move down', () => move(1)), name, b('Add tab', make)); draw();
  const q = dialog({ title: 'Customize Ribbon', wide: true, ok: 'Save', extra: { label: 'Reset to the standard ribbon', run: () => { const was = S.settings.ribbon; delete S.settings.ribbon; S.saveSettings(); redo(); toast('The ribbon is back to normal', { label: 'Undo', run: () => { S.settings.ribbon = was; S.saveSettings(); redo(); } }); } }, fields: [el('div', { className: 'bbgrid' }, left, right), acts], done: () => { const empty = c.mine.find((m) => !m.cmds.length); if (empty) return `Add a command to “${empty.name}”, or delete it.`; S.settings.ribbon = c; S.saveSettings(); redo(); } });
}
