// Starts the Express app on a random free port and offers small HTTP helpers.
const http = require('http');

const request = (port, method, path, { body, token, headers = {}, raw } = {}) =>
  new Promise((resolve, reject) => {
    const h = { ...headers };
    let payload;
    if (raw !== undefined) payload = raw;
    else if (body !== undefined) {
      payload = JSON.stringify(body);
      h['content-type'] = h['content-type'] || 'application/json';
    }
    if (payload !== undefined) h['content-length'] = Buffer.byteLength(payload);
    if (token) h.authorization = `Bearer ${token}`;
    const req = http.request({ host: '127.0.0.1', port, method, path, headers: h, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => {
        let json;
        try {
          json = JSON.parse(text);
        } catch (e) {
          json = undefined;
        }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });

const startApi = async () => {
  // eslint-disable-next-line global-require
  const app = require('../../src/app');
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const call = (method) => (path, opts = {}) => request(port, method, path, opts);
  return {
    port,
    get: call('GET'),
    post: (path, body, opts = {}) => request(port, 'POST', path, { ...opts, body }),
    patch: (path, body, opts = {}) => request(port, 'PATCH', path, { ...opts, body }),
    del: call('DELETE'),
    options: call('OPTIONS'),
    raw: (method, path, opts) => request(port, method, path, opts),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
};

module.exports = { startApi, request };
