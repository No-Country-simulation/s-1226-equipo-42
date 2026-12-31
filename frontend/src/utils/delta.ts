import type { EstimateDelta, EstimateInput, EstimateOutput } from '../types/api';

/** Minimum inactivity pause before the next NEW interaction promotes the prior stable result as baseline. */
export const DELTA_IDLE_PROMOTE_MS = 1200;

/** Monetary epsilon below which differences are treated as zero change. */
export const DELTA_EPSILON_USD = 0.005;

export function inputsSignature(input: EstimateInput): string {
  return `${input.facility_mw}|${input.current_utilization_pct}|${input.cooling_type}`;
}

/**
 * Pure deterministic calculation of annual financial loss delta vs. a baseline.
 * - Handles drop to `$0.00` (100% utilization) as `-100%` without falsy suppression.
 * - Handles rise from `$0.00` cleanly by setting `lossDeltaPct = null` (never `Infinity` or `NaN`).
 */
export function calculateLossDelta(
  baselineLossUsd: number,
  currentLossUsd: number,
  baselineRecoveryUsd = 0,
  currentRecoveryUsd = 0,
  baselineStrandedMw = 0,
  currentStrandedMw = 0
): EstimateDelta | null {
  if (!Number.isFinite(baselineLossUsd) || !Number.isFinite(currentLossUsd)) {
    return null;
  }

  const lossDeltaUsd = currentLossUsd - baselineLossUsd;
  if (Math.abs(lossDeltaUsd) <= DELTA_EPSILON_USD) {
    return null;
  }

  const lossDeltaPct =
    baselineLossUsd > DELTA_EPSILON_USD ? (lossDeltaUsd / baselineLossUsd) * 100 : null;

  return {
    lossDeltaUsd,
    lossDeltaPct,
    recoveryDeltaUsd: currentRecoveryUsd - baselineRecoveryUsd,
    strandedMwDelta: currentStrandedMw - baselineStrandedMw,
  };
}

export interface DeltaTrackerState {
  baseline: EstimateOutput | null;
  latest: EstimateOutput | null;
  lastChangedAt: number | null;
  delta: EstimateDelta | null;
}

export function createInitialDeltaTrackerState(): DeltaTrackerState {
  return {
    baseline: null,
    latest: null,
    lastChangedAt: null,
    delta: null,
  };
}

/**
 * Pure in-memory interaction tracker (EC-02 safe, zero localStorage, zero auto-hide timers):
 * 1. First valid response seeds `baseline` and `latest` with `delta = null`.
 * 2. Identical re-fetches (e.g. clicking submit without changing inputs) keep the visible `delta` intact.
 * 3. When a new input arrives after `>= idlePromoteMs` since the last change, the previous stable
 *    result is promoted as the new `baseline` before computing the new delta.
 * 4. During continuous bursts (`< idlePromoteMs`), `baseline` stays anchored to the start of the gesture.
 */
export function advanceDeltaTracker(
  state: DeltaTrackerState,
  next: EstimateOutput,
  nowMs: number,
  idlePromoteMs = DELTA_IDLE_PROMOTE_MS
): DeltaTrackerState {
  if (!state.baseline || !state.latest) {
    return {
      baseline: next,
      latest: next,
      lastChangedAt: nowMs,
      delta: null,
    };
  }

  if (inputsSignature(state.latest.inputs) === inputsSignature(next.inputs)) {
    return {
      ...state,
      latest: next,
    };
  }

  const isNewInteractionAfterIdle =
    state.lastChangedAt !== null && nowMs - state.lastChangedAt >= idlePromoteMs;
  const activeBaseline = isNewInteractionAfterIdle ? state.latest : state.baseline;

  // Financial honesty: changing facility_mw is a scale change, not an operational saving/loss.
  if (activeBaseline.inputs.facility_mw !== next.inputs.facility_mw) {
    return {
      baseline: next,
      latest: next,
      lastChangedAt: nowMs,
      delta: null,
    };
  }

  const rawDelta = calculateLossDelta(
    activeBaseline.outputs.annual_financial_loss_usd.central,
    next.outputs.annual_financial_loss_usd.central,
    activeBaseline.outputs.recoverable_value_usd.central,
    next.outputs.recoverable_value_usd.central,
    activeBaseline.outputs.stranded_capacity_mw.central,
    next.outputs.stranded_capacity_mw.central
  );

  const nextDelta: EstimateDelta | null = rawDelta
    ? { ...rawDelta, baselineInputs: activeBaseline.inputs }
    : null;

  return {
    baseline: activeBaseline,
    latest: next,
    lastChangedAt: nowMs,
    delta: nextDelta,
  };
}
