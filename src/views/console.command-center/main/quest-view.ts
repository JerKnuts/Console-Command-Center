import { QUEST_BROWSER_CATEGORY_ORDER } from './catalog-metadata.ts';
import type { CommandDefinition } from './commands';
import { devFeedbackButton, devFeedbackTestedClass } from './dev-feedback.ts';
import { escapeHtml } from './html.ts';
import { resolvePackagedQuestCatalog } from './official-quest-catalog.ts';
import type { PluginLoadOrderReply } from './id-catalog';
import type { QuestBrowserEntry } from './quest-browser';
import { translateUiText } from './translations.ts';
import { uiPreferences, visibleQuestRecord } from './ui-preferences.ts';
import type { JsonValue } from '../../../osfui';

type QuestReadOperation = 'currentStage' | 'isRunning' | 'isCompleted' | 'isStageDone';

type QuestReadReply = {
  ok: boolean;
  questId: string;
  operation: QuestReadOperation;
  stage?: number;
  value: number | boolean;
};

type QuestProgressSnapshot = {
  currentStage: number;
  completedStages: Set<number>;
};

type QuestExecution = {
  command: string;
  definition: CommandDefinition;
  rememberRecent: boolean;
};

export type QuestViewHost = {
  list: HTMLElement;
  resultCount: HTMLElement;
  loadEntries(): Promise<QuestBrowserEntry[]>;
  query(): string;
  isActive(): boolean;
  // True when the page on screen shows something an inspection changes.
  showsQuestState(): boolean;
  isBackendReady(): boolean;
  // A command card is waiting for a quest to be picked.
  isChoosingQuest(): boolean;
  request<T extends JsonValue>(route: string, payload: JsonValue): Promise<T>;
  readPluginLoadOrder(): Promise<PluginLoadOrderReply | null>;
  forgetPluginLoadOrder(): void;
  findScannedQuest(questId: string): { label: string; editorId?: string; questStages?: number[] } | undefined;
  selectedRecordEditorId(questId: string): string | undefined;
  render(): void;
  rerenderKeepingPosition(): void;
  setStatus(message: string, tone: 'normal' | 'working' | 'success' | 'error'): void;
  describe(error: unknown): string;
  recordDiagnostic(kind: string, detail: string): void;
  showResults(title: string, command: string, output: string, state: 'loading' | 'ready' | 'error'): void;
  returnFocusTo(target: () => HTMLElement | null): void;
  requestExecution(execution: QuestExecution): void;
  addRecent(id: string): void;
  addActivity(execution: QuestExecution, outcome: 'success' | 'error', message: string): void;
};

export function normalizedQuestId(value: string): string {
  return value.trim().toUpperCase().padStart(8, '0');
}

export function createQuestView(host: QuestViewHost) {
  const { list, resultCount } = host;
  const questProgressSnapshots = new Map<string, QuestProgressSnapshot>();
  let questBrowserEntries: QuestBrowserEntry[] = [];
  let questBrowserLoaded = false;
  let questBrowserLoading: Promise<void> | null = null;
  let questBrowserSource: QuestBrowserEntry['source'] | 'all' = 'Base Game';
  let questBrowserCategory = QUEST_BROWSER_CATEGORY_ORDER[0] as string;
  let selectedQuestKey: string | null = null;

  function selectCategory(source: string | undefined, category: string | undefined): boolean {
    if (!category || !QUEST_BROWSER_CATEGORY_ORDER.includes(category as (typeof QUEST_BROWSER_CATEGORY_ORDER)[number])) return false;
    if (source !== 'Base Game' && source !== 'Shattered Space' && source !== 'Free Lanes' && source !== 'Terran Armada') return false;
    questBrowserSource = source;
    questBrowserCategory = category;
    selectedQuestKey = null;
    host.render();
    return true;
  }

  function questSidebarCategoryButton(source: QuestBrowserEntry['source'], category: string, count: number, active: boolean): string {
    return `<button class="nav-button${active ? ' is-active' : ''}" type="button" data-quest-source="${escapeHtml(source)}" data-quest-category="${escapeHtml(category)}" title="${escapeHtml(category)}"><span>${escapeHtml(category)}</span><span class="nav-count">${count.toLocaleString()}</span></button>`;
  }

  function sidebarHtml(): string {
    return (['Base Game', 'Shattered Space', 'Free Lanes', 'Terran Armada'] as const)
      .map((source) => {
        const buttons = QUEST_BROWSER_CATEGORY_ORDER.filter((category) => uiPreferences.advanced || category !== 'Internal / System')
          .map((category) => ({
            category,
            count: questBrowserEntries.filter((entry) => entry.source === source && entry.category === category).length,
          }))
          .filter(({ count }) => count > 0)
          .map(({ category, count }) =>
            questSidebarCategoryButton(source, category, count, questBrowserSource === source && questBrowserCategory === category),
          )
          .join('');
        return `<div class="sidebar-source-heading quest-source-heading">${escapeHtml(source)}</div>${buttons}`;
      })
      .join('');
  }

  function categoryTitle(): string {
    return questBrowserCategory === 'all' ? 'All Quests' : questBrowserCategory;
  }

  // Never leave an empty category selected, or an internal one while Advanced is off.
  function keepSelectionVisible(): void {
    if (!uiPreferences.advanced && questBrowserCategory === 'Internal / System') {
      questBrowserCategory = QUEST_BROWSER_CATEGORY_ORDER[0];
      selectedQuestKey = null;
    }
    if (
      host.isActive() &&
      questBrowserLoaded &&
      questBrowserCategory !== 'all' &&
      !host.query() &&
      !questBrowserEntries.some(
        (entry) =>
          (questBrowserSource === 'all' || entry.source === questBrowserSource) &&
          entry.category === questBrowserCategory &&
          visibleQuestRecord(entry, uiPreferences.advanced),
      )
    ) {
      questBrowserCategory =
        QUEST_BROWSER_CATEGORY_ORDER.find((category) =>
          questBrowserEntries.some(
            (entry) =>
              (questBrowserSource === 'all' || entry.source === questBrowserSource) &&
              entry.category === category &&
              visibleQuestRecord(entry, uiPreferences.advanced),
          ),
        ) ?? QUEST_BROWSER_CATEGORY_ORDER[0];
      selectedQuestKey = null;
    }
  }

  function ensureLoaded(): Promise<void> {
    if (questBrowserLoaded) return Promise.resolve();
    if (questBrowserLoading) return questBrowserLoading;
    questBrowserLoading = host
      .loadEntries()
      .then(async (packaged) => {
        questBrowserEntries = resolvePackagedQuestCatalog(packaged, await host.readPluginLoadOrder());
        questBrowserLoaded = true;
      })
      .catch((error) => {
        host.setStatus(`Quest Browser data could not be loaded: ${host.describe(error)}`, 'error');
      })
      .finally(() => {
        questBrowserLoading = null;
        if (host.isActive()) host.render();
      });
    return questBrowserLoading;
  }

  async function refreshQuestAvailability(): Promise<void> {
    host.forgetPluginLoadOrder();
    const reply = await host.readPluginLoadOrder();
    if (!reply) {
      host.setStatus('Could not read the active plugin load order. Try Refresh Quest Plugins again once CCC is connected.', 'error');
      return;
    }
    questBrowserEntries = resolvePackagedQuestCatalog(questBrowserEntries, reply);
    host.recordDiagnostic(
      'quest-plugin-refresh',
      JSON.stringify({
        pluginCount: reply.plugins?.length,
        owners: reply.plugins?.filter((plugin) =>
          ['shatteredspace.esm', 'sfbgs00d.esm', 'sfbgs050.esm'].includes(plugin.plugin.toLowerCase()),
        ),
      }),
    );
    host.rerenderKeepingPosition();
    host.setStatus('Quest plugin IDs refreshed from the active load order.', 'normal');
  }

  function questBrowserMatches(entry: QuestBrowserEntry): boolean {
    if (!visibleQuestRecord(entry, uiPreferences.advanced)) return false;
    const query = host.query();
    if (!query) {
      if (questBrowserSource !== 'all' && entry.source !== questBrowserSource) return false;
      if (questBrowserCategory !== 'all' && entry.category !== questBrowserCategory) return false;
      return true;
    }
    const haystack = [
      entry.quest,
      entry.editorId,
      entry.questId,
      entry.source,
      entry.category,
      entry.requirement ?? '',
      ...entry.stages.map(String),
    ]
      .flatMap((value) => [value, translateUiText(String(value ?? ''))])
      .join(' ')
      .toLowerCase();
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return terms.every((term) => haystack.includes(term));
  }

  function questBrowserVariantLabel(entry: Pick<QuestBrowserEntry, 'editorId'>): string {
    if (entry.editorId.toUpperCase() === 'MQ101') return 'ORIGINAL STORY QUEST';
    if (/^MQ401[A-J]$/i.test(entry.editorId)) return 'NEW GAME PLUS VARIANT';
    return '';
  }

  function questBrowserEntryKey(entry: QuestBrowserEntry): string {
    return `${entry.source}::${entry.plugin.toLowerCase()}:${entry.localFormId.toUpperCase()}`;
  }

  function renderQuestBrowserRow(entry: QuestBrowserEntry): string {
    const key = questBrowserEntryKey(entry);
    return `<button class="quest-browser-row${devFeedbackTestedClass({ kind: 'Quest', name: entry.quest, id: entry.questId, localId: entry.localFormId, source: entry.plugin })}${selectedQuestKey === key ? ' is-selected' : ''}" type="button" data-select-quest="${escapeHtml(key)}" role="option" aria-selected="${selectedQuestKey === key}">
    <strong title="${escapeHtml(entry.quest)}">${escapeHtml(entry.quest)}</strong>
  </button>`;
  }

  function selectionHtml(
    entry:
      | (Pick<QuestBrowserEntry, 'quest' | 'editorId' | 'questId' | 'stages' | 'requirement' | 'category' | 'internal'> & {
          source: string;
          stagesScanned?: boolean;
          available?: boolean;
        })
      | undefined,
    modQuest = false,
  ): string {
    if (!entry) {
      return `<aside class="quest-browser-selection quest-browser-selection--empty" aria-label="Selected quest">
      <span class="osf-eyebrow">SELECTED QUEST</span>
      <h3>Select a quest</h3>
      <span>Choose a quest from the compact list to see its information, commands, and recorded stages.</span>
    </aside>`;
    }

    const questActionsReady = host.isBackendReady() && entry.available !== false;
    const scannedStagesKnown = !modQuest || entry.stagesScanned === true;
    const progress = questProgressSnapshots.get(normalizedQuestId(entry.questId));
    const stages = entry.stages
      .map((stage) => {
        const command = `setstage ${entry.questId} ${stage}`;
        const isCurrent = progress?.currentStage === stage;
        const isDone = progress?.completedStages.has(stage) ?? false;
        const stateClass = isCurrent
          ? ' quest-stage-button--current'
          : isDone
            ? ' quest-stage-button--done'
            : progress
              ? ' quest-stage-button--unset'
              : '';
        const stateLabel = isCurrent ? 'CURRENT' : isDone ? 'DONE' : progress ? 'NOT SET' : 'STAGE';
        return `<button class="quest-stage-button${stateClass}" type="button" data-quest-command="${escapeHtml(command)}" data-quest-id="${escapeHtml(entry.questId)}" data-quest-title="${escapeHtml(entry.quest)}" data-quest-stage="${stage}"${questActionsReady ? '' : ' disabled'}>
      <span>${stateLabel}</span><strong>${stage}</strong>
    </button>`;
      })
      .join('');

    const requirement = entry.requirement ? `<span class="quest-browser-requirement">${escapeHtml(entry.requirement)}</span>` : '';
    const internal = entry.internal ? '<span class="quest-browser-internal">SUPPORT / INTERNAL QUEST</span>' : '';
    const variantLabel = questBrowserVariantLabel(entry);
    const variant = variantLabel ? `<span class="quest-browser-variant">${escapeHtml(variantLabel)}</span>` : '';
    const flags =
      requirement || internal || variant ? `<span class="quest-browser-selection-flags">${requirement}${internal}${variant}</span>` : '';

    return `
    <aside class="quest-browser-selection" aria-label="Selected quest">
      <div class="quest-browser-selection-scroll">
        <span class="osf-eyebrow">SELECTED QUEST</span>
        <h3>${escapeHtml(entry.quest)}</h3>
        ${flags}
        <dl class="quest-browser-metadata">
          <div><dt>Source</dt><dd>${escapeHtml(entry.source)}</dd></div>
          ${
            uiPreferences.advanced
              ? `<div><dt>Category</dt><dd>${escapeHtml(entry.category)}</dd></div>
            <div><dt>Editor ID</dt><dd><code>${escapeHtml(entry.editorId)}</code></dd></div>
            <div><dt>Form ID</dt><dd>${entry.available === false ? 'Required plugin is not active' : `<code>${escapeHtml(entry.questId)}</code>`}</dd></div>`
              : ''
          }
          <div><dt>Stages</dt><dd>${modQuest && !scannedStagesKnown ? 'Scan again to load stages' : entry.stages.length.toLocaleString()}</dd></div>
        </dl>
        <div class="quest-browser-actions">
          ${devFeedbackButton({ kind: 'Quest', name: entry.quest, id: entry.questId, source: entry.source, category: entry.category })}
          ${!modQuest && entry.available === false ? '<button class="osf-btn osf-btn--sm" type="button" data-refresh-quest-plugins>Refresh Quest Plugins</button>' : ''}
          ${host.isChoosingQuest() && entry.available !== false ? `<button class="osf-btn osf-btn--sm osf-btn--osf-accent" type="button" data-use-quest-id="${escapeHtml(entry.questId)}" data-use-quest-title="${escapeHtml(entry.quest)}">Use This Quest</button>` : ''}
          <button class="osf-btn osf-btn--sm" type="button" data-quest-inspect="${modQuest && !scannedStagesKnown ? 'stage' : 'history'}" data-quest-id="${escapeHtml(entry.questId)}" data-quest-title="${escapeHtml(entry.quest)}"${questActionsReady ? '' : ' disabled'}>Inspect Quest State</button>
          <button class="osf-btn osf-btn--sm osf-btn--ghost" type="button" data-copy-text="${escapeHtml(entry.questId)}"${entry.available === false ? ' disabled' : ''}>Copy Quest ID</button>
        </div>
        <div class="quest-browser-action-note"><strong>QUEST COMMANDS</strong><span>These commands change save-game state. Start may not add a visible mission until a stage is activated. Reset removes it from the log without restarting it. Make a manual save first.</span></div>
        <div class="quest-browser-state-actions">
          <button class="osf-btn osf-btn--sm" type="button" data-quest-action="start" data-quest-id="${escapeHtml(entry.questId)}" data-quest-title="${escapeHtml(entry.quest)}"${questActionsReady ? '' : ' disabled'}>Start Quest</button>
          <button class="osf-btn osf-btn--sm osf-btn--danger" type="button" data-quest-action="stop" data-quest-id="${escapeHtml(entry.questId)}" data-quest-title="${escapeHtml(entry.quest)}"${questActionsReady ? '' : ' disabled'}>Stop Quest</button>
          <button class="osf-btn osf-btn--sm osf-btn--danger" type="button" data-quest-action="complete" data-quest-id="${escapeHtml(entry.questId)}" data-quest-title="${escapeHtml(entry.quest)}"${questActionsReady ? '' : ' disabled'}>Complete Quest</button>
          <button class="osf-btn osf-btn--sm osf-btn--danger" type="button" data-quest-action="reset" data-quest-id="${escapeHtml(entry.questId)}" data-quest-title="${escapeHtml(entry.quest)}"${questActionsReady ? '' : ' disabled'}>Reset Quest</button>
        </div>
        ${
          modQuest
            ? `<div class="mod-quest-stage-controls">
            <label><span class="osf-eyebrow">SET QUEST STAGE</span><input class="osf-input" type="text" inputmode="numeric" pattern="[0-9]{1,5}" maxlength="5" aria-label="Quest stage number" placeholder="Known stage number" data-mod-quest-stage-input></label>
            <button class="osf-btn osf-btn--sm osf-btn--danger" type="button" data-mod-quest-set-stage data-quest-id="${escapeHtml(entry.questId)}" data-quest-title="${escapeHtml(entry.quest)}"${questActionsReady ? '' : ' disabled'}>Set Stage</button>
            <p>${scannedStagesKnown ? 'Choose a recorded stage below, or enter a known stage number.' : 'Stage data is unavailable. Scan Mods again, or enter a known stage from the mod author.'} Setting a stage can skip scripts, dialogue, rewards, or prerequisites. Save first.</p>
          </div>
          ${scannedStagesKnown ? `<div class="quest-browser-stage-label"><span class="osf-eyebrow">ALL RECORDED STAGES</span></div><div class="quest-stage-grid">${stages || '<div class="quest-browser-no-stages">No explicit stage indexes were found in this quest record.</div>'}</div>` : ''}`
            : `
          <div class="quest-browser-stage-label"><span class="osf-eyebrow">ALL RECORDED STAGES</span><span>Setting a stage can skip scripts, dialogue, rewards, or prerequisites. Save first.</span></div>
          <div class="quest-stage-grid">${stages || '<div class="quest-browser-no-stages">No explicit stage indexes were found in this quest record.</div>'}</div>`
        }
      </div>
    </aside>`;
  }

  function renderQuestBrowserResults(entries: QuestBrowserEntry[]): string {
    const selected = entries.find((entry) => questBrowserEntryKey(entry) === selectedQuestKey);
    return `<div class="quest-browser-workspace">
    <div class="quest-browser-list" role="listbox" aria-label="Quests">
    ${entries.map(renderQuestBrowserRow).join('')}
    </div>
    ${selectionHtml(selected)}
  </div>`;
  }

  function renderView(): void {
    const query = host.query();
    const matches = questBrowserEntries.filter(questBrowserMatches);
    const visibleStageCount = matches.reduce((total, entry) => total + entry.stages.length, 0);
    resultCount.textContent = query
      ? `${matches.length.toLocaleString()} matching quests / ${visibleStageCount.toLocaleString()} stages`
      : `${matches.length.toLocaleString()} quests / ${visibleStageCount.toLocaleString()} stages`;

    const selectionBanner = host.isChoosingQuest()
      ? `<section class="browser-selection-banner osf-card"><div><strong>CHOOSE A QUEST</strong><span>Select a quest below to fill the original command field. No quest command will run.</span></div><button class="osf-btn osf-btn--sm osf-btn--ghost" type="button" data-cancel-catalog-picker>Cancel Selection</button></section>`
      : '';

    if (matches.length === 0) {
      list.innerHTML = `<div class="quest-browser-panel${selectionBanner ? ' is-selecting' : ''}">${selectionBanner}<div class="empty-state"><p class="osf-eyebrow">NO QUESTS</p><h3>No matching quest</h3><p>Try a quest name, Editor ID, Form ID, source, or stage number.</p></div></div>`;
      return;
    }

    list.innerHTML = `<div class="quest-browser-panel${selectionBanner ? ' is-selecting' : ''}">${selectionBanner}${renderQuestBrowserResults(matches)}</div>`;
  }

  function selectQuest(key: string, focusRow = false): void {
    const entry = questBrowserEntries.find((candidate) => questBrowserEntryKey(candidate) === key);
    if (!entry) return;
    selectedQuestKey = key;
    list.querySelectorAll<HTMLElement>('[data-select-quest]').forEach((row) => {
      const selected = row.dataset.selectQuest === key;
      row.classList.toggle('is-selected', selected);
      row.setAttribute('aria-selected', String(selected));
    });
    const detail = list.querySelector<HTMLElement>('.quest-browser-selection');
    if (detail) detail.outerHTML = selectionHtml(entry);
    if (focusRow) list.querySelector<HTMLElement>(`[data-select-quest="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }

  async function readQuestValue(questId: string, operation: QuestReadOperation, stage?: number): Promise<number | boolean> {
    const reply = await host.request<QuestReadReply>('console.command-center.questRead', {
      questId,
      operation,
      ...(stage === undefined ? {} : { stage }),
    });
    if (!reply?.ok || reply.operation !== operation) throw new Error('Native backend did not return the requested quest-state value');
    return reply.value;
  }

  async function inspect(
    questIdValue: string,
    title: string,
    mode: 'stage' | 'history',
    definition?: CommandDefinition,
    preserveScrollTop?: number,
  ): Promise<void> {
    const questId = normalizedQuestId(questIdValue);
    const command = mode === 'history' ? `sqs ${questId}` : `getstage ${questId}`;
    const resultTitle = mode === 'history' ? `${title} — Stage History` : `${title} — Current Stage`;
    const execution: QuestExecution = {
      command,
      definition: definition ?? {
        id: `quest-browser-${mode}-${questId}`,
        title: resultTitle,
        category: 'Quests',
        description: 'Read quest state directly from Starfield.',
        command,
        testStatus: 'untested',
      },
      rememberRecent: definition !== undefined,
    };

    host.showResults(resultTitle, command, '', 'loading');
    host.setStatus(`Reading ${title} quest state...`, 'working');
    try {
      await ensureLoaded();
      const scannedQuest = host.findScannedQuest(questId);
      const entry =
        scannedQuest && Array.isArray(scannedQuest.questStages)
          ? { quest: scannedQuest.label, editorId: scannedQuest.editorId ?? 'Not provided', questId, stages: scannedQuest.questStages }
          : questBrowserEntries.find((candidate) => normalizedQuestId(candidate.questId) === questId);
      if (mode === 'history' && !entry) {
        throw new Error('Stage History needs recorded stages. Run Scan Mods again to load mod quest stages.');
      }

      if (entry && 'available' in entry && entry.available === false) throw new Error('The required quest plugin is not active.');
      const currentStage = Number(await readQuestValue(questId, 'currentStage'));
      const running = Boolean(await readQuestValue(questId, 'isRunning'));
      const completed = Boolean(await readQuestValue(questId, 'isCompleted'));
      const state = completed ? 'Completed' : running ? 'Running' : 'Stopped or not started';
      const heading = [
        `Quest: ${entry?.quest ?? title}`,
        `Editor ID: ${entry?.editorId ?? host.selectedRecordEditorId(questId) ?? 'Not in packaged catalog'}`,
        `Form ID: ${questId}`,
        `State: ${state}`,
        `Current/highest completed stage: ${currentStage}`,
      ];

      let output = heading.join('\n');
      if (mode === 'history' && entry) {
        const history: string[] = [];
        const completedStages = new Set<number>();
        for (let index = 0; index < entry.stages.length; index += 1) {
          const stage = entry.stages[index];
          const done = Boolean(await readQuestValue(questId, 'isStageDone', stage));
          if (done) completedStages.add(stage);
          history.push(`${done ? '(done)' : '(not set)'}\t${stage}`);
          if ((index + 1) % 10 === 0 || index + 1 === entry.stages.length) {
            host.setStatus(`Reading ${title}: ${index + 1} of ${entry.stages.length} recorded stages...`, 'working');
          }
        }
        questProgressSnapshots.set(questId, { currentStage, completedStages });
        output += `\n\nRecorded stages (${entry.stages.length}):\n${history.join('\n')}`;
      }

      host.showResults(resultTitle, command, output, 'ready');
      host.setStatus('Quest inspection complete. Results saved in Command Log.', 'success');
      if (definition) host.addRecent(definition.id);
      host.addActivity(execution, 'success', `Result: ${output}`);
      if (host.showsQuestState()) {
        host.render();
        if (host.isActive() && preserveScrollTop !== undefined) {
          const questList = list.querySelector<HTMLElement>('.quest-browser-list');
          if (questList) questList.scrollTop = preserveScrollTop;
        }
      }
    } catch (error) {
      const message = host.describe(error);
      host.showResults(resultTitle, command, message, 'error');
      host.setStatus(message, 'error');
      host.addActivity(execution, 'error', message);
    }
  }

  // Handles the quest buttons, in the Quest Browser and in a mod quest's ID panel.
  function handleClick(target: Element | null): boolean {
    if (target?.closest('[data-refresh-quest-plugins]')) {
      void refreshQuestAvailability();
      return true;
    }
    const questInspectButton = target?.closest<HTMLButtonElement>('[data-quest-inspect]');
    if (questInspectButton?.dataset.questInspect && questInspectButton.dataset.questId && questInspectButton.dataset.questTitle) {
      const mode = questInspectButton.dataset.questInspect === 'history' ? 'history' : 'stage';
      const inspectedQuestId = questInspectButton.dataset.questId;
      host.returnFocusTo(
        () =>
          [...list.querySelectorAll<HTMLButtonElement>('[data-quest-inspect]')].find(
            (button) => button.dataset.questId === inspectedQuestId,
          ) ?? null,
      );
      const questListScrollTop = list.querySelector<HTMLElement>('.quest-browser-list')?.scrollTop;
      void inspect(questInspectButton.dataset.questId, questInspectButton.dataset.questTitle, mode, undefined, questListScrollTop);
      return true;
    }

    const questActionButton = target?.closest<HTMLButtonElement>('[data-quest-action]');
    if (questActionButton?.dataset.questAction && questActionButton.dataset.questId && questActionButton.dataset.questTitle) {
      const actions = {
        start: {
          verb: 'startquest',
          label: 'Start',
          status: 'needs-adjustment' as const,
          description: 'Start the selected quest. Some quests need a stage before they appear in the quest log.',
          warning:
            'StartQuest can begin content before its prerequisites are ready. Some quests do not become visible until a stage is set. Make a manual save before continuing.',
        },
        stop: {
          verb: 'stopquest',
          label: 'Stop',
          status: 'verified' as const,
          description: 'Stop the selected quest without clearing its recorded stages.',
          warning: 'StopQuest can leave scripts, scenes, NPC state, and linked quests inconsistent. Make a manual save before continuing.',
        },
        complete: {
          verb: 'completequest',
          label: 'Complete',
          status: 'verified' as const,
          description: 'Request completion of the selected quest. Not every quest supports generic completion.',
          warning:
            'CompleteQuest can skip objectives, dialogue, scripts, scenes, and rewards, and some quests do not accept generic completion. Make a manual save before continuing.',
        },
        reset: {
          verb: 'resetquest',
          label: 'Reset',
          status: 'verified' as const,
          description: 'Clear recorded stages and remove the selected quest from the quest log. This does not restart it.',
          warning:
            'ResetQuest clears recorded stages and removes the quest from the log without restarting it. Existing NPC, scene, and world changes may remain. Use only on a backup save.',
        },
      };
      const action = actions[questActionButton.dataset.questAction as keyof typeof actions];
      if (!action) return true;
      const command = `${action.verb} ${questActionButton.dataset.questId}`;
      const definition: CommandDefinition = {
        id: `quest-browser-${questActionButton.dataset.questAction}-${questActionButton.dataset.questId}`,
        title: `${action.label} ${questActionButton.dataset.questTitle}`,
        category: 'Quests',
        description: action.description,
        command,
        warning: action.warning,
        risk: 'danger',
        testStatus: action.status,
        verifyInGame: true,
      };
      host.requestExecution({ command, definition, rememberRecent: false });
      return true;
    }

    const modStageButton = target?.closest<HTMLButtonElement>('[data-mod-quest-set-stage]');
    if (modStageButton?.dataset.questId && modStageButton.dataset.questTitle) {
      const input = modStageButton.closest('.mod-quest-stage-controls')?.querySelector<HTMLInputElement>('[data-mod-quest-stage-input]');
      const rawStage = input?.value.trim() ?? '';
      const stage = Number(rawStage);
      if (!/^\d{1,5}$/.test(rawStage) || !Number.isInteger(stage) || stage < 0 || stage > 65535) {
        host.setStatus('Enter a quest stage from 0 through 65535.', 'error');
        input?.focus();
        return true;
      }
      const command = `setstage ${modStageButton.dataset.questId} ${stage}`;
      const definition: CommandDefinition = {
        id: `mod-quest-stage-${modStageButton.dataset.questId}-${stage}`,
        title: `${modStageButton.dataset.questTitle} — Stage ${stage}`,
        category: 'Quests',
        description: 'Set the selected mod quest to a known stage.',
        command,
        warning:
          'SetStage can bypass dialogue, scripts, rewards, scenes, or prerequisites. A manually entered stage may not exist in this quest. Make a manual save and use a stage documented for this quest.',
        risk: 'danger',
        testStatus: 'untested',
        verifyInGame: true,
      };
      host.requestExecution({ command, definition, rememberRecent: false });
      return true;
    }

    const questButton = target?.closest<HTMLButtonElement>('[data-quest-command]');
    if (questButton?.dataset.questCommand && questButton.dataset.questTitle && questButton.dataset.questStage) {
      const questTitle = questButton.dataset.questTitle;
      const stage = Number(questButton.dataset.questStage);
      const command = questButton.dataset.questCommand;
      const definition: CommandDefinition = {
        id: `quest-browser-stage-${command.replace(/\s+/g, '-').toLowerCase()}`,
        title: `${questTitle} — Stage ${stage}`,
        category: 'Quests',
        description: `Set ${questTitle} directly to stage ${stage}.`,
        command,
        warning:
          'SetStage can bypass dialogue, scripts, rewards, scenes, or prerequisites. Make a manual save and use this only to skip past a quest step that is already stuck.',
        risk: 'danger',
        testStatus: 'untested',
        verifyInGame: true,
      };
      host.requestExecution({ command, definition, rememberRecent: false });
      return true;
    }
    return false;
  }

  return {
    render: renderView,
    sidebarHtml,
    selectionHtml,
    categoryTitle,
    selectCategory,
    selectQuest,
    handleClick,
    inspect,
    keepSelectionVisible,
    ensureLoaded,
    isLoaded: () => questBrowserLoaded,
    // The next visit reads the quest list again against the current load order.
    invalidate(): void {
      questBrowserLoaded = false;
    },
    reset(): void {
      questBrowserLoaded = false;
      questBrowserSource = 'Base Game';
      questBrowserCategory = QUEST_BROWSER_CATEGORY_ORDER[0];
      selectedQuestKey = null;
    },
    showAllQuests(): void {
      questBrowserSource = 'all';
      questBrowserCategory = 'all';
      selectedQuestKey = null;
    },
    findByFormId(questId: string): QuestBrowserEntry | undefined {
      return questBrowserEntries.find((entry) => entry.questId.toUpperCase() === questId);
    },
  };
}
