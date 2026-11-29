const { createIssue, SEVERITIES } = require('../issues');

const SUPPORTED_TARGETS = new Set(['docker', 'terraform-aws']);

/**
 * Deployment & Generator Compatibility Rules
 * Evaluates declared targets and any injected generator `supports(blueprint)` plugins
 * without creating circular dependencies between validator and generators.
 */
function runCompatibilityRules(blueprint, options = {}) {
  const issues = [];
  if (!blueprint || typeof blueprint !== 'object') {
    return issues;
  }

  const blueprintId = blueprint.projectId || 'blueprint';

  // 1. Validate optional targets array if specified
  if (Array.isArray(blueprint.targets)) {
    for (const target of blueprint.targets) {
      if (!SUPPORTED_TARGETS.has(target)) {
        issues.push(createIssue({
          severity: SEVERITIES.ERROR,
          code: 'COMPATIBILITY_UNSUPPORTED_TARGET',
          message: `Target '${target}' is not a supported BlueOps generator target.`,
          target: { type: 'blueprint', id: blueprintId, field: 'targets' }
        }));
      }
    }
  }

  // 2. Run injected generator supports(blueprint) checks (e.g., from @blueops/generators)
  const generators = Array.isArray(options.generators) ? options.generators : [];
  for (const gen of generators) {
    if (!gen || typeof gen.supports !== 'function') continue;

    const result = gen.supports(blueprint);
    if (result && result.supported === false) {
      const reasons = Array.isArray(result.issues) && result.issues.length > 0
        ? result.issues
        : [{ message: result.reason || `Blueprint is not supported by generator '${gen.id || 'unknown'}'.` }];

      for (const r of reasons) {
        if (r && r.severity && r.code && r.target) {
          issues.push(createIssue(r));
        } else {
          issues.push(createIssue({
            severity: SEVERITIES.ERROR,
            code: 'COMPATIBILITY_GENERATOR_REJECTED',
            message: typeof r === 'string' ? r : (r.message || `Generator '${gen.id || 'unknown'}' rejected blueprint.`),
            target: (r && r.target) || { type: 'blueprint', id: blueprintId }
          }));
        }
      }
    }
  }

  return issues;
}

module.exports = {
  SUPPORTED_TARGETS,
  runCompatibilityRules
};
