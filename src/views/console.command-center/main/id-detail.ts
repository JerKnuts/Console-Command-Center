// The right-hand details panel for a selected ID or mod record.
import { applyAmmoFindings } from './ammo-test-findings.ts';
import { applyArmorFindings } from './armor-test-findings.ts';
import { devFeedbackIdReference } from './dev-feedback.ts';
import { escapeHtml } from './html.ts';
import { idBrowserAction } from './id-actions.ts';
import type { IdCatalogEntry } from './id-catalog';
import { canPreviewModel } from './model-preview.ts';
import { canInspectRecord } from './record-details.ts';
import { applyReviewedFindings } from './reviewed-id-findings.ts';
import { uiPreferences } from './ui-preferences.ts';

type ModQuest = {
  quest: string;
  editorId: string;
  questId: string;
  stages: number[];
  stagesScanned: boolean;
  source: string;
  requirement: string | null;
  category: string;
  internal: boolean;
};

export type IdDetailContext = {
  favoriteKey(entry: IdCatalogEntry): string;
  isFavorite(key: string): boolean;
  // A command card is waiting for an ID to be picked.
  isChoosingId: boolean;
  quantity: number;
  questSelectionHtml(quest: ModQuest): string;
};

export function idSelectionHtml(selected: IdCatalogEntry | null, context: IdDetailContext): string {
  let entry = selected ? applyReviewedFindings(applyArmorFindings(applyAmmoFindings(selected))) : null;
  if (entry && devFeedbackIdReference(entry) === true) entry = { ...entry, referenceOnly: true, detail: 'Marked Reference Only locally.' };
  if (entry && devFeedbackIdReference(entry) === false && entry.referenceOnly)
    entry = { ...entry, referenceOnly: false, detail: 'Marked working locally. Reference Only cleared.' };
  if (!entry) {
    return `<aside class="id-browser-selection id-browser-selection--empty" aria-label="Selected ID">
      <span class="osf-eyebrow">SELECTED ID</span>
      <h3>Select an item</h3>
      <span>Choose a name from the compact list to see its record information and available actions.</span>
    </aside>`;
  }
  if (entry.source === 'mod' && entry.type.toUpperCase() === 'QUST') {
    const quest = {
      quest: entry.label,
      editorId: entry.editorId ?? 'Not provided',
      questId: entry.value,
      stages: entry.questStages ?? [],
      stagesScanned: Array.isArray(entry.questStages),
      source: entry.sourceName ?? entry.plugin ?? 'Mod catalog',
      requirement: entry.questStagesError ? `Stage scan failed: ${entry.questStagesError}` : null,
      category: entry.category,
      internal: false,
    };
    const favoriteKey = context.favoriteKey(entry);
    const isFavorite = context.isFavorite(favoriteKey);
    const footer = `<div class="quest-browser-actions mod-quest-id-actions">
      ${context.isChoosingId ? '<button class="osf-btn osf-btn--sm osf-btn--osf-accent" type="button" data-use-id-browser-selection>Use This ID</button>' : ''}
      <button class="favorite-button id-browser-favorite${isFavorite ? ' is-favorite' : ''}" type="button" data-id-favorite-toggle="${escapeHtml(favoriteKey)}" aria-pressed="${isFavorite}" aria-label="${isFavorite ? 'Remove from favorites' : 'Add to favorites'}">${isFavorite ? '★' : '☆'}</button>
      ${entry.editorId ? `<button class="osf-btn osf-btn--sm" type="button" data-copy-id-browser-id="${escapeHtml(entry.editorId)}">Copy Editor ID</button>` : ''}
    </div>`;
    return context
      .questSelectionHtml(quest)
      .replace('class="quest-browser-selection"', 'class="quest-browser-selection mod-quest-selection"')
      .replace(/(\s*<\/div>\s*<\/aside>)$/, footer + '$1');
  }
  const action = idBrowserAction(entry);
  const displayedCategory = entry.category === 'Cells' ? 'Cells / Teleport' : entry.category;
  const favoriteKey = context.favoriteKey(entry);
  const isFavorite = context.isFavorite(favoriteKey);
  const editorId = entry.editorId ?? (['CELL', 'LCTN'].includes(entry.type.toUpperCase()) ? entry.keywords?.[0] : undefined);
  const actionLabel =
    action === 'additem'
      ? 'Add to Player'
      : action === 'addperk'
        ? 'Add Perk'
        : action === 'addspell'
          ? 'Add Spell / Power'
          : action === 'forceweather'
            ? 'Change Weather'
            : action === 'teleport'
              ? 'Teleport Here'
              : action === 'spawn'
                ? entry.category === 'Workshop / Outpost Objects'
                  ? 'Spawn Object'
                  : 'Spawn 1'
                : '';
  const readingAction =
    entry.type.toUpperCase() === 'BOOK'
      ? `<button class="osf-btn osf-btn--sm" type="button" data-read-book="${escapeHtml(entry.value)}" data-book-title="${escapeHtml(entry.label)}"${entry.available === false ? ' disabled' : ''}>${entry.category === 'Audio Slates' ? 'Listen' : 'Read'}</button>`
      : '';
  return `
    <aside class="id-browser-selection" aria-label="Selected ID">
      <div class="id-browser-selection-copy">
        <span class="osf-eyebrow">SELECTED ID</span>
        <strong>${escapeHtml(entry.label)}</strong>
        <div class="id-browser-detail-body">
        ${canPreviewModel(entry, uiPreferences.advanced) ? `<div class="inline-model-preview" data-inline-preview="${escapeHtml(entry.value)}" data-preview-source="${escapeHtml(entry.source ?? '')}" data-preview-plugin="${escapeHtml(entry.plugin ?? 'Starfield.esm')}" data-preview-local-id="${escapeHtml(entry.localFormId ?? entry.value)}" data-preview-label="${escapeHtml(entry.label)}" data-preview-type="${escapeHtml(entry.type.toUpperCase())}" data-preview-category="${escapeHtml(entry.category)}" data-preview-editor-id="${escapeHtml(entry.editorId ?? entry.keywords?.[0] ?? '')}" aria-label="Item model preview">${readingAction}</div>` : readingAction ? `<div class="inline-model-preview"><p class="inline-model-status">Preview unavailable.</p>${readingAction}</div>` : ''}
        <div class="id-browser-detail-text">
        ${canInspectRecord(entry) ? `<section class="record-details" data-record-details="${escapeHtml(entry.value)}" data-record-type="${escapeHtml(entry.type.toUpperCase())}" aria-label="Description and stats" aria-live="polite"></section>` : ''}
        <dl class="id-browser-metadata">
          ${uiPreferences.advanced ? `<div><dt>Record Type</dt><dd>${escapeHtml(entry.type)}</dd></div><div><dt>Category</dt><dd>${escapeHtml(displayedCategory)}</dd></div>` : ''}
          ${entry.source === 'mod' ? `<div><dt>Mod</dt><dd>${escapeHtml(entry.sourceName ?? entry.plugin ?? 'Mod catalog')}</dd></div>` : uiPreferences.advanced && entry.source && entry.source !== 'built-in' ? `<div><dt>Source</dt><dd>${escapeHtml(entry.source)}</dd></div>` : ''}
          ${uiPreferences.advanced && entry.plugin ? `<div><dt>Plugin</dt><dd>${escapeHtml(entry.plugin)}</dd></div>` : ''}
          ${uiPreferences.advanced && entry.originalName ? `<div><dt>Original Name</dt><dd>${escapeHtml(entry.originalName)}</dd></div>` : ''}
          ${entry.detail ? `<div><dt>Information</dt><dd>${escapeHtml(entry.detail)}</dd></div>` : ''}
          ${entry.type.toUpperCase() === 'LCTN' || (entry.type.toUpperCase() === 'CELL' && entry.referenceOnly) ? '<div><dt>Usage</dt><dd>Reference Only</dd></div>' : ''}
          ${uiPreferences.advanced ? `<div><dt>Form ID</dt><dd>${entry.available === false ? '<span>Not loaded</span>' : `<code>${escapeHtml(entry.value)}</code>`}</dd></div>` : ''}
          ${uiPreferences.advanced && entry.alternateFormIds?.length ? `<div><dt>Alternate Form IDs</dt><dd>${entry.alternateFormIds.map((id) => `<code>${escapeHtml(id)}</code>`).join('<br>')}</dd></div>` : ''}
          ${uiPreferences.advanced && entry.localFormId ? `<div><dt>Local ID</dt><dd><code>${escapeHtml(entry.localFormId)}</code></dd></div>` : ''}
          ${uiPreferences.advanced && editorId ? `<div><dt>Editor ID</dt><dd><code>${escapeHtml(editorId)}</code></dd></div>` : ''}
        </dl>
        </div>
        </div>
      </div>
      <div class="id-browser-selection-actions">

        ${context.isChoosingId && entry.available !== false ? `<button class="osf-btn osf-btn--sm osf-btn--osf-accent" type="button" data-use-id-browser-selection>Use This ID</button>` : ''}
        <button class="favorite-button id-browser-favorite${isFavorite ? ' is-favorite' : ''}" type="button" data-id-favorite-toggle="${escapeHtml(favoriteKey)}" aria-pressed="${isFavorite}" aria-label="${isFavorite ? 'Remove from favorites' : 'Add to favorites'}" title="${isFavorite ? 'Remove from favorites' : 'Add to favorites'}">${isFavorite ? '★' : '☆'}</button>
        ${entry.available === false ? '<span class="id-browser-unavailable">CCC could not resolve the required plugin. ID actions are disabled.</span><button class="osf-btn osf-btn--sm" type="button" data-retry-id-plugin>Retry Plugin Lookup</button>' : `<button class="osf-btn osf-btn--sm" type="button" data-copy-id-browser-id="${escapeHtml(entry.value)}">Copy ID</button>`}
        ${editorId ? `<button class="osf-btn osf-btn--sm" type="button" data-copy-id-browser-id="${escapeHtml(editorId)}">Copy Editor ID</button>` : ''}
        ${
          action === 'additem'
            ? `<div class="id-browser-add-row"><label class="id-browser-quantity"><span class="osf-eyebrow">QUANTITY</span><input class="osf-input" id="id-browser-quantity" type="text" value="${context.quantity}" inputmode="numeric" autocomplete="off" aria-label="Item quantity from 1 to 999999"></label><button class="osf-btn osf-btn--sm osf-btn--osf-accent" type="button" data-id-browser-action="additem">Add to Player</button></div>`
            : action
              ? `<button class="osf-btn osf-btn--sm osf-btn--osf-accent" type="button" data-id-browser-action="${action}">${actionLabel}</button>`
              : ''
        }
      </div>
    </aside>`;
}
