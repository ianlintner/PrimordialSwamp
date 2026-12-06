import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GameStateManager } from '@/managers/GameStateManager';
import { Sfx, SfxCue, resetSfxForTests, setAudioContextFactoryForTests } from '@/audio/Sfx';

const STORAGE_KEY = 'primordial_swamp_save_v1';

function resetGameState(saved?: unknown): void {
  (GameStateManager as any).instance = undefined;
  const store = localStorage as unknown as {
    getItem: ReturnType<typeof vi.fn>;
    setItem: ReturnType<typeof vi.fn>;
  };
  let current = saved === undefined ? null : JSON.stringify(saved);
  store.getItem.mockImplementation((key: string) => (key === STORAGE_KEY ? current : null));
  store.setItem.mockImplementation((key: string, value: string) => {
    if (key === STORAGE_KEY) current = value;
  });
}

class FakeParam {
  value = 0;
  setValueAtTime = vi.fn();
  linearRampToValueAtTime = vi.fn();
  exponentialRampToValueAtTime = vi.fn();
}

class FakeNode {
  gain = new FakeParam();
  frequency = new FakeParam();
  type = 'sine';
  connect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
  disconnect = vi.fn();
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  currentTime = 0;
  destination = new FakeNode();
  createGain = vi.fn(() => new FakeNode());
  createOscillator = vi.fn(() => new FakeNode());
  createBuffer = vi.fn(() => ({ getChannelData: () => new Float32Array(128) }));
  createBufferSource = vi.fn(() => new FakeNode());
  resume = vi.fn(async () => {
    this.state = 'running';
  });
  suspend = vi.fn(async () => {
    this.state = 'suspended';
  });
  close = vi.fn(async () => {
    this.state = 'closed';
  });

  constructor() {
    FakeAudioContext.instances.push(this);
  }
}

function installFakeContext(): void {
  FakeAudioContext.instances = [];
  setAudioContextFactoryForTests(() => new FakeAudioContext() as unknown as AudioContext);
  resetSfxForTests();
}

describe('Sfx audio engine', () => {
  beforeEach(() => {
    vi.useRealTimers();
    resetGameState();
    installFakeContext();
  });

  it('persists mute across a fresh GameStateManager load from the same localStorage', () => {
    const manager = GameStateManager.getInstance();
    expect(manager.isMuted()).toBe(false);
    manager.setMuted(true);
    (GameStateManager as any).instance = undefined;

    expect(GameStateManager.getInstance().isMuted()).toBe(true);
  });

  it('treats an old save without muted as unmuted', () => {
    resetGameState({ settings: { masterVolume: 0.4, musicVolume: 0.5, sfxVolume: 0.8 } });
    expect(GameStateManager.getInstance().isMuted()).toBe(false);
  });

  it('creates no context and plays nothing before a gesture', () => {
    Sfx.getInstance().play('playerHit');
    expect(FakeAudioContext.instances).toHaveLength(0);
    expect(Sfx.getInstance().getProbe().total).toBe(0);
  });

  it('ignores a gesture while muted and keeps the total at zero', () => {
    GameStateManager.getInstance().setMuted(true);
    Sfx.getInstance().unlock();
    Sfx.getInstance().play('playerHit');

    const contexts = FakeAudioContext.instances;
    expect(contexts).toHaveLength(1);
    expect(contexts[0].resume).not.toHaveBeenCalled();
    expect(Sfx.getInstance().getProbe().total).toBe(0);
  });

  it('counts only one playerHit within 40 ms', () => {
    const sfx = Sfx.getInstance();
    sfx.unlock();
    sfx.play('playerHit');
    sfx.play('playerHit');
    expect(sfx.getProbe().counts.playerHit).toBe(1);
    expect(sfx.getProbe().total).toBe(1);
  });

  it('applies master × sfx gain to the sfx bus after applySettings()', () => {
    const manager = GameStateManager.getInstance();
    manager.updateMasterVolume(0.5);
    manager.updateSfxVolume(0.8);
    manager.updateMusicVolume(0.25);

    const sfx = Sfx.getInstance();
    sfx.unlock();
    sfx.applySettings();
    sfx.play('uiClick');

    const context = FakeAudioContext.instances[0];
    const gains = context.createGain.mock.results.map((result) => result.value as FakeNode);
    expect(gains[1].gain.value).toBeCloseTo(0.4);
    expect(gains[2].gain.value).toBeCloseTo(0.125);
  });

  it('exposes the exact cue set in the probe counts', () => {
    const sfx = Sfx.getInstance();
    expect(Object.keys(sfx.getProbe().counts).sort()).toEqual(
      ([
        'playerHit',
        'enemyHit',
        'block',
        'ability',
        'victory',
        'defeat',
        'uiClick',
        'uiConfirm',
        'nodeSelect'
      ] as SfxCue[]).sort()
    );
  });

  it('resumes a suspended context on the gesture after unmuting', () => {
    const manager = GameStateManager.getInstance();
    manager.setMuted(true);
    const sfx = Sfx.getInstance();
    sfx.unlock();
    const context = FakeAudioContext.instances[0];
    expect(context.resume).not.toHaveBeenCalled();

    // Ticket 3's mute controls call setMuted; the next gesture calls unlock().
    sfx.setMuted(false);
    sfx.unlock();
    expect(context.resume).toHaveBeenCalledTimes(1);
    expect(context.state).toBe('running');
  });
});
