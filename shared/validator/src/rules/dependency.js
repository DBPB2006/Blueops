const {
  validateConnectionReferences,
  detectCycles,
  detectDependencyCycles,
  getDisconnectedComponents
} = require('@blueops/graph');
const { createIssue, SEVERITIES } = require('../issues');

/**
 * Dependency & Graph Rules
 * Uses @blueops/graph purely for dangling references, self-loops,
 * connection/dependsOn cycles, and disconnected components.
 */
function runDependencyRules(blueprint) {
  const issues = [];
  if (!blueprint || typeof blueprint !== 'object') {
    return issues;
  }

  const components = Array.isArray(blueprint.components) ? blueprint.components : [];
  const connections = Array.isArray(blueprint.connections) ? blueprint.connections : [];
  const blueprintId = blueprint.projectId || 'blueprint';

  // 1. Connection endpoint reference integrity
  const refCheck = validateConnectionReferences(blueprint);
  for (const missing of refCheck.missingReferences) {
    issues.push(createIssue({
      severity: SEVERITIES.ERROR,
      code: 'DEPENDENCY_MISSING_TARGET',
      message: missing.message,
      target: {
        type: 'connection',
        id: missing.connectionId,
        field: missing.field
      }
    }));
  }

  for (const dupId of refCheck.duplicateComponentIds) {
    issues.push(createIssue({
      severity: SEVERITIES.ERROR,
      code: 'DEPENDENCY_DUPLICATE_COMPONENT_ID',
      message: `Duplicate component ID '${dupId}' makes graph relationships ambiguous.`,
      target: { type: 'component', id: dupId, field: 'id' }
    }));
  }

  for (const dupConnId of refCheck.duplicateConnectionIds) {
    issues.push(createIssue({
      severity: SEVERITIES.ERROR,
      code: 'DEPENDENCY_DUPLICATE_CONNECTION_ID',
      message: `Duplicate connection ID '${dupConnId}' found.`,
      target: { type: 'connection', id: dupConnId, field: 'id' }
    }));
  }

  // 2. Self-connections (from === to)
  for (let i = 0; i < connections.length; i++) {
    const conn = connections[i];
    if (conn && conn.from && conn.to && conn.from === conn.to) {
      issues.push(createIssue({
        severity: SEVERITIES.ERROR,
        code: 'DEPENDENCY_SELF_CONNECTION',
        message: `Component '${conn.from}' cannot connect to itself (connection '${conn.id || i}').`,
        target: { type: 'connection', id: conn.id || `connection_${i}`, field: 'to' }
      }));
    }
  }

  // 3. Communication graph cycle detection
  const connCycles = detectCycles(blueprint);
  if (connCycles.hasCycle) {
    const cycleDesc = connCycles.cycles.length > 0
      ? connCycles.cycles.map((c) => c.join(' -> ')).join('; ')
      : 'Circular connection loop detected';
    issues.push(createIssue({
      severity: SEVERITIES.ERROR,
      code: 'DEPENDENCY_CONNECTION_CYCLE',
      message: `Circular communication dependency detected: ${cycleDesc}.`,
      target: { type: 'blueprint', id: blueprintId, field: 'connections' }
    }));
  }

  // 4. Explicit deployment dependsOn cycle detection
  const depCycles = detectDependencyCycles(blueprint);
  if (depCycles.hasCycle) {
    const cycleDesc = depCycles.cycles.length > 0
      ? depCycles.cycles.map((c) => c.join(' -> ')).join('; ')
      : 'Circular dependsOn loop detected';
    issues.push(createIssue({
      severity: SEVERITIES.ERROR,
      code: 'DEPENDENCY_DEPENDS_ON_CYCLE',
      message: `Circular deployment dependency (dependsOn) detected: ${cycleDesc}.`,
      target: { type: 'blueprint', id: blueprintId, field: 'components' }
    }));
  }

  // 5. Disconnected components (warning when architecture has multiple components)
  if (components.length > 1) {
    const isolated = getDisconnectedComponents(blueprint);
    for (const compId of isolated) {
      issues.push(createIssue({
        severity: SEVERITIES.WARNING,
        code: 'DEPENDENCY_DISCONNECTED_COMPONENT',
        message: `Component '${compId}' has no incoming or outgoing connections.`,
        target: { type: 'component', id: compId }
      }));
    }
  }

  return issues;
}

module.exports = {
  runDependencyRules
};
