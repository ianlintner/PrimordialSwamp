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
  detune = new FakeParam();
  type = 'sine';
  connect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
  disconnect = vi.fn();
}

class FakeFilter extends FakeNode {
  type = 'lowpass';
  Q = new FakeParam();
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  static initialState: 'suspended' | 'running' = 'suspended';
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  currentTime = 0;
  destination = new FakeNode();
  createGain = vi.fn(() => new FakeNode());
  createBiquadFilter = vi.fn(() => new FakeFilter());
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

/** Let context.resume().then(startMusic) microtasks finish. */
async function flush(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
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

  it('plays the procedural bossPhase cue', () => {
    const sfx = Sfx.getInstance();
    sfx.unlock();
    sfx.play('bossPhase');
    expect(sfx.getProbe().counts.bossPhase).toBe(1);
    expect(sfx.getProbe().total).toBe(1);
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
        'nodeSelect',
        'actionBlocked',
        'flee',
        'fossilPickup',
        'bossPhase'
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

  it('starts one procedural bed on the music bus after an unmuted gesture', async () => {
    const sfx = Sfx.getInstance();
    sfx.unlock();
    await flush(); // context.resume().then(startMusic)

    const probe = sfx.getProbe();
    expect(probe.contextState).toBe('running');
    expect(probe.musicPlaying).toBe(true);

    const context = FakeAudioContext.instances[0];
    const gains = context.createGain.mock.results.map((r) => r.value as FakeNode);
    // master, sfx, music, bed gain, LFO depth: 3 detuned voices + LFO.
    expect(context.createOscillator).toHaveBeenCalledTimes(4);
    expect(context.createBiquadFilter).toHaveBeenCalledTimes(1);
    expect(gains[2].gain.value).toBeCloseTo(0.5); // default music bus volume
    const bedGain = gains[3].gain;
    expect(bedGain.setValueAtTime).toHaveBeenCalledWith(0.12, 0); // bed headroom
    const oscillators = context.createOscillator.mock.results.map((r) => r.value as FakeNode);
    for (const oscillator of oscillators) expect(oscillator.start).toHaveBeenCalledTimes(1);
  });

  it('never starts music while muted and stops it on mute', async () => {
    const sfx = Sfx.getInstance();
    GameStateManager.getInstance().setMuted(true);
    sfx.unlock();
    sfx.startMusic();
    await flush();
    expect(sfx.getProbe().musicPlaying).toBe(false);
    expect(FakeAudioContext.instances[0].createOscillator).not.toHaveBeenCalled();

    sfx.setMuted(false);
    await flush();
    expect(sfx.getProbe().musicPlaying).toBe(true);

    const oscillators = FakeAudioContext.instances[0].createOscillator.mock.results.map(
      (r) => r.value as FakeNode
    );
    sfx.setMuted(true);
    expect(sfx.getProbe().musicPlaying).toBe(false);
    for (const oscillator of oscillators) expect(oscillator.stop).toHaveBeenCalled();
  });

  it('does not create a second bed when startMusic is called twice', async () => {
    const sfx = Sfx.getInstance();
    sfx.unlock();
    await flush();
    sfx.startMusic();
    sfx.startMusic();
    expect(FakeAudioContext.instances[0].createOscillator).toHaveBeenCalledTimes(4);
  });

  it('applies music volume changes live without restarting the bed', async () => {
    const sfx = Sfx.getInstance();
    sfx.unlock();
    await flush();
    const context = FakeAudioContext.instances[0];
    const musicBus = context.createGain.mock.results[2].value as FakeNode;

    GameStateManager.getInstance().updateMasterVolume(0.5);
    GameStateManager.getInstance().updateMusicVolume(0.25);
    sfx.applySettings();
    // Gain chain: master 0.5 × music 0.25 = 0.125 effective output.
    expect(musicBus.gain.value).toBeCloseTo(0.25);
    expect(context.createOscillator).toHaveBeenCalledTimes(4);
    expect(sfx.getProbe().musicPlaying).toBe(true);
  });

  it('plays the new procedural actionBlocked / flee / fossilPickup cues', async () => {
    const sfx = Sfx.getInstance();
    sfx.unlock();
    await flush();
    const context = FakeAudioContext.instances[0];
    sfx.play('actionBlocked');
    const created = () => context.createOscillator.mock.results.map((r) => (r.value as FakeNode).type);
    expect(created()).toContain('square');
    sfx.play('flee');
    expect((context.createOscillator.mock.results.at(-1)?.value as FakeNode).frequency.exponentialRampToValueAtTime).toHaveBeenCalled();
    sfx.play('fossilPickup');

    const probe = sfx.getProbe();
    expect(probe.counts.actionBlocked).toBe(1);
    expect(probe.counts.flee).toBe(1);
    expect(probe.counts.fossilPickup).toBe(1);
    expect(probe.total).toBe(3);
  });

  it('Sfx.setMuted reaches the same persisted mute value a fresh load observes', async () => {
    const manager = GameStateManager.getInstance();
    const sfx = Sfx.getInstance();
    // All three UI paths call Sfx.setMuted; assert one persisted field and
    // that a fresh manager load observes it (no separate localStorage key).
    sfx.setMuted(true);
    expect(manager.isMuted()).toBe(true);
    expect(sfx.getProbe().muted).toBe(true);
    (GameStateManager as any).instance = undefined;
    expect(GameStateManager.getInstance().isMuted()).toBe(true);
    expect(localStorage.getItem(STORAGE_KEY)).toContain('"muted":true');
    Sfx.getInstance().setMuted(false);
    expect(GameStateManager.getInstance().isMuted()).toBe(false);
  });
});
