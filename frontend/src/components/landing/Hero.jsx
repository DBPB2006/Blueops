import { Link } from 'react-router-dom';
import { Globe, Server, Database, Layout, ArrowRight, ShieldCheck } from 'lucide-react';
import Reveal from '../ui/Reveal';
import { getRunnerDownloadUrl } from '../../services/api';

export default function Hero() {
  return (
    <header className="relative min-h-screen bg-enerblock-red flex flex-col justify-between pt-32 pb-12 px-6 lg:px-12">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 h-full flex-grow">
        <div className="flex flex-col justify-between">
          <Reveal>
            <div>
              <h2 className="text-sm uppercase tracking-widest font-bold mb-4 text-white mono">Simple App Launching</h2>
              <h1 className="text-5xl md:text-7xl font-bold leading-none tracking-tighter text-enerblock-dark mb-8 md:text-9xl">Design your<br/>launch once.<br/>BlueOps handles<br/>the setup.</h1>
            </div>
          </Reveal>
          <Reveal delay={0.1}>
            <div className="flex flex-col gap-8">
              <p className="text-sm uppercase tracking-widest font-bold text-white mono opacity-90 max-w-xl">No server setup headaches. No manual config files. Tell us what your app needs, and BlueOps launches it for you.</p>
              <div className="flex flex-wrap gap-4">
                <Link to="/blueprint" className="bg-enerblock-dark text-white px-8 py-4 rounded-none hover:bg-white hover:text-enerblock-dark transition-colors text-sm uppercase tracking-widest font-bold">Open Visual Plan</Link>
                <Link to="/submission" className="border border-enerblock-dark text-enerblock-dark px-8 py-4 rounded-none hover:bg-enerblock-dark hover:text-white transition-colors text-sm uppercase tracking-widest font-bold text-center block">Connect Your Code</Link>
                <a href={getRunnerDownloadUrl()} download="blueops-runner-cli.zip" className="border border-white/70 text-white px-8 py-4 rounded-none hover:bg-white hover:text-enerblock-dark transition-colors text-sm uppercase tracking-widest font-bold text-center block">Download Local Runner</a>
              </div>
            </div>
          </Reveal>
        </div>
        <div className="border-l border-enerblock-dark/20 pl-6 lg:pl-12 flex flex-col justify-end pb-12 lg:pb-24">
          <Reveal delay={0.2}>
            <p className="text-xl md:text-2xl font-medium leading-relaxed max-w-md text-enerblock-dark">Link your project and BlueOps figures out how to run it. Review a simple visual plan, approve it, and launch straight to your cloud with a live link.</p>
            <Link className="inline-flex items-center mt-8 text-enerblock-dark font-bold hover:underline" to="/submission">
              Get Started 
              <svg className="w-4 h-4 ml-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M17 8l4 4m0 0l-4 4m4-4H3" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"></path></svg>
            </Link>
          </Reveal>
        </div>
      </div>

      {/* Native BlueOps Workflow Preview */}
      <div className="mt-14">
        <Reveal delay={0.3}>
          <div className="bg-enerblock-dark text-white border border-enerblock-dark p-6 md:p-10 shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/15 pb-5 mb-8">
              <div>
                <span className="mono text-[10px] uppercase tracking-widest text-enerblock-red font-bold block">
                  FROM CODE TO LIVE LINK IN 4 STEPS
                </span>
                <div className="headline text-2xl md:text-3xl font-bold uppercase mt-1">
                  Visual App Plan Preview
                </div>
              </div>
              <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 mono text-xs font-bold">
                <Globe className="w-4 h-4" /> Live Website Link Ready After Launch
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              {/* Public Zone */}
              <div className="lg:col-span-7 border border-dashed border-white/25 p-5 bg-white/[0.03]">
                <div className="mono text-[10px] uppercase tracking-widest text-white/60 mb-4">
                  Public (Reachable on the Internet)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
                  <div className="bg-white text-enerblock-dark p-4 border-t-4 border-t-enerblock-red">
                    <div className="flex items-center gap-2 mono text-[10px] font-bold uppercase text-neutral-500 mb-1">
                      <Layout className="w-3.5 h-3.5 text-enerblock-red" /> Web Frontend
                    </div>
                    <div className="font-bold text-sm">React / Vite App</div>
                    <div className="mono text-[10px] text-neutral-500 mt-1">Serves your UI</div>
                  </div>

                  <div className="hidden sm:flex items-center justify-center text-white/50">
                    <ArrowRight className="w-5 h-5" />
                  </div>

                  <div className="bg-white text-enerblock-dark p-4">
                    <div className="flex items-center gap-2 mono text-[10px] font-bold uppercase text-neutral-500 mb-1">
                      <Server className="w-3.5 h-3.5 text-enerblock-red" /> Backend API
                    </div>
                    <div className="font-bold text-sm">Node / Express</div>
                    <div className="mono text-[10px] text-neutral-500 mt-1">Handles requests</div>
                  </div>
                </div>
              </div>

              {/* Private Zone */}
              <div className="lg:col-span-5 border border-dashed border-enerblock-red/50 p-5 bg-enerblock-red/10">
                <div className="mono text-[10px] uppercase tracking-widest text-enerblock-red font-bold mb-4">
                  Private (Internal Only)
                </div>
                <div className="bg-white text-enerblock-dark p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2 mono text-[10px] font-bold uppercase text-neutral-500 mb-1">
                      <Database className="w-3.5 h-3.5 text-enerblock-red" /> Database
                    </div>
                    <div className="font-bold text-sm">PostgreSQL / MongoDB</div>
                    <div className="mono text-[10px] text-neutral-500 mt-1">Automated backups & locked down</div>
                  </div>
                  <ShieldCheck className="w-6 h-6 text-emerald-700 shrink-0" />
                </div>
              </div>
            </div>
          </div>
          <p className="text-xs uppercase tracking-widest mt-4 text-enerblock-dark/70 mono">Visual App Map — Automatically Generated From Your Code</p>
        </Reveal>
      </div>
    </header>
  );
}
