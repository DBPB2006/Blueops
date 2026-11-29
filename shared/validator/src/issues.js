/**
 * Canonical Validation Issue Format & Summarizer
 * Shared identically by browser Studio (apps/web) and server API (apps/api).
 */

const SEVERITIES = Object.freeze({
  ERROR: 'error',
  WARNING: 'warning',
  INFO: 'info'
});

const SEVERITY_RANK = Object.freeze({
  error: 0,
  warning: 1,
  info: 2
});

/**
 * Creates a standardized validation issue object.
 *
 * @param {object} params
 * @param {'error'|'warning'|'info'} params.severity
 * @param {string} params.code
 * @param {string} params.message
 * @param {{ type: 'blueprint'|'component'|'connection', id: string, field?: string }} params.target
 * @param {{ label: string, patch: object }} [params.fix]
 */
function createIssue({ severity, code, message, target, fix }) {
  if (!Object.values(SEVERITIES).includes(severity)) {
    throw new Error(`Invalid issue severity '${severity}'`);
  }
  if (!code || typeof code !== 'string') {
    throw new Error('Issue code must be a non-empty string');
  }
  if (!message || typeof message !== 'string') {
    throw new Error('Issue message must be a non-empty string');
  }
  if (!target || !target.type || !target.id) {
    throw new Error('Issue target must include type and id');
  }

  const issue = {
    severity,
    code,
    message,
    target: {
      type: target.type,
      id: String(target.id),
      ...(target.field ? { field: target.field } : {})
    }
  };

  if (fix && typeof fix === 'object' && fix.label && fix.patch) {
    issue.fix = {
      label: fix.label,
      patch: fix.patch
    };
  }

  return issue;
}

/**
 * Deduplicates issues on (code, target.type, target.id, target.field),
 * keeping the richer issue (e.g. one with a fix patch) and sorting deterministically.
 */
function normalizeIssues(rawIssues) {
  const map = new Map();

  for (const issue of rawIssues) {
    const key = [
      issue.code,
      issue.target.type,
      issue.target.id,
      issue.target.field || ''
    ].join('::');

    const existing = map.get(key);
    if (!existing || (!existing.fix && issue.fix)) {
      map.set(key, issue);
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    const rankDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (rankDiff !== 0) return rankDiff;
    const codeDiff = a.code.localeCompare(b.code);
    if (codeDiff !== 0) return codeDiff;
    const idDiff = a.target.id.localeCompare(b.target.id);
    if (idDiff !== 0) return idDiff;
    return (a.target.field || '').localeCompare(b.target.field || '');
  });
}

/**
 * Aggregates validation issues into a consistent summary object.
 */
function summarizeIssues(rawIssues) {
  const issues = normalizeIssues(rawIssues);
  const errors = issues.filter((i) => i.severity === SEVERITIES.ERROR);
  const warnings = issues.filter((i) => i.severity === SEVERITIES.WARNING);
  const infos = issues.filter((i) => i.severity === SEVERITIES.INFO);

  return {
    valid: errors.length === 0,
    errorCount: errors.length,
    warningCount: warnings.length,
    infoCount: infos.length,
    errors,
    warnings,
    infos,
    issues
  };
}

module.exports = {
  SEVERITIES,
  createIssue,
  normalizeIssues,
  summarizeIssues
};
