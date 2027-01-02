// Shared by the case services: reading with the owner condition, locks, history and views.
//
// A case belongs to ONE client and ONE advocate. `side` is 'CLIENT' or 'ADVOCATE' and comes
// from the route, never from the request. Every query contains the owner condition, so
// someone else's case is simply not found (404). There is no admin side: admins only get
// counts (adminAppointment.service.js), and the code and status in a complaint.
//
// Locks: the same rows in the same order as appointments (appointment.store.js).
const ApiError = require('../../utils/ApiError');
const store = require('./appointment.store');
const rules = require('./caseStatus.rules');
const notification = require('./legalNotification.service');

const caseNotFound = () => new ApiError(404, 'Case not found', undefined, 'CASE_NOT_FOUND');
const ownedBy = (side, userId) => (side === 'CLIENT' ? { clientId: BigInt(userId) } : { advocate: { userId: BigInt(userId) } });

const PARTIES = { id: true, caseCode: true, status: true, clientId: true, advocateId: true, advocate: { select: { userId: true, verificationStatus: true } } };
const selectFor = (now) => ({
  ...PARTIES,
  title: true,
  description: true,
  caseType: true,
  courtName: true,
  courtCaseNo: true,
  cnrNumber: true,
  closingNote: true,
  createdAt: true,
  updatedAt: true,
  acceptedAt: true,
  closedAt: true,
  practiceArea: { select: { id: true, name: true } },
  sourceAppointment: { select: { appointmentCode: true } },
  client: { select: { fullName: true } },
  advocate: { select: { userId: true, verificationStatus: true, user: { select: { publicId: true, fullName: true, avatarUrl: true } } } },
  hearings: { where: { status: 'SCHEDULED', hearingAt: { gte: now } }, orderBy: [{ hearingAt: 'asc' }, { id: 'asc' }], take: 1, select: { id: true, hearingAt: true, purpose: true, courtRoom: true } },
});

const find = async (client, { side, userId, code }, select = PARTIES) => {
  const row = await client.legalCase.findFirst({ where: { caseCode: code, ...ownedBy(side, userId) }, select });
  if (!row) throw caseNotFound();
  return row;
};

const assertApproved = (side, advocate) => {
  if (side === 'ADVOCATE' && advocate.verificationStatus !== 'APPROVED') throw new ApiError(403, 'This role is suspended. Please contact support.', undefined, 'ROLE_SUSPENDED');
};

// Runs fn(tx, case) with the locks held and the case read after them.
const change = async (prisma, who, now, fn) => {
  const before = await find(prisma, who);
  return store.inTransaction(prisma, async (tx) => {
    await store.lockParties(tx, { userIds: [before.clientId, before.advocate.userId], advocateId: before.advocateId });
    const current = await find(tx, who, selectFor(now));
    assertApproved(who.side, current.advocate);
    return fn(tx, current);
  });
};

// Nothing private is ever written here, because both sides read the history.
const addEvent = (tx, c, { eventType, side, userId, reason = null, now, from = c.status, to = c.status }) =>
  tx.legalCaseEvent.create({
    data: { caseId: c.id, eventType, fromStatus: from, toStatus: to, actorUserId: BigInt(userId), actorRole: side, reason, createdAt: now },
  });
// For changes that both sides can see. A private note or document must NOT do this: the
// client could see from the time that something private was added.
const touch = (tx, c, now) => tx.legalCase.update({ where: { id: c.id }, data: { updatedAt: now } });

const otherSide = (c, side) => (side === 'CLIENT' ? { userId: c.advocate.userId, side: 'ADVOCATE' } : { userId: c.clientId, side: 'CLIENT' });
const tellOther = (type, c, side, deps) => notification.send(type, { ...otherSide(c, side), caseCode: c.caseCode }, deps);

const iso = (d) => (d ? new Date(d).toISOString() : null);
const NOTICE = 'This is a private workspace for you and the advocate. It is not a court filing, a vakalatnama or a legal agreement. Please confirm hearing dates with the advocate or the court.';

const view = (c, side) => {
  const [next] = rules.isFinal(c.status) ? [] : c.hearings;
  return {
    caseCode: c.caseCode,
    status: c.status,
    caseType: c.caseType,
    practiceArea: c.practiceArea ? { id: Number(c.practiceArea.id), name: c.practiceArea.name } : null,
    title: c.title,
    description: c.description,
    court: { name: c.courtName, caseNo: c.courtCaseNo, cnrNumber: c.cnrNumber },
    nextHearing: next ? { id: Number(next.id), hearingAt: iso(next.hearingAt), purpose: next.purpose, courtRoom: next.courtRoom } : null,
    appointmentCode: c.sourceAppointment.appointmentCode,
    ...(side === 'CLIENT'
      ? { advocate: { publicId: c.advocate.user.publicId, fullName: c.advocate.user.fullName, avatarUrl: c.advocate.user.avatarUrl } }
      : { client: { fullName: c.client.fullName } }),
    closingNote: c.closingNote,
    createdAt: iso(c.createdAt),
    updatedAt: iso(c.updatedAt),
    acceptedAt: iso(c.acceptedAt),
    closedAt: iso(c.closedAt),
    readOnly: !rules.WRITABLE.includes(c.status),
    availableActions: rules.availableActions(c.status, side),
    notice: NOTICE,
  };
};

module.exports = { PARTIES, selectFor, ownedBy, caseNotFound, assertApproved, find, change, addEvent, touch, tellOther, view, iso };
