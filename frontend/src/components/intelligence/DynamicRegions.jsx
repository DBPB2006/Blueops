import { useMemo } from 'react';
import { useNodes, useViewport } from '@xyflow/react';

const PADDING = 56;
const CORNER_RADIUS = 16;

const ZONE_STYLES = {
  public: {
    label: 'PUBLIC (ACCESSIBLE ON THE INTERNET)',
    color: 'rgba(15, 15, 15, 0.03)',
    stroke: 'rgba(15, 15, 15, 0.16)',
    text: 'rgba(15, 15, 15, 0.55)',
  },
  private: {
    label: 'PRIVATE (INTERNAL ONLY)',
    color: 'rgba(183, 22, 6, 0.03)',
    stroke: 'rgba(255, 77, 77, 0.25)',
    text: 'rgba(183, 22, 6, 0.7)',
  },
};

export default function DynamicRegions() {
  const nodes = useNodes();
  const { x, y, zoom } = useViewport();

  const regions = useMemo(() => {
    const blueprintNodes = nodes.filter((n) => n.type === 'blueprintNode' && !n.hidden);
    const computed = [];

    for (const [zoneKey, style] of Object.entries(ZONE_STYLES)) {
      const groupNodes = blueprintNodes.filter(
        (n) => (n.data?.component?.zone || 'private') === zoneKey
      );
      if (groupNodes.length === 0) continue;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      for (const n of groupNodes) {
        const nx = n.position.x;
        const ny = n.position.y;
        const w = n.measured?.width || 240;
        const h = n.measured?.height || 140;

        if (nx < minX) minX = nx;
        if (ny < minY) minY = ny;
        if (nx + w > maxX) maxX = nx + w;
        if (ny + h > maxY) maxY = ny + h;
      }

      computed.push({
        id: zoneKey,
        x: minX - PADDING,
        y: minY - PADDING,
        width: maxX - minX + PADDING * 2,
        height: maxY - minY + PADDING * 2,
        ...style,
      });
    }

    return computed;
  }, [nodes]);

  return (
    <div className="absolute inset-0 pointer-events-none z-0 overflow-hidden w-full h-full">
      <svg className="w-full h-full overflow-visible">
        <g transform={`translate(${x}, ${y}) scale(${zoom})`}>
          {regions.map((r) => (
            <g key={r.id} className="region-layer">
              <rect
                x={r.x}
                y={r.y}
                width={r.width}
                height={r.height}
                rx={CORNER_RADIUS}
                fill={r.color}
                stroke={r.stroke}
                strokeWidth="1.5"
                strokeDasharray="8 8"
              />
              <text
                x={r.x + 18}
                y={r.y + 24}
                fill={r.text}
                className="text-[10px] font-bold uppercase tracking-widest"
                style={{ fontFamily: '"JetBrains Mono", monospace' }}
              >
                {r.label}
              </text>
            </g>
          ))}
        </g>
      </svg>
    </div>
  );
}
