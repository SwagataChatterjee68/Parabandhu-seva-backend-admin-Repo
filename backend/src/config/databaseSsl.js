// TLS for a managed database server (e.g. DigitalOcean Managed MySQL).
//
// DB_SSL_CA holds the provider's CA certificate (PEM text; line breaks may be written as
// \n). Empty (local XAMPP): connections stay as they are, without TLS. Set: every
// connection uses TLS and the server's certificate must be signed by that CA.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const parseCa = (value) => {
  const pem = String(value || '').replace(/\\n/g, '\n').replace(/\r\n?/g, '\n').trim();
  if (!pem) return null;
  try {
    // eslint-disable-next-line no-new
    new crypto.X509Certificate(pem);
  } catch {
    throw new Error('DB_SSL_CA is not a valid PEM certificate (paste the whole CA certificate file, with the BEGIN and END lines)');
  }
  return `${pem}\n`;
};

/** `ssl` option for mysql2 and the MariaDB driver; undefined = no TLS. */
const sslOption = (ca) => (ca ? { ca, rejectUnauthorized: true } : undefined);

/** Query string for the Prisma CLI, which reads the CA from a file. A CA certificate is public. */
const prismaSslQuery = (ca) => {
  if (!ca) return '';
  const file = path.join(os.tmpdir(), `pbs-db-ca-${crypto.createHash('sha256').update(ca).digest('hex').slice(0, 16)}.pem`);
  fs.writeFileSync(file, ca);
  return `?sslcert=${encodeURIComponent(file)}&sslaccept=strict`;
};

module.exports = { parseCa, sslOption, prismaSslQuery };
