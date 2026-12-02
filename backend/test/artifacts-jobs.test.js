const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { sampleFixture } = require('@blueops/schema/fixtures');
const { ExecutionJobSchema } = require('@blueops/schema');
const { createBlueprintService } = require('../src/services/BlueprintService');
const { createDeploymentService } = require('../src/services/DeploymentService');
const { createBlueprintController } = require('../src/controllers/blueprintController');
const { createDeploymentController } = require('../src/controllers/deploymentController');

function clone(obj) {
  return structuredClone(obj);
}

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

function createFullInMemoryDb() {
  let seq = 1;
  const projects = [
    { id: 'proj_1', ownerId: 'user_alice', name: 'Storefront' }
  ];
  const blueprintVersions = [];
  const generatedArtifacts = [];
  const executionJobs = [];

  const blueprintVersionDelegate = {
    async findFirst({ where, orderBy }) {
      let rows = blueprintVersions.filter((r) => r.projectId === where.projectId);
      if (orderBy?.version === 'desc') rows = rows.slice().sort((a, b) => b.version - a.version);
      return rows[0] ? clone(rows[0]) : null;
    },
    async findUnique({ where }) {
      const key = where.projectId_version;
      const found = blueprintVersions.find(
        (r) => r.projectId === key.projectId && r.version === key.version
      );
      return found ? clone(found) : null;
    },
    async create({ data }) {
      const now = new Date();
      const row = {
        id: `bpv_${seq++}`,
        projectId: data.projectId,
        version: data.version,
        status: data.status || 'draft',
        definition: clone(data.definition),
        layout: data.layout ? clone(data.layout) : null,
        validationSummary: data.validationSummary ? clone(data.validationSummary) : null,
        approvedById: null,
        approvedAt: null,
        createdAt: now,
        updatedAt: now
      };
      blueprintVersions.push(row);
      return clone(row);
    },
    async update({ where, data }) {
      const idx = blueprintVersions.findIndex((r) => r.id === where.id);
      blueprintVersions[idx] = {
        ...blueprintVersions[idx],
        ...clone(data),
        updatedAt: new Date()
      };
      return clone(blueprintVersions[idx]);
    }
  };

  const generatedArtifactDelegate = {
    async deleteMany({ where }) {
      for (let i = generatedArtifacts.length - 1; i >= 0; i--) {
        if (generatedArtifacts[i].blueprintVersionId === where.blueprintVersionId) {
          generatedArtifacts.splice(i, 1);
        }
      }
    },
    async create({ data }) {
      const row = {
        id: `art_${seq++}`,
        ...clone(data),
        createdAt: new Date()
      };
      generatedArtifacts.push(row);
      return clone(row);
    },
    async findMany({ where }) {
      return generatedArtifacts
        .filter((a) => a.blueprintVersionId === where.blueprintVersionId && (!where.target || a.target === where.target))
        .sort((a, b) => a.target.localeCompare(b.target) || a.path.localeCompare(b.path))
        .map(clone);
    }
  };

  const executionJobDelegate = {
    async create({ data }) {
      const now = new Date();
      const row = {
        ...clone(data),
        planSummary: null,
        logs: null,
        startedAt: null,
        finishedAt: null,
        createdAt: now,
        updatedAt: now
      };
      executionJobs.push(row);
      return clone(row);
    },
    async findMany({ where, include }) {
      return executionJobs
        .filter((j) => j.projectId === where.projectId)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((j) => {
          const out = clone(j);
          if (include?.blueprintVersion) {
            const bv = blueprintVersions.find((v) => v.id === j.blueprintVersionId);
            out.blueprintVersion = bv ? { id: bv.id, version: bv.version, status: bv.status } : null;
          }
          return out;
        });
    },
    async findUnique({ where, include }) {
      const found = executionJobs.find((j) => j.id === where.id);
      if (!found) return null;
      const out = clone(found);
      if (include?.blueprintVersion) {
        const bv = blueprintVersions.find((v) => v.id === found.blueprintVersionId);
        out.blueprintVersion = bv ? { id: bv.id, version: bv.version, status: bv.status } : null;
      }
      return out;
    }
  };

  return {
    projects,
    blueprintVersions,
    generatedArtifacts,
    executionJobs,
    project: {
      async findUnique({ where }) {
        return projects.find((p) => p.id === where.id) || null;
      }
    },
    blueprintVersion: blueprintVersionDelegate,
    generatedArtifact: generatedArtifactDelegate,
    executionJob: executionJobDelegate,
    async $transaction(fn) {
      return fn({
        blueprintVersion: blueprintVersionDelegate,
        generatedArtifact: generatedArtifactDelegate
      });
    }
  };
}

describe('Backend Artifact Generation & ExecutionJob Flow (Step 3D)', () => {
  it('blocks approval when generator supports() rejects Blueprint (e.g. low-budget MongoDB DocumentDB)', async () => {
    const db = createFullInMemoryDb();
    const blueprintService = createBlueprintService({ db });

    const incompatibleBp = clone(sampleFixture);
    incompatibleBp.components.push({
      id: 'nosql',
      kind: 'mongodb',
      label: 'MongoDB',
      zone: 'private',
      config: { version: '7', persistence: { enabled: true } }
    });
    incompatibleBp.connections.push({
      id: 'conn_api_mongo',
      from: 'api',
      to: 'nosql',
      purpose: 'reads_writes'
    });

    await blueprintService.saveDraft('proj_1', { definition: incompatibleBp });

    await assert.rejects(
      () => blueprintService.approveVersion('proj_1', 1, 'user_alice'),
      (err) => err.statusCode === 422 && err.details.errors.some((e) => e.code === 'TF_AWS_MONGODB_BUDGET_GUARD')
    );
  });

  it('persists inspectable Docker & Terraform artifacts on approve, creates pending ExecutionJobs, and lists deployment history', async () => {
    const db = createFullInMemoryDb();
    const blueprintService = createBlueprintService({ db });
    const deploymentService = createDeploymentService({ db });
    const bpController = createBlueprintController({ db, blueprintService });
    const depController = createDeploymentController({ db, deploymentService });

    const alice = { id: 'user_alice' };
    const bob = { id: 'user_bob' };

    // 1. Save draft v1
    await bpController.saveDraftBlueprint({
      user: alice,
      params: { projectId: 'proj_1' },
      body: { definition: sampleFixture }
    }, createMockRes());

    // 2. Reject creating ExecutionJob before approval (409)
    await assert.rejects(
      () => depController.createDeploymentJob({
        user: alice,
        params: { projectId: 'proj_1', version: '1' },
        body: { target: 'terraform-aws' }
      }, createMockRes()),
      (err) => err.statusCode === 409
    );

    // 3. Approve v1 -> locks version & stores Docker + Terraform artifacts
    const approveRes = createMockRes();
    await bpController.approveBlueprintVersion({
      user: alice,
      params: { projectId: 'proj_1', version: '1' }
    }, approveRes);
    assert.equal(approveRes.statusCode, 200);
    assert.equal(approveRes.body.data.revision.status, 'approved');
    assert.ok(approveRes.body.data.artifacts.some((a) => a.path === 'docker/docker-compose.yml'));
    assert.ok(approveRes.body.data.artifacts.some((a) => a.path === 'terraform/rds.tf'));

    // 4. Inspectable artifacts endpoint returns files for owner and blocks non-owner
    const artRes = createMockRes();
    await bpController.getBlueprintArtifacts({
      user: alice,
      params: { projectId: 'proj_1', version: '1' }
    }, artRes);
    assert.equal(artRes.statusCode, 200);
    assert.equal(artRes.body.data.length, approveRes.body.data.artifacts.length);

    await assert.rejects(
      () => bpController.getBlueprintArtifacts({
        user: bob,
        params: { projectId: 'proj_1', version: '1' }
      }, createMockRes()),
      (err) => err.statusCode === 403
    );

    // 5. Create ExecutionJob for terraform-aws (stays pending — never executed on server)
    const jobRes = createMockRes();
    await depController.createDeploymentJob({
      user: alice,
      params: { projectId: 'proj_1', version: '1' },
      body: { target: 'terraform-aws' }
    }, jobRes);
    assert.equal(jobRes.statusCode, 201);
    const job = jobRes.body.data;
    assert.equal(job.status, 'pending');
    assert.equal(ExecutionJobSchema.safeParse(job.manifest).success, true);
    assert.equal(job.manifest.steps.at(-1).requiresConfirmation, true);
    assert.ok(
      job.manifest.artifacts.some((a) => a.path === 'docker/Dockerfile.api'),
      'terraform-aws ExecutionJob manifest must include referenced Dockerfiles'
    );
    assert.ok(
      job.manifest.artifacts.some((a) => a.path === 'terraform/ecs.tf'),
      'terraform-aws ExecutionJob manifest must include Terraform files'
    );

    // 6. Deployment history & detail retrieval
    const listRes = createMockRes();
    await depController.listDeployments({
      user: alice,
      params: { projectId: 'proj_1' }
    }, listRes);
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.data.length, 1);
    assert.equal(listRes.body.data[0].blueprintVersion.version, 1);

    const detailRes = createMockRes();
    await depController.getDeployment({
      user: alice,
      params: { projectId: 'proj_1', jobId: job.id }
    }, detailRes);
    assert.equal(detailRes.statusCode, 200);
    assert.equal(detailRes.body.data.id, job.id);
  });

  it('persists referenced Dockerfiles when Blueprint specifies targets: [terraform-aws] only', async () => {
    const db = createFullInMemoryDb();
    const blueprintService = createBlueprintService({ db });
    const deploymentService = createDeploymentService({ db });

    const tfOnlyBp = clone(sampleFixture);
    tfOnlyBp.targets = ['terraform-aws'];

    await blueprintService.saveDraft('proj_1', { definition: tfOnlyBp });
    const { artifacts } = await blueprintService.approveVersion('proj_1', 1, 'user_alice');

    assert.ok(artifacts.some((a) => a.path === 'terraform/ecs.tf'));
    assert.ok(artifacts.some((a) => a.path === 'docker/Dockerfile.api'));
    assert.ok(artifacts.some((a) => a.path === 'docker/Dockerfile.web'));

    const job = await deploymentService.createExecutionJob('proj_1', 1, { target: 'terraform-aws' });
    assert.ok(job.manifest.artifacts.some((a) => a.path === 'docker/Dockerfile.api'));
    assert.ok(job.manifest.artifacts.some((a) => a.path === 'docker/Dockerfile.web'));
  });
});
