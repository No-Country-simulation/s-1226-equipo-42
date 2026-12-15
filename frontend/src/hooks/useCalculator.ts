import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  checkApiHealth,
  fetchAssumptions,
  fetchEstimate,
  type EstimateFetchResult,
} from '../services/apiClient';
import {
  HIGH_FACILITY_WARNING_MW,
  LOW_FACILITY_WARNING_MW,
  MAX_FACILITY_MW,
  type AssumptionsResponse,
  type CoolingType,
  type EstimateDelta,
  type EstimateInput,
  type HealthResponse,
} from '../types/api';
import {
  advanceDeltaTracker,
  createInitialDeltaTrackerState,
  type DeltaTrackerState,
} from '../utils/delta';
import {
  createRateLimitedPlan,
  DEFAULT_RATE_BUDGET_CONFIG,
  flushPendingValue,
  scheduleValue,
  type RateLimitedPlan,
} from '../utils/rateBudget';

const REFRESH_INDICATOR_DELAY_MS = 200;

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
  const facilityMw = Number(facilityRaw);
  const utilizationPct = Number(utilizationRaw);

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
  /** Deferred (>= 200 ms) refresh indicator to eliminate visual flicker on fast slider drags. */
  showRefreshingIndicator: boolean;
  /** Backwards-compatible alias for initial loading state. */
  loading: boolean;
  error: ApiError | Error | null;
  health: HealthResponse | null;
  assumptions: AssumptionsResponse | null;
  assumptionsLoading: boolean;
  submitNow: () => void;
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
  const [error, setError] = useState<ApiError | Error | null>(null);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [assumptions, setAssumptions] = useState<AssumptionsResponse | null>(null);
  const [assumptionsLoading, setAssumptionsLoading] = useState<boolean>(true);

  const abortRef = useRef<AbortController | null>(null);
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

  const refreshAssumptions = useCallback(async () => {
    setAssumptionsLoading(true);
    const catalog = await fetchAssumptions();
    setAssumptions(catalog);
    setAssumptionsLoading(false);
  }, []);

  // Bootstrap enriched /health and ETag-cached /api/v1/assumptions once
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    void Promise.all([
      checkApiHealth(controller.signal),
      fetchAssumptions(controller.signal),
    ]).then(([healthData, catalogData]) => {
      if (!active) return;
      setHealth(healthData);
      setAssumptions(catalogData);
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

      const controller = new AbortController();
      abortRef.current = controller;

      setInFlight(true);
      setError(null);

      if (hasResultRef.current) {
        refreshDelayTimerRef.current = setTimeout(() => {
          if (!controller.signal.aborted) {
            setShowRefreshingIndicator(true);
          }
        }, REFRESH_INDICATOR_DELAY_MS);
      }

      try {
        const response = await fetchEstimate(input, { signal: controller.signal });
        if (controller.signal.aborted) return;

        if (response.mode === 'live') {
          const nextTracker = advanceDeltaTracker(
            deltaTrackerRef.current,
            response.data,
            Date.now()
          );
          deltaTrackerRef.current = nextTracker;
          setDelta(nextTracker.delta);
        } else {
          setDelta(null);
        }

        hasResultRef.current = true;
        setResult(response);
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        setDelta(null);
        setError(
          err instanceof Error ? err : new Error('No se pudo obtener la estimación desde la API.')
        );
        hasResultRef.current = false;
        setResult(null);
      } finally {
        if (!controller.signal.aborted) {
          clearRefreshDelayTimer();
          setInFlight(false);
          setShowRefreshingIndicator(false);
        }
      }
    },
    [clearRefreshDelayTimer]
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
    clearTrailingTimer();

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
      setError(validation.errorMessage ? new Error(validation.errorMessage) : null);
      return;
    }

    const inputToRun: EstimateInput = {
      facility_mw: parsedMw,
      current_utilization_pct: parsedUtil,
      cooling_type: parsedCooling,
    };

    enqueueEstimate(inputToRun);

    return () => {
      clearTrailingTimer();
    };
  }, [
    validation.valid,
    validation.errorMessage,
    parsedMw,
    parsedUtil,
    parsedCooling,
    enqueueEstimate,
    clearTrailingTimer,
    clearRefreshDelayTimer,
  ]);

  // Cancel any in-flight request and timers on unmount
  useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
      clearTrailingTimer();
      clearRefreshDelayTimer();
    };
  }, [clearTrailingTimer, clearRefreshDelayTimer]);

  const submitNow = useCallback(() => {
    clearTrailingTimer();
    if (!validation.valid || !validation.parsedInput) {
      setError(
        new Error(
          validation.errorMessage || 'Ingresá parámetros válidos antes de calcular escenarios.'
        )
      );
      return;
    }
    enqueueEstimate(validation.parsedInput);
  }, [
    validation.valid,
    validation.errorMessage,
    validation.parsedInput,
    enqueueEstimate,
    clearTrailingTimer,
  ]);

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
    loading: isInitialLoading,
    error,
    health,
    assumptions,
    assumptionsLoading,
    submitNow,
    refreshAssumptions,
  };
}
