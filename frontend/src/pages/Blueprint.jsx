import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ReactFlowProvider } from '@xyflow/react';
import {
  Save,
  ShieldCheck,
  CheckCircle2,
  GitBranch,
  FileCode2,
  Layers,
  Loader2,
  AlertTriangle,
  Sparkles,
} from 'lucide-react';
import Navigation from '../components/layout/Navigation';
import ProjectBar from '../components/layout/ProjectBar';
import SemanticPalette from '../components/blueprint/SemanticPalette';
import BlueprintWorkspace from '../components/blueprint/BlueprintWorkspace';
import PropertiesInspector from '../components/blueprint/PropertiesInspector';
import BlueprintIssuesBar from '../components/blueprint/BlueprintIssuesBar';
import ArtifactsPanel from '../components/blueprint/ArtifactsPanel';
import { BlueprintProvider, useBlueprint } from '../context/BlueprintContext';

function BlueprintStudioShell() {
  const [activeView, setActiveView] = useState('studio');
  const [ackWarnings, setAckWarnings] = useState(false);

  const {
    projectId,
    versions,
    revision,
    definition,
    validation,
    artifacts,
    isLocked,
    dirtyDefinition,
    loading,
    saving,
    error,
    notice,
    selectedNodeId,
    selectedEdgeId,
    loadProjectBlueprint,
    addComponent,
    updateComponent,
    deleteComponent,
    updateConnection,
    deleteConnection,
    updateRequirements,
    updateBlueprintMeta,
    applyIssueFix,
    saveDraft,
    runServerValidate,
    approveCurrentVersion,
    focusTarget,
  } = useBlueprint();

  const errorCount = validation?.errorCount || 0;
  const warningCount = validation?.warningCount || 0;
  const needsWarningAck = warningCount > 0 && !ackWarnings;
  const isApproved = revision?.status === 'approved' || revision?.status === 'deployed';

  const handleAddFromPalette = (kind) => {
    const count = definition?.components?.length || 0;
    addComponent(kind, {
      x: 160 + (count % 3) * 280,
      y: 120 + Math.floor(count / 3) * 190,
    });
  };

  const handleApprove = async () => {
    const res = await approveCurrentVersion({ acknowledgeWarnings: ackWarnings });
    if (res?.revision) {
      setAckWarnings(false);
    }
  };

  return (
    <div className="h-screen bg-enerblock-light text-enerblock-dark flex flex-col overflow-hidden">
      <Navigation theme="dark" />
      <div className="pt-[84px] shrink-0" />
      <ProjectBar
        activeTab="blueprint"
        onProjectChange={(nextId) => {
          if (nextId !== projectId) {
            loadProjectBlueprint(nextId);
          }
        }}
      />

      {/* Studio Action Toolbar */}
      <div className="bg-neutral-50 border-b border-enerblock-dark/15 px-6 lg:px-12 py-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-enerblock-red" />
            <span className="mono text-[11px] uppercase tracking-wider font-bold text-neutral-500">
              Version
            </span>
            <select
              aria-label="Select blueprint version"
              value={revision?.version || ''}
              onChange={(e) => {
                const ver = Number(e.target.value);
                if (ver && projectId) {
                  setAckWarnings(false);
                  loadProjectBlueprint(projectId, ver);
                }
              }}
              disabled={!projectId || versions.length === 0}
              className="border border-enerblock-dark/20 bg-white px-2.5 py-1 mono text-xs font-bold text-enerblock-dark"
            >
              {versions.length === 0 ? (
                <option value="">v1 (Unsaved Draft)</option>
              ) : (
                versions.map((v) => (
                  <option key={v.id} value={v.version}>
                    v{v.version} — {v.status.toUpperCase()}
                  </option>
                ))
              )}
            </select>
          </div>

          <span
            className={`px-2 py-0.5 mono text-[10px] font-bold uppercase border ${
              revision?.status === 'deployed'
                ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                : revision?.status === 'approved'
                  ? 'bg-sky-100 text-sky-800 border-sky-300'
                  : revision?.status === 'validated'
                    ? 'bg-indigo-100 text-indigo-800 border-indigo-300'
                    : 'bg-neutral-200 text-neutral-800 border-neutral-300'
            }`}
          >
            {revision?.status || 'draft'}
            {dirtyDefinition ? ' • unsaved edits' : ''}
          </span>

          {/* Studio / Artifacts Tab Toggle */}
          <div className="inline-flex border border-enerblock-dark/20 bg-white ml-2">
            <button
              type="button"
              onClick={() => setActiveView('studio')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 mono text-[11px] font-bold uppercase cursor-pointer ${
                activeView === 'studio'
                  ? 'bg-enerblock-dark text-white'
                  : 'text-neutral-600 hover:text-enerblock-dark'
              }`}
            >
              <Layers className="w-3.5 h-3.5" /> Visual Map
            </button>
            <button
              type="button"
              onClick={() => setActiveView('artifacts')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 mono text-[11px] font-bold uppercase cursor-pointer ${
                activeView === 'artifacts'
                  ? 'bg-enerblock-dark text-white'
                  : 'text-neutral-600 hover:text-enerblock-dark'
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" /> Setup Files
              {artifacts.length > 0 && ` (${artifacts.length})`}
            </button>
          </div>
        </div>

        {/* Right Actions: Save / Validate / Approve */}
        <div className="flex flex-wrap items-center gap-2.5">
          {!revision && (
            <Link
              to="/submission"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-enerblock-dark/20 bg-white text-enerblock-dark hover:bg-neutral-100 mono text-[11px] font-bold uppercase"
            >
              <Sparkles className="w-3.5 h-3.5 text-enerblock-red" /> Scan My Code
            </Link>
          )}

          <button
            type="button"
            disabled={saving || loading}
            onClick={() => saveDraft()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 border border-enerblock-dark bg-white text-enerblock-dark hover:bg-enerblock-dark hover:text-white transition-colors mono text-[11px] font-bold uppercase disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {isLocked || revision?.status === 'validated'
              ? `Fork as v${(revision?.version || 1) + 1}`
              : 'Save Draft'}
          </button>

          <button
            type="button"
            disabled={saving || loading}
            onClick={() => runServerValidate()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 border border-enerblock-dark bg-white text-enerblock-dark hover:bg-neutral-100 transition-colors mono text-[11px] font-bold uppercase disabled:opacity-50 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-enerblock-red" />
            Check Plan
          </button>

          {!isApproved ? (
            <div className="flex items-center gap-2">
              {warningCount > 0 && errorCount === 0 && (
                <label className="inline-flex items-center gap-1.5 px-2 py-1 bg-amber-50 border border-amber-300 text-[11px] text-amber-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ackWarnings}
                    onChange={(e) => setAckWarnings(e.target.checked)}
                  />
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                  <span>Acknowledge {warningCount} warning(s)</span>
                </label>
              )}

              <button
                type="button"
                disabled={saving || loading || errorCount > 0 || needsWarningAck}
                onClick={handleApprove}
                title={
                  errorCount > 0
                    ? 'Fix all validation errors before approving'
                    : needsWarningAck
                      ? 'Acknowledge warnings to approve'
                      : 'Lock revision and generate Docker & Terraform artifacts'
                }
                className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-enerblock-red text-white hover:bg-enerblock-dark transition-colors mono text-[11px] font-bold uppercase disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                Approve Plan
              </button>
            </div>
          ) : (
            <Link
              to="/deployments"
              className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-emerald-700 text-white hover:bg-enerblock-dark transition-colors mono text-[11px] font-bold uppercase"
            >
              Launch v{revision?.version} -&gt;
            </Link>
          )}
        </div>
      </div>

      {/* Feedback Banners */}
      {error && (
        <div className="bg-red-50 border-b border-red-200 px-6 lg:px-12 py-2 text-xs text-red-700 mono font-bold">
          {error}
        </div>
      )}
      {notice && !error && (
        <div className="bg-emerald-50 border-b border-emerald-200 px-6 lg:px-12 py-2 text-xs text-emerald-800 mono">
          {notice}
        </div>
      )}

      {/* Main Content Area */}
      {loading ? (
        <div className="flex-1 flex items-center justify-center">
          <div className="flex items-center gap-2 mono text-xs text-neutral-500">
            <Loader2 className="w-4 h-4 animate-spin text-enerblock-red" /> Loading blueprint...
          </div>
        </div>
      ) : activeView === 'artifacts' ? (
        <ArtifactsPanel
          artifacts={artifacts}
          version={revision?.version || definition?.version}
          status={revision?.status || 'draft'}
        />
      ) : (
        <div className="flex-1 min-h-0 flex relative overflow-hidden">
          <SemanticPalette onAddComponent={handleAddFromPalette} />

          <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full">
            <div className="flex-1 w-full min-h-[320px] relative">
              <ReactFlowProvider>
                <BlueprintWorkspace key={`${projectId || 'local'}:${revision?.version || 'starter'}`} />
              </ReactFlowProvider>
            </div>
            <BlueprintIssuesBar
              validation={validation}
              onSelectTarget={focusTarget}
              onApplyFix={applyIssueFix}
            />
          </div>

          <PropertiesInspector
            definition={definition}
            selectedNodeId={selectedNodeId}
            selectedEdgeId={selectedEdgeId}
            onUpdateComponent={updateComponent}
            onDeleteComponent={deleteComponent}
            onUpdateConnection={updateConnection}
            onDeleteConnection={deleteConnection}
            onUpdateRequirements={updateRequirements}
            onUpdateBlueprintMeta={updateBlueprintMeta}
            isLocked={isLocked}
          />
        </div>
      )}
    </div>
  );
}

export default function Blueprint() {
  return (
    <BlueprintProvider>
      <BlueprintStudioShell />
    </BlueprintProvider>
  );
}
