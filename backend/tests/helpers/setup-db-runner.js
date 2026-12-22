// `npm run test:db` - rebuilds the isolated test database with the SAME
// settings the tests use (helpers/setup.js forces a *_test database name).
require('./setup');
const { run } = require('../../scripts/setup-test-db');

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(`[test-db] Failed: ${err.code || ''} ${err.message}`);
    process.exit(1);
  });
