// Platform commission on Local Service bookings.
//
// The percentage is set in the admin panel and stored in `commission_rules` under one
// service_key. A change closes the active rule and adds a new one, so the old rates stay
// as history. No active rule (or 0%) means no commission.
//
// The rate is read when the provider confirms the cash payment and is copied to the
// `commissions` row, so a later change never alters a payment already recorded.
// The provider holds the cash: the commission row is what the provider owes the platform.
const { getPrisma } = require('../config/prisma');
const ApiError = require('../utils/ApiError');
const { tryWriteAuditLog } = require('./audit.service');
const { CASH_PAYMENT, money } = require('./serviceBooking.rules');

const SERVICE_KEY = 'SERVICE_BOOKING';
const PERCENT_LIMITS = Object.freeze({ min: 0, max: 50 });
const HISTORY_SIZE = 10;
const ACTIVE = Object.freeze({ serviceKey: SERVICE_KEY, isActive: true });

const loadActiveRule = (db) => db.commissionRule.findFirst({ where: ACTIVE, orderBy: { id: 'desc' } });

const hundredths = (value) => BigInt(Math.round(Number(value) * 100));
const fromPaise = (paise) => money(Number(paise) / 100);

// Whole paise, half a paisa rounds up.
const calculate = (gross, percent) => {
  const paise = hundredths(gross);
  const commission = (paise * hundredths(percent) + 5000n) / 10000n;
  return { grossAmount: fromPaise(paise), commissionAmount: fromPaise(commission), netAmount: fromPaise(paise - commission) };
};

// Inside the transaction that records the payment.
const recordCommission = async (tx, { payment, payeeUserId }) => {
  const rule = await loadActiveRule(tx);
  if (!rule || !(Number(rule.commissionPercent) > 0)) return;
  await tx.commission.create({
    data: { paymentId: payment.id, payeeUserId, commissionPercentSnapshot: rule.commissionPercent, ...calculate(payment.amount, rule.commissionPercent) },
  });
};

// An admin corrected the amount: the payment and its commission follow, at the recorded rate.
const correctCashPayment = async (tx, booking) => {
  const payment = await tx.payment.findFirst({ where: { ...CASH_PAYMENT, referenceId: booking.id }, select: { id: true, commission: true } });
  if (!payment) return;
  await tx.payment.update({ where: { id: payment.id }, data: { amount: booking.finalAmount } });
  if (payment.commission) {
    await tx.commission.update({
      where: { paymentId: payment.id },
      data: calculate(booking.finalAmount, payment.commission.commissionPercentSnapshot),
    });
  }
};

// ---- Admin panel ------------------------------------------------------------------
const versionOf = (rule) => (rule ? String(rule.id) : 'none');

const getAdminView = async (deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const rules = await prisma.commissionRule.findMany({ where: { serviceKey: SERVICE_KEY }, orderBy: { id: 'desc' }, take: HISTORY_SIZE });
  const active = rules.find((r) => r.isActive) || null;
  return {
    commissionPercent: active ? money(active.commissionPercent) : null, // null: never set
    limits: { ...PERCENT_LIMITS },
    version: versionOf(active),
    history: rules.map((r) => ({
      commissionPercent: money(r.commissionPercent),
      effectiveFrom: r.effectiveFrom,
      effectiveUntil: r.effectiveUntil,
      isActive: r.isActive,
    })),
  };
};

const settingsChanged = () =>
  new ApiError(
    409,
    'The commission was changed by someone else after you opened it. Reload to see the current value, then save again.',
    undefined,
    'SETTINGS_CHANGED'
  );

const updateCommission = async ({ admin, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const percent = money(data.commissionPercent);
  let before;
  let changed;
  try {
    ({ before, changed } = await prisma.$transaction(async (tx) => {
      // Two saves at the same time: the second waits here, or one of two first saves is refused.
      await tx.$queryRaw`SELECT id FROM commission_rules WHERE service_key = ${SERVICE_KEY} FOR UPDATE`;
      const active = await loadActiveRule(tx);
      if (versionOf(active) !== data.expectedVersion) throw settingsChanged();
      const current = active ? money(active.commissionPercent) : null;
      if (current === percent) return { before: current, changed: false };
      await tx.commissionRule.updateMany({ where: ACTIVE, data: { isActive: false, effectiveUntil: now } });
      await tx.commissionRule.create({ data: { serviceKey: SERVICE_KEY, commissionPercent: percent, effectiveFrom: now } });
      return { before: current, changed: true };
    }));
  } catch (err) {
    if (err?.code === 'P2034') throw settingsChanged(); // deadlock between two first saves
    throw err;
  }
  if (changed) {
    await (deps.audit || tryWriteAuditLog)({
      adminUserId: admin?.adminUserId ?? null,
      action: 'COMMISSION_UPDATED',
      targetType: 'commission_rules',
      targetId: null,
      req,
      metadata: { serviceKey: SERVICE_KEY, before, after: percent },
    });
  }
  return { ...(await getAdminView({ prisma })), changed };
};

module.exports = { SERVICE_KEY, PERCENT_LIMITS, calculate, recordCommission, correctCashPayment, getAdminView, updateCommission };
