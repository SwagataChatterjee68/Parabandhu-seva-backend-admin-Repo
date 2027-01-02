// Appointment monitoring for the Admin Panel (L-42, L-43, L-45): who, when and status.
//
// Admins never see the client's note, meeting details, summary, private note, practice area,
// or a reason written by the client or the advocate. Those columns are not even read here.
const store = require('./appointment.store');
const notification = require('./legalNotification.service');
const { auditIn } = require('./legalAudit');
const { midnightOf, DAY } = require('./appointment.rules');

const readOne = async (client, where) => {
  const row = await store.find(client, where, store.ADMIN_SELECT);
  return { appointment: { ...store.adminView(row), history: await store.loadHistory(client, row.id, { forAdmin: true }) } };
};

// from, to: India dates of the appointment, both included.
const list = async ({ status, view, advocatePublicId, code, from, to, page, pageSize }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const where = {
    ...store.listWhere({ view, status }, now),
    ...(code ? { appointmentCode: code } : {}),
    ...(advocatePublicId ? { advocate: { user: { publicId: advocatePublicId } } } : {}),
    ...(from || to
      ? { appointmentAt: { ...(from ? { gte: new Date(midnightOf(from)) } : {}), ...(to ? { lt: new Date(midnightOf(to) + DAY) } : {}) } }
      : {}),
  };
  const { rows, pagination } = await store.list(prisma, { where, select: store.ADMIN_SELECT, view, page, pageSize });
  return { items: rows.map(store.adminView), pagination };
};
const get = async ({ code }, deps = {}) => readOne(store.context(deps).prisma, { appointmentCode: code });

const cancel = async ({ code, reason, admin, req }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const where = { appointmentCode: code };
  const { parties, ...result } = await store.change(prisma, where, store.ADMIN_SELECT, async (tx, a) => {
    await store.doAction(tx, a, 'ADMIN_CANCEL', { now, reason });
    await auditIn(tx, { admin, req, action: 'LEGAL_APPOINTMENT_CANCELLED', targetType: 'advocate_appointment', targetId: a.id, metadata: { appointmentCode: code, from: a.status, reason } });
    return { ...(await readOne(tx, where)), parties: [[a.clientId, 'CLIENT'], [a.advocate.userId, 'ADVOCATE']] };
  });
  for (const [userId, side] of parties) await notification.send('LEGAL_APPOINTMENT_CANCELLED', { userId, appointmentCode: code, side }, { ...deps, prisma });
  return result;
};

// Counts only. overlappingAppointments must always be 0: it is the check, after launch, that
// the protection against double booking works on the real database (design section 17.2).
const overview = async (deps = {}) => {
  const { prisma, now } = store.context(deps);
  const [waitingApplications, byStatus, casesByStatus, complaintsByStatus, upcoming, overlapping] = await Promise.all([
    prisma.advocateProfile.count({ where: { verificationStatus: 'PENDING' } }),
    prisma.advocateAppointment.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.legalCase.groupBy({ by: ['status'], _count: { _all: true } }), // admins see only counts (and the code and status in a complaint)
    prisma.legalComplaint.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.advocateAppointment.count({ where: store.listWhere({ view: 'UPCOMING' }, now) }),
    prisma.$queryRaw`SELECT COUNT(*) AS total
       FROM advocate_appointments a
       JOIN advocate_appointments b ON b.advocate_id = a.advocate_id AND b.id > a.id AND b.appointment_at < a.ends_at AND a.appointment_at < b.ends_at
      WHERE a.status IN ('PENDING', 'CONFIRMED') AND b.status IN ('PENDING', 'CONFIRMED') AND a.ends_at > ${now}`,
  ]);
  const counts = { PENDING: 0, CONFIRMED: 0, COMPLETED: 0, CANCELLED: 0, NO_SHOW: 0 };
  for (const row of byStatus) counts[row.status] = row._count._all;
  const cases = { PROPOSED: 0, ACTIVE: 0, ON_HOLD: 0, CLOSED: 0, DECLINED: 0, WITHDRAWN: 0 };
  for (const row of casesByStatus) cases[row.status] = row._count._all;
  const complaints = { OPEN: 0, IN_REVIEW: 0, RESOLVED: 0, REJECTED: 0 };
  for (const row of complaintsByStatus) complaints[row.status] = row._count._all;
  return { waitingApplications, appointments: counts, cases, complaints, upcomingAppointments: upcoming, overlappingAppointments: Number(overlapping[0]?.total ?? 0) };
};

module.exports = { list, get, cancel, overview };
