import { useEffect, useRef } from 'react';

export interface CadCursorGridProps {
  /** Master toggle so layout/shell (Marcus) can disable or tune the CAD backdrop cleanly. */
  enabled?: boolean;
  /** Visual style: dual-scale continuous AutoCAD lines (default) or technical crosses. */
  gridStyle?: 'lines' | 'crosses';
  /** Minor orthogonal sub-grid spacing in CSS pixels (default 32px). */
  step?: number;
  /** Major grid spacing in multiples of step (default 5 -> 160px). */
  majorEvery?: number;
}

interface CadPalette {
  line: string;
  major: string;
  highlight: string;
  cellFill: string;
  opacity: number;
}

function readCadPalette(): CadPalette {
  const styles = getComputedStyle(document.documentElement);
  return {
    line: styles.getPropertyValue('--cad-grid-line').trim() || 'rgba(56, 189, 248, 0.08)',
    major: styles.getPropertyValue('--cad-grid-major').trim() || 'rgba(56, 189, 248, 0.16)',
    highlight: styles.getPropertyValue('--cad-grid-highlight').trim() || 'rgba(56, 189, 248, 0.34)',
    cellFill: styles.getPropertyValue('--cad-cell-fill').trim() || 'rgba(56, 189, 248, 0.06)',
    opacity: Number.parseFloat(styles.getPropertyValue('--cad-grid-opacity').trim()) || 1,
  };
}

/**
 * Zero-dependency AutoCAD dual-scale orthogonal 2D Canvas backdrop governed 100% by tokens.css.
 * - Continuous 32px sub-grid + 160px major grid + 6px technical '+' marks on major intersections.
 * - Smoothly highlights active cell & orthogonal lines around the pointer with 0% idle CPU.
 * - Automatically disables cursor tracking on touch (`hover: none`) and `prefers-reduced-motion`.
 */
export function CadCursorGrid({
  enabled = true,
  gridStyle = 'lines',
  step = 32,
  majorEvery = 5,
}: CadCursorGridProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isTouchOnly = window.matchMedia('(hover: none)').matches;
    const interactive = !prefersReducedMotion && !isTouchOnly;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let palette = readCadPalette();

    let pointerX = -9999;
    let pointerY = -9999;
    let energy = 0;
    let rafId: number | null = null;

    const radius = 192;
    const majorStep = step * majorEvery;

    const draw = () => {
      ctx.clearRect(0, 0, width, height);

      if (gridStyle === 'lines') {
        // 1a. Continuous minor sub-grid (32px, pixel-aligned +0.5)
        ctx.lineWidth = 1;
        ctx.strokeStyle = palette.line;
        ctx.beginPath();
        for (let x = 0; x <= width; x += step) {
          if (x % majorStep === 0) continue;
          ctx.moveTo(x + 0.5, 0);
          ctx.lineTo(x + 0.5, height);
        }
        for (let y = 0; y <= height; y += step) {
          if (y % majorStep === 0) continue;
          ctx.moveTo(0, y + 0.5);
          ctx.lineTo(width, y + 0.5);
        }
        ctx.stroke();

        // 1b. Continuous major grid (160px)
        ctx.strokeStyle = palette.major;
        ctx.beginPath();
        for (let x = 0; x <= width; x += majorStep) {
          ctx.moveTo(x + 0.5, 0);
          ctx.lineTo(x + 0.5, height);
        }
        for (let y = 0; y <= height; y += majorStep) {
          ctx.moveTo(0, y + 0.5);
          ctx.lineTo(width, y + 0.5);
        }
        ctx.stroke();

        // 1c. Crisp 6px technical '+' registration marks on major intersections only
        ctx.strokeStyle = palette.highlight;
        ctx.save();
        ctx.globalAlpha = 0.55;
        ctx.beginPath();
        const arm = 3;
        for (let x = 0; x <= width; x += majorStep) {
          for (let y = 0; y <= height; y += majorStep) {
            ctx.moveTo(x - arm + 0.5, y + 0.5);
            ctx.lineTo(x + arm + 0.5, y + 0.5);
            ctx.moveTo(x + 0.5, y - arm + 0.5);
            ctx.lineTo(x + 0.5, y + arm + 0.5);
          }
        }
        ctx.stroke();
        ctx.restore();
      } else {
        // Optional crosses mode
        ctx.lineWidth = 1;
        ctx.strokeStyle = palette.line;
        ctx.beginPath();
        for (let x = 0; x <= width; x += majorStep) {
          ctx.moveTo(x + 0.5, 0);
          ctx.lineTo(x + 0.5, height);
        }
        for (let y = 0; y <= height; y += majorStep) {
          ctx.moveTo(0, y + 0.5);
          ctx.lineTo(width, y + 0.5);
        }
        ctx.stroke();

        ctx.strokeStyle = palette.major;
        ctx.beginPath();
        const arm = 3;
        for (let x = 0; x <= width; x += step) {
          for (let y = 0; y <= height; y += step) {
            ctx.moveTo(x - arm + 0.5, y + 0.5);
            ctx.lineTo(x + arm + 0.5, y + 0.5);
            ctx.moveTo(x + 0.5, y - arm + 0.5);
            ctx.lineTo(x + 0.5, y + arm + 0.5);
          }
        }
        ctx.stroke();
      }

      // 2. Active orthogonal cell & radial line illumination around cursor
      if (interactive && energy > 0.01) {
        const cellX = Math.floor(pointerX / step) * step;
        const cellY = Math.floor(pointerY / step) * step;

        ctx.save();
        // Highlight active orthogonal cell
        ctx.globalAlpha = energy;
        ctx.fillStyle = palette.cellFill;
        ctx.fillRect(cellX + 0.5, cellY + 0.5, step, step);
        ctx.strokeStyle = palette.highlight;
        ctx.lineWidth = 1;
        ctx.strokeRect(cellX + 0.5, cellY + 0.5, step, step);

        // Illuminate nearby orthogonal line segments fading smoothly outward
        const startX = Math.max(0, Math.floor((pointerX - radius) / step) * step);
        const endX = Math.min(width, Math.ceil((pointerX + radius) / step) * step);
        const startY = Math.max(0, Math.floor((pointerY - radius) / step) * step);
        const endY = Math.min(height, Math.ceil((pointerY + radius) / step) * step);

        for (let x = startX; x <= endX; x += step) {
          const dx = Math.abs(x - pointerX);
          if (dx >= radius) continue;
          const span = Math.sqrt(radius * radius - dx * dx);
          const falloff = (1 - dx / radius) ** 1.5 * energy;
          ctx.globalAlpha = falloff * 0.9;
          ctx.beginPath();
          ctx.moveTo(x + 0.5, Math.max(0, pointerY - span));
          ctx.lineTo(x + 0.5, Math.min(height, pointerY + span));
          ctx.stroke();
        }

        for (let y = startY; y <= endY; y += step) {
          const dy = Math.abs(y - pointerY);
          if (dy >= radius) continue;
          const span = Math.sqrt(radius * radius - dy * dy);
          const falloff = (1 - dy / radius) ** 1.5 * energy;
          ctx.globalAlpha = falloff * 0.9;
          ctx.beginPath();
          ctx.moveTo(Math.max(0, pointerX - span), y + 0.5);
          ctx.lineTo(Math.min(width, pointerX + span), y + 0.5);
          ctx.stroke();
        }

        ctx.restore();
      }
    };

    const tick = () => {
      energy *= 0.89;
      if (energy <= 0.012) {
        energy = 0;
        draw();
        rafId = null;
        return;
      }
      draw();
      rafId = window.requestAnimationFrame(tick);
    };

    const scheduleFrame = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      palette = readCadPalette();
      draw();
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      pointerX = event.clientX;
      pointerY = event.clientY;
      energy = 1;
      draw();
      scheduleFrame();
    };

    const onPointerLeave = () => {
      if (energy > 0) {
        scheduleFrame();
      }
    };

    resize();
    window.addEventListener('resize', resize, { passive: true });
    if (interactive) {
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      window.addEventListener('pointerleave', onPointerLeave, { passive: true });
    }

    const themeObserver = new MutationObserver(() => {
      palette = readCadPalette();
      draw();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('resize', resize);
      if (interactive) {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerleave', onPointerLeave);
      }
      themeObserver.disconnect();
    };
  }, [enabled, gridStyle, step, majorEvery]);

  if (!enabled) return null;

  return (
    <>
      <div className="ns-ambient-backdrop" aria-hidden="true" />
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{ opacity: 'var(--cad-grid-opacity)' }}
      />
    </>
  );
}
