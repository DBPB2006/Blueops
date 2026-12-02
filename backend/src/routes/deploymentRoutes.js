const express = require('express');
const {
  listDeployments,
  getDeployment,
  issueRunnerToken,
  confirmDeploymentJob,
  cancelDeploymentJob
} = require('../controllers/deploymentController');
const { protect } = require('../middleware/authMiddleware');

const router = express.Router({ mergeParams: true });

router.use(protect);

router.get('/', listDeployments);
router.get('/:jobId', getDeployment);
router.post('/:jobId/runner-token', issueRunnerToken);
router.post('/:jobId/confirm', confirmDeploymentJob);
router.post('/:jobId/cancel', cancelDeploymentJob);

module.exports = router;
