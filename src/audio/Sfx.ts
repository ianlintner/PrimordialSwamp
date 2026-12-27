import { GameStateManager } from '../managers/GameStateManager';

export type SfxCue =
  | 'playerHit'
  | 'enemyHit'
  | 'block'
  | 'ability'
  | 'victory'
  | 'defeat'
  | 'uiClick'
  | 'uiConfirm'
  | 'nodeSelect'
  | 'actionBlocked'
  | 'flee'
  | 'fossilPickup'
  | 'bossPhase';

export type AudioContextState = 'none' | 'suspended' | 'running' | 'closed';

export interface AudioProbe {
  counts: Record<SfxCue, number>;
  total: number;
  muted: boolean;
  contextState: AudioContextState;
  musicPlaying: boolean;
  setMuted(v: boolean): void;
}

export type AudioContextFactory = () => AudioContext;

const CUES: SfxCue[] = [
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
];

const MAX_VOICES = 8;
const HIT_INTERVAL_MS = 40;

interface CueShape {
  frequency: number;
  endFrequency: number;
  duration: number;
  wave: OscillatorType;
  peak: number;
  noise?: boolean;
}

const SHAPES: Record<SfxCue, CueShape> = {
  playerHit: { frequency: 220, endFrequency: 90, duration: 0.12, wave: 'square', peak: 0.5, noise: true },
  enemyHit: { frequency: 170, endFrequency: 70, duration: 0.14, wave: 'sawtooth', peak: 0.45, noise: true },
  block: { frequency: 520, endFrequency: 320, duration: 0.1, wave: 'triangle', peak: 0.35 },
  ability: { frequency: 330, endFrequency: 880, duration: 0.22, wave: 'sine', peak: 0.4 },
  victory: { frequency: 523, endFrequency: 1046, duration: 0.4, wave: 'triangle', peak: 0.4 },
  defeat: { frequency: 330, endFrequency: 82, duration: 0.45, wave: 'sawtooth', peak: 0.35 },
  uiClick: { frequency: 660, endFrequency: 660, duration: 0.05, wave: 'sine', peak: 0.25 },
  uiConfirm: { frequency: 440, endFrequency: 880, duration: 0.14, wave: 'sine', peak: 0.3 },
  nodeSelect: { frequency: 392, endFrequency: 587, duration: 0.1, wave: 'triangle', peak: 0.3 },
  // Short low muted buzz for rejected actions (cooldown / low stamina / boss flee).
  actionBlocked: { frequency: 130, endFrequency: 72, duration: 0.13, wave: 'square', peak: 0.28, noise: true },
  // Quick descending sweep when the player escapes combat.
  flee: { frequency: 880, endFrequency: 180, duration: 0.24, wave: 'sine', peak: 0.32 },
  // Crisp high chime when fossils are collected.
  fossilPickup: { frequency: 740, endFrequency: 1480, duration: 0.16, wave: 'triangle', peak: 0.34 },
  // Ominous rising swell when a boss enters its Phase 2 apex stance.
  bossPhase: { frequency: 110, endFrequency: 440, duration: 0.42, wave: 'sawtooth', peak: 0.38 }
};

const isHitCue = (cue: SfxCue): cue is 'playerHit' | 'enemyHit' =>
  cue === 'playerHit' || cue === 'enemyHit';

function emptyCounts(): Record<SfxCue, number> {
  const counts = {} as Record<SfxCue, number>;
  for (const cue of CUES) counts[cue] = 0;
  return counts;
}

/**
 * One procedural WebAudio engine for the whole game. No Phaser dependency and
 * no asset files: every cue is a short oscillator/noise burst. The context is
 * created only inside a user gesture so browsers never log an autoplay warning.
 */
export class Sfx {
  private static instance: Sfx | undefined;
  private static factory: AudioContextFactory = () => new AudioContext();

  private context: AudioContext | undefined;
  private masterGain: GainNode | undefined;
  private sfxGain: GainNode | undefined;
  private musicGain: GainNode | undefined;
  private counts = emptyCounts();
  private total = 0;
  private voices = 0;
  private lastHitAt: Record<'playerHit' | 'enemyHit', number> = {
    playerHit: -Infinity,
    enemyHit: -Infinity
  };
  private musicPlaying = false;
  /** Nodes of the single procedural bed; kept so mute can tear it down. */
  private musicNodes: { oscillators: OscillatorNode[]; lfo: OscillatorNode; filter: BiquadFilterNode; gain: GainNode } | undefined;

  private constructor() {}

  public static getInstance(): Sfx {
    if (!Sfx.instance) Sfx.instance = new Sfx();
    return Sfx.instance;
  }

  /** Test seam: jsdom has no AudioContext, so inject a small fake factory. */
  public static setAudioContextFactoryForTests(factory: AudioContextFactory): void {
    Sfx.factory = factory;
  }

  public static resetForTests(): void {
    Sfx.instance = undefined;
  }

  /** Called from the one-shot pointerdown/keydown listeners in main.ts. */
  public unlock(): void {
    const muted = GameStateManager.getInstance().isMuted();
    if (!this.context) {
      const context = Sfx.factory();
      this.masterGain = context.createGain();
      this.sfxGain = context.createGain();
      this.musicGain = context.createGain();
      this.masterGain.connect(context.destination);
      this.sfxGain.connect(this.masterGain);
      this.musicGain.connect(this.masterGain);
      this.context = context;
      this.applySettings();
    }
    // A context created inside a gesture starts 'running' in Chromium. When
    // muted, suspend it immediately so no audio can ever run while muted.
    if (muted) {
      if (this.context.state === 'running') void this.context.suspend();
    } else if (this.context.state === 'suspended') {
      void this.context.resume().then(() => this.startMusic());
    } else {
      this.startMusic();
    }
  }

  public applySettings(): void {
    if (!this.context || !this.masterGain || !this.sfxGain || !this.musicGain) return;
    const settings = GameStateManager.getInstance().getSettings();
    const master = Number.isFinite(settings.masterVolume) ? settings.masterVolume : 1;
    const sfx = Number.isFinite(settings.sfxVolume) ? settings.sfxVolume : 1;
    const music = Number.isFinite(settings.musicVolume) ? settings.musicVolume : 1;
    this.masterGain.gain.value = master;
    this.sfxGain.gain.value = sfx;
    // The music bus is master × music; the bed's own gain stays at its quiet
    // headroom so bus changes apply live without restarting the oscillators.
    this.musicGain.gain.value = music;
  }

  public setMuted(muted: boolean): void {
    GameStateManager.getInstance().setMuted(muted);
    if (muted) {
      this.stopMusic();
      if (this.context && this.context.state === 'running') void this.context.suspend();
    } else {
      // Unmute is itself a UI gesture (probe, M key, HUD/toggle in ticket 3),
      // so the context may be resumed here even if main.ts already removed
      // its one-shot gesture listeners after the first successful unlock.
      if (this.context && this.context.state === 'suspended') {
        void this.context.resume().then(() => this.startMusic());
      } else {
        this.startMusic();
      }
    }
  }

  public play(cue: SfxCue): void {
    const context = this.context;
    if (!context || context.state !== 'running') return;
    if (GameStateManager.getInstance().isMuted()) return;
    if (isHitCue(cue)) {
      const now = Date.now();
      if (now - this.lastHitAt[cue] < HIT_INTERVAL_MS) return;
    }
    if (this.voices >= MAX_VOICES || !this.sfxGain) return;
    if (isHitCue(cue)) this.lastHitAt[cue] = Date.now();

    const shape = SHAPES[cue];
    const now = context.currentTime;
    this.applySettings();
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0, now);
    envelope.gain.linearRampToValueAtTime(shape.peak, now + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + shape.duration);
    envelope.connect(this.sfxGain);

    const oscillator = context.createOscillator();
    oscillator.type = shape.wave;
    oscillator.frequency.setValueAtTime(shape.frequency, now);
    oscillator.frequency.exponentialRampToValueAtTime(shape.endFrequency, now + shape.duration);
    oscillator.connect(envelope);
    oscillator.start(now);
    oscillator.stop(now + shape.duration);

    if (shape.noise) {
      const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * shape.duration), context.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(envelope);
      source.start(now);
      source.stop(now + shape.duration);
    }

    this.voices++;
    window.setTimeout(() => {
      this.voices = Math.max(0, this.voices - 1);
      envelope.disconnect();
    }, shape.duration * 1000);

    this.counts[cue]++;
    this.total++;
  }

  /**
   * One looping procedural pad for the whole game: three detuned oscillators
   * through a lowpass whose cutoff drifts on a slow LFO. All nodes live on the
   * `music` bus, so master × music settings apply live via `applySettings()`.
   * The context must exist and be running (i.e. a gesture unlocked it) and the
   * player must be unmuted; otherwise this is a no-op.
   */
  public startMusic(): void {
    const context = this.context;
    if (!context || context.state !== 'running' || !this.musicGain) return;
    if (GameStateManager.getInstance().isMuted()) return;
    if (this.musicPlaying && this.musicNodes) return;
    this.stopMusic();
    this.applySettings();

    const now = context.currentTime;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, now);
    filter.Q.value = 0.7;

    const bedGain = context.createGain();
    // Headroom: the bed must sit under every cue on the sfx bus.
    bedGain.gain.setValueAtTime(0.12, now);
    bedGain.connect(filter);
    filter.connect(this.musicGain);

    const oscillators = [110, 164.81, 220].map((frequency, index) => {
      const oscillator = context.createOscillator();
      oscillator.type = index === 1 ? 'triangle' : 'sine';
      oscillator.frequency.setValueAtTime(frequency, now);
      oscillator.detune.value = index === 2 ? -6 : index === 0 ? 4 : 0;
      oscillator.connect(bedGain);
      oscillator.start(now);
      return oscillator;
    });

    const lfo = context.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(0.08, now);
    const lfoDepth = context.createGain();
    lfoDepth.gain.setValueAtTime(180, now);
    lfo.connect(lfoDepth);
    lfoDepth.connect(filter.frequency);
    lfo.start(now);

    this.musicNodes = { oscillators, lfo, filter, gain: bedGain };
    this.musicPlaying = true;
  }

  public stopMusic(): void {
    const nodes = this.musicNodes;
    if (nodes) {
      for (const oscillator of nodes.oscillators) {
        try {
          oscillator.stop();
        } catch {
          // Already stopped (e.g. a repeated mute press): nothing to clean up.
        }
        oscillator.disconnect();
      }
      try {
        nodes.lfo.stop();
      } catch {
        // See above.
      }
      nodes.lfo.disconnect();
      nodes.filter.disconnect();
      nodes.gain.disconnect();
    }
    this.musicNodes = undefined;
    this.musicPlaying = false;
  }

  public getProbe(): AudioProbe {
    const probe = {} as AudioProbe;
    Object.defineProperties(probe, {
      counts: { get: () => ({ ...this.counts }), enumerable: true },
      total: { get: () => this.total, enumerable: true },
      muted: { get: () => GameStateManager.getInstance().isMuted(), enumerable: true },
      contextState: { get: () => (this.context?.state ?? 'none') as AudioContextState, enumerable: true },
      musicPlaying: { get: () => this.musicPlaying, enumerable: true },
      setMuted: { value: (v: boolean) => this.setMuted(v), enumerable: true }
    });
    return probe;
  }
}

export const sfx = Sfx.getInstance();

// Named exports keep the test seam discoverable without reaching into statics.
export const resetSfxForTests = (): void => Sfx.resetForTests();
export const setAudioContextFactoryForTests = (factory: AudioContextFactory): void =>
  Sfx.setAudioContextFactoryForTests(factory);
