import type { PortraitAction } from '../ui/portraitPanel';
import { GameStateManager } from '../managers/GameStateManager';
import { Sfx } from '../audio/Sfx';

/**
 * The canvas mute pill is suppressed in compact landscape, so the HTML deck
 * must carry the same toggle. Both paths write through Sfx/GameStateManager,
 * never a local flag, so the M key, Settings and the deck cannot disagree.
 */
export function portraitSoundAction(): PortraitAction {
  const muted = GameStateManager.getInstance().isMuted();
  return {
    id: 'sound',
    label: muted ? 'SOUND: OFF — TAP TO UNMUTE' : 'SOUND: ON — TAP TO MUTE',
    enabled: true,
    activate: () => {
      Sfx.getInstance().setMuted(!GameStateManager.getInstance().isMuted());
      Sfx.getInstance().play('uiClick');
    }
  };
}
