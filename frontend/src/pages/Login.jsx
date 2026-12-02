import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  loginUser,
  getProjects,
  createProject,
  setCurrentProjectId,
  getLatestBlueprint,
} from '../services/api';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleLogin = async (e) => {
    e.preventDefault();
    if (!email || !password) return setError('Please fill all fields');

    setError('');
    setLoading(true);

    try {
      await loginUser(email, password);

      const projects = await getProjects();
      let projectId;
      if (projects && projects.length > 0) {
        projectId = projects[0].id;
      } else {
        const newProj = await createProject({
          name: 'Default Project',
          description: 'Primary application deployment project',
        });
        projectId = newProj.id;
      }

      setCurrentProjectId(projectId);

      try {
        await getLatestBlueprint(projectId);
        navigate('/blueprint');
      } catch {
        navigate('/submission');
      }
    } catch (err) {
      setError(err.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-enerblock-red text-enerblock-dark min-h-screen flex flex-col overflow-x-hidden selection:bg-enerblock-dark selection:text-white">
      <div className="grid grid-cols-1 lg:grid-cols-2 min-h-screen">
        {/* Left Column: Content & Form */}
        <div className="flex flex-col justify-between p-6 lg:p-12 border-r border-enerblock-dark/20 relative z-10 bg-enerblock-red">
          <header className="flex justify-between items-center mb-16 lg:mb-24">
            <Link to="/" className="font-bold text-4xl md:text-5xl tracking-tighter uppercase headline text-white hover:text-enerblock-dark transition-colors">
              BLUEOPS.
            </Link>
            
          </header>
          
          <div className="flex-grow flex flex-col justify-center max-w-2xl">
            
            <h1 className="text-7xl md:text-9xl font-bold leading-none tracking-tighter text-enerblock-dark mb-12 headline italic">
              WELCOME<br />BACK
            </h1>
            
            <form onSubmit={handleLogin} className="space-y-10 w-full relative">
              {error && (
                <div className="bg-white/10 text-white px-4 py-3 border border-white/20 mono text-sm font-bold">
                  {error}
                </div>
              )}
              {/* Field 1 */}
              <div className="relative group">
                <label className="block mono text-xs uppercase tracking-widest text-enerblock-dark/70 mb-2 font-bold transition-colors group-focus-within:text-white" htmlFor="email">
                  Email Address
                </label>
                <input 
                  className="w-full bg-transparent border-0 border-b-2 border-enerblock-dark/30 rounded-none px-0 py-3 text-enerblock-dark placeholder-enerblock-dark/40 focus:ring-0 focus:border-enerblock-dark transition-colors text-xl outline-none" 
                  id="email" 
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com" 
                  type="email" 
                />
              </div>
              
              {/* Field 2 */}
              <div className="relative group">
                <label className="block mono text-xs uppercase tracking-widest text-enerblock-dark/70 mb-2 font-bold transition-colors group-focus-within:text-white" htmlFor="password">
                  Password
                </label>
                <input 
                  className="w-full bg-transparent border-0 border-b-2 border-enerblock-dark/30 rounded-none px-0 py-3 text-enerblock-dark placeholder-enerblock-dark/40 focus:ring-0 focus:border-enerblock-dark transition-colors text-xl outline-none" 
                  id="password" 
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••" 
                  type="password" 
                />
              </div>
              
              {/* Actions */}
              <div className="pt-8 flex flex-col sm:flex-row items-center gap-8 justify-between">
                <button disabled={loading} className="w-full sm:w-auto bg-enerblock-dark text-white mono text-sm uppercase tracking-widest py-5 px-10 rounded-none hover:bg-white hover:text-enerblock-dark transition-colors duration-300 font-bold disabled:opacity-50 cursor-pointer" type="submit">
                  {loading ? 'SIGNING IN...' : 'SIGN IN'}
                </button>
                <Link className="mono text-xs uppercase tracking-widest text-enerblock-dark hover:text-white transition-colors duration-200 font-bold border-b border-enerblock-dark hover:border-white pb-1" to="/signup">
                  Create an account
                </Link>
              </div>
            </form>
          </div>
          
          
        </div>
        
        {/* Right Column: Visual Overview */}
        <div className="hidden lg:flex relative min-h-screen bg-enerblock-dark text-white overflow-hidden items-center justify-center p-12">
          <div
            aria-hidden="true"
            className="absolute inset-0 opacity-15 pointer-events-none"
            style={{
              backgroundImage:
                'linear-gradient(to right, rgba(255,255,255,0.2) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.2) 1px, transparent 1px)',
              backgroundSize: '40px 40px',
            }}
          />
          <div className="relative z-10 max-w-md space-y-6 border border-white/15 bg-black/40 p-8">
            <span className="mono text-[10px] uppercase tracking-widest text-enerblock-red font-bold block">
              BLUEOPS WORKSPACE
            </span>
            <h2 className="headline text-4xl font-bold uppercase leading-none">
              Connect. Plan. Launch.
            </h2>
            <p className="text-sm text-white/70 leading-relaxed">
              Sign in to scan your project, adjust your visual plan, and get a live link for your website on AWS or Docker.
            </p>
            <div className="space-y-2 pt-2 border-t border-white/10 mono text-xs text-white/80">
              <div>01 / Connect Git repo or .zip</div>
              <div>02 / Review visual map</div>
              <div>03 / Launch from your machine</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
