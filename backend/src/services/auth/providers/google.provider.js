// Identity provider: Google, through Firebase Authentication.
//
// The app sends a Firebase ID token. This provider verifies it with the Firebase
// Admin SDK and returns the identity read FROM THE VERIFIED TOKEN ONLY - a uid, email
// or provider sent by the client is never trusted. Like the password provider, it
// decides nothing about accounts, roles or status: auth.service.js does that.
const ApiError = require('../../../utils/ApiError');
const firebase = require('../../../config/firebase');
const { normalizeEmail } = require('../../../utils/normalize');

const GOOGLE_SIGN_IN_PROVIDER = 'google.com';

const fail = (status, message, code) => new ApiError(status, message, undefined, code);
const invalidToken = () => fail(401, 'Invalid Google sign-in. Please try again.', 'FIREBASE_TOKEN_INVALID');

// Firebase Admin errors -> stable API error codes. Only error codes are logged:
// never the token, and never Firebase's message text.
const mapVerificationError = (err) => {
  if (err instanceof firebase.FirebaseConfigError) {
    console.error(`[auth] Google sign-in unavailable (${err.reason}): ${err.message}`);
    return fail(503, 'Google sign-in is not available right now. Please try again later.', 'GOOGLE_AUTH_NOT_CONFIGURED');
  }
  switch (err && err.code) {
    case 'auth/id-token-expired':
      return fail(401, 'Your Google sign-in has expired. Please sign in again.', 'FIREBASE_TOKEN_EXPIRED');
    case 'auth/id-token-revoked':
      return fail(401, 'This Google sign-in was revoked. Please sign in again.', 'FIREBASE_TOKEN_REVOKED');
    case 'auth/user-disabled':
      return fail(403, 'This Google account has been disabled.', 'FIREBASE_ACCOUNT_DISABLED');
    case 'auth/argument-error':
    case 'auth/invalid-argument':
    case 'auth/invalid-id-token':
    case 'auth/user-not-found':
      return invalidToken();
    default:
      console.error(`[auth] Firebase token verification failed: ${(err && (err.code || err.name)) || 'UNKNOWN'}`);
      return fail(503, 'Google sign-in could not be verified right now. Please try again later.', 'FIREBASE_UNAVAILABLE');
  }
};

// Returns { provider, uid, email, emailVerified, name, picture } or throws ApiError.
const verify = async (idToken) => {
  let decoded;
  try {
    decoded = await firebase.verifyIdToken(idToken);
  } catch (err) {
    throw mapVerificationError(err);
  }
  if (!decoded || typeof decoded !== 'object') throw invalidToken();

  // The SDK has already checked these; repeated here so a misconfiguration can never
  // accept a token minted for another Firebase project.
  const projectId = firebase.getProjectId();
  if (!projectId || decoded.aud !== projectId || decoded.iss !== `https://securetoken.google.com/${projectId}`) throw invalidToken();

  const { uid } = decoded;
  if (typeof uid !== 'string' || !/^[\x21-\x7E]{1,128}$/.test(uid) || decoded.sub !== uid) throw invalidToken();

  // Only Google sign-ins (not email-link, phone, anonymous or other Firebase providers).
  if (!decoded.firebase || decoded.firebase.sign_in_provider !== GOOGLE_SIGN_IN_PROVIDER) {
    throw fail(401, 'Please sign in with Google.', 'GOOGLE_SIGN_IN_REQUIRED');
  }

  const email = typeof decoded.email === 'string' && decoded.email.includes('@') && decoded.email.length <= 191 ? normalizeEmail(decoded.email) : null;
  return {
    provider: 'google',
    uid,
    email,
    emailVerified: decoded.email_verified === true,
    name: typeof decoded.name === 'string' ? decoded.name : null,
    picture: typeof decoded.picture === 'string' ? decoded.picture : null,
  };
};

module.exports = { name: 'google', verify, mapVerificationError };
