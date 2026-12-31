const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs
  .readFileSync(path.join(__dirname, '../src/services/apiClient.ts'), 'utf8')
  .replace('import.meta.env.VITE_API_URL', 'undefined');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
}).outputText;

const typesSource = fs.readFileSync(path.join(__dirname, '../src/types/api.ts'), 'utf8');
const typesCompiled = ts.transpileModule(typesSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
}).outputText;
const typesExports = {};
vm.runInNewContext(typesCompiled, { exports: typesExports });

const deltaSource = fs.readFileSync(path.join(__dirname, '../src/utils/delta.ts'), 'utf8');
const deltaCompiled = ts.transpileModule(deltaSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
}).outputText;
const deltaExports = {};
vm.runInNewContext(deltaCompiled, { exports: deltaExports });

const rateBudgetSource = fs.readFileSync(
  path.join(__dirname, '../src/utils/rateBudget.ts'),
  'utf8'
);
const rateBudgetCompiled = ts.transpileModule(rateBudgetSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
}).outputText;
const rateBudgetExports = {};
vm.runInNewContext(rateBudgetCompiled, { exports: rateBudgetExports });

const mock = require('../src/mocks/estimateMock.json');
const benchmarks = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../data/benchmarks.json'), 'utf8')
);
const input = { facility_mw: 3, current_utilization_pct: 10, cooling_type: 'hybrid' };

function client(fetchImpl) {
  const exportsObj = {};
  vm.runInNewContext(compiled, {
    exports: exportsObj,
    require: () => mock,
    fetch: fetchImpl,
    AbortController,
    setTimeout,
    clearTimeout,
    Date,
  });
  return exportsObj;
}

function makeResponse(status, body, headerMap = {}) {
  const normalized = Object.fromEntries(
    Object.entries(headerMap).map(([k, v]) => [k.toLowerCase(), v])
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => normalized[name.toLowerCase()] ?? null,
    },
    json: async () => body,
  };
}

test('contract constants and estimateMock align with active data/benchmarks.json (dynamic assumptions_used, OAT invariants, 1M MW cap)', () => {
  assert.equal(typesExports.MAX_FACILITY_MW, 1_000_000);
  assert.equal(typesExports.HIGH_FACILITY_WARNING_MW, 500);
  assert.equal(typesExports.EXPECTED_OAT_DRIVER_COUNT, 4);

  const expectedAssumptionsUsed = benchmarks.assumptions
    .filter(
      (item) => item.cooling_type === mock.inputs.cooling_type || item.cooling_type === 'all'
    )
    .map((item) => item.id)
    .sort();

  assert.equal(mock.model_version, benchmarks.metadata.model_version);
  assert.equal(mock.dataset_version, benchmarks.metadata.dataset_version);
  assert.equal(mock.dataset_status, benchmarks.metadata.status);
  assert.equal(mock.sensitivity.length, typesExports.EXPECTED_OAT_DRIVER_COUNT);
  assert.ok(mock.sensitivity.every((item) => item.assumption_id !== 'ASM-009'));
  assert.deepEqual(mock.assumptions_used, expectedAssumptionsUsed);

  const loss = mock.outputs.annual_financial_loss_usd;
  const recoverable = mock.outputs.recoverable_value_usd;
  assert.ok(Number.isFinite(loss.central) && loss.low <= loss.central && loss.central <= loss.high);
  assert.ok(
    recoverable.low <= loss.low &&
      recoverable.central <= loss.central &&
      recoverable.high <= loss.high
  );
  assert.equal(
    Number(
      (
        mock.kpis.effective_vs_paid_capacity_mw.paid_mw -
        mock.outputs.stranded_capacity_mw.central
      ).toFixed(2)
    ),
    mock.kpis.effective_vs_paid_capacity_mw.effective_central_mw
  );
});

test('connectivity failure returns fixed, separately identified demo mock by default', async () => {
  const result = await client(async () => {
    throw new TypeError('offline');
  }).fetchEstimate(input);
  assert.equal(result.mode, 'mock_fallback');
  assert.equal(result.data.inputs.facility_mw, 20);
  assert.match(result.notice, /ejemplo fijo/);
});

test('connectivity failure throws honest ApiError when allowOfflineMock is false', async () => {
  const api = client(async () => {
    throw new TypeError('offline');
  });
  await assert.rejects(
    api.fetchEstimate(input, { allowOfflineMock: false }),
    (err) => err.status === 0 && err.code === 'NETWORK_ERROR'
  );
});

for (const status of [413, 422, 429, 500]) {
  test(`HTTP ${status} is surfaced without mock fallback and propagates request_id`, async () => {
    const api = client(async () =>
      makeResponse(
        status,
        {
          error: {
            code: 'TEST_CODE',
            message: 'different server text',
            request_id: `req-${status}-abc`,
            details: [{ field: 'body.facility_mw', code: 'bad', message: 'invalid' }],
          },
        },
        { 'X-Request-ID': `req-${status}-abc` }
      )
    );
    await assert.rejects(
      api.fetchEstimate(input),
      (err) =>
        err.status === status &&
        err.code === 'TEST_CODE' &&
        err.requestId === `req-${status}-abc` &&
        err.details.length === 1
    );
  });
}

test('successful response preserves API data, submitted parameters, and X-Request-ID', async () => {
  let submitted;
  const api = client(async (_url, init) => {
    submitted = JSON.parse(init.body);
    return makeResponse(200, { ...mock, inputs: input }, { 'X-Request-ID': 'req-live-123' });
  });
  const result = await api.fetchEstimate(input);
  assert.equal(result.mode, 'live');
  assert.equal(result.requestId, 'req-live-123');
  assert.deepEqual(submitted, input);
  assert.deepEqual(result.data.inputs, input);
});

test('invalid success JSON is an error, not a mock', async () => {
  const api = client(async () => ({
    ok: true,
    status: 200,
    headers: { get: () => 'req-bad-json' },
    json: async () => {
      throw new Error('bad JSON');
    },
  }));
  await assert.rejects(
    api.fetchEstimate(input),
    (err) => err.code === 'INVALID_RESPONSE' && err.requestId === 'req-bad-json'
  );
});

test('fetchAssumptions caches ETag and sends If-None-Match handling 304 Not Modified', async () => {
  const calls = [];
  const catalog = {
    metadata: {
      dataset_version: '9.9.9-unit-test',
      model_version: '0.1.0',
      status: 'audited',
      last_updated: '2099-01-01',
      maintainer: 'Equipo 42',
      notes: 'synthetic unit stub',
    },
    assumptions: [{ id: 'ASM-001', variable: 'pue_air_cooled' }],
  };

  const api = client(async (_url, init) => {
    calls.push(init?.headers || {});
    if (calls.length === 1) {
      return makeResponse(200, catalog, { ETag: '"9.9.9-unit-test-abc123"' });
    }
    return makeResponse(304, null, { ETag: '"9.9.9-unit-test-abc123"' });
  });

  const first = await api.fetchAssumptions();
  const second = await api.fetchAssumptions();

  assert.deepEqual(first, catalog);
  assert.deepEqual(second, catalog);
  assert.equal(calls.length, 2);
  assert.equal(calls[0]['If-None-Match'], undefined);
  assert.equal(calls[1]['If-None-Match'], '"9.9.9-unit-test-abc123"');
});

test('checkApiHealth reads enriched /health payload', async () => {
  const payload = {
    status: 'ok',
    model_version: '0.1.0',
    dataset_version: '9.9.9-unit-test',
    dataset_status: 'audited',
    assumptions_loaded: 10,
  };
  let requestedUrl = '';
  const api = client(async (url) => {
    requestedUrl = url;
    return makeResponse(200, payload);
  });

  const health = await api.checkApiHealth();
  assert.match(requestedUrl, /\/health$/);
  assert.deepEqual(health, payload);
});

function makeEstimate(mw, util, cooling, lossCentral, recoveryCentral = 0, strandedMw = 0) {
  return {
    ...mock,
    inputs: {
      facility_mw: mw,
      current_utilization_pct: util,
      cooling_type: cooling,
    },
    outputs: {
      ...mock.outputs,
      annual_financial_loss_usd: {
        ...mock.outputs.annual_financial_loss_usd,
        central: lossCentral,
      },
      recoverable_value_usd: {
        ...mock.outputs.recoverable_value_usd,
        central: recoveryCentral,
      },
      stranded_capacity_mw: {
        ...mock.outputs.stranded_capacity_mw,
        central: strandedMw,
      },
    },
  };
}

test('calculateLossDelta handles loss increase, drop to $0 (-100%), rise from $0 (no NaN/Infinity), and zero diff', () => {
  const { calculateLossDelta } = deltaExports;

  // 1. Increase in annual financial loss
  const inc = calculateLossDelta(10_000_000, 15_000_000);
  assert.ok(inc);
  assert.equal(inc.lossDeltaUsd, 5_000_000);
  assert.equal(inc.lossDeltaPct, 50);

  // 2. Drop to $0.00 (100% utilization) -> -100% and never suppressed as falsy
  const toZero = calculateLossDelta(62_700_000, 0);
  assert.ok(toZero);
  assert.equal(toZero.lossDeltaUsd, -62_700_000);
  assert.equal(toZero.lossDeltaPct, -100);

  // 3. Rise from $0.00 -> valid positive USD delta with null pct (no NaN/Infinity)
  const fromZero = calculateLossDelta(0, 51_000_000);
  assert.ok(fromZero);
  assert.equal(fromZero.lossDeltaUsd, 51_000_000);
  assert.equal(fromZero.lossDeltaPct, null);
  assert.equal(Number.isFinite(fromZero.lossDeltaUsd), true);

  // 4. Zero / sub-epsilon diff -> null
  assert.equal(calculateLossDelta(8_995_759.49, 8_995_759.49), null);
  assert.equal(calculateLossDelta(0, 0), null);
});

test('advanceDeltaTracker anchors baseline during continuous drag, preserves badge on idle/resubmit, and promotes after >= 1200 ms pause', () => {
  const { advanceDeltaTracker, createInitialDeltaTrackerState } = deltaExports;

  const s0 = createInitialDeltaTrackerState();
  const base50_14 = makeEstimate(50, 14, 'air-cooled', 62_700_000);
  const mid50_50 = makeEstimate(50, 50, 'air-cooled', 31_350_000);
  const zero50_100 = makeEstimate(50, 100, 'air-cooled', 0);
  const rise50_25 = makeEstimate(50, 25, 'air-cooled', 51_000_000);

  // Initial load seeds baseline with null delta
  const s1 = advanceDeltaTracker(s0, base50_14, 1000);
  assert.equal(s1.delta, null);

  // Continuous drag (< 1200ms between ticks) stays anchored to 50MW / 14%
  const s2 = advanceDeltaTracker(s1, mid50_50, 1200);
  assert.ok(s2.delta);
  assert.equal(s2.delta.lossDeltaUsd, -31_350_000);
  assert.equal(s2.delta.lossDeltaPct, -50);

  const s3 = advanceDeltaTracker(s2, zero50_100, 1360);
  assert.ok(s3.delta);
  assert.equal(s3.delta.lossDeltaUsd, -62_700_000);
  assert.equal(s3.delta.lossDeltaPct, -100);

  // Identical re-submit even after 5 seconds keeps the visible -100% Delta Badge intact
  const s4 = advanceDeltaTracker(s3, zero50_100, 6500);
  assert.ok(s4.delta);
  assert.equal(s4.delta.lossDeltaUsd, -62_700_000);
  assert.equal(s4.delta.lossDeltaPct, -100);

  // New interaction after >= 1200ms pause promotes $0.00 as new baseline and rises cleanly without Infinity
  const s5 = advanceDeltaTracker(s4, rise50_25, 6800);
  assert.ok(s5.delta);
  assert.equal(s5.delta.lossDeltaUsd, 51_000_000);
  assert.equal(s5.delta.lossDeltaPct, null);

  // Returning directly to the active baseline ($0.00) clears the badge cleanly
  const s6 = advanceDeltaTracker(s5, zero50_100, 7000);
  assert.equal(s6.delta, null);
});

test('rateBudget enforces <= 100 req/min (< 120 backend limit) over 60s continuous drag (376 changes @ 160ms) with exact trailing flush', () => {
  const {
    BACKEND_RATE_LIMIT_PER_MINUTE,
    DEFAULT_RATE_BUDGET_CONFIG,
    createRateLimitedPlan,
    scheduleValue,
    flushPendingValue,
  } = rateBudgetExports;

  assert.equal(BACKEND_RATE_LIMIT_PER_MINUTE, 120);
  assert.ok(DEFAULT_RATE_BUDGET_CONFIG.maxRequests < BACKEND_RATE_LIMIT_PER_MINUTE);

  let plan = createRateLimitedPlan();
  const dispatched = [];
  const totalChanges = 376; // t = 0, 160, 320, ..., 60,000 ms (full 60s continuous drag)

  for (let idx = 0; idx < totalChanges; idx += 1) {
    const t = idx * 160;

    // Fire any pending scheduled trailing timer that became due at or before `t`
    while (plan.scheduledAtMs !== null && plan.scheduledAtMs <= t) {
      const fireAt = plan.scheduledAtMs;
      const flushed = flushPendingValue(plan, fireAt, DEFAULT_RATE_BUDGET_CONFIG);
      plan = flushed.plan;
      if (flushed.dispatched !== null) {
        dispatched.push({ value: flushed.dispatched, at: fireAt });
      }
    }

    const scheduled = scheduleValue(plan, idx, t, DEFAULT_RATE_BUDGET_CONFIG);
    plan = scheduled.plan;
    if (scheduled.dispatched !== null) {
      dispatched.push({ value: scheduled.dispatched, at: t });
    }
  }

  // Run final trailing flush after user stops dragging so UI always catches up to last input
  let safetySteps = 0;
  while (plan.pending !== null && plan.scheduledAtMs !== null && safetySteps < 5) {
    safetySteps += 1;
    const fireAt = plan.scheduledAtMs;
    const flushed = flushPendingValue(plan, fireAt, DEFAULT_RATE_BUDGET_CONFIG);
    plan = flushed.plan;
    if (flushed.dispatched !== null) {
      dispatched.push({ value: flushed.dispatched, at: fireAt });
    }
  }

  assert.equal(plan.pending, null);
  assert.ok(dispatched.length > 0);
  // Final emitted value MUST match exact last user input (375)
  assert.equal(dispatched[dispatched.length - 1].value, totalChanges - 1);

  // Short burst responsiveness: first 10 dispatches stay at 160 ms cadence
  for (let i = 1; i < 10; i += 1) {
    assert.equal(dispatched[i].at - dispatched[i - 1].at, 160);
  }

  // Strict sliding-window invariant: EVERY 60,000 ms window has <= 100 requests (< 120 backend limit)
  const inFirst60s = dispatched.filter((entry) => entry.at <= 60_000).length;
  assert.ok(
    inFirst60s <= DEFAULT_RATE_BUDGET_CONFIG.maxRequests,
    `Expected <= ${DEFAULT_RATE_BUDGET_CONFIG.maxRequests} requests in 60s, got ${inFirst60s}`
  );
  assert.ok(inFirst60s < BACKEND_RATE_LIMIT_PER_MINUTE);

  for (const entry of dispatched) {
    const windowCount = dispatched.filter(
      (other) => other.at >= entry.at - 60_000 && other.at <= entry.at
    ).length;
    assert.ok(
      windowCount <= DEFAULT_RATE_BUDGET_CONFIG.maxRequests,
      `Sliding window at t=${entry.at} exceeded budget: ${windowCount}`
    );
  }
});

test('fetchEstimate timeout covers full response body read (headers in 10ms, slow text() aborts with TIMEOUT_ERROR)', async () => {
  let receivedSignal = null;
  let bodyTimer = null;

  const api = client(async (_url, init) => {
    receivedSignal = init.signal;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return {
      ok: true,
      status: 200,
      headers: {
        get: (name) => (name.toLowerCase() === 'x-request-id' ? 'req-slow-body' : null),
      },
      text: () =>
        new Promise((resolve, reject) => {
          const onAbort = () => {
            if (bodyTimer) clearTimeout(bodyTimer);
            const abortErr = new Error('Body stream aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          };
          init.signal.addEventListener('abort', onAbort, { once: true });
          bodyTimer = setTimeout(() => {
            init.signal.removeEventListener('abort', onAbort);
            resolve(JSON.stringify(mock));
          }, 250);
        }),
    };
  });

  await assert.rejects(
    api.fetchEstimate(input, { timeoutMs: 45 }),
    (err) =>
      err.name === 'ApiError' &&
      err.status === 0 &&
      err.code === 'TIMEOUT_ERROR' &&
      err.requestId === 'req-slow-body'
  );
  assert.equal(receivedSignal.aborted, true);
});

test('fetchEstimate timeout also aborts slow json() body when text() is absent', async () => {
  let bodyTimer = null;
  const api = client(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'req-slow-json' },
      json: () =>
        new Promise((resolve) => {
          bodyTimer = setTimeout(() => resolve(mock), 250);
        }),
    };
  });

  try {
    await assert.rejects(
      api.fetchEstimate(input, { timeoutMs: 45 }),
      (err) =>
        err.name === 'ApiError' &&
        err.status === 0 &&
        err.code === 'TIMEOUT_ERROR' &&
        err.requestId === 'req-slow-json'
    );
  } finally {
    if (bodyTimer) clearTimeout(bodyTimer);
  }
});

test('fetchEstimate distinguishes external signal abort during body read from timeout', async () => {
  const externalController = new AbortController();
  let bodyTimer = null;

  const api = client(async (_url, init) => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'req-ext-abort' },
      text: () =>
        new Promise((resolve, reject) => {
          const onAbort = () => {
            if (bodyTimer) clearTimeout(bodyTimer);
            const abortErr = new Error('Aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          };
          init.signal.addEventListener('abort', onAbort, { once: true });
          bodyTimer = setTimeout(() => resolve(JSON.stringify(mock)), 300);
        }),
    };
  });

  const abortTimer = setTimeout(() => externalController.abort(), 30);
  try {
    await assert.rejects(
      api.fetchEstimate(input, { signal: externalController.signal, timeoutMs: 500 }),
      (err) => err.name === 'AbortError'
    );
  } finally {
    clearTimeout(abortTimer);
    if (bodyTimer) clearTimeout(bodyTimer);
  }
});

test('HTTP 429 parses Retry-After header and distinguishes AbortError cleanly', async () => {
  const api429 = client(async () =>
    makeResponse(
      429,
      {
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many requests',
          request_id: 'req-429-retry',
          details: [],
        },
      },
      { 'retry-after': '7', 'x-request-id': 'req-429-retry' }
    )
  );

  let caught429 = null;
  try {
    await api429.fetchEstimate(input);
  } catch (err) {
    caught429 = err;
  }
  assert.ok(caught429);
  assert.equal(caught429.status, 429);
  assert.equal(caught429.retryAfterSeconds, 7);

  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    api429.fetchEstimate(input, { signal: ac.signal }),
    (err) => err.name === 'AbortError'
  );
});
