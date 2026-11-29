const { ExecutionJobStepSchema } = require('@blueops/schema');
const {
  DEFAULT_TARGETS,
  assertValidPlugin,
  computeDeployOrder,
  finalizeArtifacts
} = require('./interface');

/**
 * Creates a deterministic registry of BlueOps generator plugins.
 */
function createGeneratorRegistry(initialPlugins = []) {
  const plugins = new Map();

  function register(plugin) {
    assertValidPlugin(plugin);
    if (plugins.has(plugin.id)) {
      throw new Error(`Generator '${plugin.id}' is already registered`);
    }
    plugins.set(plugin.id, plugin);
    return plugin;
  }

  for (const plugin of initialPlugins) {
    register(plugin);
  }

  function has(id) {
    return plugins.has(id);
  }

  function get(id) {
    return plugins.get(id) || null;
  }

  function list() {
    return Array.from(plugins.values()).sort((a, b) => a.id.localeCompare(b.id));
  }

  function resolveTargets(blueprint) {
    const raw = Array.isArray(blueprint?.targets) && blueprint.targets.length > 0
      ? blueprint.targets
      : DEFAULT_TARGETS;
    return Array.from(new Set(raw)).sort((a, b) => a.localeCompare(b));
  }

  /**
   * Evaluates `supports(blueprint)` across all resolved targets for a Blueprint.
   * Compatible directly with @blueops/validator's compatibility rules.
   */
  function checkCompatibility(blueprint) {
    const targets = resolveTargets(blueprint);
    const issues = [];

    for (const target of targets) {
      const plugin = plugins.get(target);
      if (!plugin) {
        issues.push({
          severity: 'error',
          code: 'GENERATOR_NOT_REGISTERED',
          message: `No generator plugin is registered for target '${target}'.`,
          target: { type: 'blueprint', id: blueprint?.projectId || 'blueprint', field: 'targets' }
        });
        continue;
      }

      const supportResult = plugin.supports(blueprint);
      if (supportResult && supportResult.supported === false) {
        if (Array.isArray(supportResult.issues) && supportResult.issues.length > 0) {
          issues.push(...supportResult.issues);
        } else {
          issues.push({
            severity: 'error',
            code: 'COMPATIBILITY_GENERATOR_REJECTED',
            message: supportResult.reason || `Blueprint is not supported by generator '${target}'.`,
            target: { type: 'blueprint', id: blueprint?.projectId || 'blueprint' }
          });
        }
      }
    }

    return {
      supported: issues.every((i) => i.severity !== 'error'),
      targets,
      issues
    };
  }

  /**
   * Generates deterministic artifacts and steps for a single target.
   */
  function generateForTarget(targetId, blueprint, options = {}) {
    const plugin = plugins.get(targetId);
    if (!plugin) {
      const err = new Error(`Generator '${targetId}' is not registered`);
      err.code = 'GENERATOR_NOT_REGISTERED';
      throw err;
    }

    const supportResult = plugin.supports(blueprint);
    if (supportResult && supportResult.supported === false) {
      const err = new Error(`Generator '${targetId}' does not support this Blueprint`);
      err.code = 'GENERATOR_UNSUPPORTED_BLUEPRINT';
      err.issues = supportResult.issues || [];
      throw err;
    }

    const deployOrder = options.deployOrder || computeDeployOrder(blueprint);
    const rawOutput = plugin.generate(blueprint, { ...options, deployOrder });

    const rawFiles = Array.isArray(rawOutput) ? rawOutput : rawOutput?.files;
    const rawSteps = Array.isArray(rawOutput?.steps) ? rawOutput.steps : [];

    const files = finalizeArtifacts(rawFiles, targetId);
    const steps = rawSteps.map((step) => ExecutionJobStepSchema.parse(step));

    return {
      target: targetId,
      deployOrder,
      files,
      steps
    };
  }

  /**
   * Runs compatibility checks, resolves provisioning order, and executes all
   * requested target generators deterministically.
   */
  function generateAll(blueprint, options = {}) {
    const compatibility = checkCompatibility(blueprint);
    if (!compatibility.supported) {
      const err = new Error('Blueprint failed generator compatibility checks');
      err.code = 'GENERATOR_UNSUPPORTED_BLUEPRINT';
      err.issues = compatibility.issues;
      throw err;
    }

    const deployOrder = computeDeployOrder(blueprint);
    const targetResults = {};
    const allFiles = [];
    const stepsByTarget = {};

    for (const target of compatibility.targets) {
      const result = generateForTarget(target, blueprint, { ...options, deployOrder });
      targetResults[target] = result;
      allFiles.push(...result.files);
      stepsByTarget[target] = result.steps;
    }

    allFiles.sort((a, b) => {
      const targetDiff = a.target.localeCompare(b.target);
      return targetDiff !== 0 ? targetDiff : a.path.localeCompare(b.path);
    });

    return {
      projectId: blueprint.projectId,
      version: blueprint.version,
      targets: compatibility.targets,
      deployOrder,
      targetResults,
      files: allFiles,
      stepsByTarget
    };
  }

  return {
    register,
    has,
    get,
    list,
    resolveTargets,
    checkCompatibility,
    generateForTarget,
    generateAll
  };
}

module.exports = {
  createGeneratorRegistry
};
