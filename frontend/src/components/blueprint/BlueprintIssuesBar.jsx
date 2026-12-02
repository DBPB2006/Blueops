import { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Info,
  CheckCircle2,
  Wrench,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';

export default function BlueprintIssuesBar({ validation, onSelectTarget, onApplyFix }) {
  const [expanded, setExpanded] = useState(true);
  const issues = validation?.issues || [];
  const errorCount = validation?.errorCount || 0;
  const warningCount = validation?.warningCount || 0;
  const infoCount = validation?.infoCount || 0;

  return (
    <div className="bg-white border-t border-enerblock-dark/15 z-20 shrink-0">
      {/* Header Bar */}
      <div
        onClick={() => setExpanded((prev) => !prev)}
        className="px-4 py-2 flex items-center justify-between cursor-pointer hover:bg-neutral-50 select-none"
      >
        <div className="flex items-center gap-4">
          <span className="mono text-[11px] font-bold uppercase tracking-wider text-enerblock-dark">
            Plan Health Check
          </span>
          {errorCount === 0 && warningCount === 0 && infoCount === 0 ? (
            <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 mono">
              <CheckCircle2 className="w-3.5 h-3.5" /> Looks Good — Ready to Approve
            </span>
          ) : (
            <div className="flex items-center gap-3 mono text-[11px] font-bold">
              <span
                className={`inline-flex items-center gap-1 ${
                  errorCount > 0 ? 'text-red-600' : 'text-neutral-400'
                }`}
              >
                <AlertCircle className="w-3.5 h-3.5" /> {errorCount} Errors
              </span>
              <span
                className={`inline-flex items-center gap-1 ${
                  warningCount > 0 ? 'text-amber-600' : 'text-neutral-400'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" /> {warningCount} Warnings
              </span>
              {infoCount > 0 && (
                <span className="inline-flex items-center gap-1 text-sky-700">
                  <Info className="w-3.5 h-3.5" /> {infoCount} Notes
                </span>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          className="inline-flex items-center gap-1 mono text-[10px] uppercase tracking-wider text-neutral-500 hover:text-enerblock-dark"
        >
          {issues.length > 0 ? (expanded ? 'Hide Issues' : `Show Issues (${issues.length})`) : 'Clean'}
          {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Expandable Issue List */}
      {expanded && issues.length > 0 && (
        <div className="max-h-40 overflow-y-auto border-t border-neutral-100 divide-y divide-neutral-100">
          {issues.map((issue, idx) => {
            const isError = issue.severity === 'error';
            const isWarning = issue.severity === 'warning';
            const BadgeIcon = isError ? AlertCircle : isWarning ? AlertTriangle : Info;
            const toneClass = isError
              ? 'text-red-700 bg-red-50/40'
              : isWarning
                ? 'text-amber-800 bg-amber-50/40'
                : 'text-sky-800 bg-sky-50/30';

            return (
              <div
                key={`${issue.code}-${issue.target?.id || idx}-${idx}`}
                className={`px-4 py-2 flex items-center justify-between gap-3 text-xs ${toneClass}`}
              >
                <button
                  type="button"
                  onClick={() => onSelectTarget?.(issue.target)}
                  className="flex items-start gap-2.5 text-left flex-1 min-w-0 hover:underline cursor-pointer"
                >
                  <BadgeIcon className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="font-medium leading-snug">{issue.message}</div>
                    <div className="mono text-[10px] opacity-70 mt-0.5">
                      {issue.target?.type}: {issue.target?.id}
                      {issue.target?.field ? `.${issue.target.field}` : ''} • {issue.code}
                    </div>
                  </div>
                </button>

                {issue.fix && (
                  <button
                    type="button"
                    onClick={() => onApplyFix?.(issue)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-enerblock-dark text-white hover:bg-enerblock-red transition-colors mono text-[10px] font-bold uppercase shrink-0 cursor-pointer"
                  >
                    <Wrench className="w-3 h-3" /> Fix: {issue.fix.label}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
