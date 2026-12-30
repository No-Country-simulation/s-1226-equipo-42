import { useEffect, useRef, useState, type CSSProperties } from 'react';

export interface CountUpValueProps {
  value: number;
  format: (value: number) => string;
  /** Retained for backwards-compatible props. */
  durationMs?: number;
  className?: string;
  style?: CSSProperties;
  title?: string;
}

const DAMPING_FACTOR = 0.35;
const MAX_TRANSITION_MS = 160;

/**
 * Exponentially damped 60fps rAF speedometer display (`tabular-nums whitespace-nowrap`).
 * - Always chases the latest `value` each frame (`current += (target - current) * 0.35`) with a
 *   gap-proportional stop threshold and 160 ms hard cap so landing on `$0,00` snaps cleanly
 *   without phantom tail residuals (`-$11,32 K`, `-$2,42`, `-$0,04`).
 * - Renders exact `value` immediately on SSR or when `prefers-reduced-motion: reduce` is active.
 */
export function CountUpValue({
  value,
  format,
  className = '',
  style,
  title,
}: CountUpValueProps) {
  const safeValue = Number.isFinite(value) ? value : 0;
  const [displayValue, setDisplayValue] = useState<number>(safeValue);
  const currentRef = useRef<number>(safeValue);
  const targetRef = useRef<number>(safeValue);
  const initialGapRef = useRef<number>(0);
  const startedAtRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    targetRef.current = safeValue;
    initialGapRef.current = Math.abs(safeValue - currentRef.current);
    startedAtRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const prefersReducedMotion =
      typeof window === 'undefined' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion || !Number.isFinite(value)) {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      currentRef.current = safeValue;
      setDisplayValue(safeValue);
      return;
    }

    if (rafRef.current !== null) {
      return;
    }

    const step = (frameTime: number) => {
      const target = targetRef.current;
      const current = currentRef.current;
      const diff = target - current;
      const initialGap = initialGapRef.current;
      const stopEpsilon =
        target === 0
          ? Math.max(500, initialGap * 0.025)
          : Math.max(0.01, Math.abs(target) * 0.004, initialGap * 0.012);

      if (Math.abs(diff) <= stopEpsilon || frameTime - startedAtRef.current >= MAX_TRANSITION_MS) {
        currentRef.current = target;
        setDisplayValue(target);
        rafRef.current = null;
        return;
      }

      const next = current + diff * DAMPING_FACTOR;
      currentRef.current = next;
      setDisplayValue(next);
      rafRef.current = window.requestAnimationFrame(step);
    };

    rafRef.current = window.requestAnimationFrame(step);
  }, [value]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  return (
    <span className={`tabular-nums whitespace-nowrap ${className}`} style={style} title={title}>
      {format(displayValue)}
    </span>
  );
}
