const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const sampleFixture = require('../../schema/fixtures/sample_fixture.json');
const brokenFixture = require('../../schema/fixtures/broken_fixture.json');

const {
  validateBlueprint,
  getAllowedStrategies,
  CAPABILITY_CATALOG,
  SEVERITIES
} = require('../src/index');

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

describe('@blueops/validator - Isomorphic Pre-Flight Validation Engine', () => {
  it('accepts canonical sample_fixture.json with 0 errors and 0 warnings', () => {
    const result = validateBlueprint(sampleFixture);
    assert.equal(result.valid, true);
    assert.equal(result.errorCount, 0);
    assert.equal(result.warningCount, 0);
    assert.equal(result.issues.length, 0);
  });

  it('rejects broken_fixture.json with structured errors', () => {
    const result = validateBlueprint(brokenFixture);
    assert.equal(result.valid, false);
    assert.ok(result.errorCount >= 1, 'Expected at least one validation error');
    assert.ok(
      result.errors.some((e) => e.code === 'DEPENDENCY_DUPLICATE_COMPONENT_ID'),
      'Expected DEPENDENCY_DUPLICATE_COMPONENT_ID'
    );
  });

  it('rejects non-object inputs cleanly without throwing', () => {
    assert.equal(validateBlueprint(null).valid, false);
    assert.equal(validateBlueprint([]).valid, false);
    assert.equal(validateBlueprint('bad').valid, false);
  });

  describe('Structural Rules', () => {
    it('flags architecture with no public entrypoint', () => {
      const bp = clone(sampleFixture);
      bp.components = bp.components.filter((c) => c.kind !== 'static_frontend');
      bp.components[0].zone = 'private'; // api_service now private
      bp.connections = [
        { id: 'conn_api_db', from: 'api', to: 'db', purpose: 'reads_writes' }
      ];

      const result = validateBlueprint(bp);
      assert.equal(result.valid, false);
      assert.ok(result.errors.some((e) => e.code === 'STRUCTURAL_NO_PUBLIC_ENTRYPOINT'));
    });
  });

  describe('Dependency & Graph Rules', () => {
    it('detects missing connection endpoint targets', () => {
      const bp = clone(sampleFixture);
      bp.connections.push({
        id: 'conn_api_ghost',
        from: 'api',
        to: 'nonexistent_cache',
        purpose: 'caches'
      });

      const result = validateBlueprint(bp);
      assert.equal(result.valid, false);
      const issue = result.errors.find((e) => e.code === 'DEPENDENCY_MISSING_TARGET');
      assert.ok(issue);
      assert.equal(issue.target.type, 'connection');
      assert.equal(issue.target.id, 'conn_api_ghost');
      assert.equal(issue.target.field, 'to');
    });

    it('detects communication cycles', () => {
      const bp = clone(sampleFixture);
      bp.connections.push({
        id: 'conn_db_web',
        from: 'db',
        to: 'web',
        purpose: 'sends_requests'
      });

      const result = validateBlueprint(bp);
      assert.equal(result.valid, false);
      assert.ok(result.errors.some((e) => e.code === 'DEPENDENCY_CONNECTION_CYCLE'));
    });

    it('detects explicit dependsOn cycles', () => {
      const bp = clone(sampleFixture);
      bp.components[0].dependsOn = ['api']; // web -> api
      bp.components[1].dependsOn = ['web']; // api -> web

      const result = validateBlueprint(bp);
      assert.equal(result.valid, false);
      assert.ok(result.errors.some((e) => e.code === 'DEPENDENCY_DEPENDS_ON_CYCLE'));
    });

    it('detects self-connections', () => {
      const bp = clone(sampleFixture);
      bp.connections.push({
        id: 'conn_api_self',
        from: 'api',
        to: 'api',
        purpose: 'sends_requests'
      });

      const result = validateBlueprint(bp);
      assert.equal(result.valid, false);
      assert.ok(result.errors.some((e) => e.code === 'DEPENDENCY_SELF_CONNECTION'));
    });

    it('warns on disconnected components', () => {
      const bp = clone(sampleFixture);
      bp.components.push({
        id: 'cache',
        kind: 'redis',
        label: 'Unused Cache',
        zone: 'private',
        config: { persistence: { enabled: false } }
      });

      const result = validateBlueprint(bp);
      assert.equal(result.valid, true);
      assert.ok(result.warnings.some(
        (w) => w.code === 'DEPENDENCY_DISCONNECTED_COMPONENT' && w.target.id === 'cache'
      ));
    });
  });

  describe('Security Rules', () => {
    it('flags a database placed in the public zone with a private-zone fix patch', () => {
      const bp = clone(sampleFixture);
      const db = bp.components.find((c) => c.id === 'db');
      db.zone = 'public';

      const result = validateBlueprint(bp);
      assert.equal(result.valid, false);
      const issue = result.errors.find((e) => e.code === 'SECURITY_PUBLIC_INTERNAL_COMPONENT');
      assert.ok(issue, 'Expected SECURITY_PUBLIC_INTERNAL_COMPONENT');
      assert.equal(issue.target.id, 'db');
      assert.deepEqual(issue.fix?.patch, { zone: 'private' });
    });

    it('flags hardcoded secrets inside envVars', () => {
      const bp = clone(sampleFixture);
      const api = bp.components.find((c) => c.id === 'api');
      api.config.envVars.push('DB_PASSWORD=supersecret');

      const result = validateBlueprint(bp);
      assert.equal(result.valid, false);
      assert.ok(result.errors.some((e) => e.code === 'SECURITY_HARDCODED_SECRET'));
    });

    it('warns when a storage bucket allows publicAccess under strict security', () => {
      const bp = clone(sampleFixture);
      bp.components.push({
        id: 'assets',
        kind: 'storage_bucket',
        label: 'Media Bucket',
        zone: 'public',
        config: { publicAccess: true }
      });
      bp.connections.push({
        id: 'conn_api_assets',
        from: 'api',
        to: 'assets',
        purpose: 'stores_objects'
      });

      const result = validateBlueprint(bp);
      const warn = result.warnings.find((w) => w.code === 'SECURITY_PUBLIC_STORAGE_STRICT');
      assert.ok(warn);
      assert.deepEqual(warn.fix?.patch, { config: { publicAccess: false } });
    });
  });

  describe('Configuration Rules', () => {
    it('flags inverted replica bounds with an auto-fix patch', () => {
      const bp = clone(sampleFixture);
      const api = bp.components.find((c) => c.id === 'api');
      api.replicas = { min: 4, max: 2 };

      const result = validateBlueprint(bp);
      assert.equal(result.valid, false);
      const issue = result.errors.find((e) => e.code === 'CONFIG_INVALID_REPLICA_BOUNDS');
      assert.ok(issue);
      assert.deepEqual(issue.fix?.patch, { replicas: { min: 4, max: 4 } });
    });

    it('flags disabled database backup under strict security with an auto-fix patch', () => {
      const bp = clone(sampleFixture);
      const db = bp.components.find((c) => c.id === 'db');
      db.config.backup.enabled = false;

      const result = validateBlueprint(bp);
      assert.equal(result.valid, false);
      const issue = result.errors.find((e) => e.code === 'CONFIG_BACKUP_DISABLED');
      assert.ok(issue);
      assert.equal(issue.fix?.patch?.config?.backup?.enabled, true);
    });
  });

  describe('Requirements-Consistency & Capability Catalog', () => {
    it('flags survive_server_failure with min replicas = 1 as an error and provides fix', () => {
      const bp = clone(sampleFixture);
      const api = bp.components.find((c) => c.id === 'api');
      api.replicas = { min: 1, max: 3 };

      const result = validateBlueprint(bp);
      assert.equal(result.valid, false);
      const issue = result.errors.find((e) => e.code === 'REQUIREMENTS_HA_SINGLE_REPLICA');
      assert.ok(issue);
      assert.deepEqual(issue.fix?.patch, { replicas: { min: 2, max: 3 } });
    });

    it('warns when low budget has >= 3 minimum replicas', () => {
      const bp = clone(sampleFixture);
      const api = bp.components.find((c) => c.id === 'api');
      api.replicas = { min: 3, max: 5 };

      const result = validateBlueprint(bp);
      assert.equal(result.valid, true);
      assert.ok(result.warnings.some((w) => w.code === 'REQUIREMENTS_HIGH_REPLICAS_LOW_BUDGET'));
    });

    it('filters single_container out of Capability Catalog when survive_server_failure is required', () => {
      const haAllowed = getAllowedStrategies({ availability: 'survive_server_failure', budget: 'low' });
      assert.equal(haAllowed.some((s) => s.id === 'single_container'), false);
      assert.equal(haAllowed.some((s) => s.id === 'containers_behind_lb'), true);

      const bp = clone(sampleFixture);
      bp.strategy = 'single_container';
      const result = validateBlueprint(bp);
      assert.equal(result.valid, false);
      assert.ok(result.errors.some((e) => e.code === 'CATALOG_STRATEGY_AVAILABILITY_MISMATCH'));
      assert.ok(CAPABILITY_CATALOG.containers_behind_lb.requiresLoadBalancer);
    });
  });

  describe('Compatibility & Generator Plugin Hook', () => {
    it('runs injected generator supports() checks and rejects unsupported targets', () => {
      const bp = clone(sampleFixture);
      bp.targets = ['azure-aks'];

      const fakeGenerator = {
        id: 'terraform-aws',
        supports: () => ({
          supported: false,
          issues: [{
            severity: SEVERITIES.ERROR,
            code: 'TERRAFORM_UNSUPPORTED_RUNTIME',
            message: 'Runtime ruby3 is not supported by terraform-aws.',
            target: { type: 'component', id: 'api', field: 'config.runtime' }
          }]
        })
      };

      const result = validateBlueprint(bp, { generators: [fakeGenerator] });
      assert.equal(result.valid, false);
      assert.ok(result.errors.some((e) => e.code === 'COMPATIBILITY_UNSUPPORTED_TARGET'));
      assert.ok(result.errors.some((e) => e.code === 'TERRAFORM_UNSUPPORTED_RUNTIME'));
    });
  });

  describe('Isomorphic Browser-Safety Check', () => {
    it('contains zero Node-only built-in imports in packages/validator/src', () => {
      const srcDir = path.join(__dirname, '..', 'src');
      const files = [];
      function walk(dir) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.name.endsWith('.js')) files.push(full);
        }
      }
      walk(srcDir);

      const forbidden = /require\(['"](node:)?(fs|path|os|child_process|crypto|net|http|https)['"]\)/;
      for (const file of files) {
        const content = fs.readFileSync(file, 'utf8');
        assert.equal(forbidden.test(content), false, `Forbidden Node built-in found in ${file}`);
      }
    });
  });
});
