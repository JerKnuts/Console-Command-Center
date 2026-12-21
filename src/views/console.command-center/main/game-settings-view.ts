// The Advanced Settings page: the grouped game-setting list, its details, and
// the inspect / change / reset buttons.
import type { CommandDefinition } from './commands';
import { devFeedbackButton, devFeedbackTestedClass } from './dev-feedback.ts';
import {
  gameSettingEditorOnly,
  gameSettingGroup,
  gameSettingInspectable,
  gameSettingInspectCommand,
  gameSettingMatches,
  gameSettingResetValue,
  gameSettingWritable,
  gameSettingWriteCommand,
  type GameSettingEntry,
} from './game-settings-catalog.ts';
import { escapeHtml } from './html.ts';
import { loadingRingHtml } from './loading-ring.ts';

export type GameSettingsHost = {
  panel: HTMLElement;
  resultCount: HTMLElement;
  loadSettings(): Promise<GameSettingEntry[]>;
  query(): string;
  isActive(): boolean;
  isBackendReady(): boolean;
  setStatus(message: string, tone: 'error'): void;
  describe(error: unknown): string;
  render(): void;
  copyText(text: string): void;
  requestExecution(execution: { command: string; definition: CommandDefinition; rememberRecent: boolean }): void;
};

export function createGameSettingsView(host: GameSettingsHost) {
  const { panel, resultCount } = host;
  let gameSettings: GameSettingEntry[] = [];
  let gameSettingsLoading: Promise<void> | null = null;
  let gameSettingsLoaded = false;
  let gameSettingsError: string | null = null;
  let selectedGameSetting: string | null = null;
  const openGameSettingGroups = new Set<string>(['MAIN / Scanner']);
  const gameSettingLimits = new Map<string, number>();

  function render(): void {
    const query = host.query();
    if (gameSettingsError) {
      panel.innerHTML =
        '<div class="empty-state"><h3>Game Settings could not be loaded</h3><p>' + escapeHtml(gameSettingsError) + '</p></div>';
      return;
    }
    if (!gameSettingsLoaded) {
      panel.innerHTML = `<div class="empty-state dataset-loading" role="status">${loadingRingHtml()}<h3>Loading Game Settings…</h3></div>`;
      if (!gameSettingsLoading) {
        gameSettingsLoading = host
          .loadSettings()
          .then((settings) => {
            gameSettings = settings;
            gameSettingsLoaded = true;
          })
          .catch((error) => {
            gameSettingsError = host.describe(error);
            host.setStatus(`Game Settings could not be loaded: ${host.describe(error)}`, 'error');
          })
          .finally(() => {
            gameSettingsLoading = null;
            if (host.isActive()) host.render();
          });
      }
      return;
    }
    const matches = gameSettings.filter((entry) => gameSettingMatches(entry, query));
    resultCount.textContent = `${matches.length.toLocaleString()} / ${gameSettings.length.toLocaleString()} settings`;
    const selected = gameSettings.find((entry) => entry.name === selectedGameSetting);
    const groups = [...new Set(matches.map(gameSettingGroup))]
      .sort((a, b) => a.localeCompare(b))
      .map((group) => {
        const rows = matches.filter((entry) => gameSettingGroup(entry) === group);
        if (!rows.length) return '';
        const limit = gameSettingLimits.get(group) ?? 200;
        const open = query.trim() || openGameSettingGroups.has(group);
        return `<details class="game-setting-group" data-setting-group="${escapeHtml(group)}"${open ? ' open' : ''}><summary>${escapeHtml(group)} <span class="nav-count">${rows.length.toLocaleString()}</span></summary>${
          open
            ? rows
                .slice(0, limit)
                .map(
                  (entry) =>
                    `<button class="id-browser-row${devFeedbackTestedClass({ kind: 'Setting', name: entry.name })}${selected?.name === entry.name ? ' is-selected' : ''}" type="button" data-select-setting="${escapeHtml(entry.name)}" aria-pressed="${selected?.name === entry.name}">${escapeHtml(entry.name)}</button>`,
                )
                .join('') +
              (rows.length > limit
                ? `<button class="osf-btn osf-btn--sm" type="button" data-more-settings="${escapeHtml(group)}">Show 200 More</button>`
                : '')
            : ''
        }</details>`;
      })
      .join('');
    const value = (v: GameSettingEntry['referenceValue']) => (v === null ? 'Not supplied' : escapeHtml(String(v)));
    const detail = selected
      ? `<aside class="id-browser-selection" aria-label="Selected game setting">
    <div class="id-browser-selection-copy"><span class="osf-eyebrow">GAME SETTING</span><strong>${escapeHtml(selected.name)}</strong>
      <dl class="id-browser-metadata">
        <div><dt>Group</dt><dd>${escapeHtml(gameSettingGroup(selected))}</dd></div>
        <div><dt>Category</dt><dd>${escapeHtml(selected.category)}</dd></div>
        <div><dt>Type</dt><dd>${escapeHtml(selected.type)}</dd></div>
        <div><dt>Reference record ID</dt><dd>${selected.formId ? '<code>' + escapeHtml(selected.formId) + '</code>' : 'Not supplied'}</dd></div>
        <div><dt>Vanilla reference</dt><dd>${value(selected.referenceValue)}</dd></div>
        <div><dt>Starfield.esm value</dt><dd>${value(selected.masterValue)}</dd></div>
        <div><dt>Engine default</dt><dd>${value(selected.engineValue)}</dd></div>
        ${selected.dlcSource ? `<div><dt>Add-on override</dt><dd>${value(selected.dlcValue ?? null)} (${escapeHtml(selected.dlcSource)})</dd></div>` : ''}
        ${selected.scope ? `<div><dt>Scope</dt><dd>${escapeHtml(selected.scope)}</dd></div>` : ''}
        ${selected.codeReferences !== undefined ? `<div><dt>Game code references</dt><dd>${selected.codeReferences}</dd></div>` : ''}
        ${selected.auditStatus ? `<div><dt>Database audit</dt><dd>${escapeHtml(selected.auditStatus)}</dd></div>` : ''}
      </dl>
      <p class="game-settings-reference-note">Database v2.0.0 references are not live values; listed add-on overrides may not be installed. Inspect reads the current value. Base-game reset does not restore add-on, mod or session overrides. Record IDs and audit labels are reference information, not runtime IDs or in-game test results.</p>
      ${gameSettingEditorOnly(selected) ? '<p class="game-settings-reference-note">Editor-only reference. Game inspection and changes are unavailable.</p>' : selected.type === 'RGBA Color' ? '<p class="game-settings-reference-note">Color reference. Live inspection, numeric changes and reset are unavailable.</p>' : ''}
    </div>
    <div class="id-browser-selection-actions">
      ${devFeedbackButton({ kind: 'Setting', name: selected.name, id: selected.formId ?? undefined, category: selected.category, command: gameSettingInspectCommand(selected) })}
      <button class="osf-btn osf-btn--sm" type="button" data-copy-setting-name>Copy Setting Name</button>
      <button class="osf-btn osf-btn--sm osf-btn--osf-accent" type="button" data-inspect-setting${host.isBackendReady() && gameSettingInspectable(selected) ? '' : ' disabled'}>Inspect Current Value</button>
      ${gameSettingWritable(selected) ? `<label class="game-settings-value"><span>New Value</span><input class="osf-input" data-setting-value type="text" inputmode="decimal" autocomplete="off" aria-label="New game setting value" placeholder="Inspect the current value first"></label><button class="osf-btn osf-btn--sm" type="button" data-apply-setting${host.isBackendReady() ? '' : ' disabled'}>Review Change</button>${gameSettingResetValue(selected) !== null ? `<button class="osf-btn osf-btn--sm" type="button" data-reset-setting${host.isBackendReady() ? '' : ' disabled'}>Reset to Base-Game Value (${escapeHtml(String(gameSettingResetValue(selected)))})</button>` : ''}` : ''}
    </div>
  </aside>`
      : '<aside class="id-browser-selection id-browser-selection--empty"><strong>Select a Game Setting</strong><span>Choose a name to see its reference data and inspect its current value.</span></aside>';
    panel.innerHTML = `<section class="id-browser-panel"><div class="id-browser-workspace"><div class="id-browser-results" id="game-settings-results">${groups || '<div class="empty-state">No matching settings.</div>'}</div>${detail}</div></section>`;
    const results = panel.querySelector<HTMLElement>('#game-settings-results');
    const refresh = () => {
      const top = results?.scrollTop ?? 0;
      render();
      const replacement = panel.querySelector<HTMLElement>('#game-settings-results');
      if (replacement) replacement.scrollTop = top;
    };
    results?.querySelectorAll<HTMLDetailsElement>('[data-setting-group]').forEach((details) =>
      details.addEventListener('toggle', () => {
        const group = details.dataset.settingGroup!;
        if (query.trim() || details.open === openGameSettingGroups.has(group)) return;
        if (details.open) openGameSettingGroups.add(group);
        else openGameSettingGroups.delete(group);
        refresh();
      }),
    );
    results?.addEventListener('click', (event) => {
      const target = event.target as Element | null;
      const more = target?.closest<HTMLButtonElement>('[data-more-settings]');
      if (more?.dataset.moreSettings) {
        const group = more.dataset.moreSettings;
        gameSettingLimits.set(group, (gameSettingLimits.get(group) ?? 200) + 200);
        refresh();
        return;
      }
      const row = target?.closest<HTMLButtonElement>('[data-select-setting]');
      if (!row?.dataset.selectSetting) return;
      selectedGameSetting = row.dataset.selectSetting;
      refresh();
      panel.querySelector<HTMLElement>(`[data-select-setting="${CSS.escape(selectedGameSetting)}"]`)?.focus({ preventScroll: true });
    });
    panel.querySelector('[data-copy-setting-name]')?.addEventListener('click', () => {
      if (selected) host.copyText(selected.name);
    });
    const reviewSettingChange = (reset: boolean) => {
      if (!selected || !host.isBackendReady()) return;
      try {
        const value = reset ? gameSettingResetValue(selected) : panel.querySelector<HTMLInputElement>('[data-setting-value]')?.value;
        if (value === null || value === undefined) return;
        const command = gameSettingWriteCommand(selected, value);
        host.requestExecution({
          command,
          definition: {
            id: 'change-setting-' + selected.name,
            title: (reset ? 'Reset ' : 'Change ') + selected.name,
            category: 'Advanced Settings',
            description: reset ? 'Restore the supplied base-game reference value.' : 'Change a numeric game setting.',
            command,
            verifyInGame: true,
            warning:
              'Settings can change gameplay immediately. Record the current value first. Base-game reset values do not restore mod-specific or session overrides.',
            risk: 'caution',
            testStatus: 'untested',
          },
          rememberRecent: false,
        });
      } catch (error) {
        host.setStatus(host.describe(error), 'error');
      }
    };
    panel.querySelector('[data-apply-setting]')?.addEventListener('click', () => reviewSettingChange(false));
    panel.querySelector('[data-reset-setting]')?.addEventListener('click', () => reviewSettingChange(true));
    panel.querySelector('[data-inspect-setting]')?.addEventListener('click', () => {
      if (!selected || !host.isBackendReady() || !gameSettingInspectable(selected)) return;
      const command = gameSettingInspectCommand(selected);
      host.requestExecution({
        command,
        definition: {
          id: 'game-setting-' + selected.name,
          title: 'Inspect ' + selected.name,
          category: 'World',
          description: 'Read the current game setting value.',
          command,
          captureOutput: true,
          testStatus: 'untested',
        },
        rememberRecent: false,
      });
    });
  }

  return { render };
}
