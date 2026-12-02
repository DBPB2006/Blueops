import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { registerUser, createProject, setCurrentProjectId } from '../services/api';

export default function SignUp() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [org, setOrg] = useState('');
  const [role, setRole] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleRegister = async (e) => {
    e.preventDefault();
    if (!email || !password || !org) return setError('Please fill email, organization, and password');

    setError('');
    setLoading(true);

    try {
      await registerUser(email, password);

      const newProj = await createProject({
        name: `${org.trim()} App`,
        description: role ? `Created for ${org.trim()} (${role})` : `Created for ${org.trim()}`,
      });
      setCurrentProjectId(newProj.id);

      navigate('/submission');
    } catch (err) {
      setError(err.message || 'Registration failed');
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
              CREATE<br />ACCOUNT
            </h1>
            
            <form onSubmit={handleRegister} className="space-y-10 w-full relative">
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
                <label className="block mono text-xs uppercase tracking-widest text-enerblock-dark/70 mb-2 font-bold transition-colors group-focus-within:text-white" htmlFor="org">
                  Project or Team Name
                </label>
                <input 
                  className="w-full bg-transparent border-0 border-b-2 border-enerblock-dark/30 rounded-none px-0 py-3 text-enerblock-dark placeholder-enerblock-dark/40 focus:ring-0 focus:border-enerblock-dark transition-colors text-xl outline-none" 
                  id="org" 
                  value={org}
                  onChange={(e) => setOrg(e.target.value)}
                  placeholder="My Web App" 
                  type="text" 
                />
              </div>
              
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
              
              {/* Field 3 */}
              <div className="relative group">
                <label className="block mono text-xs uppercase tracking-widest text-enerblock-dark/70 mb-2 font-bold transition-colors group-focus-within:text-white" htmlFor="role">
                  Your Role (Optional)
                </label>
                <div className="relative">
                  <select 
                    className="w-full bg-transparent border-0 border-b-2 border-enerblock-dark/30 rounded-none px-0 py-3 text-enerblock-dark focus:ring-0 focus:border-enerblock-dark transition-colors appearance-none text-xl cursor-pointer outline-none" 
                    id="role"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                  >
                    <option className="text-enerblock-dark bg-white" disabled value="">Select your role...</option>
                    <option className="bg-white" value="solo">Solo Developer</option>
                    <option className="bg-white" value="fullstack">Full-Stack Developer</option>
                    <option className="bg-white" value="indie">Indie Maker / Founder</option>
                    <option className="bg-white" value="student">Student / Learner</option>
                  </select>
                  <div className="absolute right-0 top-1/2 -translate-y-1/2 pointer-events-none text-enerblock-dark group-focus-within:text-white transition-colors">
                    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
                  </div>
                </div>
              </div>
              
              {/* Actions */}
              <div className="pt-8 flex flex-col sm:flex-row items-center gap-8 justify-between">
                <button disabled={loading} className="w-full sm:w-auto bg-enerblock-dark text-white mono text-sm uppercase tracking-widest py-5 px-10 rounded-none hover:bg-white hover:text-enerblock-dark transition-colors duration-300 font-bold disabled:opacity-50 cursor-pointer" type="submit">
                  {loading ? 'CREATING ACCOUNT...' : 'CREATE ACCOUNT'}
                </button>
                <Link className="mono text-xs uppercase tracking-widest text-enerblock-dark hover:text-white transition-colors duration-200 font-bold border-b border-enerblock-dark hover:border-white pb-1" to="/login">
                  Already have an account?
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
              NO DEVOPS SETUP REQUIRED
            </span>
            <h2 className="headline text-4xl font-bold uppercase leading-none">
              Ship Your App Without Cloud Headaches.
            </h2>
            <p className="text-sm text-white/70 leading-relaxed">
              Your credentials stay on your computer. BlueOps generates the setup files and gives you a live website link as soon as your launch completes.
            </p>
            <div className="space-y-2 pt-2 border-t border-white/10 mono text-xs text-white/80">
              <div>✓ Works with React, Vite, Next.js, Node & Express</div>
              <div>✓ Deploy to AWS or local Docker</div>
              <div>✓ Clear live URL & public IP view</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
