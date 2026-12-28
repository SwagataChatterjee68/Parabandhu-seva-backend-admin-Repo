// Public web pages (HTML, no login) for the links the app stores ask for:
//   GET /privacy-policy   the policy maintained in the Admin panel
//   GET /delete-account   how to delete an account, and what is removed or kept
// Everything is plain HTML with one inline stylesheet, allowed by its hash; no scripts.
const crypto = require('crypto');
const express = require('express');
const privacyPolicy = require('../services/privacyPolicy.service');
const { globalLimiter } = require('../middleware/rateLimiters');

const APP_NAME = 'PARA BANDHU SEVA';

const STYLE = `:root{color-scheme:light dark}body{margin:0;font:16px/1.65 system-ui,"Noto Sans Bengali",sans-serif;background:Canvas;color:CanvasText}
main{max-width:44rem;margin:0 auto;padding:2rem 1.25rem 4rem;overflow-wrap:break-word}h1{font-size:1.75rem;line-height:1.25;margin:.25rem 0}
h2{font-size:1.2rem;margin:2rem 0 .5rem}.muted{opacity:.7;font-size:.9rem;margin:0}.text{white-space:pre-wrap;margin:0}li{margin:.35rem 0}`;
const STYLE_HASH = crypto.createHash('sha256').update(STYLE).digest('base64');
const CSP = `default-src 'none'; style-src 'sha256-${STYLE_HASH}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ENTITIES[c]);

const sendPage = (res, { status = 200, title, body }) => {
  res
    .status(status)
    .set({ 'Content-Security-Policy': CSP, 'Cache-Control': 'no-cache' })
    .type('html')
    .send(`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} - ${APP_NAME}</title>
<style>${STYLE}</style>
</head>
<body><main>
<p class="muted">${APP_NAME}</p>
<h1>${escapeHtml(title)}</h1>
${body}
</main></body>
</html>`);
};

const showPrivacyPolicy = async (req, res) => {
  let policy;
  try {
    policy = await privacyPolicy.getPublic();
  } catch (err) {
    if (err.errorCode !== 'PRIVACY_POLICY_NOT_PUBLISHED') throw err;
    return sendPage(res, { status: 404, title: 'Privacy Policy', body: `<p>${escapeHtml(err.message)}</p>` });
  }
  const sections = policy.sections.map(
    ({ heading, body }) => `${heading ? `<h2>${escapeHtml(heading)}</h2>\n` : ''}${body ? `<p class="text">${escapeHtml(body)}</p>` : ''}`
  );
  return sendPage(res, {
    title: policy.title,
    body: `<p class="muted">Effective from ${escapeHtml(policy.effectiveDate)}</p>\n<br>\n${sections.join('\n')}`,
  });
};

// Keep in step with services/accountDeletion.service.js.
const DELETE_ACCOUNT_BODY = `<h2>How to delete your account</h2>
<ol>
<li>Open the ${APP_NAME} app and sign in.</li>
<li>Open your profile and choose <strong>Delete account</strong>.</li>
<li>Confirm with your password, or with Google if you sign in with Google.</li>
</ol>
<p>The account is deleted immediately. This cannot be undone.</p>
<p>If you cannot use the app, contact us using the details in our <a href="/privacy-policy">Privacy Policy</a>.</p>
<h2>What is deleted</h2>
<ul>
<li>Your name, phone number, email, password and photo</li>
<li>Your profile, saved addresses, devices and Google sign-in link</li>
<li>Notifications, saved jobs and job alerts</li>
<li>The text of the chat messages you sent</li>
<li>Contact details, messages and resume links in your job posts and applications</li>
<li>Personal details in your partner profiles</li>
</ul>
<p>Open booking requests, job posts, job applications and service listings are closed.</p>
<h2>What is kept</h2>
<ul>
<li>Records of past bookings, jobs and applications, shown under the name &quot;Deleted user&quot;. Past bookings keep only the area (city, district, state and postal code) of the address.</li>
<li>Company and business names on their records</li>
<li>Security records, such as sign-in history</li>
</ul>
<h2>Before you delete</h2>
<p>An account cannot be deleted while it has a confirmed booking that is not over, or a wallet balance.</p>`;

const router = express.Router();
router.get('/privacy-policy', globalLimiter, showPrivacyPolicy);
router.get('/delete-account', globalLimiter, (req, res) => sendPage(res, { title: 'Delete your account', body: DELETE_ACCOUNT_BODY }));

module.exports = router;
