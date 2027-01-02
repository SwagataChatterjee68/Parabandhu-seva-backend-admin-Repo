// In-memory stand-in for Prisma and the storage bucket, for the Legal Services tests.
// Supports only what the Legal services use. Never connects to anything.
const { Readable } = require('stream');

// ---- In-memory database -----------------------------------------------------------------
const PUB = '5a4c1f0e-8d1b-4c57-9b1c-2f7f0a6f1c11';
const P2002 = () => Object.assign(new Error('unique'), { code: 'P2002' });
const makeDb = () => {
  const db = {
    users: [{ id: 1n, publicId: PUB, fullName: 'A. Example', email: 'a@example.com', phone: '+919876543210', status: 'ACTIVE', deletedAt: null, avatarUrl: null, userRoles: [] }],
    profiles: [
      {
        id: 71n, userId: 1n, practiceArea: 'Civil', qualification: null, barRegistrationNo: 'WB/1/2015', courtName: null, consultationFee: 500,
        verificationStatus: 'PENDING', createdAt: new Date('2027-01-03'), stateBarCouncil: null, enrolledOn: null, languages: null, officeAddress: null,
        city: null, district: null, state: null, postalCode: null, offersInPerson: false, offersOnline: false, offersPhone: false, verifiedAt: null, acceptingAppointments: true,
      },
    ],
    areas: [
      { id: 3n, areaKey: 'FAMILY', name: 'Family', description: null, sortOrder: 10, isActive: true },
      { id: 5n, areaKey: 'CIVIL', name: 'Civil', description: null, sortOrder: 20, isActive: true },
      { id: 9n, areaKey: 'OLD', name: 'Old', description: null, sortOrder: 30, isActive: false },
    ],
    links: [], documents: [], availability: [], timeOff: [], appointments: [], audits: [], notifications: [], setting: null, queries: [], beforeTransaction: null,
  };
  let next = 100n;
  // Prisma filters: equality, in, gt, lt, contains (case-insensitive, as the real collation),
  // some (to-many) and nested relations.
  const plain = (text) => text.replace(/\\([\\%_])/g, '$1').toLowerCase();
  const holds = (value, c) => {
    if (c === null || typeof c !== 'object') return typeof c === 'string' && typeof value === 'string' ? value.toLowerCase() === c.toLowerCase() : value === c;
    if (c.in) return c.in.includes(value);
    if (c.gt || c.lt) return (!c.gt || value > c.gt) && (!c.lt || value < c.lt);
    if (c.contains !== undefined) return String(value ?? '').toLowerCase().includes(plain(c.contains));
    if (c.some) return value.some(match(c.some));
    return Boolean(value) && match(c)(value);
  };
  const match = (where) => (r) => Object.entries(where).every(([k, c]) => holds(r[k], c));
  const byAll = (...keys) => (x, y) => keys.reduce((n, k) => n || (x[k] < y[k] ? -1 : x[k] > y[k] ? 1 : 0), 0);
  const table = (name, unique) => ({
    findMany: async ({ where = {} } = {}) => db[name].filter(match(where)).map((r) => ({ ...r })).sort(byAll('weekday', 'startTime', 'startsAt', 'appointmentAt', 'id')),
    create: async ({ data }) => {
      const row = { id: (next += 1n), ...data };
      db[name].push(row);
      return row;
    },
    createMany: async ({ data }) => {
      for (const d of data) {
        if (unique && db[name].some((r) => unique.every((k) => Number(r[k]) === Number(d[k])))) throw P2002();
        db[name].push({ id: (next += 1n), isActive: true, ...d });
      }
    },
    deleteMany: async ({ where }) => {
      const before = db[name].length;
      db[name] = db[name].filter((r) => !match(where)(r));
      return { count: before - db[name].length };
    },
  });
  const full = (p) => ({
    ...p,
    user: db.users.find((u) => u.id === p.userId),
    practiceAreas: db.links.filter((l) => l.advocateId === p.id).map((l) => ({ ...l, practiceArea: db.areas.find((a) => a.id === l.practiceAreaId) })),
    documents: db.documents.filter((d) => d.advocateId === p.id).map((d) => ({ ...d })),
  });
  const onlyActive = (p) => ({ ...p, practiceAreas: p.practiceAreas.filter((x) => x.practiceArea.isActive) });
  const STORES = ['profiles', 'areas', 'links', 'documents', 'audits', 'availability', 'timeOff'];
  db.prisma = {
    user: { findUnique: async ({ where }) => db.users.find(match(where)) || null },
    advocateAvailability: table('availability', ['advocateId', 'weekday', 'startTime']),
    advocateTimeOff: table('timeOff'),
    advocateAppointment: table('appointments'),
    advocateProfile: {
      // Ordered by the advocate's name, then id. `include` is not applied, except switched-off areas.
      findMany: async ({ where, orderBy, skip, take }) => {
        db.lastOrder = orderBy;
        return db.profiles.map(full).filter(match(where)).sort((x, y) => byAll('fullName')(x.user, y.user) || byAll('id')(x, y)).slice(skip, skip + take).map(onlyActive);
      },
      count: async ({ where }) => db.profiles.map(full).filter(match(where)).length,
      findFirst: async ({ where }) => {
        const p = db.profiles.map(full).find(match(where));
        return p ? onlyActive(p) : null;
      },
      findUnique: async ({ where }) => {
        const p = db.profiles.find(match(where));
        return p ? full(p) : null;
      },
      update: async ({ where, data }) => {
        if (data.barRegistrationNo === 'TAKEN') throw P2002();
        return Object.assign(db.profiles.find(match(where)), data);
      },
    },
    legalPracticeArea: {
      findMany: async ({ where = {} } = {}) =>
        db.areas.filter(match(where)).sort((a, b) => a.sortOrder - b.sortOrder).map((a) => ({ ...a, _count: { advocates: db.links.filter((l) => l.practiceAreaId === a.id).length } })),
      findUnique: async ({ where }) => {
        const a = db.areas.find(match(where));
        return a ? { ...a } : null;
      },
      create: async ({ data }) => {
        if (db.areas.some((a) => a.areaKey === data.areaKey)) throw P2002();
        const row = { id: (next += 1n), description: null, sortOrder: 0, isActive: true, ...data };
        db.areas.push(row);
        return row;
      },
      update: async ({ where, data }) => Object.assign(db.areas.find(match(where)), data),
    },
    advocatePracticeArea: {
      deleteMany: async ({ where }) => void (db.links = db.links.filter((l) => !match(where)(l))),
      createMany: async ({ data }) => void db.links.push(...data),
    },
    advocateDocument: {
      findUnique: async ({ where }) => {
        const d = db.documents.find(match(where));
        return d ? { ...d, advocate: { ...db.profiles.find((p) => p.id === d.advocateId) } } : null;
      },
      deleteMany: async ({ where }) => void (db.documents = db.documents.filter((d) => !match(where)(d))),
      create: async ({ data }) => {
        if (db.documents.some((d) => d.advocateId === data.advocateId && d.documentType === data.documentType)) throw P2002();
        db.documents.push({ id: (next += 1n), status: 'PENDING', reviewNote: null, reviewedAt: null, createdAt: new Date(), ...data });
      },
      update: async ({ where, data }) => ({ ...Object.assign(db.documents.find(match(where)), data) }),
      updateMany: async ({ where, data }) => void db.documents.filter(match(where)).forEach((d) => Object.assign(d, data)),
    },
    platformSetting: {
      findUnique: async () => (db.setting ? { ...db.setting, updatedByAdmin: { user: { fullName: 'Super Admin' } } } : null),
      create: async ({ data }) => void (db.setting = { ...data, updatedAt: new Date() }),
      update: async ({ data }) => void Object.assign(db.setting, data, { updatedAt: new Date() }),
    },
    adminAuditLog: {
      create: async ({ data }) => {
        if (db.auditDown) throw new Error('audit down');
        db.audits.push(data);
      },
    },
    notification: { create: async ({ data }) => void db.notifications.push(data) },
    userDevice: { findMany: async () => [] },
    $queryRaw: async (parts) => {
      db.queries.push(parts.join('?'));
      return [];
    },
    // A failed transaction restores every table.
    $transaction: async (fn) => {
      if (db.beforeTransaction) await db.beforeTransaction();
      const saved = Object.fromEntries(STORES.map((s) => [s, db[s].map((r) => ({ ...r }))]));
      const setting = db.setting && { ...db.setting };
      try {
        return await fn(db.prisma);
      } catch (err) {
        Object.assign(db, saved, { setting });
        throw err;
      }
    },
  };
  return db;
};

const makeStorage = () => {
  const files = new Map();
  return {
    files,
    assertReady: () => {},
    put: async (f) => void files.set(f.key, f),
    open: async (key) => {
      if (!files.has(key)) throw Object.assign(new Error('missing'), { name: 'NoSuchKey' });
      return { stream: Readable.from([files.get(key).body]) };
    },
    remove: async (key) => void files.delete(key),
  };
};

module.exports = { PUB, makeDb, makeStorage };
