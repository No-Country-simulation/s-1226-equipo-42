import { memo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { GlowCard } from './ui/GlowBento';
import { COOLING_LABELS, formatNumber } from '../utils/formatters';
import type { CoolingType } from '../types/api';

export interface IsometricRacksSvgProps {
  paidMw: number;
  effectiveMw: number;
  strandedMw: number;
  strandedPct: number;
  currentUtilizationPct: number;
  benchmarkCentralPct: number;
  gapPct: number;
  coolingType: CoolingType;
}

const COLS = 5;
const ROWS = 4;
const TOTAL_RACKS = COLS * ROWS;
const VB_X = 24;
const VB_Y = 8;
const VB_W = 272;
const VB_H = 148;

/**
 * Pure lightweight SVG isometric rack topology (tightly framed for visual prominence),
 * local CAD crosshair, high-contrast thermal flow lines, and edge-case clarifying micro-note.
 */
export const IsometricRacksSvg = memo(function IsometricRacksSvg({
  paidMw,
  effectiveMw,
  strandedMw,
  strandedPct,
  currentUtilizationPct,
  gapPct,
  coolingType,
}: IsometricRacksSvgProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [crosshair, setCrosshair] = useState<{ x: number; y: number } | null>(null);

  const safePaidMw = Number.isFinite(paidMw) ? paidMw : 0;
  const safeEffectiveMw = Number.isFinite(effectiveMw) ? effectiveMw : 0;
  const safeStrandedMw = Number.isFinite(strandedMw) ? strandedMw : 0;
  const safeStrandedPct = Number.isFinite(strandedPct) ? strandedPct : 0;
  const effectivePct =
    safePaidMw > 0 ? Math.max(0, Math.min(100, (safeEffectiveMw / safePaidMw) * 100)) : 0;
  const clampedStrandedPct = Math.max(0, Math.min(100, safeStrandedPct));
  const strandedRacks =
    safeStrandedMw <= 0
      ? 0
      : Math.min(TOTAL_RACKS, Math.max(1, Math.round((clampedStrandedPct / 100) * TOTAL_RACKS)));
  const activeRacks = TOTAL_RACKS - strandedRacks;

  const originX = 160;
  const originY = 38;
  const stepX = 24;
  const stepY = 12.2;
  const rackW = 15.2;
  const rackD = 8;
  const rackH = 26;

  const racks: Array<{
    key: string;
    x: number;
    y: number;
    isStranded: boolean;
  }> = [];

  let index = 0;
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const isoX = originX + (col - row) * stepX;
      const isoY = originY + (col + row) * stepY;
      const isStranded = index >= activeRacks;
      racks.push({ key: `${row}-${col}`, x: isoX, y: isoY, isStranded });
      index += 1;
    }
  }

  const coolingBadgeText =
    coolingType === 'liquid-cooled'
      ? 'Flujo líquido DLC'
      : coolingType === 'hybrid'
        ? 'Flujo híbrido aire + líquido'
        : 'Flujo de aire CRAC';

  const thermalPrimaryColor =
    coolingType === 'liquid-cooled'
      ? 'var(--accent-neutral)'
      : coolingType === 'hybrid'
        ? 'var(--accent-recovery)'
        : 'var(--accent-loss)';

  const thermalSecondaryColor =
    coolingType === 'liquid-cooled'
      ? 'var(--accent-recovery)'
      : coolingType === 'hybrid'
        ? 'var(--accent-neutral)'
        : 'var(--border-strong)';

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const isZeroUtilization = currentUtilizationPct === 0;
  const showEdgeClarification = isZeroUtilization || gapPct >= 0;
  const edgeClarificationText = isZeroUtilization
    ? 'Con 0 % de uso, no hay carga productiva activa: el complemento refleja margen no varado según el techo del benchmark.'
    : 'Aun por encima del benchmark central, el overhead térmico (PUE) e incertidumbre de rango generan capacidad varada residual.';

  function handlePointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    if (event.pointerType === 'touch') return;
    if (
      typeof window !== 'undefined' &&
      (window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
        window.matchMedia('(hover: none)').matches)
    ) {
      return;
    }
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = VB_X + ((event.clientX - rect.left) / rect.width) * VB_W;
    const y = VB_Y + ((event.clientY - rect.top) / rect.height) * VB_H;
    setCrosshair({
      x: Math.max(VB_X + 4, Math.min(VB_X + VB_W - 4, x)),
      y: Math.max(VB_Y + 4, Math.min(VB_Y + VB_H - 4, y)),
    });
  }

  return (
    <GlowCard
      accent="neutral"
      className="flex h-full flex-col justify-between p-4"
      aria-label={`Distribución de capacidad: ${formatNumber(effectivePct, 1)}% efectiva (${formatNumber(effectiveMw)} MW) y ${formatNumber(clampedStrandedPct, 1)}% varada (${formatNumber(strandedMw)} MW)`}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-xs font-medium tracking-wide text-[var(--text-secondary)]">
            Distribución de la capacidad (MW)
          </h3>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            {COOLING_LABELS[coolingType]} · {coolingBadgeText}
          </p>
        </div>
        <span
          className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium tabular-nums"
          style={{
            borderColor: 'var(--accent-neutral-border)',
            backgroundColor: 'var(--accent-neutral-soft)',
            color: 'var(--badge-neutral-text)',
          }}
        >
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: 'var(--accent-neutral)' }}
            aria-hidden="true"
          />
          {isZeroUtilization ? 'Sin carga (0 %)' : `${formatNumber(currentUtilizationPct, 1)} % uso`}
        </span>
      </div>

      {/* Tightly framed Isometric Command Center SVG with crisp CAD grid & thermal flow */}
      <div className="relative my-1.5 flex items-center justify-center overflow-hidden rounded-lg">
        <svg
          ref={svgRef}
          viewBox={`${VB_X} ${VB_Y} ${VB_W} ${VB_H}`}
          className="h-auto w-full cursor-crosshair select-none"
          role="img"
          aria-label={`Matriz isométrica de ${TOTAL_RACKS} racks: ${activeRacks} activos en verde y ${strandedRacks} varados en rojo`}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setCrosshair(null)}
        >
          {/* Base isometric floor plate */}
          <polygon
            points="160,14 292,83 160,152 28,83"
            fill="var(--rack-base)"
            stroke="var(--rack-grid)"
            strokeWidth="1.2"
          />
          {/* High-contrast isometric CAD gridlines */}
          {[-2, -1, 0, 1, 2].map((i) => (
            <g key={i} stroke="var(--rack-grid)" strokeWidth="0.9">
              <line
                x1={160 + i * 26 - 66}
                y1={83 + i * 13.5 - 34.5}
                x2={160 + i * 26 + 66}
                y2={83 + i * 13.5 + 34.5}
              />
              <line
                x1={160 + i * 26 + 66}
                y1={83 - i * 13.5 - 34.5}
                x2={160 + i * 26 - 66}
                y2={83 - i * 13.5 + 34.5}
              />
            </g>
          ))}

          {/* High-contrast animated SVG thermal flow rails reactive to cooling_type */}
          <polyline
            points="36,83 160,148 284,83"
            fill="none"
            stroke={thermalPrimaryColor}
            strokeWidth="2.2"
            opacity="0.95"
            className="ns-thermal-flow"
          />
          <polyline
            points="50,76 160,134 270,76"
            fill="none"
            stroke={thermalSecondaryColor}
            strokeWidth="1.6"
            opacity="0.85"
            className="ns-thermal-flow"
            style={{ animationDirection: 'reverse' }}
          />

          {/* Isometric Racks (physical 3D wave: stranded cubes lift -3.5px with 9ms cascade) */}
          {racks.map(({ key, x, y, isStranded }, idx) => {
            const topColor = isStranded ? 'var(--rack-stranded-top)' : 'var(--rack-active-top)';
            const leftColor = isStranded ? 'var(--rack-stranded-left)' : 'var(--rack-active-left)';
            const rightColor = isStranded
              ? 'var(--rack-stranded-right)'
              : 'var(--rack-active-right)';
            const strokeColor = isStranded
              ? 'var(--rack-stranded-stroke)'
              : 'var(--rack-active-stroke)';

            const topPts = `${x},${y - rackH} ${x + rackW},${y - rackH + rackD} ${x},${y - rackH + rackD * 2} ${x - rackW},${y - rackH + rackD}`;
            const leftPts = `${x - rackW},${y - rackH + rackD} ${x},${y - rackH + rackD * 2} ${x},${y + rackD * 2} ${x - rackW},${y + rackD}`;
            const rightPts = `${x},${y - rackH + rackD * 2} ${x + rackW},${y - rackH + rackD} ${x + rackW},${y + rackD} ${x},${y + rackD * 2}`;

            const cubeStyle = prefersReducedMotion
              ? undefined
              : {
                  transform: isStranded ? 'translateY(-3.5px)' : 'translateY(0px)',
                  filter: isStranded ? 'drop-shadow(0 3px 3px rgba(244, 63, 94, 0.28))' : 'none',
                  transition:
                    'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), filter 220ms ease',
                  transitionDelay: `${idx * 9}ms`,
                };

            return (
              <g key={key} style={cubeStyle}>
                <polygon
                  points={leftPts}
                  fill={leftColor}
                  fillOpacity="0.94"
                  stroke={strokeColor}
                  strokeWidth="0.9"
                  className="ns-rack-transition"
                />
                <polygon
                  points={rightPts}
                  fill={rightColor}
                  fillOpacity="0.97"
                  stroke={strokeColor}
                  strokeWidth="0.9"
                  className="ns-rack-transition"
                />
                <polygon
                  points={topPts}
                  fill={topColor}
                  fillOpacity="1"
                  stroke={strokeColor}
                  strokeWidth="1.05"
                  className="ns-rack-transition"
                />
                <line
                  x1={x - rackW + 3}
                  y1={y - rackH + rackD + 8}
                  x2={x - 3}
                  y2={y - rackH + rackD * 2 + 6}
                  stroke="var(--bg-canvas)"
                  strokeOpacity="0.42"
                  strokeWidth="0.9"
                />
                <line
                  x1={x - rackW + 3}
                  y1={y - rackH + rackD + 15}
                  x2={x - 3}
                  y2={y - rackH + rackD * 2 + 13}
                  stroke="var(--bg-canvas)"
                  strokeOpacity="0.42"
                  strokeWidth="0.9"
                />
              </g>
            );
          })}

          {/* Corner legend & CAD axis tags (high contrast halo in Light & Dark) */}
          <text
            x="30"
            y="140"
            fontSize="10"
            fontWeight="700"
            fill="var(--badge-recovery-text)"
            stroke="var(--surface-primary)"
            strokeWidth="2.4"
            paintOrder="stroke"
          >
            {isZeroUtilization ? `Margen no varado (${activeRacks})` : `Activa (${activeRacks})`}
          </text>
          <text
            x="232"
            y="24"
            fontSize="10"
            fontWeight="700"
            fill="var(--badge-loss-text)"
            stroke="var(--surface-primary)"
            strokeWidth="2.4"
            paintOrder="stroke"
          >
            Varada ({strandedRacks})
          </text>
          <text x="30" y="20" fontSize="8.5" fontWeight="600" fill="var(--text-secondary)" opacity="0.9">
            ISO·2:1
          </text>

          {/* Local CAD Crosshair scoped strictly inside the SVG card */}
          {crosshair && (
            <g pointerEvents="none">
              <line
                x1={crosshair.x}
                y1={VB_Y + 2}
                x2={crosshair.x}
                y2={VB_Y + VB_H - 2}
                stroke="var(--cad-crosshair)"
                strokeWidth="0.9"
                strokeDasharray="3 3"
              />
              <line
                x1={VB_X + 2}
                y1={crosshair.y}
                x2={VB_X + VB_W - 2}
                y2={crosshair.y}
                stroke="var(--cad-crosshair)"
                strokeWidth="0.9"
                strokeDasharray="3 3"
              />
              <circle
                cx={crosshair.x}
                cy={crosshair.y}
                r="3.4"
                fill="none"
                stroke="var(--cad-crosshair)"
                strokeWidth="1.1"
              />
              <text
                x={VB_X + VB_W - 6}
                y={VB_Y + VB_H - 4}
                textAnchor="end"
                fontSize="8"
                fill="var(--text-muted)"
              >
                X:{Math.round(crosshair.x - VB_X)} Y:{Math.round(crosshair.y - VB_Y)}
              </text>
            </g>
          )}
        </svg>
      </div>

      {/* Compact visual bar + single sober micro-legend (zero duplication of sibling card MW/%) */}
      <div className="space-y-1.5">
        <div
          className="flex h-2 w-full overflow-hidden rounded-full border"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-subtle)' }}
          aria-hidden="true"
        >
          <div
            className="ns-bar-smooth h-full"
            style={{
              width: `${effectivePct}%`,
              backgroundColor: 'var(--accent-recovery-strong)',
            }}
          />
          <div
            className="ns-bar-smooth h-full"
            style={{
              width: `${100 - effectivePct}%`,
              backgroundColor: 'var(--accent-loss-strong)',
            }}
          />
        </div>

        <p className="text-[11px] text-[var(--text-muted)]">
          Cada bloque = 5 % de la capacidad instalada
        </p>

        {showEdgeClarification && (
          <p className="text-[10.5px] leading-snug text-[var(--text-muted)]">
            {edgeClarificationText}
          </p>
        )}
      </div>
    </GlowCard>
  );
});
