const { EventEmitter } = require('node:events');
const http = require('node:http');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { WebSocket } = require('ws');

const { sampleFixture } = require('@blueops/schema/fixtures');
const { createBlueprintService } = require('../src/services/BlueprintService');
const { createDeploymentService } = require('../src/services/DeploymentService');
const { createDeploymentController } = require('../src/controllers/deploymentController');
const {
  createProtectRunner,
  verifyJobManifestSignature
} = require('../src/middleware/runnerAuthMiddleware');
const { createWebSocketHub } = require('../src/services/WebSocketHub');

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

function createProtocolInMemoryDb() {
  let seq = 1;
  const users = [
    { id: 'user_alice', email: 'alice@blueops.dev' },
    { id: 'user_bob', email: 'bob@blueops.dev' }
  ];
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
      if (where.id) {
        const found = blueprintVersions.find((r) => r.id === where.id);
        return found ? clone(found) : null;
      }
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
        currentStep: null,
        failedStep: null,
        errorMessage: null,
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
      if (include?.project) {
        const proj = projects.find((p) => p.id === found.projectId);
        out.project = proj ? { id: proj.id, ownerId: proj.ownerId } : null;
      }
      return out;
    },
    async update({ where, data }) {
      const idx = executionJobs.findIndex((j) => j.id === where.id);
      executionJobs[idx] = {
        ...executionJobs[idx],
        ...clone(data),
        updatedAt: new Date()
      };
      return clone(executionJobs[idx]);
    }
  };

  return {
    users,
    projects,
    blueprintVersions,
    generatedArtifacts,
    executionJobs,
    user: {
      async findUnique({ where }) {
        return users.find((u) => u.id === where.id) || null;
      }
    },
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
        generatedArtifact: generatedArtifactDelegate,
        executionJob: executionJobDelegate
      });
    }
  };
}

describe('Module 3 - Runner Auth, Manifest Signing & Job Lifecycle', () => {
  const RUNNER_SECRET = 'test-runner-secret';
  const SIGNING_SECRET = 'test-signing-secret';
  const USER_SECRET = 'test-user-secret';

  async function seedApprovedProject(db) {
    const blueprintService = createBlueprintService({ db });
    await blueprintService.saveDraft('proj_1', { definition: sampleFixture });
    await blueprintService.approveVersion('proj_1', 1, 'user_alice');
  }

  it('issues scoped runner tokens, enforces protectRunner boundaries, and verifies HMAC manifest signatures', async () => {
    const db = createProtocolInMemoryDb();
    await seedApprovedProject(db);

    const deploymentService = createDeploymentService({
      db,
      getRunnerSecret: () => RUNNER_SECRET,
      getSigningSecret: () => SIGNING_SECRET
    });
    const controller = createDeploymentController({ db, deploymentService });
    const protectRunner = createProtectRunner({ db, getSecret: () => RUNNER_SECRET });

    const job = await deploymentService.createExecutionJob('proj_1', 1, { target: 'terraform-aws' });

    // Non-owner cannot issue runner token (403)
    await assert.rejects(
      () =>
        controller.issueRunnerToken(
          { user: { id: 'user_bob' }, params: { projectId: 'proj_1', jobId: job.id } },
          createMockRes()
        ),
      (err) => err.statusCode === 403
    );

    // Owner receives short-lived token
    const tokenRes = createMockRes();
    await controller.issueRunnerToken(
      { user: { id: 'user_alice' }, params: { projectId: 'proj_1', jobId: job.id } },
      tokenRes
    );
    assert.equal(tokenRes.statusCode, 200);
    const { token, wsPath, expiresAt } = tokenRes.body.data;
    assert.ok(token);
    assert.ok(expiresAt);
    assert.equal(wsPath, `/ws/deployments/${job.id}`);

    // User login JWT rejected by protectRunner (401 wrong scope)
    const userJwt = jwt.sign({ id: 'user_alice' }, RUNNER_SECRET, { expiresIn: '1h' });
    await assert.rejects(
      () =>
        protectRunner(
          { headers: { authorization: `Bearer ${userJwt}` }, params: { jobId: job.id } },
          createMockRes(),
          () => {}
        ),
      (err) => err.statusCode === 401
    );

    // Runner token rejected for a different jobId (403)
    await assert.rejects(
      () =>
        protectRunner(
          { headers: { authorization: `Bearer ${token}` }, params: { jobId: 'other_job' } },
          createMockRes(),
          () => {}
        ),
      (err) => err.statusCode === 403
    );

    // Valid runner token passes protectRunner
    const runnerReq = { headers: { authorization: `Bearer ${token}` }, params: { jobId: job.id } };
    let passed = false;
    await protectRunner(runnerReq, createMockRes(), () => {
      passed = true;
    });
    assert.equal(passed, true);
    assert.equal(runnerReq.runner.jobId, job.id);

    // Claiming returns valid HMAC manifest signature, and tampering fails verification
    const claimRes = createMockRes();
    await controller.claimRunnerJob(runnerReq, claimRes);
    const { manifest, manifestSignature } = claimRes.body.data;
    assert.equal(verifyJobManifestSignature(manifest, manifestSignature, () => SIGNING_SECRET), true);

    const tampered = clone(manifest);
    tampered.steps[0].action = 'terraform_destroy';
    assert.equal(verifyJobManifestSignature(tampered, manifestSignature, () => SIGNING_SECRET), false);
  });

  it('enforces awaiting_confirmation gate, promotes BlueprintVersion to deployed on success, and supports destroy & failure tracking', async () => {
    const db = createProtocolInMemoryDb();
    await seedApprovedProject(db);

    const deploymentService = createDeploymentService({
      db,
      getRunnerSecret: () => RUNNER_SECRET,
      getSigningSecret: () => SIGNING_SECRET
    });

    const job = await deploymentService.createExecutionJob('proj_1', 1, { target: 'terraform-aws' });
    await deploymentService.claimJob(job.id);

    // Cannot skip directly from claimed -> running on terraform-aws (409)
    await assert.rejects(
      () => deploymentService.updateRunnerStatus(job.id, { status: 'running' }),
      (err) => err.statusCode === 409
    );

    // Runner fetches artifacts (includes terraform/* and docker/Dockerfile.*)
    const artifacts = await deploymentService.getJobArtifacts(job.id);
    assert.ok(artifacts.some((a) => a.path === 'terraform/ecs.tf' && a.content.length > 0));
    assert.ok(artifacts.some((a) => a.path === 'docker/Dockerfile.api' && a.content.length > 0));

    // Runner uploads parsed terraform plan -> awaiting_confirmation
    const planned = await deploymentService.submitPlan(job.id, {
      formatVersion: 1,
      create: [{ address: 'aws_vpc.main', type: 'aws_vpc', name: 'main', action: 'create' }],
      update: [],
      destroy: [],
      unchangedCount: 0,
      hasDestructiveChanges: false
    });
    assert.equal(planned.status, 'awaiting_confirmation');

    // Runner cannot self-confirm awaiting_confirmation -> running or succeeded (409)
    await assert.rejects(
      () => deploymentService.updateRunnerStatus(job.id, { status: 'running' }),
      (err) => err.statusCode === 409
    );
    await assert.rejects(
      () => deploymentService.updateRunnerStatus(job.id, { status: 'succeeded' }),
      (err) => err.statusCode === 409
    );

    // Owner confirms plan -> running
    const confirmed = await deploymentService.confirmJob('proj_1', job.id);
    assert.equal(confirmed.status, 'running');

    // Runner reports step progress then success -> BlueprintVersion becomes deployed
    await deploymentService.updateRunnerStatus(job.id, {
      status: 'running',
      currentStep: 'tf_apply',
      logsAppend: 'Applying terraform...\n'
    });
    const succeeded = await deploymentService.updateRunnerStatus(job.id, {
      status: 'succeeded',
      logsAppend: 'Apply complete!\n',
      outputs: {
        primaryUrl: 'http://blueops-alb-123.us-east-1.elb.amazonaws.com',
        albDnsName: 'blueops-alb-123.us-east-1.elb.amazonaws.com',
        endpoints: [
          {
            id: 'primary',
            label: 'Website Address',
            url: 'http://blueops-alb-123.us-east-1.elb.amazonaws.com'
          }
        ]
      }
    });
    assert.equal(succeeded.status, 'succeeded');
    assert.equal(succeeded.outputs?.primaryUrl, 'http://blueops-alb-123.us-east-1.elb.amazonaws.com');
    assert.ok(typeof succeeded.durationMs === 'number' && succeeded.durationMs >= 0);

    const fetched = await deploymentService.getDeployment('proj_1', job.id);
    assert.equal(fetched.outputs?.primaryUrl, 'http://blueops-alb-123.us-east-1.elb.amazonaws.com');

    const bpVersion = await db.blueprintVersion.findUnique({ where: { id: job.blueprintVersionId } });
    assert.equal(bpVersion.status, 'deployed');

    // Destroy job + halfway failure recording
    const destroyJob = await deploymentService.createExecutionJob('proj_1', 1, {
      target: 'terraform-aws',
      mode: 'destroy'
    });
    assert.deepEqual(
      destroyJob.manifest.steps.map((s) => s.action),
      ['terraform_init', 'terraform_destroy']
    );
    await deploymentService.claimJob(destroyJob.id);
    const failedDestroy = await deploymentService.updateRunnerStatus(destroyJob.id, {
      status: 'failed',
      failedStep: 'tf_init',
      errorMessage: 'AWS credentials expired'
    });
    assert.equal(failedDestroy.status, 'failed');
    assert.equal(failedDestroy.failedStep, 'tf_init');
    assert.equal(failedDestroy.errorMessage, 'AWS credentials expired');

    // Cancel pending job
    const cancelTarget = await deploymentService.createExecutionJob('proj_1', 1, { target: 'docker' });
    const cancelled = await deploymentService.cancelJob('proj_1', cancelTarget.id, {
      reason: 'User aborted'
    });
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.errorMessage, 'User aborted');
  });

  it('enforces WebSocket auth, read-only viewers, log persistence, and unexpected disconnect in-process', async () => {
    const db = createProtocolInMemoryDb();
    await seedApprovedProject(db);

    const deploymentService = createDeploymentService({
      db,
      getRunnerSecret: () => RUNNER_SECRET,
      getSigningSecret: () => SIGNING_SECRET
    });

    const wsHub = createWebSocketHub({
      db,
      deploymentService,
      getUserSecret: () => USER_SECRET,
      getRunnerSecret: () => RUNNER_SECRET,
      flushIntervalMs: 25
    });
    deploymentService.setEventHub({ broadcastJobEvent: wsHub.broadcastJobEvent });

    const job = await deploymentService.createExecutionJob('proj_1', 1, { target: 'terraform-aws' });
    const { token: runnerToken } = await deploymentService.issueRunnerToken('proj_1', job.id, 'user_alice');
    const aliceToken = jwt.sign({ id: 'user_alice' }, USER_SECRET, { expiresIn: '1h' });
    const bobToken = jwt.sign({ id: 'user_bob' }, USER_SECRET, { expiresIn: '1h' });

    // Auth checks
    const unauth = await wsHub.authenticateUpgrade({ url: `/ws/deployments/${job.id}`, headers: {} }, job.id);
    assert.equal(unauth.ok, false);
    assert.equal(unauth.status, 401);

    const bobAuth = await wsHub.authenticateUpgrade(
      { url: `/ws/deployments/${job.id}?token=${bobToken}`, headers: {} },
      job.id
    );
    assert.equal(bobAuth.ok, false);
    assert.equal(bobAuth.status, 403);

    const aliceAuth = await wsHub.authenticateUpgrade(
      { url: `/ws/deployments/${job.id}?token=${aliceToken}`, headers: {} },
      job.id
    );
    assert.equal(aliceAuth.ok, true);
    assert.equal(aliceAuth.role, 'viewer');

    const runnerAuth = await wsHub.authenticateUpgrade(
      { url: `/ws/deployments/${job.id}`, headers: { authorization: `Bearer ${runnerToken}` } },
      job.id
    );
    assert.equal(runnerAuth.ok, true);
    assert.equal(runnerAuth.role, 'runner');

    function createFakeWs() {
      const ws = new EventEmitter();
      ws.readyState = WebSocket.OPEN;
      ws.sent = [];
      ws.send = (payload) => ws.sent.push(JSON.parse(payload));
      return ws;
    }

    const viewerWs = createFakeWs();
    const runnerWs = createFakeWs();

    wsHub.handleConnection(viewerWs, {}, aliceAuth);
    wsHub.handleConnection(runnerWs, {}, runnerAuth);

    assert.equal(viewerWs.sent[0].type, 'snapshot');

    // Viewer cannot inject logs
    viewerWs.emit('message', JSON.stringify({ type: 'log', chunk: 'INJECTED\n' }));
    assert.equal(viewerWs.sent.some((e) => e.chunk === 'INJECTED\n'), false);

    // Claim + Plan + User Confirm broadcasts to Runner
    await deploymentService.claimJob(job.id);
    await deploymentService.submitPlan(job.id, {
      formatVersion: 1,
      create: [],
      update: [],
      destroy: [],
      unchangedCount: 0,
      hasDestructiveChanges: false
    });
    await deploymentService.confirmJob('proj_1', job.id);

    assert.ok(runnerWs.sent.some((e) => e.type === 'status' && e.status === 'running' && e.confirmed === true));

    // Runner streams a log chunk
    runnerWs.emit(
      'message',
      JSON.stringify({ type: 'log', stream: 'stdout', chunk: 'aws_vpc.main: Creating...\n', stepId: 'tf_apply' })
    );
    assert.ok(viewerWs.sent.some((e) => e.type === 'log' && e.chunk.includes('aws_vpc.main')));

    await new Promise((r) => setTimeout(r, 60));
    const storedAfterLog = await db.executionJob.findUnique({ where: { id: job.id } });
    assert.ok(storedAfterLog.logs.includes('aws_vpc.main: Creating...'));

    // Unexpected runner disconnect while running marks job failed with RUNNER_DISCONNECTED
    runnerWs.emit('close');
    await new Promise((r) => setTimeout(r, 40));

    const afterDisconnect = await db.executionJob.findUnique({ where: { id: job.id } });
    assert.equal(afterDisconnect.status, 'failed');
    assert.match(afterDisconnect.errorMessage, /RUNNER_DISCONNECTED/);

    await wsHub.close();
  });

  it('streams live logs over real TCP WebSocket when loopback sockets are permitted', async (t) => {
    const db = createProtocolInMemoryDb();
    await seedApprovedProject(db);

    const deploymentService = createDeploymentService({
      db,
      getRunnerSecret: () => RUNNER_SECRET,
      getSigningSecret: () => SIGNING_SECRET
    });

    const wsHub = createWebSocketHub({
      db,
      deploymentService,
      getUserSecret: () => USER_SECRET,
      getRunnerSecret: () => RUNNER_SECRET,
      flushIntervalMs: 40
    });

    const server = http.createServer();
    wsHub.attach(server);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    try {
      const job = await deploymentService.createExecutionJob('proj_1', 1, { target: 'terraform-aws' });
      const { token: runnerToken } = await deploymentService.issueRunnerToken('proj_1', job.id, 'user_alice');
      const aliceToken = jwt.sign({ id: 'user_alice' }, USER_SECRET, { expiresIn: '1h' });
      const bobToken = jwt.sign({ id: 'user_bob' }, USER_SECRET, { expiresIn: '1h' });

      // Probe whether loopback socket connections are allowed in current environment
      try {
        await new Promise((resolve, reject) => {
          const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/deployments/${job.id}?token=${bobToken}`);
          ws.on('open', () => reject(new Error('Expected 403 rejection')));
          ws.on('unexpected-response', (_req, res) => {
            assert.equal(res.statusCode, 403);
            resolve();
          });
          ws.on('error', reject);
        });
      } catch (err) {
        if (err?.code === 'EPERM') {
          t.skip('TCP loopback sockets are blocked in this sandbox');
          return;
        }
        throw err;
      }

      const viewerEvents = [];
      const viewerWs = new WebSocket(`ws://127.0.0.1:${port}/ws/deployments/${job.id}?token=${aliceToken}`);
      viewerWs.on('message', (data) => viewerEvents.push(JSON.parse(String(data))));
      await new Promise((resolve, reject) => {
        viewerWs.on('open', resolve);
        viewerWs.on('error', reject);
      });

      const runnerWs = new WebSocket(`ws://127.0.0.1:${port}/ws/deployments/${job.id}?token=${runnerToken}`);
      await new Promise((resolve, reject) => {
        runnerWs.on('open', resolve);
        runnerWs.on('error', reject);
      });

      await new Promise((r) => setTimeout(r, 40));
      assert.equal(viewerEvents[0]?.type, 'snapshot');

      runnerWs.send(JSON.stringify({ type: 'log', stream: 'stdout', chunk: 'Live WS line\n' }));
      await new Promise((r) => setTimeout(r, 80));
      assert.ok(viewerEvents.some((e) => e.type === 'log' && e.chunk === 'Live WS line\n'));

      runnerWs.terminate();
      viewerWs.terminate();
    } finally {
      await wsHub.close();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('packages standalone Runner CLI zip archive via GET /api/runner/download', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const AdmZip = require('adm-zip');

    const bundlePath = path.resolve(__dirname, '../../runner/dist/blueops-runner.cjs');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blueops-dl-test-'));
    const targetBundle = fs.existsSync(bundlePath)
      ? bundlePath
      : path.join(tmpDir, 'blueops-runner.cjs');

    if (!fs.existsSync(bundlePath)) {
      fs.writeFileSync(targetBundle, '#!/usr/bin/env node\nconsole.log("runner");\n', 'utf8');
    }

    try {
      const controller = createDeploymentController({
        db: createProtocolInMemoryDb(),
        runnerBundlePath: targetBundle
      });

      const headers = {};
      let sentBody = null;
      const res = {
        statusCode: 200,
        setHeader(k, v) {
          headers[k.toLowerCase()] = v;
        },
        status(code) {
          this.statusCode = code;
          return this;
        },
        send(buf) {
          sentBody = buf;
          return this;
        }
      };

      await controller.downloadRunnerCli({}, res);
      assert.equal(res.statusCode, 200);
      assert.equal(headers['content-type'], 'application/zip');
      assert.ok(Buffer.isBuffer(sentBody));

      const zip = new AdmZip(sentBody);
      const entryNames = zip.getEntries().map((e) => e.entryName);
      assert.ok(entryNames.includes('blueops-runner/blueops-runner.cjs'));
      assert.ok(entryNames.includes('blueops-runner/blueops-runner'));
      assert.ok(entryNames.includes('blueops-runner/blueops-runner.cmd'));
      assert.ok(entryNames.includes('blueops-runner/README.txt'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
