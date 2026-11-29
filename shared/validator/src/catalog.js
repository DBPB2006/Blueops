const { createIssue, SEVERITIES } = require('./issues');

/**
 * Deterministic Capability Catalog
 * Defines allowed deployment strategies and architectural constraints
 * for operational requirement tiers.
 *
 * AI may only propose strategies permitted by this catalog.
 */

const CAPABILITY_CATALOG = Object.freeze({
  single_container: Object.freeze({
    id: 'single_container',
    label: 'Single Container Service',
    description: 'Single compute instance suited for low traffic and low budget without zero-downtime guarantees.',
    allowedAvailability: Object.freeze(['single_instance']),
    allowedBudgets: Object.freeze(['low', 'moderate', 'unconstrained']),
    minReplicas: 1,
    maxReplicas: 2,
    requiresLoadBalancer: false
  }),
  static_plus_api: Object.freeze({
    id: 'static_plus_api',
    label: 'Static Frontend + Managed API',
    description: 'Static SPA served publicly backed by a containerized API service and private database.',
    allowedAvailability: Object.freeze(['single_instance', 'survive_server_failure']),
    allowedBudgets: Object.freeze(['low', 'moderate', 'unconstrained']),
    minReplicas: 1,
    maxReplicas: 6,
    requiresLoadBalancer: false
  }),
  containers_behind_lb: Object.freeze({
    id: 'containers_behind_lb',
    label: 'Redundant Containers Behind Load Balancer',
    description: 'Multi-replica containerized services behind an application load balancer with private data tier.',
    allowedAvailability: Object.freeze(['single_instance', 'survive_server_failure']),
    allowedBudgets: Object.freeze(['low', 'moderate', 'unconstrained']),
    minReplicas: 2,
    maxReplicas: 10,
    requiresLoadBalancer: true
  })
});

/**
 * Returns all strategies permitted by the catalog for the given requirements.
 *
 * @param {object} requirements
 * @returns {Array<object>}
 */
function getAllowedStrategies(requirements) {
  if (!requirements || typeof requirements !== 'object') {
    return Object.values(CAPABILITY_CATALOG);
  }

  return Object.values(CAPABILITY_CATALOG).filter((entry) => {
    if (requirements.availability && !entry.allowedAvailability.includes(requirements.availability)) {
      return false;
    }
    if (requirements.budget && !entry.allowedBudgets.includes(requirements.budget)) {
      return false;
    }
    return true;
  });
}

/**
 * Checks whether a strategy declared on a Blueprint is permitted by the catalog.
 */
function validateStrategyAgainstCatalog(blueprint) {
  const issues = [];
  if (!blueprint || !blueprint.strategy) {
    return issues;
  }

  const targetId = blueprint.projectId || 'blueprint';
  const entry = CAPABILITY_CATALOG[blueprint.strategy];

  if (!entry) {
    issues.push(createIssue({
      severity: SEVERITIES.ERROR,
      code: 'CATALOG_UNKNOWN_STRATEGY',
      message: `Deployment strategy '${blueprint.strategy}' is not in the BlueOps capability catalog.`,
      target: { type: 'blueprint', id: targetId, field: 'strategy' }
    }));
    return issues;
  }

  const req = blueprint.requirements;
  if (req && req.availability && !entry.allowedAvailability.includes(req.availability)) {
    const fallback = getAllowedStrategies(req)[0];
    issues.push(createIssue({
      severity: SEVERITIES.ERROR,
      code: 'CATALOG_STRATEGY_AVAILABILITY_MISMATCH',
      message: `Strategy '${entry.id}' does not support availability requirement '${req.availability}'.`,
      target: { type: 'blueprint', id: targetId, field: 'strategy' },
      ...(fallback ? {
        fix: {
          label: `Switch strategy to ${fallback.id}`,
          patch: { strategy: fallback.id }
        }
      } : {})
    }));
  }

  return issues;
}

module.exports = {
  CAPABILITY_CATALOG,
  getAllowedStrategies,
  validateStrategyAgainstCatalog
};
