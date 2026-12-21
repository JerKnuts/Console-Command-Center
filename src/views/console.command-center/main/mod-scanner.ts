// The manual Scan Mods action: its progress overlay, cancelling, and the
// Command Log summary. The scanned catalogs themselves belong to the caller.
import { normalizeModCatalogs, type ModCatalogReply, type ModCatalogSummary } from './mod-catalog.ts';
import type { JsonValue } from '../../../osfui';

export type ModScannerHost = {
  overlay: HTMLElement;
  detail: HTMLElement;
  count: HTMLElement;
  elapsed: HTMLElement;
  cancelButton: HTMLButtonElement;
  isBackendReady(): boolean;
  request<T extends JsonValue>(route: string, payload: JsonValue, options: { timeoutMs: number }): Promise<T>;
  knownCatalogCount(): number;
  replaceCatalogs(catalogs: ModCatalogSummary[]): void;
  addActivitySummary(label: string, category: string, command: string, outcome: 'success' | 'error', message: string): void;
  setStatus(message: string, tone: 'normal' | 'success' | 'error'): void;
  describe(error: unknown): string;
  renderNavigation(): void;
  render(): void;
};

function paintModCatalogSummaryScan(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

export function createModScanner(host: ModScannerHost) {
  const { overlay, detail, count, elapsed, cancelButton } = host;
  let modCatalogScanAllRunning = false;
  let modCatalogScanAllComplete = false;
  let modCatalogScanCancelRequested = false;
  let modCatalogSummaryScanStartedAt = 0;
  let modCatalogSummaryTimer: number | null = null;
  let modCatalogScanReturnFocus: HTMLElement | null = null;

  function updateModCatalogSummaryTimer(): void {
    if (!modCatalogSummaryScanStartedAt) return;
    const elapsedSeconds = (performance.now() - modCatalogSummaryScanStartedAt) / 1000;
    elapsed.textContent = `Elapsed ${elapsedSeconds.toFixed(1)}s`;
  }

  function beginModCatalogSummaryScan(): void {
    modCatalogSummaryScanStartedAt = performance.now();
    modCatalogScanReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    detail.textContent = 'Reading the active load order and plugin headers.';
    const known = host.knownCatalogCount();
    count.textContent = known > 0 ? `Checking ${known.toLocaleString()} known plugins…` : 'Discovering plugins…';
    updateModCatalogSummaryTimer();
    cancelButton.disabled = false;
    cancelButton.textContent = 'Cancel Scan';
    overlay.hidden = false;
    if (modCatalogSummaryTimer !== null) window.clearInterval(modCatalogSummaryTimer);
    modCatalogSummaryTimer = window.setInterval(updateModCatalogSummaryTimer, 100);
    requestAnimationFrame(() => cancelButton.focus({ preventScroll: true }));
  }

  function setModCatalogSummaryProgress(message: string, progress: string): void {
    detail.textContent = message;
    count.textContent = progress;
    updateModCatalogSummaryTimer();
  }

  function finishModCatalogSummaryScan(): void {
    if (modCatalogSummaryTimer !== null) window.clearInterval(modCatalogSummaryTimer);
    modCatalogSummaryTimer = null;
    modCatalogSummaryScanStartedAt = 0;
    overlay.hidden = true;
    const returnFocus = modCatalogScanReturnFocus;
    modCatalogScanReturnFocus = null;
    if (returnFocus?.isConnected) requestAnimationFrame(() => returnFocus.focus({ preventScroll: true }));
  }

  function cancelModCatalogScan(): void {
    if (!modCatalogScanAllRunning || modCatalogScanCancelRequested) return;
    modCatalogScanCancelRequested = true;
    cancelButton.disabled = true;
    cancelButton.textContent = 'Cancelling…';
    finishModCatalogSummaryScan();
    host.setStatus('Cancelling the Mod Browser scan after the current plugin reply. The existing catalog will be kept.', 'normal');
  }

  async function requestModCatalogRecords(
    catalog: ModCatalogSummary,
    index: number,
    total: number,
    action: string,
    showProgress = true,
    idsFound = 0,
  ): Promise<ModCatalogSummary | null> {
    if (showProgress) {
      setModCatalogSummaryProgress(
        `${action} ${catalog.name}.`,
        `Mod ${(index + 1).toLocaleString()} / ${total.toLocaleString()} · ${idsFound.toLocaleString()} IDs found`,
      );
      await paintModCatalogSummaryScan();
    }
    try {
      const reply = await host.request<ModCatalogReply>(
        'console.command-center.modCatalogRecords',
        { plugin: catalog.plugin },
        { timeoutMs: 0 },
      );
      if (!reply.ok || reply.error) throw new Error(reply.error || 'The mod returned an invalid catalog reply.');
      return normalizeModCatalogs(reply)[0] ?? null;
    } catch {
      return null;
    }
  }

  async function scanModCatalogs(): Promise<void> {
    if (modCatalogScanAllRunning || !host.isBackendReady()) return;
    const scanStartedAt = performance.now();
    const previousScanComplete = modCatalogScanAllComplete;
    modCatalogScanAllRunning = true;
    modCatalogScanAllComplete = false;
    modCatalogScanCancelRequested = false;
    beginModCatalogSummaryScan();
    setModCatalogSummaryProgress(
      'Scanning active mods and collecting all supported IDs.',
      'This may take a while with a large load order.',
    );
    host.renderNavigation();
    await paintModCatalogSummaryScan();
    try {
      const reply = await host.request<ModCatalogReply>('console.command-center.modCatalogs', {}, { timeoutMs: 0 });
      if (modCatalogScanCancelRequested) throw new Error('Scan cancelled by the user.');
      if (!reply.ok || reply.error) throw new Error(reply.error || 'The mod scan reply was not valid.');
      const discoveredCatalogs = normalizeModCatalogs(reply);
      if (discoveredCatalogs.length === 0 && (reply.loadOrderEntries ?? reply.scannedPlugins ?? 0) > 0) {
        throw new Error('The scan found a load order but returned no usable mod plugins. The existing catalog was kept.');
      }
      const scannedCatalogs: ModCatalogSummary[] = [];
      let scannedIdTotal = 0;
      let failed = 0;
      for (let index = 0; index < discoveredCatalogs.length; ++index) {
        if (modCatalogScanCancelRequested) throw new Error('Scan cancelled by the user.');
        const loaded = await requestModCatalogRecords(
          discoveredCatalogs[index],
          index,
          discoveredCatalogs.length,
          'Scanning IDs from',
          true,
          scannedIdTotal,
        );
        if (modCatalogScanCancelRequested) throw new Error('Scan cancelled by the user.');
        if (loaded) {
          scannedCatalogs.push(loaded);
          scannedIdTotal += loaded.entries.length;
        } else ++failed;
      }
      if (discoveredCatalogs.length > 0 && scannedCatalogs.length === 0) {
        throw new Error('No mod catalog replies could be loaded. The existing catalog was kept.');
      }
      setModCatalogSummaryProgress(
        'Finishing the Mod Browser catalog.',
        `Mod ${discoveredCatalogs.length.toLocaleString()} / ${discoveredCatalogs.length.toLocaleString()} · ${scannedIdTotal.toLocaleString()} IDs found`,
      );
      await paintModCatalogSummaryScan();
      if (modCatalogScanCancelRequested) throw new Error('Scan cancelled by the user.');
      scannedCatalogs.sort((left, right) => right.entries.length - left.entries.length || left.name.localeCompare(right.name));
      host.replaceCatalogs(scannedCatalogs);
      modCatalogScanAllComplete = true;
      const total = scannedCatalogs.reduce((sum, catalog) => sum + catalog.entries.length, 0);
      const empty = scannedCatalogs.filter((catalog) => catalog.entries.length === 0).length;
      const elapsedMs = performance.now() - scanStartedAt;
      const details = [
        'Mod Browser scan completed.',
        `Active load-order entries: ${(reply.loadOrderEntries ?? discoveredCatalogs.length).toLocaleString()}`,
        `Mod plugins discovered: ${discoveredCatalogs.length.toLocaleString()}`,
        `Mod catalogs loaded: ${scannedCatalogs.length.toLocaleString()}`,
        `Supported IDs found: ${total.toLocaleString()}`,
        `Mods with no supported IDs: ${empty.toLocaleString()}`,
        `Mods that could not be read: ${failed.toLocaleString()}`,
        `Plugin files opened: ${(reply.pluginFilesOpened ?? discoveredCatalogs.length).toLocaleString()}`,
        `Plugin files missing: ${(reply.pluginFilesMissing ?? 0).toLocaleString()}`,
        `Elapsed: ${(elapsedMs / 1000).toFixed(1)} seconds`,
      ].join('\n');
      host.addActivitySummary('Mod Browser Scan', 'Mod Browser', 'Scan Mods', 'success', `Result: ${details}`);
      host.setStatus(
        `Scanned ${discoveredCatalogs.length.toLocaleString()} mods and loaded ${total.toLocaleString()} IDs for this session. ${empty.toLocaleString()} mods with no supported IDs are hidden${failed ? `; ${failed.toLocaleString()} mods could not be read` : ''}.`,
        failed ? 'normal' : 'success',
      );
    } catch (error) {
      const elapsedSeconds = ((performance.now() - scanStartedAt) / 1000).toFixed(1);
      if (modCatalogScanCancelRequested) {
        modCatalogScanAllComplete = previousScanComplete;
        const message = `Mod Browser scan cancelled by the user. The existing catalog was kept.\nElapsed: ${elapsedSeconds} seconds`;
        host.addActivitySummary('Mod Browser Scan', 'Mod Browser', 'Scan Mods', 'success', `Result: ${message}`);
        host.setStatus('Mod Browser scan cancelled. The existing catalog was kept.', 'normal');
      } else {
        const message = `Mods could not be scanned: ${host.describe(error)}`;
        host.addActivitySummary('Mod Browser Scan', 'Mod Browser', 'Scan Mods', 'error', `${message}\nElapsed: ${elapsedSeconds} seconds`);
        host.setStatus(message, 'error');
      }
    } finally {
      finishModCatalogSummaryScan();
      modCatalogScanAllRunning = false;
      modCatalogScanCancelRequested = false;
      host.render();
    }
  }

  return {
    scan: scanModCatalogs,
    cancel: cancelModCatalogScan,
    isRunning: () => modCatalogScanAllRunning,
    // True once a full scan has finished, so empty mods can be hidden.
    isComplete: () => modCatalogScanAllComplete,
  };
}
