import { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { FileCode2, Copy, Check, Download, Rocket } from 'lucide-react';

export default function ArtifactsPanel({ artifacts = [], version, status }) {
  const [selectedPath, setSelectedPath] = useState(null);
  const [copiedPath, setCopiedPath] = useState(null);

  const grouped = useMemo(() => {
    const groups = {};
    for (const file of artifacts) {
      const target = file.target || 'other';
      if (!groups[target]) groups[target] = [];
      groups[target].push(file);
    }
    return groups;
  }, [artifacts]);

  const activeFile =
    artifacts.find((a) => `${a.target}:${a.path}` === selectedPath) || artifacts[0] || null;

  const handleCopy = async (file) => {
    if (!file) return;
    try {
      await navigator.clipboard.writeText(file.content || '');
      setCopiedPath(`${file.target}:${file.path}`);
      setTimeout(() => setCopiedPath(null), 1500);
    } catch {
      // Ignore clipboard permission denial
    }
  };

  const handleDownload = (file) => {
    if (!file) return;
    const blob = new Blob([file.content || ''], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.path.split('/').pop() || 'artifact.txt';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  if (status !== 'approved' && status !== 'deployed') {
    return (
      <div className="flex-1 flex items-center justify-center bg-neutral-50 p-8">
        <div className="max-w-md bg-white border border-enerblock-dark/20 p-6 text-center space-y-3">
          <FileCode2 className="w-8 h-8 text-enerblock-red mx-auto" />
          <h3 className="headline text-2xl font-bold uppercase text-enerblock-dark">
            Setup Files Locked Until Approval
          </h3>
          <p className="text-sm text-neutral-600">
            Behind-the-scenes cloud and container setup files are generated automatically once plan{' '}
            <span className="mono font-bold">v{version || 1}</span> passes all checks and is approved.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex min-h-0 bg-neutral-50">
      {/* File Tree */}
      <div className="w-80 bg-white border-r border-enerblock-dark/15 overflow-y-auto p-4 space-y-5 shrink-0">
        <div>
          <span className="mono text-[10px] uppercase tracking-widest text-neutral-400 block">
            COMPILED FROM V{version}
          </span>
          <h3 className="headline text-xl font-bold uppercase text-enerblock-dark">
            Setup Files ({artifacts.length})
          </h3>
        </div>

        {Object.entries(grouped).map(([target, files]) => (
          <div key={target} className="space-y-1.5">
            <div className="mono text-[10px] font-bold uppercase tracking-widest text-enerblock-red border-b border-neutral-100 pb-1">
              Target: {target}
            </div>
            {files.map((file) => {
              const key = `${file.target}:${file.path}`;
              const isSelected = activeFile && `${activeFile.target}:${activeFile.path}` === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelectedPath(key)}
                  className={`w-full text-left px-2.5 py-2 border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-enerblock-dark text-white border-enerblock-dark'
                      : 'bg-neutral-50 hover:bg-neutral-100 text-enerblock-dark border-neutral-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="mono text-[11px] font-bold truncate">{file.path}</span>
                    <span
                      className={`mono text-[9px] uppercase px-1 py-0.5 shrink-0 ${
                        file.role === 'execute'
                          ? 'bg-enerblock-red text-white'
                          : isSelected
                            ? 'bg-white/20 text-white'
                            : 'bg-white text-neutral-600 border border-neutral-200'
                      }`}
                    >
                      {file.role}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        ))}

        <div className="pt-3 border-t border-neutral-100">
          <Link
            to="/deployments"
            className="w-full inline-flex items-center justify-center gap-2 bg-enerblock-red text-white py-2.5 px-4 mono text-xs font-bold uppercase tracking-wider hover:bg-enerblock-dark transition-colors"
          >
            <Rocket className="w-4 h-4" /> Go to Launch Page
          </Link>
        </div>
      </div>

      {/* Read-Only Code Viewer */}
      <div className="flex-1 flex flex-col min-w-0 bg-[#141414] text-neutral-100">
        {activeFile ? (
          <>
            <div className="px-5 py-3 bg-[#1d1d1d] border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="mono text-xs font-bold text-white">{activeFile.path}</div>
                <div className="mono text-[10px] text-neutral-400">
                  target: {activeFile.target} • role: {activeFile.role} • sha256: {activeFile.sha256?.slice(0, 16)}...
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy(activeFile)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white mono text-[11px] uppercase font-bold cursor-pointer"
                >
                  {copiedPath === `${activeFile.target}:${activeFile.path}` ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" /> Copy
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload(activeFile)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-enerblock-red hover:bg-red-600 text-white mono text-[11px] uppercase font-bold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Download
                </button>
              </div>
            </div>
            <pre className="flex-1 overflow-auto p-5 mono text-xs leading-relaxed text-neutral-200">
              <code>{activeFile.content}</code>
            </pre>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center mono text-xs text-neutral-400">
            No artifacts found for this version.
          </div>
        )}
      </div>
    </div>
  );
}
