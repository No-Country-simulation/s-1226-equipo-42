// Run with the local backend listening on http://localhost:8000.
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

const exportsForClient = {};
const mock = require('../src/mocks/estimateMock.json');
const benchmarks = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../data/benchmarks.json'), 'utf8')
);
vm.runInNewContext(compiled, {
  exports: exportsForClient,
  require: () => mock,
  fetch,
  AbortController,
  setTimeout,
  clearTimeout,
  Date,
});

test('frontend client validates /health, ETag/304 assumptions, 4-driver OAT estimates, mock parity, and 1M MW cap', async () => {
  // 1. Enriched GET /health aligned dynamically with active data/benchmarks.json
  const health = await exportsForClient.checkApiHealth();
  assert.ok(health);
  assert.equal(health.status, 'ok');
  assert.equal(health.model_version, benchmarks.metadata.model_version);
  assert.equal(health.dataset_version, benchmarks.metadata.dataset_version);
  assert.equal(health.dataset_status, benchmarks.metadata.status);
  assert.equal(health.assumptions_loaded, benchmarks.assumptions.length);

  // 2. GET /api/v1/assumptions with ETag -> 304 Not Modified revalidation
  exportsForClient.clearAssumptionsCache();
  const assumptionsFirst = await exportsForClient.fetchAssumptions();
  const assumptionsCached = await exportsForClient.fetchAssumptions();
  assert.ok(assumptionsFirst);
  assert.equal(assumptionsFirst.metadata.dataset_version, benchmarks.metadata.dataset_version);
  assert.equal(assumptionsFirst.assumptions.length, benchmarks.assumptions.length);
  assert.deepEqual(assumptionsCached, assumptionsFirst);

  // 3. POST /api/v1/estimate across all 3 cooling types (4 OAT drivers + dynamic assumptions_used)
  for (const input of [
    { facility_mw: 20, current_utilization_pct: 55, cooling_type: 'air-cooled' },
    { facility_mw: 5, current_utilization_pct: 35, cooling_type: 'hybrid' },
    { facility_mw: 40, current_utilization_pct: 80, cooling_type: 'liquid-cooled' },
  ]) {
    const expectedUsed = benchmarks.assumptions
      .filter((item) => item.cooling_type === input.cooling_type || item.cooling_type === 'all')
      .map((item) => item.id)
      .sort();

    const result = await exportsForClient.fetchEstimate(input);
    assert.equal(result.mode, 'live');
    assert.ok(result.requestId && result.requestId.length >= 32);
    // The client runs in a VM realm; compare the JSON contract, not realm prototypes.
    assert.deepEqual(JSON.parse(JSON.stringify(result.data.inputs)), input);

    const direct = await fetch('http://localhost:8000/api/v1/estimate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    assert.equal(direct.status, 200);
    assert.deepEqual(JSON.parse(JSON.stringify(result.data)), await direct.json());
    assert.equal(Object.keys(result.data.outputs).length, 5);
    assert.equal(Object.keys(result.data.kpis).length, 3);
    assert.equal(result.data.sensitivity.length, 4);
    assert.deepEqual(JSON.parse(JSON.stringify(result.data.assumptions_used)), expectedUsed);
    assert.equal(result.data.dataset_version, assumptionsFirst.metadata.dataset_version);
  }

  // 4. Strict 1:1 parity between frontend estimateMock.json and live FastAPI response
  const mockLive = await exportsForClient.fetchEstimate(mock.inputs);
  assert.equal(mockLive.mode, 'live');
  const livePayload = JSON.parse(JSON.stringify(mockLive.data));
  const driftedFields = Array.from(
    new Set([...Object.keys(livePayload), ...Object.keys(mock)])
  )
    .sort()
    .filter((key) => JSON.stringify(livePayload[key]) !== JSON.stringify(mock[key]));
  assert.deepEqual(
    livePayload,
    mock,
    `Drift detected in frontend/src/mocks/estimateMock.json vs live API (data/benchmarks.json v${benchmarks.metadata.dataset_version}) on fields: [${driftedFields.join(', ')}]. Verify with: python -m backend.scripts.validate_dataset --file data/benchmarks.json --strict-audit --print-golden-master`
  );

  // 5. Overflow > 1,000,000 MW rejected cleanly with HTTP 422 + requestId
  await assert.rejects(
    exportsForClient.fetchEstimate({
      facility_mw: 1_000_001,
      current_utilization_pct: 55,
      cooling_type: 'air-cooled',
    }),
    (err) => err.status === 422 && err.code === 'VALIDATION_ERROR' && Boolean(err.requestId)
  );
});
