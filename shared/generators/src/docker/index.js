const { resolveRuntime, isSingleLineSafe } = require('./runtime-map');
const { renderDockerfile } = require('./dockerfile');
const { renderDockerCompose, renderEnvExample, renderDockerignore } = require('./compose');

const COMPUTE_KINDS = new Set(['static_frontend', 'api_service', 'background_worker']);

const dockerGenerator = {
  id: 'docker',

  supports(blueprint) {
    const issues = [];
    const components = Array.isArray(blueprint?.components) ? blueprint.components : [];

    for (const comp of components) {
      if (!comp || !comp.id) continue;

      if (COMPUTE_KINDS.has(comp.kind)) {
        const runtime = comp.config?.runtime;
        const resolved = resolveRuntime(runtime);
        if (!resolved.supported) {
          issues.push({
            severity: 'error',
            code: 'DOCKER_UNSUPPORTED_RUNTIME',
            message: `Docker generator does not support runtime '${runtime}' on component '${comp.id}'.`,
            target: { type: 'component', id: comp.id, field: 'config.runtime' }
          });
        }

        if (comp.config?.buildCommand && !isSingleLineSafe(comp.config.buildCommand)) {
          issues.push({
            severity: 'error',
            code: 'DOCKER_UNSAFE_COMMAND',
            message: `Component '${comp.id}' buildCommand contains invalid newline characters.`,
            target: { type: 'component', id: comp.id, field: 'config.buildCommand' }
          });
        }

        if (comp.config?.startCommand && !isSingleLineSafe(comp.config.startCommand)) {
          issues.push({
            severity: 'error',
            code: 'DOCKER_UNSAFE_COMMAND',
            message: `Component '${comp.id}' startCommand contains invalid newline characters.`,
            target: { type: 'component', id: comp.id, field: 'config.startCommand' }
          });
        }
      }

      if (
        (comp.kind === 'postgres' || comp.kind === 'mysql' || comp.kind === 'mongodb') &&
        comp.config?.version &&
        !/^[a-zA-Z0-9._-]+$/.test(comp.config.version)
      ) {
        issues.push({
          severity: 'error',
          code: 'DOCKER_INVALID_DB_VERSION',
          message: `Database '${comp.id}' version '${comp.config.version}' contains invalid characters.`,
          target: { type: 'component', id: comp.id, field: 'config.version' }
        });
      }
    }

    return {
      supported: issues.length === 0,
      issues
    };
  },

  generate(blueprint, { deployOrder }) {
    const files = [];

    for (const comp of deployOrder.components) {
      if (COMPUTE_KINDS.has(comp.kind)) {
        files.push({
          path: `docker/Dockerfile.${comp.id}`,
          role: 'execute',
          content: renderDockerfile(comp, blueprint)
        });
      }
    }

    files.push(
      {
        path: 'docker/docker-compose.yml',
        role: 'execute',
        content: renderDockerCompose(blueprint, deployOrder)
      },
      {
        path: 'docker/.env.example',
        role: 'deliver',
        content: renderEnvExample(blueprint)
      },
      {
        path: 'docker/.dockerignore',
        role: 'deliver',
        content: renderDockerignore()
      }
    );

    const steps = [
      {
        id: 'docker_compose_up',
        action: 'docker_compose_up',
        workingDir: 'docker',
        requiresConfirmation: false
      }
    ];

    return { files, steps };
  }
};

module.exports = {
  dockerGenerator
};
