// Admin service bookings (Phase 6.8A): read-only list / detail and the booking
// cancellation setting. Permissions are enforced on the routes:
//   list, detail, settings read: services.approve     settings save: Super Admin
const service = require('../services/admin/serviceBookings.service');
const settingsStore = require('../services/serviceBookingSettings.store');

const listBookings = async (req, res) => {
  const data = await service.list(req.validated.query);
  res.json({ success: true, message: 'Service bookings', data });
};

const getBooking = async (req, res) => {
  const data = await service.get({ bookingId: req.validated.params.bookingId });
  res.json({ success: true, message: 'Service booking', data });
};

const getBookingSettings = async (req, res) => {
  const data = await settingsStore.getAdminView({ admin: req.admin });
  res.json({ success: true, message: 'Service booking settings', data });
};

const updateBookingSettings = async (req, res) => {
  const data = await settingsStore.updateBookingSettings({ admin: req.admin, data: req.validated.body, req });
  res.json({
    success: true,
    message: data.changed.length ? 'Service booking settings saved' : 'Service booking settings saved (no values changed)',
    data,
  });
};

module.exports = { listBookings, getBooking, getBookingSettings, updateBookingSettings };
