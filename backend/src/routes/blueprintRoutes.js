const express = require('express');
const {
  listBlueprints,
  getLatestBlueprint,
  getBlueprintByVersion,
  saveDraftBlueprint,
  updateBlueprintLayout,
  validateBlueprintVersion,
  approveBlueprintVersion
} = require('../controllers/blueprintController');
const { protect } = require('../middleware/authMiddleware');

const router = express.Router({ mergeParams: true });

router.use(protect);

router.route('/')
  .get(listBlueprints)
  .put(saveDraftBlueprint)
  .patch(saveDraftBlueprint);

router.get('/latest', getLatestBlueprint);
router.get('/:version', getBlueprintByVersion);
router.patch('/:version/layout', updateBlueprintLayout);
router.post('/:version/validate', validateBlueprintVersion);
router.post('/:version/approve', approveBlueprintVersion);

module.exports = router;
