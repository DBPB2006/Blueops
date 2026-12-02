import Reveal from '../ui/Reveal';

export default function ProcessSteps() {
  const steps = [
    {
      num: '01',
      title: 'Connect Your Code',
      description: 'Paste a public GitHub link or upload a .zip folder of your app.',
    },
    {
      num: '02',
      title: 'Smart Detection',
      description: 'BlueOps safely scans your files—without running them—to find your frontend, server, and database.',
    },
    {
      num: '03',
      title: 'Set Your Goals',
      description: 'Choose your expected traffic, budget, and reliability preferences in plain English.',
    },
    {
      num: '04',
      title: 'Review Visual Plan',
      description: 'Adjust how your app parts connect on a simple visual board with instant health checks.',
    },
    {
      num: '05',
      title: 'Automatic Setup Files',
      description: 'Once you approve the plan, BlueOps builds all the behind-the-scenes cloud setup files for you.',
    },
    {
      num: '06',
      title: 'Launch & Get Your Link',
      description: 'Run one command on your computer and open your live website link or IP right from the dashboard.',
    },
  ];

  return (
    <section className="py-16 md:py-24 px-6 lg:px-12 bg-white">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-16 max-w-7xl mx-auto">
        {steps.map((step, i) => (
          <Reveal key={i} delay={i * 0.05}>
            <div className="flex items-start gap-8 group">
              <div className="text-6xl md:text-7xl font-bold text-enerblock-red/20 group-hover:text-enerblock-red transition-colors leading-none tracking-tighter italic headline">
                {step.num}
              </div>
              <div className="pt-4">
                <h3 className="text-2xl font-bold mb-4">{step.title}</h3>
                <p className="text-enerblock-dark/70">{step.description}</p>
              </div>
            </div>
          </Reveal>
        ))}
      </div>
    </section>
  );
}
