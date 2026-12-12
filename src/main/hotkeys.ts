import { globalShortcut } from 'electron';
import type { PlayerCommand } from '../shared/types';

export const HOTKEYS: [accelerator: string, command: PlayerCommand][] = [
  ['Control+Alt+P', 'toggle'],
  ['Control+Alt+Right', 'next'],
  ['Control+Alt+Left', 'prev'],
  ['Control+Alt+Up', 'volumeUp'],
  ['Control+Alt+Down', 'volumeDown'],
  ['Control+Alt+L', 'like'],
];

export function setHotkeys(enabled: boolean, run: (command: PlayerCommand) => void): string[] {
  for (const [accelerator] of HOTKEYS) globalShortcut.unregister(accelerator);
  if (!enabled) return [];
  return HOTKEYS
    .filter(([accelerator, command]) => !globalShortcut.register(accelerator, () => run(command)))
    .map(([accelerator]) => accelerator);
}
