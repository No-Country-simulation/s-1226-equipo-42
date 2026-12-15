import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';

export type GlowAccent = 'loss' | 'recovery' | 'neutral';

export interface GlowBentoGroupProps {
  children: ReactNode;
  className?: string;
  proximityRadius?: number;
}

/**
 * Single rAF-throttled pointermove listener updating `--glow-x`, `--glow-y`, and
 * `--glow-intensity` across all descendant `.ns-glow-card` elements by edge proximity.
 * Automatically inert on touch (`hover: none`) and `prefers-reduced-motion: reduce`.
 */
export function GlowBentoGroup({
  children,
  className = '',
  proximityRadius = 220,
}: GlowBentoGroupProps) {
  const groupRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = groupRef.current;
    if (!container) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isTouchOnly = window.matchMedia('(hover: none)').matches;
    if (reducedMotion || isTouchOnly) return;

    let rafId: number | null = null;
    let lastX = -9999;
    let lastY = -9999;

    const updateCards = () => {
      rafId = null;
      const cards = container.querySelectorAll<HTMLElement>('.ns-glow-card');
      cards.forEach((card) => {
        const rect = card.getBoundingClientRect();
        const relX = lastX - rect.left;
        const relY = lastY - rect.top;

        // Shortest distance from pointer to card bounding box (0 when inside card)
        const dx = Math.max(rect.left - lastX, 0, lastX - rect.right);
        const dy = Math.max(rect.top - lastY, 0, lastY - rect.bottom);
        const dist = Math.hypot(dx, dy);

        if (dist >= proximityRadius) {
          card.style.setProperty('--glow-intensity', '0');
          return;
        }

        const intensity = dist === 0 ? 1 : Number(((1 - dist / proximityRadius) ** 1.6).toFixed(3));
        card.style.setProperty('--glow-x', `${Math.round(relX)}px`);
        card.style.setProperty('--glow-y', `${Math.round(relY)}px`);
        card.style.setProperty('--glow-intensity', String(intensity));
      });
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      lastX = event.clientX;
      lastY = event.clientY;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(updateCards);
      }
    };

    const onPointerLeave = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      const cards = container.querySelectorAll<HTMLElement>('.ns-glow-card');
      cards.forEach((card) => {
        card.style.setProperty('--glow-intensity', '0');
      });
    };

    container.addEventListener('pointermove', onPointerMove, { passive: true });
    container.addEventListener('pointerleave', onPointerLeave, { passive: true });

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerleave', onPointerLeave);
    };
  }, [proximityRadius]);

  return (
    <div ref={groupRef} className={`min-w-0 max-w-full ${className}`}>
      {children}
    </div>
  );
}

export interface GlowCardProps {
  children: ReactNode;
  accent?: GlowAccent;
  className?: string;
  style?: CSSProperties;
  as?: 'article' | 'div' | 'section';
  id?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

export function GlowCard({
  children,
  accent = 'neutral',
  className = '',
  style,
  as: Tag = 'article',
  id,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
}: GlowCardProps) {
  return (
    <Tag
      id={id}
      data-glow-accent={accent}
      className={`ns-card ns-glow-card min-w-0 max-w-full ${className}`}
      style={style}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
    >
      {children}
    </Tag>
  );
}
