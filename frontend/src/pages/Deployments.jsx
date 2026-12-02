import { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  Rocket,
  Terminal,
  Copy,
  Check,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Loader2,
  Trash2,
  RefreshCw,
  Download,
  ExternalLink,
  Globe,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import Navigation from '../components/layout/Navigation';
import Footer from '../components/layout/Footer';
import ProjectBar from '../components/layout/ProjectBar';
import {
  getAuthToken,
  getCurrentProjectId,
  getApiOrigin,
  getRunnerDownloadUrl,
  listBlueprints,
  listDeployments,
  getDeploymentJob,
  createDeploymentJob,
  issueRunnerToken,
  confirmDeploymentJob,
  cancelDeploymentJob,
  getDeploymentWsUrl,
} from '../services/api';

const STATUS_BADGES = {
  pending: 'bg-neutral-200 text-neutral-800 border-neutral-300',
  claimed: 'bg-sky-100 text-sky-800 border-sky-300',
  running: 'bg-indigo-100 text-indigo-800 border-indigo-300',
  awaiting_confirmation: 'bg-amber-100 text-amber-900 border-amber-400',
  succeeded: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  failed: 'bg-red-100 text-red-800 border-red-300',
  cancelled: 'bg-neutral-200 text-neutral-600 border-neutral-300',
};

const STATUS_LABELS = {
  pending: 'Ready to Run',
  claimed: 'Preparing',
  running: 'Deploying',
  awaiting_confirmation: 'Needs Approval',
  succeeded: 'Live',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

const TARGET_LABELS = {
  'terraform-aws': 'AWS Cloud',
  docker: 'Local Computer (Docker)',
};

function isDestroyJob(job) {
  const steps = job?.manifest?.steps;
  if (!Array.isArray(steps)) return false;
  return steps.some(
    (s) => s.action === 'terraform_destroy' || s.action === 'docker_compose_down'
  );
}

function getStatusLabel(job) {
  if (job?.status === 'succeeded' && isDestroyJob(job)) {
    return 'Removed';
  }
  return STATUS_LABELS[job?.status] || job?.status || 'Unknown';
}

export default function Deployments() {
  const [projectId, setProjectId] = useState(() => getCurrentProjectId() || '');
  const [approvedVersions, setApprovedVersions] = useState([]);
  const [selectedVersion, setSelectedVersion] = useState('');
  const [target, setTarget] = useState('terraform-aws');
  const [mode, setMode] = useState('deploy');

  const [jobs, setJobs] = useState([]);
  const [selectedJobId, setSelectedJobId] = useState('');
  const [activeJob, setActiveJob] = useState(null);
  const [runnerAuth, setRunnerAuth] = useState(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [showPlanDetails, setShowPlanDetails] = useState(false);
  const [showLogs, setShowLogs] = useState(true);

  const [wsConnected, setWsConnected] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState('');
  const logEndRef = useRef(null);

  const loadData = useCallback(async (targetProjectId) => {
    if (!targetProjectId || !getAuthToken()) {
      setApprovedVersions([]);
      setJobs([]);
      setActiveJob(null);
      return;
    }

    setLoading(true);
    setError('');
    try {
      const [bpRows, jobRows] = await Promise.all([
        listBlueprints(targetProjectId),
        listDeployments(targetProjectId),
      ]);

      const deployable = (Array.isArray(bpRows) ? bpRows : []).filter(
        (b) => b.status === 'approved' || b.status === 'deployed'
      );
      setApprovedVersions(deployable);
      setSelectedVersion((prev) =>
        deployable.some((b) => String(b.version) === String(prev))
          ? prev
          : String(deployable[0]?.version || '')
      );

      const jobList = Array.isArray(jobRows) ? jobRows : [];
      setJobs(jobList);
      setSelectedJobId((prev) =>
        jobList.some((j) => j.id === prev) ? prev : jobList[0]?.id || ''
      );
    } catch (err) {
      setError(err.message || 'Failed to load deployments');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadData(projectId);
    }, 0);
    return () => clearTimeout(timer);
  }, [projectId, loadData]);

  // Fetch active job details + subscribe via WebSocket for live logs/status
  useEffect(() => {
    if (!projectId || !selectedJobId || !getAuthToken()) {
      return undefined;
    }

    let cancelled = false;
    let ws = null;

    (async () => {
      try {
        const detail = await getDeploymentJob(projectId, selectedJobId);
        if (!cancelled) {
          setActiveJob(detail);
          setShowLogs(detail?.status !== 'succeeded');
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Failed to load job details');
      }

      try {
        const wsUrl = getDeploymentWsUrl(selectedJobId);
        ws = new WebSocket(wsUrl);
        ws.onopen = () => {
          if (!cancelled) setWsConnected(true);
        };
        ws.onclose = () => {
          if (!cancelled) setWsConnected(false);
        };
        ws.onmessage = (event) => {
          if (cancelled) return;
          try {
            const msg = JSON.parse(event.data);
            if (msg.type === 'snapshot') {
              setActiveJob((prev) => ({
                ...(prev || {}),
                id: msg.jobId || selectedJobId,
                status: msg.status ?? prev?.status,
                currentStep: msg.currentStep ?? prev?.currentStep,
                failedStep: msg.failedStep ?? prev?.failedStep,
                errorMessage: msg.errorMessage ?? prev?.errorMessage,
                planSummary: msg.planSummary ?? prev?.planSummary,
                outputs: msg.outputs ?? msg.planSummary?.outputs ?? prev?.outputs,
                logs: msg.logs ?? prev?.logs ?? '',
              }));
            } else if (msg.type === 'log') {
              setActiveJob((prev) =>
                prev
                  ? {
                      ...prev,
                      logs: `${prev.logs || ''}${msg.chunk || ''}`,
                    }
                  : prev
              );
            } else if (msg.type === 'status') {
              if (msg.status === 'succeeded') {
                setShowLogs(false);
              }
              setActiveJob((prev) =>
                prev
                  ? {
                      ...prev,
                      status: msg.status ?? prev.status,
                      currentStep: msg.currentStep ?? prev.currentStep,
                      failedStep: msg.failedStep ?? prev.failedStep,
                      errorMessage: msg.errorMessage ?? prev.errorMessage,
                      planSummary: msg.planSummary ?? prev.planSummary,
                      outputs: msg.outputs ?? msg.planSummary?.outputs ?? prev.outputs,
                      durationMs: msg.durationMs ?? prev.durationMs,
                    }
                  : prev
              );
              setJobs((prevList) =>
                prevList.map((j) =>
                  j.id === selectedJobId
                    ? {
                        ...j,
                        status: msg.status ?? j.status,
                        currentStep: msg.currentStep ?? j.currentStep,
                        durationMs: msg.durationMs ?? j.durationMs,
                        outputs: msg.outputs ?? msg.planSummary?.outputs ?? j.outputs,
                      }
                    : j
                )
              );
            }
          } catch {
            // Ignore malformed frame
          }
        };
      } catch {
        setWsConnected(false);
      }
    })();

    return () => {
      cancelled = true;
      setWsConnected(false);
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        ws.close();
      }
    };
  }, [projectId, selectedJobId]);

  const currentJob =
    selectedJobId && activeJob?.id === selectedJobId ? activeJob : null;
  const liveOutputs = currentJob?.outputs || currentJob?.planSummary?.outputs || null;
  const currentIsDestroy = isDestroyJob(currentJob);

  useEffect(() => {
    if (showLogs) {
      logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeJob?.logs, showLogs]);

  const handleLaunchJob = async () => {
    if (!projectId || !selectedVersion) return;
    setBusyAction(true);
    setError('');
    setRunnerAuth(null);
    setShowPlanDetails(false);
    try {
      const created = await createDeploymentJob(projectId, Number(selectedVersion), {
        target,
        mode,
      });
      await loadData(projectId);
      setSelectedJobId(created.id);
      const tokenRes = await issueRunnerToken(projectId, created.id);
      setRunnerAuth(tokenRes);
    } catch (err) {
      setError(err.message || 'Could not start deployment');
    } finally {
      setBusyAction(false);
    }
  };

  const handleIssueToken = async () => {
    if (!projectId || !selectedJobId) return;
    setBusyAction(true);
    setError('');
    try {
      const tokenRes = await issueRunnerToken(projectId, selectedJobId);
      setRunnerAuth(tokenRes);
    } catch (err) {
      setError(err.message || 'Could not generate runner command');
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirm = async () => {
    if (!projectId || !selectedJobId) return;
    setBusyAction(true);
    setError('');
    try {
      const updated = await confirmDeploymentJob(projectId, selectedJobId);
      setActiveJob(updated);
      setShowLogs(true);
      await loadData(projectId);
    } catch (err) {
      setError(err.message || 'Failed to confirm deployment');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCancel = async () => {
    if (!projectId || !selectedJobId) return;
    setBusyAction(true);
    setError('');
    try {
      const updated = await cancelDeploymentJob(projectId, selectedJobId, 'Cancelled by user');
      setActiveJob(updated);
      await loadData(projectId);
    } catch (err) {
      setError(err.message || 'Failed to cancel');
    } finally {
      setBusyAction(false);
    }
  };

  const runnerCommand =
    runnerAuth && selectedJobId
      ? `node blueops-runner/blueops-runner.cjs run --job ${selectedJobId} --token ${runnerAuth.token} --api ${getApiOrigin()}`
      : '';

  const copyCommand = async () => {
    if (!runnerCommand) return;
    try {
      await navigator.clipboard.writeText(runnerCommand);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const copyUrl = async (url) => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="bg-enerblock-light text-enerblock-dark min-h-screen flex flex-col">
      <Navigation />
      <div className="pt-[88px]" />
      <ProjectBar activeTab="deployments" onProjectChange={(id) => setProjectId(id)} />

      <main className="flex-1 px-6 lg:px-12 py-10 max-w-7xl w-full mx-auto space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-enerblock-dark/15 pb-6">
          <div>
            <span className="mono text-xs uppercase tracking-widest text-enerblock-red font-bold">
              STEP 04 // LAUNCH & MONITOR
            </span>
            <h1 className="text-4xl md:text-5xl font-bold tracking-tight headline uppercase">
              Launch Your App
            </h1>
            <p className="text-sm text-neutral-600 mt-1 max-w-2xl">
              Deploy your approved plan to AWS or preview it on your computer. Your cloud credentials stay on your machine, and once finished your live link appears right here.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={getRunnerDownloadUrl()}
              download="blueops-runner-cli.zip"
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-enerblock-dark text-white hover:bg-enerblock-red transition-colors mono text-xs font-bold uppercase"
            >
              <Download className="w-3.5 h-3.5" /> Download Runner (.zip)
            </a>
            <button
              type="button"
              onClick={() => loadData(projectId)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-enerblock-dark/20 mono text-xs font-bold uppercase hover:border-enerblock-dark cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>

        {error && (
          <div className="p-3.5 bg-red-50 border border-red-300 text-red-800 mono text-xs font-bold">
            {error}
          </div>
        )}

        {/* Create New Job Card */}
        <section className="bg-white border border-enerblock-dark/20 p-6">
          <h2 className="headline text-xl font-bold uppercase mb-4 flex items-center gap-2">
            <Rocket className="w-5 h-5 text-enerblock-red" /> Start a Deployment
          </h2>

          {approvedVersions.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-4 p-4 bg-neutral-50 border border-neutral-200">
              <p className="text-xs text-neutral-600">
                No approved plan yet. Finish and approve your visual plan in Step 3 first.
              </p>
              <Link
                to="/blueprint"
                className="px-4 py-2 bg-enerblock-dark text-white mono text-xs font-bold uppercase hover:bg-enerblock-red"
              >
                Open Visual Plan
              </Link>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
              <div>
                <label className="block mono text-[10px] font-bold uppercase text-neutral-500 mb-1">
                  Plan Version
                </label>
                <select
                  value={selectedVersion}
                  onChange={(e) => setSelectedVersion(e.target.value)}
                  className="w-full border border-neutral-300 bg-neutral-50 px-3 py-2 text-xs mono font-bold"
                >
                  {approvedVersions.map((b) => (
                    <option key={b.id} value={b.version}>
                      v{b.version} ({b.status})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block mono text-[10px] font-bold uppercase text-neutral-500 mb-1">
                  Where to Run
                </label>
                <select
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  className="w-full border border-neutral-300 bg-neutral-50 px-3 py-2 text-xs mono font-bold"
                >
                  <option value="terraform-aws">AWS Cloud</option>
                  <option value="docker">Local Computer (Docker)</option>
                </select>
              </div>

              <div>
                <label className="block mono text-[10px] font-bold uppercase text-neutral-500 mb-1">
                  Action
                </label>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value)}
                  className="w-full border border-neutral-300 bg-neutral-50 px-3 py-2 text-xs mono font-bold"
                >
                  <option value="deploy">Launch / Update Site</option>
                  <option value="destroy">Tear Down / Delete</option>
                </select>
              </div>

              <button
                type="button"
                disabled={busyAction || !selectedVersion}
                onClick={handleLaunchJob}
                className={`w-full py-2.5 px-4 mono text-xs font-bold uppercase text-white transition-colors cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-2 ${
                  mode === 'destroy' ? 'bg-red-700 hover:bg-red-800' : 'bg-enerblock-red hover:bg-enerblock-dark'
                }`}
              >
                {busyAction ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : mode === 'destroy' ? (
                  <Trash2 className="w-4 h-4" />
                ) : (
                  <Rocket className="w-4 h-4" />
                )}
                {mode === 'destroy' ? 'Start Removal' : 'Start Deployment'}
              </button>
            </div>
          )}
        </section>

        {/* Jobs History + Status Panel */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Job List */}
          <div className="lg:col-span-4 bg-white border border-enerblock-dark/20">
            <div className="px-4 py-3 border-b border-enerblock-dark/10 mono text-xs font-bold uppercase text-neutral-600">
              Recent Launches ({jobs.length})
            </div>
            {jobs.length === 0 ? (
              <div className="p-6 text-xs text-neutral-500">
                No deployments yet. Click "Start Deployment" above to launch your app.
              </div>
            ) : (
              <div className="divide-y divide-neutral-100 max-h-[560px] overflow-y-auto">
                {jobs.map((job) => {
                  const selected = job.id === selectedJobId;
                  const versionNum =
                    typeof job.blueprintVersion === 'object'
                      ? (job.blueprintVersion?.version ?? job.manifest?.version ?? '?')
                      : (job.blueprintVersion ?? job.manifest?.version ?? '?');
                  return (
                    <button
                      key={job.id}
                      type="button"
                      onClick={() => {
                        setSelectedJobId(job.id);
                        setRunnerAuth(null);
                        setShowPlanDetails(false);
                      }}
                      className={`w-full text-left p-4 transition-colors cursor-pointer ${
                        selected ? 'bg-neutral-900 text-white' : 'hover:bg-neutral-50 text-enerblock-dark'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="mono text-[11px] font-bold">
                          v{versionNum} • {TARGET_LABELS[job.target] || job.target}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 mono text-[9px] font-bold uppercase border ${
                            STATUS_BADGES[job.status] || STATUS_BADGES.pending
                          }`}
                        >
                          {getStatusLabel(job)}
                        </span>
                      </div>
                      {job.outputs?.primaryUrl && !isDestroyJob(job) && (
                        <div
                          className={`mono text-[10px] truncate mb-0.5 ${
                            selected ? 'text-emerald-300' : 'text-emerald-700'
                          }`}
                        >
                          {job.outputs.primaryUrl}
                        </div>
                      )}
                      <div
                        className={`mono text-[10px] mt-1 flex justify-between ${
                          selected ? 'text-neutral-300' : 'text-neutral-500'
                        }`}
                      >
                        <span>
                          {job.createdAt ? new Date(job.createdAt).toLocaleString() : 'Just now'}
                        </span>
                        {typeof job.durationMs === 'number' && (
                          <span>{(job.durationMs / 1000).toFixed(1)}s</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Active Deployment Details */}
          <div className="lg:col-span-8 bg-white border border-enerblock-dark/20 flex flex-col">
            {!currentJob ? (
              <div className="flex-1 flex items-center justify-center p-12 text-sm text-neutral-500">
                Select a deployment on the left to view its progress and website link.
              </div>
            ) : (
              <>
                <div className="p-5 border-b border-enerblock-dark/15 flex flex-wrap items-center justify-between gap-4 bg-neutral-50">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <span className="headline text-lg font-bold uppercase text-enerblock-dark">
                        {TARGET_LABELS[currentJob.target] || currentJob.target}
                      </span>
                      <span
                        className={`px-2 py-0.5 mono text-[10px] font-bold uppercase border ${
                          STATUS_BADGES[currentJob.status] || STATUS_BADGES.pending
                        }`}
                      >
                        {getStatusLabel(currentJob)}
                      </span>
                    </div>
                    <div className="text-xs text-neutral-500 mt-1">
                      {currentJob.currentStep
                        ? `Current step: ${currentJob.currentStep}`
                        : currentJob.status === 'succeeded'
                          ? currentIsDestroy
                            ? 'Cloud resources removed cleanly.'
                            : 'Deployment completed successfully.'
                          : currentJob.status === 'pending'
                            ? 'Run the command below on your computer to begin.'
                            : 'Waiting for update'}
                      {typeof currentJob.durationMs === 'number'
                        ? ` • ${(currentJob.durationMs / 1000).toFixed(1)}s`
                        : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 mono text-[10px] font-bold uppercase border ${
                        wsConnected
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                          : 'bg-neutral-100 text-neutral-500 border-neutral-200'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          wsConnected ? 'bg-emerald-500 animate-pulse' : 'bg-neutral-400'
                        }`}
                      />
                      {wsConnected ? 'Live' : 'Saved'}
                    </span>

                    {currentJob.status === 'pending' && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={handleIssueToken}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-enerblock-dark text-white hover:bg-enerblock-red mono text-[11px] font-bold uppercase cursor-pointer"
                      >
                        <Terminal className="w-3.5 h-3.5" /> Show Run Command
                      </button>
                    )}

                    {(currentJob.status === 'pending' ||
                      currentJob.status === 'claimed' ||
                      currentJob.status === 'running' ||
                      currentJob.status === 'awaiting_confirmation') && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={handleCancel}
                        className="inline-flex items-center gap-1 px-3 py-1.5 border border-red-300 text-red-700 hover:bg-red-600 hover:text-white mono text-[11px] font-bold uppercase cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Cancel
                      </button>
                    )}
                  </div>
                </div>

                {/* Live Website Access Card */}
                {currentJob.status === 'succeeded' && !currentIsDestroy && (
                  <div className="p-6 bg-emerald-50 border-b border-emerald-200 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="flex items-start gap-3">
                        <div className="p-2.5 bg-emerald-600 text-white shrink-0">
                          <Globe className="w-5 h-5" />
                        </div>
                        <div>
                          <span className="mono text-[10px] font-bold uppercase tracking-widest text-emerald-800">
                            Deployment Ready
                          </span>
                          <h3 className="headline text-2xl font-bold uppercase text-emerald-950">
                            {liveOutputs?.primaryUrl
                              ? 'Access Your Website'
                              : 'Your App Is Deployed'}
                          </h3>
                          {liveOutputs?.note && (
                            <p className="text-xs text-emerald-900 mt-1 max-w-xl">
                              {liveOutputs.note}
                            </p>
                          )}
                        </div>
                      </div>

                      {liveOutputs?.primaryUrl && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => copyUrl(liveOutputs.primaryUrl)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-emerald-300 text-emerald-900 hover:border-emerald-700 mono text-xs font-bold uppercase cursor-pointer"
                          >
                            {copiedUrl ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-600" /> Copied
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" /> Copy Link
                              </>
                            )}
                          </button>
                          <a
                            href={liveOutputs.primaryUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 text-white hover:bg-emerald-800 mono text-xs font-bold uppercase"
                          >
                            Open Site <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      )}
                    </div>

                    {liveOutputs?.primaryUrl && (
                      <div className="bg-white border border-emerald-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                        <a
                          href={liveOutputs.primaryUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mono text-sm font-bold text-emerald-800 hover:underline break-all"
                        >
                          {liveOutputs.primaryUrl}
                        </a>
                        {liveOutputs.publicIp && (
                          <span className="mono text-[11px] px-2 py-0.5 bg-emerald-100 text-emerald-900 font-bold">
                            Public IP: {liveOutputs.publicIp}
                          </span>
                        )}
                      </div>
                    )}

                    {Array.isArray(liveOutputs?.endpoints) && liveOutputs.endpoints.length > 1 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        {liveOutputs.endpoints.slice(1).map((ep) => (
                          <a
                            key={`${ep.id}:${ep.url}`}
                            href={ep.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center justify-between gap-2 bg-white border border-emerald-200 px-3 py-2 text-xs hover:border-emerald-500"
                          >
                            <span className="font-bold text-emerald-950">{ep.label || ep.id}</span>
                            <span className="mono text-emerald-700 truncate">{ep.url}</span>
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Error Message */}
                {currentJob.errorMessage && (
                  <div className="px-5 py-3 bg-red-50 border-b border-red-200 text-xs text-red-800 mono">
                    {currentJob.errorMessage}
                  </div>
                )}

                {/* Local Runner Command Box */}
                {runnerCommand && currentJob.status === 'pending' && (
                  <div className="p-5 bg-neutral-900 text-white border-b border-white/10 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="mono text-[10px] uppercase tracking-widest text-enerblock-red font-bold">
                        Run This Command in Your Project Folder
                      </span>
                      <button
                        type="button"
                        onClick={copyCommand}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-white/10 hover:bg-white/20 mono text-[10px] font-bold uppercase cursor-pointer"
                      >
                        {copiedCmd ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-400" /> Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" /> Copy Command
                          </>
                        )}
                      </button>
                    </div>
                    <pre className="p-3 bg-black/50 border border-white/10 mono text-xs overflow-x-auto text-emerald-300">
                      <code>{runnerCommand}</code>
                    </pre>
                    <p className="text-[11px] text-neutral-400">
                      This runs safely on your machine using your own AWS/Docker login. Your credentials never leave your computer.
                    </p>
                  </div>
                )}

                {/* Plan Confirmation Gate */}
                {currentJob.status === 'awaiting_confirmation' && (
                  <div className="p-5 bg-amber-50 border-b border-amber-300 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-amber-950">
                        <AlertTriangle className="w-5 h-5 text-amber-700" />
                        <div>
                          <h3 className="headline text-xl font-bold uppercase">
                            Ready to {currentIsDestroy ? 'Remove Resources' : 'Launch'}
                          </h3>
                          <p className="text-xs text-amber-900">
                            Review the summary below and confirm to apply these changes to your account.
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={handleConfirm}
                        className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 text-white hover:bg-emerald-800 mono text-xs font-bold uppercase cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" /> Confirm & Launch
                      </button>
                    </div>

                    {currentJob.planSummary && (() => {
                      const ps = currentJob.planSummary;
                      const createList = Array.isArray(ps.create) ? ps.create : [];
                      const updateList = Array.isArray(ps.update) ? ps.update : [];
                      const destroyList = Array.isArray(ps.destroy) ? ps.destroy : [];
                      const changes = Array.isArray(ps.changes)
                        ? ps.changes
                        : [...createList, ...updateList, ...destroyList];
                      const createCount = ps.toCreate ?? createList.length;
                      const updateCount = ps.toUpdate ?? updateList.length;
                      const destroyCount = ps.toDestroy ?? destroyList.length;

                      return (
                        <div className="bg-white border border-amber-200 p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap gap-4 mono text-xs font-bold">
                              <span className="text-emerald-700">+ {createCount} to create</span>
                              <span className="text-amber-700">~ {updateCount} to update</span>
                              <span className="text-red-700">- {destroyCount} to remove</span>
                            </div>

                            {changes.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setShowPlanDetails((v) => !v)}
                                className="inline-flex items-center gap-1 mono text-[11px] font-bold text-neutral-600 hover:text-enerblock-dark cursor-pointer"
                              >
                                {showPlanDetails ? (
                                  <>
                                    Hide technical list <ChevronUp className="w-3.5 h-3.5" />
                                  </>
                                ) : (
                                  <>
                                    View technical list ({changes.length}) <ChevronDown className="w-3.5 h-3.5" />
                                  </>
                                )}
                              </button>
                            )}
                          </div>

                          {ps.hasDestructiveChanges && (
                            <div className="p-2 bg-red-50 border border-red-200 text-[11px] mono font-bold text-red-800">
                              Warning: This action will delete or replace existing cloud resources.
                            </div>
                          )}

                          {showPlanDetails && changes.length > 0 && (
                            <div className="max-h-40 overflow-y-auto divide-y divide-neutral-100 mono text-[11px] border-t border-neutral-100 pt-2">
                              {changes.map((ch, idx) => (
                                <div key={idx} className="py-1.5 flex items-center justify-between gap-2">
                                  <span className="text-enerblock-dark font-bold truncate">
                                    {String(ch.address || ch.name || 'resource')}
                                  </span>
                                  <span className="uppercase px-1.5 py-0.5 bg-neutral-100 text-neutral-700 shrink-0">
                                    {Array.isArray(ch.actions)
                                      ? ch.actions.join(', ')
                                      : String(ch.action || 'change')}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* Collapsible Technical Logs */}
                <div className="border-t border-neutral-200">
                  <button
                    type="button"
                    onClick={() => setShowLogs((v) => !v)}
                    className="w-full px-5 py-3 bg-neutral-50 hover:bg-neutral-100 flex items-center justify-between text-xs mono font-bold uppercase text-neutral-600 cursor-pointer"
                  >
                    <span>Execution Logs</span>
                    <span className="inline-flex items-center gap-1">
                      {showLogs ? (
                        <>
                          Hide <ChevronUp className="w-3.5 h-3.5" />
                        </>
                      ) : (
                        <>
                          Show <ChevronDown className="w-3.5 h-3.5" />
                        </>
                      )}
                    </span>
                  </button>

                  {showLogs && (
                    <div className="bg-[#121212] text-neutral-200 p-4 overflow-y-auto max-h-[340px] min-h-[220px] mono text-xs leading-relaxed">
                      {currentJob.logs ? (
                        <pre className="whitespace-pre-wrap break-words">{currentJob.logs}</pre>
                      ) : (
                        <div className="text-neutral-500">
                          Waiting for logs... Run the command above in your project folder to start.
                        </div>
                      )}
                      <div ref={logEndRef} />
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
