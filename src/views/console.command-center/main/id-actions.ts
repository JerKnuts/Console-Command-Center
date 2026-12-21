// What an ID Browser record can do, and the reviewed command that does it.
import { ammoReferenceNote } from './ammo-test-findings.ts';
import { armorReferenceNote } from './armor-test-findings.ts';
import type { CommandDefinition } from './commands';
import { devFeedbackIdReference, devFeedbackTestedClass } from './dev-feedback.ts';
import type { IdCatalogEntry } from './id-catalog';
import { reviewedReferenceNote, reviewedWasTested } from './reviewed-id-findings.ts';
import { uiPreferences } from './ui-preferences.ts';

// A local Dev Mode mark wins over the packaged review findings.
export function isReferenceOnly(entry: IdCatalogEntry): boolean {
  return (
    devFeedbackIdReference(entry) ??
    Boolean(entry.referenceOnly || reviewedReferenceNote(entry) || ammoReferenceNote(entry) || armorReferenceNote(entry))
  );
}

export function idTestedClass(entry: IdCatalogEntry): string {
  return devFeedbackTestedClass(
    {
      kind: 'ID',
      name: entry.label,
      id: entry.value,
      localId: entry.localFormId,
      source: entry.plugin ?? entry.source,
      referenceOnly: isReferenceOnly(entry),
    },
    reviewedWasTested(entry) || Boolean(ammoReferenceNote(entry) || armorReferenceNote(entry)),
  );
}

export function idBrowserAction(entry: IdCatalogEntry): 'additem' | 'addperk' | 'addspell' | 'spawn' | 'forceweather' | 'teleport' | null {
  if (entry.available === false) return null;
  const type = entry.type.toUpperCase();
  if (isReferenceOnly(entry)) {
    return type === 'CELL' && uiPreferences.advanced && (entry.editorId ?? entry.keywords?.[0]) ? 'teleport' : null;
  }
  if (entry.action) return entry.action;
  if (entry.category === 'Workshop / Outpost Objects' && ['FURN', 'STAT', 'MSTT', 'CONT'].includes(type)) return 'spawn';
  if (['WEAP', 'ARMO', 'AMMO', 'ALCH', 'MISC', 'BOOK'].includes(type)) return 'additem';
  if (type === 'PERK') return 'addperk';
  if (type === 'SPEL') return 'addspell';
  if (type === 'NPC_' || type === 'FURN') return 'spawn';
  if (type === 'WTHR') return 'forceweather';
  if (type === 'CELL' && (entry.editorId ?? entry.keywords?.[0])) return 'teleport';
  return null;
}

// The command to confirm for a record already resolved against the load order.
export function idQuickAction(entry: IdCatalogEntry, quantity = 1): { command: string; definition: CommandDefinition } | null {
  const action = idBrowserAction(entry);
  if (!action) return null;

  let command = '';
  let title = '';
  let description = '';
  let warning: string | undefined;
  let risk: 'caution' | 'danger' | undefined;

  if (action === 'additem') {
    command = `player.additem ${entry.value} ${quantity}`;
    title = `Add ${entry.label}`;
    description = `Add ${quantity.toLocaleString()} ${entry.label} to the player inventory.`;
    warning = `This adds ${quantity.toLocaleString()} item${quantity === 1 ? '' : 's'} directly to the player inventory.`;
    risk = 'caution';
  } else if (action === 'addperk') {
    command = `player.addperk ${entry.value}`;
    title = `Add ${entry.label}`;
    description = `Add the selected perk / skill record.`;
    warning = 'Adding progression records can bypass normal prerequisites or progression. Save first.';
    risk = 'caution';
  } else if (action === 'addspell') {
    command = `player.addspell ${entry.value}`;
    title = `Add ${entry.label}`;
    description = `Add the selected spell / power record.`;
    warning = 'Adding arbitrary spell or power records can create persistent progression or status changes. Save first.';
    risk = 'danger';
  } else if (action === 'forceweather') {
    command = `fw ${entry.value}`;
    title = `Change Weather to ${entry.label}`;
    description = `Immediately force the selected weather record.`;
    warning =
      'Weather records are location-dependent. The selected weather may look wrong or be overridden by the current location, climate, or scripts.';
    risk = 'caution';
  } else if (action === 'teleport') {
    const cellEditorId = entry.editorId ?? entry.keywords?.[0];
    if (!cellEditorId) return null;
    command = `coc ${cellEditorId}`;
    title = `Teleport to ${entry.label}`;
    description = `Teleport directly to the selected cell.`;
    warning =
      entry.referenceOnly || reviewedReferenceNote(entry)
        ? 'This is a reference-only or unverified cell offered for exploration. It may be empty, have no usable arrival point, or fail to teleport. Make a manual save first.'
        : 'An unsuitable cell can place you in test areas, unloaded spaces, or locations with broken progression context. Save first.';
    risk = 'danger';
  } else {
    command = `player.placeatme ${entry.value} 1`;
    title = `Spawn ${entry.label}`;
    description = `Spawn one instance of the selected base record.`;
    warning =
      entry.category === 'Workshop / Outpost Objects'
        ? 'Places one object at the player. Leave room for it and make a manual save first. This does not register it with an outpost, create a build-menu entry, or connect power and storage.'
        : entry.category === 'Vehicles'
          ? 'EXPERIMENTAL: PlaceAtMe can create a physical vehicle without registering ownership, deployment, storage, or normal ship linkage. It may be unusable or persist incorrectly. Test only outdoors on a disposable save.'
          : entry.type.toUpperCase() === 'GBFM'
            ? 'EXPERIMENTAL: PlaceAtMe can spawn a ship directly on the player or partly underground, leaving its boarding ramp inaccessible. Make a disposable save, enable no-clip if needed, and test only in a large open area.'
            : 'Spawning base records can create duplicate NPCs or objects and may destabilize scripted content. Use a disposable save.';
    risk = entry.category === 'Workshop / Outpost Objects' ? 'caution' : 'danger';
  }

  const definition: CommandDefinition = {
    id: `id-browser-${action}-${entry.value.toLowerCase()}`,
    title,
    category:
      action === 'addperk' || action === 'addspell'
        ? 'Skills'
        : action === 'spawn'
          ? 'Targets'
          : action === 'forceweather' || action === 'teleport'
            ? 'World'
            : 'Inventory',
    description,
    command,
    warning,
    risk,
    closeBeforeExecute: action === 'teleport',
    verifyInGame: action === 'teleport',
    testStatus:
      action === 'forceweather' || (action === 'teleport' && !entry.referenceOnly && !reviewedReferenceNote(entry))
        ? 'verified'
        : 'untested',
  };
  return { command, definition };
}
