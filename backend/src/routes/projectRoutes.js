const express = require('express');
const {
  getProjects,
  getProject,
  createProject,
  updateProject,
  deleteProject
} = require('../controllers/projectController');

// Include other resource routers
const blueprintRouter = require('./blueprintRoutes');
const deploymentRouter = require('./deploymentRoutes');
const analysisRouter = require('./analysisRoutes');

const { protect } = require('../middleware/authMiddleware');

const router = express.Router();

// Re-route into other resource routers
router.use('/:projectId/blueprints', blueprintRouter);
router.use('/:projectId/blueprint', blueprintRouter);
router.use('/:projectId/deployments', deploymentRouter);

router.route('/')
  .get(protect, getProjects)
  .post(protect, createProject);

router.route('/:id')
  .get(protect, getProject)
  .patch(protect, updateProject)
  .delete(protect, deleteProject);

router.use('/:projectId', analysisRouter);

module.exports = router;
