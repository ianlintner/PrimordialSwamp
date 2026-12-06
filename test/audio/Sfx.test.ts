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
  static initialState: 'suspended' | 'running' = 'suspended';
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
    this.state = FakeAudioContext.initialState;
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
    FakeAudioContext.initialState = 'suspended';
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

  it('applies master once at the master node and sfx/music at their buses after applySettings()', () => {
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
    // Effective sfx output = master (0.5) × sfx (0.8) = 0.4, not master² × sfx.
    expect(gains[0].gain.value).toBeCloseTo(0.5);
    expect(gains[1].gain.value).toBeCloseTo(0.8);
    expect(gains[2].gain.value).toBeCloseTo(0.25);
  });

  it('does not rate-limit enemyHit against a recent playerHit', () => {
    const sfx = Sfx.getInstance();
    sfx.unlock();
    sfx.play('playerHit');
    sfx.play('enemyHit');
    expect(sfx.getProbe().counts.playerHit).toBe(1);
    expect(sfx.getProbe().counts.enemyHit).toBe(1);
  });

  it('does not consume the hit rate-limit window when the voice cap rejects a cue', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const sfx = Sfx.getInstance();
    sfx.unlock();
    // Play 8 non-hit cues so the voice cap is saturated.
    for (let i = 0; i < 8; i++) sfx.play('uiClick');
    sfx.play('playerHit');
    expect(sfx.getProbe().counts.playerHit).toBe(0);
    // Free one voice; the rejected hit must not have consumed the 40 ms window.
    vi.advanceTimersByTime(100);
    sfx.play('playerHit');
    expect(sfx.getProbe().counts.playerHit).toBe(1);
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

  it('leaves the context suspended when a muted gesture creates it running', () => {
    // Chromium starts a context created inside a gesture in 'running' state.
    FakeAudioContext.initialState = 'running';
    GameStateManager.getInstance().setMuted(true);
    const sfx = Sfx.getInstance();
    sfx.unlock();

    const context = FakeAudioContext.instances[0];
    expect(context.state).toBe('suspended');
    expect(context.suspend).toHaveBeenCalled();
    expect(sfx.getProbe().contextState).toBe('suspended');
    sfx.play('playerHit');
    expect(sfx.getProbe().total).toBe(0);
  });

  it('resumes on setMuted(false) without requiring another gesture', () => {
    const manager = GameStateManager.getInstance();
    manager.setMuted(true);
    const sfx = Sfx.getInstance();
    sfx.unlock();
    const context = FakeAudioContext.instances[0];
    expect(context.resume).not.toHaveBeenCalled();

    // The mute control is a gesture; main.ts may already have dropped its
    // listeners, so unmuting must resume by itself.
    sfx.setMuted(false);
    expect(context.resume).toHaveBeenCalledTimes(1);
    expect(context.state).toBe('running');
    sfx.play('uiClick');
    expect(sfx.getProbe().total).toBe(1);
  });
});
