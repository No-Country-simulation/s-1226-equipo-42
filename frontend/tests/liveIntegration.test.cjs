// Run with the local backend listening on http://localhost:8000.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/services/apiClient.ts'), 'utf8')
  .replace('import.meta.env.VITE_API_URL', 'undefined');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
const exportsForClient = {};
const mock = require('../src/mocks/estimateMock.json');
vm.runInNewContext(compiled, { exports: exportsForClient, require: () => mock, fetch, AbortController, setTimeout, clearTimeout });

test('frontend client reads real assumptions and estimates for different valid inputs', async () => {
  const assumptions = await exportsForClient.fetchAssumptions();
  assert.ok(assumptions);
  assert.equal(assumptions.assumptions.length, 10);
  for (const input of [
    { facility_mw: 20, current_utilization_pct: 55, cooling_type: 'air-cooled' },
    { facility_mw: 5, current_utilization_pct: 35, cooling_type: 'hybrid' },
    { facility_mw: 40, current_utilization_pct: 80, cooling_type: 'liquid-cooled' },
  ]) {
    const result = await exportsForClient.fetchEstimate(input);
    assert.equal(result.mode, 'live');
    assert.deepEqual(result.data.inputs, input);
    const direct = await fetch('http://localhost:8000/api/v1/estimate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
    assert.equal(direct.status, 200);
    assert.deepEqual(result.data, await direct.json());
    assert.equal(Object.keys(result.data.outputs).length, 5);
    assert.equal(Object.keys(result.data.kpis).length, 3);
    assert.equal(result.data.sensitivity.length, 5);
    assert.equal(result.data.dataset_version, assumptions.metadata.dataset_version);
  }
});
