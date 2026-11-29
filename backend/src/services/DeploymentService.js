const crypto = require('node:crypto');
const { ExecutionJobSchema, ExecutionJobTargetSchema } = require('@blueops/schema');
const { createDefaultRegistry } = require('@blueops/generators');
const { prisma } = require('../config/db');
const ApiError = require('../utils/ApiError');

const defaultGeneratorRegistry = createDefaultRegistry();

function createDeploymentService({
  db = prisma,
  generatorRegistry = defaultGeneratorRegistry
} = {}) {
  async function createExecutionJob(projectId, version, { target = 'terraform-aws' } = {}) {
    const targetParse = ExecutionJobTargetSchema.safeParse(target);
    if (!targetParse.success) {
      throw new ApiError(
        400,
        `Invalid target '${target}'. Allowed targets: ${ExecutionJobTargetSchema.options.join(', ')}`
      );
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

    const storedArtifacts = await db.generatedArtifact.findMany({
      where: {
        blueprintVersionId: revision.id,
        target: targetParse.data
      },
      orderBy: { path: 'asc' }
    });

    if (storedArtifacts.length === 0) {
      throw new ApiError(
        400,
        `No generated artifacts found for target '${targetParse.data}' on Blueprint v${version}`
      );
    }

    const generated = generatorRegistry.generateForTarget(targetParse.data, revision.definition);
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
      steps: generated.steps,
      createdAt: createdAt.toISOString()
    });

    return db.executionJob.create({
      data: {
        id: jobId,
        projectId,
        blueprintVersionId: revision.id,
        target: targetParse.data,
        status: 'pending',
        manifest
      }
    });
  }

  async function listDeployments(projectId) {
    return db.executionJob.findMany({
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

    return job;
  }

  return {
    createExecutionJob,
    listDeployments,
    getDeployment
  };
}

const defaultService = createDeploymentService();

module.exports = {
  ...defaultService,
  createDeploymentService
};
