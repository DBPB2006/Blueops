import { useState } from 'react';
import { Trash2, Plus, X, ShieldCheck, Sliders, Lock } from 'lucide-react';
import {
  COMPONENT_META_BY_KIND,
  CONNECTION_PURPOSES,
  REQUIREMENT_OPTIONS,
} from '../../utils/blueprintMapper';

const inputStyles =
  'w-full bg-white border border-neutral-300 px-2.5 py-1.5 text-xs text-enerblock-dark mono outline-none focus:border-enerblock-dark transition-colors';
const labelStyles =
  'block text-[10px] font-bold text-neutral-500 uppercase tracking-wider mono mb-1';

export default function PropertiesInspector({
  definition,
  selectedNodeId,
  selectedEdgeId,
  onUpdateComponent,
  onDeleteComponent,
  onUpdateConnection,
  onDeleteConnection,
  onUpdateRequirements,
  onUpdateBlueprintMeta,
  isLocked,
}) {
  const [newEnvVar, setNewEnvVar] = useState('');

  if (!definition) return null;

  const selectedComp = selectedNodeId
    ? definition.components.find((c) => c.id === selectedNodeId)
    : null;
  const selectedConn = selectedEdgeId
    ? definition.connections.find((c) => c.id === selectedEdgeId)
    : null;

  const updateConfig = (patch) => {
    if (!selectedComp) return;
    onUpdateComponent(selectedComp.id, {
      config: {
        ...selectedComp.config,
        ...patch,
      },
    });
  };

  const handleAddEnvKey = () => {
    if (!selectedComp) return;
    const key = newEnvVar.trim().replace(/\s+/g, '_').toUpperCase();
    if (!key) return;
    const existing = selectedComp.config?.envVars || [];
    if (!existing.includes(key)) {
      updateConfig({ envVars: [...existing, key] });
    }
    setNewEnvVar('');
  };

  const handleRemoveEnvKey = (key) => {
    if (!selectedComp) return;
    updateConfig({
      envVars: (selectedComp.config?.envVars || []).filter((k) => k !== key),
    });
  };

  const toggleDependsOn = (depId) => {
    if (!selectedComp) return;
    const current = selectedComp.dependsOn || [];
    const next = current.includes(depId)
      ? current.filter((d) => d !== depId)
      : [...current, depId];
    onUpdateComponent(selectedComp.id, { dependsOn: next });
  };

  return (
    <div className="w-80 bg-white border-l border-enerblock-dark/15 flex flex-col shrink-0 h-full overflow-y-auto z-10">
      <div className="p-4 border-b border-enerblock-dark/10 flex items-center justify-between">
        <div>
          <span className="mono text-[10px] uppercase tracking-widest text-neutral-400 block">
            {selectedComp ? 'PART SETTINGS' : selectedConn ? 'LINK SETTINGS' : 'APP GOALS'}
          </span>
          <h2 className="text-lg font-bold tracking-tight headline uppercase text-enerblock-dark">
            {selectedComp ? selectedComp.label : selectedConn ? 'Connection' : 'Goals & Budget'}
          </h2>
        </div>
        {isLocked && (
          <span
            title="Approved/Deployed versions fork to a new draft when edited"
            className="inline-flex items-center gap-1 px-2 py-1 bg-neutral-100 border border-neutral-200 text-[10px] mono font-bold text-neutral-600"
          >
            <Lock className="w-3 h-3" /> LOCKED
          </span>
        )}
      </div>

      {isLocked && (
        <div className="mx-4 mt-3 p-2.5 bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
          This version is immutable. Any edit you make creates a new <strong>draft revision</strong> on Save.
        </div>
      )}

      {/* 1. Selected Component Inspector */}
      {selectedComp && (
        <div className="p-4 space-y-4">
          <div className="flex items-center justify-between text-[11px] mono text-neutral-500 bg-neutral-50 px-2.5 py-1.5 border border-neutral-200">
            <span>ID: {selectedComp.id}</span>
            <span className="uppercase font-bold text-enerblock-dark">
              {COMPONENT_META_BY_KIND[selectedComp.kind]?.title || selectedComp.kind}
            </span>
          </div>

          <div>
            <label className={labelStyles}>Display Label</label>
            <input
              type="text"
              value={selectedComp.label}
              onChange={(e) => onUpdateComponent(selectedComp.id, { label: e.target.value })}
              className={inputStyles}
            />
          </div>

          <div>
            <label className={labelStyles}>Who Can Reach This?</label>
            <select
              value={selectedComp.zone}
              disabled={(COMPONENT_META_BY_KIND[selectedComp.kind]?.allowedZones?.length || 1) === 1}
              onChange={(e) => onUpdateComponent(selectedComp.id, { zone: e.target.value })}
              className={inputStyles}
            >
              <option value="public">Public (Reachable from Internet)</option>
              <option value="private">Private (Internal App Only)</option>
            </select>
          </div>

          <div>
            <label className={labelStyles}>Why Is This Needed?</label>
            <textarea
              rows={2}
              value={selectedComp.reason || ''}
              onChange={(e) => onUpdateComponent(selectedComp.id, { reason: e.target.value })}
              placeholder="Explain why this part is needed"
              className={`${inputStyles} font-sans`}
            />
          </div>

          {/* Scaling Replicas for api_service & background_worker */}
          {selectedComp.replicas && (
            <div className="p-3 bg-neutral-50 border border-neutral-200 space-y-2">
              <div className="mono text-[10px] font-bold uppercase text-neutral-600">
                Running Copies
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={labelStyles}>Minimum</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={selectedComp.replicas.min}
                    onChange={(e) =>
                      onUpdateComponent(selectedComp.id, {
                        replicas: {
                          ...selectedComp.replicas,
                          min: Math.max(1, Number(e.target.value) || 1),
                        },
                      })
                    }
                    className={inputStyles}
                  />
                </div>
                <div>
                  <label className={labelStyles}>Maximum</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={selectedComp.replicas.max}
                    onChange={(e) =>
                      onUpdateComponent(selectedComp.id, {
                        replicas: {
                          ...selectedComp.replicas,
                          max: Math.max(1, Number(e.target.value) || 1),
                        },
                      })
                    }
                    className={inputStyles}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Static Frontend Config */}
          {selectedComp.kind === 'static_frontend' && (
            <div className="space-y-3 pt-2 border-t border-neutral-100">
              <div>
                <label className={labelStyles}>Folder (optional)</label>
                <input
                  type="text"
                  value={selectedComp.config?.rootDir || ''}
                  placeholder="e.g. worker"
                  placeholder="e.g. frontend"
                  onChange={(e) =>
                    updateConfig({ rootDir: e.target.value.trim() || undefined })
                  }
                  className={inputStyles}
                />
              </div>
              <div>
                <label className={labelStyles}>Build Command</label>
                <input
                  type="text"
                  value={selectedComp.config?.buildCommand || ''}
                  onChange={(e) => updateConfig({ buildCommand: e.target.value })}
                  className={inputStyles}
                />
              </div>
              <div>
                <label className={labelStyles}>Output Directory</label>
                <input
                  type="text"
                  value={selectedComp.config?.outputDir || ''}
                  onChange={(e) => updateConfig({ outputDir: e.target.value })}
                  className={inputStyles}
                />
              </div>
            </div>
          )}

          {/* API Service Config */}
          {selectedComp.kind === 'api_service' && (
            <div className="space-y-3 pt-2 border-t border-neutral-100">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={labelStyles}>Runtime</label>
                  <input
                    type="text"
                    value={selectedComp.config?.runtime || ''}
                    onChange={(e) => updateConfig({ runtime: e.target.value })}
                    className={inputStyles}
                  />
                </div>
                <div>
                  <label className={labelStyles}>Port</label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={selectedComp.config?.port ?? 3000}
                    onChange={(e) => updateConfig({ port: Number(e.target.value) || 3000 })}
                    className={inputStyles}
                  />
                </div>
              </div>
              <div>
                <label className={labelStyles}>Health Check Path</label>
                <input
                  type="text"
                  value={selectedComp.config?.healthPath || '/health'}
                  onChange={(e) => updateConfig({ healthPath: e.target.value })}
                  className={inputStyles}
                />
              </div>
              <div>
                <label className={labelStyles}>Start Command</label>
                <input
                  type="text"
                  value={selectedComp.config?.startCommand || ''}
                  onChange={(e) => updateConfig({ startCommand: e.target.value })}
                  className={inputStyles}
                />
              </div>
              <div>
                <label className={labelStyles}>Folder (optional)</label>
                <input
                  type="text"
                  value={selectedComp.config?.rootDir || ''}
                  placeholder="e.g. worker"
                  placeholder="e.g. backend"
                  onChange={(e) =>
                    updateConfig({ rootDir: e.target.value.trim() || undefined })
                  }
                  className={inputStyles}
                />
              </div>
            </div>
          )}

          {/* Background Worker Config */}
          {selectedComp.kind === 'background_worker' && (
            <div className="space-y-3 pt-2 border-t border-neutral-100">
              <div>
                <label className={labelStyles}>Runtime</label>
                <input
                  type="text"
                  value={selectedComp.config?.runtime || ''}
                  onChange={(e) => updateConfig({ runtime: e.target.value })}
                  className={inputStyles}
                />
              </div>
              <div>
                <label className={labelStyles}>Start Command</label>
                <input
                  type="text"
                  value={selectedComp.config?.startCommand || ''}
                  onChange={(e) => updateConfig({ startCommand: e.target.value })}
                  className={inputStyles}
                />
              </div>
              <div>
                <label className={labelStyles}>Folder (optional)</label>
                <input
                  type="text"
                  value={selectedComp.config?.rootDir || ''}
                  placeholder="e.g. worker"
                  onChange={(e) =>
                    updateConfig({ rootDir: e.target.value.trim() || undefined })
                  }
                  className={inputStyles}
                />
              </div>
            </div>
          )}

          {/* Postgres / MySQL Config */}
          {(selectedComp.kind === 'postgres' || selectedComp.kind === 'mysql') && (
            <div className="space-y-3 pt-2 border-t border-neutral-100">
              <div>
                <label className={labelStyles}>Engine Version</label>
                <input
                  type="text"
                  value={selectedComp.config?.version || ''}
                  onChange={(e) => updateConfig({ version: e.target.value })}
                  className={inputStyles}
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-enerblock-dark cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedComp.config?.backup?.enabled ?? true}
                  onChange={(e) =>
                    updateConfig({
                      backup: {
                        enabled: e.target.checked,
                        retentionDays: selectedComp.config?.backup?.retentionDays || 7,
                      },
                    })
                  }
                />
                <span>Enable Automated Backups</span>
              </label>
              {selectedComp.config?.backup?.enabled && (
                <div>
                  <label className={labelStyles}>Backup Retention (Days: 1–35)</label>
                  <input
                    type="number"
                    min={1}
                    max={35}
                    value={selectedComp.config?.backup?.retentionDays || 7}
                    onChange={(e) =>
                      updateConfig({
                        backup: {
                          enabled: true,
                          retentionDays: Math.max(1, Number(e.target.value) || 7),
                        },
                      })
                    }
                    className={inputStyles}
                  />
                </div>
              )}
            </div>
          )}

          {/* MongoDB Config */}
          {selectedComp.kind === 'mongodb' && (
            <div className="space-y-3 pt-2 border-t border-neutral-100">
              <div>
                <label className={labelStyles}>MongoDB Version</label>
                <input
                  type="text"
                  value={selectedComp.config?.version || '7.0'}
                  onChange={(e) => updateConfig({ version: e.target.value })}
                  className={inputStyles}
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-enerblock-dark cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedComp.config?.persistence?.enabled ?? true}
                  onChange={(e) => updateConfig({ persistence: { enabled: e.target.checked } })}
                />
                <span>Durable Storage Persistence</span>
              </label>
            </div>
          )}

          {/* Redis Config */}
          {selectedComp.kind === 'redis' && (
            <div className="space-y-3 pt-2 border-t border-neutral-100">
              <label className="flex items-center gap-2 text-xs text-enerblock-dark cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedComp.config?.persistence?.enabled ?? true}
                  onChange={(e) => updateConfig({ persistence: { enabled: e.target.checked } })}
                />
                <span>Persist Cache Snapshots</span>
              </label>
            </div>
          )}

          {/* Queue Config */}
          {selectedComp.kind === 'queue' && (
            <div className="space-y-3 pt-2 border-t border-neutral-100">
              <div>
                <label className={labelStyles}>Message Retention (Seconds, min 60)</label>
                <input
                  type="number"
                  min={60}
                  value={selectedComp.config?.retentionSeconds || 345600}
                  onChange={(e) =>
                    updateConfig({ retentionSeconds: Math.max(60, Number(e.target.value) || 345600) })
                  }
                  className={inputStyles}
                />
              </div>
            </div>
          )}

          {/* Storage Bucket Config */}
          {selectedComp.kind === 'storage_bucket' && (
            <div className="space-y-3 pt-2 border-t border-neutral-100">
              <label className="flex items-center gap-2 text-xs text-enerblock-dark cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(selectedComp.config?.publicAccess)}
                  onChange={(e) => updateConfig({ publicAccess: e.target.checked })}
                />
                <span>Allow Public Read Access</span>
              </label>
            </div>
          )}

          {/* Environment Variable Key References (names only, Golden Rule #5) */}
          {Array.isArray(selectedComp.config?.envVars) && (
            <div className="pt-2 border-t border-neutral-100 space-y-2">
              <label className={labelStyles}>
                Settings & Secret Key Names (Values stay on your computer)
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newEnvVar}
                  onChange={(e) => setNewEnvVar(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddEnvKey();
                    }
                  }}
                  placeholder="e.g. JWT_SECRET"
                  className={inputStyles}
                />
                <button
                  type="button"
                  onClick={handleAddEnvKey}
                  className="px-2.5 bg-enerblock-dark text-white hover:bg-enerblock-red transition-colors cursor-pointer"
                  aria-label="Add environment variable name"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {selectedComp.config.envVars.map((key) => (
                  <span
                    key={key}
                    className="inline-flex items-center gap-1 px-2 py-0.5 bg-neutral-100 border border-neutral-200 mono text-[10px] text-enerblock-dark"
                  >
                    {key}
                    <button
                      type="button"
                      onClick={() => handleRemoveEnvKey(key)}
                      className="text-neutral-400 hover:text-red-600 cursor-pointer"
                      aria-label={`Remove ${key}`}
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Startup Dependencies */}
          {definition.components.length > 1 && (
            <div className="pt-2 border-t border-neutral-100 space-y-1.5">
              <label className={labelStyles}>Start After</label>
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {definition.components
                  .filter((other) => other.id !== selectedComp.id)
                  .map((other) => (
                    <label
                      key={other.id}
                      className="flex items-center gap-2 text-xs text-neutral-700 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={(selectedComp.dependsOn || []).includes(other.id)}
                        onChange={() => toggleDependsOn(other.id)}
                      />
                      <span className="truncate">{other.label}</span>
                      <span className="mono text-[9px] text-neutral-400">({other.id})</span>
                    </label>
                  ))}
              </div>
            </div>
          )}

          <div className="pt-4 border-t border-neutral-100">
            <button
              type="button"
              onClick={() => onDeleteComponent(selectedComp.id)}
              className="w-full inline-flex items-center justify-center gap-2 py-2 border border-red-300 text-red-600 hover:bg-red-600 hover:text-white transition-colors mono text-[11px] font-bold uppercase cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete Component
            </button>
          </div>
        </div>
      )}

      {/* 2. Selected Connection Inspector */}
      {selectedConn && !selectedComp && (
        <div className="p-4 space-y-4">
          <div className="bg-neutral-50 border border-neutral-200 p-2.5 mono text-[11px] text-enerblock-dark">
            {selectedConn.from} <span className="text-enerblock-red">-&gt;</span> {selectedConn.to}
          </div>

          <div>
            <label className={labelStyles}>Connection Purpose</label>
            <select
              value={selectedConn.purpose}
              onChange={(e) => onUpdateConnection(selectedConn.id, { purpose: e.target.value })}
              className={inputStyles}
            >
              {CONNECTION_PURPOSES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className={labelStyles}>Reason</label>
            <textarea
              rows={2}
              value={selectedConn.reason || ''}
              onChange={(e) => onUpdateConnection(selectedConn.id, { reason: e.target.value })}
              className={`${inputStyles} font-sans`}
            />
          </div>

          <div className="pt-4 border-t border-neutral-100">
            <button
              type="button"
              onClick={() => onDeleteConnection(selectedConn.id)}
              className="w-full inline-flex items-center justify-center gap-2 py-2 border border-red-300 text-red-600 hover:bg-red-600 hover:text-white transition-colors mono text-[11px] font-bold uppercase cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete Connection
            </button>
          </div>
        </div>
      )}

      {/* 3. Global Blueprint Requirements */}
      {!selectedComp && !selectedConn && (
        <div className="p-4 space-y-4">
          <p className="text-xs text-neutral-500">
            Click any box or line on the map to edit it, or adjust your overall app goals below.
          </p>

          <div>
            <label className={labelStyles}>Plan Name</label>
            <input
              type="text"
              value={definition.name || ''}
              onChange={(e) => onUpdateBlueprintMeta({ name: e.target.value })}
              className={inputStyles}
            />
          </div>

          {definition.strategy && (
            <div className="p-2.5 bg-neutral-50 border border-neutral-200 flex items-center gap-2">
              <Sliders className="w-3.5 h-3.5 text-enerblock-red shrink-0" />
              <div className="min-w-0">
                <div className="mono text-[9px] uppercase text-neutral-400">Setup Style</div>
                <div className="mono text-xs font-bold text-enerblock-dark truncate">
                  {definition.strategy}
                </div>
              </div>
            </div>
          )}

          <div className="pt-2 border-t border-neutral-100 space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-bold text-enerblock-dark">
              <ShieldCheck className="w-4 h-4 text-enerblock-red" />
              <span>Traffic, Uptime & Budget</span>
            </div>

            <div>
              <label className={labelStyles}>Uptime / Availability</label>
              <select
                value={definition.requirements?.availability || 'single_instance'}
                onChange={(e) => onUpdateRequirements({ availability: e.target.value })}
                className={inputStyles}
              >
                {REQUIREMENT_OPTIONS.availability.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={labelStyles}>Budget Tier</label>
              <select
                value={definition.requirements?.budget || 'low'}
                onChange={(e) => onUpdateRequirements({ budget: e.target.value })}
                className={inputStyles}
              >
                {REQUIREMENT_OPTIONS.budget.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={labelStyles}>Expected Users</label>
              <select
                value={definition.requirements?.expectedUsers || 'low'}
                onChange={(e) => onUpdateRequirements({ expectedUsers: e.target.value })}
                className={inputStyles}
              >
                {REQUIREMENT_OPTIONS.expectedUsers.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={labelStyles}>Security Level</label>
              <select
                value={definition.requirements?.security || 'standard'}
                onChange={(e) => onUpdateRequirements({ security: e.target.value })}
                className={inputStyles}
              >
                {REQUIREMENT_OPTIONS.security.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
