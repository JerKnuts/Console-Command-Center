// Keeps a file copy of the page's saved settings. The page works from browser
// storage as before; this watches for changes, sends a copy to the plugin, and
// can fill in anything that went missing (for example after OSF UI clears its
// browser data).

type Request = (route: string, payload: Record<string, unknown>) => Promise<unknown>;

const PREFIXES = ['ccc.', 'consoleCommandCenter.'];
// Command history is large and expendable.
const EXCLUDED = new Set(['consoleCommandCenter.activity']);
const MAX_VALUE = 200 * 1024;
const MAX_TOTAL = 512 * 1024;
const MAX_KEYS = 64;
const ROUTE_SAVE = 'console.command-center.userDataSave';
const ROUTE_LOAD = 'console.command-center.userDataLoad';

export function isMirroredKey(key: string): boolean {
  return PREFIXES.some((prefix) => key.startsWith(prefix)) && !EXCLUDED.has(key) && /^[A-Za-z0-9._-]{1,80}$/.test(key);
}

/** What would be sent now: our keys, within the size limits the plugin enforces. */
export function collectMirrorItems(storage: Pick<Storage, 'length' | 'key' | 'getItem'>): Record<string, string> {
  const items: Record<string, string> = {};
  let total = 0;
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && isMirroredKey(key)) keys.push(key);
  }
  for (const key of keys.sort()) {
    const value = storage.getItem(key);
    if (value === null || value.length > MAX_VALUE) continue;
    if (Object.keys(items).length >= MAX_KEYS || total + value.length + key.length > MAX_TOTAL) continue;
    items[key] = value;
    total += value.length + key.length;
  }
  return items;
}

export type UserDataMirrorOptions = {
  storage: Storage;
  storagePrototype: Storage;
  request: Request;
  delayMs?: number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
};

export function createUserDataMirror(options: UserDataMirrorOptions) {
  const { storage, storagePrototype, request } = options;
  const delay = options.delayMs ?? 1500;
  const setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
  const clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const originalSet = storagePrototype.setItem;
  const originalRemove = storagePrototype.removeItem;
  let timer: unknown = null;
  let lastSent = '';
  let enabled = false;
  let installed = false;

  const save = async (): Promise<boolean> => {
    timer = null;
    if (!enabled) return false;
    const items = collectMirrorItems(storage);
    const text = JSON.stringify(items);
    if (text === lastSent) return false;
    try {
      await request(ROUTE_SAVE, { items });
      lastSent = text;
      return true;
    } catch {
      return false; // The next change tries again; nothing is lost locally.
    }
  };
  const schedule = () => {
    if (!enabled || timer !== null) return;
    timer = setTimer(() => void save(), delay);
  };

  return {
    /** Start watching for changes made through localStorage. Safe to call once. */
    install(): void {
      if (installed) return;
      installed = true;
      storagePrototype.setItem = function (this: Storage, key: string, value: string) {
        originalSet.call(this, key, value);
        if (this === storage && isMirroredKey(String(key))) schedule();
      };
      storagePrototype.removeItem = function (this: Storage, key: string) {
        originalRemove.call(this, key);
        if (this === storage && isMirroredKey(String(key))) schedule();
      };
    },
    /** Stop watching and put the storage methods back (used by tests). */
    uninstall(): void {
      if (!installed) return;
      storagePrototype.setItem = originalSet;
      storagePrototype.removeItem = originalRemove;
      if (timer !== null) clearTimer(timer);
      timer = null;
      installed = false;
    },
    /**
     * Fill in saved settings that browser storage no longer has. Never overwrites
     * anything already there. Returns how many were restored.
     */
    async restore(): Promise<number> {
      let reply: { ok?: boolean; items?: Record<string, unknown> };
      try {
        reply = (await request(ROUTE_LOAD, {})) as typeof reply;
      } catch {
        return 0;
      }
      if (!reply?.ok || !reply.items || typeof reply.items !== 'object') return 0;
      let restored = 0;
      for (const [key, value] of Object.entries(reply.items)) {
        if (typeof value !== 'string' || !isMirroredKey(key) || value.length > MAX_VALUE) continue;
        if (storage.getItem(key) !== null) continue;
        originalSet.call(storage, key, value);
        restored++;
      }
      return restored;
    },
    /** Begin sending changes and send what is there now. Call after restore(). */
    async enable(): Promise<void> {
      enabled = true;
      await save();
    },
    /** Send any pending change immediately (for example when the view hides). */
    async flush(): Promise<void> {
      if (timer !== null) clearTimer(timer);
      await save();
    },
  };
}
