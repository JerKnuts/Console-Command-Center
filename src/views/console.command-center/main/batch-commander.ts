// Batch Commander: the command-file editor, saved and included batch files,
// and On Load Auto-Run settings. Running a reviewed batch stays in main.ts.
import { parseBatchCommands, syncCommandHighlight, updateCommandHighlight } from './command-syntax.ts';
import { escapeHtml } from './html.ts';
import { loadingRingHtml } from './loading-ring.ts';
import { prepareSampleCommands, type SampleBatch } from './batch-library.ts';
import type { JsonValue } from '../../../osfui';

const STORAGE_CUSTOM_COMMANDS = 'consoleCommandCenter.customCommands';
const STORAGE_CUSTOM_COMMAND_FAVORITES = 'consoleCommandCenter.customCommandFavorites';
export const MAX_CUSTOM_COMMAND_LENGTH = 1024;
const MAX_SAVED_CUSTOM_COMMANDS = 100;
const MAX_CUSTOM_COMMAND_NAME_LENGTH = 50;

export type SavedCustomCommand = {
  id: string;
  name: string;
  commands: string;
  updatedAt: number;
  favorite?: boolean;
  valid?: boolean;
  error?: string;
};

type CommandBatchListReply = {
  ok: boolean;
  directory: string;
  entries: Array<{
    id: string;
    name: string;
    file: string;
    commands: string;
    commandCount: number;
    valid: boolean;
    error?: string;
  }>;
  warnings: string[];
  migrated: number;
  migrationComplete: boolean;
};

type CommandBatchMutationReply = {
  ok: boolean;
  removed?: boolean | number;
};

type CommandBatchAutoRunReply = {
  ok: boolean;
  enabled: boolean;
  batches: string[];
  delaySeconds: number;
};

type CommandBatchAutoRunReportsReply = {
  ok: boolean;
  reports: Array<{
    id: number;
    success: boolean;
    batchCount: number;
    commandCount: number;
    message: string;
  }>;
};

type PluginLoadOrder = Parameters<typeof prepareSampleCommands>[1];

export type BatchCommanderHost = {
  panel: HTMLElement;
  storage: Pick<Storage, 'getItem' | 'removeItem'>;
  samples: SampleBatch[];
  isBackendReady: () => boolean;
  /** True when the native backend and the OSF request bridge are both usable. */
  isConnected: () => boolean;
  /** True while Batch Commander is the page on screen. */
  isActive: () => boolean;
  request: <T extends JsonValue>(route: string, payload?: JsonValue) => Promise<T>;
  readPluginLoadOrder: () => Promise<{ plugins?: PluginLoadOrder } | null | undefined>;
  readStringArray: (key: string) => string[];
  writeStringArray: (key: string, values: string[]) => void;
  setStatus: (message: string, kind?: 'normal' | 'working' | 'success' | 'error') => void;
  describe: (error: unknown) => string;
  showConfirmation: (execution: { command: string; commands: string[] }, message: string, tone: 'danger') => void;
  addActivitySummary: (label: string, category: string, command: string, outcome: 'success' | 'error', message: string) => void;
  renderNavigation: () => void;
};

export function syncCustomCommandLineNumbers(input: HTMLTextAreaElement, gutter: HTMLElement): void {
  const numbers = gutter.firstElementChild;
  if (numbers instanceof HTMLElement) numbers.style.transform = `translateY(-${input.scrollTop}px)`;
  syncCommandHighlight(input);
}

export function updateCustomCommandLineNumbers(input: HTMLTextAreaElement, gutter: HTMLElement): void {
  const lineCount = Math.max(1, input.value.split(/\r?\n/).length);
  gutter.innerHTML = `<span class="custom-command-line-number-content">${Array.from({ length: lineCount }, (_, index) => `<span class="custom-command-line-number">${index + 1}</span>`).join('')}</span>`;
  input
    .closest<HTMLElement>('.custom-command-editor')
    ?.style.setProperty('--custom-gutter-width', `calc(${Math.max(2, String(lineCount).length)}ch + 16px)`);
  updateCommandHighlight(input);
  syncCustomCommandLineNumbers(input, gutter);
}

export function createBatchCommander(host: BatchCommanderHost) {
  const {
    panel: customPanel,
    readStringArray,
    writeStringArray,
    setStatus,
    describe,
    showConfirmation,
    addActivitySummary,
    renderNavigation,
  } = host;
  const readOfficialPluginLoadOrder = host.readPluginLoadOrder;

  let savedCustomCommands = readSavedCustomCommands();
  let savedCustomCommandFavorites = new Set(readStringArray(STORAGE_CUSTOM_COMMAND_FAVORITES).map((name) => name.toLowerCase()));
  for (const entry of savedCustomCommands) if (entry.favorite) savedCustomCommandFavorites.add(entry.name.toLowerCase());
  let commandBatchDirectory = 'Documents\\My Games\\Starfield\\Console Command Center\\Command Batches';
  let commandBatchesLoading = false;
  let commandBatchesLoaded = false;
  let commandBatchAutoRunEnabled = false;
  let commandBatchAutoRunNames = new Set<string>();
  let commandBatchAutoRunDelaySeconds = 3;
  let customSampleRequest = 0;
  let includedBatchDirectory = 'Documents\\My Games\\Starfield\\Console Command Center\\Included Batches';
  let includedBatchSetup: Promise<void> | null = null;
  let includedBatchEntries: Array<{ name: string; file: string; commandCount: number }> = [];
  let customCommandDraftName = '';
  let customCommandDraft = '';

  function readSavedCustomCommands(): SavedCustomCommand[] {
    try {
      const parsed = JSON.parse(host.storage.getItem(STORAGE_CUSTOM_COMMANDS) ?? '[]');
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((entry): entry is SavedCustomCommand => {
          if (!entry || typeof entry !== 'object') return false;
          const value = entry as Partial<SavedCustomCommand>;
          return (
            typeof value.id === 'string' &&
            typeof value.name === 'string' &&
            typeof value.commands === 'string' &&
            typeof value.updatedAt === 'number' &&
            (value.favorite === undefined || typeof value.favorite === 'boolean')
          );
        })
        .slice(0, MAX_SAVED_CUSTOM_COMMANDS);
    } catch {
      return [];
    }
  }

  function writeSavedCustomCommandFavorites(): void {
    writeStringArray(STORAGE_CUSTOM_COMMAND_FAVORITES, [...savedCustomCommandFavorites]);
  }

  function applyCommandBatchReply(reply: CommandBatchListReply): void {
    commandBatchDirectory = reply.directory || commandBatchDirectory;
    savedCustomCommands = reply.entries.map((entry) => ({
      id: entry.id || entry.name.toLowerCase(),
      name: entry.name,
      commands: entry.commands,
      updatedAt: 0,
      favorite: savedCustomCommandFavorites.has(entry.name.toLowerCase()),
      valid: entry.valid,
      error: entry.error,
    }));
    commandBatchesLoaded = true;
    if (reply.migrationComplete) {
      writeSavedCustomCommandFavorites();
      try {
        host.storage.removeItem(STORAGE_CUSTOM_COMMANDS);
      } catch {
        /* Retry migration next session if storage is unavailable. */
      }
    }
  }

  function applyCommandBatchAutoRunReply(reply: CommandBatchAutoRunReply): void {
    commandBatchAutoRunEnabled = reply.enabled === true;
    commandBatchAutoRunNames = new Set((reply.batches ?? []).map((name) => name.toLowerCase()));
    commandBatchAutoRunDelaySeconds = Number.isFinite(reply.delaySeconds) ? reply.delaySeconds : 3;
  }

  async function refreshCommandBatchAutoRun(): Promise<void> {
    if (!host.isConnected()) return;
    const reply = await host.request<CommandBatchAutoRunReply>('console.command-center.commandBatchAutoRunGet');
    if (!reply?.ok || !Array.isArray(reply.batches)) throw new Error('Native backend returned invalid Auto Run settings.');
    applyCommandBatchAutoRunReply(reply);
  }

  async function importCommandBatchAutoRunReports(): Promise<void> {
    if (!host.isConnected()) return;
    try {
      const reply = await host.request<CommandBatchAutoRunReportsReply>('console.command-center.commandBatchAutoRunReports');
      if (!reply?.ok || !Array.isArray(reply.reports)) return;
      for (const report of reply.reports) {
        addActivitySummary(
          'Automatic Batch Run',
          'Batch Commander',
          'Run after loading save',
          report.success ? 'success' : 'error',
          report.message,
        );
      }
      if (reply.reports.length) {
        renderNavigation();
        setStatus(reply.reports.at(-1)?.message ?? 'Automatic batch run finished.', reply.reports.at(-1)?.success ? 'success' : 'error');
      }
    } catch {
      // Auto Run reports are supplementary; never block the rest of CCC startup.
    }
  }

  async function ensureIncludedBatchFiles(refresh = false): Promise<void> {
    if (refresh) includedBatchSetup = null;
    if (!includedBatchSetup) {
      includedBatchSetup = (async () => {
        if (!host.isConnected()) throw new Error('Connect the native backend to read Included Batches.');
        const plugins = (await readOfficialPluginLoadOrder())?.plugins;
        const defaults = host.samples.flatMap((sample) => {
          try {
            return [
              {
                name: sample.name,
                previousName: sample.previousName ?? '',
                commands: prepareSampleCommands(sample, plugins) + (sample.plugin ? '\n# CCC plugin: ' + sample.plugin + '\n' : ''),
              },
            ];
          } catch {
            return [];
          }
        });
        const reply = await host.request<{
          ok: boolean;
          directory: string;
          entries: Array<{ name: string; file: string; commandCount: number }>;
        }>('console.command-center.includedBatch', { samples: defaults });
        if (!reply?.ok || !reply.directory)
          throw new Error('Could not prepare Included Batches. Update the native DLL and restart Starfield.');
        includedBatchDirectory = reply.directory;
        includedBatchEntries = reply.entries ?? [];
        renderNavigation();
      })().catch((error) => {
        includedBatchSetup = null;
        throw error;
      });
    }
    await includedBatchSetup;
  }

  async function refreshCommandBatches(migrateLegacy = false): Promise<void> {
    if (commandBatchesLoading) return;
    if (!host.isConnected()) {
      setStatus('ConsoleCommandCenter.dll is not connected, so batch files cannot be read.', 'error');
      return;
    }
    commandBatchesLoading = true;
    if (host.isActive()) renderCustomPanel();
    setStatus(
      migrateLegacy ? 'Loading command-batch files and migrating existing saves...' : 'Refreshing command-batch files...',
      'working',
    );
    try {
      const legacyBatches = migrateLegacy ? readSavedCustomCommands().map(({ name, commands }) => ({ name, commands })) : [];
      const reply = await host.request<CommandBatchListReply>('console.command-center.commandBatchList', { legacyBatches });
      if (!reply?.ok || !Array.isArray(reply.entries)) throw new Error('Native backend returned an invalid batch-file list.');
      applyCommandBatchReply(reply);
      await refreshCommandBatchAutoRun();
      await ensureIncludedBatchFiles(true);
      const warning = reply.warnings?.[0];
      const migrated = reply.migrated ? ` Migrated ${reply.migrated} existing ${reply.migrated === 1 ? 'batch' : 'batches'}.` : '';
      setStatus(
        warning ? `Loaded ${reply.entries.length} batch files. ${warning}` : `Loaded ${reply.entries.length} batch files.${migrated}`,
        warning ? 'error' : 'success',
      );
    } catch (error) {
      setStatus(`Could not refresh command-batch files: ${describe(error)}`, 'error');
    } finally {
      commandBatchesLoading = false;
      if (host.isActive()) renderCustomPanel();
      renderNavigation();
    }
  }

  let customHighlightCleanup: (() => void) | undefined;
  function renderCustomPanel(): void {
    customHighlightCleanup?.();
    customHighlightCleanup = undefined;
    const savedEntries = savedCustomCommands
      .map((entry) => {
        const commands = parseBatchCommands(entry.commands);
        const invalid = entry.valid === false;
        const runsOnLoad = commandBatchAutoRunNames.has(entry.name.toLowerCase());
        return `
        <article class="custom-saved-entry${invalid ? ' is-invalid' : ''}">
          <div class="custom-saved-entry-copy">
            <strong>${escapeHtml(entry.name)}</strong>
            <span>${invalid ? escapeHtml(entry.error ?? 'This file cannot be used.') : `${commands.length} command${commands.length === 1 ? '' : 's'}`}</span>
          </div>
          <div class="custom-saved-entry-actions">
            <button class="osf-btn osf-btn--sm custom-auto-run-button${runsOnLoad ? ' is-active' : ''}" type="button" data-custom-auto-run="${escapeHtml(entry.id)}" aria-pressed="${runsOnLoad}" title="${runsOnLoad ? 'Remove from' : 'Add to'} automatic save-load batches"${invalid ? ' disabled' : ''}>On Load</button>
            <button class="favorite-button${entry.favorite ? ' is-favorite' : ''}" type="button" data-custom-favorite="${escapeHtml(entry.id)}" aria-label="${entry.favorite ? 'Remove' : 'Add'} ${escapeHtml(entry.name)} ${entry.favorite ? 'from' : 'to'} favorites" title="${entry.favorite ? 'Remove from' : 'Add to'} favorites">${entry.favorite ? '★' : '☆'}</button>
            <button class="osf-btn osf-btn--sm" type="button" data-custom-load="${escapeHtml(entry.id)}"${invalid ? ' disabled' : ''}>Load</button>
            <button class="osf-btn osf-btn--sm osf-btn--ghost" type="button" data-custom-delete="${escapeHtml(entry.id)}">Delete</button>
          </div>
        </article>`;
      })
      .join('');

    customPanel.innerHTML = `
    <section class="custom-card osf-card">
      <div class="custom-workspace">
        <div class="custom-editor-pane">
          <form id="custom-form" class="custom-form">
            <div class="custom-command-field">
              <div class="custom-command-editor">
                <pre class="custom-command-line-numbers" aria-hidden="true"></pre>
                <pre class="custom-command-highlight" aria-hidden="true"><code class="custom-command-highlight-content"></code></pre>
                <textarea class="osf-input custom-command-input" id="custom-command" aria-label="Commands" rows="8" wrap="soft" autocomplete="off" spellcheck="false" placeholder="# Comments begin with # or ; and will not run&#10;# Blank lines can separate sections&#10;&#10;# Player setup&#10;tgm&#10;player.modav carryweight 100&#10;&#10;# Add 4 of an item&#10;player.additem 0000ABF9 4">${escapeHtml(customCommandDraft)}</textarea>
              </div>
            </div>
            <div class="custom-form-actions">
              <div class="custom-format-tips" aria-label="Command formatting tips">
                <strong>FORMAT TIPS</strong>
                <span>One command per line</span>
                <span><code>#</code> or <code>;</code> starts a comment</span>
                <span>Blank lines add spacing; inline comments work too</span>
                <span>No bullets, typed line numbers, or <code>&gt;</code> prompts</span>
              </div>
              <div class="custom-form-action-buttons">
                <button class="osf-btn osf-btn--ghost" type="button" data-custom-clear${customCommandDraft ? '' : ' disabled'}>Clear</button>
                <button class="osf-btn osf-btn--osf-accent" type="submit" ${host.isBackendReady() ? '' : 'disabled'}>Review Commands</button>
              </div>
            </div>
          </form>
          <div class="custom-note"><strong>NOTE</strong><span>Commands run in order, and the batch stops if a command reports an error. Save before experimenting with commands you do not recognize.</span></div>
        </div>
        <aside class="custom-saved-panel" aria-label="Saved command batches">
          <div class="custom-saved-heading">
            <h4>Batch Files</h4>
            <div class="custom-saved-heading-actions">
              <span>${savedCustomCommands.length} / ${MAX_SAVED_CUSTOM_COMMANDS}</span>
              <button class="osf-btn osf-btn--sm custom-auto-run-master${commandBatchAutoRunEnabled ? ' is-active' : ''}" type="button" data-custom-auto-run-master aria-pressed="${commandBatchAutoRunEnabled}" title="Selected batches run ${commandBatchAutoRunDelaySeconds} seconds after loading an existing save">Auto-Run ${commandBatchAutoRunEnabled ? 'On' : 'Off'}</button>
              <button class="osf-btn osf-btn--sm" type="button" data-custom-refresh${commandBatchesLoading ? ' disabled' : ''}>${commandBatchesLoading ? 'Refreshing...' : 'Refresh'}</button>
              ${savedCustomCommands.length ? '<button class="osf-btn osf-btn--sm osf-btn--ghost" type="button" data-custom-delete-all>Delete All</button>' : ''}
            </div>
          </div>
          <div class="custom-batch-directory"><span class="osf-eyebrow">INCLUDED FILES</span><code title="${escapeHtml(includedBatchDirectory)}">${escapeHtml(includedBatchDirectory)}</code></div>
          <div class="custom-batch-directory"><span class="osf-eyebrow">USER FOLDER</span><code title="${escapeHtml(commandBatchDirectory)}">${escapeHtml(commandBatchDirectory)}</code></div>
          <div class="custom-delete-all-confirm" data-custom-delete-all-confirm hidden>
            <strong>Delete all saved entries?</strong>
            <span>Type <b>Delete</b> to confirm. This cannot be undone.</span>
            <input class="osf-input" type="text" autocomplete="off" spellcheck="false" placeholder="Type Delete" data-custom-delete-all-input>
            <div><button class="osf-btn osf-btn--sm osf-btn--ghost" type="button" data-custom-delete-all-cancel>Cancel</button><button class="osf-btn osf-btn--sm osf-btn--danger" type="button" data-custom-delete-all-commit disabled>Delete All</button></div>
          </div>
          <form id="custom-save-form" class="custom-save-form">
            <label>
              <span>Entry Name</span>
              <input class="osf-input" id="custom-command-name" type="text" maxlength="${MAX_CUSTOM_COMMAND_NAME_LENGTH}" autocomplete="off" placeholder="Example: Photo mode setup" value="${escapeHtml(customCommandDraftName)}">
            </label>
            <button class="osf-btn osf-btn--sm" type="submit"${commandBatchesLoading ? ' disabled' : ''}>Save .txt File</button>
          </form>
          <div class="custom-saved-list">
            ${savedEntries || `<div class="custom-saved-empty">${commandBatchesLoading ? loadingRingHtml() : ''}<strong>${commandBatchesLoading ? 'Loading batch files...' : 'No batch files found'}</strong><span>${commandBatchesLoading ? 'Reading the user-owned CCC folder.' : 'Create a .txt file here or save the current batch.'}</span></div>`}
          </div>
        </aside>
      </div>
    </section>
  `;

    const form = customPanel.querySelector('#custom-form');
    const input = customPanel.querySelector('#custom-command');
    const lineNumbers = customPanel.querySelector('.custom-command-line-numbers');
    const saveForm = customPanel.querySelector('#custom-save-form');
    const nameInput = customPanel.querySelector('#custom-command-name');
    if (form instanceof HTMLFormElement && input instanceof HTMLTextAreaElement && lineNumbers instanceof HTMLElement) {
      updateCustomCommandLineNumbers(input, lineNumbers);
      const highlightResize = new ResizeObserver(() => syncCustomCommandLineNumbers(input, lineNumbers));
      highlightResize.observe(input);
      customHighlightCleanup = () => highlightResize.disconnect();
      input.addEventListener('input', () => {
        customCommandDraft = input.value;
        updateCustomCommandLineNumbers(input, lineNumbers);
      });
      input.addEventListener('scroll', () => {
        syncCustomCommandLineNumbers(input, lineNumbers);
      });
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const commands = parseBatchCommands(input.value);
        if (commands.length === 0) {
          setStatus('Enter at least one console command.', 'error');
          input.focus();
          return;
        }
        const oversizedIndex = commands.findIndex((command) => command.length > MAX_CUSTOM_COMMAND_LENGTH);
        if (oversizedIndex >= 0) {
          setStatus(`Command ${oversizedIndex + 1} exceeds the ${MAX_CUSTOM_COMMAND_LENGTH}-character limit.`, 'error');
          input.focus();
          return;
        }
        showConfirmation(
          { command: commands.join('\n'), commands },
          `${commands.length} custom command${commands.length === 1 ? '' : 's'} will run in order. The batch stops if a command reports an error.`,
          'danger',
        );
      });
    }
    if (nameInput instanceof HTMLInputElement) {
      nameInput.addEventListener('input', () => {
        customCommandDraftName = nameInput.value;
      });
    }

    customPanel.querySelector<HTMLButtonElement>('[data-custom-clear]')?.addEventListener('click', () => {
      customCommandDraft = '';
      renderCustomPanel();
      customPanel.querySelector<HTMLTextAreaElement>('#custom-command')?.focus({ preventScroll: true });
      setStatus('Cleared the current batch in Batch Commander.', 'success');
    });

    if (saveForm instanceof HTMLFormElement && nameInput instanceof HTMLInputElement && input instanceof HTMLTextAreaElement) {
      saveForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const name = nameInput.value.trim();
        const commands = parseBatchCommands(input.value);
        if (!name) {
          setStatus('Enter a name for this saved command entry.', 'error');
          nameInput.focus();
          return;
        }
        if (commands.length === 0) {
          setStatus('Enter at least one console command before saving.', 'error');
          input.focus();
          return;
        }
        const oversizedIndex = commands.findIndex((command) => command.length > MAX_CUSTOM_COMMAND_LENGTH);
        if (oversizedIndex >= 0) {
          setStatus(`Command ${oversizedIndex + 1} exceeds the ${MAX_CUSTOM_COMMAND_LENGTH}-character limit.`, 'error');
          input.focus();
          return;
        }

        const existingIndex = savedCustomCommands.findIndex((entry) => entry.name.toLowerCase() === name.toLowerCase());
        if (existingIndex < 0 && savedCustomCommands.length >= MAX_SAVED_CUSTOM_COMMANDS) {
          setStatus(`You can save up to ${MAX_SAVED_CUSTOM_COMMANDS} custom command entries. Delete one before adding another.`, 'error');
          return;
        }
        if (!host.isConnected()) {
          setStatus('ConsoleCommandCenter.dll is not connected, so the batch file cannot be saved.', 'error');
          return;
        }
        try {
          const reply = await host.request<CommandBatchMutationReply>('console.command-center.commandBatchSave', {
            name,
            content: input.value,
          });
          if (!reply?.ok) throw new Error('Native backend did not confirm the saved file.');
          setStatus(`${existingIndex >= 0 ? 'Updated' : 'Saved'} ${name}.txt in the user Command Batches folder.`, 'success');
          customCommandDraftName = name;
          customCommandDraft = input.value;
          await refreshCommandBatches(false);
        } catch (error) {
          setStatus(`Could not save ${name}.txt: ${describe(error)}`, 'error');
          nameInput.focus();
        }
      });
    }

    customPanel.querySelector<HTMLButtonElement>('[data-custom-refresh]')?.addEventListener('click', () => {
      void refreshCommandBatches(false);
    });

    customPanel.querySelector<HTMLButtonElement>('[data-custom-auto-run-master]')?.addEventListener('click', async () => {
      if (!host.isConnected()) return;
      const enabled = !commandBatchAutoRunEnabled;
      try {
        const reply = await host.request<CommandBatchAutoRunReply>('console.command-center.commandBatchAutoRunEnable', { enabled });
        if (!reply?.ok) throw new Error('Native backend did not confirm the Auto Run setting.');
        applyCommandBatchAutoRunReply(reply);
        const selectedCount = commandBatchAutoRunNames.size;
        setStatus(
          enabled
            ? selectedCount
              ? `Auto-Run enabled. ${selectedCount} batch file${selectedCount === 1 ? '' : 's'} will run ${commandBatchAutoRunDelaySeconds} seconds after a save loads.`
              : 'Auto-Run enabled. Select On Load beside at least one batch file.'
            : 'Auto-Run disabled. No batch files will run when a save loads.',
          'success',
        );
        renderCustomPanel();
        customPanel.querySelector<HTMLButtonElement>('[data-custom-auto-run-master]')?.focus({ preventScroll: true });
      } catch (error) {
        setStatus(`Could not update Auto-Run: ${describe(error)}`, 'error');
      }
    });

    customPanel.querySelectorAll<HTMLButtonElement>('[data-custom-auto-run]').forEach((button) => {
      button.addEventListener('click', async () => {
        const entry = savedCustomCommands.find((candidate) => candidate.id === button.dataset.customAutoRun);
        if (!entry || !host.isConnected()) return;
        const enabled = !commandBatchAutoRunNames.has(entry.name.toLowerCase());
        try {
          const reply = await host.request<CommandBatchAutoRunReply>('console.command-center.commandBatchAutoRunBatch', {
            name: entry.name,
            enabled,
          });
          if (!reply?.ok) throw new Error('Native backend did not confirm the batch Auto Run setting.');
          applyCommandBatchAutoRunReply(reply);
          setStatus(
            enabled
              ? `${entry.name} will run after a save loads${commandBatchAutoRunEnabled ? '.' : ' once Auto-Run is turned on.'}`
              : `${entry.name} will no longer run after a save loads.`,
            'success',
          );
          renderCustomPanel();
          customPanel.querySelector<HTMLButtonElement>(`[data-custom-auto-run="${CSS.escape(entry.id)}"]`)?.focus({ preventScroll: true });
        } catch (error) {
          setStatus(`Could not update ${entry.name}: ${describe(error)}`, 'error');
        }
      });
    });

    customPanel.querySelectorAll<HTMLButtonElement>('[data-custom-load]').forEach((button) => {
      button.addEventListener('click', () => {
        const entry = savedCustomCommands.find((candidate) => candidate.id === button.dataset.customLoad);
        if (!entry || !(input instanceof HTMLTextAreaElement) || !(nameInput instanceof HTMLInputElement)) return;
        input.value = entry.commands;
        if (lineNumbers instanceof HTMLElement) updateCustomCommandLineNumbers(input, lineNumbers);
        nameInput.value = entry.name;
        customCommandDraft = entry.commands;
        customCommandDraftName = entry.name;
        input.focus();
        setStatus(`Loaded ${entry.name}. Review the commands before running them.`, 'success');
      });
    });

    customPanel.querySelectorAll<HTMLButtonElement>('[data-custom-favorite]').forEach((button) => {
      button.addEventListener('click', () => {
        const entry = savedCustomCommands.find((candidate) => candidate.id === button.dataset.customFavorite);
        if (!entry) return;
        entry.favorite = !entry.favorite;
        if (entry.favorite) savedCustomCommandFavorites.add(entry.name.toLowerCase());
        else savedCustomCommandFavorites.delete(entry.name.toLowerCase());
        writeSavedCustomCommandFavorites();
        setStatus(`${entry.favorite ? 'Added' : 'Removed'} ${entry.name} ${entry.favorite ? 'to' : 'from'} Favorites.`, 'success');
        renderCustomPanel();
        customPanel.querySelector<HTMLButtonElement>(`[data-custom-favorite="${CSS.escape(entry.id)}"]`)?.focus({ preventScroll: true });
        renderNavigation();
      });
    });

    customPanel.querySelectorAll<HTMLButtonElement>('[data-custom-delete]').forEach((button) => {
      button.addEventListener('click', async () => {
        const entry = savedCustomCommands.find((candidate) => candidate.id === button.dataset.customDelete);
        if (!entry) return;
        if (!host.isConnected()) return;
        try {
          const reply = await host.request<CommandBatchMutationReply>('console.command-center.commandBatchDelete', { name: entry.name });
          if (!reply?.ok) throw new Error('Native backend did not confirm the deletion.');
          savedCustomCommandFavorites.delete(entry.name.toLowerCase());
          writeSavedCustomCommandFavorites();
          setStatus(`Deleted ${entry.name}.txt.`, 'success');
          await refreshCommandBatches(false);
        } catch (error) {
          setStatus(`Could not delete ${entry.name}.txt: ${describe(error)}`, 'error');
        }
      });
    });

    const deleteAllButton = customPanel.querySelector<HTMLButtonElement>('[data-custom-delete-all]');
    const deleteAllConfirm = customPanel.querySelector<HTMLElement>('[data-custom-delete-all-confirm]');
    const deleteAllInput = customPanel.querySelector<HTMLInputElement>('[data-custom-delete-all-input]');
    const deleteAllCancel = customPanel.querySelector<HTMLButtonElement>('[data-custom-delete-all-cancel]');
    const deleteAllCommit = customPanel.querySelector<HTMLButtonElement>('[data-custom-delete-all-commit]');
    deleteAllButton?.addEventListener('click', () => {
      if (!deleteAllConfirm || !deleteAllInput) return;
      deleteAllConfirm.hidden = false;
      deleteAllInput.value = '';
      if (deleteAllCommit) deleteAllCommit.disabled = true;
      deleteAllInput.focus();
    });
    deleteAllInput?.addEventListener('input', () => {
      if (deleteAllCommit) deleteAllCommit.disabled = deleteAllInput.value !== 'Delete';
    });
    deleteAllCancel?.addEventListener('click', () => {
      if (deleteAllConfirm) deleteAllConfirm.hidden = true;
    });
    deleteAllCommit?.addEventListener('click', async () => {
      if (deleteAllInput?.value !== 'Delete') return;
      const deletedCount = savedCustomCommands.length;
      if (!host.isConnected()) return;
      try {
        const reply = await host.request<CommandBatchMutationReply>('console.command-center.commandBatchDeleteAll');
        if (!reply?.ok) throw new Error('Native backend did not confirm the deletion.');
        savedCustomCommandFavorites.clear();
        writeSavedCustomCommandFavorites();
        setStatus(`Deleted all ${deletedCount} command-batch files.`, 'success');
        await refreshCommandBatches(false);
      } catch (error) {
        setStatus(`Could not delete all command-batch files: ${describe(error)}`, 'error');
      }
    });
  }

  async function loadIncluded(name: string): Promise<void> {
    const request = ++customSampleRequest,
      previousDraft = customCommandDraft;
    try {
      await ensureIncludedBatchFiles();
      const reply = await host.request<{ ok: boolean; entry?: { commands: string } }>('console.command-center.includedBatch', { name });
      if (!reply?.ok || typeof reply.entry?.commands !== 'string')
        throw new Error('Included file is missing or unreadable. Check the Included Batches folder.');
      const content = reply.entry.commands;
      const sample =
        host.samples.find((entry) => entry.name === name) ??
        host.samples.find(
          (entry) =>
            entry.plugin && (content.includes('# CCC plugin: ' + entry.plugin) || content.includes('; CCC plugin: ' + entry.plugin)),
        );
      const plugins = sample?.plugin ? (await readOfficialPluginLoadOrder())?.plugins : undefined;
      if (request !== customSampleRequest || !host.isActive() || customCommandDraft !== previousDraft) return;
      customCommandDraft = sample ? prepareSampleCommands(sample, plugins, content) : content;
      customCommandDraftName = name;
      renderCustomPanel();
      customPanel.querySelector<HTMLTextAreaElement>('#custom-command')?.focus({ preventScroll: true });
      setStatus(`Loaded ${name}.txt. Edit or review the commands before running.`, 'success');
    } catch (error) {
      if (request === customSampleRequest) setStatus(`Could not load ${name}: ${describe(error)}`, 'error');
    }
  }

  return {
    render: renderCustomPanel,
    refresh: refreshCommandBatches,
    refreshIfNeeded: (): void => {
      if (!commandBatchesLoaded) void refreshCommandBatches(true);
    },
    /** Opening the page rereads files, migrating browser-stored batches the first time. */
    open: (): void => {
      void refreshCommandBatches(!commandBatchesLoaded);
    },
    importAutoRunReports: importCommandBatchAutoRunReports,
    loadIncluded,
    includedEntries: () => includedBatchEntries,
    favorites: (): SavedCustomCommand[] => savedCustomCommands.filter((entry) => entry.favorite),
    find: (id: string | undefined): SavedCustomCommand | undefined => savedCustomCommands.find((candidate) => candidate.id === id),
    removeFavorite(entry: SavedCustomCommand): void {
      entry.favorite = false;
      savedCustomCommandFavorites.delete(entry.name.toLowerCase());
      writeSavedCustomCommandFavorites();
    },
    setDraft(name: string, commands: string): void {
      customCommandDraftName = name;
      customCommandDraft = commands;
    },
    /** Adds one line to the unsaved draft and returns the new command count. */
    appendToDraft(command: string): number {
      customCommandDraft += customCommandDraft && !customCommandDraft.endsWith('\n') ? `\n${command}` : command;
      return parseBatchCommands(customCommandDraft).length;
    },
    focusEditor(): void {
      customPanel.querySelector<HTMLTextAreaElement>('#custom-command')?.focus({ preventScroll: true });
    },
  };
}
