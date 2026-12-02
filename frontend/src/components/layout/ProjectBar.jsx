import { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import { FolderGit2, Plus, LogIn } from 'lucide-react';
import {
  getAuthToken,
  getProjects,
  createProject,
  getCurrentProjectId,
  setCurrentProjectId,
} from '../../services/api';

export default function ProjectBar({ onProjectChange, activeTab }) {
  const [token, setToken] = useState(() => getAuthToken());
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState(() => getCurrentProjectId() || '');
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState('');

  const onProjectChangeRef = useRef(onProjectChange);
  useEffect(() => {
    onProjectChangeRef.current = onProjectChange;
  }, [onProjectChange]);

  const loadProjects = useCallback(async () => {
    const authToken = getAuthToken();
    setToken(authToken);
    if (!authToken) {
      setProjects([]);
      setProjectId('');
      onProjectChangeRef.current?.('');
      return;
    }

    setLoading(true);
    setError('');
    try {
      const list = await getProjects();
      const rows = Array.isArray(list) ? list : [];
      setProjects(rows);

      const storedId = getCurrentProjectId();
      const validStored = rows.find((p) => p.id === storedId);
      const nextId = validStored ? validStored.id : rows[0]?.id || '';

      if (nextId !== storedId) {
        setCurrentProjectId(nextId || null);
      }
      setProjectId(nextId);
      onProjectChangeRef.current?.(nextId, rows.find((p) => p.id === nextId) || null);
    } catch (err) {
      if (err.status === 401) {
        setToken(null);
        setProjects([]);
        setProjectId('');
        onProjectChangeRef.current?.('');
      } else {
        setError(err.message || 'Could not load projects');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadProjects();
    }, 0);
    const onAuth = () => loadProjects();
    window.addEventListener('blueops-auth-changed', onAuth);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('blueops-auth-changed', onAuth);
    };
  }, [loadProjects]);

  const handleSelectProject = (nextId) => {
    setCurrentProjectId(nextId || null);
    setProjectId(nextId);
    onProjectChange?.(nextId, projects.find((p) => p.id === nextId) || null);
  };

  const handleCreateProject = async (e) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setError('');
    try {
      const created = await createProject({ name: newName.trim(), description: 'Created from workspace' });
      const updated = [created, ...projects];
      setProjects(updated);
      setCurrentProjectId(created.id);
      setProjectId(created.id);
      setNewName('');
      setCreating(false);
      onProjectChange?.(created.id, created);
    } catch (err) {
      setError(err.message || 'Failed to create project');
    }
  };

  const navItems = [
    { id: 'submission', label: '1. Connect Code', to: '/submission' },
    { id: 'intelligence', label: '2. Goals & Setup', to: '/intelligence' },
    { id: 'blueprint', label: '3. Visual Plan', to: '/blueprint' },
    { id: 'deployments', label: '4. Launch', to: '/deployments' },
  ];

  return (
    <div className="bg-white border-b border-enerblock-dark/15 px-6 lg:px-12 py-3 flex flex-wrap items-center justify-between gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 text-enerblock-dark">
          <FolderGit2 className="w-4 h-4 text-enerblock-red" />
          <span className="mono text-[11px] uppercase tracking-widest font-bold text-neutral-500">
            Project
          </span>
        </div>

        {!token ? (
          <div className="flex items-center gap-3">
            <span className="text-xs text-neutral-600">Sign in to save analyses, blueprints & deployments.</span>
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 bg-enerblock-dark text-white px-3 py-1.5 mono text-[11px] uppercase tracking-wider font-bold hover:bg-enerblock-red transition-colors"
            >
              <LogIn className="w-3.5 h-3.5" /> Login
            </Link>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select active project"
              value={projectId}
              onChange={(e) => handleSelectProject(e.target.value)}
              disabled={loading || projects.length === 0}
              className="border border-enerblock-dark/20 bg-neutral-50 px-3 py-1.5 text-xs font-bold mono text-enerblock-dark outline-none focus:border-enerblock-dark"
            >
              {projects.length === 0 ? (
                <option value="">{loading ? 'Loading projects...' : 'No projects yet'}</option>
              ) : (
                projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))
              )}
            </select>

            {creating ? (
              <form onSubmit={handleCreateProject} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. My App"
                  className="border border-enerblock-dark px-2.5 py-1 text-xs outline-none w-40"
                />
                <button
                  type="submit"
                  className="bg-enerblock-dark text-white px-2.5 py-1 text-[11px] mono font-bold uppercase cursor-pointer"
                >
                  Create
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreating(false);
                    setNewName('');
                  }}
                  className="px-2 py-1 text-[11px] mono text-neutral-500 hover:text-enerblock-dark cursor-pointer"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="inline-flex items-center gap-1 border border-enerblock-dark/20 px-2.5 py-1.5 text-[11px] mono font-bold uppercase text-enerblock-dark hover:bg-enerblock-dark hover:text-white transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> New
              </button>
            )}
          </div>
        )}

        {error && <span className="text-xs text-red-600 mono">{error}</span>}
      </div>

      {/* Stage Pipeline Nav */}
      <div className="flex flex-wrap items-center gap-1.5">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <Link
              key={item.id}
              to={item.to}
              className={`px-3 py-1.5 mono text-[11px] uppercase tracking-wider font-bold transition-colors border ${
                active
                  ? 'bg-enerblock-dark text-white border-enerblock-dark'
                  : 'bg-white text-neutral-600 border-neutral-200 hover:border-enerblock-dark hover:text-enerblock-dark'
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
