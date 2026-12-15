export type LatticeState = 'idle' | 'loading' | 'ok' | 'error';

export interface LatticeLoaderProps {
  state: LatticeState;
  label?: string;
}

const CELLS = [
  { x: 0, y: 0, delay: 0 },
  { x: 4.5, y: 0, delay: 90 },
  { x: 9, y: 0, delay: 180 },
  { x: 0, y: 4.5, delay: 90 },
  { x: 4.5, y: 4.5, delay: 180 },
  { x: 9, y: 4.5, delay: 270 },
  { x: 0, y: 9, delay: 180 },
  { x: 4.5, y: 9, delay: 270 },
  { x: 9, y: 9, delay: 360 },
] as const;

/**
 * Minimal 3x3 (12x12 px) technical lattice indicator:
 * - `loading`: subtle diagonal wave
 * - `ok`: stable emerald lattice with micro check
 * - `error`: coral alert lattice
 * - `idle`: muted neutral lattice
 */
export function LatticeLoader({ state, label }: LatticeLoaderProps) {
  const fillColor =
    state === 'loading'
      ? 'var(--accent-neutral)'
      : state === 'ok'
        ? 'var(--accent-recovery)'
        : state === 'error'
          ? 'var(--accent-loss)'
          : 'var(--text-muted)';

  return (
    <span
      className="inline-flex items-center gap-2 text-[11px] text-[var(--text-muted)] tabular-nums"
      role="status"
      aria-live="polite"
    >
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        className="shrink-0 overflow-visible"
        aria-hidden="true"
      >
        {state === 'ok' ? (
          <>
            {CELLS.map((cell, index) => (
              <rect
                key={index}
                x={cell.x}
                y={cell.y}
                width="2.8"
                height="2.8"
                rx="0.6"
                fill={fillColor}
                opacity="0.32"
              />
            ))}
            <path
              d="M2.2 6.4 L4.9 9.1 L9.9 3.2"
              fill="none"
              stroke={fillColor}
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        ) : (
          CELLS.map((cell, index) => (
            <rect
              key={index}
              x={cell.x}
              y={cell.y}
              width="2.8"
              height="2.8"
              rx="0.6"
              fill={fillColor}
              opacity={state === 'error' ? '0.9' : state === 'idle' ? '0.5' : undefined}
              className={state === 'loading' ? 'ns-lattice-cell' : undefined}
              style={
                state === 'loading'
                  ? { animationDelay: `${cell.delay}ms`, transformOrigin: 'center' }
                  : undefined
              }
            />
          ))
        )}
      </svg>
      {label && <span>{label}</span>}
    </span>
  );
}
