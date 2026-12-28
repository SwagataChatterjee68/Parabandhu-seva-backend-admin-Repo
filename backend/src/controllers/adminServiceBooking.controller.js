// Admin service bookings (Phase 6.8A): list / detail, support actions and the booking
// cancellation setting. Permissions are enforced on the routes:
//   list, detail, actions, settings read: services.approve     settings save: Super Admin
const service = require('../services/admin/serviceBookings.service');
const actions = require('../services/admin/bookingActions.service');
const settingsStore = require('../services/serviceBookingSettings.store');

const listBookings = async (req, res) => {
  const data = await service.list(req.validated.query);
  res.json({ success: true, message: 'Service bookings', data });
};

const getBooking = async (req, res) => {
  const data = await service.get({ bookingId: req.validated.params.bookingId });
  res.json({ success: true, message: 'Service booking', data });
};

// Each action answers with the fresh booking detail.
const act = (name, message) => async (req, res) => {
  const { bookingId } = req.validated.params;
  await actions[name]({ admin: req.admin, userId: req.auth.userId, bookingId, ...req.validated.body, req });
  res.json({ success: true, message, data: await service.get({ bookingId }) });
};
const cancelBooking = act('cancel', 'Booking cancelled');
const completeBooking = act('complete', 'Booking completed');
const resolveBookingDispute = act('resolveDispute', 'Complaint settled');
const removeBookingReview = act('removeReview', 'Review removed');
const correctBookingAmount = act('correctAmount', 'Final amount corrected');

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

module.exports = { listBookings, getBooking, cancelBooking, completeBooking, correctBookingAmount, resolveBookingDispute, removeBookingReview, getBookingSettings, updateBookingSettings };
