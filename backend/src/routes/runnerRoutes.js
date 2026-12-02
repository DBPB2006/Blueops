const express = require('express');
const {
  getRunnerJobStatus,
  claimRunnerJob,
  getRunnerJobArtifacts,
  submitRunnerPlan,
  updateRunnerJobStatus,
  downloadRunnerCli
} = require('../controllers/deploymentController');
const { protectRunner } = require('../middleware/runnerAuthMiddleware');

const router = express.Router();

// Public download for the standalone local Runner CLI package
router.get('/download', downloadRunnerCli);

router.get('/jobs/:jobId', protectRunner, getRunnerJobStatus);
router.post('/jobs/:jobId/claim', protectRunner, claimRunnerJob);
router.get('/jobs/:jobId/artifacts', protectRunner, getRunnerJobArtifacts);
router.post('/jobs/:jobId/plan', protectRunner, submitRunnerPlan);
router.post('/jobs/:jobId/status', protectRunner, updateRunnerJobStatus);

module.exports = router;
