// Customer saved addresses (/api/customer/addresses, Phase 6.7), table `user_addresses`.
//
// Ownership: every query is scoped to the signed-in user's own users.id (req.auth),
// never to an id from the request body. Another customer's address id is reported
// exactly like an unknown id (404 ADDRESS_NOT_FOUND), so ids cannot be probed.
//
// Default address rule (a customer with at least one address has exactly one default):
//   * create: the new address becomes the default when isDefault is true, when it is the
//     customer's first address, or when the customer has no default yet.
//   * PATCH /:addressId/default: that address becomes the only default.
//   * delete of the default: the most recently added remaining address (highest id)
//     becomes the default. Deleting the last address leaves none.
// Every write that can change the default runs in ONE transaction that first locks the
// customer's users row (SELECT ... FOR UPDATE), so two simultaneous requests of the
// same customer cannot leave two defaults or none. Other customers are not blocked.
//
// Delete is a real DELETE: `user_addresses` has no soft-delete column, and
// service_bookings.address_id is ON DELETE SET NULL (a booking keeps its own
// address_snapshot).
//
// Privacy: address text and coordinates are returned only to their owner and are
// never written to logs or to the audit log.
const ApiError = require('../utils/ApiError');
const { getPrisma } = require('../config/prisma');
const { MAX_ADDRESSES_PER_CUSTOMER, INDIA_PIN, OTHER_POSTAL_CODE, ADDRESS_LABELS } = require('../validators/customerAddress.validators');

const EDITABLE_FIELDS = [
  'label',
  'recipientName',
  'phone',
  'addressLine1',
  'addressLine2',
  'landmark',
  'city',
  'district',
  'state',
  'postalCode',
  'countryCode',
  'latitude',
  'longitude',
];

const ORDER_BY = [{ isDefault: 'desc' }, { id: 'desc' }];

const toNumber = (v) => (v === null || v === undefined ? null : Number(typeof v === 'object' && v.toString ? v.toString() : v));
const iso = (d) => (d instanceof Date ? d.toISOString() : d ?? null);

// One line for display, built from the saved fields (no separate column).
const formatAddress = (row) => {
  const statePart = [row.state, row.postalCode].filter(Boolean).join(' ');
  const parts = [
    row.addressLine1,
    row.addressLine2,
    row.landmark ? `Near ${row.landmark}` : null,
    row.city,
    row.district && row.district !== row.city ? row.district : null,
    statePart,
  ];
  return parts.filter((p) => p && String(p).trim()).join(', ');
};

const toAddressDto = (row) => {
  const latitude = toNumber(row.latitude);
  const longitude = toNumber(row.longitude);
  const storedLabel = row.label ? String(row.label).toUpperCase() : null;
  return {
    id: Number(row.id),
    label: ADDRESS_LABELS.includes(storedLabel) ? storedLabel : 'OTHER',
    recipientName: row.recipientName ?? null,
    phone: row.phone ?? null,
    addressLine1: row.addressLine1,
    addressLine2: row.addressLine2 ?? null,
    landmark: row.landmark ?? null,
    city: row.city,
    district: row.district ?? null,
    state: row.state,
    postalCode: row.postalCode ?? null,
    countryCode: row.countryCode || 'IN',
    latitude,
    longitude,
    hasLocation: latitude !== null && longitude !== null,
    formattedAddress: formatAddress(row),
    isDefault: Boolean(row.isDefault),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
};

const notFound = () => new ApiError(404, 'Saved address not found', undefined, 'ADDRESS_NOT_FOUND');

const invalidPostalCode = (message) => new ApiError(400, 'Validation failed', [{ field: 'postalCode', message }], 'VALIDATION_ERROR');

const assertPostalCode = (code, country) => {
  if (code === null || code === undefined) return;
  if ((country || 'IN') === 'IN') {
    if (!INDIA_PIN.test(code)) throw invalidPostalCode('PIN code must be 6 digits and cannot start with 0');
  } else if (!OTHER_POSTAL_CODE.test(code)) {
    throw invalidPostalCode('Postal code must be 2-12 letters, digits, spaces or hyphens');
  }
};

// Serialises address writes of ONE customer (row lock on their users row).
const lockCustomer = (tx, userId) => tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;

const findOwn = (db, userId, addressId) => db.userAddress.findFirst({ where: { id: BigInt(addressId), userId } });

const list = async ({ userId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const rows = await prisma.userAddress.findMany({
    where: { userId: BigInt(userId) },
    orderBy: ORDER_BY,
    take: MAX_ADDRESSES_PER_CUSTOMER,
  });
  const items = rows.map(toAddressDto);
  const def = items.find((a) => a.isDefault);
  return { items, defaultAddressId: def ? def.id : null, limit: MAX_ADDRESSES_PER_CUSTOMER };
};

const get = async ({ userId, addressId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await findOwn(prisma, BigInt(userId), addressId);
  if (!row) throw notFound();
  return toAddressDto(row);
};

const create = async ({ userId, data }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const owner = BigInt(userId);
  assertPostalCode(data.postalCode, data.countryCode);

  const created = await prisma.$transaction(async (tx) => {
    await lockCustomer(tx, owner);
    const existing = await tx.userAddress.findMany({ where: { userId: owner }, select: { id: true, isDefault: true } });
    if (existing.length >= MAX_ADDRESSES_PER_CUSTOMER) {
      throw new ApiError(409, `You can save at most ${MAX_ADDRESSES_PER_CUSTOMER} addresses`, undefined, 'ADDRESS_LIMIT');
    }
    const makeDefault = data.isDefault === true || !existing.some((a) => a.isDefault);
    if (makeDefault) {
      await tx.userAddress.updateMany({ where: { userId: owner, isDefault: true }, data: { isDefault: false } });
    }
    const values = { userId: owner, isDefault: makeDefault };
    for (const k of EDITABLE_FIELDS) values[k] = data[k] === undefined ? null : data[k];
    values.label = data.label || 'OTHER';
    values.countryCode = data.countryCode || 'IN';
    return tx.userAddress.create({ data: values });
  });
  return toAddressDto(created);
};

const update = async ({ userId, addressId, data }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const owner = BigInt(userId);

  const row = await prisma.$transaction(async (tx) => {
    const existing = await findOwn(tx, owner, addressId);
    if (!existing) throw notFound();

    // Re-check the postal code against the country the address will have.
    const nextCountry = data.countryCode !== undefined ? data.countryCode : existing.countryCode;
    const nextPostal = data.postalCode !== undefined ? data.postalCode : existing.postalCode;
    if (data.postalCode !== undefined || data.countryCode !== undefined) assertPostalCode(nextPostal, nextCountry);

    const changes = {};
    for (const k of EDITABLE_FIELDS) if (data[k] !== undefined) changes[k] = data[k];
    const result = await tx.userAddress.updateMany({ where: { id: existing.id, userId: owner }, data: changes });
    if (result.count !== 1) throw notFound();
    return findOwn(tx, owner, addressId);
  });
  if (!row) throw notFound();
  return toAddressDto(row);
};

const setDefault = async ({ userId, addressId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const owner = BigInt(userId);

  const row = await prisma.$transaction(async (tx) => {
    await lockCustomer(tx, owner);
    const target = await findOwn(tx, owner, addressId);
    if (!target) throw notFound();
    await tx.userAddress.updateMany({ where: { userId: owner, isDefault: true, NOT: { id: target.id } }, data: { isDefault: false } });
    if (!target.isDefault) {
      const result = await tx.userAddress.updateMany({ where: { id: target.id, userId: owner }, data: { isDefault: true } });
      if (result.count !== 1) throw notFound();
    }
    return findOwn(tx, owner, addressId);
  });
  return toAddressDto(row);
};

const remove = async ({ userId, addressId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const owner = BigInt(userId);

  return prisma.$transaction(async (tx) => {
    await lockCustomer(tx, owner);
    const target = await findOwn(tx, owner, addressId);
    if (!target) throw notFound();
    const result = await tx.userAddress.deleteMany({ where: { id: target.id, userId: owner } });
    if (result.count !== 1) throw notFound();

    // Keep exactly one default while any address remains.
    let defaultAddressId = null;
    const currentDefault = await tx.userAddress.findFirst({ where: { userId: owner, isDefault: true }, select: { id: true } });
    if (currentDefault) {
      defaultAddressId = Number(currentDefault.id);
    } else {
      const next = await tx.userAddress.findFirst({ where: { userId: owner }, orderBy: { id: 'desc' }, select: { id: true } });
      if (next) {
        await tx.userAddress.updateMany({ where: { id: next.id, userId: owner }, data: { isDefault: true } });
        defaultAddressId = Number(next.id);
      }
    }
    return { id: Number(target.id), deleted: true, defaultAddressId };
  });
};

module.exports = { list, get, create, update, setDefault, remove, toAddressDto, formatAddress, EDITABLE_FIELDS };
