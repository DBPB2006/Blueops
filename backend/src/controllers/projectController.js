const ApiError = require('../utils/ApiError');
const { prisma } = require('../config/db');

function sanitizeProjectInput(body, { requireName = false } = {}) {
  const data = {};

  if (body?.name !== undefined) {
    if (typeof body.name !== 'string' || body.name.trim().length === 0) {
      throw new ApiError(400, 'Please provide a valid project name');
    }
    if (body.name.trim().length > 100) {
      throw new ApiError(400, 'Project name cannot exceed 100 characters');
    }
    data.name = body.name.trim();
  } else if (requireName) {
    throw new ApiError(400, 'Please add a project name');
  }

  if (body?.description !== undefined) {
    if (body.description !== null && typeof body.description !== 'string') {
      throw new ApiError(400, 'Description must be a string');
    }
    if (typeof body.description === 'string' && body.description.length > 500) {
      throw new ApiError(400, 'Description cannot exceed 500 characters');
    }
    data.description = body.description === null ? null : body.description.trim();
  }

  if (body?.repoUrl !== undefined) {
    if (body.repoUrl !== null && typeof body.repoUrl !== 'string') {
      throw new ApiError(400, 'Repository URL must be a string');
    }
    if (body.repoUrl === null) {
      data.repoUrl = null;
    } else {
      const trimmedUrl = body.repoUrl.trim();
      if (trimmedUrl.length === 0) {
        data.repoUrl = null;
      } else {
        if (trimmedUrl.length > 500) {
          throw new ApiError(400, 'Repository URL cannot exceed 500 characters');
        }
        let parsedUrl;
        try {
          parsedUrl = new URL(trimmedUrl);
        } catch {
          throw new ApiError(400, 'Repository URL must be a valid http or https URL');
        }
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          throw new ApiError(400, 'Repository URL must use http or https protocol');
        }
        data.repoUrl = trimmedUrl;
      }
    }
  }

  return data;
}

function createProjectController({ db = prisma } = {}) {
  const getProjects = async (req, res) => {
    const projects = await db.project.findMany({
      where: { ownerId: req.user.id },
      orderBy: { createdAt: 'desc' }
    });

    res.status(200).json({
      success: true,
      message: 'Projects retrieved',
      data: projects
    });
  };

  const getProject = async (req, res) => {
    const project = await db.project.findUnique({
      where: { id: req.params.id }
    });

    if (!project) {
      throw new ApiError(404, `Project not found with id of ${req.params.id}`);
    }

    if (project.ownerId !== req.user.id) {
      throw new ApiError(403, 'Not authorized to access this project');
    }

    res.status(200).json({
      success: true,
      message: 'Project retrieved',
      data: project
    });
  };

  const createProject = async (req, res) => {
    const fields = sanitizeProjectInput(req.body, { requireName: true });

    const project = await db.project.create({
      data: {
        ...fields,
        ownerId: req.user.id
      }
    });

    res.status(201).json({
      success: true,
      message: 'Project created',
      data: project
    });
  };

  const updateProject = async (req, res) => {
    const existing = await db.project.findUnique({
      where: { id: req.params.id }
    });

    if (!existing) {
      throw new ApiError(404, `Project not found with id of ${req.params.id}`);
    }

    if (existing.ownerId !== req.user.id) {
      throw new ApiError(403, 'Not authorized to update this project');
    }

    const fields = sanitizeProjectInput(req.body, { requireName: false });
    if (Object.keys(fields).length === 0) {
      throw new ApiError(400, 'No valid project fields provided to update');
    }

    const updated = await db.project.update({
      where: { id: existing.id },
      data: fields
    });

    res.status(200).json({
      success: true,
      message: 'Project updated',
      data: updated
    });
  };

  const deleteProject = async (req, res) => {
    const existing = await db.project.findUnique({
      where: { id: req.params.id }
    });

    if (!existing) {
      throw new ApiError(404, `Project not found with id of ${req.params.id}`);
    }

    if (existing.ownerId !== req.user.id) {
      throw new ApiError(403, 'Not authorized to delete this project');
    }

    await db.project.delete({
      where: { id: existing.id }
    });

    res.status(200).json({
      success: true,
      message: 'Project deleted',
      data: {}
    });
  };

  return {
    getProjects,
    getProject,
    createProject,
    updateProject,
    deleteProject
  };
}

const defaultController = createProjectController();

module.exports = {
  ...defaultController,
  createProjectController
};
