import { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import AnimatedButton from '../ui/AnimatedButton';
import { getAuthToken, getCurrentUser, logoutUser } from '../../services/api';

export default function Navigation({ theme = 'light' }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [token, setToken] = useState(() => getAuthToken());
  const [user, setUser] = useState(() => getCurrentUser());
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const syncAuth = () => {
      setToken(getAuthToken());
      setUser(getCurrentUser());
    };
    window.addEventListener('blueops-auth-changed', syncAuth);
    window.addEventListener('storage', syncAuth);
    return () => {
      window.removeEventListener('blueops-auth-changed', syncAuth);
      window.removeEventListener('storage', syncAuth);
    };
  }, []);

  useEffect(() => {
    if (menuOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [menuOpen]);

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 50);
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const navLinks = [
    { title: 'Home', path: '/' },
    { title: '1. Connect Code', path: '/submission' },
    { title: '2. Goals & Setup', path: '/intelligence' },
    { title: '3. Visual Plan', path: '/blueprint' },
    { title: '4. Launch', path: '/deployments' },
    ...(token ? [] : [{ title: 'Sign Up', path: '/signup' }, { title: 'Login', path: '/login' }]),
  ];

  const handleLogout = async () => {
    await logoutUser();
    setMenuOpen(false);
    navigate('/login');
  };

  const isDark = theme === 'dark';

  const navBg = menuOpen
    ? 'bg-transparent'
    : scrolled
      ? isDark
        ? 'bg-[#0f0f0f]/95 backdrop-blur-md border-b border-white/10 shadow-sm py-4'
        : 'bg-white/95 backdrop-blur-md border-b border-enerblock-dark/10 shadow-sm py-4'
      : isDark
        ? 'bg-enerblock-dark border-b border-white/15 py-5'
        : 'bg-transparent py-6';

  const textColor = menuOpen || isDark ? 'text-white' : 'text-enerblock-dark';
  const iconColor = menuOpen || isDark ? 'bg-white' : 'bg-enerblock-dark';

  return (
    <>
      <nav
        className={`fixed top-0 w-full z-50 px-6 lg:px-12 transition-all duration-300 flex justify-between items-center ${navBg}`}
      >
        {/* Logo */}
        <Link
          to="/"
          onClick={() => setMenuOpen(false)}
          className={`font-bold text-2xl tracking-tighter uppercase headline z-[60] transition-colors duration-300 ${textColor}`}
        >
          BLUEOPS.
        </Link>

        {/* Right side controls */}
        <div className="flex items-center space-x-6 z-[60]">
          {token ? (
            <div className="hidden md:flex items-center gap-4">
              {user?.email && (
                <span className={`mono text-[11px] opacity-75 max-w-[180px] truncate ${textColor}`}>
                  {user.email}
                </span>
              )}
              <button
                type="button"
                onClick={handleLogout}
                className={`text-xs uppercase tracking-widest font-bold transition-colors duration-300 ${textColor} hover:text-enerblock-red cursor-pointer`}
              >
                Logout
              </button>
            </div>
          ) : (
            <Link
              to="/login"
              onClick={() => setMenuOpen(false)}
              className={`hidden md:block text-xs uppercase tracking-widest font-bold transition-colors duration-300 ${textColor} hover:opacity-70`}
            >
              Login
            </Link>
          )}

          <button
            type="button"
            onClick={() => setMenuOpen(!menuOpen)}
            aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className={`flex items-center gap-3 text-xs uppercase tracking-widest font-bold group transition-colors duration-300 cursor-pointer ${textColor}`}
          >
            <div className="relative overflow-hidden h-4 w-12 hidden md:block">
              <span className="absolute inset-0 transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:-translate-y-full flex items-center">
                {menuOpen ? 'CLOSE' : 'MENU'}
              </span>
              <span className="absolute inset-0 transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] translate-y-full group-hover:translate-y-0 flex items-center">
                {menuOpen ? 'CLOSE' : 'MENU'}
              </span>
            </div>
            <div className="w-8 h-8 flex flex-col justify-center items-center gap-1.5">
              <span
                className={`w-6 h-px transition-all duration-300 ${iconColor} ${
                  menuOpen ? 'rotate-45 translate-y-[3.5px]' : ''
                }`}
              />
              <span
                className={`w-6 h-px transition-all duration-300 ${iconColor} ${
                  menuOpen ? '-rotate-45 -translate-y-[3.5px]' : ''
                }`}
              />
            </div>
          </button>

          <AnimatedButton
            to={token ? '/blueprint' : '/submission'}
            onClick={() => setMenuOpen(false)}
            className={`px-6 py-2.5 rounded-none text-xs uppercase tracking-widest font-bold transition-all duration-300 hidden md:block ${
              menuOpen
                ? 'bg-white text-black hover:bg-enerblock-red hover:text-white'
                : isDark
                  ? 'bg-white text-enerblock-dark hover:bg-enerblock-red hover:text-white'
                  : 'bg-enerblock-dark text-white hover:bg-white hover:text-enerblock-dark border border-enerblock-dark/10'
            }`}
          >
            {token ? 'Open Plan' : 'Get Started'}
          </AnimatedButton>
        </div>
      </nav>

      {/* Full Screen Overlay Menu */}
      <AnimatePresence>
        {menuOpen && (
          <motion.div
            initial={{ y: '-100%' }}
            animate={{ y: '0%' }}
            exit={{ y: '-100%' }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-0 z-40 bg-enerblock-dark text-white flex flex-col justify-between pt-28 pb-12 px-6 lg:px-12 overflow-y-auto"
          >
            <div className="flex flex-col gap-3 mt-8">
              {navLinks.map((link) => {
                const active = location.pathname === link.path;
                return (
                  <div key={link.path} className="overflow-hidden">
                    <Link
                      to={link.path}
                      onClick={() => setMenuOpen(false)}
                      className={`text-4xl md:text-6xl lg:text-7xl font-bold tracking-tighter uppercase headline transition-colors inline-block ${
                        active ? 'text-enerblock-red' : 'hover:text-enerblock-red'
                      }`}
                    >
                      {link.title}
                    </Link>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap justify-between items-end gap-4 border-t border-white/20 pt-8">
              <div className="text-sm text-white/60 font-medium">
                Simple cloud launches — your credentials stay on your computer.
              </div>
              <div className="text-xs uppercase tracking-widest font-bold mono">
                © 2026 BlueOps
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
