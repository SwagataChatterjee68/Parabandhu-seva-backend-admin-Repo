// Hearings of a case (L-30). The advocate adds and updates them; the client sees them.
// The dates are typed in by the advocate: there is no connection to eCourts.
//
//   SCHEDULED -> COMPLETED | ADJOURNED | CANCELLED
// The next date can be given in the same step as COMPLETED or ADJOURNED.
const ApiError = require('../../utils/ApiError');
const store = require('./appointment.store');
const cases = require('./legalCase.store');
const rules = require('./caseStatus.rules');
const { indiaDate } = require('./appointment.rules');

const MAX_HEARINGS = 200;
const SELECT = { id: true, hearingAt: true, purpose: true, courtRoom: true, status: true, result: true };
const view = (h) => ({ id: Number(h.id), hearingAt: cases.iso(h.hearingAt), purpose: h.purpose, courtRoom: h.courtRoom, status: h.status, result: h.result });
const wrongStatus = (status) => new ApiError(409, `This is not possible: the hearing is ${status}`, { status }, 'INVALID_TRANSITION');

const load = async (client, caseId) =>
  (await client.legalCaseHearing.findMany({ where: { caseId }, select: SELECT, orderBy: [{ hearingAt: 'asc' }, { id: 'asc' }] })).map(view);

const list = async ({ side, userId, code }, deps = {}) => {
  const { prisma } = store.context(deps);
  const { id } = await cases.find(prisma, { side, userId, code });
  return { items: await load(prisma, id) };
};

const assertTimeFree = async (tx, caseId, hearingAt, exceptId) => {
  if (await tx.legalCaseHearing.count({ where: { caseId, status: 'SCHEDULED', hearingAt, ...(exceptId ? { id: { not: exceptId } } : {}) } })) {
    throw new ApiError(409, 'This hearing is already in the list', undefined, 'HEARING_EXISTS');
  }
};
const insert = async (tx, c, { hearingAt, purpose = null, courtRoom = null }, now) => {
  if ((await tx.legalCaseHearing.count({ where: { caseId: c.id } })) >= MAX_HEARINGS) throw new ApiError(409, 'This case has too many hearings', undefined, 'HEARING_LIMIT');
  await assertTimeFree(tx, c.id, hearingAt);
  await tx.legalCaseHearing.create({ data: { caseId: c.id, hearingAt, purpose, courtRoom, status: 'SCHEDULED', createdAt: now, updatedAt: now } });
};

const save = async ({ userId, code }, deps, work) => {
  const { prisma, now } = store.context(deps);
  const { c, changed, items } = await cases.change(prisma, { side: 'ADVOCATE', userId, code }, now, async (tx, current) => {
    rules.assertWritable(current.status);
    const eventTypes = await work(tx, current, now);
    for (const eventType of eventTypes) await cases.addEvent(tx, current, { eventType, side: 'ADVOCATE', userId, now });
    if (eventTypes.length) await cases.touch(tx, current, now);
    return { c: current, changed: eventTypes.length > 0, items: await load(tx, current.id) };
  });
  if (changed) await cases.tellOther('LEGAL_CASE_UPDATED', c, 'ADVOCATE', { ...deps, prisma });
  return { items };
};

const add = ({ userId, code, data }, deps = {}) =>
  save({ userId, code }, deps, async (tx, c, now) => {
    await insert(tx, c, data, now);
    return ['HEARING_ADDED'];
  });

const update = ({ userId, code, id, data }, deps = {}) =>
  save({ userId, code }, deps, async (tx, c, now) => {
    const h = await tx.legalCaseHearing.findFirst({ where: { id: BigInt(id), caseId: c.id }, select: SELECT });
    if (!h) throw new ApiError(404, 'Hearing not found', undefined, 'HEARING_NOT_FOUND');
    const { nextHearing, ...wanted } = data;
    const held = ['COMPLETED', 'ADJOURNED'].includes(wanted.status || h.status);
    // After the hearing only its result can still be corrected.
    if (h.status !== 'SCHEDULED' && Object.keys(wanted).some((k) => k !== 'result')) throw wrongStatus(h.status);
    if (wanted.result !== undefined && !held) throw wrongStatus(wanted.status || h.status);
    if (wanted.status === 'COMPLETED' && indiaDate(h.hearingAt) > indiaDate(now)) throw new ApiError(409, 'This hearing has not taken place yet', undefined, 'HEARING_NOT_HELD');

    const changed = Object.keys(wanted).filter((k) => (k === 'hearingAt' ? +wanted[k] !== +new Date(h[k]) : wanted[k] !== h[k]));
    if (changed.includes('hearingAt')) await assertTimeFree(tx, c.id, wanted.hearingAt, h.id);
    if (changed.length) {
      await tx.legalCaseHearing.update({
        where: { id: h.id },
        // A new date gets a new reminder.
        data: { ...Object.fromEntries(changed.map((k) => [k, wanted[k]])), ...(changed.includes('hearingAt') ? { remindedAt: null } : {}), updatedAt: now },
      });
    }
    if (nextHearing) await insert(tx, c, nextHearing, now);
    return [...(changed.length ? ['HEARING_UPDATED'] : []), ...(nextHearing ? ['HEARING_ADDED'] : [])];
  });

module.exports = { list, add, update };
