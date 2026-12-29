// The parts a ribbon is built from: big and small buttons, menus, groups, and folding groups away when space runs out.
import { el } from './model.js';
import { icon, menu, closeMenu } from './ui.js';

/** cmds: the command table; run(id) runs one; blocked() is true (and explains itself) when editing is off. */
export function ribbon({ cmds, run, blocked, root }) {
  const tip = (id, label) => { const c = cmds[id]; return `${label || c[0]}${c[2] ? `  (${c[2]})` : ''}`; };
  const act = (what) => (typeof what === 'function' ? what : () => run(what));
  const opens = (b, items, o) => { b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false'); if (o.dis) { b.dataset.d = ''; b.dis = o.dis; } b.onclick = () => { if (!o.free && blocked()) return; menu(o.anchor?.() || b, typeof items === 'function' ? items() : items, { label: o.name || b.getAttribute('aria-label') }); }; return b; };
  const base = (what, name, cls, o = {}) => el('button', { type: 'button', className: cls, 'aria-label': name, title: typeof what === 'string' ? tip(what, name) : name, 'data-c': typeof what === 'string' ? what : null, onclick: what ? act(what) : null, ...o });
  const flat = (t) => t.replace('\n', ' ').replace('- ', '-');
  const words = (t, arrow) => { const l = el('span', { className: 'l' }); l.append(t); if (arrow) l.append(t.includes('\n') ? '' : '\n', el('i', { className: 'cv' })); return l; };

  const api = {
    /** A large button. `what` is a command id, a function, or null when it only opens `items`. With both, it splits in two. */
    big(what, ic, label, items, o = {}) {
      const face = [icon(ic, true), words(label, !!items)];
      if (what && items) { // the picture acts at once, the words open the menu
        const top = base(what, flat(label), 'half'), low = base(null, `${flat(label)} options`, 'half');
        top.append(face[0]); low.append(face[1]);
        return el('span', { className: 'big two' }, top, opens(low, items, o));
      }
      const b = base(what, flat(label), 'big'); b.append(...face);
      return items ? opens(b, items, o) : b;
    },
    small(what, ic, label, items, o = {}) {
      const b = base(what, label, `sm${items ? ' caret' : ''}`); b.append(icon(ic), label);
      return items ? opens(b, items, o) : b;
    },
    /** A small button with a separate arrow beside it. */
    smallSplit: (what, ic, label, items) => el('span', { className: 'split' }, api.small(what, ic, label), api.arrow(`${label} options`, items)),
    icon: (what, ic, label) => { const b = base(what, label || cmds[what][0], 'i'); b.append(typeof ic === 'string' ? icon(ic) : ic); return b; },
    arrow: (name, items, o = {}) => opens(base(null, name, 'caret'), items, { ...o, name }),
    iconMenu: (ic, name, items) => { const b = base(null, name, 'i caret'); b.style.display = 'flex'; b.append(icon(ic)); return opens(b, items, { name }); },
    split: (a, b) => el('span', { className: 'split' }, a, b),
    pick: (name, text, items) => { const b = base(null, name, 'pick caret'); b.append(text); return opens(b, items, { name, free: true }); },
    check: (id, label) => el('label', { className: 'chk' }, el('input', { type: 'checkbox', 'data-k': id, onchange: () => run(id) }), label),
    col: (...k) => el('div', { className: 'col' }, ...k),
    row: (...k) => el('div', { className: 'rowx' }, ...k),
    bar: () => el('i', { className: 'vr' }),
    /** A named group. ic: shown when the group folds; more: opens the full settings. */
    group(name, ic, kids, more, wide) {
      return Object.assign(el('div', { className: `grp${wide ? ' wide' : ''}`, role: 'group', 'aria-label': name }, el('div', { className: 'in' }, ...kids), el('div', { className: 'cap', textContent: name, 'aria-hidden': 'true' }), more ? el('button', { className: 'launch', title: `${name} settings`, 'aria-label': `${name} settings`, onclick: act(more) }) : null), { ic, label: name });
    },
  };

  /** Folds whole groups into a single button, last first and galleries at the end, until the row fits. */
  api.fit = () => {
    const gs = [...root.querySelectorAll('.grp')];
    for (const g of gs) if (g.classList.contains('mini')) { g.classList.remove('mini'); g.querySelector(':scope > .fold1').remove(); }
    const over = () => { const l = root.lastElementChild; return l && l.getBoundingClientRect().right > root.getBoundingClientRect().right - 32; };
    for (const g of [...gs].reverse().sort((a, b) => a.classList.contains('wide') - b.classList.contains('wide'))) {
      if (!over()) break;
      if (g.offsetWidth < 90) continue; // a single button gains nothing by folding
      const label = g.label.length > 11 && g.label.includes(' ') ? g.label.replace(/ (?!.* )/, '\n') : g.label;
      const b = api.big(null, g.ic, label, () => {
        const body = g.querySelector(':scope > .in'), pop = el('div', { className: 'pop' }, ...body.childNodes);
        // Back into the ribbon once the popup goes.
        new MutationObserver((_, o) => { if (!pop.isConnected) { o.disconnect(); body.append(...pop.childNodes); } }).observe(document.body, { childList: true });
        pop.addEventListener('click', (e) => { const c = e.target.closest('button'); if (c && !c.hasAttribute('aria-haspopup')) closeMenu(); });
        return pop;
      }, { free: true });
      b.classList.add('fold1'); g.classList.add('mini'); g.prepend(b);
    }
  };
  return api;
}
