import estimateMock from '../mocks/estimateMock.json';
import type { ApiErrorDetail, ApiErrorEnvelope, BenchmarkDataset, EstimateInput, EstimateOutput, HealthResponse } from '../types/api';

const API_BASE_URL = (import.meta.env.VITE_API_URL || 'http://localhost:8000').replace(/\/$/, '');
const DEFAULT_TIMEOUT_MS = 6000;

export type DataSourceMode = 'live' | 'mock_fallback';
export interface EstimateFetchResult { data: EstimateOutput; mode: DataSourceMode; notice?: string }

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details: ApiErrorDetail[] = []) {
    super(message);
    this.name = 'ApiError';
  }
}

async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try { return await fetch(url, { ...init, signal: controller.signal }); }
  finally { clearTimeout(timeoutId); }
}

export async function checkApiHealth(): Promise<HealthResponse | null> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/v1/health`);
    return res.ok ? await res.json() as HealthResponse : null;
  } catch { return null; }
}

export async function fetchAssumptions(): Promise<BenchmarkDataset | null> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/v1/assumptions`);
    return res.ok ? await res.json() as BenchmarkDataset : null;
  } catch { return null; }
}

export async function fetchEstimate(input: EstimateInput): Promise<EstimateFetchResult> {
  let res: Response;
  try {
    res = await fetchWithTimeout(`${API_BASE_URL}/api/v1/estimate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
  } catch {
    return { data: estimateMock as EstimateOutput, mode: 'mock_fallback', notice: 'No se pudo conectar con la API o se agotó el tiempo de espera. Se muestra un ejemplo fijo, no una estimación de tu consulta.' };
  }
  if (!res.ok) {
    const envelope = await res.json().catch(() => null) as ApiErrorEnvelope | null;
    const message = res.status === 422 ? 'La API rechazó los parámetros. Revisá los campos indicados.'
      : res.status === 429 ? 'Se alcanzó el límite de solicitudes. Intentá nuevamente más tarde.'
      : res.status >= 500 ? 'La API informó un error interno. Intentá nuevamente más tarde.'
      : `La API rechazó la solicitud (HTTP ${res.status}).`;
    throw new ApiError(res.status, envelope?.error?.code || 'HTTP_ERROR', message, envelope?.error?.details || []);
  }
  try { return { data: await res.json() as EstimateOutput, mode: 'live' }; }
  catch { throw new ApiError(res.status, 'INVALID_RESPONSE', 'La API devolvió una respuesta inválida.'); }
}
