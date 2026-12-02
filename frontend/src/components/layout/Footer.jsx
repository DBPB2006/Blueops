import { Link } from 'react-router-dom';
import { getRunnerDownloadUrl } from '../../services/api';

export default function Footer() {
  const linkGroups = {
    Workflow: [
      { label: 'Home', path: '/' },
      { label: '1. Connect Code', path: '/submission' },
      { label: '2. Goals & Setup', path: '/intelligence' },
      { label: '3. Visual Plan', path: '/blueprint' },
      { label: '4. Launch & Monitor', path: '/deployments' },
    ],
    Account: [
      { label: 'Create Account', path: '/signup' },
      { label: 'Sign In', path: '/login' },
    ],
    Tools: [
      { label: 'Download Local Runner (.zip)', href: getRunnerDownloadUrl(), download: 'blueops-runner-cli.zip' },
    ],
  };

  return (
    <footer className="bg-enerblock-red text-enerblock-dark pt-16 pb-8 px-6 lg:px-12">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-12 mb-16 text-sm font-medium">
        {Object.entries(linkGroups).map(([category, items]) => (
          <div key={category}>
            <h4 className="font-bold mb-4 uppercase tracking-widest text-xs mono">{category}</h4>
            <ul className="space-y-2">
              {items.map((item) => (
                <li key={item.label}>
                  {item.href ? (
                    <a
                      href={item.href}
                      download={item.download}
                      className="hover:text-white transition-colors"
                    >
                      {item.label}
                    </a>
                  ) : (
                    <Link className="hover:text-white transition-colors" to={item.path}>
                      {item.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-enerblock-dark/20 pt-12 flex flex-col md:flex-row justify-between items-end gap-8">
        <div className="text-[15vw] leading-none font-bold tracking-tighter select-none italic headline">
          BLUEOPS<span className="text-[5vw] align-top">®</span>
        </div>
        <div className="text-xs font-medium uppercase tracking-widest text-enerblock-dark/70 pb-4 mono">
          © 2026 BLUEOPS. SIMPLE APP LAUNCHES.
        </div>
      </div>
    </footer>
  );
}
