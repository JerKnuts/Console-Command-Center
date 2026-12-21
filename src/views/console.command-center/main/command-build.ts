import type { CommandDefinition } from './commands';

/** What the page currently holds for one command input, or null when that input is not on screen. */
export type InputReading = { value: string; valid: boolean } | null;
export type InputReader = (inputKey: string) => InputReading;
export type CommandActionChoice = 'primary' | 'secondary';

/** Fills `{key}` placeholders from the inputs and tidies spacing. Optional empty inputs vanish; required ones stay visible. */
export function fillCommandTemplate(command: CommandDefinition, template: string, read: InputReader): string {
  let output = template;
  for (const input of command.inputs ?? []) {
    const reading = read(input.key);
    const fallback = input.defaultValue === undefined ? '' : String(input.defaultValue);
    const value = reading ? reading.value.trim() : fallback;
    output = output.replaceAll(`{${input.key}}`, value || (input.optional ? '' : `{${input.key}}`));
  }
  return output.replace(/\s+/g, ' ').trim();
}

/** The first problem with the inputs, in the words shown to the player, or null when they are fine. */
export function validateCommandInputs(command: CommandDefinition, read: InputReader): string | null {
  for (const input of command.inputs ?? []) {
    const reading = read(input.key);
    if (!reading) continue;
    if (!reading.value.trim()) {
      if (input.optional) continue;
      return `${input.label} is required.`;
    }
    if (input.type === 'number') {
      const numericValue = Number(reading.value);
      if (!Number.isFinite(numericValue)) return `${input.label} must be a number.`;
      if (input.min !== undefined && numericValue < input.min) return `${input.label} must be at least ${input.min}.`;
      if (input.max !== undefined && numericValue > input.max) return `${input.label} must be no more than ${input.max}.`;
      if (input.step !== undefined && input.step > 0) {
        const base = input.min ?? 0;
        const steps = (numericValue - base) / input.step;
        if (Math.abs(steps - Math.round(steps)) > 1e-8) return `${input.label} must use increments of ${input.step}.`;
      }
    }
    if (!reading.valid) return `${input.label} is not valid${input.hint ? ` (${input.hint})` : ''}.`;
  }
  return null;
}

export function commandActionTemplateFor(command: CommandDefinition, action: CommandActionChoice): string {
  return action === 'secondary' && command.secondaryAction ? command.secondaryAction.command : command.command;
}

/** The card as it should behave for the chosen action (title, warning and risk follow the action). */
export function commandActionDefinitionFor(command: CommandDefinition, action: CommandActionChoice): CommandDefinition {
  if (action !== 'secondary' || !command.secondaryAction) return command;
  return {
    ...command,
    title: command.secondaryAction.title,
    command: command.secondaryAction.command,
    warning: command.secondaryAction.warning,
    risk: command.secondaryAction.risk,
    secondaryAction: undefined,
  };
}
