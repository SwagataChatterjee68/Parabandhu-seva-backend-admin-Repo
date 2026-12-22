# Delete account and privacy policy: app integration

Base URL: the app's `API_BASE_URL`, which already ends in `/api`. The paths below are written in full (`/api/...`). Interactive reference: Swagger UI at `/api-docs`.

| Screen / button | Call | Login |
| --- | --- | --- |
| Privacy Policy screen | `GET /api/privacy-policy` | No |
| "Delete account" tapped | `GET /api/users/me/deletion-check` | Yes |
| Deletion confirmed | `POST /api/users/me/delete-account` | Yes |

For the app store listing there are also two public web pages on the same server, **without** `/api`: `/privacy-policy` and `/delete-account`. The store needs the public HTTPS address, not localhost.

---

## 1. Privacy policy

`GET /api/privacy-policy`

```json
{
  "success": true,
  "message": "Privacy policy",
  "data": {
    "title": "Privacy Policy",
    "content": "This policy explains...\n\n## Information we collect\nYour name and phone number.",
    "effectiveDate": "2027-01-01",
    "sections": [
      { "heading": null, "body": "This policy explains..." },
      { "heading": "Information we collect", "body": "Your name and phone number." }
    ],
    "updatedAt": "2026-12-21T09:00:00.000Z"
  }
}
```

- Build the screen from `sections`: show `heading` in bold (it can be `null`) and `body` as text with its line breaks.
- Until an admin saves a policy, the answer is `404 PRIVACY_POLICY_NOT_PUBLISHED`. Show "Not available yet".
- Admins edit it under **System Management → Privacy Policy** in the admin panel. A save is live immediately, so load it each time the screen opens.

---

## 2. Delete account

### Step 1: check

`GET /api/users/me/deletion-check` changes nothing.

```json
{
  "success": true,
  "message": "Account deletion check",
  "data": {
    "canDelete": false,
    "confirmWith": ["password"],
    "blockers": [
      { "code": "ACTIVE_BOOKINGS", "message": "You have a confirmed service booking. Cancel it or wait until it is over.", "count": 1 }
    ]
  }
}
```

- `canDelete: false`: show each blocker's `message` and do not continue.
- `confirmWith`: `password` means ask for the password; `google` means ask the user to sign in with Google again. If both are listed, either works.

| Blocker | Meaning |
| --- | --- |
| `ACTIVE_BOOKINGS` | As a customer: an accepted booking (until one day after its time), or one in progress or disputed |
| `ACTIVE_PROVIDER_BOOKINGS` | As a provider: the same, for a customer's booking |
| `WALLET_BALANCE` | The wallet balance is not zero |

### Step 2: delete

`POST /api/users/me/delete-account` with **exactly one** of:

```json
{ "password": "Secret123" }
```

```json
{ "idToken": "<Firebase ID token, the same kind as for POST /api/auth/google>" }
```

Success is `200` with `{ "deleted": true }`. Every session has ended, so clear the stored tokens and go to the login screen. For a Google account, also sign out of Google and Firebase in the app.

| Status | Code | What to do |
| --- | --- | --- |
| `400` | `INVALID_CURRENT_PASSWORD` | Wrong password, ask again |
| `400` | `PASSWORD_NOT_SET` | Google-only account: confirm with Google |
| `400` | `GOOGLE_NOT_LINKED` | Password account: confirm with the password |
| `400` | `GOOGLE_ACCOUNT_MISMATCH` | The user picked a different Google account |
| `401` / `403` / `503` | `FIREBASE_…`, `GOOGLE_…` | The Google token was not accepted, as for `POST /api/auth/google` |
| `403` | `ADMIN_ACCOUNT` | Accounts with admin access cannot be deleted from the app |
| `409` | `ACCOUNT_DELETION_BLOCKED` | `details` lists the blockers, as in step 1 |
| `429` | `ACCOUNT_DELETE_RATE_LIMITED` | 5 failed attempts in 15 minutes |

### What deletion does

It cannot be undone.

- **Removed:** name, phone, email, password, photo, profile, saved addresses, devices, Google link, notifications, saved jobs, job alerts, and personal details in partner profiles.
- **Closed:** booking requests nobody has accepted, open job posts, open job applications (their message and resume link are removed) and service listings.
- **Kept without contact details:** past bookings and jobs, shown as "Deleted user". Company and business names stay on their records.
- The phone number and email can be used to register again. That creates a new, empty account.
