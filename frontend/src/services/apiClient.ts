import estimateMock from '../mocks/estimateMock.json';
import type {
  ApiErrorDetail,
  ApiErrorEnvelope,
  AssumptionsResponse,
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
  requestId?: string;
  latencyMs?: number;
}

export interface FetchEstimateOptions {
  signal?: AbortSignal;
  /** When false, connectivity failures throw ApiError(0, 'NETWORK_ERROR') instead of fixed demo mock. */
  allowOfflineMock?: boolean;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: ApiErrorDetail[] = [],
    public requestId?: string
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let cachedAssumptions: AssumptionsResponse | null = null;
let cachedAssumptionsEtag: string | null = null;

export function clearAssumptionsCache(): void {
  cachedAssumptions = null;
  cachedAssumptionsEtag = null;
}

function readHeader(res: Response, name: string): string | undefined {
  const headers = (res as { headers?: { get?: (k: string) => string | null } }).headers;
  if (!headers || typeof headers.get !== 'function') return undefined;
  return headers.get(name) ?? undefined;
}

async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timeoutId = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function checkApiHealth(signal?: AbortSignal): Promise<HealthResponse | null> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/health`, undefined, signal);
    if (res.ok) {
      return (await res.json()) as HealthResponse;
    }
    if (res.status === 404) {
      const legacy = await fetchWithTimeout(`${API_BASE_URL}/api/v1/health`, undefined, signal);
      return legacy.ok ? ((await legacy.json()) as HealthResponse) : null;
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchAssumptions(signal?: AbortSignal): Promise<AssumptionsResponse | null> {
  try {
    const headers: Record<string, string> = {};
    if (cachedAssumptions && cachedAssumptionsEtag) {
      headers['If-None-Match'] = cachedAssumptionsEtag;
    }
    const res = await fetchWithTimeout(
      `${API_BASE_URL}/api/v1/assumptions`,
      Object.keys(headers).length > 0 ? { headers } : undefined,
      signal
    );

    if (res.status === 304 && cachedAssumptions) {
      return cachedAssumptions;
    }
    if (!res.ok) {
      return cachedAssumptions;
    }

    const data = (await res.json()) as AssumptionsResponse;
    const etag = readHeader(res, 'etag');
    cachedAssumptions = data;
    cachedAssumptionsEtag = etag ?? null;
    return data;
  } catch {
    return cachedAssumptions;
  }
}

function mapHttpErrorMessage(status: number): string {
  if (status === 413) {
    return 'La solicitud superó el tamaño máximo permitido (16 KB).';
  }
  if (status === 422) {
    return 'La API rechazó los parámetros. Revisá los campos indicados.';
  }
  if (status === 429) {
    return 'Se alcanzó el límite de solicitudes. Esperá unos segundos e intentá nuevamente.';
  }
  if (status >= 500) {
    return 'La API informó un error interno. Intentá nuevamente más tarde.';
  }
  return `La API rechazó la solicitud (HTTP ${status}).`;
}

export async function fetchEstimate(
  input: EstimateInput,
  options?: FetchEstimateOptions
): Promise<EstimateFetchResult> {
  const startedAt = Date.now();
  let res: Response;

  try {
    res = await fetchWithTimeout(
      `${API_BASE_URL}/api/v1/estimate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      },
      options?.signal
    );
  } catch (err) {
    if (options?.signal?.aborted) {
      const abortErr = new Error('Request cancelled');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    if (options?.allowOfflineMock === false) {
      throw new ApiError(
        0,
        'NETWORK_ERROR',
        'No se pudo conectar con la API o se agotó el tiempo de espera.'
      );
    }
    void err;
    return {
      data: estimateMock as EstimateOutput,
      mode: 'mock_fallback',
      notice:
        'No se pudo conectar con la API o se agotó el tiempo de espera. Se muestra un ejemplo fijo, no una estimación de tu consulta.',
    };
  }

  const headerRequestId = readHeader(res, 'x-request-id');

  if (!res.ok) {
    const envelope = (await res.json().catch(() => null)) as ApiErrorEnvelope | null;
    const requestId = envelope?.error?.request_id || headerRequestId;
    throw new ApiError(
      res.status,
      envelope?.error?.code || 'HTTP_ERROR',
      mapHttpErrorMessage(res.status),
      envelope?.error?.details || [],
      requestId
    );
  }

  try {
    const data = (await res.json()) as EstimateOutput;
    return {
      data,
      mode: 'live',
      requestId: headerRequestId,
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  } catch {
    throw new ApiError(
      res.status,
      'INVALID_RESPONSE',
      'La API devolvió una respuesta inválida.',
      [],
      headerRequestId
    );
  }
}
