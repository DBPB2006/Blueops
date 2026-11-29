const {
  DEFAULT_TARGETS,
  assertValidPlugin,
  sha256Hex,
  computeDeployOrder,
  finalizeArtifacts
} = require('./interface');
const { createGeneratorRegistry } = require('./registry');
const { dockerGenerator } = require('./docker');
const { SUPPORTED_DOCKER_RUNTIMES, resolveRuntime } = require('./docker/runtime-map');
const { terraformAwsGenerator, resolveAwsTopologyPlan } = require('./terraform-aws');

function createDefaultRegistry() {
  return createGeneratorRegistry([dockerGenerator, terraformAwsGenerator]);
}

module.exports = {
  DEFAULT_TARGETS,
  assertValidPlugin,
  sha256Hex,
  computeDeployOrder,
  finalizeArtifacts,
  createGeneratorRegistry,
  createDefaultRegistry,
  dockerGenerator,
  terraformAwsGenerator,
  SUPPORTED_DOCKER_RUNTIMES,
  resolveRuntime,
  resolveAwsTopologyPlan
};
