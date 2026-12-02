const os = require('node:os');
const express = require('express');
const multer = require('multer');
const { DEFAULT_MAX_ZIP_UPLOAD_BYTES } = require('../services/IngestionService');
const {
  analyzeRepository,
  listAnalyses,
  getLatestAnalysis,
  recommendStrategies,
  interpretRequirements
} = require('../controllers/analysisController');
const { protect } = require('../middleware/authMiddleware');

const upload = multer({
  dest: os.tmpdir(),
  limits: {
    fileSize: DEFAULT_MAX_ZIP_UPLOAD_BYTES,
    files: 1
  }
});

const router = express.Router({ mergeParams: true });

router.use(protect);

router.post('/analyze', upload.single('archive'), analyzeRepository);
router.get('/analyses', listAnalyses);
router.get('/analyses/latest', getLatestAnalysis);
router.post('/strategies', recommendStrategies);
router.post('/requirements/interpret', interpretRequirements);

module.exports = router;
