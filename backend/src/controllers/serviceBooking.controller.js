// Service bookings (Phase 6.8). The customer and provider always come from the login
// (req.auth.userId); everything else is checked in services/serviceBooking.service.js.
const bookingService = require('../services/serviceBooking.service');

// POST /api/services/:publicId/bookings  (201 created; 200 when an idempotencyKey replays)
const createBooking = async (req, res) => {
  const { booking, created } = await bookingService.create({
    userId: req.auth.userId,
    publicId: req.validated.params.publicId,
    data: req.validated.body,
  });
  res
    .status(created ? 201 : 200)
    .json({ success: true, message: created ? 'Booking requested' : 'Booking already requested', data: { booking, created } });
};

// ---- Customer: /api/customer/bookings ----
const listCustomerBookings = async (req, res) => {
  const data = await bookingService.listForCustomer({ userId: req.auth.userId, query: req.validated.query });
  res.json({ success: true, message: 'Your bookings', data });
};

const getCustomerBooking = async (req, res) => {
  const booking = await bookingService.getForCustomer({ userId: req.auth.userId, bookingId: req.validated.params.bookingId });
  res.json({ success: true, message: 'Booking', data: { booking } });
};

const cancelBooking = async (req, res) => {
  const { booking, alreadyCancelled } = await bookingService.cancel({
    userId: req.auth.userId,
    bookingId: req.validated.params.bookingId,
    reason: req.validated.body.reason,
  });
  res.json({ success: true, message: alreadyCancelled ? 'Booking was already cancelled' : 'Booking cancelled', data: { booking, alreadyCancelled } });
};

// ---- Provider: /api/provider/bookings ----
const listProviderBookings = async (req, res) => {
  const data = await bookingService.listForProvider({ userId: req.auth.userId, query: req.validated.query });
  res.json({ success: true, message: 'Booking requests', data });
};

const getProviderBooking = async (req, res) => {
  const booking = await bookingService.getForProvider({ userId: req.auth.userId, bookingId: req.validated.params.bookingId });
  res.json({ success: true, message: 'Booking', data: { booking } });
};

const acceptBooking = async (req, res) => {
  const booking = await bookingService.accept({ userId: req.auth.userId, bookingId: req.validated.params.bookingId });
  res.json({ success: true, message: 'Booking accepted', data: { booking } });
};

const rejectBooking = async (req, res) => {
  const booking = await bookingService.reject({
    userId: req.auth.userId,
    bookingId: req.validated.params.bookingId,
    reason: req.validated.body.reason,
  });
  res.json({ success: true, message: 'Booking rejected', data: { booking } });
};

const startBooking = async (req, res) => {
  const booking = await bookingService.start({ userId: req.auth.userId, bookingId: req.validated.params.bookingId });
  res.json({ success: true, message: 'Service started', data: { booking } });
};

const updateBookingProgress = async (req, res) => {
  const booking = await bookingService.updateProgress({
    userId: req.auth.userId,
    bookingId: req.validated.params.bookingId,
    note: req.validated.body.note,
  });
  res.json({ success: true, message: 'Booking progress updated', data: { booking } });
};

module.exports = {
  createBooking,
  listCustomerBookings,
  getCustomerBooking,
  cancelBooking,
  listProviderBookings,
  getProviderBooking,
  acceptBooking,
  rejectBooking,
  startBooking,
  updateBookingProgress,
};
