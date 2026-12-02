import { memo } from 'react';
import { Handle, Position } from '@xyflow/react';
import {
  Layout,
  Server,
  Cog,
  Database,
  Zap,
  Layers,
  HardDrive,
  AlertCircle,
  AlertTriangle,
} from 'lucide-react';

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

const KIND_LABELS = {
  static_frontend: 'Web App',
  api_service: 'App Server',
  background_worker: 'Worker',
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  mongodb: 'MongoDB',
  redis: 'Redis Cache',
  queue: 'Queue',
  storage_bucket: 'File Storage',
};

function formatFriendlyRuntime(runtime) {
  if (!runtime) return 'App';
  if (runtime === 'static') return 'Static site';
  if (runtime.startsWith('node')) return 'Node.js';
  if (runtime.startsWith('python')) return 'Python';
  return runtime;
}

function getDisplayTitle(comp) {
  const label = String(comp?.label || '').trim();
  const isGenericApi = /^(API\s*\(.*\)|Backend API)$/i.test(label);
  const isGenericFe = /^(Frontend\s*\(.*\)|Web Frontend)$/i.test(label);
  const isGenericWorker = /^(Worker\s*\(.*\)|Background Worker)$/i.test(label);

  if ((isGenericApi || isGenericFe || isGenericWorker) && comp?.id) {
    const cleanId = comp.id.trim();
    if (!/^(api|frontend|web|worker|service)(-\d+)?$/i.test(cleanId)) {
      return cleanId
        .replace(/[-_]+/g, ' ')
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ');
    }
  }
  return label || KIND_LABELS[comp?.kind] || comp?.id;
}

const CustomBlueprintNode = ({ data, selected }) => {
  const comp = data?.component;
  const meta = data?.meta || {};
  if (!comp) return null;

  const Icon = KIND_ICONS[comp.kind] || Server;
  const errorCount = data?.errorCount || 0;
  const warningCount = data?.warningCount || 0;
  const displayTitle = getDisplayTitle(comp);

  const isDataTier =
    comp.kind === 'postgres' ||
    comp.kind === 'mysql' ||
    comp.kind === 'mongodb' ||
    comp.kind === 'redis' ||
    comp.kind === 'storage_bucket';

  const isQueue = comp.kind === 'queue';
  const isFrontend = comp.kind === 'static_frontend';

  let shapeClasses = 'rounded-none';
  if (isDataTier) {
    shapeClasses = 'rounded-t-2xl rounded-b-lg';
  } else if (isQueue) {
    shapeClasses = 'rounded-full';
  } else if (isFrontend) {
    shapeClasses = 'rounded-none border-t-4 border-t-enerblock-red';
  }

  let statusBorder = selected
    ? 'border-enerblock-dark ring-2 ring-enerblock-dark/20 shadow-lg'
    : 'border-enerblock-dark/25 hover:border-enerblock-dark/70';

  if (errorCount > 0) {
    statusBorder = selected
      ? 'border-red-600 ring-2 ring-red-600/30 shadow-lg'
      : 'border-red-500 ring-1 ring-red-500/30';
  } else if (warningCount > 0) {
    statusBorder = selected
      ? 'border-amber-500 ring-2 ring-amber-500/30 shadow-lg'
      : 'border-amber-400';
  }

  const primaryDetail =
    comp.kind === 'api_service'
      ? `${formatFriendlyRuntime(comp.config?.runtime)} • Port ${comp.config?.port || 3000}`
      : comp.kind === 'static_frontend'
        ? `Static site • ${comp.config?.outputDir || 'dist'}`
        : comp.kind === 'background_worker'
          ? `${formatFriendlyRuntime(comp.config?.runtime)} • Background tasks`
          : comp.kind === 'queue'
            ? `Keeps messages ${Math.round((comp.config?.retentionSeconds || 345600) / 3600)}h`
            : comp.kind === 'storage_bucket'
              ? comp.config?.publicAccess
                ? 'Public files'
                : 'Private files'
              : comp.kind === 'redis'
                ? comp.config?.persistence?.enabled
                  ? 'Saved cache'
                  : 'Fast in-memory cache'
                : `Version ${comp.config?.version || 'latest'}`;

  const replicaLabel = comp.replicas
    ? comp.replicas.min === comp.replicas.max
      ? `${comp.replicas.min}x`
      : `${comp.replicas.min}–${comp.replicas.max}x`
    : null;

  return (
    <div
      className={`min-w-[235px] max-w-[265px] bg-white border transition-all duration-150 ${shapeClasses} ${statusBorder} px-4 py-3 text-enerblock-dark shadow-sm relative group`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!w-2.5 !h-2.5 !bg-enerblock-dark !border !border-white group-hover:!bg-enerblock-red transition-colors"
      />

      {/* Top Metadata Row */}
      <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-neutral-100">
        <div className="flex items-center gap-1.5 min-w-0">
          <Icon className="w-3.5 h-3.5 text-enerblock-red shrink-0" />
          <span className="mono text-[10px] font-bold uppercase tracking-wider text-neutral-500 truncate">
            {KIND_LABELS[comp.kind] || meta.title || comp.kind}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <span
            className={`mono text-[9px] font-bold uppercase px-1.5 py-0.5 ${
              comp.zone === 'public'
                ? 'bg-neutral-900 text-white'
                : 'bg-neutral-100 text-neutral-700 border border-neutral-200'
            }`}
          >
            {comp.zone}
          </span>
          {errorCount > 0 && (
            <span
              title={`${errorCount} validation error(s)`}
              className="inline-flex items-center gap-0.5 bg-red-600 text-white px-1.5 py-0.5 text-[9px] mono font-bold"
            >
              <AlertCircle className="w-2.5 h-2.5" />
              {errorCount}
            </span>
          )}
          {errorCount === 0 && warningCount > 0 && (
            <span
              title={`${warningCount} warning(s)`}
              className="inline-flex items-center gap-0.5 bg-amber-500 text-white px-1.5 py-0.5 text-[9px] mono font-bold"
            >
              <AlertTriangle className="w-2.5 h-2.5" />
              {warningCount}
            </span>
          )}
        </div>
      </div>

      {/* Main Title */}
      <div className="flex items-baseline justify-between gap-2">
        <div className="font-bold text-sm leading-tight truncate">{displayTitle}</div>
        {replicaLabel && (
          <span className="mono text-[10px] font-bold px-1.5 py-0.5 bg-neutral-100 text-neutral-700 shrink-0">
            {replicaLabel}
          </span>
        )}
      </div>

      {/* Technical Summary */}
      <div className="mono text-[10px] text-neutral-500 mt-1 truncate">{primaryDetail}</div>

      {/* Why it exists (Golden Rule #2) */}
      {comp.reason && (
        <p
          title={comp.reason}
          className="text-[11px] text-neutral-600 mt-2 pt-2 border-t border-neutral-100 leading-snug line-clamp-2"
        >
          {comp.reason}
        </p>
      )}

      <Handle
        type="source"
        position={Position.Right}
        className="!w-2.5 !h-2.5 !bg-enerblock-dark !border !border-white group-hover:!bg-enerblock-red transition-colors"
      />
    </div>
  );
};

export default memo(CustomBlueprintNode);
