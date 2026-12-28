import type { PortraitAction } from '../ui/portraitPanel';
import { GameStateManager } from '../managers/GameStateManager';
import { Sfx } from '../audio/Sfx';

/** True when the persisted setting is muted (single source of truth). */
export function isGameMuted(): boolean {
  return GameStateManager.getInstance().isMuted();
}

/**
 * The canvas mute pill is suppressed in compact landscape, so the HTML deck
 * must carry the same toggle. Both paths write through Sfx/GameStateManager,
 * never a local flag, so the M key, Settings and the deck cannot disagree.
 *
 * The label is a getter: the panel reads it on every render, so re-rendering
 * after a tap (or after the M key) always shows the persisted state rather
 * than the one captured when the binding was built.
 */
export function portraitSoundAction(): PortraitAction & { label: string } {
  return {
    id: 'sound',
    get label() {
      return isGameMuted()
        ? 'SOUND: OFF — TAP TO UNMUTE'
        : 'SOUND: ON — TAP TO MUTE';
    },
    enabled: true,
    activate: () => {
      Sfx.getInstance().setMuted(!GameStateManager.getInstance().isMuted());
      Sfx.getInstance().play('uiClick');
    }
  };
}
