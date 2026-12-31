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
const DEFAULT_TIMEOUT_MS = 12_000;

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
  /** Full end-to-end request timeout (headers + complete body read/parse) in ms. Default: 6000 ms. */
  timeoutMs?: number;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: ApiErrorDetail[] = [],
    public requestId?: string,
    public retryAfterSeconds?: number
  ) {
    super(message);
    this.name = 'ApiError';
    Object.setPrototypeOf(this, ApiError.prototype);
  }
}

export function parseRetryAfterSeconds(rawHeader?: string): number | undefined {
  if (!rawHeader) return undefined;
  const trimmed = rawHeader.trim();
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && numeric >= 0) {
    return Math.ceil(numeric);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.ceil((dateMs - Date.now()) / 1000));
  }
  return undefined;
}

class RequestTimeoutError extends Error {
  constructor(message = 'Request timed out') {
    super(message);
    this.name = 'TimeoutError';
    Object.setPrototypeOf(this, RequestTimeoutError.prototype);
  }
}

function createAbortError(): Error {
  const err = new Error('Request cancelled');
  err.name = 'AbortError';
  return err;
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

async function readJsonBody<T>(res: Response): Promise<T> {
  const responseLike = res as {
    text?: () => Promise<string>;
    json?: () => Promise<unknown>;
  };
  if (typeof responseLike.text === 'function') {
    const rawText = await responseLike.text();
    return JSON.parse(rawText) as T;
  }
  if (typeof responseLike.json === 'function') {
    return (await responseLike.json()) as T;
  }
  throw new Error('Response body reader unavailable');
}

/**
 * Wraps the ENTIRE request lifecycle — `fetch(...)` headers AND full body read/parse —
 * under a single AbortController timeout. `clearTimeout` and external signal listener
 * removal happen ONLY in `finally` after body completion or error/timeout/abort.
 */
async function withFullRequestTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  externalSignal?: AbortSignal,
  timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<T> {
  if (externalSignal?.aborted) {
    throw createAbortError();
  }

  const controller = new AbortController();
  let timedOut = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let onExternalAbort: (() => void) | null = null;

  const racers: Array<Promise<T>> = [];

  const timeoutPromise = new Promise<T>((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new RequestTimeoutError());
    }, timeoutMs);
  });
  racers.push(timeoutPromise);

  if (externalSignal) {
    const abortPromise = new Promise<T>((_resolve, reject) => {
      onExternalAbort = () => {
        controller.abort();
        reject(createAbortError());
      };
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    });
    racers.push(abortPromise);
  }

  const opPromise = Promise.resolve().then(() => operation(controller.signal));
  // Prevent unhandled rejection if timeout/external abort wins before the underlying stream settles
  opPromise.catch(() => undefined);
  racers.push(opPromise);

  try {
    return await Promise.race(racers);
  } catch (err) {
    if (timedOut) {
      throw new RequestTimeoutError();
    }
    if (externalSignal?.aborted) {
      throw createAbortError();
    }
    throw err;
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
    if (externalSignal && onExternalAbort) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function checkApiHealth(
  signal?: AbortSignal,
  timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<HealthResponse | null> {
  try {
    return await withFullRequestTimeout(
      async (reqSignal) => {
        const res = await fetch(`${API_BASE_URL}/health`, { signal: reqSignal });
        if (res.ok) {
          return await readJsonBody<HealthResponse>(res);
        }
        if (res.status === 404) {
          const legacy = await fetch(`${API_BASE_URL}/api/v1/health`, { signal: reqSignal });
          return legacy.ok ? await readJsonBody<HealthResponse>(legacy) : null;
        }
        return null;
      },
      signal,
      timeoutMs
    );
  } catch {
    return null;
  }
}

export type AssumptionsFetchStatus = 'fresh' | 'not_modified' | 'error';

export interface AssumptionsFetchResult {
  data: AssumptionsResponse | null;
  status: AssumptionsFetchStatus;
}

export async function fetchAssumptionsWithMeta(
  signal?: AbortSignal,
  timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<AssumptionsFetchResult> {
  try {
    const headers: Record<string, string> = {};
    if (cachedAssumptions && cachedAssumptionsEtag) {
      headers['If-None-Match'] = cachedAssumptionsEtag;
    }

    return await withFullRequestTimeout(
      async (reqSignal) => {
        const res = await fetch(`${API_BASE_URL}/api/v1/assumptions`, {
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
          signal: reqSignal,
        });

        if (res.status === 304 && cachedAssumptions) {
          return { data: cachedAssumptions, status: 'not_modified' };
        }
        if (!res.ok) {
          return { data: cachedAssumptions, status: 'error' };
        }

        const data = await readJsonBody<AssumptionsResponse>(res);
        const etag = readHeader(res, 'etag');
        cachedAssumptions = data;
        cachedAssumptionsEtag = etag ?? null;
        return { data, status: 'fresh' };
      },
      signal,
      timeoutMs
    );
  } catch {
    return { data: cachedAssumptions, status: 'error' };
  }
}

export async function fetchAssumptions(
  signal?: AbortSignal,
  timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<AssumptionsResponse | null> {
  const result = await fetchAssumptionsWithMeta(signal, timeoutMs);
  return result.data;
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
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let receivedHeaders = false;
  let headerRequestId: string | undefined;

  try {
    return await withFullRequestTimeout(
      async (reqSignal) => {
        const res = await fetch(`${API_BASE_URL}/api/v1/estimate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
          signal: reqSignal,
        });

        receivedHeaders = true;
        headerRequestId = readHeader(res, 'x-request-id');

        if (!res.ok) {
          const envelope = await readJsonBody<ApiErrorEnvelope>(res).catch(() => null);
          const requestId = envelope?.error?.request_id || headerRequestId;
          const retryAfterSeconds =
            res.status === 429
              ? parseRetryAfterSeconds(readHeader(res, 'retry-after'))
              : undefined;
          throw new ApiError(
            res.status,
            envelope?.error?.code || 'HTTP_ERROR',
            mapHttpErrorMessage(res.status),
            envelope?.error?.details || [],
            requestId,
            retryAfterSeconds
          );
        }

        let data: EstimateOutput;
        try {
          data = await readJsonBody<EstimateOutput>(res);
        } catch (parseErr) {
          if (reqSignal.aborted) {
            throw parseErr;
          }
          throw new ApiError(
            res.status,
            'INVALID_RESPONSE',
            'La API devolvió una respuesta inválida.',
            [],
            headerRequestId
          );
        }

        return {
          data,
          mode: 'live',
          requestId: headerRequestId,
          latencyMs: Math.max(0, Date.now() - startedAt),
        };
      },
      options?.signal,
      timeoutMs
    );
  } catch (err) {
    if (err instanceof ApiError || (err instanceof Error && err.name === 'ApiError')) {
      throw err;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw err;
    }
    if (err instanceof Error && err.name === 'TimeoutError') {
      throw new ApiError(
        0,
        'TIMEOUT_ERROR',
        receivedHeaders
          ? 'Se agotó el tiempo de espera al leer la respuesta completa de la API.'
          : 'Se agotó el tiempo de espera al conectar con la API.',
        [],
        headerRequestId
      );
    }

    if (options?.allowOfflineMock === false) {
      throw new ApiError(
        0,
        'NETWORK_ERROR',
        'No se pudo conectar con la API o se agotó el tiempo de espera.'
      );
    }

    return {
      data: estimateMock as EstimateOutput,
      mode: 'mock_fallback',
      notice:
        'No se pudo conectar con la API o se agotó el tiempo de espera. Se muestra un ejemplo fijo, no una estimación de tu consulta.',
    };
  }
}
