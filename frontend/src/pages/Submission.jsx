import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  GitBranch,
  UploadCloud,
  FileArchive,
  ShieldCheck,
  Loader2,
  ArrowRight,
  AlertCircle,
} from 'lucide-react';
import Navigation from '../components/layout/Navigation';
import Footer from '../components/layout/Footer';
import ProjectBar from '../components/layout/ProjectBar';
import {
  getAuthToken,
  getCurrentProjectId,
  analyzeRepoUrl,
  analyzeZipArchive,
} from '../services/api';

export default function Submission() {
  const navigate = useNavigate();
  const [projectId, setProjectId] = useState(() => getCurrentProjectId() || '');
  const [mode, setMode] = useState('git');
  const [repoUrl, setRepoUrl] = useState('');
  const [branch, setBranch] = useState('');
  const [zipFile, setZipFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [token, setToken] = useState(() => getAuthToken());

  useEffect(() => {
    const syncAuth = () => {
      setToken(getAuthToken());
      setProjectId(getCurrentProjectId() || '');
    };
    window.addEventListener('blueops-auth-changed', syncAuth);
    return () => window.removeEventListener('blueops-auth-changed', syncAuth);
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!token) {
      return setError('Please login or create an account first.');
    }
    if (!projectId) {
      return setError('Please select or create a project in the Project bar above.');
    }

    setLoading(true);
    try {
      if (mode === 'git') {
        if (!repoUrl.trim()) {
          setLoading(false);
          return setError('Enter a valid https:// or http:// Git repository URL.');
        }
        await analyzeRepoUrl(projectId, {
          repoUrl: repoUrl.trim(),
          branch: branch.trim() || undefined,
        });
      } else {
        if (!zipFile) {
          setLoading(false);
          return setError('Choose a .zip archive of your codebase to analyze.');
        }
        await analyzeZipArchive(projectId, zipFile);
      }

      navigate('/intelligence');
    } catch (err) {
      setError(err.message || 'Static analysis failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-enerblock-light text-enerblock-dark min-h-screen flex flex-col">
      <Navigation />
      <div className="pt-[88px]" />
      <ProjectBar activeTab="submission" onProjectChange={(id) => setProjectId(id)} />

      <main className="flex-1 px-6 lg:px-12 py-12 max-w-5xl w-full mx-auto space-y-8">
        <div className="space-y-2 border-b border-enerblock-dark/15 pb-6">
          <span className="mono text-xs uppercase tracking-widest text-enerblock-red font-bold">
            STEP 01 // CONNECT YOUR CODE
          </span>
          <h1 className="text-4xl md:text-6xl font-bold tracking-tight headline uppercase">
            Analyze Your Project
          </h1>
          <p className="text-neutral-600 max-w-2xl text-sm md:text-base">
            Link a public Git repository or upload a .zip of your app. BlueOps inspects your project structure safely without running your code or reading your secrets.
          </p>
        </div>

        {!token && (
          <div className="p-5 bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-4">
            <div className="text-xs text-amber-950">
              <strong className="mono uppercase block mb-0.5">Authentication Required</strong>
              <span>Sign in (or create an account) so your scan and project are saved to your workspace.</span>
            </div>
            <div className="flex items-center gap-2">
              <Link
                to="/login"
                className="px-4 py-2 bg-enerblock-dark text-white mono text-xs font-bold uppercase hover:bg-enerblock-red transition-colors"
              >
                Login
              </Link>
              <Link
                to="/signup"
                className="px-4 py-2 border border-enerblock-dark bg-white text-enerblock-dark mono text-xs font-bold uppercase hover:bg-enerblock-dark hover:text-white transition-colors"
              >
                Sign Up
              </Link>
            </div>
          </div>
        )}

        {/* Mode Switcher */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <button
            type="button"
            onClick={() => {
              setMode('git');
              setError('');
            }}
            className={`p-5 border text-left transition-all cursor-pointer ${
              mode === 'git'
                ? 'bg-enerblock-dark text-white border-enerblock-dark shadow-md'
                : 'bg-white text-enerblock-dark border-neutral-300 hover:border-enerblock-dark'
            }`}
          >
            <div className="flex items-center gap-3 mb-2">
              <GitBranch className={`w-5 h-5 ${mode === 'git' ? 'text-enerblock-red' : ''}`} />
              <span className="headline text-xl font-bold uppercase">Remote Git URL</span>
            </div>
            <p className={`text-xs ${mode === 'git' ? 'text-neutral-300' : 'text-neutral-600'}`}>
              Paste a public GitHub or Git repository link.
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setMode('zip');
              setError('');
            }}
            className={`p-5 border text-left transition-all cursor-pointer ${
              mode === 'zip'
                ? 'bg-enerblock-dark text-white border-enerblock-dark shadow-md'
                : 'bg-white text-enerblock-dark border-neutral-300 hover:border-enerblock-dark'
            }`}
          >
            <div className="flex items-center gap-3 mb-2">
              <UploadCloud className={`w-5 h-5 ${mode === 'zip' ? 'text-enerblock-red' : ''}`} />
              <span className="headline text-xl font-bold uppercase">Upload .ZIP Archive</span>
            </div>
            <p className={`text-xs ${mode === 'zip' ? 'text-neutral-300' : 'text-neutral-600'}`}>
              Upload a local project archive (up to 100 MB, excludes node_modules automatically).
            </p>
          </button>
        </div>

        {/* Form Card */}
        <form onSubmit={handleSubmit} className="bg-white border border-enerblock-dark/20 p-6 md:p-8 space-y-6">
          {error && (
            <div className="flex items-start gap-2.5 p-3.5 bg-red-50 border border-red-300 text-red-800 text-xs mono">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {mode === 'git' ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2">
                <label className="block mono text-[11px] font-bold uppercase tracking-wider text-neutral-500 mb-2">
                  Repository URL (HTTPS)
                </label>
                <input
                  type="url"
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                  placeholder="https://github.com/your-name/your-app"
                  className="w-full border border-neutral-300 px-3.5 py-2.5 text-sm mono outline-none focus:border-enerblock-dark"
                />
              </div>
              <div>
                <label className="block mono text-[11px] font-bold uppercase tracking-wider text-neutral-500 mb-2">
                  Branch (Optional)
                </label>
                <input
                  type="text"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder="Default branch (e.g. main)"
                  className="w-full border border-neutral-300 px-3.5 py-2.5 text-sm mono outline-none focus:border-enerblock-dark"
                />
              </div>
            </div>
          ) : (
            <div className="border-2 border-dashed border-neutral-300 p-8 text-center bg-neutral-50/70 space-y-3">
              <FileArchive className="w-10 h-10 text-enerblock-red mx-auto" />
              <div>
                <label className="inline-block bg-enerblock-dark text-white px-5 py-2.5 mono text-xs font-bold uppercase tracking-wider cursor-pointer hover:bg-enerblock-red transition-colors">
                  Select .ZIP File
                  <input
                    type="file"
                    accept=".zip,application/zip"
                    onChange={(e) => setZipFile(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                </label>
              </div>
              {zipFile ? (
                <div className="mono text-xs font-bold text-enerblock-dark">
                  Selected: {zipFile.name} ({(zipFile.size / 1024 / 1024).toFixed(2)} MB)
                </div>
              ) : (
                <p className="text-xs text-neutral-500 mono">
                  Tip: Zip your repo folder (excluding .git and node_modules). Max size 100 MB.
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-neutral-100">
            <div className="flex items-center gap-2 text-xs text-neutral-600">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Read-only scan — your files are never executed and are removed right after scanning.</span>
            </div>

            <div className="flex items-center gap-3">
              <Link
                to="/blueprint"
                className="px-4 py-2.5 border border-neutral-300 mono text-xs font-bold uppercase text-neutral-700 hover:border-enerblock-dark hover:text-enerblock-dark"
              >
                Design Manually
              </Link>
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center gap-2 bg-enerblock-red text-white px-6 py-3 mono text-xs font-bold uppercase tracking-wider hover:bg-enerblock-dark transition-colors disabled:opacity-50 cursor-pointer"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" /> Scanning Project...
                  </>
                ) : (
                  <>
                    Analyze Project <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </main>

      <Footer />
    </div>
  );
}
