const { BlueprintRevisionMetadataSchema } = require('@blueops/schema');
const { createDefaultRegistry } = require('@blueops/generators');
const { prisma } = require('../config/db');
const ApiError = require('../utils/ApiError');
const ValidationService = require('./ValidationService');

const LOCKED_OR_IMMUTABLE_DRAFT_FORK_STATUSES = new Set([
  'validated',
  'approved',
  'deployed'
]);

const defaultGeneratorRegistry = createDefaultRegistry();

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/**
 * Ensures any auxiliary files referenced by execution steps (e.g., docker/Dockerfile.*
 * referenced by terraform-aws docker_build steps) are included even if `targets`
 * omitted `docker`.
 */
function collectSupplementalDockerFiles(generated, generatorRegistry, definition) {
  const existingPaths = new Set(generated.files.map((f) => f.path));
  const referencedDockerfiles = new Set();

  for (const steps of Object.values(generated.stepsByTarget || {})) {
    for (const step of steps) {
      if (step?.action === 'docker_build' && typeof step.args?.dockerfile === 'string') {
        if (!existingPaths.has(step.args.dockerfile)) {
          referencedDockerfiles.add(step.args.dockerfile);
        }
      }
    }
  }

  if (referencedDockerfiles.size === 0 || !generatorRegistry.has('docker')) {
    return generated.files;
  }

  const dockerOutput = generatorRegistry.generateForTarget('docker', definition);
  const supplemental = dockerOutput.files.filter(
    (file) =>
      !existingPaths.has(file.path) &&
      (referencedDockerfiles.has(file.path) || file.path === 'docker/.dockerignore')
  );

  return [...generated.files, ...supplemental].sort((a, b) => {
    const targetDiff = a.target.localeCompare(b.target);
    return targetDiff !== 0 ? targetDiff : a.path.localeCompare(b.path);
  });
}

function createBlueprintService({
  db = prisma,
  validator = ValidationService,
  generatorRegistry = defaultGeneratorRegistry
} = {}) {
  async function listVersions(projectId) {
    return db.blueprintVersion.findMany({
      where: { projectId },
      orderBy: { version: 'desc' },
      select: {
        id: true,
        projectId: true,
        version: true,
        status: true,
        validationSummary: true,
        approvedById: true,
        approvedAt: true,
        createdAt: true,
        updatedAt: true
      }
    });
  }

  async function getLatestVersion(projectId) {
    return db.blueprintVersion.findFirst({
      where: { projectId },
      orderBy: { version: 'desc' }
    });
  }

  async function getVersion(projectId, version) {
    return db.blueprintVersion.findUnique({
      where: {
        projectId_version: {
          projectId,
          version
        }
      }
    });
  }

  async function saveDraft(projectId, { definition, layout } = {}) {
    if (!isPlainObject(definition)) {
      throw new ApiError(400, 'Blueprint definition must be a valid JSON object');
    }
    if (layout !== undefined && layout !== null && !isPlainObject(layout)) {
      throw new ApiError(400, 'Blueprint layout must be a valid JSON object');
    }

    return db.$transaction(async (tx) => {
      const latest = await tx.blueprintVersion.findFirst({
        where: { projectId },
        orderBy: { version: 'desc' }
      });

      const shouldUpdateInPlace = Boolean(latest && latest.status === 'draft');
      const targetVersion = shouldUpdateInPlace
        ? latest.version
        : (latest ? latest.version + 1 : 1);

      const normalizedDefinition = {
        ...definition,
        projectId,
        version: targetVersion
      };

      const validationSummary = validator.validate(normalizedDefinition);

      if (shouldUpdateInPlace) {
        return tx.blueprintVersion.update({
          where: { id: latest.id },
          data: {
            definition: normalizedDefinition,
            ...(layout !== undefined ? { layout } : {}),
            validationSummary,
            status: 'draft'
          }
        });
      }

      const inheritedLayout = layout !== undefined ? layout : (latest?.layout ?? null);

      return tx.blueprintVersion.create({
        data: {
          projectId,
          version: targetVersion,
          status: 'draft',
          definition: normalizedDefinition,
          layout: inheritedLayout,
          validationSummary
        }
      });
    });
  }

  async function updateLayout(projectId, version, layout) {
    if (!isPlainObject(layout)) {
      throw new ApiError(400, 'Blueprint layout must be a valid JSON object');
    }

    const existing = await getVersion(projectId, version);
    if (!existing) {
      throw new ApiError(404, `Blueprint version ${version} not found for project ${projectId}`);
    }

    if (existing.status === 'approved' || existing.status === 'deployed') {
      throw new ApiError(
        409,
        `Blueprint version ${version} is ${existing.status} and its layout cannot be modified`
      );
    }

    return db.blueprintVersion.update({
      where: { id: existing.id },
      data: { layout }
    });
  }

  async function validateVersion(projectId, version) {
    return db.$transaction(async (tx) => {
      const existing = await tx.blueprintVersion.findUnique({
        where: {
          projectId_version: {
            projectId,
            version
          }
        }
      });

      if (!existing) {
        throw new ApiError(404, `Blueprint version ${version} not found for project ${projectId}`);
      }

      const validation = validator.validate(existing.definition);

      if (existing.status === 'approved' || existing.status === 'deployed') {
        return { revision: existing, validation };
      }

      const nextStatus = validation.valid ? 'validated' : 'draft';
      const revision = await tx.blueprintVersion.update({
        where: { id: existing.id },
        data: {
          status: nextStatus,
          validationSummary: validation
        }
      });

      return { revision, validation };
    });
  }

  async function approveVersion(projectId, version, userId, { acknowledgeWarnings = false } = {}) {
    if (!userId) {
      throw new ApiError(401, 'Authenticated user is required to approve a blueprint');
    }

    return db.$transaction(async (tx) => {
      const existing = await tx.blueprintVersion.findUnique({
        where: {
          projectId_version: {
            projectId,
            version
          }
        }
      });

      if (!existing) {
        throw new ApiError(404, `Blueprint version ${version} not found for project ${projectId}`);
      }

      if (existing.status === 'approved' || existing.status === 'deployed') {
        throw new ApiError(
          409,
          `Blueprint version ${version} is already ${existing.status} and cannot be re-approved`
        );
      }

      const validation = validator.validate(existing.definition, {
        generators: generatorRegistry.list()
      });
      if (!validation.valid || validation.errorCount > 0) {
        throw new ApiError(
          422,
          'Blueprint has validation errors and cannot be approved',
          validation
        );
      }

      if (validation.warningCount > 0 && !acknowledgeWarnings) {
        throw new ApiError(
          422,
          'Blueprint has validation warnings that must be acknowledged before approval',
          validation
        );
      }

      const approvedAt = new Date();
      const envelopeCheck = BlueprintRevisionMetadataSchema.safeParse({
        id: existing.id,
        projectId: existing.projectId,
        version: existing.version,
        status: 'approved',
        definition: existing.definition,
        approvedBy: userId,
        createdAt: existing.createdAt,
        updatedAt: approvedAt
      });

      if (!envelopeCheck.success) {
        throw new ApiError(
          422,
          'Blueprint revision metadata failed contract verification',
          envelopeCheck.error.issues
        );
      }

      const generated = generatorRegistry.generateAll(existing.definition);
      const filesToPersist = collectSupplementalDockerFiles(
        generated,
        generatorRegistry,
        existing.definition
      );

      await tx.generatedArtifact.deleteMany({
        where: { blueprintVersionId: existing.id }
      });

      const artifactRecords = [];
      for (const file of filesToPersist) {
        const created = await tx.generatedArtifact.create({
          data: {
            blueprintVersionId: existing.id,
            target: file.target,
            path: file.path,
            role: file.role,
            content: file.content,
            sha256: file.sha256
          }
        });
        artifactRecords.push(created);
      }

      const revision = await tx.blueprintVersion.update({
        where: { id: existing.id },
        data: {
          status: 'approved',
          validationSummary: validation,
          approvedById: userId,
          approvedAt
        }
      });

      return { revision, validation, artifacts: artifactRecords };
    });
  }

  async function listArtifacts(projectId, version) {
    const existing = await getVersion(projectId, version);
    if (!existing) {
      throw new ApiError(404, `Blueprint version ${version} not found for project ${projectId}`);
    }

    return db.generatedArtifact.findMany({
      where: { blueprintVersionId: existing.id },
      orderBy: [{ target: 'asc' }, { path: 'asc' }]
    });
  }

  return {
    listVersions,
    getLatestVersion,
    getVersion,
    saveDraft,
    updateLayout,
    validateVersion,
    approveVersion,
    listArtifacts
  };
}

const defaultService = createBlueprintService();

module.exports = {
  ...defaultService,
  createBlueprintService,
  LOCKED_OR_IMMUTABLE_DRAFT_FORK_STATUSES
};
