import type { CoolingType } from '../types/api';

const numberFmt = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });
const preciseFmt = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 4 });
const usdFixedFmt = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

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

export function formatNumber(value: number, maxDecimals = 2): string {
  if (maxDecimals > 2) {
    return preciseFmt.format(value);
  }
  return numberFmt.format(value);
}

/** Compact executive currency display (e.g., "$9,00 M", "$162,54 K") with consistent 2-decimal precision. */
export function formatCompactUsd(
  value: number,
  options?: { signed?: 'loss' | 'gain' | 'auto' }
): string {
  const abs = Math.abs(value);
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
    return value > 0 ? `+${formatted}` : value < 0 ? `-${formatted}` : formatted;
  }
  return value < 0 ? `-${formatted}` : formatted;
}

/** Consistent 2-decimal exact USD display for aligned financial tables and subtitles. */
export function formatExactUsd(value: number): string {
  return `US$ ${usdFixedFmt.format(value)}`;
}

/** Unified scenario table formatter: always 2 fixed decimals for USD metrics, clean tabular-nums. */
export function formatValueWithUnit(value: number, unit: string): string {
  if (unit.startsWith('USD')) {
    return `${usdFixedFmt.format(value)} ${formatUnit(unit)}`;
  }
  return `${numberFmt.format(value)} ${formatUnit(unit)}`;
}
