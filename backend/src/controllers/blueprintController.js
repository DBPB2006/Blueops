const { prisma } = require('../config/db');
const defaultBlueprintService = require('../services/BlueprintService');
const ApiError = require('../utils/ApiError');

function parseVersionParam(rawVersion) {
  const version = Number(rawVersion);
  if (!Number.isInteger(version) || version < 1) {
    throw new ApiError(400, `Invalid blueprint version '${rawVersion}'`);
  }
  return version;
}

function createBlueprintController({
  db = prisma,
  blueprintService = defaultBlueprintService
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

  const listBlueprints = async (req, res) => {
    const { projectId } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const versions = await blueprintService.listVersions(projectId);
    res.status(200).json({
      success: true,
      message: 'Blueprint versions retrieved',
      data: versions
    });
  };

  const getLatestBlueprint = async (req, res) => {
    const { projectId } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const revision = await blueprintService.getLatestVersion(projectId);
    if (!revision) {
      throw new ApiError(404, `No blueprint versions found for project ${projectId}`);
    }

    res.status(200).json({
      success: true,
      message: 'Latest blueprint retrieved',
      data: revision
    });
  };

  const getBlueprintByVersion = async (req, res) => {
    const { projectId, version: rawVersion } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const version = parseVersionParam(rawVersion);
    const revision = await blueprintService.getVersion(projectId, version);
    if (!revision) {
      throw new ApiError(404, `Blueprint version ${version} not found for project ${projectId}`);
    }

    res.status(200).json({
      success: true,
      message: 'Blueprint version retrieved',
      data: revision
    });
  };

  const saveDraftBlueprint = async (req, res) => {
    const { projectId } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const { definition, layout } = req.body || {};
    const revision = await blueprintService.saveDraft(projectId, { definition, layout });

    res.status(200).json({
      success: true,
      message: `Blueprint draft v${revision.version} saved`,
      data: revision
    });
  };

  const updateBlueprintLayout = async (req, res) => {
    const { projectId, version: rawVersion } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const version = parseVersionParam(rawVersion);
    const body = req.body;
    const layout =
      body && typeof body === 'object' && !Array.isArray(body) && Object.prototype.hasOwnProperty.call(body, 'layout')
        ? body.layout
        : body;
    const revision = await blueprintService.updateLayout(projectId, version, layout);

    res.status(200).json({
      success: true,
      message: `Blueprint v${version} layout updated`,
      data: revision
    });
  };

  const validateBlueprintVersion = async (req, res) => {
    const { projectId, version: rawVersion } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const version = parseVersionParam(rawVersion);
    const result = await blueprintService.validateVersion(projectId, version);

    res.status(200).json({
      success: true,
      message: result.validation.valid
        ? `Blueprint v${version} validated with 0 errors`
        : `Blueprint v${version} has ${result.validation.errorCount} validation error(s)`,
      data: result
    });
  };

  const approveBlueprintVersion = async (req, res) => {
    const { projectId, version: rawVersion } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const version = parseVersionParam(rawVersion);
    const acknowledgeWarnings = req.body?.acknowledgeWarnings === true;
    const result = await blueprintService.approveVersion(projectId, version, req.user.id, {
      acknowledgeWarnings
    });

    res.status(200).json({
      success: true,
      message: `Blueprint v${version} approved, locked, and artifacts generated`,
      data: result
    });
  };

  const getBlueprintArtifacts = async (req, res) => {
    const { projectId, version: rawVersion } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const version = parseVersionParam(rawVersion);
    const artifacts = await blueprintService.listArtifacts(projectId, version);

    res.status(200).json({
      success: true,
      message: `Artifacts retrieved for Blueprint v${version}`,
      data: artifacts
    });
  };

  return {
    listBlueprints,
    getLatestBlueprint,
    getBlueprintByVersion,
    saveDraftBlueprint,
    updateBlueprintLayout,
    validateBlueprintVersion,
    approveBlueprintVersion,
    getBlueprintArtifacts
  };
}

const defaultController = createBlueprintController();

module.exports = {
  ...defaultController,
  createBlueprintController,
  parseVersionParam
};
