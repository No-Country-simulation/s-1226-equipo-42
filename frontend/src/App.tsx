import { FormEvent, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Database,
  Server,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import estimateMock from './mocks/estimateMock.json';
import {
  checkApiHealth,
  fetchAssumptions,
  fetchEstimate,
  type DataSourceMode,
} from './services/apiClient';
import type {
  BenchmarkDataset,
  CoolingType,
  EstimateInput,
  EstimateOutput,
  HealthResponse,
} from './types/api';

const currencyFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

function App() {
  const [facilityMw, setFacilityMw] = useState<number>(20);
  const [utilizationPct, setUtilizationPct] = useState<number>(55);
  const [coolingType, setCoolingType] = useState<CoolingType>('air-cooled');

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [assumptions, setAssumptions] = useState<BenchmarkDataset | null>(null);
  const [result, setResult] = useState<EstimateOutput>(estimateMock as EstimateOutput);
  const [mode, setMode] = useState<DataSourceMode>('mock_fallback');
  const [notice, setNotice] = useState<string | undefined>(
    'Inicializando conexión con backend FastAPI...'
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    async function bootstrap() {
      const [h, a] = await Promise.all([checkApiHealth(), fetchAssumptions()]);
      if (!active) return;
      setHealth(h);
      setAssumptions(a);

      const initial = await fetchEstimate({
        facility_mw: 20,
        current_utilization_pct: 55,
        cooling_type: 'air-cooled',
      });
      if (!active) return;
      setResult(initial.data);
      setMode(initial.mode);
      setNotice(initial.notice);
    }
    void bootstrap();
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);
    try {
      const payload: EstimateInput = {
        facility_mw: facilityMw,
        current_utilization_pct: utilizationPct,
        cooling_type: coolingType,
      };
      const res = await fetchEstimate(payload);
      setResult(res.data);
      setMode(res.mode);
      setNotice(res.notice);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error inesperado al estimar.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/70 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-400">
              <Server className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight">
                Stranded Capacity Calculator
              </h1>
              <p className="text-xs text-slate-400">
                Modelo cuantitativo auditable · No Country S12-26 Equipo 42
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-slate-300">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              100% Stateless · Cero datos guardados
            </span>
            {mode === 'live' && health ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                API Live · v{health.model_version} ({health.dataset_version})
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-amber-300">
                <WifiOff className="h-3.5 w-3.5" />
                Modo Mock RF10 ({result.dataset_version})
              </span>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-6 px-6 py-8 lg:grid-cols-12">
        {/* Panel de 3 Inputs */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 lg:col-span-4">
          <h2 className="mb-1 text-base font-semibold">Parámetros del Data Center</h2>
          <p className="mb-5 text-xs text-slate-400">
            Ingresá solo 3 parámetros operativos generales. No se almacena ni registra tu consulta.
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="facility_mw" className="mb-1 block text-xs font-medium text-slate-300">
                Tamaño Eléctrico del Facility (MW)
              </label>
              <input
                id="facility_mw"
                type="number"
                step="0.1"
                min="0.01"
                required
                value={facilityMw}
                onChange={(e) => setFacilityMw(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-cyan-400 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Rango de calibración típico: 0.5 a 500 MW.
              </p>
            </div>

            <div>
              <label
                htmlFor="current_utilization_pct"
                className="mb-1 flex justify-between text-xs font-medium text-slate-300"
              >
                <span>Utilización Actual Aproximada (%)</span>
                <span className="font-mono text-cyan-400">{utilizationPct}%</span>
              </label>
              <input
                id="current_utilization_pct"
                type="range"
                min="0"
                max="100"
                step="1"
                value={utilizationPct}
                onChange={(e) => setUtilizationPct(Number(e.target.value))}
                className="w-full accent-cyan-400"
              />
            </div>

            <div>
              <label htmlFor="cooling_type" className="mb-1 block text-xs font-medium text-slate-300">
                Arquitectura de Refrigeración
              </label>
              <select
                id="cooling_type"
                value={coolingType}
                onChange={(e) => setCoolingType(e.target.value as CoolingType)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-cyan-400 focus:outline-none"
              >
                <option value="air-cooled">Air-Cooled (Aire)</option>
                <option value="hybrid">Hybrid (Híbrido Aire + Líquido)</option>
                <option value="liquid-cooled">Liquid-Cooled (Líquido Directo / Inmersión)</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
            >
              {loading ? 'Calculando escenarios...' : 'Calcular Stranded Capacity'}
            </button>
          </form>

          {errorMsg && (
            <div className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {notice && (
            <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              {notice}
            </div>
          )}
        </section>

        {/* Resultados, KPIs y Placeholders para Gráficos/Supuestos */}
        <section className="space-y-6 lg:col-span-8">
          {result.warnings.length > 0 && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <ul className="space-y-1">
                {result.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <p className="text-xs text-slate-400">Capacidad Varada (Central)</p>
              <p className="mt-1 text-2xl font-bold text-cyan-400">
                {result.outputs.stranded_capacity_mw.central} MW
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                Rango: {result.outputs.stranded_capacity_mw.low} –{' '}
                {result.outputs.stranded_capacity_mw.high} MW (
                {result.outputs.stranded_capacity_pct.central}%)
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <p className="text-xs text-slate-400">Pérdida Financiera Anual</p>
              <p className="mt-1 text-2xl font-bold text-rose-400">
                {currencyFormatter.format(result.outputs.annual_financial_loss_usd.central)}
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                {currencyFormatter.format(result.outputs.annual_financial_loss_usd.low)} –{' '}
                {currencyFormatter.format(result.outputs.annual_financial_loss_usd.high)} /año
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <p className="text-xs text-slate-400">Valor Recuperable / Payback</p>
              <p className="mt-1 text-2xl font-bold text-emerald-400">
                {currencyFormatter.format(result.outputs.recoverable_value_usd.central)}
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                Repago estimado: {result.outputs.estimated_recovery_time_months.low} –{' '}
                {result.outputs.estimated_recovery_time_months.high} meses
              </p>
            </div>
          </div>

          {/* Placeholder Gráfico Tornado OAT (RF9 — Recharts) */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-cyan-400" />
                <h3 className="text-sm font-semibold">
                  Sensibilidad OAT (Base para Gráfico Tornado · Recharts)
                </h3>
              </div>
              <span className="text-[11px] text-slate-400">
                Top {result.sensitivity.length} drivers
              </span>
            </div>
            <div className="space-y-2">
              {result.sensitivity.map((item) => (
                <div
                  key={item.variable}
                  className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                >
                  <div>
                    <span className="mr-2 font-mono text-cyan-400">#{item.rank}</span>
                    <span className="font-medium text-slate-200">{item.label}</span>
                    <span className="ml-2 text-[11px] text-slate-500">({item.assumption_id})</span>
                  </div>
                  <span className="font-mono text-slate-300">
                    Δ {currencyFormatter.format(item.impact_usd_delta)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Placeholder Tabla de Supuestos Auditables (RF8) */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-cyan-400" />
                <h3 className="text-sm font-semibold">Supuestos Públicos Auditables (RF8)</h3>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
                <Activity className="h-3 w-3" />
                Estado: {result.dataset_status}
              </span>
            </div>
            {assumptions ? (
              <p className="text-xs text-slate-400">
                {assumptions.assumptions.length} supuestos cargados desde API (
                <code className="text-slate-300">{assumptions.metadata.dataset_version}</code>).
                Listo para renderizar tabla expandible con fuentes, años y limitaciones en S3-02.
              </p>
            ) : (
              <p className="text-xs text-slate-400">
                Conectá el backend en <code className="text-slate-300">VITE_API_URL</code> para
                inspeccionar los 10 supuestos en vivo desde <code className="text-slate-300">/api/v1/assumptions</code>.
              </p>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

export default App;
