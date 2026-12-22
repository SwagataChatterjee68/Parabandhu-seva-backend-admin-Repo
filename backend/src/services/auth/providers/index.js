// Registry of identity providers.
//   password - email + password (POST /api/auth/login, admin login)
//   google   - Google through Firebase Authentication (POST /api/auth/google)
// Providers only verify an identity; accounts, roles, status and sessions are handled
// by the shared auth services, so a provider can be added without changing them.
const passwordProvider = require('./password.provider');
const googleProvider = require('./google.provider');

const providers = {
  [passwordProvider.name]: passwordProvider,
  [googleProvider.name]: googleProvider,
};

const getProvider = (name) => {
  const provider = providers[name];
  if (!provider) throw new Error(`Unknown identity provider: ${name}`);
  return provider;
};

module.exports = { getProvider };
