const express = require('express');
const multer = require('multer');
const config = require('../config/config');
const { requireAuth } = require('../middleware/auth.middleware');

function createMediaRouter(mediaController) {
  const router = express.Router();

  // Hold file in memory briefly so magic bytes & Sharp decode run BEFORE anything
  // touches disk. Global cap matches the largest category limit (PDF: 10 MB);
  // per-category limits (images: 5 MB) are enforced inside file-validation.js.
  const globalMaxBytes = Math.max(config.upload.maxImageBytes, config.upload.maxPdfBytes);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: globalMaxBytes,
      files: 1,
      fields: 5,
    },
  });

  // All write/delete operations strictly require authentication.
  router.use(requireAuth);

  router.post('/upload', upload.single('file'), mediaController.upload);
  router.delete('/', mediaController.remove);

  return router;
}

module.exports = { createMediaRouter };
