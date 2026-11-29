const express = require('express');
const {
  listDeployments,
  getDeployment
} = require('../controllers/deploymentController');
const { protect } = require('../middleware/authMiddleware');

const router = express.Router({ mergeParams: true });

router.use(protect);

router.get('/', listDeployments);
router.get('/:jobId', getDeployment);

module.exports = router;
