import type { IdCatalogEntry } from './id-catalog';
import type { ReferenceIdPicker } from './reference-ids';

/** The "Browse Cells" window: every cell coc can name, as quick choices. */
export function buildCellPicker(entries: readonly IdCatalogEntry[], visible: (entry: IdCatalogEntry) => boolean): ReferenceIdPicker {
  const byEditorId = new Map<string, ReferenceIdPicker['options'][number]>();
  for (const entry of entries) {
    if (entry.type.toUpperCase() !== 'CELL' || entry.category !== 'Cells' || entry.source === 'mod') continue;
    const editorId = entry.editorId ?? entry.keywords?.[0];
    if (!editorId || /\s/.test(editorId) || entry.available === false || !visible(entry)) continue;
    const key = editorId.toLowerCase();
    if (byEditorId.has(key)) continue;
    const detail = [entry.referenceOnly ? 'Reference only' : '', entry.sourceName ?? entry.source ?? '', entry.detail ?? '']
      .filter((part) => part && part !== 'built-in')
      .join(' · ');
    byEditorId.set(key, { label: entry.label, value: editorId, detail, keywords: entry.keywords });
  }
  return {
    title: 'Browse Cells',
    buttonLabel: 'Browse Cells',
    searchPlaceholder: 'Search cell name or Editor ID...',
    options: [...byEditorId.values()].sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value)),
  };
}
