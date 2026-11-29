const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { sampleFixture } = require('@blueops/schema/fixtures');
const { validateBlueprint } = require('@blueops/validator');
const {
  DEFAULT_TARGETS,
  assertValidPlugin,
  sha256Hex,
  computeDeployOrder,
  finalizeArtifacts,
  createGeneratorRegistry
} = require('../src/index');

function clone(obj) {
  return structuredClone(obj);
}

describe('@blueops/generators - Plugin Interface & Registry', () => {
  it('exposes default targets matching schema', () => {
    assert.deepEqual(DEFAULT_TARGETS, ['docker', 'terraform-aws']);
  });

  it('rejects invalid generator plugins and duplicate IDs', () => {
    assert.throws(() => assertValidPlugin(null), /must be an object/);
    assert.throws(
      () => assertValidPlugin({ id: 'azure', supports: () => ({ supported: true }), generate: () => [] }),
      /must be one of/
    );
    assert.throws(
      () => assertValidPlugin({ id: 'docker', generate: () => [] }),
      /must implement supports/
    );
    assert.throws(
      () => assertValidPlugin({ id: 'docker', supports: () => ({ supported: true }) }),
      /must implement generate/
    );

    const registry = createGeneratorRegistry();
    const dummyDocker = {
      id: 'docker',
      supports: () => ({ supported: true, issues: [] }),
      generate: () => ({ files: [], steps: [] })
    };
    registry.register(dummyDocker);
    assert.throws(() => registry.register(dummyDocker), /already registered/);
  });

  it('computes deterministic provisioning order via @blueops/graph (connections fallback & explicit dependsOn)', () => {
    const connOrder = computeDeployOrder(sampleFixture);
    assert.equal(connOrder.source, 'connections');
    assert.deepEqual(connOrder.order, ['db', 'api', 'web']);

    const explicitBp = clone(sampleFixture);
    explicitBp.components[0].dependsOn = ['api'];
    explicitBp.components[1].dependsOn = ['db'];
    const depOrder = computeDeployOrder(explicitBp);
    assert.equal(depOrder.source, 'dependsOn');
    assert.deepEqual(depOrder.order, ['db', 'api', 'web']);

    // Throws cleanly on dependency cycle
    const cyclicBp = clone(sampleFixture);
    cyclicBp.components[0].dependsOn = ['api'];
    cyclicBp.components[1].dependsOn = ['web'];
    assert.throws(() => computeDeployOrder(cyclicBp), /Cannot compute deployment order/);
  });

  it('finalizes artifacts deterministically with SHA-256, normalized LF, and safe-path checks', () => {
    assert.throws(
      () => finalizeArtifacts([{ path: '../../etc/passwd', role: 'execute', content: 'x' }], 'docker'),
      /Unsafe artifact path/
    );

    assert.throws(
      () => finalizeArtifacts([
        { path: 'docker/Dockerfile', role: 'execute', content: 'a' },
        { path: 'docker/Dockerfile', role: 'execute', content: 'b' }
      ], 'docker'),
      /Duplicate artifact path/
    );

    const files = finalizeArtifacts([
      { path: 'docker/z.txt', role: 'deliver', content: 'hello\r\nworld' },
      { path: 'docker/a.txt', role: 'execute', content: 'first' }
    ], 'docker');

    assert.deepEqual(files.map((f) => f.path), ['docker/a.txt', 'docker/z.txt']);
    assert.equal(files[1].content, 'hello\nworld');
    assert.equal(files[1].sha256, sha256Hex('hello\r\nworld'));
  });

  it('runs supports() integration with @blueops/validator and orchestrates generateAll deterministically', () => {
    const dockerPlugin = {
      id: 'docker',
      supports: () => ({ supported: true, issues: [] }),
      generate: (bp, { deployOrder }) => ({
        files: [
          { path: 'docker/docker-compose.yml', role: 'execute', content: `# order: ${deployOrder.order.join(',')}\n` }
        ],
        steps: [
          { id: 'docker_up', action: 'docker_compose_up', workingDir: 'docker' }
        ]
      })
    };

    const tfPlugin = {
      id: 'terraform-aws',
      supports: (bp) => {
        const hasRedis = bp.components.some((c) => c.kind === 'redis');
        if (hasRedis) {
          return {
            supported: false,
            issues: [{
              severity: 'error',
              code: 'TF_UNSUPPORTED_REDIS',
              message: 'terraform-aws does not support redis yet.',
              target: { type: 'blueprint', id: bp.projectId }
            }]
          };
        }
        return { supported: true, issues: [] };
      },
      generate: () => ({
        files: [
          { path: 'terraform/main.tf', role: 'execute', content: 'terraform {}\n' }
        ],
        steps: [
          { id: 'tf_init', action: 'terraform_init', workingDir: 'terraform' }
        ]
      })
    };

    const registry = createGeneratorRegistry([dockerPlugin, tfPlugin]);

    // Validator accepts sampleFixture with these plugins
    const validRes = validateBlueprint(sampleFixture, { generators: registry.list() });
    assert.equal(validRes.valid, true);

    // generateAll produces deterministic output across targets
    const out = registry.generateAll(sampleFixture);
    assert.deepEqual(out.targets, ['docker', 'terraform-aws']);
    assert.deepEqual(out.deployOrder.order, ['db', 'api', 'web']);
    assert.equal(out.files.length, 2);
    assert.equal(out.files[0].path, 'docker/docker-compose.yml');
    assert.equal(out.files[1].path, 'terraform/main.tf');
    assert.equal(out.stepsByTarget['terraform-aws'][0].action, 'terraform_init');

    // Incompatible blueprint is rejected by both validator and registry
    const badBp = clone(sampleFixture);
    badBp.components.push({
      id: 'cache',
      kind: 'redis',
      label: 'Redis Cache',
      zone: 'private',
      config: { persistence: { enabled: false } }
    });
    badBp.connections.push({
      id: 'conn_api_cache',
      from: 'api',
      to: 'cache',
      purpose: 'caches'
    });

    const invalidRes = validateBlueprint(badBp, { generators: registry.list() });
    assert.equal(invalidRes.valid, false);
    assert.ok(invalidRes.errors.some((e) => e.code === 'TF_UNSUPPORTED_REDIS'));

    assert.throws(() => registry.generateAll(badBp), /failed generator compatibility checks/);
  });
});
