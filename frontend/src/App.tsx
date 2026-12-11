import { FormEvent, useEffect, useState } from "react";
import { Server, BarChart3, Database } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ApiError,
  fetchAssumptions,
  fetchEstimate,
  type EstimateFetchResult,
} from "./services/apiClient";
import type {
  BenchmarkDataset,
  CoolingType,
  EstimateInput,
  RangeValue,
} from "./types/api";

const number = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 10 });
const money = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 2 });
const card = "min-w-0 rounded-xl border border-slate-800 bg-slate-900/60 p-5";
const field =
  "min-w-0 w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400";
const units: Record<string, string> = {
  "USD/year": "USD/año",
  "USD/MW-year": "USD/MW-año",
  months: "meses",
  ratio: "ratio",
};
const unit = (u: string) => units[u] || u;
const format = (n: number, u: string) =>
  `${u.startsWith("USD") ? money.format(n) : number.format(n)} ${unit(u)}`;
const cooling: Record<CoolingType, string> = {
  "air-cooled": "Aire",
  hybrid: "Híbrida",
  "liquid-cooled": "Líquida",
};

function App() {
  const [facility, setFacility] = useState("20");
  const [utilization, setUtilization] = useState("55");
  const [coolingType, setCoolingType] = useState<CoolingType>("air-cooled");
  const [result, setResult] = useState<EstimateFetchResult | null>(null);
  const [assumptions, setAssumptions] = useState<BenchmarkDataset | null>(null);
  const [assumptionsLoading, setAssumptionsLoading] = useState(true);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchAssumptions().then((data) => {
      if (active) {
        setAssumptions(data);
        setAssumptionsLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input: EstimateInput = {
      facility_mw: Number(facility),
      current_utilization_pct: Number(utilization),
      cooling_type: coolingType,
    };
    if (
      !facility ||
      !Number.isFinite(input.facility_mw) ||
      input.facility_mw <= 0 ||
      !utilization ||
      !Number.isFinite(input.current_utilization_pct) ||
      input.current_utilization_pct < 0 ||
      input.current_utilization_pct > 100
    ) {
      setError(
        new Error(
          "Ingresá una capacidad mayor que 0 y una utilización entre 0 y 100 %.",
        ),
      );
      setResult(null);
      return;
    }
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      setResult(await fetchEstimate(input));
    } catch (err) {
      setError(
        err instanceof Error
          ? err
          : new Error("No se pudo obtener la estimación."),
      );
    } finally {
      setLoading(false);
    }
  }

  const data = result?.data;
  const rows: { label: string; value: RangeValue }[] = data
    ? [
        {
          label: "Capacidad varada",
          value: data.outputs.stranded_capacity_pct,
        },
        { label: "Capacidad varada", value: data.outputs.stranded_capacity_mw },
        {
          label: "Pérdida financiera anual",
          value: data.outputs.annual_financial_loss_usd,
        },
        {
          label: "Valor recuperable anual",
          value: data.outputs.recoverable_value_usd,
        },
        {
          label: "Tiempo estimado de recuperación",
          value: data.outputs.estimated_recovery_time_months,
        },
      ]
    : [];
  const chart =
    data?.sensitivity.map((item) => ({
      ...item,
      lowDelta: item.low_output_usd - item.central_output_usd,
      highDelta: item.high_output_usd - item.central_output_usd,
    })) || [];
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/70">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-5 py-5">
          <Server aria-hidden="true" className="h-8 w-8 text-cyan-400" />
          <div>
            <h1 className="text-lg font-semibold">
              Stranded Capacity Calculator
            </h1>
            <p className="text-sm text-slate-400">
              No Country S12-26 · Equipo 42
            </p>
          </div>
        </div>
      </header>
      <main className="responsive-content mx-auto max-w-6xl space-y-6 px-5 py-8">
        <div>
          <h2 className="text-2xl font-bold">
            Explorá la capacidad y su impacto potencial
          </h2>
          <p className="mt-2 max-w-3xl text-sm text-slate-300">
            Compará escenarios para orientar conversaciones sobre
            infraestructura. Las estimaciones son preliminares, dependen de
            supuestos y no garantizan resultados financieros.
          </p>
        </div>
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          <section
            className={`${card} lg:col-span-4`}
            aria-labelledby="inputs-title"
          >
            <h2 id="inputs-title" className="text-lg font-semibold">
              Parámetros del data center
            </h2>
            <p className="mt-1 text-sm text-slate-300">
              Ingresá tres datos operativos para solicitar una estimación.
            </p>
            <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
              <div>
                <label htmlFor="facility" className="mb-1 block text-sm">
                  Capacidad eléctrica (MW)
                </label>
                <input
                  id="facility"
                  type="number"
                  min="0"
                  step="any"
                  required
                  value={facility}
                  onChange={(e) => setFacility(e.target.value)}
                  aria-describedby="facility-help"
                  className={field}
                />
                <p id="facility-help" className="mt-1 text-xs text-slate-300">
                  Obligatorio: mayor que 0. Calibración de referencia: 0,5 a 500
                  MW; fuera de ese rango se puede calcular.
                </p>
              </div>
              <div>
                <label htmlFor="utilization" className="mb-1 block text-sm">
                  Utilización actual (%)
                </label>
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
                  className={field}
                />
                <p id="util-help" className="mt-1 text-xs text-slate-300">
                  Obligatorio: entre 0 y 100 %, inclusive.
                </p>
              </div>
              <div>
                <label htmlFor="cooling" className="mb-1 block text-sm">
                  Refrigeración
                </label>
                <select
                  id="cooling"
                  value={coolingType}
                  onChange={(e) =>
                    setCoolingType(e.target.value as CoolingType)
                  }
                  className={field}
                >
                  <option value="air-cooled">Aire</option>
                  <option value="hybrid">Híbrida</option>
                  <option value="liquid-cooled">Líquida</option>
                </select>
              </div>
              <button
                disabled={loading}
                className="w-full rounded-lg bg-cyan-400 px-4 py-3 text-sm font-bold text-slate-950 hover:bg-cyan-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60"
              >
                {loading ? "Calculando…" : "Calcular escenarios"}
              </button>
            </form>
            <div aria-live="polite" className="mt-4 text-sm">
              {loading && <p>Consultando la API…</p>}
              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-500 bg-rose-950/50 p-3"
                >
                  <p>{error.message}</p>
                  {error instanceof ApiError && (
                    <>
                      <p className="mt-1">
                        HTTP {error.status} · {error.code}
                      </p>
                      {error.details.length > 0 && (
                        <ul className="mt-2 list-inside list-disc">
                          {error.details.map((d, i) => (
                            <li key={i}>
                              {d.field}: {d.message} ({d.code})
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </section>
          <section
            className="min-w-0 space-y-5 lg:col-span-8"
            aria-label="Resultados"
            aria-busy={loading}
          >
            {!data && !loading && (
              <div className={card}>
                <h2 className="font-semibold">Resultados y escenarios</h2>
                <p className="mt-2 text-sm text-slate-300">
                  Completá los parámetros y seleccioná «Calcular escenarios».
                </p>
              </div>
            )}
            {data && (
              <>
                <div
                  role="status"
                  className={`rounded-xl border p-4 text-sm ${result.mode === "live" ? "border-emerald-500/50 bg-emerald-950/40" : "border-amber-500/60 bg-amber-950/40"}`}
                >
                  <strong>
                    {result.mode === "live"
                      ? "Estimación de la API"
                      : "Ejemplo demostrativo fijo · API no disponible"}
                  </strong>
                  <p className="mt-1">{result.notice}</p>
                  <p className="mt-1">
                    Parámetros del resultado:{" "}
                    {number.format(data.inputs.facility_mw)} MW ·{" "}
                    {number.format(data.inputs.current_utilization_pct)} % ·
                    refrigeración {cooling[data.inputs.cooling_type]}.
                  </p>
                  <p className="mt-1">
                    Modelo {data.model_version} · datos {data.dataset_version} ·
                    estado {data.dataset_status}
                  </p>
                </div>
                {data.warnings.length > 0 && (
                  <div className="rounded-xl border border-amber-500/50 bg-amber-950/40 p-4 text-sm">
                    <strong>Advertencias del modelo</strong>
                    <ul className="mt-2 list-inside list-disc">
                      {data.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className={card}>
                  <h2 className="text-lg font-semibold">
                    Resultados por escenario
                  </h2>
                  <p className="mt-1 text-sm text-slate-300">
                    Valores deterministas bajo, central y alto; no son
                    intervalos de confianza estadística.
                  </p>
                  <div
                    className="mt-4 max-w-full overflow-x-auto"
                    role="region"
                    aria-label="Tabla de resultados por escenario"
                    tabIndex={0}
                  >
                    <table className="w-full min-w-[540px] text-left text-sm">
                      <thead className="text-slate-300">
                        <tr>
                          <th scope="col" className="p-2">
                            Resultado
                          </th>
                          <th scope="col" className="p-2">
                            Bajo
                          </th>
                          <th scope="col" className="p-2">
                            Central
                          </th>
                          <th scope="col" className="p-2">
                            Alto
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((row, i) => (
                          <tr key={i} className="border-t border-slate-800">
                            <th scope="row" className="p-2 font-medium">
                              {row.label}
                            </th>
                            {(["low", "central", "high"] as const).map((k) => (
                              <td key={k} className="p-2">
                                {format(row.value[k], row.value.unit)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
                <div>
                  <h2 className="mb-3 text-lg font-semibold">
                    Indicadores para la evaluación
                  </h2>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className={card}>
                      <h3 className="text-sm text-slate-300">
                        Costo por MW varado
                      </h3>
                      <p className="mt-2 text-xl font-bold text-cyan-300">
                        {format(
                          data.kpis.usd_per_mw_lost.central,
                          data.kpis.usd_per_mw_lost.unit,
                        )}
                      </p>
                      <p className="mt-2 text-xs text-slate-300">
                        Escenario central. Bajo:{" "}
                        {format(
                          data.kpis.usd_per_mw_lost.low,
                          data.kpis.usd_per_mw_lost.unit,
                        )}{" "}
                        · Alto:{" "}
                        {format(
                          data.kpis.usd_per_mw_lost.high,
                          data.kpis.usd_per_mw_lost.unit,
                        )}
                      </p>
                    </div>
                    <div className={card}>
                      <h3 className="text-sm text-slate-300">
                        Utilización vs. referencia
                      </h3>
                      <p className="mt-2 text-xl font-bold text-cyan-300">
                        {format(
                          data.kpis.utilization_vs_benchmark_pct.current,
                          data.kpis.utilization_vs_benchmark_pct.unit,
                        )}{" "}
                        /{" "}
                        {format(
                          data.kpis.utilization_vs_benchmark_pct
                            .benchmark_central,
                          data.kpis.utilization_vs_benchmark_pct.unit,
                        )}
                      </p>
                      <p className="mt-2 text-xs text-slate-300">
                        Actual / benchmark central. Brecha:{" "}
                        {number.format(
                          data.kpis.utilization_vs_benchmark_pct.gap_pct,
                        )}{" "}
                        puntos porcentuales.
                      </p>
                    </div>
                    <div className={card}>
                      <h3 className="text-sm text-slate-300">
                        Capacidad efectiva vs. pagada
                      </h3>
                      <p className="mt-2 text-xl font-bold text-cyan-300">
                        {format(
                          data.kpis.effective_vs_paid_capacity_mw
                            .effective_central_mw,
                          data.kpis.effective_vs_paid_capacity_mw.unit,
                        )}{" "}
                        /{" "}
                        {format(
                          data.kpis.effective_vs_paid_capacity_mw.paid_mw,
                          data.kpis.effective_vs_paid_capacity_mw.unit,
                        )}
                      </p>
                      <p className="mt-2 text-xs text-slate-300">
                        Capacidad efectiva central / capacidad eléctrica pagada.
                      </p>
                    </div>
                  </div>
                </div>
                <div className={card}>
                  <h2 className="flex items-center gap-2 text-lg font-semibold">
                    <BarChart3
                      aria-hidden="true"
                      className="h-5 w-5 text-cyan-400"
                    />
                    Sensibilidad de la pérdida anual
                  </h2>
                  <p className="mt-1 text-sm text-slate-300">
                    Variación de un supuesto a la vez respecto de su salida
                    central (USD/año). Bajo y alto identifican el valor del
                    supuesto, no necesariamente la dirección del impacto.
                  </p>
                  <div className="mt-4 h-64 min-w-0 w-full" aria-hidden="true">
                    <ResponsiveContainer
                      width="100%"
                      height="100%"
                      minWidth={0}
                    >
                      <BarChart
                        data={chart}
                        layout="vertical"
                        margin={{ left: 0, right: 15 }}
                      >
                        <CartesianGrid stroke="#334155" />
                        <XAxis
                          type="number"
                          tick={{ fill: "#cbd5e1", fontSize: 11 }}
                          tickFormatter={(v) => number.format(v)}
                        />
                        <YAxis
                          type="category"
                          dataKey="rank"
                          width={35}
                          tick={{ fill: "#cbd5e1" }}
                        />
                        <Tooltip
                          formatter={(value: number) =>
                            `${number.format(value)} USD/año`
                          }
                          contentStyle={{
                            backgroundColor: "#0f172a",
                            borderColor: "#475569",
                          }}
                        />
                        <ReferenceLine x={0} stroke="#f8fafc" />
                        <Bar
                          dataKey="lowDelta"
                          name="Supuesto bajo"
                          fill="#22d3ee"
                        />
                        <Bar
                          dataKey="highDelta"
                          name="Supuesto alto"
                          fill="#a78bfa"
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <p className="text-xs text-slate-300">
                    Cian: supuesto bajo · violeta: supuesto alto · eje vertical:
                    orden de impacto
                  </p>
                  <div className="mt-4 space-y-3">
                    {chart.map((item) => (
                      <details
                        key={item.variable}
                        className="rounded-lg border border-slate-700 p-3 text-sm"
                      >
                        <summary className="cursor-pointer font-medium">
                          #{item.rank} {item.label} · {item.assumption_id}
                        </summary>
                        <p className="mt-2 text-slate-300">
                          {item.explanation}
                        </p>
                        <p className="mt-2 text-slate-300">
                          Supuesto bajo / central / alto:{" "}
                          {number.format(item.low_input)} /{" "}
                          {number.format(item.central_input)} /{" "}
                          {number.format(item.high_input)} {unit(item.unit)}.
                        </p>
                        <p className="mt-1 text-slate-300">
                          Desvío bajo: {format(item.lowDelta, "USD/year")} ·
                          alto: {format(item.highDelta, "USD/year")} · amplitud:{" "}
                          {format(item.impact_usd_delta, "USD/year")}.
                        </p>
                      </details>
                    ))}
                  </div>
                </div>
              </>
            )}
            <div className={card}>
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                <Database
                  aria-hidden="true"
                  className="h-5 w-5 text-cyan-400"
                />
                Supuestos auditables
              </h2>
              {assumptions ? (
                <>
                  <p className="mt-2 text-sm text-slate-300">
                    Datos {assumptions.metadata.dataset_version} · modelo{" "}
                    {assumptions.metadata.model_version} ·{" "}
                    {assumptions.metadata.status} · actualización{" "}
                    {assumptions.metadata.last_updated}
                  </p>
                  <p className="mt-2 text-sm text-slate-300">
                    {assumptions.metadata.notes}
                  </p>
                  {data &&
                    assumptions.metadata.dataset_version !==
                      data.dataset_version && (
                      <p className="mt-2 text-sm text-amber-300">
                        La versión de este catálogo difiere de la versión del
                        resultado mostrado.
                      </p>
                    )}
                  <div className="mt-4 space-y-2">
                    {assumptions.assumptions.map((a) => (
                      <details
                        key={a.id}
                        className="rounded-lg border border-slate-700 p-3 text-sm"
                      >
                        <summary className="cursor-pointer font-medium">
                          {a.id} · {a.variable} · {number.format(a.low)} /{" "}
                          {number.format(a.central)} / {number.format(a.high)}{" "}
                          {unit(a.unit)}
                        </summary>
                        <div className="mt-2 space-y-1 text-slate-300">
                          <p>
                            Refrigeración: {a.cooling_type} · geografía:{" "}
                            {a.geography} · año: {a.year}
                          </p>
                          <p>Fuente: {a.source}</p>
                          <p>
                            Estado: {a.status} · confianza: {a.confidence}
                          </p>
                          <p>Justificación: {a.justification}</p>
                          <p>Limitaciones: {a.limitations}</p>
                        </div>
                      </details>
                    ))}
                  </div>
                </>
              ) : (
                <p aria-live="polite" className="mt-2 text-sm text-slate-300">
                  {assumptionsLoading
                    ? "Consultando el catálogo de supuestos…"
                    : "No se pudo obtener el catálogo desde la API. Conectá el backend para consultar fuentes y supuestos."}
                </p>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
export default App;
