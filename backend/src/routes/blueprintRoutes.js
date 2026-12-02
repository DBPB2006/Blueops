const express = require('express');
const {
  listBlueprints,
  getLatestBlueprint,
  getBlueprintByVersion,
  saveDraftBlueprint,
  updateBlueprintLayout,
  validateBlueprintVersion,
  approveBlueprintVersion,
  getBlueprintArtifacts
} = require('../controllers/blueprintController');
const { createDeploymentJob } = require('../controllers/deploymentController');
const { proposeBlueprint } = require('../controllers/analysisController');
const { protect } = require('../middleware/authMiddleware');

const router = express.Router({ mergeParams: true });

router.use(protect);

router.route('/')
  .get(listBlueprints)
  .put(saveDraftBlueprint)
  .patch(saveDraftBlueprint);

router.post('/propose', proposeBlueprint);
router.get('/latest', getLatestBlueprint);
router.get('/:version', getBlueprintByVersion);
router.get('/:version/artifacts', getBlueprintArtifacts);
router.patch('/:version/layout', updateBlueprintLayout);
router.post('/:version/validate', validateBlueprintVersion);
router.post('/:version/approve', approveBlueprintVersion);
router.post('/:version/jobs', createDeploymentJob);

module.exports = router;
