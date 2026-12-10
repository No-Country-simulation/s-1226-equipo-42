import estimateMock from '../mocks/estimateMock.json';
import type {
  ApiErrorEnvelope,
  BenchmarkDataset,
  EstimateInput,
  EstimateOutput,
  HealthResponse,
} from '../types/api';

const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://localhost:8000').replace(/\/$/, '');
const DEFAULT_TIMEOUT_MS = 6000;

export type DataSourceMode = 'live' | 'mock_fallback';

export interface EstimateFetchResult {
  data: EstimateOutput;
  mode: DataSourceMode;
  notice?: string;
}

async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export async function checkApiHealth(): Promise<HealthResponse | null> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/v1/health`);
    if (!res.ok) return null;
    return (await res.json()) as HealthResponse;
  } catch {
    return null;
  }
}

export async function fetchAssumptions(): Promise<BenchmarkDataset | null> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/v1/assumptions`);
    if (!res.ok) return null;
    return (await res.json()) as BenchmarkDataset;
  } catch {
    return null;
  }
}

/**
 * Calls POST /api/v1/estimate with graceful degradation (EC-07):
 * - Validation errors (422) and rate limits (429) are surfaced cleanly to the user.
 * - Network/unreachable backend errors gracefully fall back to the official RF10 mock
 *   so frontend design and demos never break offline.
 */
export async function fetchEstimate(input: EstimateInput): Promise<EstimateFetchResult> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/v1/estimate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });

    if (res.ok) {
      const data = (await res.json()) as EstimateOutput;
      return { data, mode: 'live' };
    }

    if (res.status === 422 || res.status === 429) {
      const envelope = (await res.json().catch(() => null)) as ApiErrorEnvelope | null;
      throw new Error(
        envelope?.error?.message || `API rejected request with status ${res.status}.`
      );
    }

    return {
      data: estimateMock as EstimateOutput,
      mode: 'mock_fallback',
      notice: `Backend respondió con estado ${res.status}. Mostrando contrato mock oficial (RF10).`,
    };
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Invalid request')) {
      throw err;
    }
    if (err instanceof Error && err.message.startsWith('Rate limit')) {
      throw err;
    }
    return {
      data: estimateMock as EstimateOutput,
      mode: 'mock_fallback',
      notice:
        'API no disponible localmente. Mostrando mock oficial del contrato RF10 (modo degradado EC-07).',
    };
  }
}
