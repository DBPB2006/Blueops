import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Sparkles,
  Loader2,
  ArrowRight,
  AlertTriangle,
  CheckCircle2,
  Database,
  Sliders,
} from 'lucide-react';
import Navigation from '../components/layout/Navigation';
import Footer from '../components/layout/Footer';
import ProjectBar from '../components/layout/ProjectBar';
import CategoryExplorer from '../components/intelligence/CategoryExplorer';
import {
  getAuthToken,
  getCurrentProjectId,
  getLatestAnalysis,
  interpretRequirements,
  suggestStrategies,
  proposeBlueprint,
} from '../services/api';
import { REQUIREMENT_OPTIONS } from '../utils/blueprintMapper';

const DEFAULT_REQS = {
  availability: 'single_instance',
  budget: 'low',
  expectedUsers: 'low',
  security: 'standard',
};

const GOAL_LABELS = {
  availability: 'Uptime / Reliability',
  budget: 'Monthly Budget',
  expectedUsers: 'Expected Traffic',
  security: 'Security Level',
};

export default function Intelligence() {
  const navigate = useNavigate();
  const [projectId, setProjectId] = useState(() => getCurrentProjectId() || '');
  const [analysis, setAnalysis] = useState(null);
  const [loadingAnalysis, setLoadingAnalysis] = useState(false);

  const [description, setDescription] = useState('');
  const [requirements, setRequirements] = useState(DEFAULT_REQS);
  const [interpretation, setInterpretation] = useState(null);
  const [interpreting, setInterpreting] = useState(false);

  const [strategies, setStrategies] = useState([]);
  const [selectedStrategy, setSelectedStrategy] = useState('');
  const [loadingStrategies, setLoadingStrategies] = useState(false);

  const [dbChoices, setDbChoices] = useState({});
  const [proposing, setProposing] = useState(false);
  const [error, setError] = useState('');

  const loadAnalysisAndStrategies = useCallback(async (targetProjectId) => {
    if (!targetProjectId || !getAuthToken()) {
      setAnalysis(null);
      setStrategies([]);
      return;
    }

    setLoadingAnalysis(true);
    setError('');
    let latest = null;
    try {
      latest = await getLatestAnalysis(targetProjectId);
      setAnalysis(latest);
    } catch (err) {
      setAnalysis(null);
      if (err.status !== 404) {
        setError(err.message || 'Could not load latest static analysis');
      }
    } finally {
      setLoadingAnalysis(false);
    }

    setLoadingStrategies(true);
    try {
      const stratRes = await suggestStrategies(targetProjectId, {
        ...(latest?.id ? { analysisId: latest.id } : {}),
        requirements: DEFAULT_REQS,
      });
      setStrategies(stratRes?.strategies || []);
      setSelectedStrategy(stratRes?.recommendedStrategyId || stratRes?.strategies?.[0]?.id || '');

      const interpRes = await interpretRequirements(targetProjectId, {
        description: '',
        answers: {},
        ...(latest?.id ? { analysisId: latest.id } : {}),
      });
      setInterpretation(interpRes);
      if (interpRes?.requirements) {
        setRequirements(interpRes.requirements);
      }
      const initialDb = {};
      for (const q of interpRes?.databaseQuestions || []) {
        initialDb[q.kind] = q.recommended || 'provision_aws';
      }
      setDbChoices(initialDb);
    } catch (err) {
      setError((prev) => prev || err.message || 'Could not load strategy suggestions');
    } finally {
      setLoadingStrategies(false);
    }
  }, []);

  useEffect(() => {
    loadAnalysisAndStrategies(projectId);
  }, [projectId, loadAnalysisAndStrategies]);

  const refreshStrategiesForReqs = async (nextReqs) => {
    if (!projectId) return;
    setLoadingStrategies(true);
    try {
      const res = await suggestStrategies(projectId, {
        ...(analysis?.id ? { analysisId: analysis.id } : {}),
        requirements: nextReqs,
      });
      const list = res?.strategies || [];
      setStrategies(list);
      if (!list.some((s) => s.id === selectedStrategy)) {
        setSelectedStrategy(res?.recommendedStrategyId || list[0]?.id || '');
      }
    } catch (err) {
      setError(err.message || 'Could not refresh matching strategies');
    } finally {
      setLoadingStrategies(false);
    }
  };

  const handleInterpretDescription = async () => {
    if (!projectId) return setError('Select a project first.');
    setInterpreting(true);
    setError('');
    try {
      const res = await interpretRequirements(projectId, {
        description,
        answers: {},
        ...(analysis?.id ? { analysisId: analysis.id } : {}),
      });
      setInterpretation(res);
      if (res?.requirements) {
        setRequirements(res.requirements);
        await refreshStrategiesForReqs(res.requirements);
      }
    } catch (err) {
      setError(err.message || 'Failed to interpret requirements');
    } finally {
      setInterpreting(false);
    }
  };

  const handleRequirementChange = async (field, value) => {
    const nextReqs = { ...requirements, [field]: value };
    setRequirements(nextReqs);
    await refreshStrategiesForReqs(nextReqs);
  };

  const handleProposeBlueprint = async () => {
    if (!projectId) return setError('Please select a project first.');
    setProposing(true);
    setError('');

    const externalDatabases = Object.entries(dbChoices)
      .filter(([, choice]) => choice === 'external')
      .map(([kind]) => kind);

    try {
      await proposeBlueprint(projectId, {
        ...(analysis?.id ? { analysisId: analysis.id } : {}),
        requirements,
        ...(selectedStrategy ? { strategy: selectedStrategy } : {}),
        externalDatabases,
        saveAsDraft: true,
      });
      navigate('/blueprint');
    } catch (err) {
      setError(err.message || 'Failed to generate blueprint draft');
    } finally {
      setProposing(false);
    }
  };

  return (
    <div className="bg-enerblock-light text-enerblock-dark min-h-screen flex flex-col">
      <Navigation />
      <div className="pt-[88px]" />
      <ProjectBar
        activeTab="intelligence"
        onProjectChange={(nextId) => setProjectId(nextId)}
      />

      <main className="flex-1 px-6 lg:px-12 py-10 max-w-6xl w-full mx-auto space-y-10">
        <div className="space-y-2 border-b border-enerblock-dark/15 pb-6">
          <span className="mono text-xs uppercase tracking-widest text-enerblock-red font-bold">
            STEP 02 // GOALS & DEPLOYMENT SETUP
          </span>
          <h1 className="text-4xl md:text-5xl font-bold tracking-tight headline uppercase">
            Review & Choose Setup
          </h1>
          <p className="text-sm text-neutral-600 max-w-3xl">
            Check what we detected in your project, tell us your traffic and budget goals in plain language, and generate your visual deployment plan.
          </p>
        </div>

        {error && (
          <div className="p-4 bg-red-50 border border-red-300 text-red-800 mono text-xs font-bold">
            {error}
          </div>
        )}

        {/* Section 1: Static Analysis */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="headline text-2xl font-bold uppercase">1. What We Found</h2>
            <Link
              to="/submission"
              className="mono text-xs font-bold uppercase text-enerblock-red hover:underline"
            >
              Re-Scan Project -&gt;
            </Link>
          </div>

          {loadingAnalysis ? (
            <div className="bg-white border border-neutral-200 p-8 flex items-center gap-2 mono text-xs text-neutral-500">
              <Loader2 className="w-4 h-4 animate-spin text-enerblock-red" /> Loading latest scan...
            </div>
          ) : analysis ? (
            <CategoryExplorer analysis={analysis} />
          ) : (
            <div className="bg-white border border-enerblock-dark/20 p-6 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="font-bold text-sm">No codebase scan yet for this project.</div>
                <p className="text-xs text-neutral-600 mt-1">
                  Submit a Git URL or .zip archive in Step 1, or choose requirements & strategy below to scaffold from a baseline.
                </p>
              </div>
              <Link
                to="/submission"
                className="px-4 py-2 bg-enerblock-dark text-white mono text-xs font-bold uppercase hover:bg-enerblock-red transition-colors"
              >
                Go to Submission
              </Link>
            </div>
          )}
        </section>

        {/* Section 2: Plain-Language Requirements & DB Choices */}
        <section className="bg-white border border-enerblock-dark/20 p-6 space-y-6">
          <div>
            <span className="mono text-[10px] uppercase tracking-widest text-neutral-400">
              IN YOUR OWN WORDS
            </span>
            <h2 className="headline text-2xl font-bold uppercase">2. Your App Goals</h2>
          </div>

          <div className="flex flex-col md:flex-row gap-3">
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Keep costs low for a small launch, or stay online even if a server restarts"
              className="flex-1 border border-neutral-300 px-3.5 py-2.5 text-sm outline-none focus:border-enerblock-dark"
            />
            <button
              type="button"
              disabled={interpreting || !projectId}
              onClick={handleInterpretDescription}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-enerblock-dark text-white hover:bg-enerblock-red transition-colors mono text-xs font-bold uppercase cursor-pointer disabled:opacity-50"
            >
              {interpreting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              Auto-Fill Goals
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Object.entries(REQUIREMENT_OPTIONS).map(([key, options]) => (
              <div key={key}>
                <label className="block mono text-[10px] font-bold uppercase text-neutral-500 mb-1">
                  {GOAL_LABELS[key] || key}
                </label>
                <select
                  value={requirements[key]}
                  onChange={(e) => handleRequirementChange(key, e.target.value)}
                  className="w-full border border-neutral-300 bg-neutral-50 px-2.5 py-2 text-xs mono font-bold outline-none focus:border-enerblock-dark"
                >
                  {options.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          {interpretation?.tensions?.length > 0 && (
            <div className="space-y-2">
              {interpretation.tensions.map((t, idx) => (
                <div
                  key={t.code || idx}
                  className="p-3 bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <span>{t.message}</span>
                </div>
              ))}
            </div>
          )}

          {interpretation?.databaseQuestions?.length > 0 && (
            <div className="pt-4 border-t border-neutral-100 space-y-3">
              <div className="flex items-center gap-2 mono text-xs font-bold uppercase text-enerblock-dark">
                <Database className="w-4 h-4 text-enerblock-red" /> Database Hosting Choice
              </div>
              <div className="space-y-2.5">
                {interpretation.databaseQuestions.map((q) => (
                  <div
                    key={q.kind}
                    className="p-4 bg-neutral-50 border border-neutral-200 flex flex-col md:flex-row md:items-center justify-between gap-4"
                  >
                    <p className="text-xs text-neutral-700 flex-1">{q.question}</p>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setDbChoices((prev) => ({ ...prev, [q.kind]: 'provision_aws' }))}
                        className={`px-3 py-1.5 mono text-[11px] font-bold uppercase border cursor-pointer ${
                          (dbChoices[q.kind] || 'provision_aws') === 'provision_aws'
                            ? 'bg-enerblock-dark text-white border-enerblock-dark'
                            : 'bg-white text-neutral-700 border-neutral-300'
                        }`}
                      >
                        Create on AWS
                      </button>
                      <button
                        type="button"
                        onClick={() => setDbChoices((prev) => ({ ...prev, [q.kind]: 'external' }))}
                        className={`px-3 py-1.5 mono text-[11px] font-bold uppercase border cursor-pointer ${
                          dbChoices[q.kind] === 'external'
                            ? 'bg-enerblock-dark text-white border-enerblock-dark'
                            : 'bg-white text-neutral-700 border-neutral-300'
                        }`}
                      >
                        I Already Have One
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Section 3: Strategy Selection */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="headline text-2xl font-bold uppercase flex items-center gap-2">
                <Sliders className="w-5 h-5 text-enerblock-red" /> 3. Select Setup Style
              </h2>
              <p className="text-xs text-neutral-600">
                Options matched to your traffic, uptime, and budget goals.
              </p>
            </div>
            {loadingStrategies && <Loader2 className="w-4 h-4 animate-spin text-enerblock-red" />}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {strategies.map((strat) => {
              const selected = selectedStrategy === strat.id;
              return (
                <button
                  key={strat.id}
                  type="button"
                  onClick={() => setSelectedStrategy(strat.id)}
                  className={`text-left p-5 border transition-all cursor-pointer ${
                    selected
                      ? 'bg-enerblock-dark text-white border-enerblock-dark shadow-lg'
                      : 'bg-white text-enerblock-dark border-neutral-300 hover:border-enerblock-dark'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="headline text-xl font-bold uppercase">{strat.label || strat.id}</span>
                    <div className="flex items-center gap-1.5">
                      {strat.recommended && (
                        <span className="px-2 py-0.5 bg-enerblock-red text-white mono text-[9px] font-bold uppercase">
                          Recommended
                        </span>
                      )}
                      {selected && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                    </div>
                  </div>
                  <p className={`text-xs leading-relaxed mb-3 ${selected ? 'text-neutral-300' : 'text-neutral-600'}`}>
                    {strat.description}
                  </p>
                  <div className={`mono text-[10px] ${selected ? 'text-neutral-400' : 'text-neutral-500'}`}>
                    Instances: {strat.replicaBounds?.min}–{strat.replicaBounds?.max} •{' '}
                    {strat.requiresLoadBalancer ? 'Shared Web Address (Load Balanced)' : 'Direct Server Address'}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Bottom Propose Action */}
        <div className="flex justify-end pt-2">
          <button
            type="button"
            disabled={proposing || !projectId}
            onClick={handleProposeBlueprint}
            className="inline-flex items-center gap-2 bg-enerblock-red text-white px-7 py-4 mono text-xs font-bold uppercase tracking-wider hover:bg-enerblock-dark transition-colors disabled:opacity-50 cursor-pointer"
          >
            {proposing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Designing Draft Blueprint...
              </>
            ) : (
              <>
                Create Visual Plan <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </div>
      </main>

      <Footer />
    </div>
  );
}
