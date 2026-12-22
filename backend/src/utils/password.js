// Password hashing with bcrypt.
// Passwords are never stored, logged or returned - only bcrypt hashes are stored.
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const config = require('../config/env');

const hashPassword = (plain) => bcrypt.hash(plain, config.auth.bcryptRounds);

const verifyPassword = (plain, hash) => bcrypt.compare(plain, hash);

// When an email is not registered we still run one bcrypt comparison against
// this dummy hash, so the response time does not reveal whether the account exists.
let dummyHashPromise = null;
const getDummyHash = () => {
  if (!dummyHashPromise) {
    dummyHashPromise = bcrypt.hash(crypto.randomBytes(24).toString('hex'), config.auth.bcryptRounds);
  }
  return dummyHashPromise;
};

const burnPasswordCheck = async (plain) => {
  await bcrypt.compare(plain, await getDummyHash());
  return false;
};

module.exports = { hashPassword, verifyPassword, burnPasswordCheck, getDummyHash };
