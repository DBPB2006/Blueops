const { createIssue, SEVERITIES } = require('../issues');

/**
 * Requirements-Consistency Rules
 * Verifies that component sizing and topology satisfy the user's declared
 * availability, budget, and expectedUsers tiers.
 */
function runRequirementsRules(blueprint) {
  const issues = [];
  if (!blueprint || typeof blueprint !== 'object') {
    return issues;
  }

  const req = blueprint.requirements;
  const components = Array.isArray(blueprint.components) ? blueprint.components : [];
  if (!req || components.length === 0) {
    return issues;
  }

  const blueprintId = blueprint.projectId || 'blueprint';

  for (const comp of components) {
    if (!comp || !comp.id) continue;

    // 1. High availability requires at least 2 replicas on scalable services
    if (
      req.availability === 'survive_server_failure' &&
      (comp.kind === 'api_service' || comp.kind === 'background_worker') &&
      comp.replicas &&
      typeof comp.replicas.min === 'number' &&
      comp.replicas.min < 2
    ) {
      const currentMax = typeof comp.replicas.max === 'number' ? comp.replicas.max : 2;
      issues.push(createIssue({
        severity: SEVERITIES.ERROR,
        code: 'REQUIREMENTS_HA_SINGLE_REPLICA',
        message: `Component '${comp.id}' has min replicas = ${comp.replicas.min}, which violates 'survive_server_failure'. At least 2 replicas are required.`,
        target: { type: 'component', id: comp.id, field: 'replicas.min' },
        fix: {
          label: 'Increase min replicas to 2',
          patch: {
            replicas: {
              min: 2,
              max: Math.max(2, currentMax)
            }
          }
        }
      }));
    }

    // 2. Low budget warning when over-provisioned beyond minimum HA baseline
    if (
      req.budget === 'low' &&
      comp.replicas &&
      typeof comp.replicas.min === 'number' &&
      comp.replicas.min >= 3
    ) {
      issues.push(createIssue({
        severity: SEVERITIES.WARNING,
        code: 'REQUIREMENTS_HIGH_REPLICAS_LOW_BUDGET',
        message: `Component '${comp.id}' requests ${comp.replicas.min} minimum replicas while budget tier is 'low'.`,
        target: { type: 'component', id: comp.id, field: 'replicas.min' },
        fix: {
          label: 'Reduce min replicas to 2',
          patch: {
            replicas: {
              min: 2,
              max: Math.max(2, comp.replicas.max || 2)
            }
          }
        }
      }));
    }
  }

  // 3. High expected traffic advisory when database exists without a cache
  if (req.expectedUsers === 'high') {
    const hasApi = components.some((c) => c && c.kind === 'api_service');
    const hasDb = components.some(
      (c) => c && (c.kind === 'postgres' || c.kind === 'mysql' || c.kind === 'mongodb')
    );
    const hasCache = components.some((c) => c && c.kind === 'redis');

    if (hasApi && hasDb && !hasCache) {
      issues.push(createIssue({
        severity: SEVERITIES.INFO,
        code: 'REQUIREMENTS_HIGH_TRAFFIC_NO_CACHE',
        message: "Expected users tier is 'high' with a database component, but no Redis cache is configured.",
        target: { type: 'blueprint', id: blueprintId, field: 'components' }
      }));
    }
  }

  // 4. Background worker without a message queue advisory
  const workers = components.filter((c) => c && c.kind === 'background_worker');
  const hasQueue = components.some((c) => c && c.kind === 'queue');
  if (workers.length > 0 && !hasQueue) {
    issues.push(createIssue({
      severity: SEVERITIES.WARNING,
      code: 'REQUIREMENTS_WORKER_NO_QUEUE',
      message: `Background worker '${workers[0].id}' is present without a message queue component.`,
      target: { type: 'component', id: workers[0].id }
    }));
  }

  return issues;
}

module.exports = {
  runRequirementsRules
};
