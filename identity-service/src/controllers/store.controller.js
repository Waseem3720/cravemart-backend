const storeService = require('../services/store.service');
const storeModel = require('../models/store.model');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listStores = asyncHandler(async (req, res) => {
  const data = await storeService.listStores(req.query);
  return ok(res, data);
});

exports.createStore = asyncHandler(async (req, res) => {
  const { store, owner, default_branch } = await storeService.createStoreWithOwner(req.body, {
    defaultStatus: 'pending',
    requireOwner: false,
  });
  return created(res, { store, owner, default_branch });
});

exports.getPublicStore = asyncHandler(async (req, res) => {
  const store = await storeService.getPublicStore(req.params.slug);
  return ok(res, storeModel.publicView(store));
});

exports.getStore = asyncHandler(async (req, res) => {
  const store = await storeService.getStoreForCaller(req.auth, req.params.id);
  return ok(res, store);
});

exports.updateStore = asyncHandler(async (req, res) => {
  const store = await storeService.updateStore(req.auth, req.params.id, req.body);
  return ok(res, store);
});

exports.updateStoreStatus = asyncHandler(async (req, res) => {
  const store = await storeService.updateStoreStatus(req.params.id, req.body.status, req.auth, req.ip);
  return ok(res, store);
});

exports.updateStoreAccess = asyncHandler(async (req, res) => {
  const store = await storeService.updateStoreAccess(req.params.id, req.body, req.auth, req.ip);
  return ok(res, store);
});

exports.getStoreApiKey = asyncHandler(async (req, res) => {
  const data = await storeService.getStoreApiKey(req.params.id, req.auth, req.ip);
  return ok(res, data);
});

exports.regenerateStoreApiKey = asyncHandler(async (req, res) => {
  const data = await storeService.regenerateStoreApiKey(req.params.id, req.auth, req.ip);
  return ok(res, data);
});

exports.updateStoreApiKeyStatus = asyncHandler(async (req, res) => {
  const data = await storeService.updateStoreApiKeyStatus(req.params.id, req.body.status, req.auth, req.ip);
  return ok(res, data);
});

exports.verifyApiKey = asyncHandler(async (req, res) => {
  const data = await storeService.verifyApiKey(req.body.api_key || req.headers['x-store-api-key']);
  return ok(res, data);
});

exports.deleteStore = asyncHandler(async (req, res) => {
  const data = await storeService.deleteStore(req.params.id, req.auth, req.ip);
  return ok(res, data);
});
