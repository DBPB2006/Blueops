const { SEVERITIES, createIssue, summarizeIssues } = require('./issues');
const {
  CAPABILITY_CATALOG,
  getAllowedStrategies,
  validateStrategyAgainstCatalog
} = require('./catalog');
const { runStructuralRules } = require('./rules/structural');
const { runDependencyRules } = require('./rules/dependency');
const { runSecurityRules } = require('./rules/security');
const { runConfigurationRules } = require('./rules/configuration');
const { runRequirementsRules } = require('./rules/requirements');
const { runCompatibilityRules, SUPPORTED_TARGETS } = require('./rules/compatibility');

/**
 * Drops generic STRUCTURAL_SCHEMA_VIOLATION errors when a specific domain rule
 * (security, configuration, dependency, requirements, compatibility) already reported
 * an error on the exact same target + field.
 */
function suppressShadowedSchemaErrors(issues) {
  const specificErrorTargets = new Set();
  for (const issue of issues) {
    if (issue.severity === SEVERITIES.ERROR && issue.code !== 'STRUCTURAL_SCHEMA_VIOLATION') {
      specificErrorTargets.add(`${issue.target.type}::${issue.target.id}::${issue.target.field || ''}`);
    }
  }

  return issues.filter((issue) => {
    if (issue.code !== 'STRUCTURAL_SCHEMA_VIOLATION') return true;
    const key = `${issue.target.type}::${issue.target.id}::${issue.target.field || ''}`;
    return !specificErrorTargets.has(key);
  });
}

/**
 * Validates a Blueprint purely and deterministically across all 6 rule categories.
 * Runs identically in both Node.js (apps/api) and browsers (apps/web).
 *
 * @param {object} blueprint
 * @param {object} [options]
 * @param {Array<object>} [options.generators] - Optional generator plugins exposing supports(blueprint)
 * @param {Array<Function>} [options.extraRules] - Optional custom rule functions returning issues[]
 * @returns {{ valid: boolean, errorCount: number, warningCount: number, infoCount: number, errors: Array, warnings: Array, infos: Array, issues: Array }}
 */
function validateBlueprint(blueprint, options = {}) {
  const structuralIssues = runStructuralRules(blueprint);

  // If blueprint isn't even a non-null plain object, return early
  if (!blueprint || typeof blueprint !== 'object' || Array.isArray(blueprint)) {
    return summarizeIssues(structuralIssues);
  }

  const allIssues = [
    ...structuralIssues,
    ...runDependencyRules(blueprint),
    ...runSecurityRules(blueprint),
    ...runConfigurationRules(blueprint),
    ...runRequirementsRules(blueprint),
    ...validateStrategyAgainstCatalog(blueprint),
    ...runCompatibilityRules(blueprint, options)
  ];

  if (Array.isArray(options.extraRules)) {
    for (const ruleFn of options.extraRules) {
      if (typeof ruleFn === 'function') {
        const extra = ruleFn(blueprint);
        if (Array.isArray(extra)) {
          allIssues.push(...extra);
        }
      }
    }
  }

  return summarizeIssues(suppressShadowedSchemaErrors(allIssues));
}

module.exports = {
  SEVERITIES,
  CAPABILITY_CATALOG,
  SUPPORTED_TARGETS,
  createIssue,
  summarizeIssues,
  getAllowedStrategies,
  validateStrategyAgainstCatalog,
  validateBlueprint,
  runStructuralRules,
  runDependencyRules,
  runSecurityRules,
  runConfigurationRules,
  runRequirementsRules,
  runCompatibilityRules
};
