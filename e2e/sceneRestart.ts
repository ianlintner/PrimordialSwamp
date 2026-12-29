/**
 * Pure Phaser scene quiesce-and-restart coordination.
 *
 * Kept free of Playwright and Phaser imports so Vitest can unit-test every
 * scene-queue race (test/e2e/sceneRestart.test.ts) and e2e/helpers.ts can
 * drive the live browser game with the exact same state machine.
 */

/**
 * Phaser 3 Scene status constants that represent an inactive scene:
 * 0 = PENDING, 8 = SHUTDOWN, 9 = DESTROYED.
 * Every other status (INIT, START, LOADING, CREATING, RUNNING, PAUSED,
 * SLEEPING) means the scene is live or mid-transition and must be stopped.
 */
export const INACTIVE_SCENE_STATUSES = [0, 8, 9] as const;

export interface QuiesceScene {
  scene: {
    key: string;
    isActive?: () => boolean;
    isPaused?: () => boolean;
    isSleeping?: () => boolean;
    stop?: (key?: string) => unknown;
  };
  sys?: {
    settings?: {
      key?: string;
      status?: number;
    };
  };
  time?: {
    removeAllEvents?: () => unknown;
  };
  tweens?: {
    killAll?: () => unknown;
  };
  cameras?: {
    main?: {
      off?: (event: string) => unknown;
    };
  };
}

export interface QuiesceGame {
  isPaused?: boolean;
  resume?: () => unknown;
  scene: {
    scenes?: QuiesceScene[];
    _queue?: unknown[];
    getScenes?: (isActive?: boolean) => QuiesceScene[];
    stop: (key: string) => unknown;
    start: (key: string, data?: object) => unknown;
  };
}

export interface QuiesceResult {
  liveKeys: string[];
  stoppedKeys: string[];
  pendingQueueLength: number;
  /** Pending SceneManager ops as `start:<key>` / `stop:<key>`, when _queue is visible. */
  pendingQueueOps?: string[];
}

export interface SceneRestartDriver {
  quiesceOnce: () => Promise<QuiesceResult>;
  /** Wait one animation frame, giving up after `timeoutMs` if the frame stalls. */
  nextFrame: (timeoutMs?: number) => Promise<void>;
  startScene: (key: string, data?: object) => Promise<void>;
  getActiveScenes: () => Promise<string[]>;
  now?: () => number;
}

export interface SceneRestartOptions {
  /** Consecutive quiet animation frames required before starting the target. Default: 2. */
  quietFrames?: number;
  /** Consecutive animation frames where active scenes equal strictly `[key]`. Default: 2. */
  settleFrames?: number;
  /**
   * When true (default), assert active scenes settle to strictly `[key]`.
   * Pass false when starting a scene that redirects immediately on create
   * (such as RestScene redirecting to MapScene/HowToScene).
   */
  waitForExclusive?: boolean;
  timeoutMs?: number;
  /**
   * Invoked once, with the first quiesce pass's result, before any frame
   * drain can boot a queued scene. Tests use it to prove the restart was
   * entered while the intended hazard (queued start / pending timer) was
   * still present, not after it had already drained. May be async so a
   * browser test can observe live page state (e.g. whether a pending
   * `delayedCall` has fired) at the moment the first quiesce pass ran.
   */
  onFirstQuiesce?: (result: QuiesceResult) => void | Promise<void>;
}

export function isSceneLive(scene: QuiesceScene): boolean {
  const status = scene.sys?.settings?.status;
  if (typeof status === 'number') {
    return !(INACTIVE_SCENE_STATUSES as readonly number[]).includes(status);
  }
  return Boolean(
    scene.scene?.isActive?.() ||
      scene.scene?.isPaused?.() ||
      scene.scene?.isSleeping?.()
  );
}

/**
 * Perform one quiesce pass against a Phaser-like game instance:
 * - Resume the game loop if paused so scene shutdown queues can drain.
 * - Clear timers, tweens and fade-out completion listeners on every live
 *   scene (running, paused, sleeping or mid-boot) and stop it.
 * - Report which keys were live/stopped plus any queued SceneManager ops.
 */
export function quiesceGameOnce(game: QuiesceGame): QuiesceResult {
  if (game.isPaused) {
    game.resume?.();
  }

  const registered = Array.isArray(game.scene.scenes)
    ? [...game.scene.scenes]
    : [...(game.scene.getScenes?.(false) ?? game.scene.getScenes?.(true) ?? [])];

  const liveKeys: string[] = [];
  const stoppedKeys: string[] = [];

  for (const scene of registered) {
    if (!scene || !isSceneLive(scene)) continue;
    const key = scene.scene?.key ?? scene.sys?.settings?.key;
    if (!key) continue;
    liveKeys.push(key);
    scene.time?.removeAllEvents?.();
    scene.tweens?.killAll?.();
    scene.cameras?.main?.off?.('camerafadeoutcomplete');
    game.scene.stop(key);
    stoppedKeys.push(key);
  }

  const pendingQueueLength = Array.isArray(game.scene._queue) ? game.scene._queue.length : 0;
  const pendingQueueOps = Array.isArray(game.scene._queue)
    ? game.scene._queue.map((entry: any) => `${entry?.op ?? '?'}:${entry?.keyA ?? '?'}`)
    : undefined;
  return { liveKeys, stoppedKeys, pendingQueueLength, pendingQueueOps };
}

/**
 * Stop every live scene, drain animation frames until no queued or late-booting
 * scene wakes across `quietFrames` consecutive frames, start `key`, and
 * (unless `waitForExclusive` is false) verify strictly `[key]` stays active.
 */
export async function restartAtSceneWithDriver(
  driver: SceneRestartDriver,
  key: string,
  data?: object,
  options: SceneRestartOptions = {}
): Promise<void> {
  const quietFrames = options.quietFrames ?? 2;
  const settleFrames = options.settleFrames ?? 2;
  const waitForExclusive = options.waitForExclusive ?? true;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const now = driver.now ?? (() => Date.now());
  const deadline = now() + timeoutMs;
  const assertNotExpired = (label: string): void => {
    if (now() > deadline) {
      throw new Error(`Timed out ${label} before starting ${key} (timeoutMs=${timeoutMs})`);
    }
  };
  const remainingMs = (): number => Math.max(0, deadline - now());
  // Race every awaited driver call against a real timer so a stalled
  // evaluate/frame cannot hold the restart past the overall deadline; the
  // deadline check above runs before every call as well.
  const callBounded = async <T>(label: string, call: () => Promise<T>): Promise<T> => {
    assertNotExpired(label);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        call(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Timed out ${label} before starting ${key} (timeoutMs=${timeoutMs})`)),
            remainingMs()
          );
        })
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  const nextFrameBounded = (): Promise<void> =>
    callBounded('waiting for a frame', () => driver.nextFrame(remainingMs()));

  let consecutiveQuiet = 0;
  let firstQuiesceSeen = false;

  while (consecutiveQuiet < quietFrames) {
    const lastQuiesce = await callBounded('quiescing scenes', () => driver.quiesceOnce());
    if (options.onFirstQuiesce && !firstQuiesceSeen) {
      firstQuiesceSeen = true;
      await callBounded('onFirstQuiesce hook', () => Promise.resolve(options.onFirstQuiesce!(lastQuiesce)));
    }
    if (lastQuiesce.liveKeys.length === 0 && lastQuiesce.pendingQueueLength === 0) {
      consecutiveQuiet += 1;
      if (consecutiveQuiet >= quietFrames) break;
    } else {
      consecutiveQuiet = 0;
    }
    assertNotExpired('waiting for scenes to stop');
    await nextFrameBounded();
  }

  await callBounded('starting target scene', () => driver.startScene(key, data));
  if (!waitForExclusive) return;

  let consecutiveExclusive = 0;
  let lastActive: string[] = [];

  while (consecutiveExclusive < settleFrames) {
    lastActive = await callBounded('waiting for exclusive settle', () => driver.getActiveScenes());
    if (lastActive.length === 1 && lastActive[0] === key) {
      consecutiveExclusive += 1;
      if (consecutiveExclusive >= settleFrames) return;
    } else {
      consecutiveExclusive = 0;
    }
    assertNotExpired('waiting for exclusive settle');
    await nextFrameBounded();
  }
  throw new Error(
    `Expected exclusively [${key}] to be active after restart, got [${lastActive.join(', ')}]`
  );
}
