import type { EstimateOutput, RangeValue, SensitivityItem } from '../types/api';

function safeNum(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function isFiniteRange(range: unknown): range is RangeValue {
  if (!range || typeof range !== 'object') return false;
  const r = range as Record<string, unknown>;
  return (
    typeof r.low === 'number' &&
    Number.isFinite(r.low) &&
    typeof r.central === 'number' &&
    Number.isFinite(r.central) &&
    typeof r.high === 'number' &&
    Number.isFinite(r.high) &&
    typeof r.unit === 'string'
  );
}

/** Strict runtime type-guard verifying a backend 0% anchor before storing in LRU cache. */
export function isValidEstimateAnchor(candidate: unknown): candidate is EstimateOutput {
  if (!candidate || typeof candidate !== 'object') return false;
  const data = candidate as EstimateOutput;
  if (!data.inputs || !data.outputs || !data.kpis || !Array.isArray(data.sensitivity)) {
    return false;
  }
  if (
    !Number.isFinite(data.inputs.facility_mw) ||
    data.inputs.facility_mw <= 0 ||
    !Number.isFinite(data.inputs.current_utilization_pct)
  ) {
    return false;
  }
  return (
    isFiniteRange(data.outputs.stranded_capacity_pct) &&
    isFiniteRange(data.outputs.stranded_capacity_mw) &&
    isFiniteRange(data.outputs.annual_financial_loss_usd) &&
    isFiniteRange(data.outputs.recoverable_value_usd) &&
    isFiniteRange(data.outputs.estimated_recovery_time_months) &&
    isFiniteRange(data.kpis.usd_per_mw_lost) &&
    Number.isFinite(data.kpis.utilization_vs_benchmark_pct?.benchmark_central) &&
    Number.isFinite(data.kpis.effective_vs_paid_capacity_mw?.paid_mw)
  );
}

function round2(value: number): number {
  const clean = safeNum(value, 0);
  return Math.round((clean + Number.EPSILON) * 100) / 100;
}

function roundAdaptive(value: number, maxBound: number): number {
  const clean = safeNum(value, 0);
  if (Number.isFinite(maxBound) && maxBound > 0 && maxBound < 0.1) {
    return Math.round((clean + Number.EPSILON) * 1e8) / 1e8;
  }
  return round2(clean);
}

function clampMonotonic(
  low: number,
  central: number,
  high: number,
  maxBound?: number
): [number, number, number] {
  const cap = maxBound !== undefined && Number.isFinite(maxBound) ? Math.max(0, maxBound) : Infinity;
  const l = Math.min(Math.max(0, safeNum(low, 0)), cap);
  const c = Math.min(Math.max(l, safeNum(central, l)), cap);
  const h = Math.min(Math.max(c, safeNum(high, c)), cap);
  return [l, c, h];
}

function extractUtilBenchTriplet(anchor0: EstimateOutput): [number, number, number] {
  const utilDriver = anchor0.sensitivity.find((item) =>
    item.variable.startsWith('utilization_benchmark_')
  );
  if (utilDriver) {
    return [utilDriver.low_input, utilDriver.central_input, utilDriver.high_input];
  }
  const fallback = anchor0.kpis.utilization_vs_benchmark_pct.benchmark_central;
  return [fallback, fallback, fallback];
}

/**
 * Pure 60fps preview interpolation strictly derived from a backend-authoritative `0 %` anchor
 * for the exact same `(facility_mw, cooling_type)` pair.
 *
 * Zero domain formulas (PUE, electricity tariff, idle power ratio, infra cost) are duplicated:
 * every tier scales linearly from `anchor0` outputs and preserves `latestSensitivity` until the
 * authoritative `POST /api/v1/estimate` confirmation arrives.
 */
export function interpolateEstimateFromAnchor(
  anchor0: EstimateOutput,
  utilizationPct: number,
  latestSensitivity?: SensitivityItem[]
): EstimateOutput {
  const u = Number.isFinite(utilizationPct) ? Math.max(0, Math.min(100, utilizationPct)) : 0;
  const facilityMw = Math.max(0, safeNum(anchor0.inputs.facility_mw, 0));
  const maxUnusedPct = Math.max(0, 100 - u);

  const [utilLow, utilCentral, utilHigh] = extractUtilBenchTriplet(anchor0);
  const anchorPct = anchor0.outputs.stranded_capacity_pct;
  const anchorLoss = anchor0.outputs.annual_financial_loss_usd;
  const anchorRec = anchor0.outputs.recoverable_value_usd;
  const anchorPayback = anchor0.outputs.estimated_recovery_time_months;
  const anchorUsdPerMw = anchor0.kpis.usd_per_mw_lost;

  // Thermal overhead per tier is implicitly encoded in anchor0 (stranded_pct(0) - util_bench)
  const thermalLow = Math.max(0, anchorPct.low - utilLow);
  const thermalCentral = Math.max(0, anchorPct.central - utilCentral);
  const thermalHigh = Math.max(0, anchorPct.high - utilHigh);

  const rawPctLow = Math.min(Math.max(0, utilLow - u) + thermalLow, maxUnusedPct);
  const rawPctCentral = Math.min(Math.max(0, utilCentral - u) + thermalCentral, maxUnusedPct);
  const rawPctHigh = Math.min(Math.max(0, utilHigh - u) + thermalHigh, maxUnusedPct);
  const [pctLow, pctCentral, pctHigh] = clampMonotonic(
    rawPctLow,
    rawPctCentral,
    rawPctHigh,
    maxUnusedPct
  );

  const ratioLow = anchorPct.low > 0 ? pctLow / anchorPct.low : 0;
  const ratioCentral = anchorPct.central > 0 ? pctCentral / anchorPct.central : 0;
  const ratioHigh = anchorPct.high > 0 ? pctHigh / anchorPct.high : 0;

  const rawMwLow = facilityMw * (pctLow / 100);
  const rawMwCentral = facilityMw * (pctCentral / 100);
  const rawMwHigh = facilityMw * (pctHigh / 100);
  const [mwLow, mwCentral, mwHigh] = clampMonotonic(rawMwLow, rawMwCentral, rawMwHigh, facilityMw);

  const [lossLow, lossCentral, lossHigh] = clampMonotonic(
    anchorLoss.low * ratioLow,
    anchorLoss.central * ratioCentral,
    anchorLoss.high * ratioHigh
  );

  const [recLow, recCentral, recHigh] = clampMonotonic(
    Math.min(lossLow, anchorRec.low * ratioLow),
    Math.min(lossCentral, anchorRec.central * ratioCentral),
    Math.min(lossHigh, anchorRec.high * ratioHigh)
  );

  let paybackRange: RangeValue;
  if (recHigh <= 0) {
    paybackRange = { low: 0, central: 0, high: 0, unit: anchorPayback.unit };
  } else if (recCentral <= 0) {
    paybackRange = { low: 0, central: 0, high: anchorPayback.high, unit: anchorPayback.unit };
  } else {
    paybackRange = { ...anchorPayback };
  }

  const strandedPctRange: RangeValue = {
    low: roundAdaptive(pctLow, maxUnusedPct),
    central: roundAdaptive(pctCentral, maxUnusedPct),
    high: roundAdaptive(pctHigh, maxUnusedPct),
    unit: anchorPct.unit,
  };

  const strandedMwRange: RangeValue = {
    low: roundAdaptive(mwLow, facilityMw),
    central: roundAdaptive(mwCentral, facilityMw),
    high: roundAdaptive(mwHigh, facilityMw),
    unit: anchor0.outputs.stranded_capacity_mw.unit,
  };

  const annualLossRange: RangeValue = {
    low: round2(lossLow),
    central: round2(lossCentral),
    high: round2(lossHigh),
    unit: anchorLoss.unit,
  };

  const recoverableRange: RangeValue = {
    low: Math.min(annualLossRange.low, round2(recLow)),
    central: Math.min(annualLossRange.central, round2(recCentral)),
    high: Math.min(annualLossRange.high, round2(recHigh)),
    unit: anchorRec.unit,
  };

  const usdPerMwRange: RangeValue = {
    low: ratioLow > 0 ? anchorUsdPerMw.low : 0,
    central: ratioCentral > 0 ? anchorUsdPerMw.central : 0,
    high: ratioHigh > 0 ? anchorUsdPerMw.high : 0,
    unit: anchorUsdPerMw.unit,
  };

  const benchmarkCentral = anchor0.kpis.utilization_vs_benchmark_pct.benchmark_central;
  const effectiveRaw = Math.max(0, facilityMw - mwCentral);
  const effectiveCentral =
    facilityMw >= 0.1
      ? Math.min(facilityMw, round2(effectiveRaw))
      : Math.min(facilityMw, roundAdaptive(effectiveRaw, facilityMw));

  return {
    ...anchor0,
    inputs: {
      ...anchor0.inputs,
      current_utilization_pct: u,
    },
    outputs: {
      stranded_capacity_pct: strandedPctRange,
      stranded_capacity_mw: strandedMwRange,
      annual_financial_loss_usd: annualLossRange,
      recoverable_value_usd: recoverableRange,
      estimated_recovery_time_months: paybackRange,
    },
    kpis: {
      usd_per_mw_lost: usdPerMwRange,
      utilization_vs_benchmark_pct: {
        current: round2(u),
        benchmark_central: benchmarkCentral,
        gap_pct: round2(u - benchmarkCentral),
        unit: anchor0.kpis.utilization_vs_benchmark_pct.unit,
      },
      effective_vs_paid_capacity_mw: {
        paid_mw: facilityMw,
        effective_central_mw: effectiveCentral,
        unit: anchor0.kpis.effective_vs_paid_capacity_mw.unit,
      },
    },
    sensitivity: latestSensitivity ?? anchor0.sensitivity,
  };
}
