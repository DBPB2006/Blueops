const fs = require('node:fs');
const { prisma } = require('../config/db');
const defaultIngestionService = require('../services/IngestionService');
const defaultScannerService = require('../services/StaticScannerService');
const defaultAiService = require('../services/AiService');
const defaultBlueprintService = require('../services/BlueprintService');
const ApiError = require('../utils/ApiError');

function createAnalysisController({
  db = prisma,
  ingestionService = defaultIngestionService,
  scannerService = defaultScannerService,
  aiService = defaultAiService,
  blueprintService = defaultBlueprintService
} = {}) {
  async function assertProjectOwner(projectId, userId) {
    const project = await db.project.findUnique({
      where: { id: projectId }
    });

    if (!project) {
      throw new ApiError(404, `Project not found with id of ${projectId}`);
    }
    if (project.ownerId !== userId) {
      throw new ApiError(403, 'Not authorized to access this project');
    }
    return project;
  }

  async function resolveAnalysisRecord(projectId, analysisId) {
    if (analysisId) {
      const found = await db.analysisResult.findUnique({
        where: { id: analysisId }
      });
      if (!found || found.projectId !== projectId) {
        throw new ApiError(404, `Analysis result '${analysisId}' not found for project ${projectId}`);
      }
      return found;
    }

    return db.analysisResult.findFirst({
      where: { projectId },
      orderBy: { createdAt: 'desc' }
    });
  }

  const analyzeRepository = async (req, res) => {
    const { projectId } = req.params;
    const uploadedFile = req.file;

    try {
      const project = await assertProjectOwner(projectId, req.user.id);

      let analysisResult;
      if (uploadedFile) {
        analysisResult = await ingestionService.withZipArchive(
          uploadedFile.buffer || uploadedFile.path,
          {
            originalName: uploadedFile.originalname,
            tempFilePath: uploadedFile.path || null
          },
          (scanDir, sourceMeta, ctx) =>
            scannerService.scanDirectory(scanDir, sourceMeta, {
              projectId,
              warnings: ctx.warnings
            })
        );
      } else {
        const repoUrl = req.body?.repoUrl || project.repoUrl;
        const branch = req.body?.branch;
        if (!repoUrl) {
          throw new ApiError(
            400,
            'Provide either a Git repoUrl or upload a .zip archive in field "archive"'
          );
        }

        analysisResult = await ingestionService.withGitRepo(
          repoUrl,
          { branch },
          (scanDir, sourceMeta, ctx) =>
            scannerService.scanDirectory(scanDir, sourceMeta, {
              projectId,
              warnings: ctx.warnings
            })
        );
      }

      const saved = await db.analysisResult.create({
        data: {
          projectId,
          sourceType: analysisResult.source.type,
          result: analysisResult
        }
      });

      res.status(201).json({
        success: true,
        message: 'Repository static analysis completed',
        data: saved
      });
    } finally {
      if (uploadedFile?.path && fs.existsSync(uploadedFile.path)) {
        fs.rmSync(uploadedFile.path, { force: true });
      }
    }
  };

  const listAnalyses = async (req, res) => {
    const { projectId } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const analyses = await db.analysisResult.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' }
    });

    res.status(200).json({
      success: true,
      message: 'Analysis history retrieved',
      data: analyses
    });
  };

  const getLatestAnalysis = async (req, res) => {
    const { projectId } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const latest = await db.analysisResult.findFirst({
      where: { projectId },
      orderBy: { createdAt: 'desc' }
    });

    if (!latest) {
      throw new ApiError(404, `No analysis results found for project ${projectId}`);
    }

    res.status(200).json({
      success: true,
      message: 'Latest analysis retrieved',
      data: latest
    });
  };

  const recommendStrategies = async (req, res) => {
    const { projectId } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const { analysisId, requirements } = req.body || {};
    const record = await resolveAnalysisRecord(projectId, analysisId);
    const recommendation = await aiService.recommendStrategies({
      analysisResult: record?.result || null,
      requirements: requirements || null
    });

    res.status(200).json({
      success: true,
      message: 'Deployment strategies generated',
      data: recommendation
    });
  };

  const interpretRequirements = async (req, res) => {
    const { projectId } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const { description, answers, analysisId } = req.body || {};
    const record = await resolveAnalysisRecord(projectId, analysisId);
    const interpretation = await aiService.interpretRequirements({
      description,
      answers,
      analysisResult: record?.result || null
    });

    res.status(200).json({
      success: true,
      message: 'Requirements interpreted',
      data: interpretation
    });
  };

  const proposeBlueprint = async (req, res) => {
    const { projectId } = req.params;
    const project = await assertProjectOwner(projectId, req.user.id);

    const {
      analysisId,
      requirements,
      strategy,
      externalDatabases = [],
      name,
      saveAsDraft = true
    } = req.body || {};

    const record = await resolveAnalysisRecord(projectId, analysisId);
    const latestRevision = await blueprintService.getLatestVersion(projectId);
    const nextVersion = latestRevision
      ? latestRevision.status === 'draft'
        ? latestRevision.version
        : latestRevision.version + 1
      : 1;

    const proposed = await aiService.proposeBlueprint({
      projectId,
      projectName: name || project.name,
      version: nextVersion,
      analysisResult: record?.result || null,
      requirements,
      strategy,
      externalDatabases: Array.isArray(externalDatabases) ? externalDatabases : []
    });

    let revision = null;
    if (saveAsDraft) {
      revision = await blueprintService.saveDraft(projectId, {
        definition: proposed.blueprint
      });
    }

    res.status(saveAsDraft ? 201 : 200).json({
      success: true,
      message: saveAsDraft
        ? `Blueprint draft v${revision.version} proposed and validated`
        : 'Blueprint proposed and validated',
      data: {
        provider: proposed.provider,
        blueprint: proposed.blueprint,
        validation: proposed.validation,
        ...(revision ? { revision } : {})
      }
    });
  };

  return {
    analyzeRepository,
    listAnalyses,
    getLatestAnalysis,
    recommendStrategies,
    interpretRequirements,
    proposeBlueprint
  };
}

const defaultController = createAnalysisController();

module.exports = {
  ...defaultController,
  createAnalysisController
};
