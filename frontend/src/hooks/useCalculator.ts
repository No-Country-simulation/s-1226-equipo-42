import { useCallback, useEffect, useRef, useState } from 'react';
import estimateMock from '../mocks/estimateMock.json';
import {
  ApiError,
  checkApiHealth,
  fetchAssumptionsWithMeta,
  fetchEstimate,
  type EstimateFetchResult,
} from '../services/apiClient';
import { formatRevalidateFeedback } from '../utils/formatters';
import {
  HIGH_FACILITY_WARNING_MW,
  LOW_FACILITY_WARNING_MW,
  MAX_FACILITY_MW,
  type AssumptionsResponse,
  type CoolingType,
  type EstimateDelta,
  type EstimateInput,
  type EstimateOutput,
  type HealthResponse,
} from '../types/api';
import {
  advanceDeltaTracker,
  createInitialDeltaTrackerState,
  type DeltaTrackerState,
} from '../utils/delta';
import {
  interpolateEstimateFromAnchor,
  isValidEstimateAnchor,
} from '../utils/livePreview';
import {
  createRateLimitedPlan,
  DEFAULT_RATE_BUDGET_CONFIG,
  flushPendingValue,
  scheduleValue,
  type RateLimitedPlan,
} from '../utils/rateBudget';

const REFRESH_INDICATOR_DELAY_MS = 150;
const COLD_START_DELAY_MS = 2500;
const SLIDER_THROTTLE_MS = 80;
const PREVIEW_CONFIRM_DEBOUNCE_MS = 140;
const MAX_ANCHOR_CACHE_ENTRIES = 12;
const DEFAULT_429_COOLDOWN_SECONDS = 5;
const REVALIDATE_FEEDBACK_MS = 4000;

function anchorKey(facilityMw: number, coolingType: CoolingType): string {
  return `${facilityMw}|${coolingType}`;
}

export function parseLocaleNumber(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return Number.NaN;

  const hasDot = trimmed.includes('.');
  const hasComma = trimmed.includes(',');

  // Only strip thousands separators when BOTH '.' and ',' are present (e.g. "1.234,56" or "1,234.56")
  if (hasDot && hasComma) {
    const lastDot = trimmed.lastIndexOf('.');
    const lastComma = trimmed.lastIndexOf(',');
    const normalized =
      lastComma > lastDot
        ? trimmed.replace(/\./g, '').replace(',', '.')
        : trimmed.replace(/,/g, '');
    return Number(normalized);
  }

  // A single comma is always a decimal separator ("94,5" -> 94.5)
  if (hasComma) {
    const commaCount = (trimmed.match(/,/g) || []).length;
    if (commaCount === 1) {
      return Number(trimmed.replace(',', '.'));
    }
    return Number.NaN;
  }

  // Standard dot decimals ("94.5", "0.5", "1e-6") and integers ("1000000")
  return Number(trimmed);
}

export interface RevalidateFeedback {
  tone: 'ok' | 'error';
  message: string;
}

export interface CalculatorValidation {
  valid: boolean;
  errorMessage: string | null;
  scaleNotice: string | null;
  parsedInput: EstimateInput | null;
}

export function validateCalculatorInputs(
  facilityRaw: string,
  utilizationRaw: string,
  coolingType: CoolingType
): CalculatorValidation {
  const facilityMw = parseLocaleNumber(facilityRaw);
  const utilizationPct = parseLocaleNumber(utilizationRaw);

  if (!facilityRaw.trim() || !Number.isFinite(facilityMw) || facilityMw <= 0) {
    return {
      valid: false,
      errorMessage: 'Ingresá una capacidad eléctrica mayor que 0 MW.',
      scaleNotice: null,
      parsedInput: null,
    };
  }

  if (facilityMw > MAX_FACILITY_MW) {
    return {
      valid: false,
      errorMessage: `La capacidad máxima soportada por el modelo es ${MAX_FACILITY_MW.toLocaleString('es-ES')} MW (1 TW).`,
      scaleNotice: null,
      parsedInput: null,
    };
  }

  if (
    !utilizationRaw.trim() ||
    !Number.isFinite(utilizationPct) ||
    utilizationPct < 0 ||
    utilizationPct > 100
  ) {
    return {
      valid: false,
      errorMessage: 'Ingresá una utilización actual entre 0 y 100 %, inclusive.',
      scaleNotice: null,
      parsedInput: null,
    };
  }

  let scaleNotice: string | null = null;
  if (facilityMw < LOW_FACILITY_WARNING_MW) {
    scaleNotice = `Escala inferior al rango de referencia (${LOW_FACILITY_WARNING_MW}–${HIGH_FACILITY_WARNING_MW} MW): el cálculo se ejecuta con advertencia informativa.`;
  } else if (facilityMw > HIGH_FACILITY_WARNING_MW) {
    scaleNotice = `Escala superior al rango de referencia (${LOW_FACILITY_WARNING_MW}–${HIGH_FACILITY_WARNING_MW} MW): el cálculo se ejecuta con advertencia informativa.`;
  }

  return {
    valid: true,
    errorMessage: null,
    scaleNotice,
    parsedInput: {
      facility_mw: facilityMw,
      current_utilization_pct: utilizationPct,
      cooling_type: coolingType,
    },
  };
}

export interface UseCalculatorState {
  facility: string;
  utilization: string;
  coolingType: CoolingType;
  setFacility: (value: string) => void;
  setUtilization: (value: string) => void;
  setCoolingType: (value: CoolingType) => void;
  validation: CalculatorValidation;
  result: EstimateFetchResult | null;
  delta: EstimateDelta | null;
  /** True only during the very first fetch when no previous result exists yet. */
  isInitialLoading: boolean;
  /** True whenever a background recalculation is in flight while previous data remains mounted. */
  isRefreshing: boolean;
  /** Deferred (>= 150 ms) refresh indicator to eliminate visual flicker on fast slider drags. */
  showRefreshingIndicator: boolean;
  /** True when an API request exceeds 2.5s (e.g. Render / Cloud Run cold start). */
  isColdStart: boolean;
  /** True while displaying 60fps interpolated preview from the 0% backend anchor awaiting API seal. */
  isLivePreview: boolean;
  /** True when a provisional 60fps preview failed backend confirmation (429/5xx/timeout). */
  isUnconfirmedPreview: boolean;
  /** True when a backend-confirmed result exists to roll back to if confirmation fails. */
  hasLastConfirmed: boolean;
  /** Scale ceiling (anchor0 high annual loss) for the live equalizer comparison chart. */
  scaleCeilingUsd: number | undefined;
  /** Backwards-compatible alias for initial loading state. */
  loading: boolean;
  error: ApiError | Error | null;
  health: HealthResponse | null;
  assumptions: AssumptionsResponse | null;
  assumptionsLoading: boolean;
  revalidateFeedback: RevalidateFeedback | null;
  submitNow: () => void;
  commitNow: () => void;
  restoreLastConfirmed: () => void;
  resetToBaseCase: () => void;
  refreshAssumptions: () => Promise<void>;
}

export function useCalculator(initial?: Partial<EstimateInput>): UseCalculatorState {
  const [facility, setFacility] = useState<string>(String(initial?.facility_mw ?? 20));
  const [utilization, setUtilization] = useState<string>(
    String(initial?.current_utilization_pct ?? 55)
  );
  const [coolingType, setCoolingType] = useState<CoolingType>(
    initial?.cooling_type ?? 'air-cooled'
  );

  const [result, setResult] = useState<EstimateFetchResult | null>(null);
  const [delta, setDelta] = useState<EstimateDelta | null>(null);
  const [inFlight, setInFlight] = useState<boolean>(false);
  const [showRefreshingIndicator, setShowRefreshingIndicator] = useState<boolean>(false);
  const [isColdStart, setIsColdStart] = useState<boolean>(false);
  const [isLivePreview, setIsLivePreview] = useState<boolean>(false);
  const [isUnconfirmedPreview, setIsUnconfirmedPreview] = useState<boolean>(false);
  const [hasLastConfirmed, setHasLastConfirmed] = useState<boolean>(false);
  const [scaleCeilingUsd, setScaleCeilingUsd] = useState<number | undefined>(undefined);
  const [error, setError] = useState<ApiError | Error | null>(null);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [assumptions, setAssumptions] = useState<AssumptionsResponse | null>(null);
  const [assumptionsLoading, setAssumptionsLoading] = useState<boolean>(true);
  const [revalidateFeedback, setRevalidateFeedback] = useState<RevalidateFeedback | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const anchorAbortRef = useRef<AbortController | null>(null);
  const anchorCacheRef = useRef<Map<string, EstimateOutput>>(new Map());
  const latestResultRef = useRef<EstimateFetchResult | null>(null);
  const lastConfirmedResultRef = useRef<EstimateFetchResult | null>(null);
  const isShowingPreviewRef = useRef<boolean>(false);
  const skipNextEffectRef = useRef<boolean>(false);
  const estimateSeqRef = useRef<number>(0);
  const anchorSeqRef = useRef<number>(0);
  const assumptionsSeqRef = useRef<number>(0);
  const revalidatingRef = useRef<boolean>(false);
  const anchorCooldownUntilRef = useRef<number>(0);
  const prevScaleKeyRef = useRef<string>('');
  const prevCoolingRef = useRef<CoolingType>(coolingType);
  const throttleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const coldStartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSliderDispatchAtRef = useRef<number>(0);
  const immediateNextRef = useRef<boolean>(false);
  const revalidateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * Deterministic in-memory delta tracker (EC-02 safe, zero localStorage, zero auto-hide timers).
   * Promotes the previous stable scenario as the new baseline only when a NEW interaction starts
   * after >= 1200 ms of inactivity.
   */
  const deltaTrackerRef = useRef<DeltaTrackerState>(createInitialDeltaTrackerState());
  const hasResultRef = useRef<boolean>(false);
  /**
   * In-memory sliding-window rate budget (EC-02 safe, zero localStorage).
   * Enforces <= 100 req / 60s strictly below backend SlowAPI default (120/min per IP)
   * with short responsive bursts (160 ms) and guaranteed trailing flush of the latest value.
   */
  const ratePlanRef = useRef<RateLimitedPlan<EstimateInput>>(createRateLimitedPlan());
  const trailingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshDelayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const validation = validateCalculatorInputs(facility, utilization, coolingType);

  const clearTrailingTimer = useCallback(() => {
    if (trailingTimerRef.current) {
      clearTimeout(trailingTimerRef.current);
      trailingTimerRef.current = null;
    }
  }, []);

  const clearRefreshDelayTimer = useCallback(() => {
    if (refreshDelayTimerRef.current) {
      clearTimeout(refreshDelayTimerRef.current);
      refreshDelayTimerRef.current = null;
    }
  }, []);

  const clearThrottleTimer = useCallback(() => {
    if (throttleTimerRef.current) {
      clearTimeout(throttleTimerRef.current);
      throttleTimerRef.current = null;
    }
  }, []);

  const clearConfirmTimer = useCallback(() => {
    if (confirmTimerRef.current) {
      clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
  }, []);

  const clearColdStartTimer = useCallback(() => {
    if (coldStartTimerRef.current) {
      clearTimeout(coldStartTimerRef.current);
      coldStartTimerRef.current = null;
    }
  }, []);

  const storeAnchor = useCallback((anchorData: EstimateOutput) => {
    if (!isValidEstimateAnchor(anchorData)) return;
    const key = anchorKey(anchorData.inputs.facility_mw, anchorData.inputs.cooling_type);
    const cache = anchorCacheRef.current;
    if (cache.has(key)) {
      cache.delete(key);
    }
    cache.set(key, anchorData);
    while (cache.size > MAX_ANCHOR_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
      else break;
    }
    setScaleCeilingUsd(anchorData.outputs.annual_financial_loss_usd.high);
  }, []);

  const prefetchAnchor0 = useCallback(
    async (facilityMw: number, cooling: CoolingType) => {
      if (Date.now() < anchorCooldownUntilRef.current) {
        return;
      }
      const key = anchorKey(facilityMw, cooling);
      const cached = anchorCacheRef.current.get(key);
      if (cached) {
        setScaleCeilingUsd(cached.outputs.annual_financial_loss_usd.high);
        return;
      }

      if (anchorAbortRef.current) {
        anchorAbortRef.current.abort();
      }
      const controller = new AbortController();
      anchorAbortRef.current = controller;
      const reqSeq = ++anchorSeqRef.current;

      try {
        const res = await fetchEstimate(
          { facility_mw: facilityMw, current_utilization_pct: 0, cooling_type: cooling },
          { signal: controller.signal, allowOfflineMock: false }
        );
        if (
          !controller.signal.aborted &&
          reqSeq === anchorSeqRef.current &&
          res.mode === 'live' &&
          isValidEstimateAnchor(res.data)
        ) {
          storeAnchor(res.data);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 429) {
          const cooldownSec = err.retryAfterSeconds ?? DEFAULT_429_COOLDOWN_SECONDS;
          anchorCooldownUntilRef.current = Date.now() + cooldownSec * 1000;
        }
        // Silent best-effort prefetch: slider falls back to live API throttle if anchor is unavailable.
      }
    },
    [storeAnchor]
  );

  const clearRevalidateTimer = useCallback(() => {
    if (revalidateTimerRef.current) {
      clearTimeout(revalidateTimerRef.current);
      revalidateTimerRef.current = null;
    }
  }, []);

  const refreshAssumptions = useCallback(async () => {
    if (revalidatingRef.current) return;
    revalidatingRef.current = true;
    clearRevalidateTimer();
    setAssumptionsLoading(true);
    setRevalidateFeedback(null);
    const reqSeq = ++assumptionsSeqRef.current;

    try {
      const { data: catalog, status } = await fetchAssumptionsWithMeta();
      if (reqSeq !== assumptionsSeqRef.current) return;
      if (catalog && Array.isArray(catalog.assumptions) && catalog.assumptions.length > 0) {
        setAssumptions(catalog);
      }
      setRevalidateFeedback({
        tone: status === 'error' ? 'error' : 'ok',
        message: formatRevalidateFeedback(status, catalog?.metadata.dataset_version),
      });
      revalidateTimerRef.current = setTimeout(() => {
        setRevalidateFeedback(null);
        revalidateTimerRef.current = null;
      }, REVALIDATE_FEEDBACK_MS);
    } finally {
      if (reqSeq === assumptionsSeqRef.current) {
        setAssumptionsLoading(false);
      }
      revalidatingRef.current = false;
    }
  }, [clearRevalidateTimer]);

  // Bootstrap enriched /health and ETag-cached /api/v1/assumptions once
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    void Promise.all([
      checkApiHealth(controller.signal),
      fetchAssumptionsWithMeta(controller.signal),
    ]).then(([healthData, catalogResult]) => {
      if (!active) return;
      setHealth(healthData);
      setAssumptions(catalogResult.data);
      setAssumptionsLoading(false);
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const executeEstimate = useCallback(
    async (input: EstimateInput) => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
      clearRefreshDelayTimer();
      clearColdStartTimer();

      const controller = new AbortController();
      abortRef.current = controller;
      const reqSeq = ++estimateSeqRef.current;

      setInFlight(true);
      setIsColdStart(false);
      setError(null);

      if (hasResultRef.current) {
        refreshDelayTimerRef.current = setTimeout(() => {
          if (!controller.signal.aborted && reqSeq === estimateSeqRef.current) {
            setShowRefreshingIndicator(true);
          }
        }, REFRESH_INDICATOR_DELAY_MS);
      }

      coldStartTimerRef.current = setTimeout(() => {
        if (!controller.signal.aborted && reqSeq === estimateSeqRef.current) {
          setIsColdStart(true);
        }
      }, COLD_START_DELAY_MS);

      try {
        const response = await fetchEstimate(input, { signal: controller.signal });
        if (controller.signal.aborted || reqSeq !== estimateSeqRef.current) return;

        if (response.mode === 'live') {
          const nextTracker = advanceDeltaTracker(
            deltaTrackerRef.current,
            response.data,
            Date.now()
          );
          deltaTrackerRef.current = nextTracker;
          setDelta(nextTracker.delta);
          if (response.data.inputs.current_utilization_pct === 0) {
            storeAnchor(response.data);
          }
          lastConfirmedResultRef.current = response;
          setHasLastConfirmed(true);
        } else {
          setDelta(null);
        }

        hasResultRef.current = true;
        latestResultRef.current = response;
        isShowingPreviewRef.current = false;
        setIsLivePreview(false);
        setIsUnconfirmedPreview(false);
        setResult(response);
      } catch (err) {
        if (
          controller.signal.aborted ||
          reqSeq !== estimateSeqRef.current ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }

        // Never leave the live preview pill stuck in "60 fps" after a failed confirmation
        setIsLivePreview(false);
        const wasProvisional = isShowingPreviewRef.current;
        if (wasProvisional) {
          setIsUnconfirmedPreview(true);
        }

        // Non-destructive 429 handling: preserve live data & anchor0, pause prefetch during cooldown
        if (err instanceof ApiError && err.status === 429) {
          const cooldownSec = err.retryAfterSeconds ?? DEFAULT_429_COOLDOWN_SECONDS;
          anchorCooldownUntilRef.current = Date.now() + cooldownSec * 1000;
          setError(
            new ApiError(
              429,
              err.code,
              wasProvisional
                ? 'Límite temporal de consultas (429): las cifras visibles son provisionales y aún no están confirmadas por el backend.'
                : 'Límite temporal de consultas alcanzado; reintentando en breve.',
              err.details,
              err.requestId,
              cooldownSec
            )
          );
          return;
        }

        // First-load contingency fallback: never leave presenter on an empty screen if API is down/timeout
        if (!hasResultRef.current) {
          const fallbackResult: EstimateFetchResult = {
            data: estimateMock as EstimateOutput,
            mode: 'mock_fallback',
            notice:
              'Modo contingencia offline · se muestra el escenario de referencia mientras se restablece el servidor.',
          };
          hasResultRef.current = true;
          latestResultRef.current = fallbackResult;
          isShowingPreviewRef.current = false;
          setDelta(null);
          setIsUnconfirmedPreview(false);
          setResult(fallbackResult);
        }

        // Preserve existing `result` and `anchor0` on transient 5xx / timeout / network errors
        if (wasProvisional) {
          setError(
            err instanceof ApiError
              ? new ApiError(
                  err.status,
                  err.code,
                  'No se pudo confirmar con el backend: las cifras visibles son provisionales.',
                  err.details,
                  err.requestId
                )
              : new Error(
                  'No se pudo confirmar con el backend: las cifras visibles son provisionales.'
                )
          );
        } else {
          setError(
            err instanceof Error ? err : new Error('No se pudo obtener la estimación desde la API.')
          );
        }
      } finally {
        if (!controller.signal.aborted && reqSeq === estimateSeqRef.current) {
          clearRefreshDelayTimer();
          clearColdStartTimer();
          setInFlight(false);
          setShowRefreshingIndicator(false);
          setIsColdStart(false);
        }
      }
    },
    [clearRefreshDelayTimer, clearColdStartTimer, storeAnchor]
  );

  const scheduleTrailingFlush = useCallback(
    (delayMs: number) => {
      clearTrailingTimer();
      trailingTimerRef.current = setTimeout(() => {
        trailingTimerRef.current = null;
        const outcome = flushPendingValue(
          ratePlanRef.current,
          Date.now(),
          DEFAULT_RATE_BUDGET_CONFIG
        );
        ratePlanRef.current = outcome.plan;

        if (outcome.dispatched) {
          void executeEstimate(outcome.dispatched);
        } else if (outcome.waitMs > 0) {
          scheduleTrailingFlush(outcome.waitMs);
        }
      }, Math.max(1, delayMs));
    },
    [clearTrailingTimer, executeEstimate]
  );

  const enqueueEstimate = useCallback(
    (inputToRun: EstimateInput) => {
      clearTrailingTimer();
      const outcome = scheduleValue(
        ratePlanRef.current,
        inputToRun,
        Date.now(),
        DEFAULT_RATE_BUDGET_CONFIG
      );
      ratePlanRef.current = outcome.plan;

      if (outcome.dispatched) {
        void executeEstimate(outcome.dispatched);
      } else if (outcome.waitMs > 0) {
        scheduleTrailingFlush(outcome.waitMs);
      }
    },
    [clearTrailingTimer, executeEstimate, scheduleTrailingFlush]
  );

  // Rate-budgeted live slider: agile 160 ms short bursts, smooth 600 ms sustained pacing,
  // hard ceiling <= 100 req/min (strictly under backend 120/min per IP) + guaranteed trailing flush.
  const parsedMw = validation.parsedInput?.facility_mw;
  const parsedUtil = validation.parsedInput?.current_utilization_pct;
  const parsedCooling = validation.parsedInput?.cooling_type;

  useEffect(() => {
    clearThrottleTimer();
    clearConfirmTimer();
    clearTrailingTimer();

    if (skipNextEffectRef.current) {
      skipNextEffectRef.current = false;
      return;
    }

    if (
      !validation.valid ||
      parsedMw === undefined ||
      parsedUtil === undefined ||
      parsedCooling === undefined
    ) {
      ratePlanRef.current = {
        ...ratePlanRef.current,
        pending: null,
        scheduledAtMs: null,
      };
      if (abortRef.current) {
        abortRef.current.abort();
      }
      clearRefreshDelayTimer();
      setInFlight(false);
      setShowRefreshingIndicator(false);
      setIsLivePreview(false);
      setError(validation.errorMessage ? new Error(validation.errorMessage) : null);
      return;
    }

    const inputToRun: EstimateInput = {
      facility_mw: parsedMw,
      current_utilization_pct: parsedUtil,
      cooling_type: parsedCooling,
    };

    const currentScaleKey = anchorKey(parsedMw, parsedCooling);
    const scaleChanged = prevScaleKeyRef.current !== currentScaleKey;
    prevScaleKeyRef.current = currentScaleKey;

    if (scaleChanged) {
      const existingAnchor = anchorCacheRef.current.get(currentScaleKey);
      if (existingAnchor) {
        setScaleCeilingUsd(existingAnchor.outputs.annual_financial_loss_usd.high);
      } else {
        setScaleCeilingUsd(undefined);
        if (parsedUtil !== 0) {
          void prefetchAnchor0(parsedMw, parsedCooling);
        }
      }
    }

    const now = Date.now();
    const isInitialRun = !hasResultRef.current;
    const coolingChanged = prevCoolingRef.current !== parsedCooling;
    const forceImmediate = immediateNextRef.current;
    prevCoolingRef.current = parsedCooling;
    immediateNextRef.current = false;

    const anchor0 = anchorCacheRef.current.get(currentScaleKey);

    // 60fps zero-lag live preview when dragging utilization with a cached 0% backend anchor
    if (!isInitialRun && !scaleChanged && !coolingChanged && !forceImmediate && anchor0) {
      const previewData = interpolateEstimateFromAnchor(
        anchor0,
        parsedUtil,
        latestResultRef.current?.data.sensitivity
      );
      const nextTracker = advanceDeltaTracker(deltaTrackerRef.current, previewData, now);
      deltaTrackerRef.current = nextTracker;
      setDelta(nextTracker.delta);

      const previewResult: EstimateFetchResult = {
        data: previewData,
        mode: 'live',
        requestId: latestResultRef.current?.requestId,
        latencyMs: latestResultRef.current?.latencyMs,
      };
      latestResultRef.current = previewResult;
      isShowingPreviewRef.current = true;
      setError(null);
      setIsLivePreview(true);
      setIsUnconfirmedPreview(false);
      setResult(previewResult);

      confirmTimerRef.current = setTimeout(() => {
        confirmTimerRef.current = null;
        lastSliderDispatchAtRef.current = Date.now();
        enqueueEstimate(inputToRun);
      }, PREVIEW_CONFIRM_DEBOUNCE_MS);

      return () => {
        clearConfirmTimer();
        clearTrailingTimer();
      };
    }

    const elapsedSinceLast = now - lastSliderDispatchAtRef.current;

    if (isInitialRun || coolingChanged || forceImmediate || elapsedSinceLast >= SLIDER_THROTTLE_MS) {
      lastSliderDispatchAtRef.current = now;
      enqueueEstimate(inputToRun);
    } else {
      const remainingMs = Math.max(1, SLIDER_THROTTLE_MS - elapsedSinceLast);
      throttleTimerRef.current = setTimeout(() => {
        throttleTimerRef.current = null;
        lastSliderDispatchAtRef.current = Date.now();
        enqueueEstimate(inputToRun);
      }, remainingMs);
    }

    return () => {
      clearThrottleTimer();
      clearConfirmTimer();
      clearTrailingTimer();
    };
  }, [
    validation.valid,
    validation.errorMessage,
    parsedMw,
    parsedUtil,
    parsedCooling,
    enqueueEstimate,
    prefetchAnchor0,
    clearThrottleTimer,
    clearConfirmTimer,
    clearTrailingTimer,
    clearRefreshDelayTimer,
  ]);

  // Cancel any in-flight request and timers on unmount
  useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
      if (anchorAbortRef.current) {
        anchorAbortRef.current.abort();
      }
      clearThrottleTimer();
      clearConfirmTimer();
      clearTrailingTimer();
      clearRefreshDelayTimer();
      clearColdStartTimer();
      clearRevalidateTimer();
    };
  }, [
    clearThrottleTimer,
    clearConfirmTimer,
    clearTrailingTimer,
    clearRefreshDelayTimer,
    clearColdStartTimer,
    clearRevalidateTimer,
  ]);

  const submitNow = useCallback(() => {
    clearThrottleTimer();
    clearConfirmTimer();
    clearTrailingTimer();
    if (!validation.valid || !validation.parsedInput) {
      setError(
        new Error(
          validation.errorMessage || 'Ingresá parámetros válidos antes de calcular escenarios.'
        )
      );
      return;
    }
    lastSliderDispatchAtRef.current = Date.now();
    enqueueEstimate(validation.parsedInput);
  }, [
    validation.valid,
    validation.errorMessage,
    validation.parsedInput,
    enqueueEstimate,
    clearThrottleTimer,
    clearConfirmTimer,
    clearTrailingTimer,
  ]);

  const commitNow = useCallback(() => {
    if (!validation.valid || !validation.parsedInput) return;
    if (!isLivePreview && !isUnconfirmedPreview && !confirmTimerRef.current) return;
    clearConfirmTimer();
    clearThrottleTimer();
    clearTrailingTimer();
    lastSliderDispatchAtRef.current = Date.now();
    enqueueEstimate(validation.parsedInput);
  }, [
    validation.valid,
    validation.parsedInput,
    isLivePreview,
    isUnconfirmedPreview,
    clearConfirmTimer,
    clearThrottleTimer,
    clearTrailingTimer,
    enqueueEstimate,
  ]);

  const restoreLastConfirmed = useCallback(() => {
    const confirmed = lastConfirmedResultRef.current;
    if (!confirmed) return;
    clearConfirmTimer();
    clearThrottleTimer();
    clearTrailingTimer();
    clearRefreshDelayTimer();
    clearColdStartTimer();
    if (abortRef.current) {
      abortRef.current.abort();
    }
    estimateSeqRef.current += 1;
    skipNextEffectRef.current = true;
    isShowingPreviewRef.current = false;
    latestResultRef.current = confirmed;
    prevScaleKeyRef.current = anchorKey(
      confirmed.data.inputs.facility_mw,
      confirmed.data.inputs.cooling_type
    );
    prevCoolingRef.current = confirmed.data.inputs.cooling_type;
    deltaTrackerRef.current = advanceDeltaTracker(
      createInitialDeltaTrackerState(),
      confirmed.data,
      Date.now()
    );
    setDelta(null);
    setError(null);
    setInFlight(false);
    setShowRefreshingIndicator(false);
    setIsColdStart(false);
    setIsLivePreview(false);
    setIsUnconfirmedPreview(false);
    setResult(confirmed);
    setFacility(String(confirmed.data.inputs.facility_mw));
    setUtilization(String(confirmed.data.inputs.current_utilization_pct));
    setCoolingType(confirmed.data.inputs.cooling_type);
  }, [
    clearConfirmTimer,
    clearThrottleTimer,
    clearTrailingTimer,
    clearRefreshDelayTimer,
    clearColdStartTimer,
  ]);

  const resetToBaseCase = useCallback(() => {
    immediateNextRef.current = true;
    isShowingPreviewRef.current = false;
    setIsLivePreview(false);
    setIsUnconfirmedPreview(false);
    deltaTrackerRef.current = createInitialDeltaTrackerState();
    setDelta(null);
    setFacility(String(initial?.facility_mw ?? 20));
    setUtilization(String(initial?.current_utilization_pct ?? 55));
    setCoolingType(initial?.cooling_type ?? 'air-cooled');
  }, [initial?.facility_mw, initial?.current_utilization_pct, initial?.cooling_type]);

  const isInitialLoading = inFlight && result === null;
  const isRefreshing = inFlight && result !== null;

  return {
    facility,
    utilization,
    coolingType,
    setFacility,
    setUtilization,
    setCoolingType,
    validation,
    result,
    delta,
    isInitialLoading,
    isRefreshing,
    showRefreshingIndicator,
    isColdStart,
    isLivePreview,
    isUnconfirmedPreview,
    hasLastConfirmed,
    scaleCeilingUsd,
    loading: isInitialLoading,
    error,
    health,
    assumptions,
    assumptionsLoading,
    revalidateFeedback,
    submitNow,
    commitNow,
    restoreLastConfirmed,
    resetToBaseCase,
    refreshAssumptions,
  };
}
