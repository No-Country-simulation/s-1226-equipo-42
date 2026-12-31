import { memo } from 'react';
import { ArrowRight, BarChart3, CheckCircle2, Info } from 'lucide-react';
import { GlowBentoGroup, GlowCard } from './ui/GlowBento';
import { WarmTooltip, WarmTooltipGroup } from './ui/WarmTooltip';
import {
  formatCompactUsd,
  formatExactUsd,
  formatNumber,
  formatTornadoExecutiveSummary,
  formatUnit,
  localizeCoolingText,
} from '../utils/formatters';
import type { SensitivityItem } from '../types/api';

export interface SensitivityTornadoProps {
  items: SensitivityItem[];
  assumptionsUsedCount: number;
  isProvisional?: boolean;
  onInspectAssumptions?: () => void;
}

/**
 * Question 03: "¿Qué variables tienen mayor impacto?"
 * True-scale divergent Tornado chart: all 4 drivers share a single `globalMaxAbsImpact`
 * and fixed-width bar tracks so a 12x stronger driver renders 12x wider (real funnel shape).
 */
export const SensitivityTornado = memo(function SensitivityTornado({
  items,
  assumptionsUsedCount,
  isProvisional = false,
  onInspectAssumptions,
}: SensitivityTornadoProps) {
  const enriched = items
    .map((item) => {
      const lowDelta = item.low_output_usd - item.central_output_usd;
      const highDelta = item.high_output_usd - item.central_output_usd;
      const totalSpan = Math.abs(item.high_output_usd - item.low_output_usd);
      const lowPct = item.central_output_usd > 0 ? (lowDelta / item.central_output_usd) * 100 : 0;
      const highPct = item.central_output_usd > 0 ? (highDelta / item.central_output_usd) * 100 : 0;
      return {
        ...item,
        label: localizeCoolingText(item.label),
        lowDelta,
        highDelta,
        totalSpan,
        lowPct,
        highPct,
      };
    })
    .sort((a, b) => b.totalSpan - a.totalSpan || a.rank - b.rank);

  const executiveSummary = formatTornadoExecutiveSummary(items);
  const isZeroImpact = enriched.every((item) => item.totalSpan <= 0.005);

  // Single global maximum across all 4 drivers (left & right wings) for exact visual proportion
  const globalMaxAbsImpact = Math.max(
    1,
    ...enriched.flatMap((item) => [Math.abs(item.lowDelta), Math.abs(item.highDelta)])
  );

  return (
    <section aria-labelledby="section-q3-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono-num text-xs font-semibold text-[var(--text-muted)]">03 ·</span>
          <h2
            id="section-q3-title"
            className="text-base font-semibold tracking-tight text-[var(--text-primary)]"
          >
            ¿Qué variables tienen mayor impacto?
          </h2>
        </div>
        {isProvisional && (
          <span
            data-testid="tornado-provisional-notice"
            aria-live="polite"
            className="inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold"
            style={{
              borderColor: 'var(--accent-warning-border)',
              backgroundColor: 'var(--accent-warning-soft)',
              color: 'var(--accent-warning)',
            }}
          >
            Sensibilidad del último cálculo confirmado · se actualiza al confirmar
          </span>
        )}
      </div>

      <GlowBentoGroup>
        <GlowCard accent="neutral" className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <BarChart3
                className="h-4 w-4 shrink-0"
                style={{ color: 'var(--accent-neutral)' }}
                aria-hidden="true"
              />
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                Análisis de sensibilidad (Tornado) · Impacto proporcional en pérdida anual (USD/año)
              </h3>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-sm"
                  style={{ backgroundColor: 'var(--accent-recovery-strong)' }}
                  aria-hidden="true"
                />
                Escenario bajo (menor pérdida)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-sm"
                  style={{ backgroundColor: 'var(--accent-loss-strong)' }}
                  aria-hidden="true"
                />
                Escenario alto (mayor pérdida)
              </span>
            </div>
          </div>

          {/* Dynamic 1-line executive takeaway */}
          <p
            data-testid="tornado-executive-summary"
            className="mt-3 rounded-lg border px-3 py-2 text-xs font-medium text-[var(--text-primary)]"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--surface-secondary)',
            }}
          >
            {executiveSummary}
          </p>

          {/* Divergent Tornado Bars (or compact zero-impact state when stranded capacity = 0 MW) */}
          <div className={`transition-opacity ${isProvisional ? 'opacity-75' : ''}`}>
          {isZeroImpact ? (
            <div
              data-testid="tornado-zero-state"
              className="mt-4 flex items-center gap-3 rounded-lg border px-4 py-3 text-xs"
              style={{
                borderColor: 'var(--accent-recovery-border)',
                backgroundColor: 'var(--accent-recovery-soft)',
                color: 'var(--text-primary)',
              }}
            >
              <CheckCircle2
                className="h-4 w-4 shrink-0"
                style={{ color: 'var(--accent-recovery)' }}
                aria-hidden="true"
              />
              <p className="text-[var(--text-secondary)]">
                Los {enriched.length} drivers OAT tienen impacto{' '}
                <strong className="font-mono-num text-[var(--text-primary)]">$0,00</strong> porque
                no existe capacidad varada en este escenario.
              </p>
            </div>
          ) : (
            <WarmTooltipGroup openDelayMs={400} warmWindowMs={600}>
              <div
                className="mt-5 space-y-3"
                role="list"
                aria-label="Drivers de sensibilidad ordenados por impacto"
              >
              {enriched.map((item, idx) => {
                const absLow = Math.abs(item.lowDelta);
                const absHigh = Math.abs(item.highDelta);
                const leftWidthPct = absLow > 0 ? (absLow / globalMaxAbsImpact) * 100 : 0;
                const rightWidthPct = absHigh > 0 ? (absHigh / globalMaxAbsImpact) * 100 : 0;

                return (
                  <div
                    key={item.variable}
                    role="listitem"
                    className="grid grid-cols-1 items-center gap-2 lg:grid-cols-12 lg:gap-3"
                  >
                    {/* Driver label + Portal WarmTooltip */}
                    <div className="flex items-center justify-between gap-2 lg:col-span-4 lg:justify-end lg:text-right">
                      <WarmTooltip
                        align="left"
                        content={
                          <span className="block space-y-1">
                            <span
                              className="block font-semibold"
                              style={{ color: 'var(--tooltip-text)' }}
                            >
                              #{idx + 1} {item.label} ({item.assumption_id})
                            </span>
                            <span className="block" style={{ color: 'var(--tooltip-muted)' }}>
                              {item.explanation}
                            </span>
                            <span
                              className="block font-mono-num text-[10px]"
                              style={{ color: 'var(--tooltip-muted)' }}
                            >
                              Rango: {formatNumber(item.low_input, 3)} –{' '}
                              {formatNumber(item.high_input, 3)} {formatUnit(item.unit)} · Amplitud:{' '}
                              {formatExactUsd(item.impact_usd_delta)}
                            </span>
                          </span>
                        }
                      >
                        <button
                          type="button"
                          className="inline-flex items-center gap-1.5 text-left text-xs font-medium text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 lg:text-right"
                        >
                          <span>{item.label}</span>
                          <Info
                            className="h-3 w-3 shrink-0 text-[var(--text-muted)]"
                            aria-hidden="true"
                          />
                        </button>
                      </WarmTooltip>
                      <span className="font-mono-num shrink-0 text-[11px] text-[var(--text-muted)]">
                        {item.assumption_id}
                      </span>
                    </div>

                    {/* Proportional Divergent Axis: symmetric fixed-label + 1fr bar tracks */}
                    <div className="grid min-w-0 grid-cols-2 items-center lg:col-span-8">
                      {/* Left wing: fixed label column + uniform 1fr bar track aligned to center axis */}
                      <div
                        className="grid min-w-0 grid-cols-[minmax(0,72px)_1fr] items-center gap-1.5 border-r pr-1 sm:grid-cols-[minmax(0,144px)_1fr] sm:gap-2"
                        style={{ borderColor: 'var(--border-strong)' }}
                      >
                        <span className="font-mono-num truncate text-right text-[10.5px] text-[var(--text-secondary)] sm:text-[11px]">
                          {formatCompactUsd(item.lowDelta, { signed: 'auto' })}
                          <span className="hidden text-[var(--text-muted)] sm:inline">
                            {' '}
                            ({formatNumber(item.lowPct, 1)}%)
                          </span>
                        </span>
                        <div className="flex h-5 min-w-0 w-full items-center justify-end">
                          <div
                            className="ns-bar-smooth h-4 rounded-l"
                            style={{
                              width: `${leftWidthPct}%`,
                              minWidth: absLow > 0 ? '2px' : '0px',
                              backgroundColor: 'var(--accent-recovery-strong)',
                            }}
                          />
                        </div>
                      </div>

                      {/* Right wing: uniform 1fr bar track aligned to center axis + fixed label column */}
                      <div className="grid min-w-0 grid-cols-[1fr_minmax(0,72px)] items-center gap-1.5 pl-1 sm:grid-cols-[1fr_minmax(0,144px)] sm:gap-2">
                        <div className="flex h-5 min-w-0 w-full items-center justify-start">
                          <div
                            className="ns-bar-smooth h-4 rounded-r"
                            style={{
                              width: `${rightWidthPct}%`,
                              minWidth: absHigh > 0 ? '2px' : '0px',
                              backgroundColor: 'var(--accent-loss-strong)',
                            }}
                          />
                        </div>
                        <span className="font-mono-num truncate text-left text-[10.5px] text-[var(--text-secondary)] sm:text-[11px]">
                          {formatCompactUsd(item.highDelta, { signed: 'auto' })}
                          <span className="hidden text-[var(--text-muted)] sm:inline">
                            {' '}
                            (+{formatNumber(Math.abs(item.highPct), 1)}%)
                          </span>
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
              </div>
            </WarmTooltipGroup>
          )}
          </div>

          {/* Expandable technical audit details per driver */}
          <div
            className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t pt-3.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <details className="text-xs text-[var(--text-secondary)]">
              <summary className="cursor-pointer font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                Ver detalle técnico de los {enriched.length} drivers OAT
              </summary>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {enriched.map((item, idx) => (
                  <div
                    key={item.variable}
                    className="rounded-lg border p-3"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--surface-secondary)',
                    }}
                  >
                    <p className="font-semibold text-[var(--text-primary)]">
                      #{idx + 1} {item.label}{' '}
                      <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                        ({item.assumption_id})
                      </span>
                    </p>
                    <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                      {item.explanation}
                    </p>
                    <p className="mt-1.5 font-mono-num text-[11px] text-[var(--text-muted)]">
                      Input: {formatNumber(item.low_input, 3)} /{' '}
                      {formatNumber(item.central_input, 3)} / {formatNumber(item.high_input, 3)}{' '}
                      {formatUnit(item.unit)} · Amplitud: {formatExactUsd(item.impact_usd_delta)}
                    </p>
                  </div>
                ))}
              </div>
            </details>

            {onInspectAssumptions && (
              <button
                type="button"
                onClick={onInspectAssumptions}
                className="inline-flex items-center gap-1 text-xs font-medium transition hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{ color: 'var(--accent-neutral)' }}
              >
                Ver los {assumptionsUsedCount} supuestos auditables
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Wrap table in a block sr-only container so Chromium `display: table` cannot widen scrollWidth */}
          <div className="sr-only">
            <table>
              <caption>Sensibilidad One-at-a-Time (OAT) sobre pérdida anual</caption>
              <thead>
                <tr>
                  <th>Ranking</th>
                  <th>Supuesto</th>
                  <th>ID</th>
                  <th>Desvío bajo (USD)</th>
                  <th>Desvío alto (USD)</th>
                  <th>Amplitud total (USD)</th>
                </tr>
              </thead>
              <tbody>
                {enriched.map((item, idx) => (
                  <tr key={item.variable}>
                    <td>#{idx + 1}</td>
                    <td>{item.label}</td>
                    <td>{item.assumption_id}</td>
                    <td>{formatExactUsd(item.lowDelta)}</td>
                    <td>{formatExactUsd(item.highDelta)}</td>
                    <td>{formatExactUsd(item.impact_usd_delta)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </GlowCard>
      </GlowBentoGroup>
    </section>
  );
});
