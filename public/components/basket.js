// Basket strip (#231). A mode panel, not a surface: one store's lines, a
// running total of snapshotted pay prices, and a guarded store switch.
// Colour is never the only signal — every state has a word and a glyph.

import { el } from '../utils/dom.js';
import { formatCents, retailerLabel } from '../utils/format.js';

const KNOWN_STORES = ['paknsave', 'newworld', 'woolworths', 'freshchoice', 'warehouse'];

export function basketStoreChoices(extraIds = []) {
  const ids = [...KNOWN_STORES];
  for (const id of extraIds) {
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids.map(id => ({ id, label: retailerLabel(id) }));
}

function lineRow(item, actions) {
  const tr = el('tr', { className: 'basket-line' });
  tr.appendChild(el('td', {}, item.name || '\u2014'));

  const qty = el('td', {});
  const stepper = el('span', { className: 'basket-stepper' });
  stepper.appendChild(el('button', {
    type: 'button',
    className: 'basket-step',
    'aria-label': `Decrease quantity of ${item.name}`,
    onClick: () => actions.onQty(item.productId, item.qty - 1),
  }, '\u2212'));
  stepper.appendChild(el('span', { className: 'basket-qty basket-figure' }, String(item.qty)));
  stepper.appendChild(el('button', {
    type: 'button',
    className: 'basket-step',
    'aria-label': `Increase quantity of ${item.name}`,
    onClick: () => actions.onQty(item.productId, item.qty + 1),
  }, '+'));
  qty.appendChild(stepper);
  tr.appendChild(qty);

  tr.appendChild(el('td', { className: 'basket-figure' }, formatCents(item.payCents)));
  tr.appendChild(el('td', {
    className: 'basket-line-total basket-figure',
  }, formatCents(item.payCents * item.qty)));
  tr.appendChild(el('td', {}, el('button', {
    type: 'button',
    className: 'basket-remove',
    'aria-label': `Remove ${item.name}`,
    onClick: () => actions.onRemove(item.productId),
  }, 'Remove')));
  return tr;
}

export function createBasketStrip(model, actions) {
  const root = el('section', { className: 'basket-strip', 'aria-label': 'Basket' });
  const head = el('div', { className: 'basket-strip-head' });
  head.appendChild(el('h2', { className: 'basket-heading' }, 'Basket'));
  head.appendChild(el('span', { className: 'basket-store' }, model.storeLabel || 'No store selected'));
  root.appendChild(head);

  const select = el('select', {
    className: 'basket-store-select',
    'aria-label': 'Basket store',
    onChange: (e) => actions.onRequestSwitch(e.target.value),
  });
  if (!model.storeId) {
    select.appendChild(el('option', { value: '' }, 'Choose a store'));
  }
  for (const choice of model.choices || []) {
    const attrs = { value: choice.id };
    if (choice.id === model.storeId) attrs.selected = 'selected';
    select.appendChild(el('option', attrs, choice.label));
  }
  if (model.storeId) select.value = model.storeId;
  root.appendChild(select);

  const items = model.items || [];
  if (items.length === 0) {
    root.appendChild(el('p', { className: 'quiet' }, 'No lines yet.'));
  } else {
    const table = el('table', { className: 'basket-lines' });
    const body = el('tbody');
    for (const item of items) body.appendChild(lineRow(item, actions));
    table.appendChild(body);
    root.appendChild(table);

    const totalRow = el('div', { className: 'basket-total-row' });
    totalRow.appendChild(el('span', { className: 'quiet' }, 'Sum of added prices'));
    totalRow.appendChild(el('span', {
      className: 'basket-total basket-figure',
    }, formatCents(model.totalCents)));
    root.appendChild(totalRow);

    root.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      'aria-label': 'Clear this store\'s basket',
      onClick: () => actions.onClear(),
    }, 'Clear'));
  }

  if (model.pending) {
    const note = el('p', { className: 'basket-confirm' });
    note.appendChild(el('span', { 'aria-hidden': 'true' }, '\u21c4 '));
    const verb = model.pending.item ? 'Add to' : 'Switch to';
    note.appendChild(document.createTextNode(
      `${verb} ${model.pending.label}? Totals are not combined.`,
    ));
    root.appendChild(note);
    const row = el('div', { className: 'basket-confirm-actions' });
    row.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-sm',
      onClick: () => actions.onConfirmPending(),
    }, model.pending.item ? 'Switch & add' : 'Switch'));
    row.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      onClick: () => actions.onCancelPending(),
    }, 'Keep'));
    root.appendChild(row);
  }

  return root;
}
