/**
 * Runtime Mapping & Instruction-Safety Helpers for Docker Generation
 */

const SUPPORTED_DOCKER_RUNTIMES = Object.freeze({
  node18: Object.freeze({ baseImage: 'node:18-alpine', family: 'node' }),
  node20: Object.freeze({ baseImage: 'node:20-alpine', family: 'node' }),
  node22: Object.freeze({ baseImage: 'node:22-alpine', family: 'node' }),
  'python3.11': Object.freeze({ baseImage: 'python:3.11-slim', family: 'python' }),
  'python3.12': Object.freeze({ baseImage: 'python:3.12-slim', family: 'python' }),
  static: Object.freeze({ baseImage: 'nginx:1.27-alpine', builderImage: 'node:20-alpine', family: 'static' })
});

const UNSAFE_LINE_REGEX = /[\r\n\0]/;

function resolveRuntime(runtime) {
  if (!runtime || typeof runtime !== 'string') {
    return { supported: false, baseImage: null, family: null };
  }
  const entry = SUPPORTED_DOCKER_RUNTIMES[runtime.trim()];
  if (!entry) {
    return { supported: false, baseImage: null, family: null };
  }
  return {
    supported: true,
    ...entry
  };
}

function isSingleLineSafe(value) {
  return typeof value === 'string' && value.length > 0 && !UNSAFE_LINE_REGEX.test(value);
}

function assertSingleLineSafe(value, label) {
  if (!isSingleLineSafe(value)) {
    throw new Error(`Invalid or multiline value in ${label}`);
  }
  return value.trim();
}

module.exports = {
  SUPPORTED_DOCKER_RUNTIMES,
  resolveRuntime,
  isSingleLineSafe,
  assertSingleLineSafe
};
