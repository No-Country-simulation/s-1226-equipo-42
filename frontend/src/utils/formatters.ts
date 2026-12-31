import type {
  CoolingType,
  DatasetStatus,
  EstimateInput,
  SensitivityItem,
} from '../types/api';

const numberFmt = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });
const preciseFmt = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 4 });
const usdFixedFmt = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const usdCompactMobileFmt = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});

export const PAYBACK_NOT_APPLICABLE_LABEL = 'No aplica';

export const COOLING_LABELS: Record<CoolingType, string> = {
  'air-cooled': 'Aire',
  hybrid: 'Híbrida',
  'liquid-cooled': 'Líquida',
};

export const UNIT_LABELS: Record<string, string> = {
  'USD/year': 'USD/año',
  'USD/MW-year': 'USD/MW-año',
  months: 'meses',
  ratio: 'ratio',
  '%': '%',
  MW: 'MW',
  'USD/kWh': 'USD/kWh',
  'USD/MW': 'USD/MW',
};

export function formatUnit(unit: string): string {
  return UNIT_LABELS[unit] || unit;
}

function safeFinite(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

export function formatNumber(value: number, maxDecimals = 2): string {
  const clean = safeFinite(value);
  if (maxDecimals > 2) {
    return preciseFmt.format(clean);
  }
  return numberFmt.format(clean);
}

/** Fixed 2-decimal formatter (e.g. 14.7 -> "14,70") preventing horizontal width jitter. */
export function formatFixedNumber(value: number): string {
  return usdFixedFmt.format(safeFinite(value));
}

/** Compact executive currency display (e.g., "$9,00 M", "$162,54 K") with consistent 2-decimal precision. */
export function formatCompactUsd(
  value: number,
  options?: { signed?: 'loss' | 'gain' | 'auto' }
): string {
  const clean = safeFinite(value);
  const abs = Math.abs(clean);
  let formatted: string;

  if (abs >= 1_000_000_000) {
    formatted = `$${usdFixedFmt.format(abs / 1_000_000_000)} B`;
  } else if (abs >= 1_000_000) {
    formatted = `$${usdFixedFmt.format(abs / 1_000_000)} M`;
  } else if (abs >= 10_000) {
    formatted = `$${usdFixedFmt.format(abs / 1_000)} K`;
  } else {
    formatted = `$${usdFixedFmt.format(abs)}`;
  }

  if (abs === 0) return '$0,00';
  if (options?.signed === 'loss') return `-${formatted}`;
  if (options?.signed === 'gain') return `+${formatted}`;
  if (options?.signed === 'auto') {
    return clean > 0 ? `+${formatted}` : clean < 0 ? `-${formatted}` : formatted;
  }
  return clean < 0 ? `-${formatted}` : formatted;
}

/** Consistent 2-decimal exact USD display for aligned financial tables and subtitles. */
export function formatExactUsd(value: number): string {
  return `US$ ${usdFixedFmt.format(safeFinite(value))}`;
}

/** Unified scenario table formatter: always 2 fixed decimals for USD metrics, clean tabular-nums. */
export function formatValueWithUnit(value: number, unit: string): string {
  const clean = safeFinite(value);
  if (unit.startsWith('USD')) {
    return `${usdFixedFmt.format(clean)} ${formatUnit(unit)}`;
  }
  return `${numberFmt.format(clean)} ${formatUnit(unit)}`;
}

/** Ultra-compact currency display for narrow mobile (< 640px) chart columns (e.g. "$27,8M", "$643K"). */
export function formatUltraCompactUsd(value: number): string {
  const clean = safeFinite(value);
  const abs = Math.abs(clean);
  if (abs === 0) return '$0';
  const sign = clean < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    return `${sign}$${usdCompactMobileFmt.format(abs / 1_000_000_000)}B`;
  }
  if (abs >= 1_000_000) {
    return `${sign}$${usdCompactMobileFmt.format(abs / 1_000_000)}M`;
  }
  if (abs >= 10_000) {
    return `${sign}$${usdCompactMobileFmt.format(abs / 1_000)}K`;
  }
  return `${sign}$${usdCompactMobileFmt.format(abs)}`;
}

/** Determine whether payback is not applicable (no recoverable value or zero payback). */
export function isPaybackNotApplicable(paybackMonths: number, recoverableUsd: number): boolean {
  return (
    !Number.isFinite(paybackMonths) ||
    !Number.isFinite(recoverableUsd) ||
    recoverableUsd <= 0 ||
    paybackMonths <= 0
  );
}

/** Format payback in months with 2 fixed decimals (e.g. "14,70 meses"). */
export function formatPaybackMonths(paybackMonths: number): string {
  return `${formatFixedNumber(paybackMonths)} meses`;
}

/** Format a scenario-table payback cell ("No aplica" when non-recoverable). */
export function formatPaybackCell(
  paybackMonths: number,
  recoverableUsd: number,
  unit: string
): string {
  if (isPaybackNotApplicable(paybackMonths, recoverableUsd)) {
    return PAYBACK_NOT_APPLICABLE_LABEL;
  }
  if (unit === 'months') {
    return formatPaybackMonths(paybackMonths);
  }
  return formatValueWithUnit(paybackMonths, unit);
}

/** Explicit notice identifying the last valid scenario when current inputs are invalid (VF-001). */
export function formatStaleScenarioBanner(inputs: EstimateInput): string {
  return `Entrada inválida — mostrando último escenario válido (${formatNumber(inputs.facility_mw)} MW · ${formatNumber(inputs.current_utilization_pct, 1)} % · ${COOLING_LABELS[inputs.cooling_type]}). Corregí los parámetros para recalcular.`;
}

export type SliderThermalPhase = 'gap' | 'thermal_plateau' | 'optimized';

/**
 * Three-state slider semantics aligned with the physical engine:
 * - 'gap': utilization < benchmarkCentral (coral)
 * - 'thermal_plateau': utilization >= benchmarkCentral with positive PUE thermal residual (amber)
 * - 'optimized': stranded capacity == 0 MW (emerald)
 */
export function resolveSliderThermalPhase(
  utilizationPct: number,
  benchmarkCentralPct: number,
  strandedMwCentral: number
): SliderThermalPhase {
  if (!Number.isFinite(strandedMwCentral) || strandedMwCentral <= 0) {
    return 'optimized';
  }
  if (Number.isFinite(utilizationPct) && utilizationPct >= benchmarkCentralPct) {
    return 'thermal_plateau';
  }
  return 'gap';
}

/** Explicit notice when offline contingency mock does not match current edited inputs. */
export function formatOfflineMismatchBanner(mockInputs: EstimateInput): string {
  return `Modo contingencia offline · Mostrando caso base de respaldo (${formatNumber(mockInputs.facility_mw)} MW · ${formatNumber(mockInputs.current_utilization_pct, 1)} % · ${COOLING_LABELS[mockInputs.cooling_type]}) hasta restablecer conexión.`;
}

export const CONFIDENCE_LABELS: Record<string, string> = {
  high: 'Alta',
  medium: 'Media',
  low: 'Baja',
  preliminary: 'Preliminar',
};

export const DATASET_STATUS_LABELS: Record<DatasetStatus, string> = {
  audited: 'Auditado',
  preliminary_seed: 'Semilla preliminar',
};

export function formatConfidence(confidence?: string | null): string {
  if (!confidence) return '';
  return CONFIDENCE_LABELS[confidence.toLowerCase()] || confidence;
}

export function formatDatasetStatus(status: DatasetStatus | string): string {
  return DATASET_STATUS_LABELS[status as DatasetStatus] || status;
}

/** Localize cooling enum tokens embedded in backend labels into clean Spanish copy. */
export function localizeCoolingText(text: string): string {
  return text
    .replace(/\bair-cooled\b/gi, 'Aire')
    .replace(/\bliquid-cooled\b/gi, 'Líquida')
    .replace(/\bhybrid\b/gi, 'Híbrida');
}

export type AssumptionsRevalidateStatus = 'fresh' | 'not_modified' | 'error';

/** User-facing status copy for the Assumptions "Revalidar" button. */
export function formatRevalidateFeedback(
  status: AssumptionsRevalidateStatus,
  datasetVersion?: string
): string {
  if (status === 'not_modified') {
    return 'Caché vigente · sin cambios (304)';
  }
  if (status === 'fresh') {
    return datasetVersion
      ? `Supuestos actualizados (v${datasetVersion})`
      : 'Supuestos actualizados';
  }
  return 'No se pudo revalidar el catálogo (se mantienen los datos cargados).';
}

/** Dynamic 1-line executive takeaway for the OAT Tornado chart. */
export function formatTornadoExecutiveSummary(items: SensitivityItem[]): string {
  if (!items.length) {
    return 'Sin variación económica en este escenario (capacidad varada = 0 MW).';
  }
  const ranked = [...items].sort(
    (a, b) =>
      Math.abs(b.high_output_usd - b.low_output_usd) -
        Math.abs(a.high_output_usd - a.low_output_usd) || a.rank - b.rank
  );
  const top = ranked[0];
  const spread = Math.max(top.impact_usd_delta, Math.abs(top.high_output_usd - top.low_output_usd));
  if (spread <= 0.005) {
    return 'Sin variación económica en este escenario (capacidad varada = 0 MW).';
  }
  const minUsd = Math.min(top.low_output_usd, top.high_output_usd);
  const maxUsd = Math.max(top.low_output_usd, top.high_output_usd);
  return `Principal palanca: ${localizeCoolingText(top.label)} mueve la pérdida anual en un rango de ${formatCompactUsd(spread)} (${formatCompactUsd(minUsd)} a ${formatCompactUsd(maxUsd)}).`;
}
