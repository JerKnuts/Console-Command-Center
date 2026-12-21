import { activityItemIsTeleport, readActivityItem, resolveActivityItem, type ActivityItem } from './activity-items.ts';
import { escapeHtml } from './html.ts';
import type { IdCatalogEntry, PluginLoadOrderReply } from './id-catalog';

const STORAGE_ACTIVITY = 'consoleCommandCenter.activity';
const MAX_ACTIVITY = 100;

type ActivityEntry = {
  id: string;
  timestamp: number;
  command: string;
  label: string;
  category: string;
  outcome: 'success' | 'error';
  message: string;
  item?: ActivityItem;
};

export type LoggedExecution = {
  command: string;
  definition?: { title: string; category: string };
  item?: ActivityItem;
};

export type CommandLogHost = {
  panel: HTMLElement;
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  isActive(): boolean;
  loadCatalog(): Promise<void>;
  catalog(): IdCatalogEntry[];
  readLoadOrder(): Promise<PluginLoadOrderReply | null>;
  canTeleport(entry: IdCatalogEntry): boolean;
  teleport(entry: IdCatalogEntry): Promise<void>;
  showItem(entry: IdCatalogEntry): void;
  showLog(): void;
  render(): void;
  setStatus(message: string, tone: 'normal' | 'working' | 'success' | 'error'): void;
  showResults(title: string, command: string, output: string, state: 'ready' | 'error'): void;
};

function formatActivityTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleString();
  } catch {
    return String(timestamp);
  }
}

export function createCommandLog(host: CommandLogHost) {
  const { panel, storage } = host;
  let activityLog = readActivityLog();
  // Set while a logged item is open in a browser, so Back can return to it.
  let openedFrom: { logId: string; entry: IdCatalogEntry; scrollTop: number } | null = null;
  let openToken = 0;

  function readActivityLog(): ActivityEntry[] {
    try {
      const parsed = JSON.parse(storage.getItem(STORAGE_ACTIVITY) ?? '[]');
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((entry): entry is ActivityEntry => {
          if (!entry || typeof entry !== 'object') return false;
          const value = entry as Partial<ActivityEntry>;
          return (
            typeof value.id === 'string' &&
            typeof value.timestamp === 'number' &&
            typeof value.command === 'string' &&
            typeof value.label === 'string' &&
            typeof value.category === 'string' &&
            (value.outcome === 'success' || value.outcome === 'error') &&
            typeof value.message === 'string'
          );
        })
        .slice(0, MAX_ACTIVITY)
        .map((entry) => ({ ...entry, item: readActivityItem(entry.item) }));
    } catch {
      return [];
    }
  }

  function writeActivityLog(): void {
    try {
      storage.setItem(STORAGE_ACTIVITY, JSON.stringify(activityLog));
    } catch {
      // Logging is helpful, but command execution should still work if the
      // in-game webview cannot persist local storage.
    }
  }

  function add(label: string, category: string, command: string, outcome: 'success' | 'error', message: string, item?: ActivityItem): void {
    const entry: ActivityEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: Date.now(),
      command: command.trim(),
      label,
      category,
      outcome,
      message,
      item: readActivityItem(item),
    };
    activityLog = [entry, ...activityLog].slice(0, MAX_ACTIVITY);
    // Large inventory snapshots should not exhaust the webview's storage quota.
    let retainedCharacters = activityLog.reduce((total, item) => total + item.message.length, 0);
    while (retainedCharacters > 1_000_000 && activityLog.length > 1) {
      retainedCharacters -= activityLog.pop()!.message.length;
    }
    writeActivityLog();
    if (host.isActive()) host.render();
  }

  function record(execution: LoggedExecution, outcome: 'success' | 'error', message: string): void {
    add(
      execution.definition?.title ?? 'Batch Commander',
      execution.definition?.category ?? 'Custom',
      execution.command,
      outcome,
      message,
      execution.item,
    );
  }

  function renderPanel(): void {
    const entries = activityLog
      .map(
        (entry) => `
    <article class="activity-entry activity-entry--${entry.outcome}" data-activity-id="${escapeHtml(entry.id)}" tabindex="0">
      <div class="activity-entry-head">
        <div>
          <span class="activity-outcome">${entry.outcome === 'success' ? (entry.message.startsWith('Command sent:') ? 'SENT' : 'SUCCESS') : 'ERROR'}</span>
          <strong>${escapeHtml(entry.label)}</strong>
          <span class="activity-category">${escapeHtml(entry.category)}</span>
        </div>
        <time datetime="${new Date(entry.timestamp).toISOString()}">${escapeHtml(formatActivityTime(entry.timestamp))}</time>
      </div>
      <code class="activity-command">${escapeHtml(entry.command)}</code>
      ${entry.item ? `<button class="osf-btn osf-btn--sm" type="button" data-open-activity-item="${escapeHtml(entry.id)}" aria-label="${activityItemIsTeleport(entry.item) ? 'Teleport to' : 'Open item'}: ${escapeHtml(entry.item.label)}">${activityItemIsTeleport(entry.item) ? 'Teleport Here' : 'Open Item'}</button>` : ''}
      ${
        entry.message.startsWith('Result:') || entry.outcome === 'error'
          ? `<button class="osf-btn osf-btn--sm" type="button" data-show-result="${escapeHtml(entry.id)}">Open Results</button><p>${entry.outcome === 'error' ? 'Error details saved' : `${(entry.message.length - 'Result:'.length).toLocaleString()} characters saved`}</p>`
          : entry.message !== `Executed: ${entry.command}`
            ? `<p>${escapeHtml(entry.message)}</p>`
            : ''
      }
    </article>
  `,
      )
      .join('');

    panel.innerHTML = `
    <section class="activity-panel">
      <div class="activity-toolbar">
        <div>
          <p class="osf-eyebrow">COMMAND HISTORY</p>
          <p>Executed commands, captured inspection results, and Mod Browser scans.</p>
        </div>
        <button class="osf-btn osf-btn--sm osf-btn--ghost" id="clear-activity" type="button" ${activityLog.length === 0 ? 'disabled' : ''}>Clear Log</button>
      </div>

      <div class="activity-list">
        ${entries || '<div class="empty-state activity-empty" tabindex="0"><p class="osf-eyebrow">NO COMMANDS LOGGED</p><h3>No commands logged yet</h3><p>Commands you execute will appear here, including raw custom commands and errors.</p></div>'}
      </div>
    </section>
  `;

    panel.querySelectorAll<HTMLButtonElement>('[data-open-activity-item]').forEach((button) => {
      button.addEventListener('click', () => {
        if (button.dataset.openActivityItem) void openItem(button.dataset.openActivityItem);
      });
    });
    panel.querySelectorAll<HTMLButtonElement>('[data-show-result]').forEach((button) => {
      button.addEventListener('click', () => {
        const entry = activityLog.find((candidate) => candidate.id === button.dataset.showResult);
        if (entry)
          host.showResults(
            entry.label,
            entry.command,
            entry.message.startsWith('Result:') ? entry.message.slice('Result:'.length).trim() : entry.message,
            entry.outcome === 'error' ? 'error' : 'ready',
          );
      });
    });
    panel.querySelector<HTMLButtonElement>('#clear-activity')?.addEventListener('click', () => {
      activityLog = [];
      writeActivityLog();
      host.setStatus('Command log cleared.', 'normal');
      host.render();
    });
  }

  async function openItem(logId: string): Promise<void> {
    const logged = activityLog.find((entry) => entry.id === logId);
    if (!logged?.item || !host.isActive()) return;
    const token = ++openToken;
    const scrollTop = panel.querySelector<HTMLElement>('.activity-list')?.scrollTop ?? 0;
    host.setStatus(activityItemIsTeleport(logged.item) ? 'Preparing teleport…' : 'Opening item details…', 'working');
    await host.loadCatalog();
    let loadOrder: PluginLoadOrderReply | null = null;
    try {
      loadOrder = await host.readLoadOrder();
    } catch {
      /* Saved details remain readable; unavailable owners have no ID actions. */
    }
    if (token !== openToken || !host.isActive() || !activityLog.some((entry) => entry.id === logId)) return;
    const entry = resolveActivityItem(logged.item, host.catalog(), loadOrder);
    if (activityItemIsTeleport(logged.item)) {
      if (!host.canTeleport(entry)) {
        host.setStatus('This destination is unavailable or no longer permits teleporting.', 'error');
        return;
      }
      await host.teleport(entry);
      return;
    }
    openedFrom = { logId, entry, scrollTop };
    host.showItem(entry);
    const selected = panel.querySelector<HTMLElement>('#id-browser-results .is-selected');
    selected?.scrollIntoView({ block: 'nearest' });
    (selected ?? panel.querySelector<HTMLElement>('[data-back-to-command-log]'))?.focus({ preventScroll: true });
    host.setStatus(
      entry.available === false
        ? 'Saved item details opened. Its plugin could not be resolved; ID actions are disabled.'
        : `Opened ${entry.label} from Command Log.`,
      entry.available === false ? 'normal' : 'success',
    );
  }

  function returnFromItem(): void {
    const context = openedFrom;
    openedFrom = null;
    ++openToken;
    host.showLog();
    const list = panel.querySelector<HTMLElement>('.activity-list');
    if (list && context) list.scrollTop = context.scrollTop;
    panel.querySelector<HTMLElement>(`[data-open-activity-item="${CSS.escape(context?.logId ?? '')}"]`)?.focus({ preventScroll: true });
  }

  return {
    add,
    record,
    render: renderPanel,
    openItem,
    returnFromItem,
    count: () => activityLog.length,
    entries: (): readonly ActivityEntry[] => activityLog,
    openedItem: (): IdCatalogEntry | null => openedFrom?.entry ?? null,
  };
}
