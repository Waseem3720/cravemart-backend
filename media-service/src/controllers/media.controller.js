const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

function createMediaController(mediaService) {
  const upload = asyncHandler(async (req, res) => {
    const result = await mediaService.uploadMedia({
      auth: req.auth,
      file: req.file,
      categoryName: req.body && req.body.category,
      storeId: req.body && req.body.store_id,
    });
    return created(res, result);
  });

  const remove = asyncHandler(async (req, res) => {
    const result = await mediaService.deleteMedia({
      auth: req.auth,
      key: (req.body && req.body.key) || (req.query && req.query.key),
      url: (req.body && req.body.url) || (req.query && req.query.url),
    });
    return ok(res, result);
  });

  return { upload, remove };
}

module.exports = { createMediaController };
