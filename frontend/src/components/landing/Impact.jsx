import { CheckCircle2, FileCode2, FolderGit2, Globe } from 'lucide-react';
import Reveal from '../ui/Reveal';

export default function Impact() {
  const milestones = [
    { icon: FolderGit2, label: '1. Connect Code', detail: 'Reads package files & structure safely' },
    { icon: CheckCircle2, label: '2. Visual Plan', detail: 'Adjust connections with instant checks' },
    { icon: FileCode2, label: '3. Setup Files', detail: 'Builds cloud & container files automatically' },
    { icon: Globe, label: '4. Live Website', detail: 'Displays your live URL or IP when ready' },
  ];

  return (
    <section className="py-16 md:py-20 px-6 lg:px-12 bg-enerblock-light border-b border-enerblock-dark/10">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 max-w-7xl mx-auto">
        <div className="lg:col-span-5">
          <Reveal>
            <h2 className="text-4xl md:text-5xl lg:text-7xl font-bold leading-none tracking-tighter mb-6 headline">
              No DevOps<br />Experience Needed.
            </h2>
            <div className="mt-10 bg-white border border-enerblock-dark/20 p-5 space-y-3">
              {milestones.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.label}
                    className="flex items-center gap-3 p-3 bg-neutral-50 border border-neutral-200"
                  >
                    <Icon className="w-4 h-4 text-enerblock-red shrink-0" />
                    <div className="min-w-0">
                      <div className="mono text-xs font-bold uppercase text-enerblock-dark">
                        {item.label}
                      </div>
                      <div className="text-xs text-neutral-600">{item.detail}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </Reveal>
        </div>
        <div className="lg:col-span-7 lg:pl-12 flex flex-col justify-center">
          <Reveal delay={0.1}>
            <p className="text-2xl font-medium leading-relaxed mb-12 max-w-2xl text-enerblock-dark">BlueOps reads your project structure and builds the entire setup for you automatically.</p>
            <p className="text-lg leading-relaxed text-enerblock-dark/80 max-w-xl">We detect your website, backend server, and database automatically, show you a clear visual map to adjust, and prepare everything needed to go live safely.</p>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
