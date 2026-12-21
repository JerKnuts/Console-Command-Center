// The read-only Results window: command output, Form ID copy buttons and the
// searchable inventory list.
import { errorReportGuidance } from './error-guidance.ts';
import { escapeHtml } from './html.ts';

export type InventoryResultRow = {
  type: string;
  id: string;
  count: number;
  name: string;
};

export type ResultsState = 'loading' | 'ready' | 'error';

export type ResultsElements = {
  dialog: HTMLDialogElement;
  title: HTMLElement;
  command: HTMLElement;
  status: HTMLElement;
  idActions: HTMLElement;
  output: HTMLElement;
  inventoryToolbar: HTMLElement;
  inventorySearch: HTMLInputElement;
  inventorySearchClear: HTMLButtonElement;
  inventorySort: HTMLSelectElement;
  inventory: HTMLElement;
  footer: HTMLElement;
};

export type ResultsServices = {
  createSpinner: () => Node;
  syncSearchClear: (input: HTMLInputElement, button: HTMLButtonElement) => void;
};

export function extractResultIds(output: string): string[] {
  return [...new Set(output.match(/\b[0-9A-F]{8}\b/gi)?.map((id) => id.toUpperCase()) ?? [])];
}

export const INVENTORY_TYPE_LABELS: Record<string, string> = {
  WEAP: 'Weapons',
  ARMO: 'Armor & Apparel',
  AMMO: 'Ammo',
  AID: 'Aid & Consumables',
  BOOK: 'Books',
  NOTE: 'Notes',
  KEY: 'Keys',
  MISC: 'Miscellaneous & Resources',
  INGR: 'Ingredients',
  SPEL: 'Spells & Powers',
  OTHER: 'Other',
};

export function parseInventoryResults(output: string): InventoryResultRow[] {
  return output
    .split(/\r?\n/)
    .slice(2)
    .flatMap((line) => {
      if (!line || line.startsWith('SUMMARY\t')) return [];
      const [type, id, countText, ...nameParts] = line.split('\t');
      const count = Number(countText);
      if (!type || !/^[0-9A-F]{8}$/i.test(id ?? '') || !Number.isFinite(count) || nameParts.length === 0) return [];
      return [{ type, id: id.toUpperCase(), count, name: nameParts.join(' ') }];
    });
}

export function inventoryResultsHtml(allRows: InventoryResultRow[], search: string, sort: string): string {
  const term = search.trim().toLowerCase();
  const rows = allRows.filter(
    (row) =>
      !term || [row.name, row.id, row.type, INVENTORY_TYPE_LABELS[row.type] ?? 'Other'].some((value) => value.toLowerCase().includes(term)),
  );
  rows.sort((a, b) =>
    sort === 'count'
      ? b.count - a.count || a.name.localeCompare(b.name)
      : sort === 'id'
        ? a.id.localeCompare(b.id)
        : sort === 'name'
          ? a.name.localeCompare(b.name)
          : (INVENTORY_TYPE_LABELS[a.type] ?? a.type).localeCompare(INVENTORY_TYPE_LABELS[b.type] ?? b.type) ||
            a.name.localeCompare(b.name),
  );
  const renderRow = (row: InventoryResultRow) =>
    `<article class="inventory-result-row"><span class="inventory-result-name">${escapeHtml(row.name)}</span><span class="inventory-result-type">${escapeHtml(INVENTORY_TYPE_LABELS[row.type] ?? row.type)}</span><strong class="inventory-result-count">${row.count.toLocaleString()}</strong><code>${escapeHtml(row.id)}</code><button class="osf-btn osf-btn--sm" type="button" data-copy-inventory-id="${escapeHtml(row.id)}">Copy ID</button></article>`;
  let contents = '';
  if (sort === 'type') {
    const groups = new Map<string, InventoryResultRow[]>();
    for (const row of rows) {
      const group = groups.get(row.type) ?? [];
      group.push(row);
      groups.set(row.type, group);
    }
    contents = [...groups]
      .map(
        ([type, group]) =>
          `<details class="inventory-type-group"${term ? ' open' : ''}><summary><span>${escapeHtml(INVENTORY_TYPE_LABELS[type] ?? type)}</span><span>${group.length.toLocaleString()} ${group.length === 1 ? 'entry' : 'entries'}</span></summary><div class="inventory-type-contents">${group.map(renderRow).join('')}</div></details>`,
      )
      .join('');
  } else {
    contents = rows.map(renderRow).join('');
  }
  return (
    `<div class="inventory-results-summary">${rows.length.toLocaleString()} of ${allRows.length.toLocaleString()} entries</div>` +
    (contents ||
      '<div class="id-picker-empty"><strong>No matching inventory entries</strong><span>Try a broader name, type, or Form ID.</span></div>')
  );
}

export function createResultsView(elements: ResultsElements, services: ResultsServices) {
  let inventoryRows: InventoryResultRow[] = [];
  let returnFocus: (() => HTMLElement | null) | null = null;

  function renderInventory(): void {
    elements.inventory.innerHTML = inventoryResultsHtml(inventoryRows, elements.inventorySearch.value, elements.inventorySort.value);
  }

  function show(title: string, command: string, output: string, state: ResultsState): void {
    elements.title.textContent = title;
    elements.command.textContent = command;
    elements.status.textContent =
      state === 'loading'
        ? 'Reading game data…'
        : state === 'error'
          ? 'Inspection failed — no value was verified.'
          : `${output.length.toLocaleString()} characters • saved in Command Log`;
    elements.status.dataset.state = state;
    elements.status.setAttribute('aria-busy', String(state === 'loading'));
    if (state === 'loading') elements.status.prepend(services.createSpinner());
    const isInventory = state === 'ready' && output.startsWith('CCC_INVENTORY_V1\n');
    const resultIds = state === 'ready' && !isInventory ? extractResultIds(output) : [];
    elements.idActions.hidden = resultIds.length === 0;
    elements.idActions.innerHTML = resultIds
      .map((id) => `<button class="osf-btn osf-btn--sm" type="button" data-copy-result-id="${id}">Copy ID <code>${id}</code></button>`)
      .join('');
    inventoryRows = isInventory ? parseInventoryResults(output) : [];
    elements.inventoryToolbar.hidden = !isInventory;
    elements.inventory.hidden = !isInventory;
    elements.output.hidden = isInventory;
    elements.footer.textContent = isInventory
      ? 'Use Copy ID beside any item. Results are saved in Command Log. Escape closes this window.'
      : state === 'error'
        ? errorReportGuidance('Results are saved in Command Log. Select text to copy it. Escape closes this window.')
        : 'Results are saved in Command Log. Select text to copy it. Escape closes this window.';
    if (isInventory) {
      elements.inventorySearch.value = '';
      services.syncSearchClear(elements.inventorySearch, elements.inventorySearchClear);
      elements.inventorySort.value = 'type';
      renderInventory();
    } else {
      elements.output.textContent = output;
      elements.output.scrollTop = 0;
    }
    if (!elements.dialog.open) elements.dialog.showModal();
  }

  /** Remember what should regain focus the next time the window closes. */
  function returnFocusTo(resolveTarget: () => HTMLElement | null): void {
    returnFocus = resolveTarget;
  }

  /** Returns the pending focus target resolver once, then forgets it. */
  function takeReturnFocus(): (() => HTMLElement | null) | null {
    const resolveTarget = returnFocus;
    returnFocus = null;
    return resolveTarget;
  }

  return { dialog: elements.dialog, show, renderInventory, returnFocusTo, takeReturnFocus };
}

const DIALOG_MARKUP = `
  <div class="osf-tricolor popup-stripe" aria-hidden="true"></div>
  <header class="results-head"><div><p class="osf-eyebrow">INSPECTION RESULTS</p><h2 id="results-title"></h2></div>
    <button class="osf-btn osf-btn--sm osf-btn--ghost" id="results-close" type="button" data-controller-hint="B">Close</button></header>
  <code id="results-command"></code>
  <p id="results-status" role="status"></p>
  <div class="results-id-actions" id="results-id-actions" hidden></div>
  <div class="inventory-results-toolbar" id="inventory-results-toolbar" hidden>
    <label><span class="osf-eyebrow">SEARCH INVENTORY</span><span class="search-field"><input class="osf-input" id="inventory-results-search" type="search" autocomplete="off" placeholder="Search item name, type, or Form ID..."><button class="search-clear" id="inventory-results-search-clear" type="button" aria-label="Clear inventory search" title="Clear search" hidden>×</button></span></label>
    <label><span class="osf-eyebrow">SORT</span><select class="osf-input" id="inventory-results-sort"><option value="type">Type, then name</option><option value="name">Name</option><option value="id">Form ID</option><option value="count">Quantity, highest first</option></select></label>
  </div>
  <div class="inventory-results" id="inventory-results" hidden></div>
  <pre id="results-output" tabindex="0" aria-label="Command output"></pre>
  <footer id="results-footer">Results are saved in Command Log. Select text to copy it. Escape closes this window.</footer>`;

export type ResultsWindowOptions = ResultsServices & {
  copyId: (id: string) => void;
  clearSearchInput: (input: HTMLInputElement) => void;
};

/** Builds the dialog, appends it to the page and wires up its controls. */
export function mountResultsWindow(options: ResultsWindowOptions) {
  const dialog = document.createElement('dialog');
  dialog.className = 'results-dialog';
  dialog.setAttribute('aria-labelledby', 'results-title');
  dialog.innerHTML = DIALOG_MARKUP;
  document.body.append(dialog);

  function required<T extends Element>(selector: string, kind: { new (): T }): T {
    const element = dialog.querySelector(selector);
    if (!(element instanceof kind)) throw new Error('Missing ' + selector);
    return element;
  }

  const elements: ResultsElements = {
    dialog,
    title: required('#results-title', HTMLElement),
    command: required('#results-command', HTMLElement),
    status: required('#results-status', HTMLElement),
    idActions: required('#results-id-actions', HTMLElement),
    output: required('#results-output', HTMLElement),
    inventoryToolbar: required('#inventory-results-toolbar', HTMLElement),
    inventorySearch: required('#inventory-results-search', HTMLInputElement),
    inventorySearchClear: required('#inventory-results-search-clear', HTMLButtonElement),
    inventorySort: required('#inventory-results-sort', HTMLSelectElement),
    inventory: required('#inventory-results', HTMLElement),
    footer: required('#results-footer', HTMLElement),
  };
  const view = createResultsView(elements, options);
  const { inventorySearch, inventorySearchClear, inventorySort, inventory, idActions } = elements;

  required('#results-close', HTMLButtonElement).addEventListener('click', () => dialog.close());
  // Handle Escape here so it cannot also close the entire CCC view.
  dialog.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      dialog.close();
    }
  });
  dialog.addEventListener('close', () => {
    const resolveTarget = view.takeReturnFocus();
    if (resolveTarget) requestAnimationFrame(() => resolveTarget()?.focus({ preventScroll: true }));
  });
  inventorySearch.addEventListener('input', () => {
    options.syncSearchClear(inventorySearch, inventorySearchClear);
    view.renderInventory();
  });
  inventorySearchClear.addEventListener('click', () => options.clearSearchInput(inventorySearch));
  inventorySearch.addEventListener('click', () => inventorySearch.select());
  inventorySort.addEventListener('change', view.renderInventory);
  inventory.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-copy-inventory-id]');
    if (button?.dataset.copyInventoryId) options.copyId(button.dataset.copyInventoryId);
  });
  idActions.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-copy-result-id]');
    if (button?.dataset.copyResultId) options.copyId(button.dataset.copyResultId);
  });

  return view;
}
