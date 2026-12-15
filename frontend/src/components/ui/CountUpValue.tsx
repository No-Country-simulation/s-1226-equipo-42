import { useEffect, useRef, useState, type CSSProperties } from 'react';

export interface CountUpValueProps {
  value: number;
  format: (value: number) => string;
  /** Duration for discrete changes (e.g., preset click or cooling switch). Default 120 ms. */
  durationMs?: number;
  className?: string;
  style?: CSSProperties;
  title?: string;
}

const RAPID_BURST_THRESHOLD_MS = 350;

/**
 * Burst-aware zero-dependency numeric display (`tabular-nums`).
 * - Rapid consecutive updates (< 350 ms, e.g. continuous slider drag) or `prefers-reduced-motion`:
 *   cancels any active rAF and renders the exact `value` immediately (0 ms) so Hero KPI never
 *   contradicts `Central exacto`, ranges, or racks on the same frame.
 * - Discrete changes (>= 350 ms apart): short 120 ms easeOutCubic interpolation strictly clamped
 *   between `[min(from, to), max(from, to)]` (mathematically impossible to overshoot or flash $0).
 */
export function CountUpValue({
  value,
  format,
  durationMs = 120,
  className = '',
  style,
  title,
}: CountUpValueProps) {
  const [displayValue, setDisplayValue] = useState<number>(value);
  const currentRef = useRef<number>(value);
  const lastChangeAtRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const now = performance.now();
    const elapsedSinceLast = lastChangeAtRef.current > 0 ? now - lastChangeAtRef.current : Infinity;
    lastChangeAtRef.current = now;

    const startVal = currentRef.current;
    const endVal = value;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const isRapidBurst = elapsedSinceLast < RAPID_BURST_THRESHOLD_MS;

    if (
      prefersReducedMotion ||
      isRapidBurst ||
      durationMs <= 0 ||
      Math.abs(endVal - startVal) < 1e-6
    ) {
      currentRef.current = endVal;
      setDisplayValue(endVal);
      return;
    }

    const lowBound = Math.min(startVal, endVal);
    const highBound = Math.max(startVal, endVal);
    const startedAt = now;

    const tick = (frameTime: number) => {
      const progress = Math.min(1, Math.max(0, (frameTime - startedAt) / durationMs));
      const eased = 1 - (1 - progress) ** 3;
      const rawNext = startVal + (endVal - startVal) * eased;
      const clamped = Math.max(lowBound, Math.min(highBound, rawNext));

      currentRef.current = clamped;
      setDisplayValue(clamped);

      if (progress < 1) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        currentRef.current = endVal;
        setDisplayValue(endVal);
        rafRef.current = null;
      }
    };

    rafRef.current = window.requestAnimationFrame(tick);

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [value, durationMs]);

  return (
    <span className={`tabular-nums ${className}`} style={style} title={title}>
      {format(displayValue)}
    </span>
  );
}
