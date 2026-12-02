const path = require('node:path');
const crypto = require('node:crypto');
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { sampleFixture } = require('@blueops/schema/fixtures');
const { ExecutionJobSchema, AnalysisResultSchema } = require('@blueops/schema');
const app = require('../src/app');
const { prisma } = require('../src/config/db');
const { createAuthController } = require('../src/controllers/authController');
const { createProjectController } = require('../src/controllers/projectController');
const { createBlueprintService } = require('../src/services/BlueprintService');
const { createDeploymentService } = require('../src/services/DeploymentService');
const { createAiService } = require('../src/services/AiService');
const { verifyJobManifestSignature } = require('../src/middleware/runnerAuthMiddleware');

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

let dbReachable = false;
const createdUserIds = [];

describe('PostgreSQL Integration (Live Prisma Schema & Transactions)', () => {
  before(async () => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbReachable = true;
    } catch {
      dbReachable = false;
    }
  });

  after(async () => {
    if (dbReachable && createdUserIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } }
      });
    }
    await prisma.$disconnect();
  });

  it('persists user, project, immutable blueprint versions, artifacts, and execution job in Postgres', async (t) => {
    if (!dbReachable) {
      t.skip('PostgreSQL is not reachable in this environment');
      return;
    }

    const auth = createAuthController({ db: prisma });
    const projects = createProjectController({ db: prisma });
    const blueprintService = createBlueprintService({ db: prisma });
    const deploymentService = createDeploymentService({ db: prisma });

    const email = `pgtest-${crypto.randomUUID()}@blueops.dev`;
    const regRes = createMockRes();
    await auth.register({ body: { email, password: 'password123' } }, regRes);
    assert.equal(regRes.statusCode, 201);
    const userId = regRes.body.data.user.id;
    createdUserIds.push(userId);

    const projRes = createMockRes();
    await projects.createProject({
      user: { id: userId },
      body: {
        name: 'PG Integration Storefront',
        repoUrl: 'https://github.com/blueops/storefront'
      }
    }, projRes);
    assert.equal(projRes.statusCode, 201);
    const projectId = projRes.body.data.id;

    // 1. Save draft v1
    const v1 = await blueprintService.saveDraft(projectId, {
      definition: structuredClone(sampleFixture),
      layout: { nodes: { web: { x: 100, y: 100 } }, viewport: { x: 0, y: 0, zoom: 1 } }
    });
    assert.equal(v1.version, 1);
    assert.equal(v1.status, 'draft');

    // 2. Approve v1 atomically in Postgres
    const { revision: approvedV1, artifacts } = await blueprintService.approveVersion(projectId, 1, userId);
    assert.equal(approvedV1.status, 'approved');
    assert.equal(approvedV1.approvedById, userId);
    assert.ok(artifacts.length > 0);

    // 3. Locked v1 layout cannot be mutated
    await assert.rejects(
      () => blueprintService.updateLayout(projectId, 1, { nodes: { web: { x: 0, y: 0 } } }),
      (err) => err.statusCode === 409
    );

    // 4. Subsequent edit spawns v2 without mutating v1
    const edited = structuredClone(sampleFixture);
    edited.name = 'Storefront v2';
    const v2 = await blueprintService.saveDraft(projectId, { definition: edited });
    assert.equal(v2.version, 2);
    assert.equal(v2.status, 'draft');

    // 5. Create ExecutionJob for v1 and verify manifest + DB persistence
    const job = await deploymentService.createExecutionJob(projectId, 1, { target: 'terraform-aws' });
    assert.equal(job.status, 'pending');
    assert.equal(ExecutionJobSchema.safeParse(job.manifest).success, true);
    assert.ok(job.manifest.artifacts.some((a) => a.path === 'docker/Dockerfile.api'));
    assert.ok(job.manifest.artifacts.some((a) => a.path === 'terraform/rds.tf'));

    const history = await deploymentService.listDeployments(projectId);
    assert.equal(history.length, 1);
    assert.equal(history[0].id, job.id);

    // 5b. Full runner lifecycle on Postgres: token -> claim -> artifacts -> plan -> confirm -> logs -> succeeded -> deployed
    const runnerTokenInfo = await deploymentService.issueRunnerToken(projectId, job.id, userId);
    assert.ok(runnerTokenInfo.token);

    const claimed = await deploymentService.claimJob(job.id);
    assert.equal(claimed.job.status, 'claimed');
    assert.equal(verifyJobManifestSignature(claimed.manifest, claimed.manifestSignature), true);

    const jobArtifacts = await deploymentService.getJobArtifacts(job.id);
    assert.ok(jobArtifacts.some((a) => a.path === 'terraform/rds.tf'));
    assert.ok(jobArtifacts.some((a) => a.path === 'docker/Dockerfile.api'));

    const planned = await deploymentService.submitPlan(job.id, {
      formatVersion: 1,
      create: [{ address: 'aws_vpc.main', type: 'aws_vpc', name: 'main', action: 'create' }],
      update: [],
      destroy: [],
      unchangedCount: 0,
      hasDestructiveChanges: false
    });
    assert.equal(planned.status, 'awaiting_confirmation');

    const confirmed = await deploymentService.confirmJob(projectId, job.id);
    assert.equal(confirmed.status, 'running');

    await deploymentService.appendLogs(job.id, 'Apply complete! Resources: 1 added.\n');
    const finished = await deploymentService.updateRunnerStatus(job.id, { status: 'succeeded' });
    assert.equal(finished.status, 'succeeded');
    assert.ok(typeof finished.durationMs === 'number');

    const deployedV1 = await blueprintService.getVersion(projectId, 1);
    assert.equal(deployedV1.status, 'deployed');

    // 6. Persist an AnalysisResult and verify AI Blueprint proposal round-trip in Postgres
    const syntheticAnalysis = AnalysisResultSchema.parse({
      schemaVersion: 1,
      projectId,
      source: { type: 'zip', location: 'storefront.zip' },
      isMonorepo: false,
      services: [
        {
          id: 'api',
          role: 'api_service',
          rootDir: '.',
          runtime: 'node20',
          framework: 'express',
          packageManager: 'npm',
          startCommand: 'npm start',
          port: 3000,
          healthPath: '/health',
          envVarKeys: ['JWT_SECRET'],
          hasDockerfile: false,
          confidence: 'high',
          evidence: [{ file: 'package.json', signal: 'dependency:express' }]
        }
      ],
      dependencies: [],
      hasDockerCompose: false,
      warnings: []
    });

    const savedAnalysis = await prisma.analysisResult.create({
      data: {
        projectId,
        sourceType: 'zip',
        result: syntheticAnalysis
      }
    });
    assert.ok(savedAnalysis.id);

    const aiService = createAiService();
    const proposed = await aiService.proposeBlueprint({
      projectId,
      projectName: 'PG Proposed App',
      version: 3,
      analysisResult: savedAnalysis.result,
      requirements: {
        availability: 'single_instance',
        budget: 'low',
        expectedUsers: 'low',
        security: 'standard'
      },
      strategy: 'single_container'
    });
    assert.equal(proposed.validation.valid, true);
  });

  it('executes full HTTP REST routes end-to-end against Express app and live Postgres', async (t) => {
    if (!dbReachable) {
      t.skip('PostgreSQL is not reachable in this environment');
      return;
    }

    const server = await new Promise((resolve) => {
      const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

    async function httpJson(route, { method = 'GET', token, body } = {}) {
      const res = await fetch(`${baseUrl}${route}`, {
        method,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
        },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
      const json = await res.json();
      return { status: res.status, json };
    }

    try {
      const health = await httpJson('/health');
      assert.equal(health.status, 200);

      const reg = await httpJson('/auth/register', {
        method: 'POST',
        body: { email: `http-${crypto.randomUUID()}@blueops.dev`, password: 'Password123!' }
      });
      assert.equal(reg.status, 201);
      const userToken = reg.json.data.token;
      createdUserIds.push(reg.json.data.user.id);

      const proj = await httpJson('/projects', {
        method: 'POST',
        token: userToken,
        body: { name: 'HTTP E2E Project' }
      });
      assert.equal(proj.status, 201);
      const projectId = proj.json.data.id;

      const draft = await httpJson(`/projects/${projectId}/blueprints`, {
        method: 'PUT',
        token: userToken,
        body: { definition: structuredClone(sampleFixture) }
      });
      assert.equal(draft.status, 200);
      assert.equal(draft.json.data.version, 1);

      const approved = await httpJson(`/projects/${projectId}/blueprints/1/approve`, {
        method: 'POST',
        token: userToken
      });
      assert.equal(approved.status, 200);
      assert.equal(approved.json.data.revision.status, 'approved');

      const jobRes = await httpJson(`/projects/${projectId}/blueprints/1/jobs`, {
        method: 'POST',
        token: userToken,
        body: { target: 'terraform-aws' }
      });
      assert.equal(jobRes.status, 201);
      const jobId = jobRes.json.data.id;

      const rtRes = await httpJson(`/projects/${projectId}/deployments/${jobId}/runner-token`, {
        method: 'POST',
        token: userToken
      });
      assert.equal(rtRes.status, 200);
      const runnerToken = rtRes.json.data.token;

      const claimRes = await httpJson(`/runner/jobs/${jobId}/claim`, {
        method: 'POST',
        token: runnerToken
      });
      assert.equal(claimRes.status, 200);
      assert.equal(verifyJobManifestSignature(claimRes.json.data.manifest, claimRes.json.data.manifestSignature), true);

      const artRes = await httpJson(`/runner/jobs/${jobId}/artifacts`, { token: runnerToken });
      assert.equal(artRes.status, 200);
      assert.ok(artRes.json.data.some((a) => a.path === 'terraform/ecs.tf'));

      const planRes = await httpJson(`/runner/jobs/${jobId}/plan`, {
        method: 'POST',
        token: runnerToken,
        body: {
          formatVersion: 1,
          create: [{ address: 'aws_vpc.main', type: 'aws_vpc', name: 'main', action: 'create' }],
          update: [],
          destroy: [],
          unchangedCount: 0,
          hasDestructiveChanges: false
        }
      });
      assert.equal(planRes.status, 200);
      assert.equal(planRes.json.data.status, 'awaiting_confirmation');

      const confirmRes = await httpJson(`/projects/${projectId}/deployments/${jobId}/confirm`, {
        method: 'POST',
        token: userToken
      });
      assert.equal(confirmRes.status, 200);
      assert.equal(confirmRes.json.data.status, 'running');

      const statusRes = await httpJson(`/runner/jobs/${jobId}/status`, {
        method: 'POST',
        token: runnerToken,
        body: { status: 'succeeded', logsAppend: 'HTTP E2E apply succeeded\n' }
      });
      assert.equal(statusRes.status, 200);
      assert.equal(statusRes.json.data.status, 'succeeded');

      const bpRes = await httpJson(`/projects/${projectId}/blueprints/1`, { token: userToken });
      assert.equal(bpRes.status, 200);
      assert.equal(bpRes.json.data.status, 'deployed');
    } finally {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
