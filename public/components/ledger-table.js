import { el } from '../utils/dom.js';
import { formatCents } from '../utils/format.js';

const EM_DASH = '\u2014';

function cell(className, child, attrs = {}) {
  return el('td', { className, ...attrs }, child);
}

function addButton(row, onAdd) {
  const label = `Add ${row.name || 'product'} to basket`;
  const attrs = {
    type: 'button',
    className: 'ledger-add',
    'aria-label': label,
  };
  if (row.payCents == null) {
    attrs.disabled = '';
    attrs['aria-disabled'] = 'true';
    attrs.title = 'No pay price \u2014 cannot add to basket';
  } else {
    // A second add only bumps qty: the basket keeps the price first added.
    attrs.title = 'Add another unit \u2014 the basket keeps the price first added';
    attrs.onClick = (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      onAdd?.(row);
    };
  }
  // Null pay: the word must be in the row, not only in the tooltip.
  if (row.payCents == null) return el('button', attrs, 'No price');
  return el('button', attrs, '+ Add');
}

function createLedgerRow(row, onOpen, onAdd) {
  const tr = el('tr', { className: row.suspect ? 'ledger-row is-flagged' : 'ledger-row' });
  const name = el('button', {
    type: 'button',
    className: 'ledger-name',
    onClick: () => onOpen?.(row),
  }, row.name || EM_DASH);
  tr.appendChild(cell('ledger-name-cell', name));
  tr.appendChild(cell('', row.store || EM_DASH));
  tr.appendChild(cell('ledger-figure', row.payCents == null ? EM_DASH : formatCents(row.payCents)));

  const claim = el('td', { className: 'ledger-claim' });
  claim.appendChild(document.createTextNode(row.claimLabel));
  if (row.wasStruck) {
    claim.appendChild(el('span', { className: 'ledger-figure ledger-was' }, ` ${row.wasPrice}`));
  }
  tr.appendChild(claim);

  const verdictClass = ['ledger-verdict'];
  if (row.verdict === 'insufficient_data') verdictClass.push('is-uncertain');
  if (row.verdict === 'no_discount') verdictClass.push('is-neutral');
  if (row.verdict === 'history_drop' || row.verdict === 'observed_record_low') verdictClass.push('is-verified');
  const verdict = el('td', { className: verdictClass.join(' ') });
  verdict.appendChild(el('span', { className: 'ledger-glyph', 'aria-hidden': 'true' }, row.verdictGlyph));
  verdict.appendChild(document.createTextNode(` ${row.verdictLabel}`));
  if (row.suspect) {
    verdict.appendChild(el('span', { className: 'ledger-flag' }, ' \u26a0 Audit'));
  }
  tr.appendChild(verdict);

  tr.appendChild(cell(`ledger-evidence is-${row.freshness || 'none'}`, row.evidence?.label || EM_DASH));
  tr.appendChild(cell(
    `ledger-figure ledger-unit${row.unit?.rankable ? '' : ' is-unrankable'}`,
    row.unit?.label || EM_DASH,
    {
      title: row.unit?.rankable
        ? row.unit.label
        : (row.unit?.reason === 'garbage' ? 'Unrankable unit price' : 'No unit price'),
    },
  ));
  // The Add column exists only where basket wiring exists: rendering it
  // without an onAdd handler promises a dead button (#249).
  if (onAdd) tr.appendChild(cell('ledger-add-cell', addButton(row, onAdd)));
  return tr;
}

// Ruled listing. `rows` are productToLedgerRow models. Unit is the only
// client sort: it reorders the loaded set and pins unrankable rows below.
export function createLedgerTable(rows, { onOpen, onSort, onAdd, sort } = {}) {
  const table = el('table', { className: 'ledger', 'aria-label': 'Product ledger' });
  const head = el('tr');
  const columns = [
    ['Product', false, false],
    ['Store', false, false],
    ['Pay', true, false],
    ['Claim', false, false],
    ['Verdict', false, false],
    ['Evidence', false, false],
    ['Unit', true, true],
  ];
  if (onAdd) columns.push(['Add', false, false]);
  for (const [label, numeric, sortable] of columns) {
    const th = el('th', { scope: 'col', className: numeric ? 'num' : '' });
    if (sortable) {
      const pressed = sort === 'unit';
      th.appendChild(el('button', {
        type: 'button',
        className: 'ledger-sort',
        'aria-pressed': pressed ? 'true' : 'false',
        title: 'Sort loaded rows by unit price. Unrankable rows stay below.',
        onClick: () => onSort?.(pressed ? 'server' : 'unit'),
      }, pressed ? 'Unit \u2191' : 'Unit'));
    } else {
      th.textContent = label;
    }
    head.appendChild(th);
  }
  table.appendChild(el('thead', {}, head));
  const body = el('tbody');
  for (const row of rows) body.appendChild(createLedgerRow(row, onOpen, onAdd));
  table.appendChild(body);
  return table;
}
