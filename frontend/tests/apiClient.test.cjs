const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/services/apiClient.ts'), 'utf8')
  .replace('import.meta.env.VITE_API_URL', 'undefined');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
const mock = require('../src/mocks/estimateMock.json');
const input = { facility_mw: 3, current_utilization_pct: 10, cooling_type: 'hybrid' };

function client(fetch) {
  const exports = {};
  vm.runInNewContext(compiled, { exports, require: () => mock, fetch, AbortController, setTimeout, clearTimeout });
  return exports;
}
function response(status, body) { return { ok: status >= 200 && status < 300, status, json: async () => body }; }

test('connectivity failure returns the fixed, separately identified mock', async () => {
  const result = await client(async () => { throw new TypeError('offline'); }).fetchEstimate(input);
  assert.equal(result.mode, 'mock_fallback');
  assert.equal(result.data.inputs.facility_mw, 20);
  assert.match(result.notice, /ejemplo fijo/);
});

for (const status of [422, 429, 500]) {
  test(`HTTP ${status} is surfaced without mock fallback`, async () => {
    const api = client(async () => response(status, { error: { code: 'TEST_CODE', message: 'different server text', details: [{ field: 'body.facility_mw', code: 'bad', message: 'invalid' }] } }));
    await assert.rejects(api.fetchEstimate(input), err => err.status === status && err.code === 'TEST_CODE' && err.details.length === 1);
  });
}

test('successful response preserves API data and submitted parameters', async () => {
  let submitted;
  const api = client(async (_url, init) => { submitted = JSON.parse(init.body); return response(200, { ...mock, inputs: input }); });
  const result = await api.fetchEstimate(input);
  assert.equal(result.mode, 'live');
  assert.deepEqual(submitted, input);
  assert.deepEqual(result.data.inputs, input);
});

test('invalid success JSON is an error, not a mock', async () => {
  const api = client(async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad JSON'); } }));
  await assert.rejects(api.fetchEstimate(input), err => err.code === 'INVALID_RESPONSE');
});
