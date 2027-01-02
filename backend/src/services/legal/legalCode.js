// Codes that people can read out: LA... for appointments, LC... for cases, LP... for complaints. Random, so they
// say nothing about how many there are.
const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const newCode = (prefix) => `${prefix}${Array.from(crypto.randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('')}`;

module.exports = { newCode };
