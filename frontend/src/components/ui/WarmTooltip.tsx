import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

interface WarmTooltipContextValue {
  openDelayMs: number;
  isWarm: () => boolean;
  markOpened: () => void;
  markClosed: () => void;
}

const WarmTooltipContext = createContext<WarmTooltipContextValue | null>(null);

export interface WarmTooltipGroupProps {
  children: ReactNode;
  openDelayMs?: number;
  warmWindowMs?: number;
}

/**
 * Coordinates sibling tooltips: first hover waits `openDelayMs` (400 ms), then stays "warm"
 * for `warmWindowMs` (600 ms) so moving to sibling items opens immediately without delay.
 */
export function WarmTooltipGroup({
  children,
  openDelayMs = 400,
  warmWindowMs = 600,
}: WarmTooltipGroupProps) {
  const warmUntilRef = useRef<number>(0);

  const isWarm = useCallback(() => Date.now() < warmUntilRef.current, []);
  const markOpened = useCallback(() => {
    warmUntilRef.current = Date.now() + warmWindowMs;
  }, [warmWindowMs]);
  const markClosed = useCallback(() => {
    warmUntilRef.current = Date.now() + warmWindowMs;
  }, [warmWindowMs]);

  return (
    <WarmTooltipContext.Provider value={{ openDelayMs, isWarm, markOpened, markClosed }}>
      {children}
    </WarmTooltipContext.Provider>
  );
}

export interface WarmTooltipProps {
  content: ReactNode;
  children: ReactNode;
  align?: 'left' | 'center' | 'right';
  className?: string;
}

interface FloatingCoords {
  top: number;
  left: number;
  placement: 'top' | 'bottom';
}

const TOOLTIP_WIDTH = 272;
const VIEWPORT_MARGIN = 12;
const GAP_PX = 8;

/**
 * Portal-rendered Warm Tooltip (`createPortal` -> `document.body`, `position: fixed`, `zIndex: 9999`)
 * so tooltips are never clipped by ancestor `overflow: hidden` or stacking contexts.
 */
export function WarmTooltip({
  content,
  children,
  align = 'center',
  className = '',
}: WarmTooltipProps) {
  const group = useContext(WarmTooltipContext);
  const tooltipId = useId();
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<FloatingCoords | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const computeCoords = useCallback(() => {
    const el = triggerRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const effectiveWidth = Math.min(TOOLTIP_WIDTH, window.innerWidth - VIEWPORT_MARGIN * 2);

    let rawLeft: number;
    if (align === 'left') {
      rawLeft = rect.left;
    } else if (align === 'right') {
      rawLeft = rect.right - effectiveWidth;
    } else {
      rawLeft = rect.left + rect.width / 2 - effectiveWidth / 2;
    }

    const clampedLeft = Math.max(
      VIEWPORT_MARGIN,
      Math.min(rawLeft, window.innerWidth - effectiveWidth - VIEWPORT_MARGIN)
    );

    const placeBelow = rect.top < 120;
    const top = placeBelow ? rect.bottom + GAP_PX : rect.top - GAP_PX;

    setCoords({
      top,
      left: clampedLeft,
      placement: placeBelow ? 'bottom' : 'top',
    });
  }, [align]);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const handleOpen = useCallback(() => {
    clearTimer();
    const delay = group ? (group.isWarm() ? 0 : group.openDelayMs) : 400;
    if (delay === 0) {
      computeCoords();
      setOpen(true);
      group?.markOpened();
      return;
    }
    timerRef.current = setTimeout(() => {
      computeCoords();
      setOpen(true);
      group?.markOpened();
    }, delay);
  }, [clearTimer, computeCoords, group]);

  const handleClose = useCallback(() => {
    clearTimer();
    setOpen((wasOpen) => {
      if (wasOpen) {
        group?.markClosed();
      }
      return false;
    });
  }, [clearTimer, group]);

  useLayoutEffect(() => {
    if (!open) return;
    computeCoords();
    const onScrollOrResize = () => computeCoords();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, computeCoords, handleClose]);

  useEffect(() => clearTimer, [clearTimer]);

  const portalNode =
    open && coords && typeof document !== 'undefined'
      ? createPortal(
          <span
            id={tooltipId}
            role="tooltip"
            className="pointer-events-none fixed w-[272px] max-w-[calc(100vw-24px)] rounded-lg border px-3 py-2 text-left text-[11px] leading-relaxed font-normal whitespace-normal"
            style={{
              zIndex: 9999,
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              transform: coords.placement === 'top' ? 'translateY(-100%)' : 'none',
              backgroundColor: 'var(--tooltip-bg)',
              borderColor: 'var(--tooltip-border)',
              color: 'var(--tooltip-text)',
              boxShadow: 'var(--shadow-elevated)',
            }}
          >
            {content}
          </span>,
          document.body
        )
      : null;

  return (
    <span
      ref={triggerRef}
      className={`inline-flex items-center ${className}`}
      onMouseEnter={handleOpen}
      onMouseLeave={handleClose}
      onFocus={handleOpen}
      onBlur={handleClose}
      aria-describedby={open ? tooltipId : undefined}
    >
      {children}
      {portalNode}
    </span>
  );
}
