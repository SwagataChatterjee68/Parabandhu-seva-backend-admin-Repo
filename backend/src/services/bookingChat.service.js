// Chat between the customer and the provider of one booking. Tables: conversations,
// conversation_participants, messages (text only).
//
//   * Opens when the provider accepts, like the phone number. Messages can be sent while the
//     booking is ACCEPTED, IN_PROGRESS or DISPUTED, and for 72 hours after completion
//     (rules.canChat). After that, and after a cancellation, the chat can only be read.
//   * The conversation is created with the first message. `conversations` has no booking
//     column, so it is linked through the booking's BOOKING_CHAT_STARTED event
//     (metadata.conversationId). That event is not shown in the app's booking history.
//   * Sending locks the booking row: two first messages at once make one conversation, a
//     message never races with a status change, and message times follow message ids.
// The other side gets a push without the message text; there is no /api/notifications entry
// per message. New messages while the chat is open: the app polls with afterId.
const ApiError = require('../utils/ApiError');
const { getPrisma } = require('../config/prisma');
const { getProviderProfile } = require('./providerListing.service');
const { notifyBooking } = require('./bookingNotification.service');
const rules = require('./serviceBooking.rules');
const { eventData, bookingNotFound, lockBooking, loadBookingEvents, countUnread } = require('./serviceBooking.service');

const { EVENT_TYPES } = rules;

// side: 'CUSTOMER' | 'PROVIDER' - which end of the booking the signed-in user must be.
const ownBooking = async (prisma, { userId, bookingId, side }) => {
  const id = BigInt(bookingId);
  if (side === 'CUSTOMER') return { id, customerId: BigInt(userId) };
  return { id, providerId: (await getProviderProfile(prisma, userId)).id };
};

const load = async (prisma, where) => {
  const booking = await prisma.serviceBooking.findFirst({ where });
  if (!booking) throw bookingNotFound();
  const events = await loadBookingEvents(prisma, booking.id);
  return { booking, events, conversationId: rules.conversationIdOf(events) };
};

const toDto = (m, me) => ({
  id: Number(m.id),
  isMine: m.senderId === me,
  body: m.deletedAt ? null : m.body, // null: the sender deleted their account
  createdAt: new Date(m.createdAt).toISOString(),
});

// Oldest first. Without a cursor: the latest messages. hasMore: more in the asked direction.
const list = async ({ userId, bookingId, side, afterId, beforeId, limit = 50 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const me = BigInt(userId);
  const { booking, events, conversationId } = await load(prisma, await ownBooking(prisma, { userId, bookingId, side }));
  const canSend = rules.canChat(booking, events, now);
  if (!conversationId) return { items: [], hasMore: false, canSend, unreadCount: 0, otherLastReadAt: null };

  const cursor = afterId ? { id: { gt: BigInt(afterId) } } : beforeId ? { id: { lt: BigInt(beforeId) } } : {};
  const [rows, unreadCount, other] = await Promise.all([
    prisma.message.findMany({ where: { conversationId, ...cursor }, orderBy: { id: afterId ? 'asc' : 'desc' }, take: limit + 1 }),
    countUnread(prisma, conversationId, me),
    prisma.conversationParticipant.findFirst({ where: { conversationId, userId: { not: me } }, select: { lastReadAt: true } }),
  ]);
  const page = rows.slice(0, limit);
  if (!afterId) page.reverse();
  return {
    items: page.map((m) => toDto(m, me)),
    hasMore: rows.length > limit,
    canSend,
    unreadCount,
    otherLastReadAt: other?.lastReadAt ? new Date(other.lastReadAt).toISOString() : null,
  };
};

const send = async ({ userId, bookingId, side, body }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const me = BigInt(userId);
  const where = await ownBooking(prisma, { userId, bookingId, side });
  const { booking, message } = await prisma.$transaction(async (tx) => {
    await lockBooking(tx, where.id);
    const found = await load(tx, where);
    if (!rules.canChat(found.booking, found.events, now)) {
      throw new ApiError(409, 'Messages cannot be sent for this booking now', { status: found.booking.status }, 'CHAT_CLOSED');
    }
    let { conversationId } = found;
    if (!conversationId) {
      const profile = await tx.providerProfile.findUnique({ where: { id: found.booking.providerId }, select: { userId: true } });
      const conversation = await tx.conversation.create({
        data: {
          conversationType: 'DIRECT',
          createdBy: me,
          conversationParticipants: { create: [{ userId: found.booking.customerId }, { userId: profile.userId }] },
        },
      });
      conversationId = conversation.id;
      await tx.serviceBookingEvent.create({
        data: eventData({
          bookingId: found.booking.id,
          eventType: EVENT_TYPES.CHAT_STARTED,
          fromStatus: found.booking.status,
          toStatus: found.booking.status,
          actorUserId: me,
          actorRole: side === 'CUSTOMER' ? 'CUSTOMER' : 'SERVICE_PROVIDER',
          metadata: { conversationId: Number(conversationId) },
        }),
      });
    }
    return { booking: found.booking, message: await tx.message.create({ data: { conversationId, senderId: me, messageType: 'TEXT', body } }) };
  });
  await notifyBooking('MESSAGE', booking, { ...deps, prisma, to: side === 'CUSTOMER' ? 'PROVIDER' : 'CUSTOMER' });
  return toDto(message, me);
};

// Everything up to messageId (the newest one on the screen) is read. Never moves back.
const markRead = async ({ userId, bookingId, side, messageId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const me = BigInt(userId);
  const { conversationId } = await load(prisma, await ownBooking(prisma, { userId, bookingId, side }));
  const message = conversationId && (await prisma.message.findFirst({ where: { id: BigInt(messageId), conversationId }, select: { createdAt: true } }));
  if (!message) throw new ApiError(404, 'Message not found', undefined, 'MESSAGE_NOT_FOUND');
  await prisma.conversationParticipant.updateMany({
    where: { conversationId, userId: me, OR: [{ lastReadAt: null }, { lastReadAt: { lt: message.createdAt } }] },
    data: { lastReadAt: message.createdAt },
  });
  return { unreadCount: await countUnread(prisma, conversationId, me) };
};

module.exports = { list, send, markRead };
