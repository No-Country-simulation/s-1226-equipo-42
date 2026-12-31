/**
 * Strict TypeScript contracts synchronized 1:1 with backend/core/schemas.py (post-PR #2).
 * Additive optional fields (region, confidence, limitations) are prepared for PR #3.
 */

export const MAX_FACILITY_MW = 1_000_000;
export const HIGH_FACILITY_WARNING_MW = 500;
export const LOW_FACILITY_WARNING_MW = 0.5;
export const EXPECTED_OAT_DRIVER_COUNT = 4;

export type ThemeMode = 'dark' | 'light';
export type CoolingType = 'air-cooled' | 'liquid-cooled' | 'hybrid';
export type AssumptionCoolingType = CoolingType | 'all';
export type ConfidenceLevel = 'preliminary' | 'low' | 'medium' | 'high';
export type DatasetStatus = 'preliminary_seed' | 'audited';

export interface EstimateInput {
  facility_mw: number;
  current_utilization_pct: number;
  cooling_type: CoolingType;
}

/** Alias aligned with backend API contract naming. */
export type EstimateRequest = EstimateInput;

export interface RangeValue {
  low: number;
  central: number;
  high: number;
  unit: string;
}

export interface EstimateOutputs {
  stranded_capacity_pct: RangeValue;
  stranded_capacity_mw: RangeValue;
  annual_financial_loss_usd: RangeValue;
  recoverable_value_usd: RangeValue;
  estimated_recovery_time_months: RangeValue;
}

export interface UtilizationBenchmarkKPI {
  current: number;
  benchmark_central: number;
  gap_pct: number;
  unit: string;
}

export interface EffectiveCapacityKPI {
  paid_mw: number;
  effective_central_mw: number;
  unit: string;
}

export interface EstimateKPIs {
  usd_per_mw_lost: RangeValue;
  utilization_vs_benchmark_pct: UtilizationBenchmarkKPI;
  effective_vs_paid_capacity_mw: EffectiveCapacityKPI;
}

export interface SensitivityItem {
  rank: number;
  assumption_id: string;
  variable: string;
  label: string;
  unit: string;
  low_input: number;
  central_input: number;
  high_input: number;
  low_output_usd: number;
  central_output_usd: number;
  high_output_usd: number;
  impact_usd_delta: number;
  explanation: string;
}

export interface EstimateOutput {
  model_version: string;
  dataset_version: string;
  dataset_status: DatasetStatus;
  assumptions_used: string[];
  inputs: EstimateInput;
  outputs: EstimateOutputs;
  kpis: EstimateKPIs;
  sensitivity: SensitivityItem[];
  warnings: string[];
}

/** Alias aligned with backend API contract naming. */
export type EstimateResponse = EstimateOutput;

export interface HealthResponse {
  status: 'ok';
  model_version: string;
  dataset_version: string;
  dataset_status: DatasetStatus;
  assumptions_loaded: number;
}

export interface DatasetMetadata {
  dataset_version: string;
  model_version: string;
  status: DatasetStatus;
  last_updated: string;
  maintainer: string;
  notes: string;
}

export interface AssumptionItem {
  id: string;
  variable: string;
  cooling_type: AssumptionCoolingType;
  low: number;
  central: number;
  high: number;
  unit: string;
  source: string;
  year: number;
  geography: string;
  /** Additive PR #3 readiness: optional regional breakdown label. */
  region?: string;
  confidence?: ConfidenceLevel | string;
  status: DatasetStatus;
  justification: string;
  limitations?: string;
}

export interface BenchmarkDataset {
  metadata: DatasetMetadata;
  assumptions: AssumptionItem[];
}

/** Alias aligned with backend API contract naming. */
export type AssumptionsResponse = BenchmarkDataset;

export interface ApiErrorDetail {
  field: string;
  code: string;
  message: string;
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    request_id?: string;
    details?: ApiErrorDetail[];
  };
}

/** Ephemeral in-memory comparison delta vs. immediately prior valid calculation (EC-02 safe). */
export interface EstimateDelta {
  lossDeltaUsd: number;
  lossDeltaPct: number | null;
  recoveryDeltaUsd: number;
  strandedMwDelta: number;
  baselineInputs?: EstimateInput;
}
