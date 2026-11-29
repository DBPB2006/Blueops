const { createIssue, SEVERITIES } = require('../issues');

const PRIVATE_ONLY_KINDS = new Set(['postgres', 'mysql', 'mongodb', 'redis', 'queue', 'background_worker']);
const SECRET_VALUE_PATTERNS = [
  /=/,
  /:\/\//,
  /\bsk_(live|test)_[A-Za-z0-9]+\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/
];

/**
 * Security Rules
 * - Prohibits databases, caches, queues, and workers in public zone
 * - Flags public storage buckets under strict security
 * - Rejects hardcoded secret values inside envVars (must be key names only)
 */
function runSecurityRules(blueprint) {
  const issues = [];
  if (!blueprint || !Array.isArray(blueprint.components)) {
    return issues;
  }

  const securityTier = blueprint.requirements?.security;

  for (const comp of blueprint.components) {
    if (!comp || !comp.id) continue;

    // 1. Internal data/worker tiers must remain in private zone
    if (PRIVATE_ONLY_KINDS.has(comp.kind) && comp.zone === 'public') {
      issues.push(createIssue({
        severity: SEVERITIES.ERROR,
        code: 'SECURITY_PUBLIC_INTERNAL_COMPONENT',
        message: `Component '${comp.id}' (${comp.kind}) cannot be placed in the public zone. Move it to private.`,
        target: { type: 'component', id: comp.id, field: 'zone' },
        fix: {
          label: 'Move to private zone',
          patch: { zone: 'private' }
        }
      }));
    }

    // 2. Public storage bucket check under strict security
    if (
      comp.kind === 'storage_bucket' &&
      comp.config?.publicAccess === true &&
      securityTier === 'strict'
    ) {
      issues.push(createIssue({
        severity: SEVERITIES.WARNING,
        code: 'SECURITY_PUBLIC_STORAGE_STRICT',
        message: `Storage bucket '${comp.id}' allows publicAccess while security tier is 'strict'.`,
        target: { type: 'component', id: comp.id, field: 'config.publicAccess' },
        fix: {
          label: 'Disable public bucket access',
          patch: { config: { publicAccess: false } }
        }
      }));
    }

    // 3. Env var references must never contain inline values or credentials
    const envVars = comp.config?.envVars;
    if (Array.isArray(envVars)) {
      const suspicious = envVars.find(
        (entry) => typeof entry === 'string' && SECRET_VALUE_PATTERNS.some((re) => re.test(entry))
      );
      if (suspicious) {
        issues.push(createIssue({
          severity: SEVERITIES.ERROR,
          code: 'SECURITY_HARDCODED_SECRET',
          message: `Component '${comp.id}' contains a literal value or credential in envVars instead of a variable name reference.`,
          target: { type: 'component', id: comp.id, field: 'config.envVars' }
        }));
      }
    }
  }

  return issues;
}

module.exports = {
  runSecurityRules
};
