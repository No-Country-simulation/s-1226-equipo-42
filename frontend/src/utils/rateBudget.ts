/**
 * Pure deterministic in-memory client rate-budget controller (EC-02 safe: zero localStorage).
 *
 * Calibrated strictly below the backend SlowAPI default (`120/minute` per client IP in
 * `backend/api/config.py`):
 * - Hard sliding-window ceiling: `<= 100 requests / 60,000 ms` (20 req/min safety headroom).
 * - Short interactive bursts stay fluid at `160 ms` (~6 updates/s) for up to `10` requests
 *   within a `3,000 ms` burst window.
 * - Sustained continuous drags automatically pace to `600 ms` (100 req/min steady state) so
 *   continuous interaction never stalls abruptly and mathematically never triggers HTTP 429.
 */

export const BACKEND_RATE_LIMIT_PER_MINUTE = 120;

export interface RateBudgetConfig {
  /** Hard maximum dispatches allowed in any rolling `windowMs` interval. */
  maxRequests: number;
  /** Rolling window duration in milliseconds (60,000 ms = 1 minute). */
  windowMs: number;
  /** Responsive interval for short interactive bursts. */
  minBurstIntervalMs: number;
  /** Max fast dispatches allowed within `burstWindowMs` before pacing smoothly. */
  burstCount: number;
  /** Burst detection window in milliseconds. */
  burstWindowMs: number;
  /** Sustained pacing interval (`>= windowMs / maxRequests`) for continuous drags. */
  sustainedIntervalMs: number;
}

export const DEFAULT_RATE_BUDGET_CONFIG: RateBudgetConfig = {
  maxRequests: 100,
  windowMs: 60_000,
  minBurstIntervalMs: 160,
  burstCount: 10,
  burstWindowMs: 3_000,
  sustainedIntervalMs: 600,
};

export interface RateBudgetState {
  /** Sorted dispatch timestamps (ms) still inside the active rolling window. */
  timestamps: number[];
}

export function createRateBudgetState(): RateBudgetState {
  return { timestamps: [] };
}

export function pruneRateBudget(
  state: RateBudgetState,
  nowMs: number,
  windowMs = DEFAULT_RATE_BUDGET_CONFIG.windowMs
): RateBudgetState {
  // Inclusive closed-window retention [nowMs - windowMs, nowMs] so boundary ticks (t=0 and t=60,000)
  // are counted in the same 60s window and can never exceed maxRequests even under clock skew.
  const cutoff = nowMs - windowMs;
  const active = state.timestamps.filter((ts) => ts >= cutoff);
  return { timestamps: active };
}

/**
 * Returns the exact minimum wait time (ms) before the next request can be dispatched
 * while strictly honoring both short-burst pacing and the hard rolling-window ceiling.
 */
export function getWaitTimeMs(
  state: RateBudgetState,
  nowMs: number,
  config: RateBudgetConfig = DEFAULT_RATE_BUDGET_CONFIG
): number {
  const { timestamps: active } = pruneRateBudget(state, nowMs, config.windowMs);
  if (active.length === 0) {
    return 0;
  }

  // Hard closed sliding-window barrier: impossible to exceed `config.maxRequests` in any [t-windowMs, t]
  const windowWaitMs =
    active.length >= config.maxRequests
      ? Math.max(1, active[0] + config.windowMs + 1 - nowMs)
      : 0;

  // Smooth burst-to-sustained pacing so long drags remain fluid without exhausting the budget early
  const burstCutoff = nowMs - config.burstWindowMs;
  let recentBurstCount = 0;
  for (let i = active.length - 1; i >= 0; i -= 1) {
    if (active[i] > burstCutoff) {
      recentBurstCount += 1;
    } else {
      break;
    }
  }

  const highWatermark = Math.floor(config.maxRequests * 0.8);
  const effectiveIntervalMs =
    recentBurstCount >= config.burstCount || active.length >= highWatermark
      ? config.sustainedIntervalMs
      : config.minBurstIntervalMs;

  const lastTs = active[active.length - 1];
  const intervalWaitMs = Math.max(0, lastTs + effectiveIntervalMs - nowMs);

  return Math.max(windowWaitMs, intervalWaitMs);
}

/**
 * Records a dispatch timestamp and prunes expired timestamps outside the rolling window.
 */
export function recordDispatch(
  state: RateBudgetState,
  nowMs: number,
  config: RateBudgetConfig = DEFAULT_RATE_BUDGET_CONFIG
): RateBudgetState {
  const { timestamps: active } = pruneRateBudget(state, nowMs, config.windowMs);
  return { timestamps: [...active, nowMs] };
}

export interface RateLimitedPlan<T> {
  state: RateBudgetState;
  pending: T | null;
  scheduledAtMs: number | null;
}

export function createRateLimitedPlan<T>(): RateLimitedPlan<T> {
  return {
    state: createRateBudgetState(),
    pending: null,
    scheduledAtMs: null,
  };
}

/**
 * Pure step function for scheduling a new user value with guaranteed trailing flush.
 * Used both to verify 60s continuous drags deterministically in unit tests and as the
 * exact decision model backing `useCalculator`.
 */
export function scheduleValue<T>(
  plan: RateLimitedPlan<T>,
  value: T,
  nowMs: number,
  config: RateBudgetConfig = DEFAULT_RATE_BUDGET_CONFIG
): { plan: RateLimitedPlan<T>; dispatched: T | null; waitMs: number } {
  const waitMs = getWaitTimeMs(plan.state, nowMs, config);
  if (waitMs === 0) {
    return {
      plan: {
        state: recordDispatch(plan.state, nowMs, config),
        pending: null,
        scheduledAtMs: null,
      },
      dispatched: value,
      waitMs: 0,
    };
  }

  return {
    plan: {
      state: pruneRateBudget(plan.state, nowMs, config.windowMs),
      pending: value,
      scheduledAtMs: nowMs + waitMs,
    },
    dispatched: null,
    waitMs,
  };
}

/**
 * Pure trailing-flush step when a scheduled timer fires at `nowMs`.
 * Always emits the latest pending user value once budget opens, or returns remaining waitMs.
 */
export function flushPendingValue<T>(
  plan: RateLimitedPlan<T>,
  nowMs: number,
  config: RateBudgetConfig = DEFAULT_RATE_BUDGET_CONFIG
): { plan: RateLimitedPlan<T>; dispatched: T | null; waitMs: number } {
  if (plan.pending === null) {
    return {
      plan: { ...plan, scheduledAtMs: null },
      dispatched: null,
      waitMs: 0,
    };
  }

  const waitMs = getWaitTimeMs(plan.state, nowMs, config);
  if (waitMs === 0) {
    return {
      plan: {
        state: recordDispatch(plan.state, nowMs, config),
        pending: null,
        scheduledAtMs: null,
      },
      dispatched: plan.pending,
      waitMs: 0,
    };
  }

  return {
    plan: {
      state: pruneRateBudget(plan.state, nowMs, config.windowMs),
      pending: plan.pending,
      scheduledAtMs: nowMs + waitMs,
    },
    dispatched: null,
    waitMs,
  };
}
