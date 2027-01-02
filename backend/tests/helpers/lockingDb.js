// In-memory MODEL of Prisma on InnoDB, for the appointment and case tests. Never connects to anything.
//
// It models what double-booking protection depends on:
//   * SELECT ... FOR UPDATE, UPDATE and DELETE wait for a row that another transaction holds
//   * REPEATABLE READ: the first ordinary read of a transaction takes the picture of the data
//     that all its later ordinary reads see; locking statements see the newest data
//   * unique keys, also against rows of a transaction that is not finished yet
//   * deadlocks (a circle of waiting transactions): one gets P2034 and is undone
//   * rollback
// It is a model, not MySQL: real locking is still untested (see PHASE_6_APPOINTMENTS.md).
//
// options.locks = false  SELECT ... FOR UPDATE locks nothing (a code path that missed a lock)
// options.seed           another order in which simultaneous requests take their steps
const MODELS = {
  user: {}, userRole: {}, role: {}, advocatePracticeArea: {}, advocateTimeOff: {}, advocateAppointmentEvent: {}, adminAuditLog: {}, notification: {}, platformSetting: {}, advocateDocument: {}, userDevice: {},
  legalPracticeArea: { unique: [['areaKey']] },
  advocateProfile: { unique: [['userId']] },
  advocateAvailability: { unique: [['advocateId', 'weekday', 'startTime']], defaults: { isActive: true } },
  advocateAppointment: { unique: [['advocateId', 'activeSlotAt'], ['clientId', 'idempotencyKey'], ['appointmentCode']], defaults: { statusReason: null, cancelledBy: null, respondedAt: null, cancelledAt: null, completedAt: null } },
  legalCase: { unique: [['caseCode']], defaults: { description: null, courtName: null, courtCaseNo: null, cnrNumber: null, closingNote: null, consentVersion: null, acceptedAt: null, closedAt: null, purgeAfter: null } },
  legalCaseHearing: { defaults: { result: null, remindedAt: null } },
  legalCaseNote: { defaults: { deletedAt: null } },
  legalCaseEvent: {},
  legalDocument: { unique: [['publicId'], ['storageKey'], ['documentGroup', 'versionNo']], defaults: { caseId: null, appointmentId: null, deletedAt: null, fileRemovedAt: null } },
  legalDocumentAccessLog: {},
  legalComplaint: { unique: [['complaintCode']], defaults: { appointmentId: null, caseId: null, resolutionNote: null, handledByAdminId: null, closedAt: null } },
  adminUser: {},
  advocateConsultation: { unique: [['appointmentId']], defaults: { sharedSummary: null, nextSteps: null, sharedAt: null, privateNote: null } },
};
// name: [model, own column, its column, many]
const RELATIONS = {
  user: { userRoles: ['userRole', 'id', 'userId', true] },
  userRole: { role: ['role', 'roleId', 'id'] },
  advocateProfile: { user: ['user', 'userId', 'id'], practiceAreas: ['advocatePracticeArea', 'id', 'advocateId', true], documents: ['advocateDocument', 'id', 'advocateId', true] },
  advocatePracticeArea: { practiceArea: ['legalPracticeArea', 'practiceAreaId', 'id'] },
  advocateAppointment: {
    advocate: ['advocateProfile', 'advocateId', 'id'],
    client: ['user', 'clientId', 'id'],
    practiceArea: ['legalPracticeArea', 'practiceAreaId', 'id'],
    consultation: ['advocateConsultation', 'id', 'appointmentId'],
    events: ['advocateAppointmentEvent', 'id', 'appointmentId', true],
  },
  legalCase: {
    advocate: ['advocateProfile', 'advocateId', 'id'],
    client: ['user', 'clientId', 'id'],
    practiceArea: ['legalPracticeArea', 'practiceAreaId', 'id'],
    sourceAppointment: ['advocateAppointment', 'sourceAppointmentId', 'id'],
    hearings: ['legalCaseHearing', 'id', 'caseId', true],
  },
  legalComplaint: {
    complainant: ['user', 'complainantId', 'id'],
    appointment: ['advocateAppointment', 'appointmentId', 'id'],
    legalCase: ['legalCase', 'caseId', 'id'],
    handledByAdmin: ['adminUser', 'handledByAdminId', 'id'],
  },
  adminUser: { user: ['user', 'userId', 'id'] },
  legalCaseHearing: { legalCase: ['legalCase', 'caseId', 'id'] },
  legalDocument: { legalCase: ['legalCase', 'caseId', 'id'], appointment: ['advocateAppointment', 'appointmentId', 'id'] },
};
const TABLES = { users: 'user', advocate_profiles: 'advocateProfile', advocate_appointments: 'advocateAppointment' };

const plain = (v) => (v instanceof Date ? v.getTime() : v);
const same = (a, b) => plain(a ?? null) === plain(b ?? null);
const order = (a, b) => (plain(a) < plain(b) ? -1 : plain(a) > plain(b) ? 1 : 0);
const OPS = {
  in: (v, x) => x.some((y) => same(v, y)),
  notIn: (v, x) => !x.some((y) => same(v, y)),
  not: (v, x) => !same(v, x),
  gt: (v, x) => v !== null && plain(v) > plain(x),
  gte: (v, x) => v !== null && plain(v) >= plain(x),
  lt: (v, x) => v !== null && plain(v) < plain(x),
  lte: (v, x) => v !== null && plain(v) <= plain(x),
  contains: (v, x) => String(v ?? '').toLowerCase().includes(x.toLowerCase()),
};

const makeLockingDb = ({ locks = true, seed = 1 } = {}) => {
  const data = Object.fromEntries(Object.keys(MODELS).map((m) => [m, new Map()]));
  const db = { data, queries: [], selects: [], locks, failNext: null, waits: 0, deadlocks: 0 };
  let nextId = 1000n;
  let random = seed;
  const pause = async () => {
    random = (random * 1103515245 + 12345) % 2147483648;
    for (let i = (random >> 12) % 6; i >= 0; i -= 1) await new Promise(setImmediate);
  };

  // ---- Locks ----
  const held = new Map(); // key -> transaction
  const waitingFor = new Map(); // transaction -> transaction
  const released = [];
  const lock = async (tx, key) => {
    while (held.has(key) && held.get(key) !== tx) {
      const owner = held.get(key);
      for (let t = owner; t; t = waitingFor.get(t)) {
        if (t === tx) {
          db.deadlocks += 1;
          throw Object.assign(new Error('deadlock'), { code: 'P2034' });
        }
      }
      waitingFor.set(tx, owner);
      db.waits += 1;
      await new Promise((resolve) => released.push(resolve));
      waitingFor.delete(tx);
    }
    held.set(key, tx);
  };
  const release = (tx) => {
    for (const [key, owner] of held) if (owner === tx) held.delete(key);
    released.splice(0).forEach((resolve) => resolve());
  };

  // ---- Reading ----
  const copy = () => Object.fromEntries(Object.entries(data).map(([m, rows]) => [m, new Map(rows)]));
  const rowsOf = (tx, model, newest) => {
    if (!newest && !tx.picture) tx.picture = copy();
    const rows = new Map((newest ? data : tx.picture)[model]);
    for (const [id, row] of tx.writes[model] || []) row ? rows.set(id, row) : rows.delete(id);
    return [...rows.values()];
  };
  const related = (tx, model, row, name, newest) => {
    const [target, own, theirs, many] = RELATIONS[model][name];
    const found = rowsOf(tx, target, newest).filter((r) => row[own] !== null && same(r[theirs], row[own]));
    return many ? found : found[0] || null;
  };
  const matches = (tx, model, row, where = {}, newest = false) =>
    Object.entries(where).every(([key, c]) => {
      if (c === undefined) return true;
      if (key === 'AND') return c.every((w) => matches(tx, model, row, w, newest));
      if (key === 'OR') return c.some((w) => matches(tx, model, row, w, newest));
      const relation = RELATIONS[model]?.[key];
      if (relation) {
        const value = related(tx, model, row, key, newest);
        return relation[3] ? value.some((r) => matches(tx, relation[0], r, c.some, newest)) : Boolean(value) && matches(tx, relation[0], value, c, newest);
      }
      if (!(key in row)) throw new Error(`lockingDb: ${model} has no ${key}`);
      if (c === null || typeof c !== 'object' || c instanceof Date) return same(row[key], c);
      return Object.entries(c).every(([op, x]) => OPS[op](row[key], x));
    });
  const sorted = (tx, model, rows, orderBy) => {
    const keys = [orderBy || []].flat();
    const valueOf = (row, by) => {
      const [[key, x]] = Object.entries(by);
      return typeof x === 'string' ? [row[key], x] : valueOf(related(tx, model, row, key), x);
    };
    return [...rows].sort((a, b) => {
      for (const by of keys) {
        const [left, direction] = valueOf(a, by);
        const n = order(left, valueOf(b, by)[0]);
        if (n) return direction === 'desc' ? -n : n;
      }
      return 0;
    });
  };
  const project = (tx, model, row, { select, include } = {}) => {
    if (!row) return null;
    const out = {};
    if (!select) Object.assign(out, row);
    for (const [key, wanted] of Object.entries(select || include || {})) {
      if (!wanted) continue;
      const relation = RELATIONS[model]?.[key];
      if (!relation) {
        if (!(key in row)) throw new Error(`lockingDb: ${model} has no ${key}`);
        db.selects.push(`${model}.${key}`);
        out[key] = row[key];
      } else {
        const args = wanted === true ? {} : wanted;
        const value = related(tx, model, row, key);
        out[key] = relation[3]
          ? sorted(tx, relation[0], value.filter((r) => matches(tx, relation[0], r, args.where)), args.orderBy).slice(0, args.take ?? Infinity).map((r) => project(tx, relation[0], r, args))
          : project(tx, relation[0], value, args);
      }
    }
    return out;
  };

  // ---- Writing ----
  const write = (tx, model, id, row) => (tx.writes[model] ??= new Map()).set(id, row);
  const assertUnique = async (tx, model, row) => {
    for (const columns of MODELS[model].unique || []) {
      if (columns.some((c) => row[c] === null || row[c] === undefined)) continue;
      await lock(tx, `${model}:${columns.map((c) => plain(row[c])).join('|')}:${columns.join()}`);
      if (rowsOf(tx, model, true).some((r) => r.id !== row.id && columns.every((c) => same(r[c], row[c])))) throw Object.assign(new Error('unique'), { code: 'P2002' });
    }
  };
  const insert = async (tx, model, values) => {
    const row = { id: (nextId += 1n), ...MODELS[model].defaults, ...values };
    await assertUnique(tx, model, row);
    write(tx, model, row.id, row);
    return row;
  };
  const modify = async (tx, model, where, values) => {
    let count = 0;
    for (const { id } of rowsOf(tx, model, true).filter((r) => matches(tx, model, r, where, true))) {
      await lock(tx, `${model}:${id}`);
      const row = rowsOf(tx, model, true).find((r) => r.id === id);
      if (!row || !matches(tx, model, row, where, true)) continue; // changed while waiting
      if (values) await assertUnique(tx, model, { ...row, ...values });
      write(tx, model, id, values ? { ...row, ...values } : null);
      count += 1;
    }
    return { count };
  };

  const clientFor = (getTx) => {
    // Outside a transaction every statement is its own transaction.
    const step = (fn) => async (...args) => {
      await pause();
      const tx = getTx();
      if (tx) return fn(tx, ...args);
      return run((own) => fn(own, ...args));
    };
    const model = (name) => {
      const findMany = (tx, args = {}) => {
        const rows = sorted(tx, name, rowsOf(tx, name).filter((r) => matches(tx, name, r, args.where)), args.orderBy);
        return rows.slice(args.skip ?? 0, (args.skip ?? 0) + (args.take ?? Infinity)).map((r) => project(tx, name, r, args));
      };
      const first = step(async (tx, args) => findMany(tx, { ...args, take: 1 })[0] || null);
      return {
        findMany: step(async (tx, args) => findMany(tx, args)),
        findFirst: first,
        findUnique: first,
        count: step(async (tx, { where } = {}) => rowsOf(tx, name).filter((r) => matches(tx, name, r, where)).length),
        groupBy: step(async (tx, { by: [key] }) => {
          const counts = new Map();
          for (const r of rowsOf(tx, name)) counts.set(r[key], (counts.get(r[key]) || 0) + 1);
          return [...counts].map(([value, n]) => ({ [key]: value, _count: { _all: n } }));
        }),
        create: step(async (tx, args) => {
          if (db.failNext?.model === name) {
            const { error } = db.failNext;
            db.failNext = null;
            throw error;
          }
          return project(tx, name, await insert(tx, name, args.data), { select: args.select });
        }),
        createMany: step(async (tx, args) => {
          for (const values of args.data) await insert(tx, name, values);
          return { count: args.data.length };
        }),
        update: step(async (tx, { where, data: values }) => {
          if (!(await modify(tx, name, where, values)).count) throw Object.assign(new Error('not found'), { code: 'P2025' });
        }),
        updateMany: step(async (tx, { where, data: values }) => modify(tx, name, where, values)),
        deleteMany: step(async (tx, { where }) => modify(tx, name, where, null)),
      };
    };
    return {
      ...Object.fromEntries(Object.keys(MODELS).map((m) => [m, model(m)])),
      $queryRaw: step(async (tx, parts, ...values) => {
        const sql = parts.join('?').replace(/\s+/g, ' ').trim();
        db.queries.push([sql, ...values]);
        if (/^SELECT COUNT\(\*\) AS total FROM advocate_appointments a JOIN/.test(sql)) return [{ total: BigInt(db.overlapping().length) }];
        const [, table, column] = /^SELECT id FROM (\w+) WHERE (\w+) = \? FOR UPDATE$/.exec(sql);
        const key = column === 'user_id' ? 'userId' : column;
        for (const row of rowsOf(tx, TABLES[table], true).filter((r) => same(r[key], values[0]))) if (db.locks) await lock(tx, `${TABLES[table]}:${row.id}`);
        return [];
      }),
    };
  };
  const run = async (fn) => {
    const tx = { picture: null, writes: {} };
    try {
      const result = await fn(tx);
      await pause();
      for (const [model, rows] of Object.entries(tx.writes)) for (const [id, row] of rows) row ? data[model].set(id, row) : data[model].delete(id);
      return result;
    } finally {
      release(tx);
    }
  };
  db.prisma = clientFor(() => null);
  db.prisma.$transaction = (fn) => run((tx) => fn(clientFor(() => tx)));

  // ---- For the tests ----
  db.add = (model, row) => {
    const full = { id: (nextId += 1n), ...MODELS[model].defaults, ...row };
    data[model].set(full.id, full);
    return full;
  };
  db.all = (model) => [...data[model].values()];
  // Pairs of active appointments of one advocate, or of one client, at the same time.
  db.overlapping = () => {
    const active = db.all('advocateAppointment').filter((a) => ['PENDING', 'CONFIRMED'].includes(a.status));
    return active.flatMap((a) => active.filter((b) => b.id > a.id && (a.advocateId === b.advocateId || a.clientId === b.clientId) && a.appointmentAt < b.endsAt && b.appointmentAt < a.endsAt).map((b) => [a.id, b.id]));
  };
  return db;
};

module.exports = { makeLockingDb };
