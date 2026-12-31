import { useState } from 'react';
import { CheckCircle2, ChevronDown, Database, Info, RefreshCw } from 'lucide-react';
import { GlowBentoGroup, GlowCard } from './ui/GlowBento';
import { WarmTooltip, WarmTooltipGroup } from './ui/WarmTooltip';
import {
  formatCompactUsd,
  formatConfidence,
  formatDatasetStatus,
  formatNumber,
  formatUnit,
} from '../utils/formatters';
import type { RevalidateFeedback } from '../hooks/useCalculator';
import type { AssumptionCoolingType, AssumptionItem, AssumptionsResponse } from '../types/api';

export interface AssumptionsAuditViewProps {
  assumptions: AssumptionsResponse | null;
  assumptionsLoading: boolean;
  assumptionsUsed: string[];
  activeDatasetVersion?: string;
  revalidateFeedback?: RevalidateFeedback | null;
  onRefresh?: () => void;
}

const ASSUMPTION_EXECUTIVE_LABELS: Record<string, string> = {
  pue_air_cooled: 'Eficiencia Térmica PUE (Aire)',
  pue_liquid_cooled: 'Eficiencia Térmica PUE (Líquida)',
  pue_hybrid: 'Eficiencia Térmica PUE (Híbrida)',
  utilization_benchmark_air: 'Benchmark de Utilización (Aire)',
  utilization_benchmark_liquid: 'Benchmark de Utilización (Líquida)',
  utilization_benchmark_hybrid: 'Benchmark de Utilización (Híbrida)',
  electricity_cost_kwh: 'Tarifa Eléctrica Industrial',
  annual_infra_cost_per_mw: 'Costo Anual de Infraestructura por MW',
  recoverable_share_pct: 'Fracción Recuperable de Capacidad Varada',
  recovery_implementation_cost_per_mw: 'Costo de Implementación de Recupero por MW',
};

const COOLING_SCOPE_LABELS: Record<AssumptionCoolingType, string> = {
  'air-cooled': 'Aire',
  'liquid-cooled': 'Líquida',
  hybrid: 'Híbrida',
  all: 'General',
};

function getExecutiveLabel(variable: string): string {
  return (
    ASSUMPTION_EXECUTIVE_LABELS[variable] ||
    variable
      .split('_')
      .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
      .join(' ')
  );
}

function formatAssumptionScalar(value: number, unit: string): string {
  if (unit === 'USD/MW-year' || unit === 'USD/MW') {
    return formatCompactUsd(value);
  }
  if (unit === 'USD/kWh') {
    return `$${formatNumber(value, 3)}`;
  }
  if (unit === '%') {
    return `${formatNumber(value, 1)}%`;
  }
  return formatNumber(value, 3);
}

function formatAssumptionRangeSummary(item: AssumptionItem): {
  central: string;
  range: string;
} {
  const unitSuffix =
    item.unit === 'USD/MW-year'
      ? '/MW-año'
      : item.unit === 'USD/MW'
        ? '/MW'
        : item.unit === 'USD/kWh'
          ? '/kWh'
          : item.unit === '%'
            ? ''
            : ` ${formatUnit(item.unit)}`;

  return {
    central: `${formatAssumptionScalar(item.central, item.unit)}${unitSuffix}`,
    range: `${formatAssumptionScalar(item.low, item.unit)}–${formatAssumptionScalar(item.high, item.unit)}`,
  };
}

/**
 * Auditable public assumptions catalog (RF8) backed by ETag/304 caching.
 * - Fixed desktop CSS Grid prevents 3-line collapse on long items (ASM-007/ASM-010).
 * - Executive Spanish labels in row headers; technical snake_case inside expanded details.
 * - Central column displays real central value + range instead of repeating preliminary_seed text.
 * - Discoverable `ASM-xxx ⓘ` pill with `cursor-help` triggers portal WarmTooltip (z-index: 9999).
 */
export function AssumptionsAuditView({
  assumptions,
  assumptionsLoading,
  assumptionsUsed,
  activeDatasetVersion,
  revalidateFeedback,
  onRefresh,
}: AssumptionsAuditViewProps) {
  const [filterMode, setFilterMode] = useState<'used' | 'all'>('used');
  const usedSet = new Set(assumptionsUsed);

  const visibleAssumptions = assumptions
    ? filterMode === 'used' && assumptionsUsed.length > 0
      ? assumptions.assumptions.filter((item) => usedSet.has(item.id))
      : assumptions.assumptions
    : [];

  return (
    <GlowBentoGroup>
      <GlowCard
        as="section"
        accent="neutral"
        id="assumptions-audit"
        aria-labelledby="assumptions-audit-title"
        className="p-5"
        style={{ color: 'var(--text-primary)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="assumptions-audit-title"
                className="flex items-center gap-2 text-base font-semibold"
                style={{ color: 'var(--text-primary)' }}
              >
                <Database
                  className="h-4 w-4 shrink-0"
                  style={{ color: 'var(--accent-neutral)' }}
                  aria-hidden="true"
                />
                Supuestos públicos auditables
              </h2>
              {assumptions && (
                <span
                  className="inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono-num text-[11px] font-semibold"
                  style={
                    assumptions.metadata.status === 'audited'
                      ? {
                          borderColor: 'var(--accent-recovery-border)',
                          backgroundColor: 'var(--accent-recovery-soft)',
                          color: 'var(--accent-recovery)',
                        }
                      : {
                          borderColor: 'var(--accent-warning-border)',
                          backgroundColor: 'var(--accent-warning-soft)',
                          color: 'var(--accent-warning)',
                        }
                  }
                >
                  {assumptions.metadata.dataset_version} ·{' '}
                  {formatDatasetStatus(assumptions.metadata.status)}
                </span>
              )}
            </div>
            {assumptions && (
              <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                Modelo v{assumptions.metadata.model_version} · Actualizado{' '}
                {assumptions.metadata.last_updated} · Pasá el cursor sobre cada código{' '}
                <span className="font-mono-num font-semibold">ASM</span> para vista rápida o
                expandí la fila.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {assumptions && assumptionsUsed.length > 0 && (
              <div
                className="inline-flex rounded-lg border p-0.5 text-xs"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--surface-subtle)',
                }}
                role="group"
                aria-label="Filtrar supuestos auditables"
              >
                <button
                  type="button"
                  aria-pressed={filterMode === 'used'}
                  onClick={() => setFilterMode('used')}
                  className="rounded-md px-2.5 py-1 font-medium transition"
                  style={
                    filterMode === 'used'
                      ? {
                          backgroundColor: 'var(--surface-primary)',
                          color: 'var(--text-primary)',
                          boxShadow: 'var(--shadow-card)',
                        }
                      : {
                          backgroundColor: 'transparent',
                          color: 'var(--text-secondary)',
                        }
                  }
                >
                  Usados aquí ({assumptionsUsed.length})
                </button>
                <button
                  type="button"
                  aria-pressed={filterMode === 'all'}
                  onClick={() => setFilterMode('all')}
                  className="rounded-md px-2.5 py-1 font-medium transition"
                  style={
                    filterMode === 'all'
                      ? {
                          backgroundColor: 'var(--surface-primary)',
                          color: 'var(--text-primary)',
                          boxShadow: 'var(--shadow-card)',
                        }
                      : {
                          backgroundColor: 'transparent',
                          color: 'var(--text-secondary)',
                        }
                  }
                >
                  Todos ({assumptions.assumptions.length})
                </button>
              </div>
            )}

            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={assumptionsLoading}
                className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-50"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--surface-secondary)',
                  color: 'var(--text-secondary)',
                }}
                title="Revalidar catálogo con ETag / If-None-Match"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${assumptionsLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                {assumptionsLoading ? 'Revalidando...' : 'Revalidar'}
              </button>
            )}
          </div>
        </div>

        {revalidateFeedback && (
          <p
            role="status"
            aria-live="polite"
            data-testid="revalidate-feedback"
            className="mt-2.5 rounded-lg border px-3 py-1.5 text-xs font-medium"
            style={
              revalidateFeedback.tone === 'error'
                ? {
                    borderColor: 'var(--accent-loss-border)',
                    backgroundColor: 'var(--accent-loss-soft)',
                    color: 'var(--accent-loss)',
                  }
                : {
                    borderColor: 'var(--accent-recovery-border)',
                    backgroundColor: 'var(--accent-recovery-soft)',
                    color: 'var(--accent-recovery)',
                  }
            }
          >
            {revalidateFeedback.message}
          </p>
        )}

        {assumptions ? (
          <>
            {assumptions.metadata.notes && (
              <details
                className="mt-3 rounded-lg border px-3 py-2 text-xs"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--surface-secondary)',
                }}
              >
                <summary
                  className="cursor-pointer font-medium"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Notas técnicas de auditoría del dataset
                </summary>
                <p
                  className="mt-2 leading-relaxed"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {assumptions.metadata.notes}
                </p>
              </details>
            )}

            {activeDatasetVersion &&
              assumptions.metadata.dataset_version !== activeDatasetVersion && (
                <p
                  role="status"
                  className="mt-3 rounded-lg border px-3 py-2 text-xs"
                  style={{
                    borderColor: 'var(--accent-warning-border)',
                    backgroundColor: 'var(--accent-warning-soft)',
                    color: 'var(--accent-warning)',
                  }}
                >
                  La versión de este catálogo ({assumptions.metadata.dataset_version}) difiere de la
                  versión del resultado mostrado ({activeDatasetVersion}).
                </p>
              )}

            {/* Column headers (desktop grid alignment) */}
            <div
              className="mt-4 hidden grid-cols-[auto_minmax(0,1.6fr)_minmax(0,1fr)_auto_auto] items-center gap-x-4 px-3 pb-1.5 text-[10.5px] font-semibold tracking-wide uppercase md:grid"
              style={{ color: 'var(--text-muted)' }}
              aria-hidden="true"
            >
              <span className="w-[82px]">Código</span>
              <span>Supuesto</span>
              <span className="text-right">Central · Rango</span>
              <span className="w-[62px] text-center">Alcance</span>
              <span className="w-4" />
            </div>

            <WarmTooltipGroup openDelayMs={400} warmWindowMs={600}>
              <div className="space-y-2">
                {visibleAssumptions.map((item) => {
                  const isUsed = usedSet.has(item.id);
                  const regionLabel = item.region || item.geography;
                  const executiveTitle = getExecutiveLabel(item.variable);
                  const formatted = formatAssumptionRangeSummary(item);

                  return (
                    <details
                      key={item.id}
                      className="group rounded-lg border p-3 text-xs transition"
                      style={{
                        borderColor: isUsed ? 'var(--border-strong)' : 'var(--border-subtle)',
                        backgroundColor: isUsed
                          ? 'var(--surface-primary)'
                          : 'var(--surface-secondary)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <summary
                        className="grid cursor-pointer list-none grid-cols-1 items-center gap-x-4 gap-y-2 font-medium md:grid-cols-[auto_minmax(0,1.6fr)_minmax(0,1fr)_auto_auto] [&::-webkit-details-marker]:hidden"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {/* Col 1: Discoverable ASM-xxx ⓘ pill with Portal WarmTooltip */}
                        <div className="flex items-center gap-2">
                          <WarmTooltip
                            align="left"
                            content={
                              <span className="block space-y-1">
                                <span
                                  className="block font-semibold"
                                  style={{ color: 'var(--tooltip-text)' }}
                                >
                                  {item.id} · {executiveTitle}
                                </span>
                                <span className="block" style={{ color: 'var(--tooltip-muted)' }}>
                                  {item.justification}
                                </span>
                                <span
                                  className="block font-mono-num text-[10px]"
                                  style={{ color: 'var(--tooltip-muted)' }}
                                >
                                  Central: {formatted.central} (rango {formatted.range}) ·{' '}
                                  {item.year}
                                </span>
                                <span
                                  className="block text-[10px]"
                                  style={{ color: 'var(--tooltip-muted)' }}
                                >
                                  Fuente: {item.source}
                                </span>
                              </span>
                            }
                          >
                            <span
                              className="inline-flex w-[82px] cursor-help items-center justify-center gap-1 rounded-md border px-2 py-0.5 font-mono-num text-[11px] font-semibold"
                              style={{
                                borderColor: 'var(--accent-neutral-border)',
                                backgroundColor: 'var(--accent-neutral-soft)',
                                color: 'var(--accent-neutral)',
                              }}
                            >
                              <span>{item.id}</span>
                              <Info className="h-3 w-3 shrink-0" aria-hidden="true" />
                            </span>
                          </WarmTooltip>
                        </div>

                        {/* Col 2: Executive Spanish label only (zero snake_case clutter) */}
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className="min-w-0 truncate font-semibold"
                            style={{ color: 'var(--text-primary)' }}
                            title={executiveTitle}
                          >
                            {executiveTitle}
                          </span>
                          {isUsed && (
                            <span
                              className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold"
                              style={{
                                borderColor: 'var(--accent-recovery-border)',
                                backgroundColor: 'var(--accent-recovery-soft)',
                                color: 'var(--accent-recovery)',
                              }}
                            >
                              <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
                              Activo
                            </span>
                          )}
                        </div>

                        {/* Col 3: Real central value + range in tabular-nums */}
                        <div className="min-w-0 font-mono-num text-left whitespace-nowrap md:text-right">
                          <strong style={{ color: 'var(--text-primary)' }}>
                            {formatted.central}
                          </strong>
                          <span className="ml-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            · rango {formatted.range}
                          </span>
                        </div>

                        {/* Col 4: Cooling scope badge */}
                        <span
                          className="inline-flex w-fit items-center justify-center rounded-md border px-2 py-0.5 text-[10.5px] font-medium md:w-[62px]"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            backgroundColor: 'var(--surface-secondary)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          {COOLING_SCOPE_LABELS[item.cooling_type]}
                        </span>

                        {/* Col 5: Rotating chevron */}
                        <ChevronDown
                          className="hidden h-4 w-4 shrink-0 transition-transform duration-200 group-open:rotate-180 md:block"
                          style={{ color: 'var(--text-muted)' }}
                          aria-hidden="true"
                        />
                      </summary>

                      <div
                        className="mt-2.5 max-w-4xl space-y-2.5 border-t pt-3"
                        style={{
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <div
                          className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <span>
                            Clave técnica:{' '}
                            <code
                              className="font-mono-num"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              {item.variable}
                            </code>
                          </span>
                          <span>
                            Rango exacto:{' '}
                            <strong
                              className="font-mono-num"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              {formatNumber(item.low, 3)} / {formatNumber(item.central, 3)} /{' '}
                              {formatNumber(item.high, 3)} {formatUnit(item.unit)}
                            </strong>
                          </span>
                          {regionLabel && (
                            <span>
                              Región / Geografía:{' '}
                              <strong style={{ color: 'var(--text-secondary)' }}>
                                {regionLabel}
                              </strong>
                            </span>
                          )}
                          <span>
                            Año:{' '}
                            <strong style={{ color: 'var(--text-secondary)' }}>{item.year}</strong>
                          </span>
                          {item.confidence && (
                            <span>
                              Confianza:{' '}
                              <strong style={{ color: 'var(--text-secondary)' }}>
                                {formatConfidence(item.confidence)}
                              </strong>
                            </span>
                          )}
                          <span>
                            Estado:{' '}
                            <strong style={{ color: 'var(--text-secondary)' }}>
                              {formatDatasetStatus(item.status)}
                            </strong>
                          </span>
                        </div>
                        <div
                          className="space-y-2 border-t pt-2 leading-relaxed"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <p>
                            <strong style={{ color: 'var(--text-primary)' }}>Fuente:</strong>{' '}
                            {item.source}
                          </p>
                          <p>
                            <strong style={{ color: 'var(--text-primary)' }}>Justificación:</strong>{' '}
                            {item.justification}
                          </p>
                          {item.limitations && (
                            <p>
                              <strong style={{ color: 'var(--text-primary)' }}>Limitaciones:</strong>{' '}
                              {item.limitations}
                            </p>
                          )}
                        </div>
                      </div>
                    </details>
                  );
                })}
              </div>
            </WarmTooltipGroup>
          </>
        ) : (
          <div aria-live="polite" className="mt-3">
            {assumptionsLoading ? (
              <div className="space-y-2">
                <div className="ns-skeleton h-4 w-2/3" />
                <div className="ns-skeleton h-10 w-full" />
                <div className="ns-skeleton h-10 w-full" />
              </div>
            ) : (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                No se pudo obtener el catálogo desde la API. Conectá el backend para consultar
                fuentes y supuestos en vivo.
              </p>
            )}
          </div>
        )}
      </GlowCard>
    </GlowBentoGroup>
  );
}
