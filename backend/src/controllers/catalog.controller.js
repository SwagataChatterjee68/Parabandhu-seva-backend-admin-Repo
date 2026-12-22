// Public customer catalog (/api/services).
const catalogService = require('../services/catalog.service');
const discoveryService = require('../services/discovery.service');

const listCategories = async (req, res) => {
  const data = await catalogService.listCategories();
  res.json({ success: true, message: 'Service categories', data });
};

const listServices = async (req, res) => {
  const data = await catalogService.listServices(req.validated.query);
  res.json({ success: true, message: 'Services', data });
};

const getService = async (req, res) => {
  const service = await catalogService.getService(req.validated.params.publicId);
  res.json({ success: true, message: 'Service', data: { service } });
};

// Provider discovery (Phase 6.4): app login required.
const listProviders = async (req, res) => {
  const data = await discoveryService.findProviders({
    userId: req.auth.userId,
    publicId: req.validated.params.publicId,
    query: req.validated.query,
  });
  res.json({ success: true, message: data.items.length ? 'Providers near you' : 'No providers found in this area yet', data });
};

module.exports = { listCategories, listServices, getService, listProviders };
