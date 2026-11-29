const crypto = require('node:crypto');
const {
  ExecutionJobTargetSchema,
  ExecutionJobArtifactSchema,
  isSafeRelativePath
} = require('@blueops/schema');
const {
  getDependencyDeployOrder,
  getDependencyOrder
} = require('@blueops/graph');

const DEFAULT_TARGETS = Object.freeze(['docker', 'terraform-aws']);

/**
 * Validates that a generator plugin conforms to the BlueOps generator contract.
 */
function assertValidPlugin(plugin) {
  if (!plugin || typeof plugin !== 'object') {
    throw new TypeError('Generator plugin must be an object');
  }

  const targetResult = ExecutionJobTargetSchema.safeParse(plugin.id);
  if (!targetResult.success) {
    throw new TypeError(
      `Generator plugin id '${plugin.id}' must be one of: ${ExecutionJobTargetSchema.options.join(', ')}`
    );
  }

  if (typeof plugin.supports !== 'function') {
    throw new TypeError(`Generator '${plugin.id}' must implement supports(blueprint)`);
  }

  if (typeof plugin.generate !== 'function') {
    throw new TypeError(`Generator '${plugin.id}' must implement generate(blueprint, options)`);
  }

  return plugin;
}

/**
 * Computes deterministic SHA-256 hex digest using normalized LF line endings.
 */
function sha256Hex(content) {
  const normalized = String(content).replace(/\r\n/g, '\n');
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

/**
 * Computes deterministic component provisioning order (prerequisites first)
 * using explicit `dependsOn` declarations when present, otherwise falling back
 * to the directed communication graph (`connections`).
 */
function computeDeployOrder(blueprint) {
  const components = Array.isArray(blueprint?.components) ? blueprint.components : [];
  const componentMap = new Map(components.map((c) => [c.id, c]));

  const hasExplicitDependsOn = components.some(
    (c) => Array.isArray(c.dependsOn) && c.dependsOn.length > 0
  );

  const result = hasExplicitDependsOn
    ? getDependencyDeployOrder(blueprint)
    : getDependencyOrder(blueprint);

  if (!result.success || !Array.isArray(result.order)) {
    const cycleInfo = Array.isArray(result.cycles) && result.cycles.length > 0
      ? result.cycles.map((c) => c.join(' -> ')).join('; ')
      : 'Dependency cycle detected';
    const err = new Error(`Cannot compute deployment order: ${cycleInfo}`);
    err.code = 'GENERATOR_CYCLE_ERROR';
    err.details = result;
    throw err;
  }

  return {
    source: hasExplicitDependsOn ? 'dependsOn' : 'connections',
    order: result.order,
    components: result.order.map((id) => componentMap.get(id)).filter(Boolean)
  };
}

/**
 * Validates, hashes, and deterministically sorts emitted artifact files.
 */
function finalizeArtifacts(rawFiles, target) {
  if (!Array.isArray(rawFiles)) {
    throw new TypeError(`Generator '${target}' must return an array of files`);
  }

  const seenPaths = new Set();
  const finalized = rawFiles.map((file, idx) => {
    if (!file || typeof file !== 'object') {
      throw new TypeError(`Generator '${target}' emitted invalid file at index ${idx}`);
    }

    if (!isSafeRelativePath(file.path)) {
      throw new Error(`Unsafe artifact path '${file.path}' emitted by generator '${target}'`);
    }

    if (seenPaths.has(file.path)) {
      throw new Error(`Duplicate artifact path '${file.path}' emitted by generator '${target}'`);
    }
    seenPaths.add(file.path);

    if (typeof file.content !== 'string') {
      throw new TypeError(`Artifact '${file.path}' content must be a string`);
    }

    const normalizedContent = file.content.replace(/\r\n/g, '\n');
    const sha256 = sha256Hex(normalizedContent);

    const validatedMeta = ExecutionJobArtifactSchema.parse({
      path: file.path,
      role: file.role,
      sha256
    });

    return {
      target,
      path: validatedMeta.path,
      role: validatedMeta.role,
      content: normalizedContent,
      sha256: validatedMeta.sha256
    };
  });

  finalized.sort((a, b) => a.path.localeCompare(b.path));
  return finalized;
}

module.exports = {
  DEFAULT_TARGETS,
  assertValidPlugin,
  sha256Hex,
  computeDeployOrder,
  finalizeArtifacts
};
