import { memo } from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { IsometricRacksSvg } from './IsometricRacksSvg';
import { CountUpValue } from './ui/CountUpValue';
import { GlowBentoGroup, GlowCard } from './ui/GlowBento';
import {
  COOLING_LABELS,
  formatCompactUsd,
  formatExactUsd,
  formatNumber,
} from '../utils/formatters';
import type { AssumptionsResponse, EstimateDelta, EstimateOutput } from '../types/api';

export interface ExecutiveHeroCardProps {
  data: EstimateOutput;
  assumptions?: AssumptionsResponse | null;
  delta?: EstimateDelta | null;
  isProvisional?: boolean;
}

/**
 * Question 01: "¿Cuánto estoy perdiendo?"
 * - Burst-safe CountUpValue synchronized 100% with `Central exacto` during live drags.
 * - Stable Delta Badge that handles `$0` (100% utilization) explicitly (`Math.abs(delta) > 0.005`).
 * - Real deterministic range bar (safe for `low === high === 0`) and balanced MW composition block.
 */
export const ExecutiveHeroCard = memo(function ExecutiveHeroCard({
  data,
  assumptions,
  delta,
  isProvisional = false,
}: ExecutiveHeroCardProps) {
  const { outputs, kpis, inputs } = data;
  const loss = outputs.annual_financial_loss_usd;
  const strandedMw = outputs.stranded_capacity_mw;
  const strandedPct = outputs.stranded_capacity_pct;

  const infraAssumption = assumptions?.assumptions.find(
    (item) => item.variable === 'annual_infra_cost_per_mw'
  );
  const capexIdleUsd =
    infraAssumption && loss.central > 0
      ? Math.min(loss.central, strandedMw.central * infraAssumption.central)
      : null;
  const opexEnergyUsd = capexIdleUsd !== null ? Math.max(0, loss.central - capexIdleUsd) : null;
  const capexSharePct =
    capexIdleUsd !== null && loss.central > 0 ? (capexIdleUsd / loss.central) * 100 : null;

  const isZeroLoss = loss.low <= 0 && loss.central <= 0 && loss.high <= 0;
  const lossRangeSpan = loss.high - loss.low;
  const centralMarkerPct =
    lossRangeSpan > 0
      ? Math.max(4, Math.min(96, ((loss.central - loss.low) / lossRangeSpan) * 100))
      : 0;

  const showDelta =
    delta !== null &&
    delta !== undefined &&
    Math.abs(delta.lossDeltaUsd) > 0.005 &&
    (!delta.baselineInputs || delta.baselineInputs.facility_mw === inputs.facility_mw);
  const deltaIncreasedLoss = showDelta && delta.lossDeltaUsd > 0;
  const deltaRefLabel =
    showDelta && delta.baselineInputs
      ? `vs. ${formatNumber(delta.baselineInputs.current_utilization_pct, 0)} % · ${COOLING_LABELS[delta.baselineInputs.cooling_type]}`
      : null;

  const paidMw = kpis.effective_vs_paid_capacity_mw.paid_mw;
  const effectiveMw = kpis.effective_vs_paid_capacity_mw.effective_central_mw;
  const effectivePct = paidMw > 0 ? Math.max(0, Math.min(100, (effectiveMw / paidMw) * 100)) : 0;
  const strandedBarPct = Math.max(0, 100 - effectivePct);
  const isZeroUtilization = inputs.current_utilization_pct === 0;

  return (
    <section aria-labelledby="section-q1-title" className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono-num text-xs font-semibold text-[var(--text-muted)]">01 ·</span>
          <h2
            id="section-q1-title"
            className="text-base font-semibold tracking-tight text-[var(--text-primary)]"
          >
            ¿Cuánto estoy perdiendo?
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

      <GlowBentoGroup className="grid grid-cols-1 gap-3.5 xl:grid-cols-12">
        {/* Card 1: Annual Financial Loss Hero */}
        <GlowCard accent="loss" className="flex flex-col justify-between p-4 xl:col-span-4">
          <div>
            <div className="flex min-h-[26px] flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-medium text-[var(--text-secondary)]">
                Pérdida anual estimada
              </h3>
              {showDelta && (
                <span
                  data-testid="delta-badge"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap tabular-nums"
                  style={{
                    borderColor: deltaIncreasedLoss
                      ? 'var(--accent-loss-border)'
                      : 'var(--accent-recovery-border)',
                    backgroundColor: deltaIncreasedLoss
                      ? 'var(--accent-loss-soft)'
                      : 'var(--accent-recovery-soft)',
                    color: deltaIncreasedLoss
                      ? 'var(--badge-loss-text)'
                      : 'var(--badge-recovery-text)',
                  }}
                  title={`Variación de pérdida anual (${formatCompactUsd(delta.lossDeltaUsd, { signed: 'auto' })})${deltaRefLabel ? ` ${deltaRefLabel}` : ''} — solo en memoria`}
                >
                  {deltaIncreasedLoss ? (
                    <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <ArrowDownRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                  {delta.lossDeltaPct !== null && Number.isFinite(delta.lossDeltaPct) ? (
                    <span>
                      {delta.lossDeltaPct > 0 ? '+' : ''}
                      {formatNumber(delta.lossDeltaPct, 1)} %
                    </span>
                  ) : (
                    <span>{formatCompactUsd(delta.lossDeltaUsd, { signed: 'auto' })}</span>
                  )}
                  {deltaRefLabel && <span className="opacity-90">{deltaRefLabel}</span>}
                </span>
              )}
            </div>

            <p className="mt-1.5 text-3xl font-bold tracking-tight sm:text-4xl">
              <CountUpValue
                value={loss.central}
                format={(v) => formatCompactUsd(v, { signed: 'loss' })}
                style={{ color: isZeroLoss ? 'var(--accent-recovery)' : 'var(--accent-loss)' }}
                title={formatExactUsd(loss.central)}
              />
            </p>

            <p className="mt-1 text-xs text-[var(--text-secondary)] tabular-nums">
              Central exacto: {formatExactUsd(loss.central)} /año
            </p>

            {/* Real deterministic range position bar (handles low === high === 0 cleanly) */}
            <div className="mt-2.5 space-y-1">
              {isZeroLoss ? (
                <div
                  className="rounded-md border px-2.5 py-1.5 text-[11px] font-medium"
                  style={{
                    borderColor: 'var(--accent-recovery-border)',
                    backgroundColor: 'var(--accent-recovery-soft)',
                    color: 'var(--accent-recovery)',
                  }}
                >
                  Sin pérdida estimada ($0,00 en los 3 escenarios)
                </div>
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
                        width: `${centralMarkerPct}%`,
                        backgroundColor: 'var(--accent-loss-strong)',
                        opacity: 0.45,
                      }}
                    />
                    <span
                      className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
                      style={{
                        left: `${centralMarkerPct}%`,
                        backgroundColor: 'var(--accent-loss-strong)',
                        borderColor: 'var(--surface-primary)',
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)] tabular-nums">
                    <span>Bajo: {formatCompactUsd(loss.low)}</span>
                    <span className="font-semibold text-[var(--text-secondary)]">Central</span>
                    <span>Alto: {formatCompactUsd(loss.high)}</span>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* CapEx vs. OpEx breakdown (strictly derived from loaded ASM-008 + engine central loss) */}
          <div
            className="mt-3 space-y-1.5 border-t pt-2.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {capexIdleUsd !== null && opexEnergyUsd !== null && capexSharePct !== null ? (
              <>
                <div className="flex items-center justify-between text-[11px] tabular-nums">
                  <span className="text-[var(--text-muted)]">CapEx / Infra ociosa</span>
                  <span className="font-medium text-[var(--text-primary)]">
                    {formatCompactUsd(capexIdleUsd)} ({formatNumber(capexSharePct, 0)} %)
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] tabular-nums">
                  <span className="text-[var(--text-muted)]">OpEx eléctrico ocioso</span>
                  <span className="font-medium text-[var(--text-primary)]">
                    {formatCompactUsd(opexEnergyUsd)} ({formatNumber(100 - capexSharePct, 0)} %)
                  </span>
                </div>
                <div
                  className="flex h-1.5 w-full overflow-hidden rounded-full"
                  style={{ backgroundColor: 'var(--surface-subtle)' }}
                  aria-hidden="true"
                >
                  <div
                    className="ns-bar-smooth h-full"
                    style={{
                      width: `${capexSharePct}%`,
                      backgroundColor: 'var(--accent-loss-strong)',
                    }}
                  />
                  <div
                    className="ns-bar-smooth h-full"
                    style={{
                      width: `${100 - capexSharePct}%`,
                      backgroundColor: 'var(--accent-warning)',
                    }}
                  />
                </div>
              </>
            ) : (
              <div className="flex items-center justify-between text-[11px] tabular-nums">
                <span className="text-[var(--text-muted)]">Impacto por MW varado</span>
                <span className="font-medium text-[var(--text-primary)]">
                  {formatCompactUsd(kpis.usd_per_mw_lost.central)} /MW-año
                </span>
              </div>
            )}
          </div>
        </GlowCard>

        {/* Card 2: Stranded Capacity MW & % (balanced rhythm with MW composition indicator) */}
        <GlowCard accent="loss" className="flex flex-col justify-between p-4 xl:col-span-3">
          <div>
            <h3 className="text-xs font-medium text-[var(--text-secondary)]">Capacidad varada</h3>
            <p
              className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums sm:text-3xl"
              style={{
                color: strandedMw.central <= 0 ? 'var(--accent-recovery)' : 'var(--accent-loss)',
              }}
            >
              {formatNumber(strandedMw.central)} MW{' '}
              <span className="text-xl font-semibold">
                ({formatNumber(strandedPct.central, 1)} %)
              </span>
            </p>
            <p className="mt-1 text-xs text-[var(--text-secondary)] tabular-nums">
              {isZeroUtilization
                ? `${formatNumber(strandedPct.central, 1)} % varada · Sin carga activa (0 %)`
                : `${formatNumber(strandedPct.central, 1)} % de la capacidad total (${formatNumber(effectiveMw)} MW activa)`}
            </p>
          </div>

          {/* Real MW Composition block closing dead vertical gap */}
          <div
            className="my-2.5 rounded-lg border p-2.5"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--surface-secondary)',
            }}
          >
            <div className="flex items-center justify-between text-[11px] font-medium tabular-nums">
              <span style={{ color: 'var(--accent-recovery)' }}>
                {isZeroUtilization
                  ? `Margen no varado ${formatNumber(effectivePct, 1)} %`
                  : `Activa ${formatNumber(effectivePct, 1)} %`}
              </span>
              <span style={{ color: 'var(--accent-loss)' }}>
                Varada {formatNumber(strandedBarPct, 1)} %
              </span>
            </div>
            <div
              className="mt-2 flex h-2 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: 'var(--surface-subtle)' }}
              aria-hidden="true"
            >
              <div
                className="ns-bar-smooth h-full"
                style={{
                  width: `${effectivePct}%`,
                  backgroundColor: 'var(--accent-recovery-strong)',
                }}
              />
              <div
                className="ns-bar-smooth h-full"
                style={{
                  width: `${strandedBarPct}%`,
                  backgroundColor: 'var(--accent-loss-strong)',
                }}
              />
            </div>
            <p className="mt-1.5 text-[10.5px] text-[var(--text-muted)] tabular-nums">
              {isZeroUtilization
                ? `Sin carga activa (0 %) · ${formatNumber(effectiveMw)} MW margen no varado`
                : `${formatNumber(effectiveMw)} MW productivos · ${formatNumber(strandedMw.central)} MW sin cómputo`}
            </p>
          </div>

          <div
            className="space-y-1.5 border-t pt-2.5 text-xs tabular-nums"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex justify-between">
              <span className="text-[var(--text-muted)]">Escenario bajo</span>
              <span className="font-medium text-[var(--text-primary)]">
                {formatNumber(strandedMw.low)} MW ({formatNumber(strandedPct.low, 1)} %)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text-muted)]">Escenario alto</span>
              <span className="font-medium text-[var(--text-primary)]">
                {formatNumber(strandedMw.high)} MW ({formatNumber(strandedPct.high, 1)} %)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text-muted)]">Capacidad pagada</span>
              <span className="font-medium text-[var(--text-primary)]">
                {formatNumber(inputs.facility_mw)} MW
              </span>
            </div>
          </div>
        </GlowCard>

        {/* Card 3: Isometric Rack Topology */}
        <div className="min-w-0 xl:col-span-5">
          <IsometricRacksSvg
            paidMw={paidMw}
            effectiveMw={effectiveMw}
            strandedMw={strandedMw.central}
            strandedPct={strandedPct.central}
            currentUtilizationPct={inputs.current_utilization_pct}
            benchmarkCentralPct={kpis.utilization_vs_benchmark_pct.benchmark_central}
            gapPct={kpis.utilization_vs_benchmark_pct.gap_pct}
            coolingType={inputs.cooling_type}
          />
        </div>
      </GlowBentoGroup>
    </section>
  );
});
