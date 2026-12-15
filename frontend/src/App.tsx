import { FormEvent, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Moon,
  Play,
  Server,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { AssumptionsAuditView } from './components/AssumptionsAuditView';
import { ExecutiveHeroCard } from './components/ExecutiveHeroCard';
import {
  RecoveryInsightsCard,
  ScenarioComparisonChart,
} from './components/RecoveryInsightsCard';
import { SensitivityTornado } from './components/SensitivityTornado';
import { CadCursorGrid } from './components/ui/CadCursorGrid';
import { GlowBentoGroup, GlowCard } from './components/ui/GlowBento';
import { LatticeLoader, type LatticeState } from './components/ui/LatticeLoader';
import { useCalculator } from './hooks/useCalculator';
import { ApiError } from './services/apiClient';
import {
  MAX_FACILITY_MW,
  type CoolingType,
  type RangeValue,
  type ThemeMode,
} from './types/api';
import {
  COOLING_LABELS,
  formatNumber,
  formatValueWithUnit,
} from './utils/formatters';

type ActiveTab = 'analysis' | 'scenarios' | 'assumptions';

const PRESET_MW_VALUES = [10, 20, 50] as const;
const COOLING_OPTIONS: readonly CoolingType[] = ['air-cooled', 'hybrid', 'liquid-cooled'];

function App() {
  const [theme, setTheme] = useState<ThemeMode>('dark');
  const [activeTab, setActiveTab] = useState<ActiveTab>('analysis');

  const {
    facility,
    utilization,
    coolingType,
    setFacility,
    setUtilization,
    setCoolingType,
    validation,
    result,
    delta,
    isInitialLoading,
    showRefreshingIndicator,
    error,
    health,
    assumptions,
    assumptionsLoading,
    submitNow,
    refreshAssumptions,
  } = useCalculator({
    facility_mw: 20,
    current_utilization_pct: 55,
    cooling_type: 'air-cooled',
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitNow();
  }

  const data = result?.data;
  const scenarioRows: Array<{ label: string; value: RangeValue }> = data
    ? [
        { label: 'Capacidad varada (%)', value: data.outputs.stranded_capacity_pct },
        { label: 'Capacidad varada (MW)', value: data.outputs.stranded_capacity_mw },
        { label: 'Pérdida financiera anual', value: data.outputs.annual_financial_loss_usd },
        { label: 'Valor recuperable anual', value: data.outputs.recoverable_value_usd },
        {
          label: 'Tiempo estimado de recuperación',
          value: data.outputs.estimated_recovery_time_months,
        },
      ]
    : [];

  const parsedUtil = Number(utilization);
  const sliderUtil = Number.isFinite(parsedUtil)
    ? Math.max(0, Math.min(100, parsedUtil))
    : 0;
  const parsedFacility = Number(facility);
  const facilityInvalid =
    !facility.trim() || !Number.isFinite(parsedFacility) || parsedFacility <= 0 || parsedFacility > MAX_FACILITY_MW;
  const utilizationInvalid =
    !utilization.trim() || !Number.isFinite(parsedUtil) || parsedUtil < 0 || parsedUtil > 100;

  const isBusyVisible = isInitialLoading || showRefreshingIndicator;
  const latticeState: LatticeState = isBusyVisible
    ? 'loading'
    : error
      ? 'error'
      : result?.mode === 'live'
        ? 'ok'
        : 'idle';
  const latticeLabel = isBusyVisible
    ? 'Recalculando escenarios…'
    : result?.mode === 'live' && result.latencyMs !== undefined
      ? `${result.latencyMs} ms · Stateless`
      : 'Cálculo determinista · Stateless';

  return (
    <div
      className="relative flex min-h-screen flex-col"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      <a href="#inputs-title" className="marcus-skip-link">
        Ir a los parámetros
      </a>
      {/* CAD technical cursor backdrop governed 100% by styles/tokens.css (optional via enabled prop) */}
      <CadCursorGrid enabled gridStyle="lines" />

      {/* ====================================================================
          MARCUS_BOUNDARY: HeaderBar & ThemeToggle (safe to extract/evolve)
          No export buttons (PDF/CSV) per strict MVP scope.
          ==================================================================== */}
      <header
        className="marcus-header sticky top-0 z-20 border-b backdrop-blur-md"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--bg-header)',
        }}
      >
        <div className="marcus-header-layout mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="marcus-brand-group flex min-w-0 flex-wrap items-center gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div
                className="flex h-9 w-9 items-center justify-center rounded-lg border"
                style={{
                  borderColor: 'var(--accent-recovery-border)',
                  backgroundColor: 'var(--accent-recovery-soft)',
                  color: 'var(--accent-recovery)',
                }}
              >
                <Server className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm font-bold tracking-tight sm:text-base">
                  Stranded Capacity Calculator
                </h1>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Infraestructura y análisis financiero de centros de datos
                </p>
              </div>
            </div>

            <span
              className="marcus-privacy hidden min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium md:inline-flex"
              style={{
                borderColor: 'var(--accent-recovery-border)',
                backgroundColor: 'var(--accent-recovery-soft)',
                color: 'var(--accent-recovery)',
              }}
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              100% Stateless · Cero datos guardados
            </span>
          </div>

          {/* Primary Navigation Tabs */}
          <nav
            aria-label="Vistas principales"
            className="marcus-nav inline-flex min-w-0 rounded-lg border p-0.5 text-xs"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--surface-subtle)',
            }}
          >
            {(
              [
                ['analysis', 'Análisis'],
                ['scenarios', 'Escenarios'],
                ['assumptions', 'Supuestos Auditables'],
              ] as const
            ).map(([tabKey, label]) => (
              <button
                key={tabKey}
                type="button"
                onClick={() => setActiveTab(tabKey)}
                aria-current={activeTab === tabKey ? 'page' : undefined}
                className="rounded-md px-3 py-1.5 font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2"
                style={
                  activeTab === tabKey
                    ? {
                        backgroundColor: 'var(--surface-elevated)',
                        color: 'var(--text-primary)',
                      }
                    : { color: 'var(--text-muted)' }
                }
              >
                {label}
              </button>
            ))}
          </nav>

          {/* Enriched /health badge + Theme toggle */}
          <div className="flex items-center gap-2">
            {health ? (
              <span
                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium tabular-nums"
                style={{
                  borderColor: 'var(--accent-recovery-border)',
                  backgroundColor: 'var(--accent-recovery-soft)',
                  color: 'var(--accent-recovery)',
                }}
                title={`Dataset ${health.dataset_version} (${health.dataset_status}) · ${health.assumptions_loaded} supuestos`}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: 'var(--accent-recovery)' }}
                  aria-hidden="true"
                />
                API v{health.model_version} · Conectada
              </span>
            ) : (
              <span
                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium"
                style={{
                  borderColor: 'var(--accent-warning-border)',
                  backgroundColor: 'var(--accent-warning-soft)',
                  color: 'var(--accent-warning)',
                }}
              >
                Estado de la API no disponible
              </span>
            )}

            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border transition focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--surface-subtle)',
                color: 'var(--text-secondary)',
              }}
              aria-label={
                theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'
              }
              title={theme === 'dark' ? 'Modo claro' : 'Modo oscuro'}
              aria-pressed={theme === 'light'}
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Layout Shell */}
      <main className="responsive-content relative z-10 mx-auto grid w-full max-w-[1440px] flex-1 grid-cols-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-12">
        {/* ==================================================================
            MARCUS_BOUNDARY: InputControlPanel (safe to extract/evolve)
            ================================================================== */}
        <aside
          aria-labelledby="inputs-title"
          className="marcus-panel ns-card min-w-0 h-fit p-5 lg:sticky lg:top-20 lg:col-span-3"
          style={{ backgroundColor: 'var(--bg-sidebar)' }}
        >
          <h2 id="inputs-title" tabIndex={-1} className="text-base font-semibold text-[var(--text-primary)]">
            Parámetros del Data Center
          </h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Configuración de entrada para estimación determinista.
          </p>

          {/* Quick MW Presets */}
          <div className="marcus-presets mt-4 grid grid-cols-3 gap-2" role="group" aria-label="Presets de capacidad">
            {PRESET_MW_VALUES.map((preset) => {
              const isSelected = Number(facility) === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setFacility(String(preset))}
                  aria-pressed={isSelected}
                  className="rounded-lg border px-2 py-1.5 text-xs font-semibold tabular-nums transition"
                  style={
                    isSelected
                      ? {
                          borderColor: 'var(--accent-recovery-border)',
                          backgroundColor: 'var(--accent-recovery-soft)',
                          color: 'var(--accent-recovery)',
                        }
                      : {
                          borderColor: 'var(--border-subtle)',
                          backgroundColor: 'var(--surface-subtle)',
                          color: 'var(--text-secondary)',
                        }
                  }
                >
                  {preset} MW
                </button>
              );
            })}
          </div>

          <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-5">
            {/* Input 1: Facility MW (0 < x <= 1,000,000) */}
            <div>
              <label
                htmlFor="facility"
                className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
              >
                Capacidad total (MW)
              </label>
              <input
                id="facility"
                type="number"
                min="0"
                max={MAX_FACILITY_MW}
                step="any"
                required
                value={facility}
                onChange={(e) => setFacility(e.target.value)}
                aria-describedby="facility-help"
                aria-invalid={facilityInvalid}
                className="ns-input w-full px-3 py-2 text-sm font-medium tabular-nums"
              />
              <p id="facility-help" className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                Referencia de escala: 0,5 a 500 MW (máx. {MAX_FACILITY_MW.toLocaleString('es-ES')} MW).
              </p>
              {validation.scaleNotice && (
                <p
                  className="mt-1.5 rounded-md border px-2.5 py-1.5 text-[11px]"
                  style={{
                    borderColor: 'var(--accent-warning-border)',
                    backgroundColor: 'var(--accent-warning-soft)',
                    color: 'var(--accent-warning)',
                  }}
                >
                  {validation.scaleNotice}
                </p>
              )}
            </div>

            {/* Input 2: Current Utilization % (slider + numeric input) */}
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label
                  htmlFor="utilization"
                  className="text-xs font-medium text-[var(--text-secondary)]"
                >
                  Utilización actual (%)
                </label>
                <span className="font-mono-num text-xs font-semibold text-[var(--text-primary)]">
                  {formatNumber(sliderUtil, 1)}%
                </span>
              </div>
              <div className="flex min-w-0 items-center gap-3">
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  aria-label="Ajustar utilización actual en porcentaje"
                  value={sliderUtil}
                  onChange={(e) => setUtilization(e.target.value)}
                  className="min-w-0 w-full cursor-pointer accent-[var(--accent-recovery-strong)]"
                />
                <input
                  id="utilization"
                  type="number"
                  min="0"
                  max="100"
                  step="any"
                  required
                  value={utilization}
                  onChange={(e) => setUtilization(e.target.value)}
                  aria-describedby="util-help"
                  aria-invalid={utilizationInvalid}
                  className="ns-input w-20 shrink-0 px-2.5 py-1.5 text-center text-xs font-semibold tabular-nums"
                />
              </div>
              <p id="util-help" className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                {data
                  ? `Brecha vs. benchmark: ${
                      data.kpis.utilization_vs_benchmark_pct.gap_pct > 0 ? '+' : ''
                    }${formatNumber(data.kpis.utilization_vs_benchmark_pct.gap_pct, 1)} p.p.`
                  : 'Obligatorio: entre 0 y 100 %, inclusive.'}
              </p>
            </div>

            {/* Input 3: Cooling Type segmented control */}
            <div>
              <fieldset>
                <legend className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                  Tipo de refrigeración
                </legend>
              <div
                className="grid grid-cols-3 gap-1 rounded-lg border p-1"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--surface-subtle)',
                }}
              >
                {COOLING_OPTIONS.map((option) => {
                  const selected = coolingType === option;
                  return (
                    <label
                      key={option}
                      className="marcus-radio rounded-md px-2 py-1.5 text-center text-xs font-medium transition"
                      style={
                        selected
                          ? {
                              backgroundColor: 'var(--accent-recovery-soft)',
                              color: 'var(--accent-recovery)',
                              border: '1px solid var(--accent-recovery-border)',
                            }
                          : {
                              color: 'var(--text-secondary)',
                              border: '1px solid transparent',
                            }
                      }
                    >
                      <input
                        className="sr-only"
                        type="radio"
                        name="cooling"
                        value={option}
                        checked={selected}
                        onChange={() => setCoolingType(option)}
                      />
                      {COOLING_LABELS[option]}
                    </label>
                  );
                })}
              </div>
              </fieldset>
            </div>

            <button
              type="submit"
              disabled={isInitialLoading || !validation.valid}
              className="ns-btn-primary flex w-full items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-55"
            >
              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              {isBusyVisible ? 'Calculando escenarios…' : 'Calcular escenarios'}
            </button>

            <div className="flex justify-center">
              <LatticeLoader state={latticeState} label={latticeLabel} />
            </div>
          </form>

          {/* Honest Error Box (PR #1 + PR #2 request_id preserved) */}
          <div aria-live="polite" className="mt-4 text-xs">
            {error && (
              <div
                role="alert"
                className="rounded-lg border p-3"
                style={{
                  borderColor: 'var(--accent-loss-border)',
                  backgroundColor: 'var(--accent-loss-soft)',
                  color: 'var(--text-primary)',
                }}
              >
                <p className="font-semibold" style={{ color: 'var(--accent-loss)' }}>
                  {error.message}
                </p>
                {error instanceof ApiError && (
                  <>
                    <p className="mt-1 font-mono-num text-[11px] text-[var(--text-secondary)]">
                      HTTP {error.status} · {error.code}
                      {error.requestId ? ` · ID ${error.requestId.slice(0, 8)}` : ''}
                    </p>
                    {error.details.length > 0 && (
                      <ul className="mt-2 list-inside list-disc space-y-0.5 text-[11px] text-[var(--text-secondary)]">
                        {error.details.map((detail, index) => (
                          <li key={index}>
                            {detail.field}: {detail.message} ({detail.code})
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </aside>

        {/* ==================================================================
            MAXI_BOUNDARY: Results Engine & Visualization Modules
            ================================================================== */}
        <section
          className="min-w-0 space-y-6 lg:col-span-9"
          aria-label="Resultados de estimación"
          aria-busy={isBusyVisible}
        >
          {/* Explicit non-silent notice when API is unreachable */}
          {result?.mode === 'mock_fallback' && (
            <div
              role="status"
              className="flex items-start gap-3 rounded-xl border p-4 text-xs"
              style={{
                borderColor: 'var(--accent-warning-border)',
                backgroundColor: 'var(--accent-warning-soft)',
                color: 'var(--text-primary)',
              }}
            >
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0"
                style={{ color: 'var(--accent-warning)' }}
                aria-hidden="true"
              />
              <div>
                <p className="font-semibold" style={{ color: 'var(--accent-warning)' }}>
                  Ejemplo demostrativo fijo · API no disponible
                </p>
                <p className="mt-0.5 text-[var(--text-secondary)]">{result.notice}</p>
              </div>
            </div>
          )}

          {/* Non-blocking calibration range warnings from backend (S-03) */}
          {data && data.warnings.length > 0 && (
            <div
              role="status"
              className="flex items-start gap-3 rounded-xl border p-4 text-xs"
              style={{
                borderColor: 'var(--accent-warning-border)',
                backgroundColor: 'var(--accent-warning-soft)',
              }}
            >
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0"
                style={{ color: 'var(--accent-warning)' }}
                aria-hidden="true"
              />
              <div>
                <strong style={{ color: 'var(--accent-warning)' }}>Advertencias del modelo</strong>
                <ul className="mt-1 list-inside list-disc space-y-0.5 text-[var(--text-secondary)]">
                  {data.warnings.map((warning, index) => (
                    <li key={index}>{warning}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {/* Loading Skeleton (only on initial load when data is not yet available) */}
          {!data && isInitialLoading && (
            <div className="space-y-4" aria-label="Cargando estimación">
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                <div className="ns-card p-5 xl:col-span-4">
                  <div className="ns-skeleton h-4 w-32" />
                  <div className="ns-skeleton mt-3 h-10 w-44" />
                  <div className="ns-skeleton mt-4 h-16 w-full" />
                </div>
                <div className="ns-card p-5 xl:col-span-3">
                  <div className="ns-skeleton h-4 w-28" />
                  <div className="ns-skeleton mt-3 h-9 w-36" />
                  <div className="ns-skeleton mt-4 h-16 w-full" />
                </div>
                <div className="ns-card p-5 xl:col-span-5">
                  <div className="ns-skeleton h-40 w-full" />
                </div>
              </div>
              <div className="ns-card p-5">
                <div className="ns-skeleton h-36 w-full" />
              </div>
            </div>
          )}

          {/* Empty state (only if validation error cleared results) */}
          {!data && !isInitialLoading && (
            <div className="ns-card p-6">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Resultados y escenarios
              </h2>
              <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                Ingresá parámetros válidos en el panel izquierdo y seleccioná «Calcular escenarios».
              </p>
            </div>
          )}

          {/* Tab 1: Executive Analysis (Questions 01, 02, 03) */}
          {data && activeTab === 'analysis' && (
            <>
              <ExecutiveHeroCard data={data} assumptions={assumptions} delta={delta} />
              <RecoveryInsightsCard data={data} />
              <SensitivityTornado
                items={data.sensitivity}
                assumptionsUsedCount={data.assumptions_used.length}
                onInspectAssumptions={() => setActiveTab('assumptions')}
              />
            </>
          )}

          {/* Tab 2: Deterministic Scenarios Table + Grouped Comparison Chart (no hero duplication) */}
          {data && activeTab === 'scenarios' && (
            <GlowBentoGroup className="space-y-6">
              <GlowCard accent="neutral" className="p-5">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Resultados deterministas por escenario
                </h2>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  Escenarios bajo, central y alto propagados determinísticamente desde los
                  benchmarks públicos (no son intervalos de confianza estadística).
                </p>

                <div
                  className="mt-4 max-w-full overflow-x-auto"
                  role="region"
                  aria-label="Tabla de resultados deterministas por escenario"
                  tabIndex={0}
                >
                  <table className="w-full min-w-[560px] text-xs tabular-nums">
                    <thead>
                      <tr
                        className="border-b text-[var(--text-muted)]"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <th scope="col" className="py-2.5 pr-4 text-left font-semibold">
                          Métrica
                        </th>
                        <th scope="col" className="px-4 py-2.5 text-right font-semibold">
                          Bajo
                        </th>
                        <th
                          scope="col"
                          className="px-4 py-2.5 text-right font-semibold text-[var(--text-primary)]"
                        >
                          Central
                        </th>
                        <th scope="col" className="py-2.5 pl-4 text-right font-semibold">
                          Alto
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {scenarioRows.map((row) => (
                        <tr
                          key={row.label}
                          className="border-t"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <th
                            scope="row"
                            className="py-3 pr-4 text-left font-medium text-[var(--text-primary)]"
                          >
                            {row.label}
                          </th>
                          {(['low', 'central', 'high'] as const).map((tier) => (
                            <td
                              key={tier}
                              className={`font-mono-num whitespace-nowrap text-right ${
                                tier === 'high' ? 'py-3 pl-4' : 'px-4 py-3'
                              } ${
                                tier === 'central'
                                  ? 'font-semibold text-[var(--text-primary)]'
                                  : 'text-[var(--text-secondary)]'
                              }`}
                            >
                              {formatValueWithUnit(row.value[tier], row.value.unit)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </GlowCard>

              <ScenarioComparisonChart data={data} />
            </GlowBentoGroup>
          )}

          {/* Tab 3: Auditable Assumptions (always mounted when tab selected) */}
          {activeTab === 'assumptions' && (
            <AssumptionsAuditView
              assumptions={assumptions}
              assumptionsLoading={assumptionsLoading}
              assumptionsUsed={data?.assumptions_used ?? []}
              activeDatasetVersion={data?.dataset_version}
              onRefresh={() => void refreshAssumptions()}
            />
          )}
        </section>
      </main>

      {/* Footer */}
      <footer
        className="relative z-10 border-t px-4 py-3 text-[11px] text-[var(--text-muted)] sm:px-6"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2">
          <span>
            Equipo 42 · No Country · Modelo v
            {data?.model_version || health?.model_version || '0.1.0'}
          </span>
          <span>
            Datos{' '}
            {(data?.dataset_status || health?.dataset_status) === 'audited'
              ? 'auditados'
              : 'preliminares'}{' '}
            ({data?.dataset_version || health?.dataset_version || '0.1.0-seed'}) · Estimación
            determinista
          </span>
        </div>
      </footer>
    </div>
  );
}

export default App;
