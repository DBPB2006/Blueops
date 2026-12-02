import { BaseEdge, EdgeLabelRenderer, getBezierPath } from '@xyflow/react';

export default function CustomBlueprintEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style = {},
  markerEnd,
  data,
  selected,
}) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const label = data?.purposeLabel || data?.connection?.purpose || 'Connects';
  const hasError = Array.isArray(data?.issues) && data.issues.some((i) => i.severity === 'error');

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        style={{
          ...style,
          stroke: hasError ? '#dc2626' : selected ? '#ff4d4d' : '#0f0f0f',
          strokeWidth: selected || hasError ? 2.2 : 1.5,
        }}
      />
      <EdgeLabelRenderer>
        <div
          style={{
            position: 'absolute',
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
            pointerEvents: 'all',
          }}
          className="nodrag nopan"
        >
          <span
            className={`px-2 py-0.5 text-[10px] mono font-bold uppercase tracking-wider border shadow-sm cursor-pointer transition-colors ${
              hasError
                ? 'bg-red-50 text-red-700 border-red-400'
                : selected
                  ? 'bg-enerblock-dark text-white border-enerblock-dark'
                  : 'bg-white text-neutral-700 border-neutral-300 hover:border-enerblock-dark'
            }`}
          >
            {label}
          </span>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
