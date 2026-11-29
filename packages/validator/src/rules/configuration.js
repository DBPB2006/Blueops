const { createIssue, SEVERITIES } = require('../issues');

/**
 * Configuration Rules
 * - Validates replica bounds (min <= max)
 * - Validates API port and healthCheck path formatting
 * - Ensures PostgreSQL backup policy is enabled for production/strict tiers
 */
function runConfigurationRules(blueprint) {
  const issues = [];
  if (!blueprint || !Array.isArray(blueprint.components)) {
    return issues;
  }

  const securityTier = blueprint.requirements?.security;
  const availabilityTier = blueprint.requirements?.availability;

  for (const comp of blueprint.components) {
    if (!comp || !comp.id) continue;

    // 1. Replica bounds
    if (comp.replicas && typeof comp.replicas === 'object') {
      const { min, max } = comp.replicas;
      if (typeof min === 'number' && typeof max === 'number' && min > max) {
        issues.push(createIssue({
          severity: SEVERITIES.ERROR,
          code: 'CONFIG_INVALID_REPLICA_BOUNDS',
          message: `Component '${comp.id}' has replicas.min (${min}) greater than replicas.max (${max}).`,
          target: { type: 'component', id: comp.id, field: 'replicas' },
          fix: {
            label: `Set max replicas to ${min}`,
            patch: { replicas: { min, max: min } }
          }
        }));
      }
    }

    // 2. API service port and healthPath
    if (comp.kind === 'api_service' && comp.config) {
      const { port, healthPath } = comp.config;
      if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
        issues.push(createIssue({
          severity: SEVERITIES.ERROR,
          code: 'CONFIG_INVALID_API_PORT',
          message: `API service '${comp.id}' must define a valid port between 1 and 65535.`,
          target: { type: 'component', id: comp.id, field: 'config.port' },
          fix: {
            label: 'Set default port to 5000',
            patch: { config: { port: 5000 } }
          }
        }));
      }

      if (typeof healthPath !== 'string' || !healthPath.startsWith('/')) {
        issues.push(createIssue({
          severity: SEVERITIES.ERROR,
          code: 'CONFIG_INVALID_HEALTH_PATH',
          message: `API service '${comp.id}' healthPath must start with '/'.`,
          target: { type: 'component', id: comp.id, field: 'config.healthPath' },
          fix: {
            label: 'Set healthPath to /health',
            patch: { config: { healthPath: '/health' } }
          }
        }));
      }
    }

    // 3. Postgres backup policy
    if (comp.kind === 'postgres' && comp.config?.backup) {
      if (comp.config.backup.enabled === false) {
        const isCritical = securityTier === 'strict' || availabilityTier === 'survive_server_failure';
        issues.push(createIssue({
          severity: isCritical ? SEVERITIES.ERROR : SEVERITIES.WARNING,
          code: 'CONFIG_BACKUP_DISABLED',
          message: `Database '${comp.id}' has automated backups disabled.`,
          target: { type: 'component', id: comp.id, field: 'config.backup.enabled' },
          fix: {
            label: 'Enable 7-day automated backups',
            patch: { config: { backup: { enabled: true, retentionDays: 7 } } }
          }
        }));
      }
    }
  }

  return issues;
}

module.exports = {
  runConfigurationRules
};
