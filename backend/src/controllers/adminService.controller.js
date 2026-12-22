// Admin Service Categories & Service Catalog controller (/api/admin/service-categories, /api/admin/services).
const categoriesService = require('../services/admin/serviceCategories.service');
const catalogService = require('../services/admin/serviceCatalog.service');
const listingsService = require('../services/admin/serviceListings.service');

// --- Service Categories ---

const listCategories = async (req, res) => {
  const data = await categoriesService.list(req.validated.query);
  res.json({ success: true, message: 'Service categories', data });
};

const getCategory = async (req, res) => {
  const category = await categoriesService.getById(req.validated.params.id);
  res.json({ success: true, message: 'Service category', data: { category } });
};

const createCategory = async (req, res) => {
  const category = await categoriesService.create({
    admin: req.admin,
    data: req.validated.body,
    req,
  });
  res.status(201).json({ success: true, message: 'Service category created', data: { category } });
};

const updateCategory = async (req, res) => {
  const category = await categoriesService.update({
    admin: req.admin,
    id: req.validated.params.id,
    data: req.validated.body,
    req,
  });
  res.json({ success: true, message: 'Service category updated', data: { category } });
};

const setCategoryStatus = async (req, res) => {
  const category = await categoriesService.setStatus({
    admin: req.admin,
    id: req.validated.params.id,
    isActive: req.validated.body.isActive,
    req,
  });
  res.json({
    success: true,
    message: category.isActive ? 'Service category activated' : 'Service category deactivated',
    data: { category },
  });
};

const deleteCategory = async (req, res) => {
  const data = await categoriesService.remove({
    admin: req.admin,
    id: req.validated.params.id,
    req,
  });
  res.json({ success: true, message: 'Service category deleted', data });
};

// --- Service Catalog ---

const listServices = async (req, res) => {
  const data = await catalogService.list(req.validated.query);
  res.json({ success: true, message: 'Services', data });
};

const getService = async (req, res) => {
  const service = await catalogService.getByPublicId(req.validated.params.publicId);
  res.json({ success: true, message: 'Service', data: { service } });
};

const createService = async (req, res) => {
  const service = await catalogService.create({
    admin: req.admin,
    data: req.validated.body,
    req,
  });
  res.status(201).json({ success: true, message: 'Service created', data: { service } });
};

const updateService = async (req, res) => {
  const service = await catalogService.update({
    admin: req.admin,
    publicId: req.validated.params.publicId,
    data: req.validated.body,
    req,
  });
  res.json({ success: true, message: 'Service updated', data: { service } });
};

const setServiceStatus = async (req, res) => {
  const service = await catalogService.setStatus({
    admin: req.admin,
    publicId: req.validated.params.publicId,
    status: req.validated.body.status,
    req,
  });
  res.json({
    success: true,
    message: service.status === 'ACTIVE' ? 'Service activated' : 'Service deactivated',
    data: { service },
  });
};

const setServicePublish = async (req, res) => {
  const service = await catalogService.setPublish({
    admin: req.admin,
    publicId: req.validated.params.publicId,
    isPublished: req.validated.body.isPublished,
    req,
  });
  res.json({
    success: true,
    message: service.isPublished ? 'Service published' : 'Service unpublished',
    data: { service },
  });
};

// --- Provider listings of a catalog service ---

const listAllServiceListings = async (req, res) => {
  const data = await listingsService.listAll({ query: req.validated.query });
  res.json({ success: true, message: 'Provider listings', data });
};

const getServiceListing = async (req, res) => {
  const listing = await listingsService.getById({ listingId: req.validated.params.id });
  res.json({ success: true, message: 'Provider listing', data: { listing } });
};

const listServiceListings = async (req, res) => {
  const data = await listingsService.listForService({ publicId: req.validated.params.publicId, query: req.validated.query });
  res.json({ success: true, message: 'Provider listings', data });
};

const decideServiceListing = async (req, res) => {
  const { decision, note } = req.validated.body;
  const listing = await listingsService.decide({
    admin: req.admin,
    actorUserId: req.auth.userId,
    listingId: req.validated.params.id,
    decision,
    note,
    req,
  });
  res.json({
    success: true,
    message: decision === 'APPROVE' ? 'Listing approved' : 'Listing rejected',
    data: { listing },
  });
};

module.exports = {
  listAllServiceListings,
  getServiceListing,
  listServiceListings,
  decideServiceListing,
  listCategories,
  getCategory,
  createCategory,
  updateCategory,
  setCategoryStatus,
  deleteCategory,
  listServices,
  getService,
  createService,
  updateService,
  setServiceStatus,
  setServicePublish,
};

