const { BlueprintSchema } = require('@blueops/schema');
const { createIssue, SEVERITIES } = require('../issues');

/**
 * Maps a Zod path array onto a standardized BlueOps target descriptor.
 */
function resolveZodTarget(blueprint, path) {
  const blueprintId = (blueprint && blueprint.projectId) || 'blueprint';
  if (!Array.isArray(path) || path.length === 0) {
    return { type: 'blueprint', id: blueprintId };
  }

  if (path[0] === 'components' && typeof path[1] === 'number') {
    const comp = Array.isArray(blueprint?.components) ? blueprint.components[path[1]] : null;
    const compId = (comp && comp.id) ? comp.id : `component_${path[1]}`;
    const field = path.slice(2).join('.');
    return {
      type: 'component',
      id: compId,
      ...(field ? { field } : {})
    };
  }

  if (path[0] === 'connections' && typeof path[1] === 'number') {
    const conn = Array.isArray(blueprint?.connections) ? blueprint.connections[path[1]] : null;
    const connId = (conn && conn.id) ? conn.id : `connection_${path[1]}`;
    const field = path.slice(2).join('.');
    return {
      type: 'connection',
      id: connId,
      ...(field ? { field } : {})
    };
  }

  return {
    type: 'blueprint',
    id: blueprintId,
    field: path.join('.')
  };
}

/**
 * Structural Rules
 * - Validates canonical BlueprintSchema contract
 * - Ensures at least one public entrypoint exists
 */
function runStructuralRules(blueprint) {
  const issues = [];
  const blueprintId = (blueprint && blueprint.projectId) || 'blueprint';

  if (!blueprint || typeof blueprint !== 'object' || Array.isArray(blueprint)) {
    issues.push(createIssue({
      severity: SEVERITIES.ERROR,
      code: 'STRUCTURAL_INVALID_BLUEPRINT',
      message: 'Blueprint must be a valid JSON object.',
      target: { type: 'blueprint', id: 'blueprint' }
    }));
    return issues;
  }

  const parsed = BlueprintSchema.safeParse(blueprint);
  if (!parsed.success) {
    for (const zIssue of parsed.error.issues) {
      issues.push(createIssue({
        severity: SEVERITIES.ERROR,
        code: 'STRUCTURAL_SCHEMA_VIOLATION',
        message: zIssue.message,
        target: resolveZodTarget(blueprint, zIssue.path)
      }));
    }
  }

  const components = Array.isArray(blueprint.components) ? blueprint.components : [];
  if (components.length > 0) {
    const hasPublicEntrypoint = components.some(
      (c) => c && (c.kind === 'static_frontend' || (c.kind === 'api_service' && c.zone === 'public'))
    );

    if (!hasPublicEntrypoint) {
      issues.push(createIssue({
        severity: SEVERITIES.ERROR,
        code: 'STRUCTURAL_NO_PUBLIC_ENTRYPOINT',
        message: 'Architecture must expose at least one public entrypoint (static_frontend or public api_service).',
        target: { type: 'blueprint', id: blueprintId, field: 'components' }
      }));
    }

    const frontends = components.filter((c) => c && c.kind === 'static_frontend');
    if (frontends.length > 1) {
      issues.push(createIssue({
        severity: SEVERITIES.INFO,
        code: 'STRUCTURAL_MULTIPLE_FRONTENDS',
        message: `Primary frontend '${frontends[0].id}' serves '/'; additional static frontends (${frontends.slice(1).map((f) => f.id).join(', ')}) route via '/<id>/*' on the ALB.`,
        target: { type: 'blueprint', id: blueprintId, field: 'components' }
      }));
    }
  }

  return issues;
}

module.exports = {
  runStructuralRules
};
