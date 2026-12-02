import {
  Layout,
  Server,
  Cog,
  Database,
  Zap,
  Layers,
  HardDrive,
  Plus,
} from 'lucide-react';
import { COMPONENT_CATALOG } from '../../utils/blueprintMapper';

const KIND_ICONS = {
  static_frontend: Layout,
  api_service: Server,
  background_worker: Cog,
  postgres: Database,
  mysql: Database,
  mongodb: Database,
  redis: Zap,
  queue: Layers,
  storage_bucket: HardDrive,
};

export default function SemanticPalette({ onAddComponent }) {
  const onDragStart = (event, kind) => {
    event.dataTransfer.setData('application/reactflow', kind);
    event.dataTransfer.effectAllowed = 'move';
  };

  return (
    <div className="w-64 bg-white border-r border-enerblock-dark/15 flex flex-col shrink-0 h-full overflow-y-auto z-10 select-none">
      <div className="p-4 border-b border-enerblock-dark/10">
        <span className="mono text-[10px] uppercase tracking-widest text-neutral-400 block mb-1">
          APP BUILDING BLOCKS
        </span>
        <h2 className="text-lg font-bold tracking-tight headline uppercase text-enerblock-dark">
          Add App Part
        </h2>
        <p className="text-[11px] text-neutral-500 mt-1">
          Click or drag onto the board.
        </p>
      </div>

      <div className="p-3 space-y-2">
        {COMPONENT_CATALOG.map((item) => {
          const Icon = KIND_ICONS[item.kind] || Server;
          return (
            <button
              key={item.kind}
              type="button"
              onClick={() => onAddComponent?.(item.kind)}
              draggable
              onDragStart={(e) => onDragStart(e, item.kind)}
              className="w-full text-left flex items-start gap-2.5 p-2.5 bg-neutral-50/70 hover:bg-neutral-100 border border-neutral-200 hover:border-enerblock-dark transition-all cursor-grab active:cursor-grabbing group"
            >
              <div className="p-1.5 bg-white border border-neutral-200 text-enerblock-dark group-hover:border-enerblock-red group-hover:text-enerblock-red transition-colors shrink-0 mt-0.5">
                <Icon className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-bold text-enerblock-dark truncate">
                    {item.title}
                  </span>
                  <span className="mono text-[9px] uppercase px-1 py-0.5 bg-white border border-neutral-200 text-neutral-500 shrink-0">
                    {item.defaultZone}
                  </span>
                </div>
                <p className="text-[10px] text-neutral-500 leading-snug mt-0.5 line-clamp-2">
                  {item.description}
                </p>
              </div>
              <Plus className="w-3.5 h-3.5 text-neutral-300 group-hover:text-enerblock-dark shrink-0 mt-1" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
