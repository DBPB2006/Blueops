const { prisma } = require('../config/db');
const defaultDeploymentService = require('../services/DeploymentService');
const { parseVersionParam } = require('./blueprintController');
const ApiError = require('../utils/ApiError');

function createDeploymentController({
  db = prisma,
  deploymentService = defaultDeploymentService
} = {}) {
  async function assertProjectOwner(projectId, userId) {
    const project = await db.project.findUnique({
      where: { id: projectId },
      select: { id: true, ownerId: true }
    });

    if (!project) {
      throw new ApiError(404, `Project not found with id of ${projectId}`);
    }
    if (project.ownerId !== userId) {
      throw new ApiError(403, 'Not authorized to access this project');
    }
    return project;
  }

  const createDeploymentJob = async (req, res) => {
    const { projectId, version: rawVersion } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const version = parseVersionParam(rawVersion);
    const target = req.body?.target || 'terraform-aws';

    const job = await deploymentService.createExecutionJob(projectId, version, { target });

    res.status(201).json({
      success: true,
      message: `Execution job created for Blueprint v${version} (${target})`,
      data: job
    });
  };

  const listDeployments = async (req, res) => {
    const { projectId } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const jobs = await deploymentService.listDeployments(projectId);

    res.status(200).json({
      success: true,
      message: 'Deployment history retrieved',
      data: jobs
    });
  };

  const getDeployment = async (req, res) => {
    const { projectId, jobId } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const job = await deploymentService.getDeployment(projectId, jobId);

    res.status(200).json({
      success: true,
      message: 'Deployment job retrieved',
      data: job
    });
  };

  return {
    createDeploymentJob,
    listDeployments,
    getDeployment
  };
}

const defaultController = createDeploymentController();

module.exports = {
  ...defaultController,
  createDeploymentController
};
