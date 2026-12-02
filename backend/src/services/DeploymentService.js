const crypto = require('node:crypto');
const {
  ExecutionJobSchema,
  ExecutionJobTargetSchema,
  PlanSummarySchema,
  DeploymentOutputsSchema
} = require('@blueops/schema');
const { createDefaultRegistry } = require('@blueops/generators');
const { prisma } = require('../config/db');
const { signJobManifest, signRunnerToken } = require('../middleware/runnerAuthMiddleware');
const ApiError = require('../utils/ApiError');

const defaultGeneratorRegistry = createDefaultRegistry();

const TERMINAL_JOB_STATUSES = new Set(['succeeded', 'failed', 'cancelled']);
const MAX_JOB_LOG_BYTES = 2 * 1024 * 1024;

function computeDurationMs(job) {
  if (!job?.startedAt || !job?.finishedAt) return null;
  const diff = new Date(job.finishedAt).getTime() - new Date(job.startedAt).getTime();
  return Number.isFinite(diff) && diff >= 0 ? diff : null;
}

function enrichJob(job) {
  if (!job) return job;
  return {
    ...job,
    outputs: job.planSummary?.outputs || null,
    durationMs: computeDurationMs(job)
  };
}

function appendLogText(existingLogs, addition, maxBytes = MAX_JOB_LOG_BYTES) {
  if (!addition || typeof addition !== 'string') {
    return existingLogs || '';
  }
  const combined = `${existingLogs || ''}${addition}`;
  if (Buffer.byteLength(combined, 'utf8') <= maxBytes) {
    return combined;
  }
  const marker = '[...earlier logs truncated...]\n';
  const keepBytes = Math.max(0, maxBytes - Buffer.byteLength(marker, 'utf8'));
  const buf = Buffer.from(combined, 'utf8');
  const sliced = buf.subarray(buf.length - keepBytes).toString('utf8');
  return `${marker}${sliced}`;
}

function isDestroyManifest(manifest) {
  const steps = Array.isArray(manifest?.steps) ? manifest.steps : [];
  return steps.some(
    (s) => s.action === 'terraform_destroy' || s.action === 'docker_compose_down'
  );
}

function hasConfirmationRequiredStep(manifest) {
  const steps = Array.isArray(manifest?.steps) ? manifest.steps : [];
  return steps.some((s) => s.requiresConfirmation === true);
}

function buildDestroySteps(target) {
  if (target === 'docker') {
    return [
      {
        id: 'docker_compose_down',
        action: 'docker_compose_down',
        workingDir: 'docker',
        requiresConfirmation: true,
        args: {}
      }
    ];
  }
  return [
    {
      id: 'tf_init',
      action: 'terraform_init',
      workingDir: 'terraform',
      requiresConfirmation: false,
      args: {}
    },
    {
      id: 'tf_destroy',
      action: 'terraform_destroy',
      workingDir: 'terraform',
      requiresConfirmation: true,
      args: {}
    }
  ];
}

function createDeploymentService({
  db = prisma,
  generatorRegistry = defaultGeneratorRegistry,
  getSigningSecret = () => process.env.RUNNER_SIGNING_SECRET || process.env.JWT_SECRET,
  getRunnerSecret = () => process.env.RUNNER_JWT_SECRET || process.env.JWT_SECRET,
  eventHub = null
} = {}) {
  let activeEventHub = eventHub;

  function setEventHub(hub) {
    activeEventHub = hub;
  }

  function emitEvent(jobId, event) {
    if (activeEventHub && typeof activeEventHub.broadcastJobEvent === 'function') {
      activeEventHub.broadcastJobEvent(jobId, event);
    }
  }

  async function createExecutionJob(
    projectId,
    version,
    { target = 'terraform-aws', mode = 'deploy' } = {}
  ) {
    const targetParse = ExecutionJobTargetSchema.safeParse(target);
    if (!targetParse.success) {
      throw new ApiError(
        400,
        `Invalid target '${target}'. Allowed targets: ${ExecutionJobTargetSchema.options.join(', ')}`
      );
    }

    if (mode !== 'deploy' && mode !== 'destroy') {
      throw new ApiError(400, `Invalid job mode '${mode}'. Allowed modes: deploy, destroy`);
    }

    const revision = await db.blueprintVersion.findUnique({
      where: {
        projectId_version: {
          projectId,
          version
        }
      }
    });

    if (!revision) {
      throw new ApiError(404, `Blueprint version ${version} not found for project ${projectId}`);
    }

    if (revision.status !== 'approved' && revision.status !== 'deployed') {
      throw new ApiError(
        409,
        `Blueprint version ${version} must be approved before creating an execution job (current status: '${revision.status}')`
      );
    }

    const generated = generatorRegistry.generateForTarget(targetParse.data, revision.definition);
    const steps = mode === 'destroy' ? buildDestroySteps(targetParse.data) : generated.steps;

    const requiredReferencedPaths = new Set();
    const optionalReferencedPaths = new Set();
    for (const step of steps) {
      if (step.action === 'docker_build' && typeof step.args?.dockerfile === 'string') {
        requiredReferencedPaths.add(step.args.dockerfile);
        optionalReferencedPaths.add('docker/.dockerignore');
      }
    }

    const allVersionArtifacts = await db.generatedArtifact.findMany({
      where: {
        blueprintVersionId: revision.id
      },
      orderBy: [{ target: 'asc' }, { path: 'asc' }]
    });

    const targetArtifacts = allVersionArtifacts.filter((a) => a.target === targetParse.data);
    if (targetArtifacts.length === 0) {
      throw new ApiError(
        400,
        `No generated artifacts found for target '${targetParse.data}' on Blueprint v${version}`
      );
    }

    if (mode === 'deploy') {
      const expectedShaByPath = new Map(generated.files.map((f) => [f.path, f.sha256]));
      for (const artifact of targetArtifacts) {
        const expectedSha = expectedShaByPath.get(artifact.path);
        if (expectedSha && artifact.sha256 && artifact.sha256 !== expectedSha) {
          throw new ApiError(
            409,
            `Stored artifact '${artifact.path}' checksum mismatch on Blueprint v${version}`
          );
        }
      }
    }

    const artifactByPath = new Map();
    for (const artifact of targetArtifacts) {
      artifactByPath.set(artifact.path, artifact);
    }
    for (const artifact of allVersionArtifacts) {
      if (
        !artifactByPath.has(artifact.path) &&
        (requiredReferencedPaths.has(artifact.path) || optionalReferencedPaths.has(artifact.path))
      ) {
        artifactByPath.set(artifact.path, artifact);
      }
    }

    for (const reqPath of requiredReferencedPaths) {
      if (!artifactByPath.has(reqPath)) {
        throw new ApiError(
          400,
          `Missing required step artifact '${reqPath}' for target '${targetParse.data}' on Blueprint v${version}`
        );
      }
    }

    const storedArtifacts = Array.from(artifactByPath.values()).sort((a, b) =>
      a.path.localeCompare(b.path)
    );

    const jobId = crypto.randomUUID();
    const createdAt = new Date();

    const manifest = ExecutionJobSchema.parse({
      jobId,
      projectId,
      blueprintVersionId: revision.id,
      version: revision.version,
      target: targetParse.data,
      status: 'pending',
      artifacts: storedArtifacts.map((a) => ({
        path: a.path,
        role: a.role,
        ...(a.sha256 ? { sha256: a.sha256 } : {})
      })),
      steps,
      createdAt: createdAt.toISOString()
    });

    const created = await db.executionJob.create({
      data: {
        id: jobId,
        projectId,
        blueprintVersionId: revision.id,
        target: targetParse.data,
        status: 'pending',
        manifest
      }
    });

    return enrichJob(created);
  }

  async function listDeployments(projectId) {
    const jobs = await db.executionJob.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      include: {
        blueprintVersion: {
          select: {
            id: true,
            version: true,
            status: true
          }
        }
      }
    });
    return jobs.map(enrichJob);
  }

  async function getDeployment(projectId, jobId) {
    const job = await db.executionJob.findUnique({
      where: { id: jobId },
      include: {
        blueprintVersion: {
          select: {
            id: true,
            version: true,
            status: true
          }
        }
      }
    });

    if (!job || job.projectId !== projectId) {
      throw new ApiError(404, `Deployment job '${jobId}' not found for project ${projectId}`);
    }

    return enrichJob(job);
  }

  async function issueRunnerToken(projectId, jobId, userId) {
    const job = await db.executionJob.findUnique({
      where: { id: jobId }
    });

    if (!job || job.projectId !== projectId) {
      throw new ApiError(404, `Deployment job '${jobId}' not found for project ${projectId}`);
    }

    if (TERMINAL_JOB_STATUSES.has(job.status)) {
      throw new ApiError(
        409,
        `Cannot issue runner token for job '${jobId}' in terminal status '${job.status}'`
      );
    }

    const { token, expiresAt } = signRunnerToken(
      { userId, projectId, jobId },
      { getSecret: getRunnerSecret }
    );

    return {
      jobId,
      token,
      expiresAt,
      wsPath: `/ws/deployments/${jobId}`
    };
  }

  async function claimJob(jobId) {
    const updated = await db.$transaction(async (tx) => {
      const job = await tx.executionJob.findUnique({ where: { id: jobId } });
      if (!job) {
        throw new ApiError(404, `Execution job '${jobId}' not found`);
      }

      if (job.status !== 'pending') {
        throw new ApiError(
          409,
          `Execution job '${jobId}' cannot be claimed from status '${job.status}'`
        );
      }

      const firstStepId = job.manifest?.steps?.[0]?.id || null;
      return tx.executionJob.update({
        where: { id: job.id },
        data: {
          status: 'claimed',
          startedAt: new Date(),
          currentStep: firstStepId
        }
      });
    });

    const manifestSignature = signJobManifest(updated.manifest, getSigningSecret);
    const enriched = enrichJob(updated);

    emitEvent(jobId, {
      type: 'status',
      jobId,
      status: enriched.status,
      currentStep: enriched.currentStep,
      startedAt: enriched.startedAt
    });

    return {
      job: enriched,
      manifest: enriched.manifest,
      manifestSignature,
      algorithm: 'hmac-sha256'
    };
  }

  async function getJobArtifacts(jobId) {
    const job = await db.executionJob.findUnique({ where: { id: jobId } });
    if (!job) {
      throw new ApiError(404, `Execution job '${jobId}' not found`);
    }

    const manifestArtifacts = Array.isArray(job.manifest?.artifacts) ? job.manifest.artifacts : [];
    const expectedPaths = new Set(manifestArtifacts.map((a) => a.path));

    const stored = await db.generatedArtifact.findMany({
      where: { blueprintVersionId: job.blueprintVersionId },
      orderBy: [{ target: 'asc' }, { path: 'asc' }]
    });

    const byPath = new Map();
    for (const row of stored) {
      if (expectedPaths.has(row.path)) {
        if (!byPath.has(row.path) || row.target === job.target) {
          byPath.set(row.path, row);
        }
      }
    }

    const result = [];
    for (const meta of manifestArtifacts) {
      const row = byPath.get(meta.path);
      if (!row) {
        throw new ApiError(404, `Artifact '${meta.path}' missing for execution job '${jobId}'`);
      }
      result.push({
        path: row.path,
        role: row.role,
        sha256: row.sha256,
        content: row.content
      });
    }

    return result;
  }

  async function submitPlan(jobId, rawPlanSummary) {
    const parsed = PlanSummarySchema.safeParse(rawPlanSummary);
    if (!parsed.success) {
      throw new ApiError(400, 'Invalid deployment plan summary payload', parsed.error.issues);
    }

    const updated = await db.$transaction(async (tx) => {
      const job = await tx.executionJob.findUnique({ where: { id: jobId } });
      if (!job) {
        throw new ApiError(404, `Execution job '${jobId}' not found`);
      }

      if (job.status !== 'claimed') {
        throw new ApiError(
          409,
          `Plan can only be submitted while job is 'claimed' (current status: '${job.status}')`
        );
      }

      return tx.executionJob.update({
        where: { id: job.id },
        data: {
          status: 'awaiting_confirmation',
          planSummary: parsed.data,
          currentStep: null
        }
      });
    });

    const enriched = enrichJob(updated);
    emitEvent(jobId, {
      type: 'status',
      jobId,
      status: enriched.status,
      planSummary: enriched.planSummary
    });

    return enriched;
  }

  async function confirmJob(projectId, jobId) {
    const updated = await db.$transaction(async (tx) => {
      const job = await tx.executionJob.findUnique({ where: { id: jobId } });
      if (!job || job.projectId !== projectId) {
        throw new ApiError(404, `Deployment job '${jobId}' not found for project ${projectId}`);
      }

      if (job.status !== 'awaiting_confirmation') {
        throw new ApiError(
          409,
          `Job '${jobId}' cannot be confirmed from status '${job.status}'`
        );
      }

      return tx.executionJob.update({
        where: { id: job.id },
        data: {
          status: 'running'
        }
      });
    });

    const enriched = enrichJob(updated);
    emitEvent(jobId, {
      type: 'status',
      jobId,
      status: enriched.status,
      confirmed: true
    });

    return enriched;
  }

  async function cancelJob(projectId, jobId, { reason } = {}) {
    const updated = await db.$transaction(async (tx) => {
      const job = await tx.executionJob.findUnique({ where: { id: jobId } });
      if (!job || job.projectId !== projectId) {
        throw new ApiError(404, `Deployment job '${jobId}' not found for project ${projectId}`);
      }

      if (TERMINAL_JOB_STATUSES.has(job.status)) {
        throw new ApiError(
          409,
          `Job '${jobId}' is already in terminal status '${job.status}'`
        );
      }

      return tx.executionJob.update({
        where: { id: job.id },
        data: {
          status: 'cancelled',
          finishedAt: new Date(),
          errorMessage: reason || 'Cancelled by user'
        }
      });
    });

    const enriched = enrichJob(updated);
    emitEvent(jobId, {
      type: 'status',
      jobId,
      status: enriched.status,
      finishedAt: enriched.finishedAt,
      errorMessage: enriched.errorMessage
    });

    return enriched;
  }

  async function updateRunnerStatus(
    jobId,
    { status, currentStep, failedStep, errorMessage, logsAppend, outputs } = {}
  ) {
    const allowedRunnerStatuses = new Set(['claimed', 'running', 'succeeded', 'failed']);
    if (!allowedRunnerStatuses.has(status)) {
      throw new ApiError(
        400,
        `Invalid runner status '${status}'. Allowed: claimed, running, succeeded, failed`
      );
    }

    let validatedOutputs = null;
    if (outputs !== undefined && outputs !== null) {
      const parsedOutputs = DeploymentOutputsSchema.safeParse(outputs);
      if (!parsedOutputs.success) {
        throw new ApiError(400, 'Invalid deployment outputs payload', parsedOutputs.error.issues);
      }
      validatedOutputs = parsedOutputs.data;
    }

    const updated = await db.$transaction(async (tx) => {
      const job = await tx.executionJob.findUnique({ where: { id: jobId } });
      if (!job) {
        throw new ApiError(404, `Execution job '${jobId}' not found`);
      }

      if (TERMINAL_JOB_STATUSES.has(job.status)) {
        throw new ApiError(
          409,
          `Execution job '${jobId}' is already in terminal status '${job.status}'`
        );
      }

      if (job.status === 'pending') {
        throw new ApiError(409, `Execution job '${jobId}' must be claimed before reporting status`);
      }

      if (job.status === 'awaiting_confirmation') {
        throw new ApiError(
          409,
          `Execution job '${jobId}' is awaiting user confirmation and cannot be started or completed by Runner`
        );
      }

      const needsConfirmation = hasConfirmationRequiredStep(job.manifest);
      if (job.status === 'claimed' && (status === 'running' || status === 'succeeded') && needsConfirmation) {
        throw new ApiError(
          409,
          `Execution job '${jobId}' requires plan submission and user confirmation before running`
        );
      }

      const updateData = {
        status,
        ...(currentStep !== undefined ? { currentStep } : {}),
        ...(logsAppend ? { logs: appendLogText(job.logs, logsAppend) } : {})
      };

      if (validatedOutputs) {
        const basePlanSummary =
          job.planSummary && typeof job.planSummary === 'object'
            ? job.planSummary
            : {
                formatVersion: 1,
                create: [],
                update: [],
                destroy: [],
                unchangedCount: 0,
                hasDestructiveChanges: false
              };
        updateData.planSummary = {
          ...basePlanSummary,
          outputs: validatedOutputs
        };
      }

      if (status === 'succeeded') {
        updateData.finishedAt = new Date();
        updateData.currentStep = null;
        updateData.failedStep = null;
        updateData.errorMessage = null;

        if (!isDestroyManifest(job.manifest)) {
          await tx.blueprintVersion.update({
            where: { id: job.blueprintVersionId },
            data: { status: 'deployed' }
          });
        }
      } else if (status === 'failed') {
        updateData.finishedAt = new Date();
        updateData.failedStep = failedStep || currentStep || job.currentStep || null;
        updateData.errorMessage = errorMessage || 'Execution failed';
      }

      return tx.executionJob.update({
        where: { id: job.id },
        data: updateData
      });
    });

    const enriched = enrichJob(updated);
    emitEvent(jobId, {
      type: 'status',
      jobId,
      status: enriched.status,
      currentStep: enriched.currentStep,
      failedStep: enriched.failedStep,
      errorMessage: enriched.errorMessage,
      planSummary: enriched.planSummary,
      outputs: enriched.outputs,
      finishedAt: enriched.finishedAt
    });

    return enriched;
  }

  async function appendLogs(jobId, chunk) {
    if (!chunk || typeof chunk !== 'string') return null;
    const job = await db.executionJob.findUnique({
      where: { id: jobId },
      select: { id: true, logs: true }
    });
    if (!job) return null;

    return db.executionJob.update({
      where: { id: jobId },
      data: { logs: appendLogText(job.logs, chunk) }
    });
  }

  async function handleRunnerDisconnect(jobId) {
    const job = await db.executionJob.findUnique({ where: { id: jobId } });
    if (!job) return null;

    const disconnectLine = `[system] Runner WebSocket disconnected while status='${job.status}'\n`;
    if (job.status === 'running') {
      const updated = await db.executionJob.update({
        where: { id: job.id },
        data: {
          status: 'failed',
          failedStep: job.currentStep || 'unknown',
          errorMessage: 'Runner disconnected unexpectedly during execution (RUNNER_DISCONNECTED)',
          finishedAt: new Date(),
          logs: appendLogText(job.logs, disconnectLine)
        }
      });

      const enriched = enrichJob(updated);
      emitEvent(jobId, {
        type: 'status',
        jobId,
        status: enriched.status,
        failedStep: enriched.failedStep,
        errorMessage: enriched.errorMessage,
        finishedAt: enriched.finishedAt
      });
      return enriched;
    }

    if (job.status === 'claimed') {
      await db.executionJob.update({
        where: { id: job.id },
        data: {
          logs: appendLogText(job.logs, disconnectLine)
        }
      });
    }
    return enrichJob(job);
  }

  return {
    setEventHub,
    createExecutionJob,
    listDeployments,
    getDeployment,
    issueRunnerToken,
    claimJob,
    getJobArtifacts,
    submitPlan,
    confirmJob,
    cancelJob,
    updateRunnerStatus,
    appendLogs,
    handleRunnerDisconnect
  };
}

const defaultService = createDeploymentService();

module.exports = {
  ...defaultService,
  createDeploymentService,
  appendLogText,
  computeDurationMs,
  isDestroyManifest
};
