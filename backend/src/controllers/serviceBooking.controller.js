// Service bookings (Phase 6.8). The customer and provider always come from the login
// (req.auth.userId); everything else is checked in services/serviceBooking.service.js.
const bookingService = require('../services/serviceBooking.service');
const providerHours = require('../services/providerHours.service');
const quotes = require('../services/bookingQuote.service');
const followUp = require('../services/bookingFollowUp.service');
const chat = require('../services/bookingChat.service');
const location = require('../services/bookingLocation.service');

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
  const booking = await bookingService.accept({
    userId: req.auth.userId,
    bookingId: req.validated.params.bookingId,
    seenScheduledAt: req.validated.body.scheduledAt,
  });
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

const completeBooking = async (req, res) => {
  const booking = await bookingService.complete({
    userId: req.auth.userId,
    bookingId: req.validated.params.bookingId,
    finalAmount: req.validated.body.finalAmount,
    note: req.validated.body.note,
  });
  res.json({ success: true, message: 'Booking completed', data: { booking } });
};

const cancelProviderBooking = async (req, res) => {
  const booking = await bookingService.cancelByProvider({
    userId: req.auth.userId,
    bookingId: req.validated.params.bookingId,
    reason: req.validated.body.reason,
  });
  res.json({ success: true, message: 'Booking cancelled', data: { booking } });
};

const own = (req) => ({ userId: req.auth.userId, bookingId: req.validated.params.bookingId, ...req.validated.body });

const rescheduleBooking = async (req, res) => {
  res.json({ success: true, message: 'New time sent to the provider', data: { booking: await bookingService.reschedule(own(req)) } });
};

const sendQuote = async (req, res) => {
  res.status(201).json({ success: true, message: 'Quote sent to the customer', data: { booking: await quotes.sendQuote(own(req)) } });
};

const decideQuote = async (req, res) => {
  const booking = await quotes.decideQuote(own(req));
  res.json({ success: true, message: req.validated.body.decision === 'ACCEPT' ? 'Quote accepted' : 'Quote refused', data: { booking } });
};

const reviewBooking = async (req, res) => {
  res.status(201).json({ success: true, message: 'Thank you for your review', data: { booking: await followUp.createReview(own(req)) } });
};

const disputeBooking = async (req, res) => {
  res.json({ success: true, message: 'Your complaint was sent to support', data: { booking: await followUp.openDispute(own(req)) } });
};

const markCashReceived = async (req, res) => {
  const data = await followUp.markCashReceived(own(req));
  res.json({ success: true, message: data.alreadyReceived ? 'Cash was already recorded' : 'Cash payment recorded', data });
};

const getCashSummary = async (req, res) => {
  res.json({ success: true, message: 'Cash summary', data: await followUp.cashSummary({ userId: req.auth.userId, query: req.validated.query }) });
};

// GET /api/providers/:publicId/reviews (any signed-in app user)
const listProviderReviews = async (req, res) => {
  const data = await followUp.listProviderReviews({ publicId: req.validated.params.publicId, ...req.validated.query });
  res.json({ success: true, message: 'Provider reviews', data });
};

const listOwnReviews = async (req, res) => {
  const data = await followUp.listOwnReviews({ userId: req.auth.userId, ...req.validated.query });
  res.json({ success: true, message: 'Your reviews', data });
};

const getWorkingHours = async (req, res) => {
  res.json({ success: true, message: 'Working hours', data: await providerHours.getOwn({ userId: req.auth.userId }) });
};

const saveWorkingHours = async (req, res) => {
  const data = await providerHours.replaceOwn({ userId: req.auth.userId, days: req.validated.body.days });
  res.json({ success: true, message: 'Working hours saved', data });
};

// GET /api/providers/:publicId/available-times (any signed-in app user)
const getAvailableTimes = async (req, res) => {
  const data = await providerHours.availableTimes({ publicId: req.validated.params.publicId, date: req.validated.query.date });
  res.json({ success: true, message: 'Available times', data });
};

// ---- Chat of a booking: the same three handlers for both sides ----
const chatHandlers = (side) => ({
  list: async (req, res) => {
    res.json({ success: true, message: 'Messages', data: await chat.list({ ...own(req), ...req.validated.query, side }) });
  },
  send: async (req, res) => {
    res.status(201).json({ success: true, message: 'Message sent', data: { message: await chat.send({ ...own(req), side }) } });
  },
  read: async (req, res) => {
    res.json({ success: true, message: 'Messages marked as read', data: await chat.markRead({ ...own(req), side }) });
  },
});

const shareLocation = async (req, res) => {
  res.json({ success: true, message: 'Location shared', data: await location.share(own(req)) });
};

const stopLocation = async (req, res) => {
  res.json({ success: true, message: 'Location sharing stopped', data: await location.stop(own(req)) });
};

const getProviderLocation = async (req, res) => {
  res.json({ success: true, message: 'Provider location', data: await location.getForCustomer(own(req)) });
};

module.exports = {
  shareLocation,
  stopLocation,
  getProviderLocation,
  customerChat: chatHandlers('CUSTOMER'),
  providerChat: chatHandlers('PROVIDER'),
  getWorkingHours,
  saveWorkingHours,
  getAvailableTimes,
  sendQuote,
  decideQuote,
  rescheduleBooking,
  reviewBooking,
  disputeBooking,
  markCashReceived,
  getCashSummary,
  listProviderReviews,
  listOwnReviews,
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
  completeBooking,
  cancelProviderBooking,
};
