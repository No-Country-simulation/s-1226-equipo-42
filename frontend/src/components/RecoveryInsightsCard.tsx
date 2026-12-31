import { memo } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { CountUpValue } from './ui/CountUpValue';
import { GlowBentoGroup, GlowCard } from './ui/GlowBento';
import {
  COOLING_LABELS,
  PAYBACK_NOT_APPLICABLE_LABEL,
  formatCompactUsd,
  formatExactUsd,
  formatFixedNumber,
  formatNumber,
  formatUltraCompactUsd,
  isPaybackNotApplicable,
} from '../utils/formatters';
import type { EstimateOutput } from '../types/api';

export interface ScenarioComparisonChartProps {
  data: EstimateOutput;
  /** Optional 0% anchor ceiling (USD/year) so bars physically rise/fall like a live equalizer. */
  scaleCeilingUsd?: number;
  className?: string;
}

/**
 * Pure HTML/CSS grouped bar chart with fixed typographic scale (11px-12px) regardless of container
 * width — never stretches SVG text or clips labels in wide `Escenarios` view.
 * Includes a deliberate optimized state when all scenarios are `$0,00` (100% utilization).
 */
export function ScenarioComparisonChart({
  data,
  scaleCeilingUsd,
  className = '',
}: ScenarioComparisonChartProps) {
  const { outputs } = data;
  const loss = outputs.annual_financial_loss_usd;
  const recovery = outputs.recoverable_value_usd;

  const scenarios = [
    { key: 'low', label: 'Bajo', loss: loss.low, recovery: recovery.low },
    { key: 'central', label: 'Central', loss: loss.central, recovery: recovery.central },
    { key: 'high', label: 'Alto', loss: loss.high, recovery: recovery.high },
  ] as const;

  const isZeroState = loss.high <= 0 && recovery.high <= 0;
  const safeCeiling =
    scaleCeilingUsd !== undefined && Number.isFinite(scaleCeilingUsd) ? scaleCeilingUsd : 0;
  const localMax = Math.max(
    1,
    Number.isFinite(loss.high) ? loss.high : 0,
    Number.isFinite(recovery.high) ? recovery.high : 0
  );
  const maxChartValue = Math.max(localMax, safeCeiling);

  return (
    <GlowCard
      accent="neutral"
      className={`flex flex-col justify-between px-3 py-3.5 sm:p-4 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-[var(--text-secondary)]">
          Pérdida vs. Valor recuperable por escenario
        </h3>
        <div className="flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: 'var(--accent-loss-strong)' }}
              aria-hidden="true"
            />
            Pérdida anual
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: 'var(--accent-recovery-strong)' }}
              aria-hidden="true"
            />
            Valor recuperable
          </span>
        </div>
      </div>

      {isZeroState ? (
        <div className="mx-auto mt-4 flex h-[196px] w-full max-w-[680px] flex-col justify-between">
          <div className="flex flex-1 items-center justify-center">
            <div
              className="inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold"
              style={{
                borderColor: 'var(--accent-recovery-border)',
                backgroundColor: 'var(--accent-recovery-soft)',
                color: 'var(--accent-recovery)',
              }}
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              Capacidad optimizada · $0,00 pérdida estimada
            </div>
          </div>

          <div
            className="grid grid-cols-3 gap-4 border-t pt-2.5 text-center tabular-nums"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {scenarios.map((scenario) => (
              <div key={scenario.key} className="space-y-0.5">
                <p className="font-mono-num text-xs font-semibold text-[var(--text-secondary)]">
                  $0,00
                </p>
                <p
                  className={`text-xs ${
                    scenario.key === 'central'
                      ? 'font-bold text-[var(--text-primary)]'
                      : 'font-medium text-[var(--text-muted)]'
                  }`}
                >
                  {scenario.label}
                </p>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div
          className="mx-auto mt-4 w-full max-w-[680px]"
          role="img"
          aria-label="Gráfico de barras agrupadas comparando pérdida anual y valor recuperable en escenarios bajo, central y alto"
        >
          {/* Fixed-height bar plot area with subtle gridlines */}
          <div className="relative h-[156px] w-full pt-5">
            {/* Subtle horizontal reference lines */}
            <div
              className="pointer-events-none absolute inset-x-0 top-5 bottom-0 flex flex-col justify-between"
              aria-hidden="true"
            >
              {[0, 1, 2, 3].map((line) => (
                <div
                  key={line}
                  className="w-full border-t"
                  style={{ borderColor: 'var(--chart-grid)' }}
                />
              ))}
            </div>

            <div className="relative z-10 grid h-full min-w-0 grid-cols-3 items-end gap-1.5 sm:gap-5">
              {scenarios.map((scenario) => {
                const lossHeight =
                  scenario.loss > 0
                    ? `max(3px, ${Math.min(100, (scenario.loss / maxChartValue) * 100)}%)`
                    : '0px';
                const recHeight =
                  scenario.recovery > 0
                    ? `max(3px, ${Math.min(100, (scenario.recovery / maxChartValue) * 100)}%)`
                    : '0px';

                return (
                  <div
                    key={scenario.key}
                    className="flex h-full min-w-0 items-end justify-center gap-1 sm:gap-3"
                  >
                    {/* Annual Loss Bar Column */}
                    <div className="flex h-full min-w-0 flex-1 max-w-[96px] flex-col items-center justify-end">
                      <span
                        data-testid="scenario-bar-label"
                        className="mb-1 text-[9px] font-semibold tracking-tight whitespace-nowrap text-[var(--text-primary)] tabular-nums sm:text-[10.5px]"
                        title={`${scenario.label} — Pérdida anual: ${formatExactUsd(scenario.loss)}`}
                      >
                        <span className="sm:hidden">{formatUltraCompactUsd(scenario.loss)}</span>
                        <span className="hidden sm:inline">{formatCompactUsd(scenario.loss)}</span>
                      </span>
                      <div className="flex h-[108px] w-full items-end justify-center">
                        <div
                          className="w-full max-w-[44px] rounded-t-md transition-[height] duration-100 ease-out"
                          style={{
                            height: lossHeight,
                            backgroundColor: 'var(--accent-loss-strong)',
                          }}
                          title={`${scenario.label} — Pérdida anual: ${formatExactUsd(scenario.loss)}`}
                        />
                      </div>
                    </div>

                    {/* Recoverable Value Bar Column */}
                    <div className="flex h-full min-w-0 flex-1 max-w-[96px] flex-col items-center justify-end">
                      <span
                        data-testid="scenario-bar-label"
                        className="mb-1 text-[9px] font-semibold tracking-tight whitespace-nowrap text-[var(--text-secondary)] tabular-nums sm:text-[10.5px]"
                        title={`${scenario.label} — Valor recuperable: ${formatExactUsd(scenario.recovery)}`}
                      >
                        <span className="sm:hidden">{formatUltraCompactUsd(scenario.recovery)}</span>
                        <span className="hidden sm:inline">
                          {formatCompactUsd(scenario.recovery)}
                        </span>
                      </span>
                      <div className="flex h-[108px] w-full items-end justify-center">
                        <div
                          className="w-full max-w-[44px] rounded-t-md transition-[height] duration-100 ease-out"
                          style={{
                            height: recHeight,
                            backgroundColor: 'var(--accent-recovery-strong)',
                          }}
                          title={`${scenario.label} — Valor recuperable: ${formatExactUsd(scenario.recovery)}`}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Crisp X-axis scenario labels (never clipped or stretched) */}
          <div
            className="grid grid-cols-3 gap-3 border-t pt-2.5 text-center sm:gap-6"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {scenarios.map((scenario) => (
              <span
                key={scenario.key}
                className={`text-xs ${
                  scenario.key === 'central'
                    ? 'font-bold text-[var(--text-primary)]'
                    : 'font-medium text-[var(--text-muted)]'
                }`}
              >
                {scenario.label}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Wrap table in a block sr-only container so Chromium `display: table` cannot widen scrollWidth */}
      <div className="sr-only">
        <table>
          <caption>Comparación de pérdida anual y valor recuperable por escenario</caption>
          <thead>
            <tr>
              <th>Escenario</th>
              <th>Pérdida anual (USD/año)</th>
              <th>Valor recuperable (USD/año)</th>
            </tr>
          </thead>
          <tbody>
            {scenarios.map((s) => (
              <tr key={s.key}>
                <td>{s.label}</td>
                <td>{formatExactUsd(s.loss)}</td>
                <td>{formatExactUsd(s.recovery)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </GlowCard>
  );
}

export interface RecoveryInsightsCardProps {
  data: EstimateOutput;
  scaleCeilingUsd?: number;
  isProvisional?: boolean;
}

/**
 * Question 02: "¿Cuánto podría recuperar?"
 * Displays recoverable annual value (exponentially damped CountUpValue) with deterministic range bar,
 * payback months, ScenarioComparisonChart, and 3 executive KPIs.
 */
export const RecoveryInsightsCard = memo(function RecoveryInsightsCard({
  data,
  scaleCeilingUsd,
  isProvisional = false,
}: RecoveryInsightsCardProps) {
  const { outputs, kpis, inputs } = data;
  const loss = outputs.annual_financial_loss_usd;
  const recovery = outputs.recoverable_value_usd;
  const payback = outputs.estimated_recovery_time_months;

  const isZeroRecovery = recovery.low <= 0 && recovery.central <= 0 && recovery.high <= 0;
  const recoverySharePct = loss.central > 0 ? (recovery.central / loss.central) * 100 : 0;
  const effectivePct =
    kpis.effective_vs_paid_capacity_mw.paid_mw > 0
      ? (kpis.effective_vs_paid_capacity_mw.effective_central_mw /
          kpis.effective_vs_paid_capacity_mw.paid_mw) *
        100
      : 0;

  const recRangeSpan = recovery.high - recovery.low;
  const recCentralMarkerPct =
    recRangeSpan > 0
      ? Math.max(4, Math.min(96, ((recovery.central - recovery.low) / recRangeSpan) * 100))
      : 0;

  return (
    <section aria-labelledby="section-q2-title" className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono-num text-xs font-semibold text-[var(--text-muted)]">02 ·</span>
          <h2
            id="section-q2-title"
            className="text-base font-semibold tracking-tight text-[var(--text-primary)]"
          >
            ¿Cuánto podría recuperar?
          </h2>
        </div>
        {isProvisional && (
          <span
            data-testid="provisional-badge"
            aria-live="polite"
            className="inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold"
            style={{
              borderColor: 'var(--accent-warning-border)',
              backgroundColor: 'var(--accent-warning-soft)',
              color: 'var(--accent-warning)',
            }}
          >
            Vista previa provisional
          </span>
        )}
      </div>

      <GlowBentoGroup className="space-y-4">
        <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-12">
          {/* Card 1: Annual Recoverable Value */}
          <GlowCard accent="recovery" className="flex flex-col justify-between p-4 xl:col-span-4">
            <div>
              <h3 className="text-xs font-medium text-[var(--text-secondary)]">
                Valor recuperable anual
              </h3>
              <p className="mt-1.5 text-3xl font-bold tracking-tight sm:text-4xl">
                <CountUpValue
                  value={recovery.central}
                  format={(v) => formatCompactUsd(v, { signed: 'gain' })}
                  style={{ color: 'var(--accent-recovery)' }}
                  title={formatExactUsd(recovery.central)}
                />
              </p>
              <p className="mt-1 text-xs text-[var(--text-secondary)] tabular-nums">
                {isZeroRecovery
                  ? 'Sin capacidad varada por recuperar en este punto'
                  : `Equivale al ${formatNumber(recoverySharePct, 0)} % de la pérdida central estimada`}
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--text-muted)] tabular-nums">
                Central exacto: {formatExactUsd(recovery.central)} /año
              </p>
            </div>

            <div
              className="mt-3 space-y-1 border-t pt-2.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {isZeroRecovery ? (
                <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                  Bajo: $0,00 · Central: $0,00 · Alto: $0,00
                </p>
              ) : (
                <>
                  <div
                    className="relative h-1.5 w-full rounded-full"
                    style={{ backgroundColor: 'var(--surface-subtle)' }}
                    aria-hidden="true"
                  >
                    <div
                      className="ns-bar-smooth h-full rounded-full"
                      style={{
                        width: `${recCentralMarkerPct}%`,
                        backgroundColor: 'var(--accent-recovery-strong)',
                        opacity: 0.45,
                      }}
                    />
                    <span
                      className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
                      style={{
                        left: `${recCentralMarkerPct}%`,
                        backgroundColor: 'var(--accent-recovery-strong)',
                        borderColor: 'var(--surface-primary)',
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)] tabular-nums">
                    <span>Bajo: {formatCompactUsd(recovery.low)}</span>
                    <span className="font-semibold text-[var(--text-secondary)]">Central</span>
                    <span>Alto: {formatCompactUsd(recovery.high)}</span>
                  </div>
                </>
              )}
            </div>
          </GlowCard>

          {/* Card 2: Estimated Payback Time */}
          <GlowCard accent="neutral" className="flex flex-col justify-between p-4 xl:col-span-3">
            <div>
              <h3 className="text-xs font-medium text-[var(--text-secondary)]">
                Tiempo de recuperación estimado (Payback)
              </h3>
              {isZeroRecovery || isPaybackNotApplicable(payback.central, recovery.central) ? (
                <>
                  <p
                    data-testid="payback-kpi-value"
                    className="mt-1.5 whitespace-nowrap text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl"
                  >
                    {PAYBACK_NOT_APPLICABLE_LABEL}
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    Sin valor recuperable estimado
                  </p>
                </>
              ) : (
                <>
                  <p
                    data-testid="payback-kpi-value"
                    className="mt-1.5 whitespace-nowrap text-2xl font-bold tracking-tight text-[var(--text-primary)] tabular-nums sm:text-3xl"
                  >
                    {formatFixedNumber(payback.central)}{' '}
                    <span className="text-lg font-semibold">meses</span>
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-secondary)] tabular-nums">
                    Rango: {formatFixedNumber(payback.low)} – {formatFixedNumber(payback.high)}{' '}
                    meses
                  </p>
                </>
              )}
            </div>

            <div
              className="mt-3 border-t pt-2.5 text-[11px] leading-relaxed text-[var(--text-muted)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {kpis.utilization_vs_benchmark_pct.gap_pct < 0 ? (
                <span>
                  Cerrar la brecha de{' '}
                  <strong className="text-[var(--text-secondary)] tabular-nums">
                    {formatNumber(Math.abs(kpis.utilization_vs_benchmark_pct.gap_pct), 1)} p.p.
                  </strong>{' '}
                  hacia el benchmark (
                  {formatNumber(kpis.utilization_vs_benchmark_pct.benchmark_central, 0)}%)
                  concentra la mayor palanca de recupero.
                </span>
              ) : (
                <span>
                  La utilización actual supera el benchmark central (
                  {formatNumber(kpis.utilization_vs_benchmark_pct.benchmark_central, 0)}%); el
                  margen restante proviene del overhead térmico.
                </span>
              )}
            </div>
          </GlowCard>

          {/* Card 3: Native HTML/CSS Grouped Scenario Bar Chart (Live Equalizer) */}
          <ScenarioComparisonChart
            data={data}
            scaleCeilingUsd={scaleCeilingUsd}
            className="xl:col-span-5"
          />
        </div>

        {/* Row of 3 Mandatory Executive KPIs */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <GlowCard accent="loss" as="div" className="px-4 py-3.5">
            <p className="text-[11px] font-medium text-[var(--text-muted)]">Costo por MW varado:</p>
            <p className="mt-1 text-sm font-semibold text-[var(--text-primary)] tabular-nums">
              {formatCompactUsd(kpis.usd_per_mw_lost.central)} / año{' '}
              <span className="font-normal text-[var(--text-secondary)]">(Escenario central)</span>
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)] tabular-nums">
              Rango: {formatCompactUsd(kpis.usd_per_mw_lost.low)} –{' '}
              {formatCompactUsd(kpis.usd_per_mw_lost.high)} /MW-año
            </p>
          </GlowCard>

          <GlowCard accent="neutral" as="div" className="px-4 py-3.5">
            <p className="text-[11px] font-medium text-[var(--text-muted)]">Brecha vs. benchmark:</p>
            <p className="mt-1 text-sm font-semibold text-[var(--text-primary)] tabular-nums">
              {formatNumber(kpis.utilization_vs_benchmark_pct.current, 1)} % actual /{' '}
              {formatNumber(kpis.utilization_vs_benchmark_pct.benchmark_central, 0)} % benchmark (
              {COOLING_LABELS[inputs.cooling_type]})
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)] tabular-nums">
              Brecha:{' '}
              {kpis.utilization_vs_benchmark_pct.gap_pct > 0
                ? `+${formatNumber(kpis.utilization_vs_benchmark_pct.gap_pct, 1)}`
                : formatNumber(kpis.utilization_vs_benchmark_pct.gap_pct, 1)}{' '}
              puntos porcentuales
            </p>
          </GlowCard>

          <GlowCard accent="recovery" as="div" className="px-4 py-3.5">
            <p className="text-[11px] font-medium text-[var(--text-muted)]">Capacidad efectiva:</p>
            <p className="mt-1 text-sm font-semibold text-[var(--text-primary)] tabular-nums">
              {formatNumber(kpis.effective_vs_paid_capacity_mw.effective_central_mw)} MW /{' '}
              {formatNumber(kpis.effective_vs_paid_capacity_mw.paid_mw)} MW total (
              {formatNumber(effectivePct, 1)} % activa)
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)] tabular-nums">
              Capacidad productiva central sobre capacidad eléctrica pagada
            </p>
          </GlowCard>
        </div>
      </GlowBentoGroup>
    </section>
  );
});
