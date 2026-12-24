// Firebase Admin SDK - used to verify Firebase ID tokens for Google Login
// (POST /api/auth/google) and to send push notifications (FCM). Backend sessions and JWTs stay with services/auth.
//
// Configuration (backend/.env, see .env.example):
//   FIREBASE_PROJECT_ID             required, e.g. parabandhu-seva
//   FIREBASE_SERVICE_ACCOUNT_PATH   a service-account JSON file OUTSIDE version control
//                                   (relative paths are resolved from backend/)
//   - or -
//   FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY (PEM; line breaks may be written as \n)
//
// The SDK is initialised lazily, once, on first use. Missing or invalid
// configuration never stops the API: Google sign-in answers 503 and pushes are not sent. Key material is
// never logged, returned or included in error messages.
const fs = require('fs');
const path = require('path');
const config = require('./env');

const APP_NAME = 'pbs-google-login';
const BACKEND_DIR = path.resolve(__dirname, '..', '..');
const PEM_PATTERN = /^-----BEGIN PRIVATE KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PRIVATE KEY-----\n?$/;

// reason: NOT_CONFIGURED (nothing set) or INVALID (set, but unusable).
class FirebaseConfigError extends Error {
  constructor(reason, message) {
    super(message);
    this.name = 'FirebaseConfigError';
    this.reason = reason;
  }
}

// One-line env values carry "\n" escapes; files and quoted multi-line values carry real ones.
const normalizePrivateKey = (value) =>
  String(value || '')
    .replace(/\\n/g, '\n')
    .replace(/\r\n?/g, '\n')
    .trim()
    .concat('\n');

const isConfigured = (fb = config.firebase) =>
  Boolean(fb.projectId && (fb.serviceAccountPath || (fb.clientEmail && fb.privateKey)));

// Returns { projectId, clientEmail, privateKey } for firebase-admin's cert().
const loadServiceAccount = (fb) => {
  if (fb.serviceAccountPath) {
    let json;
    try {
      json = JSON.parse(fs.readFileSync(path.resolve(BACKEND_DIR, fb.serviceAccountPath), 'utf8'));
    } catch (err) {
      // err.code / err.name only: a JSON parse message can quote the file's contents.
      throw new FirebaseConfigError('INVALID', `FIREBASE_SERVICE_ACCOUNT_PATH could not be read as JSON (${err.code || err.name})`);
    }
    if (!json || json.type !== 'service_account' || !json.client_email || !json.private_key) {
      throw new FirebaseConfigError('INVALID', 'FIREBASE_SERVICE_ACCOUNT_PATH is not a Firebase service-account key file');
    }
    if (json.project_id !== fb.projectId) {
      throw new FirebaseConfigError('INVALID', 'The service account belongs to a different Firebase project than FIREBASE_PROJECT_ID');
    }
    return { projectId: json.project_id, clientEmail: json.client_email, privateKey: json.private_key };
  }
  const privateKey = normalizePrivateKey(fb.privateKey);
  if (!PEM_PATTERN.test(privateKey)) {
    throw new FirebaseConfigError('INVALID', 'FIREBASE_PRIVATE_KEY is not a PEM private key (keep the BEGIN/END lines; write line breaks as \\n)');
  }
  return { projectId: fb.projectId, clientEmail: fb.clientEmail, privateKey };
};

// Creates (or reuses) the named Firebase app.
const createFirebaseApp = (fb, appName = APP_NAME) => {
  // Required lazily so the SDK is loaded only when Firebase is actually used.
  // eslint-disable-next-line global-require
  const { initializeApp, getApps, cert } = require('firebase-admin/app');

  const existing = getApps().find((app) => app.name === appName);
  if (existing) return existing;
  if (!isConfigured(fb)) throw new FirebaseConfigError('NOT_CONFIGURED', 'Firebase is not configured (FIREBASE_PROJECT_ID and credentials)');

  const serviceAccount = loadServiceAccount(fb);
  try {
    return initializeApp({ credential: cert(serviceAccount), projectId: fb.projectId }, appName);
  } catch (err) {
    throw new FirebaseConfigError('INVALID', `Firebase Admin could not be initialised (${err.code || err.name})`);
  }
};

const createFirebaseAuth = (fb, appName = APP_NAME) => {
  const app = createFirebaseApp(fb, appName);
  // eslint-disable-next-line global-require
  return require('firebase-admin/auth').getAuth(app);
};

let auth = null;
let testOverride = null;

const getFirebaseAuth = () => {
  if (!auth) auth = createFirebaseAuth(config.firebase);
  return auth;
};

const getProjectId = () => (testOverride ? testOverride.projectId : config.firebase.projectId);

// Verifies signature, expiry, audience (project), issuer and - with checkRevoked -
// that the token was not revoked and the Firebase user is not disabled.
// Resolves to the decoded token; rejects with the SDK's error or a FirebaseConfigError.
const verifyIdToken = async (idToken) => {
  if (testOverride) return testOverride.verify(idToken);
  return getFirebaseAuth().verifyIdToken(idToken, true);
};

// Sends one FCM message (services/govtNoticePush.service.js builds it). Rejects with the
// SDK's error or a FirebaseConfigError. Automated tests can never send a real push.
const sendMessage = async (message) => {
  if (config.isTest) throw new Error('Push notifications are disabled when NODE_ENV=test');
  const app = createFirebaseApp(config.firebase);
  // eslint-disable-next-line global-require
  return require('firebase-admin/messaging').getMessaging(app).send(message);
};

// Automated tests only: replaces the network-bound verification with a stub.
// { projectId, verify(idToken) } or null to restore the real SDK.
const setTestOverride = (override) => {
  if (!config.isTest) throw new Error('setTestOverride is only available when NODE_ENV=test');
  testOverride = override;
};

module.exports = {
  FirebaseConfigError,
  normalizePrivateKey,
  isConfigured,
  loadServiceAccount,
  createFirebaseAuth,
  getProjectId,
  verifyIdToken,
  sendMessage,
  setTestOverride,
};
