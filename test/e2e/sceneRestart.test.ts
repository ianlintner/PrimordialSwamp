import { describe, expect, it, vi } from 'vitest';
import {
  quiesceGameOnce,
  restartAtSceneWithDriver,
  type QuiesceGame,
  type QuiesceScene,
  type SceneRestartDriver
} from '../../e2e/sceneRestart';

const STATUS = {
  PENDING: 0,
  INIT: 1,
  START: 2,
  LOADING: 3,
  CREATING: 4,
  RUNNING: 5,
  PAUSED: 6,
  SLEEPING: 7,
  SHUTDOWN: 8,
  DESTROYED: 9
} as const;

interface QueuedOp {
  op: 'start' | 'stop';
  keyA: string;
  data?: object;
}

interface FakeScene extends QuiesceScene {
  status: number;
  timers: Array<{ framesLeft: number; cb: () => void }>;
  onStart?: (data?: object) => void;
  removedTimers: number;
  killedTweens: number;
  clearedFadeListeners: number;
  startCalls: Array<object | undefined>;
}

interface FakePhaserHarness {
  game: QuiesceGame;
  scenes: Record<string, FakeScene>;
  queue: QueuedOp[];
  stepFrame: () => void;
  createDriver: (now?: () => number) => SceneRestartDriver;
}

function makeFakePhaser(sceneKeys: string[]): FakePhaserHarness {
  const queue: QueuedOp[] = [];
  const scenes: Record<string, FakeScene> = {};

  for (const key of sceneKeys) {
    const fake: FakeScene = {
      status: STATUS.SHUTDOWN,
      timers: [],
      removedTimers: 0,
      killedTweens: 0,
      clearedFadeListeners: 0,
      startCalls: [],
      scene: {
        key,
        isActive: () => fake.status === STATUS.RUNNING,
        isPaused: () => fake.status === STATUS.PAUSED,
        isSleeping: () => fake.status === STATUS.SLEEPING,
        stop: () => game.scene.stop(key)
      },
      sys: {
        settings: {
          key,
          get status() {
            return fake.status;
          }
        }
      },
      time: {
        removeAllEvents: () => {
          fake.removedTimers += fake.timers.length;
          fake.timers = [];
        }
      },
      tweens: {
        killAll: () => {
          fake.killedTweens += 1;
        }
      },
      cameras: {
        main: {
          off: (event: string) => {
            if (event === 'camerafadeoutcomplete') fake.clearedFadeListeners += 1;
          }
        }
      }
    };
    scenes[key] = fake;
  }

  const game: QuiesceGame = {
    isPaused: false,
    resume: vi.fn(() => {
      game.isPaused = false;
    }),
    scene: {
      scenes: Object.values(scenes),
      _queue: queue,
      getScenes: (isActive = true) =>
        Object.values(scenes).filter((s) => (isActive ? s.status === STATUS.RUNNING : true)),
      stop: (key: string) => {
        const target = scenes[key];
        if (!target) return;
        // Mirrors Phaser SceneManager.stop when !isProcessing: stopping a
        // SHUTDOWN scene is a no-op and does NOT remove a queued `start`.
        if (target.status !== STATUS.SHUTDOWN && target.status !== STATUS.PENDING && target.status !== STATUS.DESTROYED) {
          target.status = STATUS.SHUTDOWN;
          target.timers = [];
        }
      },
      start: (key: string, data?: object) => {
        const target = scenes[key];
        if (!target) throw new Error(`unknown scene ${key}`);
        target.status = STATUS.RUNNING;
        target.startCalls.push(data);
        target.onStart?.(data);
      }
    }
  };

  const stepFrame = (): void => {
    if (game.isPaused) return;
    // Process Phaser SceneManager queue first (mirrors SceneManager.update).
    const pending = queue.splice(0, queue.length);
    for (const item of pending) {
      if (item.op === 'stop') {
        game.scene.stop(item.keyA);
      } else if (item.op === 'start') {
        game.scene.start(item.keyA, item.data);
      }
    }
    // Tick scene timers for currently running scenes.
    for (const scene of Object.values(scenes)) {
      if (scene.status !== STATUS.RUNNING) continue;
      const due: Array<() => void> = [];
      scene.timers = scene.timers.filter((timer) => {
        timer.framesLeft -= 1;
        if (timer.framesLeft <= 0) {
          due.push(timer.cb);
          return false;
        }
        return true;
      });
      for (const cb of due) cb();
    }
  };

  const createDriver = (now?: () => number): SceneRestartDriver => ({
    quiesceOnce: async () => quiesceGameOnce(game),
    nextFrame: async () => {
      stepFrame();
    },
    startScene: async (key, data) => {
      game.scene.start(key, data);
    },
    getActiveScenes: async () => game.scene.getScenes(true).map((s) => s.scene.key),
    now
  });

  return { game, scenes, queue, stepFrame, createDriver };
}

describe('quiesceGameOnce', () => {
  it('clears timers/tweens, resumes paused game, and stops running, paused, sleeping and booting scenes', () => {
    const harness = makeFakePhaser([
      'BootScene',
      'MenuScene',
      'MapScene',
      'HowToScene',
      'CombatScene',
      'RewardsScene'
    ]);
    harness.game.isPaused = true;
    harness.scenes.BootScene.status = STATUS.PENDING;
    harness.scenes.MenuScene.status = STATUS.SHUTDOWN;
    harness.scenes.MapScene.status = STATUS.PAUSED;
    harness.scenes.HowToScene.status = STATUS.RUNNING;
    harness.scenes.CombatScene.status = STATUS.SLEEPING;
    harness.scenes.CombatScene.timers.push({ framesLeft: 1, cb: () => {} });
    harness.scenes.RewardsScene.status = STATUS.START;

    const result = quiesceGameOnce(harness.game);

    expect(harness.game.resume).toHaveBeenCalledTimes(1);
    expect(harness.game.isPaused).toBe(false);
    expect(result.liveKeys).toEqual(['MapScene', 'HowToScene', 'CombatScene', 'RewardsScene']);
    expect(result.stoppedKeys).toEqual(['MapScene', 'HowToScene', 'CombatScene', 'RewardsScene']);
    expect(harness.scenes.CombatScene.removedTimers).toBe(1);
    expect(harness.scenes.HowToScene.killedTweens).toBe(1);
    expect(harness.scenes.CombatScene.clearedFadeListeners).toBe(1);
    expect(harness.scenes.MapScene.status).toBe(STATUS.SHUTDOWN);
    expect(harness.scenes.HowToScene.status).toBe(STATUS.SHUTDOWN);
    expect(harness.scenes.CombatScene.status).toBe(STATUS.SHUTDOWN);
    expect(harness.scenes.RewardsScene.status).toBe(STATUS.SHUTDOWN);
    expect(harness.scenes.BootScene.status).toBe(STATUS.PENDING);
  });
});

describe('restartAtSceneWithDriver', () => {
  it('prevents a queued RewardsScene from leaking over MenuScene after CombatScene victory', async () => {
    const harness = makeFakePhaser(['MenuScene', 'CombatScene', 'RewardsScene']);
    harness.scenes.CombatScene.status = STATUS.RUNNING;
    // Exact CI run 52491411504 race: fadeToScene already queued start(RewardsScene)
    // before restartAt runs; RewardsScene is still SHUTDOWN so a single stop() pass
    // misses it and processQueue() boots it on the next animation frame.
    harness.queue.push({ op: 'start', keyA: 'RewardsScene', data: { fossilsEarned: 5 } });

    await restartAtSceneWithDriver(harness.createDriver(), 'MenuScene');

    expect(harness.game.scene.getScenes(true).map((s) => s.scene.key)).toEqual(['MenuScene']);
    expect(harness.scenes.RewardsScene.status).toBe(STATUS.SHUTDOWN);
    expect(harness.scenes.CombatScene.status).toBe(STATUS.SHUTDOWN);
  });

  it('cancels a pending CombatScene victory timer so RewardsScene never boots later', async () => {
    const harness = makeFakePhaser(['MenuScene', 'CombatScene', 'RewardsScene']);
    harness.scenes.CombatScene.status = STATUS.RUNNING;
    harness.scenes.CombatScene.timers.push({
      framesLeft: 1,
      cb: () => harness.queue.push({ op: 'start', keyA: 'RewardsScene' })
    });

    await restartAtSceneWithDriver(harness.createDriver(), 'MenuScene');
    // Advance extra frames to confirm no delayed callback still fires.
    harness.stepFrame();
    harness.stepFrame();

    expect(harness.game.scene.getScenes(true).map((s) => s.scene.key)).toEqual(['MenuScene']);
    expect(harness.scenes.RewardsScene.startCalls).toHaveLength(0);
  });

  it('stops a paused MapScene underneath an active HowToScene before starting target scene', async () => {
    const harness = makeFakePhaser(['MenuScene', 'MapScene', 'HowToScene']);
    harness.scenes.MapScene.status = STATUS.PAUSED;
    harness.scenes.HowToScene.status = STATUS.RUNNING;

    await restartAtSceneWithDriver(harness.createDriver(), 'MenuScene');

    expect(harness.game.scene.getScenes(true).map((s) => s.scene.key)).toEqual(['MenuScene']);
    expect(harness.scenes.MapScene.status).toBe(STATUS.SHUTDOWN);
    expect(harness.scenes.HowToScene.status).toBe(STATUS.SHUTDOWN);
  });

  it('restarts the same scene cleanly after draining its shutdown', async () => {
    const harness = makeFakePhaser(['CombatScene']);
    harness.scenes.CombatScene.status = STATUS.RUNNING;

    await restartAtSceneWithDriver(harness.createDriver(), 'CombatScene', { enemy: 'raptor' });

    expect(harness.game.scene.getScenes(true).map((s) => s.scene.key)).toEqual(['CombatScene']);
    expect(harness.scenes.CombatScene.startCalls).toEqual([{ enemy: 'raptor' }]);
  });

  it('fails loudly if a co-active scene leaks alongside the target scene', async () => {
    const harness = makeFakePhaser(['MenuScene', 'RewardsScene']);
    harness.scenes.MenuScene.onStart = () => {
      // Simulate an unexpected co-active scene leaking right after start.
      harness.scenes.RewardsScene.status = STATUS.RUNNING;
    };
    // Deterministic fake clock: the deadline advances only on simulated frames,
    // so the settle phase genuinely runs multiple reads/frames before rejecting.
    // A wall-clock spin here could trip the deadline on the first read and pass
    // without exercising the settle loop (review Round 2).
    let clock = 0;
    let settleReads = 0;
    let settleFrames = 0;
    const driver = harness.createDriver(() => clock);
    driver.getActiveScenes = async () => {
      settleReads += 1;
      return harness.game.scene.getScenes(true).map((s) => s.scene.key);
    };
    driver.nextFrame = async () => {
      settleFrames += 1;
      clock += 10;
      harness.stepFrame();
    };

    await expect(
      restartAtSceneWithDriver(driver, 'MenuScene', undefined, { timeoutMs: 100 })
    ).rejects.toThrow(/Timed out waiting for exclusive settle/);
    expect(harness.scenes.MenuScene.startCalls.length, 'target scene was started before settle').toBe(1);
    expect(settleReads, 'settle phase actually read active scenes').toBeGreaterThan(1);
    expect(settleFrames, 'settle phase actually drained frames').toBeGreaterThan(0);
    expect(harness.scenes.RewardsScene.status, 'leaked co-active scene remained active').toBe(STATUS.RUNNING);
  });

  it('invokes onFirstQuiesce once with the queued RewardsScene start still pending', async () => {
    const harness = makeFakePhaser(['MenuScene', 'CombatScene', 'RewardsScene']);
    harness.scenes.CombatScene.status = STATUS.RUNNING;
    harness.queue.push({ op: 'start', keyA: 'RewardsScene' });
    const seen: Array<{ pendingQueueOps?: string[]; liveKeys: string[] }> = [];
    await restartAtSceneWithDriver(harness.createDriver(), 'MenuScene', undefined, {
      onFirstQuiesce: (result) => seen.push(result)
    });
    expect(seen).toHaveLength(1);
    expect(seen[0].pendingQueueOps).toContain('start:RewardsScene');
    expect(seen[0].liveKeys).toContain('CombatScene');
    expect(harness.game.scene.getScenes(true).map((s) => s.scene.key)).toEqual(['MenuScene']);
  });

  it('bounds a stalled nextFrame against the overall timeout', async () => {
    const harness = makeFakePhaser(['MenuScene', 'CombatScene']);
    harness.scenes.CombatScene.status = STATUS.RUNNING;
    const driver = harness.createDriver();
    driver.nextFrame = () => new Promise<void>(() => {}); // never resolves
    const started = Date.now();
    await expect(
      restartAtSceneWithDriver(driver, 'MenuScene', undefined, { timeoutMs: 50 })
    ).rejects.toThrow(/Timed out waiting for a frame/);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('awaits an async onFirstQuiesce before draining frames', async () => {
    const harness = makeFakePhaser(['MenuScene', 'CombatScene', 'RewardsScene']);
    harness.scenes.CombatScene.status = STATUS.RUNNING;
    harness.queue.push({ op: 'start', keyA: 'RewardsScene' });
    let hookCompleted = false;
    await restartAtSceneWithDriver(harness.createDriver(), 'MenuScene', undefined, {
      onFirstQuiesce: async (result) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        hookCompleted = true;
        expect(result.pendingQueueOps).toContain('start:RewardsScene');
      }
    });
    expect(hookCompleted).toBe(true);
    expect(harness.game.scene.getScenes(true).map((s) => s.scene.key)).toEqual(['MenuScene']);
  });

  it('bounds a stalled quiesceOnce against the overall timeout', async () => {
    const harness = makeFakePhaser(['MenuScene', 'CombatScene']);
    harness.scenes.CombatScene.status = STATUS.RUNNING;
    const driver = harness.createDriver();
    driver.quiesceOnce = () => new Promise<never>(() => {}); // never resolves
    const started = Date.now();
    await expect(
      restartAtSceneWithDriver(driver, 'MenuScene', undefined, { timeoutMs: 50 })
    ).rejects.toThrow(/Timed out quiescing scenes/);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('bounds a stalled startScene and getActiveScenes against the overall timeout', async () => {
    const harness = makeFakePhaser(['MenuScene', 'CombatScene']);
    harness.scenes.CombatScene.status = STATUS.RUNNING;
    const stalledStart = harness.createDriver();
    stalledStart.startScene = () => new Promise<never>(() => {});
    await expect(
      restartAtSceneWithDriver(stalledStart, 'MenuScene', undefined, { timeoutMs: 50 })
    ).rejects.toThrow(/Timed out starting target scene/);

    const stalledSettle = harness.createDriver();
    stalledSettle.getActiveScenes = () => new Promise<never>(() => {});
    await expect(
      restartAtSceneWithDriver(stalledSettle, 'MenuScene', undefined, { timeoutMs: 50 })
    ).rejects.toThrow(/Timed out waiting for exclusive settle/);
  });

  it('supports waitForExclusive: false for scenes that redirect on boot', async () => {
    const harness = makeFakePhaser(['MenuScene', 'RestScene', 'MapScene']);
    harness.scenes.MenuScene.status = STATUS.RUNNING;
    harness.scenes.RestScene.onStart = () => {
      harness.scenes.RestScene.status = STATUS.SHUTDOWN;
      harness.scenes.MapScene.status = STATUS.RUNNING;
    };

    await restartAtSceneWithDriver(
      harness.createDriver(),
      'RestScene',
      { returnScene: 'MenuScene' },
      { waitForExclusive: false }
    );

    expect(harness.game.scene.getScenes(true).map((s) => s.scene.key)).toEqual(['MapScene']);
  });

  it('catches a late-booting RewardsScene across consecutive quiet frames even without _queue visibility', async () => {
    const harness = makeFakePhaser(['MenuScene', 'CombatScene', 'RewardsScene']);
    // Hide private _queue to prove multi-frame quiet drain does not depend on Phaser internals.
    harness.game.scene._queue = undefined;
    harness.scenes.CombatScene.status = STATUS.SHUTDOWN;
    harness.queue.push({ op: 'start', keyA: 'RewardsScene', data: { fossilsEarned: 9 } });

    await restartAtSceneWithDriver(harness.createDriver(), 'MenuScene');

    expect(harness.game.scene.getScenes(true).map((s) => s.scene.key)).toEqual(['MenuScene']);
    expect(harness.scenes.RewardsScene.status).toBe(STATUS.SHUTDOWN);
  });

  it('times out cleanly if a live scene refuses to stop during quiesce', async () => {
    const harness = makeFakePhaser(['MenuScene', 'CombatScene']);
    harness.scenes.CombatScene.status = STATUS.RUNNING;
    harness.game.scene.stop = () => {
      // Simulate a stuck scene that ignores stop().
    };
    // Deterministic fake clock: only simulated frames advance time, so the
    // quiesce loop performs several stop passes and frame drains before the
    // deadline trips. Whichever deadline check fires then is fixed, not timing.
    let clock = 0;
    let quiesceCalls = 0;
    let frameCalls = 0;
    const driver = harness.createDriver(() => clock);
    const originalQuiesce = driver.quiesceOnce;
    driver.quiesceOnce = async () => {
      quiesceCalls += 1;
      return originalQuiesce();
    };
    driver.nextFrame = async () => {
      frameCalls += 1;
      clock += 10;
      harness.stepFrame();
    };

    await expect(
      restartAtSceneWithDriver(driver, 'MenuScene', undefined, { timeoutMs: 100 })
    ).rejects.toThrow(/Timed out quiescing scenes before starting MenuScene \(timeoutMs=100\)/);
    expect(quiesceCalls, 'quiesce phase actually re-stopped the stuck scene').toBeGreaterThan(1);
    expect(frameCalls, 'quiesce phase actually drained frames').toBeGreaterThan(0);
    expect(harness.scenes.MenuScene.startCalls, 'target never started while a scene was stuck').toHaveLength(0);
  });

  it('bounds a stalled async onFirstQuiesce hook against the overall timeout', async () => {
    const harness = makeFakePhaser(['MenuScene', 'CombatScene']);
    harness.scenes.CombatScene.status = STATUS.RUNNING;
    const started = Date.now();
    await expect(
      restartAtSceneWithDriver(harness.createDriver(), 'MenuScene', undefined, {
        timeoutMs: 50,
        onFirstQuiesce: () => new Promise<void>(() => {})
      })
    ).rejects.toThrow(/Timed out onFirstQuiesce hook/);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
