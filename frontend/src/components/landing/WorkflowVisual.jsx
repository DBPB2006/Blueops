import { CheckCircle2, Globe, Lock, Terminal } from 'lucide-react';
import Reveal from '../ui/Reveal';

export default function WorkflowVisual() {
  const items = [
    {
      title: 'Works on AWS & Local Docker',
      desc: 'Launch to your own AWS account or test locally on your computer using the same visual plan.',
    },
    {
      title: 'Passwords Stay on Your Machine',
      desc: 'Your AWS login and app secrets never leave your computer.',
    },
    {
      title: 'Always Shows Your Live Link',
      desc: 'As soon as your launch finishes, your website URL or public IP appears right in the dashboard.',
    },
  ];

  return (
    <section className="py-16 px-6 lg:px-12 bg-enerblock-light border-y border-enerblock-dark/10">
      <div className="max-w-6xl mx-auto">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 items-center">
          <div>
            <Reveal>
              <h2 className="text-3xl md:text-5xl font-bold leading-tight mb-6">Your cloud,<br/>your control.</h2>
              <p className="text-lg text-enerblock-dark/80 mb-8">Launch straight to your own AWS account or preview locally on your machine—without handing over your cloud keys.</p>
            </Reveal>
            <div className="space-y-6">
              {items.map((item, i) => (
                <Reveal key={i} delay={0.1 + (i * 0.05)}>
                  <div className="py-4 border-b border-enerblock-dark/10">
                    <h3 className="text-xl font-bold text-enerblock-dark mb-1">{item.title}</h3>
                    <p className="text-sm text-enerblock-dark/70">{item.desc}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
          <div>
            <Reveal delay={0.2}>
              <div className="bg-enerblock-dark text-white border border-enerblock-dark p-6 md:p-8 shadow-2xl space-y-5">
                <div className="flex items-center justify-between border-b border-white/15 pb-4">
                  <span className="mono text-[10px] uppercase tracking-widest text-enerblock-red font-bold">
                    LOCAL RUNNER & LIVE STATUS
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-emerald-500/20 text-emerald-300 mono text-[10px] font-bold uppercase">
                    <CheckCircle2 className="w-3 h-3" /> Live
                  </span>
                </div>

                <div className="space-y-3 text-xs">
                  <div className="p-3.5 bg-white/5 border border-white/10 flex items-center gap-3">
                    <Lock className="w-4 h-4 text-enerblock-red shrink-0" />
                    <span>AWS credentials & secrets stay on your computer</span>
                  </div>
                  <div className="p-3.5 bg-white/5 border border-white/10 flex items-center gap-3">
                    <Terminal className="w-4 h-4 text-enerblock-red shrink-0" />
                    <span className="mono text-neutral-300 truncate">blueops-runner run --job ...</span>
                  </div>
                </div>

                <div className="p-4 bg-emerald-950/60 border border-emerald-400/40 space-y-1.5">
                  <div className="mono text-[10px] uppercase tracking-widest text-emerald-300 font-bold flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5" /> Access Your Website
                  </div>
                  <div className="mono text-sm font-bold text-white break-all">
                    http://your-app.us-east-1.elb.amazonaws.com
                  </div>
                </div>
              </div>
              <p className="text-xs uppercase tracking-widest mt-4 text-enerblock-dark/60 mono text-right">Simple Launch Flow</p>
            </Reveal>
          </div>
        </div>
      </div>
    </section>
  );
}
