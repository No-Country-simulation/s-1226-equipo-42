import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const estimateMock = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../src/mocks/estimateMock.json'), 'utf8')
);
const benchmarksData = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../data/benchmarks.json'), 'utf8')
);

test('the calculator shell exposes labeled native controls and a keyboard skip link', async () => {
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
  try {
    const { default: App } = await server.ssrLoadModule('/src/App.tsx');
    const markup = renderToStaticMarkup(React.createElement(App));
    assert.match(markup, /href="#inputs-title"/);
    assert.match(markup, /id="inputs-title" tabindex="-1"/);
    assert.match(markup, /aria-label="Cambiar a modo claro"/);
    assert.match(markup, /<legend[^>]*>Tipo de refrigeración<\/legend>/);
    assert.equal((markup.match(/type="radio"/g) || []).length, 3);
    assert.equal((markup.match(/name="cooling"/g) || []).length, 3);
    assert.match(markup, /id="facility"[^>]*max="1000000"/);
    assert.match(markup, /Cálculo en tiempo real/);
    assert.match(markup, /Datos:.*Estimación determinística/);
    assert.match(markup, /Restablecer caso base/);
  } finally {
    await server.close();
  }
});

test('OM-001, VF-001, VF-002 helpers and VF-003 summary markup invariants', async () => {
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
  try {
    const formatters = await server.ssrLoadModule('/src/utils/formatters.ts');
    const { validateCalculatorInputs } = await server.ssrLoadModule('/src/hooks/useCalculator.ts');
    const { RecoveryInsightsCard } = await server.ssrLoadModule('/src/components/RecoveryInsightsCard.tsx');
    const { AssumptionsAuditView } = await server.ssrLoadModule('/src/components/AssumptionsAuditView.tsx');

    // OM-001 + Payback 2 fixed decimals: "No aplica" when recoverable <= 0, fixed 2 decimals otherwise
    assert.equal(formatters.isPaybackNotApplicable(0, 0), true);
    assert.equal(formatters.isPaybackNotApplicable(14.01, 0), true);
    assert.equal(formatters.isPaybackNotApplicable(14.01, 6_582_331.12), false);
    assert.equal(formatters.formatPaybackCell(0, 0, 'months'), 'No aplica');
    assert.equal(formatters.formatPaybackCell(14.01, 6_582_331.12, 'months'), '14,01 meses');
    assert.equal(formatters.formatPaybackCell(14.7, 6_582_331.12, 'months'), '14,70 meses');
    assert.equal(formatters.formatPaybackMonths(14.7), '14,70 meses');

    // OM-001 SSR: zero recovery renders "No aplica" instead of "0,0 meses"
    const zeroRecoveryData = structuredClone(estimateMock);
    zeroRecoveryData.inputs.current_utilization_pct = 100;
    zeroRecoveryData.outputs.recoverable_value_usd = { low: 0, central: 0, high: 0, unit: 'USD/year' };
    zeroRecoveryData.outputs.estimated_recovery_time_months = { low: 0, central: 0, high: 0, unit: 'months' };
    const zeroHtml = renderToStaticMarkup(React.createElement(RecoveryInsightsCard, { data: zeroRecoveryData }));
    assert.match(zeroHtml, /No aplica/);
    assert.match(zeroHtml, /Sin valor recuperable estimado/);

    // OM-001 SSR: normal 20 MW / 55% / air keeps numeric payback
    const normalHtml = renderToStaticMarkup(React.createElement(RecoveryInsightsCard, { data: estimateMock }));
    assert.match(normalHtml, /14,01/);
    assert.doesNotMatch(normalHtml, /No aplica/);

    // VF-001: stale scenario banner and invalid utilization validation
    const invalidUtil = validateCalculatorInputs('20', '110', 'air-cooled');
    assert.equal(invalidUtil.valid, false);
    assert.equal(invalidUtil.parsedInput, null);
    const staleBanner = formatters.formatStaleScenarioBanner({
      facility_mw: 20,
      current_utilization_pct: 55,
      cooling_type: 'air-cooled',
    });
    assert.match(staleBanner, /Entrada inválida/);
    assert.match(staleBanner, /20 MW · 55 % · Aire/);

    // VF-002: ultra-compact mobile formatter without altering formatCompactUsd
    assert.equal(formatters.formatCompactUsd(27_845_754.61), '$27,85 M');
    assert.equal(formatters.formatUltraCompactUsd(27_845_754.61), '$27,8M');
    assert.equal(formatters.formatUltraCompactUsd(19_492_028.23), '$19,5M');
    assert.equal(formatters.formatUltraCompactUsd(642_978.3), '$643K');
    assert.equal(formatters.formatUltraCompactUsd(0), '$0');

    // VF-003 + B2B Spanish AssumptionsAuditView: zero interactive/focusable descendants inside any <summary>
    const auditHtml = renderToStaticMarkup(
      React.createElement(AssumptionsAuditView, {
        assumptions: benchmarksData,
        assumptionsLoading: false,
        assumptionsUsed: estimateMock.assumptions_used,
        revalidateFeedback: { tone: 'ok', message: 'Caché vigente · sin cambios (304)' },
      })
    );
    assert.doesNotMatch(auditHtml, /\(RF8\)/);
    assert.match(auditHtml, /Supuestos públicos auditables/);
    assert.match(auditHtml, /Notas técnicas de auditoría del dataset/);
    assert.match(auditHtml, /Auditado/);
    assert.match(auditHtml, /Caché vigente · sin cambios \(304\)/);
    const summaries = auditHtml.match(/<summary[\s\S]*?<\/summary>/g) || [];
    // 1 collapsed dataset notes summary + 6 active assumption summaries
    assert.equal(summaries.length, 7);
    for (const summary of summaries) {
      assert.doesNotMatch(summary, /tabindex=/i);
      assert.doesNotMatch(summary, /<(button|a|input|select|textarea)\b/i);
    }

    // Spanish enum translations & cooling localization
    assert.equal(formatters.formatConfidence('high'), 'Alta');
    assert.equal(formatters.formatConfidence('medium'), 'Media');
    assert.equal(formatters.formatConfidence('low'), 'Baja');
    assert.equal(formatters.formatDatasetStatus('audited'), 'Auditado');
    assert.equal(formatters.formatDatasetStatus('preliminary_seed'), 'Semilla preliminar');
    assert.equal(
      formatters.localizeCoolingText('Benchmark de Utilización (air-cooled)'),
      'Benchmark de Utilización (Aire)'
    );
    assert.equal(
      formatters.localizeCoolingText('Eficiencia Térmica PUE (liquid-cooled)'),
      'Eficiencia Térmica PUE (Líquida)'
    );
    assert.equal(
      formatters.localizeCoolingText('Eficiencia Térmica PUE (hybrid)'),
      'Eficiencia Térmica PUE (Híbrida)'
    );

    // Revalidate feedback copy (304, 200 fresh, error)
    assert.equal(
      formatters.formatRevalidateFeedback('not_modified', '1.0.0'),
      'Caché vigente · sin cambios (304)'
    );
    assert.equal(
      formatters.formatRevalidateFeedback('fresh', '1.0.0'),
      'Supuestos actualizados (v1.0.0)'
    );
    assert.match(formatters.formatRevalidateFeedback('error'), /No se pudo revalidar/);

    // Tornado dynamic executive summary (positive impact vs. zero impact at 100%)
    const summaryPositive = formatters.formatTornadoExecutiveSummary(estimateMock.sensitivity);
    assert.match(summaryPositive, /^Principal palanca: Benchmark de Utilización \(Aire\)/);
    assert.match(summaryPositive, /\$8,62 M/);
    const zeroSensitivity = estimateMock.sensitivity.map((item) => ({
      ...item,
      low_output_usd: 0,
      central_output_usd: 0,
      high_output_usd: 0,
      impact_usd_delta: 0,
    }));
    assert.equal(
      formatters.formatTornadoExecutiveSummary(zeroSensitivity),
      'Sin variación económica en este escenario (capacidad varada = 0 MW).'
    );

    // Honest delta badge: suppresses delta when facility_mw changes (scale change != operational saving)
    const { advanceDeltaTracker, createInitialDeltaTrackerState } =
      await server.ssrLoadModule('/src/utils/delta.ts');
    const est300 = structuredClone(estimateMock);
    est300.inputs = { facility_mw: 300, current_utilization_pct: 55, cooling_type: 'air-cooled' };
    est300.outputs.annual_financial_loss_usd.central = 197_469_933.45;
    const est50 = structuredClone(estimateMock);
    est50.inputs = { facility_mw: 50, current_utilization_pct: 55, cooling_type: 'air-cooled' };
    est50.outputs.annual_financial_loss_usd.central = 32_911_655.58;
    const est50Liquid = structuredClone(estimateMock);
    est50Liquid.inputs = { facility_mw: 50, current_utilization_pct: 55, cooling_type: 'liquid-cooled' };
    est50Liquid.outputs.annual_financial_loss_usd.central = 25_888_051.98;

    const d1 = advanceDeltaTracker(createInitialDeltaTrackerState(), est300, 1000);
    const d2 = advanceDeltaTracker(d1, est50, 1300);
    assert.equal(d2.delta, null);
    const d3 = advanceDeltaTracker(d2, est50Liquid, 1600);
    assert.ok(d3.delta);
    assert.equal(d3.delta.baselineInputs.facility_mw, 50);
    assert.equal(d3.delta.baselineInputs.cooling_type, 'air-cooled');

    // OM-002: honest labels at 0% utilization (no "MW productivos" or "Activa (N)")
    const { ExecutiveHeroCard } = await server.ssrLoadModule('/src/components/ExecutiveHeroCard.tsx');
    const zeroUtilData = structuredClone(estimateMock);
    zeroUtilData.inputs.current_utilization_pct = 0;
    const zeroUtilHtml = renderToStaticMarkup(
      React.createElement(ExecutiveHeroCard, { data: zeroUtilData, assumptions: benchmarksData })
    );
    assert.match(zeroUtilHtml, /Sin carga activa \(0 %\)/);
    assert.match(zeroUtilHtml, /Margen no varado/);
    assert.doesNotMatch(zeroUtilHtml, /MW productivos/);

    // Compact Tornado in 0 MW stranded scenario
    const { SensitivityTornado } = await server.ssrLoadModule('/src/components/SensitivityTornado.tsx');
    const zeroTornadoHtml = renderToStaticMarkup(
      React.createElement(SensitivityTornado, {
        items: zeroSensitivity,
        assumptionsUsedCount: 6,
      })
    );
    assert.match(zeroTornadoHtml, /data-testid="tornado-zero-state"/);
    assert.doesNotMatch(zeroTornadoHtml, /role="list"/);

    // 60fps Live Preview parity: interpolateEstimateFromAnchor(anchor0, 55) == estimateMock (< 0.01)
    const { interpolateEstimateFromAnchor } = await server.ssrLoadModule('/src/utils/livePreview.ts');
    const anchor0 = structuredClone(estimateMock);
    const pct0 = {
      low: estimateMock.outputs.stranded_capacity_pct.low + 55,
      central: estimateMock.outputs.stranded_capacity_pct.central + 55,
      high: estimateMock.outputs.stranded_capacity_pct.high + 55,
      unit: '%',
    };
    const mw0 = {
      low: Number((20 * (pct0.low / 100)).toFixed(2)),
      central: Number((20 * (pct0.central / 100)).toFixed(2)),
      high: Number((20 * (pct0.high / 100)).toFixed(2)),
      unit: 'MW',
    };
    const loss0 = {
      low: Number((mw0.low * estimateMock.kpis.usd_per_mw_lost.low).toFixed(2)),
      central: Number((mw0.central * estimateMock.kpis.usd_per_mw_lost.central).toFixed(2)),
      high: Number((mw0.high * estimateMock.kpis.usd_per_mw_lost.high).toFixed(2)),
      unit: 'USD/year',
    };
    const rec0 = {
      low: Number((loss0.low * 0.3).toFixed(2)),
      central: Number((loss0.central * 0.5).toFixed(2)),
      high: Number((loss0.high * 0.7).toFixed(2)),
      unit: 'USD/year',
    };
    anchor0.inputs = { facility_mw: 20, current_utilization_pct: 0, cooling_type: 'air-cooled' };
    anchor0.outputs.stranded_capacity_pct = pct0;
    anchor0.outputs.stranded_capacity_mw = mw0;
    anchor0.outputs.annual_financial_loss_usd = loss0;
    anchor0.outputs.recoverable_value_usd = rec0;
    anchor0.kpis.utilization_vs_benchmark_pct = {
      current: 0,
      benchmark_central: 72.5,
      gap_pct: -72.5,
      unit: '%',
    };
    anchor0.kpis.effective_vs_paid_capacity_mw = {
      paid_mw: 20,
      effective_central_mw: Number((20 - mw0.central).toFixed(2)),
      unit: 'MW',
    };

    const preview55 = interpolateEstimateFromAnchor(anchor0, 55, estimateMock.sensitivity);
    for (const metric of [
      'stranded_capacity_pct',
      'stranded_capacity_mw',
      'annual_financial_loss_usd',
      'recoverable_value_usd',
      'estimated_recovery_time_months',
    ]) {
      for (const tier of ['low', 'central', 'high']) {
        assert.ok(
          Math.abs(preview55.outputs[metric][tier] - estimateMock.outputs[metric][tier]) <= 0.015,
          `Parity mismatch on ${metric}.${tier}: ${preview55.outputs[metric][tier]} vs ${estimateMock.outputs[metric][tier]}`
        );
      }
    }
    for (const tier of ['low', 'central', 'high']) {
      assert.ok(
        Math.abs(
          preview55.kpis.usd_per_mw_lost[tier] - estimateMock.kpis.usd_per_mw_lost[tier]
        ) < 0.01
      );
    }
    assert.equal(preview55.kpis.utilization_vs_benchmark_pct.current, 55);
    assert.equal(preview55.kpis.utilization_vs_benchmark_pct.gap_pct, -17.5);
    assert.ok(
      Math.abs(
        preview55.kpis.effective_vs_paid_capacity_mw.effective_central_mw -
          estimateMock.kpis.effective_vs_paid_capacity_mw.effective_central_mw
      ) < 0.01
    );

    // 100% edge case from anchor0 -> 0 MW, 0 loss, 0 payback ("No aplica" in OM-001)
    const preview100 = interpolateEstimateFromAnchor(anchor0, 100);
    assert.equal(preview100.outputs.stranded_capacity_mw.high, 0);
    assert.equal(preview100.outputs.annual_financial_loss_usd.high, 0);
    assert.equal(preview100.outputs.recoverable_value_usd.high, 0);
    assert.equal(preview100.outputs.estimated_recovery_time_months.high, 0);
    assert.equal(preview100.kpis.effective_vs_paid_capacity_mw.effective_central_mw, 20);
    assert.equal(
      formatters.formatPaybackCell(
        preview100.outputs.estimated_recovery_time_months.central,
        preview100.outputs.recoverable_value_usd.central,
        'months'
      ),
      'No aplica'
    );
  } finally {
    await server.close();
  }
});

test('Demo Day chaos & resilience: ErrorBoundary, NaN/Infinity guards, extreme inputs and CountUpValue', async () => {
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
  try {
    const { ErrorBoundary } = await server.ssrLoadModule('/src/components/ErrorBoundary.tsx');
    const { CountUpValue } = await server.ssrLoadModule('/src/components/ui/CountUpValue.tsx');
    const { validateCalculatorInputs } = await server.ssrLoadModule('/src/hooks/useCalculator.ts');
    const { interpolateEstimateFromAnchor, isValidEstimateAnchor } =
      await server.ssrLoadModule('/src/utils/livePreview.ts');
    const formatters = await server.ssrLoadModule('/src/utils/formatters.ts');

    // 1. ErrorBoundary catches child crash and renders recovery fallback (zero white screen)
    const derived = ErrorBoundary.getDerivedStateFromError(new Error('boom'));
    assert.deepEqual(derived, { hasError: true });
    const boundary = new ErrorBoundary({ children: null, sectionLabel: 'Análisis' });
    boundary.state = derived;
    const fallbackHtml = renderToStaticMarkup(boundary.render());
    assert.match(fallbackHtml, /data-testid="error-boundary-fallback"/);
    assert.match(fallbackHtml, /Restablecer caso base/);
    assert.match(fallbackHtml, /Análisis/);

    // 2. livePreview & formatters under chaos inputs (-10, 0, 55, 100, 150, NaN, Infinity, zero anchor)
    const zeroAnchor = structuredClone(estimateMock);
    for (const metric of [
      'stranded_capacity_pct',
      'stranded_capacity_mw',
      'annual_financial_loss_usd',
      'recoverable_value_usd',
      'estimated_recovery_time_months',
    ]) {
      zeroAnchor.outputs[metric] = { low: 0, central: 0, high: 0, unit: zeroAnchor.outputs[metric].unit };
    }
    assert.equal(isValidEstimateAnchor(zeroAnchor), true);
    const badAnchor = structuredClone(zeroAnchor);
    badAnchor.outputs.annual_financial_loss_usd.central = Number.NaN;
    assert.equal(isValidEstimateAnchor(badAnchor), false);

    for (const chaosUtil of [-10, 0, 55, 100, 150, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const out = interpolateEstimateFromAnchor(zeroAnchor, chaosUtil);
      assert.ok(Number.isFinite(out.outputs.annual_financial_loss_usd.central));
      assert.ok(Number.isFinite(out.outputs.recoverable_value_usd.central));
      assert.ok(Number.isFinite(out.outputs.estimated_recovery_time_months.central));
      assert.ok(Number.isFinite(out.kpis.effective_vs_paid_capacity_mw.effective_central_mw));
      assert.doesNotMatch(formatters.formatCompactUsd(chaosUtil), /NaN|Infinity/i);
      assert.doesNotMatch(formatters.formatUltraCompactUsd(chaosUtil), /NaN|Infinity/i);
      assert.doesNotMatch(formatters.formatFixedNumber(chaosUtil), /NaN|Infinity/i);
    }

    // 3. Extreme facility_mw validation parity with backend/core/schemas.py (0 < mw <= 1_000_000) + comma decimal
    for (const badMw of ['0', '-5', '1000001', 'NaN', 'Infinity', '']) {
      const res = validateCalculatorInputs(badMw, '55', 'air-cooled');
      assert.equal(res.valid, false, `Expected ${badMw} to be rejected`);
      assert.equal(res.parsedInput, null);
    }
    const commaValid = validateCalculatorInputs('20,5', '55,5', 'air-cooled');
    assert.equal(commaValid.valid, true);
    assert.equal(commaValid.parsedInput.facility_mw, 20.5);
    assert.equal(commaValid.parsedInput.current_utilization_pct, 55.5);

    // 4. CountUpValue safe rendering for 0, NaN, Infinity and millions
    for (const val of [0, Number.NaN, Number.POSITIVE_INFINITY, 40_000_000]) {
      const html = renderToStaticMarkup(
        React.createElement(CountUpValue, {
          value: val,
          format: (v) => formatters.formatCompactUsd(v, { signed: 'loss' }),
        })
      );
      assert.doesNotMatch(html, /NaN|Infinity/i);
    }
    const millionHtml = renderToStaticMarkup(
      React.createElement(CountUpValue, {
        value: 40_000_000,
        format: (v) => formatters.formatCompactUsd(v, { signed: 'loss' }),
      })
    );
    assert.match(millionHtml, /-\$40,00 M/);
  } finally {
    await server.close();
  }
});

test('Audit A closures (2F): provisional badges, thermal plateau parity, 3-state slider, offline banner and catch reset', async () => {
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' });
  try {
    const { ExecutiveHeroCard } = await server.ssrLoadModule('/src/components/ExecutiveHeroCard.tsx');
    const { RecoveryInsightsCard } = await server.ssrLoadModule('/src/components/RecoveryInsightsCard.tsx');
    const { SensitivityTornado } = await server.ssrLoadModule('/src/components/SensitivityTornado.tsx');
    const { interpolateEstimateFromAnchor } = await server.ssrLoadModule('/src/utils/livePreview.ts');
    const formatters = await server.ssrLoadModule('/src/utils/formatters.ts');

    // 1. Provisional badges visible ONLY when isProvisional === true
    const heroProv = renderToStaticMarkup(
      React.createElement(ExecutiveHeroCard, { data: estimateMock, isProvisional: true })
    );
    const heroConf = renderToStaticMarkup(
      React.createElement(ExecutiveHeroCard, { data: estimateMock, isProvisional: false })
    );
    assert.match(heroProv, /Vista previa provisional/);
    assert.doesNotMatch(heroConf, /Vista previa provisional/);

    const recProv = renderToStaticMarkup(
      React.createElement(RecoveryInsightsCard, { data: estimateMock, isProvisional: true })
    );
    const recConf = renderToStaticMarkup(
      React.createElement(RecoveryInsightsCard, { data: estimateMock, isProvisional: false })
    );
    assert.match(recProv, /Vista previa provisional/);
    assert.doesNotMatch(recConf, /Vista previa provisional/);

    const tornadoProv = renderToStaticMarkup(
      React.createElement(SensitivityTornado, {
        items: estimateMock.sensitivity,
        assumptionsUsedCount: 6,
        isProvisional: true,
      })
    );
    const tornadoConf = renderToStaticMarkup(
      React.createElement(SensitivityTornado, {
        items: estimateMock.sensitivity,
        assumptionsUsedCount: 6,
        isProvisional: false,
      })
    );
    assert.match(tornadoProv, /Sensibilidad del último cálculo confirmado · se actualiza al confirmar/);
    assert.match(tornadoProv, /opacity-75/);
    assert.doesNotMatch(tornadoConf, /Sensibilidad del último cálculo confirmado/);

    // 2. Thermal plateau parity across air (75, 85, 94.6, 98, 100), liquid (85), hybrid (85)
    const makeAnchor0 = (cooling, pueLow, pueCentral, pueHigh) => {
      const a0 = structuredClone(estimateMock);
      a0.inputs = { facility_mw: 20, current_utilization_pct: 0, cooling_type: cooling };
      const pctLow = 65 + (pueLow - 1) * 10;
      const pctCentral = 72.5 + (pueCentral - 1) * 10;
      const pctHigh = 80 + (pueHigh - 1) * 10;
      a0.outputs.stranded_capacity_pct = { low: pctLow, central: pctCentral, high: pctHigh, unit: '%' };
      a0.outputs.stranded_capacity_mw = {
        low: Number((20 * pctLow / 100).toFixed(2)),
        central: Number((20 * pctCentral / 100).toFixed(2)),
        high: Number((20 * pctHigh / 100).toFixed(2)),
        unit: 'MW',
      };
      return a0;
    };

    const airAnchor = makeAnchor0('air-cooled', 1.38, 1.54, 1.91);
    for (const [u, expectedCentralPct] of [
      [75, 5.4],
      [85, 5.4],
      [94.6, 5.4],
      [98, 2.0],
      [100, 0.0],
    ]) {
      const res = interpolateEstimateFromAnchor(airAnchor, u);
      assert.ok(
        Math.abs(res.outputs.stranded_capacity_pct.central - expectedCentralPct) <= 0.01,
        `air @ ${u}%: got ${res.outputs.stranded_capacity_pct.central}, expected ${expectedCentralPct}`
      );
    }

    const liquidAnchor = makeAnchor0('liquid-cooled', 1.1, 1.14, 1.18);
    assert.ok(Math.abs(interpolateEstimateFromAnchor(liquidAnchor, 85).outputs.stranded_capacity_pct.central - 1.4) <= 0.01);

    const hybridAnchor = makeAnchor0('hybrid', 1.18, 1.34, 1.54);
    assert.ok(Math.abs(interpolateEstimateFromAnchor(hybridAnchor, 85).outputs.stranded_capacity_pct.central - 3.4) <= 0.01);

    // 3. 3-state slider thermal phase helper
    assert.equal(formatters.resolveSliderThermalPhase(55, 72.5, 4.58), 'gap');
    assert.equal(formatters.resolveSliderThermalPhase(80, 72.5, 1.08), 'thermal_plateau');
    assert.equal(formatters.resolveSliderThermalPhase(100, 72.5, 0), 'optimized');

    // 4. Offline contingency mismatch banner
    const offlineMsg = formatters.formatOfflineMismatchBanner({
      facility_mw: 20,
      current_utilization_pct: 55,
      cooling_type: 'air-cooled',
    });
    assert.match(offlineMsg, /Modo contingencia offline/);
    assert.match(offlineMsg, /20 MW · 55 % · Aire/);

    // 5. useCalculator executeEstimate catch block always clears isLivePreview and exposes restoreLastConfirmed
    const hookSrc = fs.readFileSync(path.join(__dirname, '../src/hooks/useCalculator.ts'), 'utf8');
    const execStart = hookSrc.indexOf('const executeEstimate = useCallback(');
    const execBody = hookSrc.slice(execStart);
    const catchBlock = execBody.slice(execBody.indexOf('} catch (err) {'), execBody.indexOf('} finally {'));
    assert.match(catchBlock, /setIsLivePreview\(false\)/);
    assert.ok(catchBlock.indexOf('setIsLivePreview(false)') < catchBlock.indexOf('err.status === 429'));
    assert.match(hookSrc, /restoreLastConfirmed/);

    // 6. Decimal .5 slider regression: parseLocaleNumber & validateCalculatorInputs
    const { parseLocaleNumber, validateCalculatorInputs } =
      await server.ssrLoadModule('/src/hooks/useCalculator.ts');
    for (const [raw, expected] of [
      ['94.5', 94.5],
      ['66.5', 66.5],
      ['49.5', 49.5],
      ['84.5', 84.5],
      ['94,5', 94.5],
      ['0.5', 0.5],
      ['20.5', 20.5],
      ['20,5', 20.5],
      ['100', 100],
      ['1000000', 1_000_000],
      ['1.234,56', 1234.56],
      ['1,234.56', 1234.56],
      ['1e-6', 1e-6],
    ]) {
      assert.equal(parseLocaleNumber(raw), expected, `parseLocaleNumber(${raw}) failed`);
    }
    for (const dirty of ['', 'abc', 'NaN', '1..2', '1,,2']) {
      assert.ok(Number.isNaN(parseLocaleNumber(dirty)), `Expected NaN for ${dirty}`);
    }
    for (const validUtil of ['94.5', '66.5', '49.5', '84.5', '94,5', '0.5', '100']) {
      const check = validateCalculatorInputs('20.5', validUtil, 'air-cooled');
      assert.equal(check.valid, true, `Expected valid utilization ${validUtil}`);
      assert.equal(check.errorMessage, null);
    }
    for (const invalidUtil of ['100.5', '-0.5']) {
      const check = validateCalculatorInputs('20', invalidUtil, 'air-cooled');
      assert.equal(check.valid, false, `Expected invalid utilization ${invalidUtil}`);
    }
  } finally {
    await server.close();
  }
});
