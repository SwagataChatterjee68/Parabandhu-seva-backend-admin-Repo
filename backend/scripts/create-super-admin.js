// Creates the FIRST Super Admin (approved decision D7). Run it yourself:
//
//   npm run seed:super-admin -- --email admin@yourdomain.com --name "Your Name" --phone 9876543210
//
// The password is typed into a hidden prompt (twice). It is never written to
// disk, logged or printed; only its bcrypt hash is stored.
//
// What it does, in ONE transaction (all or nothing):
//   1. Adds the admin permission catalog to admin_permissions (updates descriptions if present)
//   2. Adds the SUPER_ADMIN row to admin_roles and links every permission to it
//   3. STOPS if an ACTIVE Super Admin already exists (safe to run again - nothing changes)
//   4. Creates the users row (status ACTIVE) - or, with --link-existing, uses the
//      existing user with that email WITHOUT changing their password
//   5. Adds admin_users (ACTIVE) + admin_user_roles (SUPER_ADMIN)
//   6. Writes SUPER_ADMIN_INITIALIZED to admin_audit_logs
//
// Other options:
//   --link-existing      promote an existing user (found by --email) instead of creating one
//   --sync-permissions   only steps 1-2 (e.g. after new permissions are added to the code)
//
// Non-interactive servers may set SUPER_ADMIN_PASSWORD for one run - remove it immediately after.
const crypto = require('crypto');
const config = require('../src/config/env');
const { withTransaction, closePool } = require('../src/config/database');
const { hashPassword } = require('../src/utils/password');
const { writeAuditLog } = require('../src/services/audit.service');
const { ADMIN_PERMISSIONS, SUPER_ADMIN_ROLE } = require('../src/constants/adminPermissions');
const { z, email: emailSchema, phone: phoneSchema, fullName: nameSchema, newPassword } = require('../src/validators/common');

class SeedError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

// Steps 1-2. Returns the SUPER_ADMIN role id.
const syncPermissionCatalog = async (conn) => {
  for (const p of ADMIN_PERMISSIONS) {
    await conn.execute(
      'INSERT INTO admin_permissions (permission_key, description) VALUES (?, ?) ON DUPLICATE KEY UPDATE description = VALUES(description)',
      [p.key, p.description]
    );
  }
  await conn.execute(
    'INSERT INTO admin_roles (role_name, description) VALUES (?, ?) ON DUPLICATE KEY UPDATE description = VALUES(description)',
    [SUPER_ADMIN_ROLE, 'Full access to every admin feature']
  );
  const [[role]] = await conn.execute('SELECT id FROM admin_roles WHERE role_name = ? FOR UPDATE', [SUPER_ADMIN_ROLE]);
  const keys = ADMIN_PERMISSIONS.map((p) => p.key);
  await conn.execute(
    `INSERT INTO admin_role_permissions (role_id, permission_id)
     SELECT ?, id FROM admin_permissions WHERE permission_key IN (${keys.map(() => '?').join(', ')})
     ON DUPLICATE KEY UPDATE role_id = role_id`,
    [role.id, ...keys]
  );
  return role.id;
};

const syncPermissions = () => withTransaction((conn) => syncPermissionCatalog(conn));

const inputSchema = z.object({
  email: emailSchema,
  fullName: nameSchema.optional(),
  phone: phoneSchema.optional(),
  password: newPassword.optional(),
  linkExisting: z.boolean(),
});

const initializeSuperAdmin = async (input) => {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    throw new SeedError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), 'INVALID_INPUT');
  }
  const { email, fullName, phone, password, linkExisting } = parsed.data;
  if (!linkExisting && (!fullName || !phone || !password)) {
    throw new SeedError('--name, --phone and a password are required to create a new Super Admin user', 'INVALID_INPUT');
  }
  const passwordHash = linkExisting ? null : await hashPassword(password);

  return withTransaction(async (conn) => {
    const roleId = await syncPermissionCatalog(conn);

    const [[existing]] = await conn.execute(
      `SELECT COUNT(*) AS n FROM admin_user_roles aur JOIN admin_users au ON au.id = aur.admin_user_id
        WHERE aur.role_id = ? AND au.status = 'ACTIVE'`,
      [roleId]
    );
    if (Number(existing.n) > 0) {
      throw new SeedError('An active Super Admin already exists. Nothing was changed.', 'ALREADY_INITIALIZED');
    }

    const [users] = await conn.execute('SELECT id, public_id FROM users WHERE email = ? FOR UPDATE', [email]);
    let userId;
    let userPublicId;
    if (users[0]) {
      if (!linkExisting) {
        throw new SeedError('A user with this email already exists. Re-run with --link-existing to promote that user.', 'EMAIL_EXISTS');
      }
      userId = users[0].id;
      userPublicId = users[0].public_id;
    } else {
      if (linkExisting) throw new SeedError('No user with this email exists to link.', 'USER_NOT_FOUND');
      const [phoneTaken] = await conn.execute('SELECT id FROM users WHERE phone = ?', [phone]);
      if (phoneTaken.length) throw new SeedError('This phone number is already used by another account.', 'PHONE_EXISTS');
      userPublicId = crypto.randomUUID();
      const [ins] = await conn.execute(
        `INSERT INTO users (public_id, full_name, phone, email, password_hash, status) VALUES (?, ?, ?, ?, ?, 'ACTIVE')`,
        [userPublicId, fullName, phone, email, passwordHash]
      );
      userId = ins.insertId;
      await conn.execute('INSERT INTO user_profiles (user_id) VALUES (?)', [userId]);
    }

    await conn.execute(
      "INSERT INTO admin_users (user_id, status) VALUES (?, 'ACTIVE') ON DUPLICATE KEY UPDATE status = 'ACTIVE'",
      [userId]
    );
    const [[adminUser]] = await conn.execute('SELECT id FROM admin_users WHERE user_id = ?', [userId]);
    await conn.execute(
      'INSERT INTO admin_user_roles (admin_user_id, role_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE role_id = role_id',
      [adminUser.id, roleId]
    );
    await writeAuditLog({
      conn,
      adminUserId: adminUser.id,
      action: 'SUPER_ADMIN_INITIALIZED',
      targetType: 'user',
      targetId: userId,
      metadata: { method: 'seed-script', linkedExistingUser: linkExisting, permissionCount: ADMIN_PERMISSIONS.length },
    });
    return { userPublicId, email, adminUserId: adminUser.id, permissionCount: ADMIN_PERMISSIONS.length };
  });
};

// ---------- command line ----------

// Reads one line from the terminal. hidden=true does not echo what is typed.
const promptLine = (question, { hidden = false } = {}) =>
  new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) {
      reject(new SeedError('No interactive terminal. Run this from a terminal (or set SUPER_ADMIN_PASSWORD for one run).', 'NO_TTY'));
      return;
    }
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
    };
    function onData(chunk) {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          cleanup();
          stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          cleanup();
          stdout.write('\n');
          reject(new SeedError('Cancelled.', 'CANCELLED'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          if (value.length) {
            value = value.slice(0, -1);
            if (!hidden) stdout.write('\b \b');
          }
          continue;
        }
        if (ch < ' ') continue;
        value += ch;
        if (!hidden) stdout.write(ch);
      }
    }
    stdin.on('data', onData);
  });

const argValue = (name) => {
  const i = process.argv.indexOf(name);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : undefined;
};

const main = async () => {
  console.log(`[super-admin] Database: ${config.db.database} on ${config.db.host}:${config.db.port}`);

  if (process.argv.includes('--sync-permissions')) {
    await syncPermissions();
    console.log(`[super-admin] Permission catalog synced (${ADMIN_PERMISSIONS.length} permissions, role ${SUPER_ADMIN_ROLE}).`);
    return;
  }

  const linkExisting = process.argv.includes('--link-existing');
  const email = argValue('--email') || process.env.SUPER_ADMIN_EMAIL;
  const fullName = argValue('--name') || process.env.SUPER_ADMIN_NAME;
  const phone = argValue('--phone') || process.env.SUPER_ADMIN_PHONE;
  if (!email) throw new SeedError('Missing --email', 'INVALID_INPUT');

  let password;
  if (!linkExisting) {
    if (process.env.SUPER_ADMIN_PASSWORD) {
      password = process.env.SUPER_ADMIN_PASSWORD;
      console.warn('[super-admin] Using SUPER_ADMIN_PASSWORD from the environment. Remove it right after this run.');
    } else {
      console.log('[super-admin] Password rules: 8-72 characters, at least one letter and one digit.');
      password = await promptLine('Super Admin password (hidden): ', { hidden: true });
      const again = await promptLine('Repeat password (hidden): ', { hidden: true });
      if (password !== again) throw new SeedError('Passwords do not match. Nothing was changed.', 'PASSWORD_MISMATCH');
    }
  }

  console.log(
    `[super-admin] About to ${linkExisting ? 'PROMOTE the existing user' : 'CREATE a new user'} ${email} as ${SUPER_ADMIN_ROLE}.`
  );
  const answer = await promptLine('Type YES to continue: ').catch((err) => {
    if (err.code === 'NO_TTY' && process.env.SUPER_ADMIN_PASSWORD) return 'YES';
    throw err;
  });
  if (answer.trim() !== 'YES') throw new SeedError('Not confirmed. Nothing was changed.', 'CANCELLED');

  const result = await initializeSuperAdmin({ email, fullName, phone, password, linkExisting });
  console.log(`[super-admin] Done. Super Admin ${result.email} (user id ${result.userPublicId}) with ${result.permissionCount} permissions.`);
  console.log('[super-admin] Log in through POST /api/admin/auth/login.');
};

if (require.main === module) {
  main()
    .then(() => closePool())
    .then(() => process.exit(0))
    .catch(async (err) => {
      if (err instanceof SeedError) console.error(`[super-admin] ${err.message}`);
      else console.error(`[super-admin] Failed: ${err.code || ''} ${err.code ? '' : err.message}`);
      await closePool().catch(() => {});
      process.exit(1);
    });
}

module.exports = { initializeSuperAdmin, syncPermissions, SeedError };
