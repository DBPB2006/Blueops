import { useState } from 'react';
import {
  Server,
  Database,
  AlertTriangle,
  FileSearch,
  KeyRound,
  Terminal,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

const ROLE_LABELS = {
  static_frontend: 'Web Frontend',
  api_service: 'Backend Server',
  background_worker: 'Background Worker',
  fullstack: 'Full-Stack App',
  unknown: 'App Part',
};

const DEP_LABELS = {
  postgres: 'PostgreSQL Database',
  mysql: 'MySQL Database',
  mongodb: 'MongoDB Database',
  redis: 'Redis Cache',
  queue: 'Message Queue',
  storage_bucket: 'File Storage',
};

const CONFIDENCE_LABELS = {
  high: 'Verified',
  medium: 'Likely',
  low: 'Detected',
};

function formatRuntime(runtime, framework) {
  const base =
    runtime === 'static'
      ? 'Static Website'
      : runtime?.startsWith('node')
        ? 'Node.js'
        : runtime?.startsWith('python')
          ? 'Python'
          : runtime || 'App';
  return framework ? `${base} (${framework})` : base;
}

export default function CategoryExplorer({ analysis }) {
  const result = analysis?.result;
  const services = result?.services || [];
  const dependencies = result?.dependencies || [];
  const warnings = result?.warnings || [];

  const [selectedServiceId, setSelectedServiceId] = useState(null);
  const [showTechnical, setShowTechnical] = useState(false);
  const activeService =
    services.find((s) => s.id === selectedServiceId) || services[0] || null;

  if (!result) {
    return null;
  }

  return (
    <div className="bg-white border border-enerblock-dark/20">
      {/* Top Summary Strip */}
      <div className="px-6 py-4 bg-neutral-50 border-b border-enerblock-dark/10 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <span>
            <strong className="text-enerblock-dark">App Parts Found:</strong> {services.length}
          </span>
          <span>
            <strong className="text-enerblock-dark">Databases & Extras:</strong> {dependencies.length}
          </span>
          {result.isMonorepo && (
            <span className="px-2 py-0.5 bg-enerblock-dark text-white mono text-[10px] font-bold uppercase">
              Multi-Folder Project
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowTechnical((v) => !v)}
          className="inline-flex items-center gap-1 mono text-[11px] font-bold text-neutral-600 hover:text-enerblock-dark cursor-pointer"
        >
          {showTechnical ? (
            <>
              Hide technical scan details <ChevronUp className="w-3.5 h-3.5" />
            </>
          ) : (
            <>
              Show technical scan details <ChevronDown className="w-3.5 h-3.5" />
            </>
          )}
        </button>
      </div>

      {/* Warnings if any */}
      {warnings.length > 0 && (
        <div className="px-6 py-3 bg-amber-50 border-b border-amber-200 space-y-1">
          {warnings.map((w, idx) => (
            <div key={idx} className="flex items-start gap-2 text-xs text-amber-900">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Left List: Services + Dependencies */}
        <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-enerblock-dark/15 p-5 space-y-5">
          <div>
            <div className="mono text-[10px] font-bold uppercase tracking-widest text-neutral-400 mb-2">
              Detected App Parts ({services.length})
            </div>
            {services.length === 0 ? (
              <p className="text-xs text-neutral-500">
                No runnable app parts were detected automatically.
              </p>
            ) : (
              <div className="space-y-2">
                {services.map((svc) => {
                  const isActive = activeService?.id === svc.id;
                  return (
                    <button
                      key={svc.id}
                      type="button"
                      onClick={() => setSelectedServiceId(svc.id)}
                      className={`w-full text-left p-3 border transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-enerblock-dark text-white border-enerblock-dark'
                          : 'bg-neutral-50 hover:bg-neutral-100 text-enerblock-dark border-neutral-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Server
                            className={`w-4 h-4 shrink-0 ${
                              isActive ? 'text-enerblock-red' : 'text-neutral-600'
                            }`}
                          />
                          <span className="font-bold text-sm truncate">{svc.id}</span>
                        </div>
                        <span
                          className={`mono text-[9px] uppercase px-1.5 py-0.5 ${
                            isActive
                              ? 'bg-white/15 text-white'
                              : 'bg-white border border-neutral-200 text-neutral-600'
                          }`}
                        >
                          {CONFIDENCE_LABELS[svc.confidence] || svc.confidence}
                        </span>
                      </div>
                      <div
                        className={`text-xs mt-1 ${
                          isActive ? 'text-neutral-300' : 'text-neutral-600'
                        }`}
                      >
                        {ROLE_LABELS[svc.role] || svc.role} • {formatRuntime(svc.runtime, svc.framework)}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <div className="mono text-[10px] font-bold uppercase tracking-widest text-neutral-400 mb-2">
              Detected Databases & Extras ({dependencies.length})
            </div>
            {dependencies.length === 0 ? (
              <p className="text-xs text-neutral-500">No external database or storage detected.</p>
            ) : (
              <div className="space-y-2">
                {dependencies.map((dep, idx) => (
                  <div
                    key={`${dep.kind}-${idx}`}
                    className="p-3 bg-neutral-50 border border-neutral-200 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Database className="w-3.5 h-3.5 text-enerblock-red shrink-0" />
                        <span className="text-xs font-bold text-enerblock-dark">
                          {DEP_LABELS[dep.kind] || dep.kind}
                        </span>
                      </div>
                      <span className="mono text-[9px] uppercase px-1.5 py-0.5 bg-white border border-neutral-200 text-neutral-600">
                        {CONFIDENCE_LABELS[dep.confidence] || dep.confidence}
                      </span>
                    </div>
                    <p className="text-[11px] text-neutral-600">
                      Found in {(dep.evidence || []).length} place{(dep.evidence || []).length === 1 ? '' : 's'} in your project
                    </p>
                    {showTechnical && (dep.evidence || []).length > 0 && (
                      <div className="space-y-0.5 pt-1 border-t border-neutral-200/70">
                        {dep.evidence.map((ev, eIdx) => (
                          <div key={eIdx} className="mono text-[10px] text-neutral-600 truncate">
                            {ev.file}: {ev.signal}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Detail: Selected App Part Summary */}
        <div className="lg:col-span-7 p-6">
          {activeService ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-neutral-100">
                <div>
                  <span className="mono text-[10px] uppercase tracking-widest text-neutral-400">
                    SELECTED APP PART
                  </span>
                  <h3 className="headline text-2xl font-bold uppercase text-enerblock-dark">
                    {activeService.id} — {ROLE_LABELS[activeService.role] || activeService.role}
                  </h3>
                </div>
                <span className="mono text-xs font-bold px-2.5 py-1 bg-neutral-100 border border-neutral-200">
                  Folder: {activeService.rootDir}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 bg-neutral-50 border border-neutral-200">
                  <div className="mono text-[10px] text-neutral-400 uppercase">Built With</div>
                  <div className="font-bold mt-0.5">
                    {formatRuntime(activeService.runtime, activeService.framework)}
                  </div>
                </div>
                <div className="p-3 bg-neutral-50 border border-neutral-200">
                  <div className="mono text-[10px] text-neutral-400 uppercase">
                    {activeService.port ? 'Runs on Port' : 'Build Folder'}
                  </div>
                  <div className="font-bold mono mt-0.5">
                    {activeService.port
                      ? `:${activeService.port}`
                      : activeService.outputDir || 'dist'}
                  </div>
                </div>
                <div className="p-3 bg-neutral-50 border border-neutral-200">
                  <div className="mono text-[10px] text-neutral-400 uppercase">Settings Keys Needed</div>
                  <div className="font-bold mt-0.5">
                    {(activeService.envVarKeys || []).length} detected
                  </div>
                </div>
              </div>

              <div>
                <div className="flex items-center gap-1.5 mono text-[10px] uppercase font-bold text-neutral-500 mb-2">
                  <KeyRound className="w-3.5 h-3.5 text-enerblock-red" /> Settings & Secret Keys Used by This Part
                </div>
                {(activeService.envVarKeys || []).length === 0 ? (
                  <p className="text-xs text-neutral-500">No extra settings keys needed.</p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {activeService.envVarKeys.map((key) => (
                        <span
                          key={key}
                          className="px-2 py-0.5 bg-neutral-100 border border-neutral-200 mono text-[11px] font-bold"
                        >
                          {key}
                        </span>
                      ))}
                    </div>
                    <p className="text-[11px] text-neutral-500 mt-2">
                      BlueOps only saves these key names—you supply the actual values locally when launching.
                    </p>
                  </>
                )}
              </div>

              {showTechnical && (
                <div className="space-y-4 pt-3 border-t border-neutral-100">
                  {(activeService.buildCommand || activeService.startCommand) && (
                    <div className="p-3.5 bg-neutral-50 border border-neutral-200 space-y-2 mono text-xs">
                      <div className="flex items-center gap-1.5 text-[10px] uppercase font-bold text-neutral-500">
                        <Terminal className="w-3.5 h-3.5 text-enerblock-red" /> Detected Commands
                      </div>
                      {activeService.buildCommand && (
                        <div>
                          <span className="text-neutral-400">build:</span>{' '}
                          <strong>{activeService.buildCommand}</strong>
                        </div>
                      )}
                      {activeService.startCommand && (
                        <div>
                          <span className="text-neutral-400">start:</span>{' '}
                          <strong>{activeService.startCommand}</strong>
                        </div>
                      )}
                    </div>
                  )}

                  <div>
                    <div className="flex items-center gap-1.5 mono text-[10px] uppercase font-bold text-neutral-500 mb-2">
                      <FileSearch className="w-3.5 h-3.5 text-enerblock-red" /> Where We Found This
                    </div>
                    <div className="space-y-1.5">
                      {(activeService.evidence || []).map((ev, idx) => (
                        <div
                          key={idx}
                          className="px-3 py-2 bg-neutral-50 border border-neutral-200 mono text-[11px] flex flex-wrap justify-between gap-2"
                        >
                          <span className="font-bold text-enerblock-dark">{ev.file}</span>
                          <span className="text-neutral-600">{ev.signal}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-neutral-500">
              Select an app part on the left to view its details.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
