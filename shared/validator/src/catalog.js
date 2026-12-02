const { createIssue, SEVERITIES } = require('./issues');

/**
 * Deterministic Capability Catalog
 * Defines allowed deployment strategies, supported targets/components,
 * and architectural constraints for operational requirement tiers.
 *
 * AI may only propose strategies permitted by this catalog.
 */

const ALL_COMPONENT_KINDS = Object.freeze([
  'static_frontend',
  'api_service',
  'background_worker',
  'postgres',
  'mysql',
  'mongodb',
  'redis',
  'queue',
  'storage_bucket'
]);

const CAPABILITY_CATALOG = Object.freeze({
  single_container: Object.freeze({
    id: 'single_container',
    label: 'Simple Single Server',
    description: 'Runs your app on one server for the lowest cost. Best for small projects where brief restarts are okay.',
    allowedAvailability: Object.freeze(['single_instance']),
    allowedBudgets: Object.freeze(['low', 'moderate', 'unconstrained']),
    supportedTargets: Object.freeze(['docker', 'terraform-aws']),
    supportedComponentKinds: ALL_COMPONENT_KINDS,
    minReplicas: 1,
    maxReplicas: 2,
    requiresLoadBalancer: false
  }),
  static_plus_api: Object.freeze({
    id: 'static_plus_api',
    label: 'Website + Backend Server',
    description: 'Keeps your public website and backend server cleanly separated, with your database safely kept private.',
    allowedAvailability: Object.freeze(['single_instance', 'survive_server_failure']),
    allowedBudgets: Object.freeze(['low', 'moderate', 'unconstrained']),
    supportedTargets: Object.freeze(['docker', 'terraform-aws']),
    supportedComponentKinds: ALL_COMPONENT_KINDS,
    minReplicas: 1,
    maxReplicas: 6,
    requiresLoadBalancer: false
  }),
  containers_behind_lb: Object.freeze({
    id: 'containers_behind_lb',
    label: 'Always-Online Auto-Scaling',
    description: 'Runs multiple backup copies behind a shared web address so your app stays online even if a server restarts.',
    allowedAvailability: Object.freeze(['single_instance', 'survive_server_failure']),
    allowedBudgets: Object.freeze(['low', 'moderate', 'unconstrained']),
    supportedTargets: Object.freeze(['docker', 'terraform-aws']),
    supportedComponentKinds: ALL_COMPONENT_KINDS,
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

  if (Array.isArray(blueprint.targets)) {
    for (const target of blueprint.targets) {
      if (!entry.supportedTargets.includes(target)) {
        issues.push(createIssue({
          severity: SEVERITIES.ERROR,
          code: 'CATALOG_STRATEGY_TARGET_MISMATCH',
          message: `Strategy '${entry.id}' does not support target '${target}'.`,
          target: { type: 'blueprint', id: targetId, field: 'targets' }
        }));
      }
    }
  }

  const components = Array.isArray(blueprint.components) ? blueprint.components : [];
  for (const comp of components) {
    if (!comp || !comp.id) continue;
    if (!entry.supportedComponentKinds.includes(comp.kind)) {
      issues.push(createIssue({
        severity: SEVERITIES.ERROR,
        code: 'CATALOG_STRATEGY_COMPONENT_MISMATCH',
        message: `Strategy '${entry.id}' does not support component kind '${comp.kind}'.`,
        target: { type: 'component', id: comp.id, field: 'kind' }
      }));
    }

    if (comp.replicas && typeof comp.replicas.min === 'number' && typeof comp.replicas.max === 'number') {
      if (comp.replicas.min > entry.maxReplicas) {
        issues.push(createIssue({
          severity: SEVERITIES.ERROR,
          code: 'CATALOG_STRATEGY_REPLICA_EXCEEDS_MAX',
          message: `Component '${comp.id}' requests min replicas = ${comp.replicas.min}, which exceeds '${entry.id}' limit (${entry.maxReplicas}).`,
          target: { type: 'component', id: comp.id, field: 'replicas.min' }
        }));
      } else if (comp.replicas.max > entry.maxReplicas) {
        issues.push(createIssue({
          severity: SEVERITIES.WARNING,
          code: 'CATALOG_STRATEGY_MAX_REPLICA_WARNING',
          message: `Component '${comp.id}' max replicas (${comp.replicas.max}) exceeds recommended ceiling (${entry.maxReplicas}) for '${entry.id}'.`,
          target: { type: 'component', id: comp.id, field: 'replicas.max' }
        }));
      }

      if (comp.replicas.min < entry.minReplicas) {
        issues.push(createIssue({
          severity: req?.availability === 'survive_server_failure' ? SEVERITIES.ERROR : SEVERITIES.WARNING,
          code: 'CATALOG_STRATEGY_BELOW_MIN_REPLICAS',
          message: `Strategy '${entry.id}' expects at least ${entry.minReplicas} replicas on '${comp.id}'.`,
          target: { type: 'component', id: comp.id, field: 'replicas.min' },
          fix: {
            label: `Set min replicas to ${entry.minReplicas}`,
            patch: {
              replicas: {
                min: entry.minReplicas,
                max: Math.max(entry.minReplicas, comp.replicas.max)
              }
            }
          }
        }));
      }
    }
  }

  return issues;
}

module.exports = {
  CAPABILITY_CATALOG,
  getAllowedStrategies,
  validateStrategyAgainstCatalog
};
