function ok(res, data, status = 200) {
  return res.status(status).json({ success: true, data });
}

function created(res, data) {
  return res.status(201).json({ success: true, data });
}

module.exports = { ok, created };
