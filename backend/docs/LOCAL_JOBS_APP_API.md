# Local Jobs API: Flutter integration contract

How the app's **Local Jobs** section talks to the backend: browsing jobs and categories, applying, saved jobs, job alerts, posting a job, Government Jobs & Exams, and notifications.

Base URL: the app's `API_BASE_URL`, which already ends in `/api` (for example `http://10.0.2.2:5000/api`). The paths below are written in full (`/api/...`). When you build the URL from `API_BASE_URL`, drop the leading `/api`.

Interactive reference: Swagger UI at `/api-docs` on the server (for example `http://localhost:5000/api-docs`) (tags **App Local Jobs**, **App Job Applications**, **App Job Alerts**, **App Posted Jobs**, **App Government Jobs**, **Notifications**).

---

## 1. Screen → API map

| Screen / button | Call |
| --- | --- |
| Local Jobs home: "Popular job categories" (8 tiles) | `GET /api/jobs/categories?limit=8` |
| "See all" categories | `GET /api/jobs/categories` |
| Tap a category | `GET /api/jobs?category={slug}` (or `?categoryId={id}`) |
| Search box "job title, company or keyword" | `GET /api/jobs?q={text}` |
| **Find jobs** | `GET /api/jobs` (+ filters, section 4) |
| Job details | `GET /api/jobs/{publicId}` (+ `GET /api/jobs/{publicId}/my-status` when signed in) |
| Apply button | `POST /api/jobs/{publicId}/apply` |
| Save / bookmark icon | `POST` / `DELETE /api/jobs/{publicId}/save` |
| **My applications** | `GET /api/jobs/me/applications` → detail `GET /api/jobs/me/applications/{id}` |
| Withdraw application | `POST /api/jobs/me/applications/{id}/withdraw` |
| Saved jobs | `GET /api/jobs/me/saved` |
| **Job alerts** | `GET` / `POST /api/jobs/me/alerts`, `PATCH` / `DELETE /api/jobs/me/alerts/{alertId}` |
| **Post a job** | `POST /api/jobs/me/posted` |
| My posted jobs | `GET /api/jobs/me/posted` → `GET /api/jobs/me/posted/{publicId}` |
| Applicants of my job | `GET /api/jobs/me/posted/{publicId}/applications` |
| Shortlist / interview / select / reject | `PATCH /api/jobs/me/posted/{publicId}/applications/{id}` |
| Government Jobs & Exams card → tabs **All / Central / WB Govt / Exam Updates** | `GET /api/jobs/govt-notices?tab=ALL\|CENTRAL\|STATE\|EXAM_UPDATES` |
| Bottom buttons **Admit Card / Result / Upcoming Exams / Syllabus** | `?type=ADMIT_CARD`, `?type=RESULT`, `?type=EXAM_DATE&upcoming=true`, `?type=SYLLABUS` |
| Notice details | `GET /api/jobs/govt-notices/{publicId}` |
| Bell icon / notifications list | `GET /api/notifications`, `PATCH /api/notifications/{id}/read`, `POST /api/notifications/read-all` |

---

## 2. Headers, login and roles

| Group | Login | Role (any one of) |
| --- | --- | --- |
| Categories, job search, job details, Government notices | **No login** | – |
| Apply, my status, save, my applications, saved jobs, job alerts | `Authorization: Bearer <accessToken>` | `CUSTOMER` or `JOB_SEEKER` |
| Post a job, my posted jobs, applicants | `Authorization: Bearer <accessToken>` | `EMPLOYER` (approved by an admin) |
| Notifications | `Authorization: Bearer <accessToken>` | any |

- Every account has `CUSTOMER`, so a normal signed-in user can do everything above except posting jobs. To post, the user first joins as an employer (section 8).
- `X-Active-Role` is optional. Leave it out, or send `CUSTOMER` for the job seeker calls and `EMPLOYER` for the posting calls. Sending a role that cannot do the action (for example `SERVICE_PROVIDER` on `/apply`) returns `403 ACTIVE_ROLE_MISMATCH`.
- On `401 TOKEN_EXPIRED`, refresh the token and retry, as for every other signed-in call.
- `Content-Type: application/json` for requests with a body.

Every response uses the app-wide envelope:

```json
{ "success": true, "message": "Jobs", "data": { } }
{ "success": false, "message": "Validation failed", "code": "VALIDATION_ERROR", "details": [{ "field": "resumeUrl", "message": "Enter a valid link starting with http:// or https://" }] }
```

Lists return `data.items` and `data.pagination = { page, pageSize, total }`. Use `?page=` (from 1) and `?pageSize=` (1–100, default 20). Unknown query or body fields return `400 VALIDATION_ERROR`.

---

## 3. Job categories

### `GET /api/jobs/categories?limit=8`

Active job categories in the order the admin set (sort order), with an **icon key** and the number of open jobs.

```json
{
  "success": true,
  "message": "Job categories",
  "data": {
    "items": [
      { "id": 1, "name": "Reception / Office", "slug": "reception-office", "icon": "reception", "description": "...", "jobCount": 3 },
      { "id": 2, "name": "Sales / Retail", "slug": "sales-retail", "icon": "sales", "description": "...", "jobCount": 5 }
    ],
    "total": 28
  }
}
```

`icon` is a key the app maps to its own icon. Possible keys (null when the admin chose none, so show a default icon):

| Key | Suggested icon | Key | Suggested icon |
| --- | --- | --- | --- |
| `reception` | front desk / office | `driver` | car / steering wheel |
| `sales` | shop / shopping bag | `delivery` | bike with parcel |
| `teaching` | book / teacher | `domestic-help` | house / broom |
| `technical` | wrench / gear | `cook` | chef hat |
| `healthcare` | medical cross / stethoscope | `security` | shield |
| `skilled` | tools / hammer | `electrician` | plug / bolt |
| `it-computer` | laptop / monitor | `plumber` | pipe / tap |
| `other` | briefcase / grid | `carpenter` | saw |
| `painter` | paint roller | `mechanic` | spanner |
| `office` | file / folder | `data-entry` | keyboard |
| `beautician` | scissors / mirror | `tailor` | sewing machine |
| `construction` | helmet / brick | `cleaning` | spray bottle |

The admin panel's **Add common categories** button creates the 8 home-screen categories first (Reception / Office, Sales / Retail, Teaching / Tuition, Technical Work, Healthcare Jobs, Skilled Work, IT / Computer Jobs, Other Jobs) with these icons.

---

## 4. Find jobs

### `GET /api/jobs`

| Query | Meaning |
| --- | --- |
| `q` | Job title, company, description or category name (up to 100 characters) |
| `category` | Category slug, e.g. `sales-retail` (unknown slug → empty list) |
| `categoryId` | Category id |
| `city` | Matches the job's city **or** locality, e.g. `Kolkata`, `Salt Lake` |
| `pincode` | Exact 6-digit PIN code |
| `jobType` | `FULL_TIME`, `PART_TIME`, `CONTRACT`, `TEMPORARY`, `INTERNSHIP` |
| `workplaceType` | `ONSITE`, `REMOTE`, `HYBRID` |
| `minSalary` | Jobs that can pay at least this amount |
| `sort` | `newest` (default), `salary_high`, `deadline` |
| `page`, `pageSize` | Paging |

Only **published** jobs whose last date has not passed are listed. An empty result has the message `"No jobs found. Try another search or category."`.

```json
{
  "success": true,
  "message": "Jobs",
  "data": {
    "items": [
      {
        "publicId": "11111111-1111-4111-8111-111111111111",
        "title": "Sales staff for grocery shop",
        "companyName": "Maa Tara Stores",
        "category": { "id": 2, "name": "Sales / Retail", "slug": "sales-retail", "icon": "sales" },
        "jobType": "FULL_TIME",
        "workplaceType": "ONSITE",
        "vacancies": 2,
        "minExperienceYears": null,
        "salaryMin": "9000.00",
        "salaryMax": "12000.00",
        "salaryPeriod": "MONTHLY",
        "currency": "INR",
        "locality": "Salt Lake",
        "city": "Kolkata",
        "state": "West Bengal",
        "pincode": "700091",
        "applicationDeadline": "2027-01-15",
        "publishedAt": "2026-12-18T06:00:00.000Z",
        "descriptionPreview": "Handle the counter and billing. Morning shift…"
      }
    ],
    "pagination": { "page": 1, "pageSize": 20, "total": 1 }
  }
}
```

Money is a string with 2 decimals (or `null`). Show "₹9,000 – ₹12,000 / month"; when only one side is set, show "From ₹9,000" or "Up to ₹12,000". `salaryPeriod` is `HOURLY`, `DAILY`, `WEEKLY`, `MONTHLY` or `YEARLY`.

### `GET /api/jobs/{publicId}`

Job details: the card fields above plus `description` (full text), `address` and `acceptingApplications` (`false` when the last date has passed: disable the Apply button). `404 JOB_NOT_FOUND` when the job is not published.

**The employer's phone / email are not in the public job.** They are returned after the user applies (section 5).

---

## 5. Apply and My applications (signed in)

### `GET /api/jobs/{publicId}/my-status`

Call it on the job details screen when the user is signed in, to draw the Apply button and the bookmark.

```json
{
  "jobPublicId": "11111111-…",
  "jobStatus": "PUBLISHED",
  "hasApplied": false,
  "application": null,
  "isSaved": true,
  "isOwnJob": false,
  "canApply": true,
  "cannotApplyReason": null,
  "contact": null
}
```

| `cannotApplyReason` | Show |
| --- | --- |
| `ALREADY_APPLIED` | "Applied ✓" (and `contact` with the employer's details) |
| `JOB_DEADLINE_PASSED` | "Applications closed" |
| `JOB_NOT_OPEN` | "This job is closed" |
| `OWN_JOB` | "You posted this job" (`contact` is your own details) |

### `POST /api/jobs/{publicId}/apply`

Body (everything optional; `{}` or no body is fine):

```json
{ "coverLetter": "I have 2 years of shop experience and can join on Monday.", "resumeUrl": "https://example.com/my-cv.pdf" }
```

- `coverLetter`: up to 2000 characters. `resumeUrl`: an `http(s)` link, up to 500 characters (the app has no file upload yet; a Drive / Dropbox link works).
- `201`: `data.application` with `status: "APPLIED"`, `canWithdraw`, the `job` card and **`contact`** `{ companyName, contactName, contactPhone, contactEmail }`. Show a "Call" / "Email" button.
- Message `"Application sent again"` when the user had withdrawn before (the same application goes back to `APPLIED`).

| Error | When |
| --- | --- |
| `409 ALREADY_APPLIED` | Already applied (and not withdrawn) |
| `409 JOB_DEADLINE_PASSED` | Last date has passed |
| `409 JOB_NOT_OPEN` | Job is no longer published |
| `409 OWN_JOB` | User posted this job |
| `404 JOB_NOT_FOUND` | Wrong id |

### `GET /api/jobs/me/applications?status=`

My applications, newest first, with `statusCounts` for tabs:

```json
{
  "items": [
    { "id": 70, "status": "SHORTLISTED", "coverLetter": "…", "resumeUrl": null, "appliedAt": "2026-12-19T05:30:00.000Z", "canWithdraw": true,
      "job": { "publicId": "…", "title": "Sales staff for grocery shop", "companyName": "Maa Tara Stores", "status": "PUBLISHED", "…": "card fields" } }
  ],
  "statusCounts": { "APPLIED": 2, "SHORTLISTED": 1, "INTERVIEW": 0, "SELECTED": 0, "REJECTED": 0, "WITHDRAWN": 1 },
  "pagination": { "page": 1, "pageSize": 20, "total": 4 }
}
```

Application status labels: `APPLIED` Applied · `SHORTLISTED` Shortlisted · `INTERVIEW` Interview · `SELECTED` Selected · `REJECTED` Not selected · `WITHDRAWN` Withdrawn.

### `GET /api/jobs/me/applications/{id}`

One application with the full job (`job.description`, `job.address`, `job.status`) and `contact` (not for withdrawn applications). `404 APPLICATION_NOT_FOUND` for another user's application.

### `POST /api/jobs/me/applications/{id}/withdraw`

No body. Allowed while `APPLIED`, `SHORTLISTED` or `INTERVIEW` (`canWithdraw: true`). Otherwise `409 APPLICATION_NOT_WITHDRAWABLE` (selected / rejected) or `409 APPLICATION_ALREADY_WITHDRAWN`.

---

## 6. Saved jobs (signed in)

| Call | Result |
| --- | --- |
| `POST /api/jobs/{publicId}/save` | `201` `{ jobPublicId, isSaved: true, alreadySaved: false }`; `200` with `alreadySaved: true` the second time |
| `DELETE /api/jobs/{publicId}/save` | `200` `{ jobPublicId, isSaved: false, removed }` (safe to call twice) |
| `GET /api/jobs/me/saved` | `items: [{ savedAt, job: { …card, status, acceptingApplications } }]`, newest first |

A saved job that was closed later stays in the list with its `status` and `acceptingApplications: false`; show it greyed out.

---

## 7. Job alerts (signed in)

A job alert is "tell me when a job like this is published". When the admin publishes a matching job for the first time, the user gets an in-app notification of type `JOB_ALERT_MATCH` (section 10).

| Call | Body / result |
| --- | --- |
| `GET /api/jobs/me/alerts` | `{ items: JobAlert[], limit: 10 }` |
| `POST /api/jobs/me/alerts` | `{ "categoryId": 2, "keyword": "sales", "city": "Kolkata", "jobType": "FULL_TIME" }` → `201 { alert }` |
| `PATCH /api/jobs/me/alerts/{alertId}` | Any field, e.g. `{ "isActive": false }` to pause → `200 { alert }` |
| `DELETE /api/jobs/me/alerts/{alertId}` | `200 { publicId, deleted: true }` |

- At least one of `categoryId`, `keyword`, `city`, `jobType` (else `400`, field `categoryId`). All given criteria must match.
- `city` matches the job's city or locality; `keyword` matches title, company, description or category name.
- Up to 10 alerts per user (`409 JOB_ALERT_LIMIT`).
- `JobAlert`: `{ publicId, category: { id, name, slug, icon } | null, keyword, city, jobType, isActive, lastNotifiedAt, createdAt, updatedAt }`.

---

## 8. Post a job (approved employers)

### Step 1: Join as an Employer

The user keeps the same account and stays a customer.

`POST /api/users/me/role-requests`

```json
{ "roleKey": "EMPLOYER", "profile": { "companyName": "Hotel Sonar", "companyDescription": "Small hotel in Salt Lake", "websiteUrl": "https://example.com" } }
```

Only `companyName` is required. The request is `PENDING` until an admin approves it in the admin panel (**Role Requests**). Asking again while it is pending returns `409 ROLE_REQUEST_PENDING`; a `REJECTED` request can be sent again.

### Step 2: Check the status

`GET /api/users/me/role-requests` lists the user's roles. Use the `EMPLOYER` entry for the "Post a job" button:

| `EMPLOYER` status | "Post a job" button |
| --- | --- |
| no entry | Open "Join as an Employer" |
| `PENDING` | "Waiting for approval" |
| `ACTIVE` | Open the post-a-job form |
| `REJECTED` | "Not approved", with a button to send the request again |

Every posting call returns `403 ROLE_REQUIRED` for a user who is not an approved employer. No new login is needed after approval.

### Step 3: Post the job

### `POST /api/jobs/me/posted`

```json
{
  "title": "Cook needed for hotel",
  "description": "Cook for a small hotel in Salt Lake. Lunch and dinner.",
  "categoryId": 4,
  "companyName": "Hotel Sonar",
  "contactName": "Bimal",
  "contactPhone": "9800000000",
  "contactEmail": null,
  "jobType": "FULL_TIME",
  "workplaceType": "ONSITE",
  "vacancies": 1,
  "minExperienceYears": 1,
  "salaryMin": 9000,
  "salaryMax": 12000,
  "salaryPeriod": "MONTHLY",
  "address": "12 Market Road",
  "locality": "Salt Lake",
  "city": "Kolkata",
  "state": "West Bengal",
  "pincode": "700091",
  "applicationDeadline": "2027-01-31"
}
```

| Field | Required | Rules |
| --- | --- | --- |
| `title` | yes | 3–180 characters |
| `description` | yes | 10–10000 characters |
| `categoryId` | yes | An active job category id from `/api/jobs/categories` |
| `companyName` | no (employer profile's company name) | 2–180 characters. Send it only to show a different name on this job |
| `contactPhone` / `contactEmail` | **one of them** | Indian mobile (`9800000000` → `+919800000000`) / email |
| `jobType` | yes | `FULL_TIME`, `PART_TIME`, `CONTRACT`, `TEMPORARY`, `INTERNSHIP` |
| `workplaceType` | no (`ONSITE`) | `ONSITE`, `REMOTE`, `HYBRID` |
| `vacancies` | no (1) | 1–10000 |
| `salaryMin`, `salaryMax` | no | Number or string, max ≥ min |
| `salaryPeriod` | no (`MONTHLY`) | `HOURLY`, `DAILY`, `WEEKLY`, `MONTHLY`, `YEARLY` |
| `pincode` | no | 6 digits |
| `applicationDeadline` | no | `YYYY-MM-DD`, today or later |

`201` message: **"Job submitted. It will be visible after admin approval."** The job's `status` is `PENDING_APPROVAL`. It is **not** visible in Find jobs until an admin publishes it in the admin panel. The poster gets a notification `JOB_APPROVED` or `JOB_REJECTED` (with the reason).

### My posted jobs

| Call | Result |
| --- | --- |
| `GET /api/jobs/me/posted?status=` | `items` (job details + contact + `status`, `rejectionReason`, `applicationCount`), `statusCounts { PENDING_APPROVAL, PUBLISHED, CLOSED, REJECTED }` |
| `GET /api/jobs/me/posted/{publicId}` | One job (`404` for another user's job) |
| `PATCH /api/jobs/me/posted/{publicId}` | Any fields from the table above. A `PUBLISHED` or `REJECTED` job goes back to `PENDING_APPROVAL` (`data.sentForReview: true`, message "Job updated and sent for admin approval again"). A `CLOSED` job: `409 JOB_NOT_EDITABLE`. |
| `POST /api/jobs/me/posted/{publicId}/close` | Stops applications (`PENDING_APPROVAL` or `PUBLISHED` → `CLOSED`) |

Status labels: `PENDING_APPROVAL` Waiting for approval · `PUBLISHED` Live · `CLOSED` Closed · `REJECTED` Not approved (show `rejectionReason`).

### Applicants

`GET /api/jobs/me/posted/{publicId}/applications?status=`

```json
{
  "job": { "publicId": "…", "title": "Cook needed for hotel", "status": "PUBLISHED" },
  "items": [
    { "id": 70, "status": "APPLIED", "coverLetter": "…", "resumeUrl": null, "appliedAt": "…",
      "applicant": { "publicId": "…", "fullName": "Rina Das", "phone": "+919811111111", "email": null, "avatarUrl": null } }
  ],
  "pagination": { "page": 1, "pageSize": 20, "total": 1 }
}
```

`PATCH /api/jobs/me/posted/{publicId}/applications/{id}` with `{ "status": "SHORTLISTED" }` (`SHORTLISTED`, `INTERVIEW`, `SELECTED`, `REJECTED`). The applicant gets a `JOB_APPLICATION_STATUS` notification. A withdrawn application: `409 APPLICATION_WITHDRAWN`.

---

## 9. Government Jobs & Exams (public)

### `GET /api/jobs/govt-notices`

| Query | Meaning |
| --- | --- |
| `tab` | `ALL` (default) · `CENTRAL` · `STATE` (the **WB Govt** tab; state defaults to West Bengal) · `EXAM_UPDATES` (admit card, result, exam date, syllabus, answer key) |
| `state` | State name for the `STATE` tab (default `West Bengal`) |
| `type` | `RECRUITMENT`, `ADMIT_CARD`, `RESULT`, `EXAM_DATE`, `SYLLABUS`, `ANSWER_KEY`, `OTHER` |
| `upcoming` | `true`: exam date today or later, soonest first |
| `q` | Title / organization / summary |

Bottom buttons: **Admit Card** `?type=ADMIT_CARD` · **Result** `?type=RESULT` · **Upcoming Exams** `?type=EXAM_DATE&upcoming=true` · **Syllabus** `?type=SYLLABUS`.

When there is nothing, `items` is empty and `message` is **"No notices right now. They will appear here once published."** (the empty state in the design).

```json
{
  "items": [
    {
      "publicId": "…",
      "title": "WBPSC Clerkship Examination 2027",
      "organization": "West Bengal Public Service Commission",
      "scope": "STATE",
      "stateName": "West Bengal",
      "noticeType": "RECRUITMENT",
      "summary": "Online applications for Clerk posts",
      "details": "…",
      "vacancies": 1200,
      "qualification": "Madhyamik pass",
      "applicationStartDate": "2027-01-05",
      "lastDate": "2027-02-05",
      "examDate": "2027-04-20",
      "officialUrl": "https://wbpsc.gov.in/…",
      "attachmentUrl": "https://…/notification.pdf",
      "isApplicationOpen": true,
      "publishedAt": "2026-12-19T06:00:00.000Z"
    }
  ],
  "pagination": { "page": 1, "pageSize": 20, "total": 1 }
}
```

Open `officialUrl` / `attachmentUrl` in the browser ("Apply online", "Download notice"). `attachmentUrl` is a PDF or a picture and needs no login. `GET /api/jobs/govt-notices/{publicId}` returns one notice (`404 NOTICE_NOT_FOUND` when unpublished).

Notices are written by the admin team in the admin panel (**Govt Jobs & Exams**).

---

## 10. Notifications (signed in)

| Call | Result |
| --- | --- |
| `GET /api/notifications?unread=true` | `{ items, unreadCount, pagination }` (newest first) |
| `PATCH /api/notifications/{id}/read` | `{ notification }` |
| `POST /api/notifications/read-all` | `{ updated }` |

```json
{ "id": 12, "type": "JOB_APPLICATION_STATUS", "title": "You have been shortlisted", "body": "Your application for \"Sales staff\" is now shortlisted.",
  "data": { "jobPublicId": "…", "applicationId": 70, "status": "SHORTLISTED" }, "isRead": false, "readAt": null, "createdAt": "…" }
```

| `type` | Sent to | Open |
| --- | --- | --- |
| `JOB_ALERT_MATCH` | Job seeker | Job details (`data.jobPublicId`) |
| `JOB_APPLICATION_STATUS` | Applicant | My application (`data.applicationId`) |
| `JOB_APPLICATION_RECEIVED` | Poster | Applicants of `data.jobPublicId` |
| `JOB_APPLICATION_WITHDRAWN` | Poster | Applicants of `data.jobPublicId` |
| `JOB_APPROVED` / `JOB_REJECTED` / `JOB_CLOSED` | Poster | My posted job (`data.jobPublicId`) |

The list also contains service booking notifications (`BOOKING_…`, see `API_DOCUMENTATION.md`); ignore types you do not know.

These are in-app notifications (stored on the server). Poll `unreadCount` when the app opens or the Local Jobs screen is shown. The types above are not sent as push notifications.

### Push notifications: Government Jobs & Exams

When an admin publishes a notice for the first time (any notice type), the server sends one Firebase Cloud Messaging (FCM) message to the topic **`govt_jobs`**. Every device subscribed to that topic receives it. No login and no backend call is needed. Edits, archiving and publishing again send nothing. These pushes are not listed in `GET /api/notifications`.

```json
{ "notification": { "title": "Admit card out: SSC CGL 2027", "body": "Staff Selection Commission · Exam: 20 Apr 2027" },
  "data": { "type": "GOVT_JOB_NOTICE", "noticePublicId": "…", "noticeType": "ADMIT_CARD" } }
```

What the app must do (Flutter: `firebase_core`, `firebase_messaging`, `flutter_local_notifications`), using the **same Firebase project** as the server:

1. Ask for notification permission (Android 13+ and iOS): `FirebaseMessaging.instance.requestPermission()`.
2. Create the Android notification channel with id **`govt_jobs`** and high importance, before the first message arrives.
3. Subscribe on every app start, signed in or not: `FirebaseMessaging.instance.subscribeToTopic('govt_jobs')`. On iOS, wait until `getAPNSToken()` returns a value.
4. Settings switch "Govt job notifications": off calls `unsubscribeFromTopic('govt_jobs')`. Remember the choice, so step 3 does not subscribe again.
5. Open the notice when the user taps: handle both `getInitialMessage()` (app was closed) and `onMessageOpenedApp` (app was in the background). When `data.type == 'GOVT_JOB_NOTICE'`, load `GET /api/jobs/govt-notices/{noticePublicId}`. On `404`, show the notices list.
6. While the app is open Android shows nothing by itself: show `onMessage` with `flutter_local_notifications` and open the same screen on tap.
7. iOS: enable Push Notifications in Xcode and upload an APNs key in the Firebase console.

---

## 11. Admin side (for reference)

Everything above is managed in the admin panel (permission `jobs.manage`):

- **Job Categories**: name, description, **icon**, sort order (lowest first = home-screen order), active. "Add common categories" adds the 8 app categories.
- **Local Jobs**: admin-posted jobs, and jobs posted from the app by approved employers (`source = EMPLOYER`, filter "Posted by employers") waiting for approval → Publish / Reject (with reason) / Close. Job details show the applicants.
- **Govt Jobs & Exams**: create / edit / publish / archive / delete notices. The first publish notifies all app devices; if that fails, the notice shows **Send notification** to try again.
- **Job Applications**: every application from the app, newest first and grouped by day: who applied (name, phone, email, message, resume link), for which job, at what time, and its status. Filters: search, status, one job, date range (Today / Last 7 days / Last 30 days or any From–To).

Admin APIs: `/api/admin/job-categories`, `/api/admin/jobs` (+ `GET /api/admin/jobs/{publicId}/applications`), `GET /api/admin/job-applications?q=&status=&jobPublicId=&from=YYYY-MM-DD&to=YYYY-MM-DD`, `/api/admin/govt-notices` (+ `PATCH /{publicId}/status`).
