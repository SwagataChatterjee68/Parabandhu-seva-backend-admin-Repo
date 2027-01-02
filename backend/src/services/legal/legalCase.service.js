// Legal cases (design section 8): the advocate proposes a case from an own appointment, the
// client accepts or declines, and the advocate keeps the details and the status.
//
// Proposing and accepting start something new, so they need the booking switch (OFF by
// default). Everything in an accepted case keeps working when the switch is turned off.
const ApiError = require('../../utils/ApiError');
const settingsStore = require('./legalSettings.store');
const store = require('./appointment.store');
const { DAY } = require('./appointment.rules');
const cases = require('./legalCase.store');
const rules = require('./caseStatus.rules');
const { newCode } = require('./legalCode');

const readOne = async (client, who, now) => ({ case: cases.view(await cases.find(client, who, cases.selectFor(now)), who.side) });

const assertOwnArea = (practiceAreas, practiceAreaId) => {
  if (!practiceAreas.some((x) => x.practiceArea.isActive && Number(x.practiceArea.id) === practiceAreaId)) {
    throw new ApiError(400, 'Choose one of your practice areas', [{ field: 'practiceAreaId', message: 'Choose one of your practice areas' }], 'PRACTICE_AREA_UNAVAILABLE');
  }
};
const OWN_AREAS = { select: { practiceArea: { select: { id: true, isActive: true } } } };

const courtColumns = (court = {}) => ({
  ...(court.name === undefined ? {} : { courtName: court.name }),
  ...(court.caseNo === undefined ? {} : { courtCaseNo: court.caseNo }),
  ...(court.cnrNumber === undefined ? {} : { cnrNumber: court.cnrNumber }),
});

// ---- Proposing (L-22) -----------------------------------------------------------------------------
const propose = async ({ userId, data }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  await settingsStore.assertFeatureOpen('booking', { ...deps, prisma });
  const mine = { appointmentCode: data.appointmentCode, advocate: { userId: BigInt(userId) } };
  const select = { id: true, clientId: true, advocateId: true, status: true, advocate: { select: { userId: true, verificationStatus: true, practiceAreas: OWN_AREAS } } };
  const before = await store.find(prisma, mine, select);

  const created = await store.inTransaction(prisma, async (tx) => {
    await store.lockParties(tx, { userIds: [before.clientId, before.advocate.userId], advocateId: before.advocateId });
    const a = await store.find(tx, mine, select);
    cases.assertApproved('ADVOCATE', a.advocate);
    if (!['CONFIRMED', 'COMPLETED'].includes(a.status)) throw new ApiError(409, 'A case needs a confirmed or completed appointment', { status: a.status }, 'INVALID_TRANSITION');
    assertOwnArea(a.advocate.practiceAreas, data.practiceAreaId);
    if (await tx.legalCase.count({ where: { sourceAppointmentId: a.id, status: { in: rules.OPEN } } })) {
      throw new ApiError(409, 'This appointment already has an open case', undefined, 'CASE_ALREADY_OPEN');
    }
    const client = await tx.user.findUnique({ where: { id: a.clientId }, select: { status: true, deletedAt: true } });
    if (!client || client.status !== 'ACTIVE' || client.deletedAt) throw new ApiError(409, 'This client no longer uses the app', undefined, 'CLIENT_NOT_AVAILABLE');
    const row = await tx.legalCase.create({
      data: {
        caseCode: newCode('LC'),
        clientId: a.clientId,
        advocateId: a.advocateId,
        sourceAppointmentId: a.id,
        practiceAreaId: BigInt(data.practiceAreaId),
        caseType: data.caseType,
        title: data.title,
        description: data.description ?? null,
        ...courtColumns(data.court),
        status: 'PROPOSED',
        createdAt: now,
        updatedAt: now,
      },
      select: { id: true, caseCode: true, status: true },
    });
    await cases.addEvent(tx, row, { eventType: 'PROPOSED', side: 'ADVOCATE', userId, now, from: null });
    return { ...(await readOne(tx, { side: 'ADVOCATE', userId, code: row.caseCode }, now)), parties: { ...a, caseCode: row.caseCode } };
  });
  await cases.tellOther('LEGAL_CASE_PROPOSED', created.parties, 'ADVOCATE', { ...deps, prisma });
  return { case: created.case };
};

// ---- Viewing (L-23, L-24, L-29) ----------------------------------------------------------------------
const list = async ({ side, userId, view, status, caseType, page, pageSize }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const where = {
    ...cases.ownedBy(side, userId),
    ...(view === 'OPEN' ? { AND: [{ status: { in: rules.OPEN } }] } : {}),
    ...(view === 'ENDED' ? { AND: [{ status: { notIn: rules.OPEN } }] } : {}),
    ...(status ? { status } : {}),
    ...(caseType ? { caseType } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.legalCase.findMany({ where, select: cases.selectFor(now), orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.legalCase.count({ where }),
  ]);
  return { items: rows.map((c) => cases.view(c, side)), pagination: { page, pageSize, total } };
};
const get = async ({ side, userId, code }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  return readOne(prisma, { side, userId, code }, now);
};
const events = async ({ side, userId, code }, deps = {}) => {
  const { prisma } = store.context(deps);
  const { id } = await cases.find(prisma, { side, userId, code });
  const rows = await prisma.legalCaseEvent.findMany({ where: { caseId: id }, select: { eventType: true, toStatus: true, actorRole: true, reason: true, createdAt: true }, orderBy: { id: 'asc' } });
  return { items: rows.map((e) => ({ event: e.eventType, status: e.toStatus, by: e.actorRole, at: cases.iso(e.createdAt), reason: e.reason })) };
};

// ---- Details (L-27) --------------------------------------------------------------------------------------
const edit = async ({ userId, code, data }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const who = { side: 'ADVOCATE', userId, code };
  const { changed, c, ...result } = await cases.change(prisma, who, now, async (tx, current) => {
    rules.assertWritable(current.status);
    const { court, practiceAreaId, ...rest } = data;
    const before = { ...current, practiceAreaId: current.practiceArea ? Number(current.practiceArea.id) : null };
    const wanted = { ...rest, ...courtColumns(court), ...(practiceAreaId === undefined ? {} : { practiceAreaId }) };
    const keys = Object.keys(wanted).filter((k) => wanted[k] !== undefined && wanted[k] !== before[k]);
    if (keys.length) {
      if (keys.includes('practiceAreaId')) {
        const profile = await tx.advocateProfile.findUnique({ where: { id: current.advocateId }, select: { practiceAreas: OWN_AREAS } });
        assertOwnArea(profile.practiceAreas, practiceAreaId);
      }
      const columns = Object.fromEntries(keys.map((k) => [k, k === 'practiceAreaId' ? BigInt(wanted[k]) : wanted[k]]));
      await tx.legalCase.update({ where: { id: current.id }, data: { ...columns, updatedAt: now } });
      await cases.addEvent(tx, current, { eventType: 'DETAILS_UPDATED', side: 'ADVOCATE', userId, now });
    }
    return { ...(await readOne(tx, who, now)), changed: keys.length > 0, c: current };
  });
  if (changed) await cases.tellOther('LEGAL_CASE_UPDATED', c, 'ADVOCATE', { ...deps, prisma });
  return result;
};

// ---- Status (L-25, L-26, L-28) ------------------------------------------------------------------------------
// note: an advocate's closing note is kept in the case; every other note goes to the history.
const act = async ({ side, userId, code, action, note = null, consentVersion }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  let settings;
  if (action === 'ACCEPT') {
    settings = await settingsStore.assertFeatureOpen('booking', { ...deps, prisma });
    if (consentVersion !== settings.consentVersion) {
      throw new ApiError(409, 'The terms have changed. Please read and accept the current terms.', { consentVersion: settings.consentVersion }, 'CONSENT_OUTDATED');
    }
  } else settings = await settingsStore.read(prisma);
  const who = { side, userId, code };
  const { c, ...result } = await cases.change(prisma, who, now, async (tx, current) => {
    const { to, event } = rules.assertAction(action, current.status, side);
    const keep = settings.closedCaseRetentionDays;
    const isClosingNote = action === 'CLOSE' && side === 'ADVOCATE';
    const data = {
      status: to,
      updatedAt: now,
      ...(action === 'ACCEPT' ? { acceptedAt: now, consentVersion } : {}),
      ...(rules.isFinal(to) ? { closedAt: now, purgeAfter: keep ? new Date(`${new Date(now.getTime() + keep * DAY).toISOString().slice(0, 10)}T00:00:00.000Z`) : null } : {}),
      ...(isClosingNote ? { closingNote: note } : {}),
    };
    const { count } = await tx.legalCase.updateMany({ where: { id: current.id, status: current.status }, data });
    if (count !== 1) throw new ApiError(409, 'The case was changed just now. Refresh and try again.', undefined, 'CASE_CHANGED');
    await cases.addEvent(tx, current, { eventType: event, side, userId, reason: isClosingNote ? null : note, now, to });
    return { ...(await readOne(tx, who, now)), c: current };
  });
  await cases.tellOther('LEGAL_CASE_UPDATED', c, side, { ...deps, prisma });
  return result;
};

module.exports = { propose, list, get, events, edit, act };
