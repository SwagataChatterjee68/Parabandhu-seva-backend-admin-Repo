# PARA BANDHU SEVA — Flutter Service Module API Integration Guide

Base URL (local development): `http://localhost:5000/api`  
Swagger UI: `http://localhost:5000/api-docs` · OpenAPI JSON: `http://localhost:5000/api-docs.json`

All requests and responses use JSON (`Content-Type: application/json`).  
Standard success envelope: `{ "success": true, "message": "...", "data": { ... } }`  
Standard error envelope: `{ "success": false, "message": "...", "code": "MACHINE_CODE", "details"?: [{ "field": "...", "message": "..." }] }`

---

## Section A: Customer APIs

### 1. Service Categories
- **Method & Path:** `GET /api/services/categories`
- **Auth / Role:** Public (no token required); general `/api` rate limit (`100 / 15m`)
- **Query Params:** None (`z.strictObject({})` — unknown query parameters return `400 VALIDATION_ERROR`)
- **Success `200`:**
```json
{
  "success": true,
  "message": "Service categories",
  "data": {
    "items": [
      {
        "id": 1,
        "parentId": null,
        "name": "Home Cleaning",
        "slug": "home-cleaning",
        "description": "Residential cleaning",
        "icon": "cleaning",
        "sortOrder": 1,
        "serviceCount": 4
      }
    ]
  }
}
```
- **`icon`** (also in `category.icon` of every service): a key the app maps to its own icon, or `null` for the default. Keys: `ac-repair, appliance-repair, electrician, plumber, carpenter, painter, cleaning, pest-control, beauty, cook, driver, gardening, laundry, tailor, moving, construction, mechanic, computer-repair, mobile-repair, cctv, water-purifier, tutor, healthcare, event, other`. Show the default for a key you do not know.
- **Rules:** Only `categoryType = SERVICE` and `isActive = true` categories are returned; `serviceCount` counts only `ACTIVE` + `isPublished = true` catalog services.

---

### 2. Service Catalog List
- **Method & Path:** `GET /api/services`
- **Auth / Role:** Public; general `/api` rate limit
- **Query Params:**
  - `q` (optional string, max 100) — search by service name, description or category name
  - `categoryId` (optional positive int)
  - `page` (int ≥ 1, default `1`), `pageSize` (int `1..50`, default `20`)
- **Success `200`:**
```json
{
  "success": true,
  "message": "Services",
  "data": {
    "items": [
      {
        "publicId": "22222222-2222-4222-8222-000000000001",
        "name": "AC Repair & Servicing",
        "slug": "ac-repair-servicing",
        "description": "Split and window AC servicing",
        "imageUrl": "https://example.com/ac.jpg",
        "category": { "id": 2, "name": "AC Repair", "slug": "ac-repair", "icon": "ac-repair" }
      }
    ],
    "pagination": { "page": 1, "pageSize": 20, "total": 1 }
  }
}
```
- **Rules:** Never returns admin catalog default price or provider listings.

---

### 2a. Local Services Screens: Popular, Trust, Help
Popular, Trust and Help are public (no token) and edited in the Admin panel (Service Management → App: Popular, Trust & Help).
| Screen | API | Notes |
| --- | --- | --- |
| Popular services | `GET /api/services/popular?limit=8` | `{ source, items }`; items as in the Service Catalog List, already in display order. `limit` 1..20 |
| See all / search | `GET /api/services?q=` | Voice search: turn speech into text in the app, send it as `q` |
| Trust | `GET /api/services/trust` | `{ title, content, sections: [{ heading, body }], updatedAt }`. `404 TRUST_NOT_PUBLISHED`: keep "available soon" |
| Help | `GET /api/services/help` | `{ phone, whatsapp, whatsappUrl, email, hours, faqs: [{ question, answer }], updatedAt }`; each contact can be `null` (hide it). `404 HELP_NOT_PUBLISHED`: keep "available soon" |
| My Bookings tabs | `GET /api/customer/bookings?group=ongoing` (`completed`, `cancelled`) | Login. A booking with an open complaint is in `ongoing`, a rejected one in `cancelled` |
| Ratings & Reviews: to rate | `GET /api/customer/bookings?needsReview=true` | Login. Rate with `POST /api/customer/bookings/:bookingId/review` |
| Ratings & Reviews: given | `GET /api/customer/reviews` | Login. `{ items: [{ id, rating, comment, createdAt, booking: { id, bookingCode, scheduledAt, service, provider } }], pagination }` |
| Bell | `GET /api/notifications` | Login. `unreadCount` for the badge |

---

### 3. Service Details
- **Method & Path:** `GET /api/services/:publicId`
- **Auth / Role:** Public; general `/api` rate limit
- **Path Params:** `publicId` (UUID)
- **Success `200`:** `{ "success": true, "message": "Service", "data": { "service": { ... } } }`
- **Errors:** `400 VALIDATION_ERROR` (invalid UUID), `404 SERVICE_NOT_FOUND` (missing, inactive, unpublished, or inactive category).

---

### 4. Provider Discovery (with Radius Expansion)
- **Method & Path:** `GET /api/services/:publicId/providers`
- **Auth / Role:** `Authorization: Bearer <appAccessToken>` (any active app user)
- **Rate Limit:** Dedicated `60 / minute` per authenticated user (`RATE_LIMIT_DISCOVERY_MAX`), independent of general `/api` limit.
- **Path Params:** `publicId` (Service Catalog UUID)
- **Query Params:**
  - **Location (required — choose ONE):**
    - `lat` (`-90..90`) & `lng` (`-180..180`, not `0,0`)
    - OR `addressId` (positive int, must belong to signed-in user and have coordinates)
  - `radiusKm` (optional number `> 0` and `<= 500`, max 2 decimals). Omit for automatic radius expansion.
  - `minDistanceKm` (optional number `>= 0`, requires `radiusKm` and `minDistanceKm < radiusKm`) — excludes providers already returned in an earlier smaller radius ring (`minDistanceKm < distanceKm <= radiusKm`).
  - `sort`: `DISTANCE` (default) | `PRICE_LOW` | `PRICE_HIGH` | `RATING`
  - `page` (`1..100000`, default `1`), `pageSize` (`1..50`, default `20`)
- **Success `200`:**
```json
{
  "success": true,
  "message": "Providers near you",
  "data": {
    "service": { "publicId": "22222222-2222-4222-8222-000000000001", "name": "AC Repair & Servicing", "slug": "ac-repair-servicing", "description": null, "imageUrl": null, "category": { "id": 2, "name": "AC Repair", "slug": "ac-repair" } },
    "search": {
      "locationSource": "ADDRESS",
      "appliedRadiusKm": 30,
      "expanded": false,
      "minDistanceKm": null,
      "sort": "DISTANCE"
    },
    "items": [
      {
        "provider": {
          "publicId": "58861407-d2ff-4077-b642-43de2086d71c",
          "displayName": "Ramesh Kumar",
          "avatarUrl": null,
          "headline": "Certified AC Technician",
          "experienceYears": 8,
          "rating": { "average": 4.8, "count": 24 },
          "availability": { "effectiveStatus": "AVAILABLE", "isOnline": true }
        },
        "listing": {
          "id": 15,
          "title": "Split AC Gas & Servicing",
          "slug": "split-ac-gas-servicing",
          "summary": "Complete indoor and outdoor unit cleaning...",
          "serviceType": "LOCAL",
          "pricingModel": "FIXED",
          "basePrice": "499.00",
          "currency": "INR"
        },
        "distanceKm": 2.5
      }
    ],
    "pagination": { "page": 1, "pageSize": 20, "total": 1 }
  }
}
```
- **Errors:** `400 VALIDATION_ERROR`, `400 ADDRESS_LOCATION_MISSING`, `401 AUTH_REQUIRED`, `404 SERVICE_NOT_FOUND`, `404 ADDRESS_NOT_FOUND`, `429 RATE_LIMITED`.

---

### 5. Customer Saved Addresses (`/api/customer/addresses`)
All require `Authorization: Bearer <appAccessToken>` and `CUSTOMER` role (if `X-Active-Role` is sent, it must be `CUSTOMER`). Max `20` addresses per customer (`409 ADDRESS_LIMIT_REACHED`).

- `GET /api/customer/addresses` → `200 { items, defaultAddressId, limit: 20 }`
- `POST /api/customer/addresses` → `201 { address }`
  - Body: `addressLine1` (req), `city` (req), `state` (req), `label` (`HOME|WORK|OTHER`, default `OTHER`), `recipientName?`, `phone?`, `addressLine2?`, `landmark?`, `district?`, `postalCode?` (6-digit India PIN when `countryCode=IN`), `countryCode` (default `IN`), `latitude?` + `longitude?` (must be sent together, not `0,0`), `isDefault?` (boolean)
- `GET /api/customer/addresses/:addressId` → `200 { address }` (`404 ADDRESS_NOT_FOUND` for another user's address)
- `PATCH /api/customer/addresses/:addressId` → `200 { address }` (partial update; `isDefault` rejected here)
- `PATCH /api/customer/addresses/:addressId/default` (empty body `{}`) → `200 { address }`
- `DELETE /api/customer/addresses/:addressId` → `200 { id, deleted: true, defaultAddressId }`

---

### 5a. Address Search, Map Pin (`/api/maps`)
App login needed (any role). 60 requests per minute per user. The app never calls Google Places, Geocoding or Routes itself; it only needs its own key for showing the map (Maps SDK).
| Step | API | Notes |
| --- | --- | --- |
| Suggestions while typing | `GET /api/maps/search?q=&sessionToken=&lat=&lng=&language=` | `{ items: [{ placeId, title, subtitle }] }`, at most 5. From 3 characters, after ~400 ms without typing. `lat`/`lng` (optional, together): nearer places first |
| User picks one | `GET /api/maps/places/:placeId?sessionToken=&language=` | `{ address }` |
| User drops the pin / "Use my location" | `GET /api/maps/reverse?lat=&lng=&language=` | `{ address }` or `{ address: null }` (let the user type it). Call it when the pin is released, not while it moves |

- `address`: `formattedAddress, addressLine1, addressLine2, city, district, state, postalCode, countryCode, latitude, longitude`. Same names as `POST /api/customer/addresses`; leave out `formattedAddress` when saving. Fields can be `null`: show the form so the user can check and complete it.
- `sessionToken`: a UUID made by the app; the same one from the first letter to the place request, then a new one.
- `language`: `en` (default), `bn`, `hi`.
- `503 MAPS_NOT_CONFIGURED`: hide the search, the user types the address. `502 MAPS_UNAVAILABLE`: "try again" or type it. `404 PLACE_NOT_FOUND`: search again.

---

### 6. Service Booking Creation
- **Method & Path:** `POST /api/services/:publicId/bookings`
- **Auth / Role:** `Authorization: Bearer <appAccessToken>`, `CUSTOMER` role
- **Path Params:** `publicId` (Service Catalog UUID)
- **Request Body (`z.strictObject` — unknown fields like `price`, `status`, `customerId` are rejected `400`):**
```json
{
  "providerPublicId": "58861407-d2ff-4077-b642-43de2086d71c",
  "addressId": 12,
  "scheduledAt": "2026-12-20T10:30:00+05:30",
  "customerNote": "AC is not cooling properly",
  "idempotencyKey": "book_req_20261220_001"
}
```
- **Success:** `201` on new booking (`created: true`), `200` on idempotent replay (`created: false`):
```json
{
  "success": true,
  "message": "Booking requested",
  "data": {
    "booking": {
      "id": 42,
      "bookingCode": "PBS-7K2M-Q9XA-4T",
      "status": "REQUESTED",
      "statusReason": null,
      "respondedAt": null,
      "cancelledAt": null,
      "cancelledBy": null,
      "scheduledAt": "2026-12-20T05:00:00.000Z",
      "service": { "publicId": "22222222-2222-4222-8222-000000000001", "name": "AC Repair & Servicing", "category": { "name": "AC Repair" }, "listingTitle": "Split AC Gas & Servicing" },
      "provider": { "publicId": "58861407-d2ff-4077-b642-43de2086d71c", "displayName": "Ramesh Kumar" },
      "address": { "label": "HOME", "contactName": "Aarav Sen", "contactPhone": "+919876543210", "addressLine1": "12 MG Road", "city": "Kolkata", "state": "West Bengal", "postalCode": "700001", "countryCode": "IN", "latitude": 22.5726, "longitude": 88.3639, "formattedAddress": "..." },
      "pricing": { "pricingModel": "FIXED", "listedPrice": "499.00", "currency": "INR", "priceNote": "Listed price at booking time." },
      "customerNote": "AC is not cooling properly",
      "canCancel": true,
      "cancelDeadline": null,
      "createdAt": "2026-12-16T09:30:00.000Z",
      "updatedAt": "2026-12-16T09:30:00.000Z"
    },
    "created": true
  }
}
```
- **Errors:**
  - `400 VALIDATION_ERROR` / `BOOKING_TIME_TOO_SOON` / `BOOKING_TIME_TOO_FAR` / `ADDRESS_LOCATION_MISSING` / `CANNOT_BOOK_OWN_SERVICE`
  - `404 SERVICE_NOT_FOUND` / `PROVIDER_NOT_FOUND` / `ADDRESS_NOT_FOUND`
  - `409 PROVIDER_NOT_AVAILABLE` / `OUTSIDE_SERVICE_AREA` / `DUPLICATE_BOOKING_REQUEST` / `OPEN_BOOKING_LIMIT_REACHED` / `IDEMPOTENCY_KEY_CONFLICT`

---

### 7. Customer Booking List, Details & Cancellation
All require `Authorization: Bearer <appAccessToken>` and `CUSTOMER` role.
- `GET /api/customer/bookings`
  - Query: `group?` (`ongoing|completed|cancelled`, instead of `status`), `needsReview?` (`true`), `status?` (`REQUESTED|ACCEPTED|REJECTED|IN_PROGRESS|COMPLETED|CANCELLED|DISPUTED`), `scheduledFrom?` (ISO datetime with offset), `scheduledTo?`, `page` (`1..100000`), `pageSize` (`1..50`)
  - `200 { items, pagination }`
- `GET /api/customer/bookings/:bookingId`
  - `200 { booking }` (`404 BOOKING_NOT_FOUND` if not owned by caller)
- `POST /api/customer/bookings/:bookingId/cancel`
  - Body: `{ "reason"?: string (max 500) }`
  - `200 { booking, alreadyCancelled }`
  - Errors: `409 CANCELLATION_WINDOW_CLOSED` (after `cancelCutoffMinutes` on `ACCEPTED`), `409 INVALID_BOOKING_TRANSITION` (e.g. `REJECTED` or `COMPLETED`).
- `POST /api/customer/bookings/:bookingId/reschedule` (`{ "scheduledAt": ISO with offset }`) → `200 { booking }`, back to `REQUESTED`. Show when `canReschedule`. `409 SLOT_UNAVAILABLE`: ask for another time (also possible when booking).
- `POST /api/customer/bookings/:bookingId/review` (`{ "rating": 1..5, "comment"?: string (max 1000) }`) → `201 { booking }`. Show when `canReview` (detail only).
- `POST /api/customer/bookings/:bookingId/dispute` (`{ "reason": string (10..500) }`) → `200 { booking }` (`DISPUTED`). Show "Report a problem" when `canDispute` (detail only).
- `GET /api/providers/:providerPublicId/reviews` (`page`, `pageSize`) → `200 { items: [{ id, rating, comment, reviewerName, createdAt }], summary: { average, count }, pagination }`
- `GET /api/providers/:providerPublicId/available-times?date=YYYY-MM-DD` → `200 { date, dayOff, times: [ISO] }`. Show these as the time choices. Booking or moving outside the hours → `409 OUTSIDE_WORKING_HOURS`.
- `POST /api/customer/bookings/:bookingId/quote-decision` (`{ "quoteId": booking.quote.id, "decision": "ACCEPT" | "REJECT" }`) → `200 { booking }`. Show when `canDecideQuote` (detail only).
- `booking.payment`: `null`, or `{ method: "CASH", status: "PENDING" | "PAID", amount, paidAt }`.

---

## Section B: Provider APIs

All `/api/provider/*` endpoints require `Authorization: Bearer <appAccessToken>` and an `ACTIVE` `SERVICE_PROVIDER` role (`X-Active-Role: SERVICE_PROVIDER` if sent).

### 1. Provider Profile
- `GET /api/users/me/roles/SERVICE_PROVIDER` (Header: `X-Active-Role: SERVICE_PROVIDER` optional) → `200 { roleKey: "SERVICE_PROVIDER", status: "ACTIVE", profile: { headline, bio, experienceYears, verificationStatus, averageRating, ratingCount } }`.

### 2. Provider Service Catalog Lookup
- `GET /api/provider/service-catalog` (`q?`, `categoryId?`, `page`, `pageSize`) → `200 { items, pagination }` (lists only `ACTIVE` + published Admin catalog services).

### 3. Provider Service Listings
- `GET /api/provider/services` (`status?`: `DRAFT|PENDING_APPROVAL|PUBLISHED|REJECTED|PAUSED|ARCHIVED`, `page`, `pageSize`) → `200 { items, pagination }`
- `POST /api/provider/services` → `201 { listing }` (status starts as `PENDING_APPROVAL`; body: `servicePublicId`, `pricingModel`, `basePrice?`, `title?`, `description?`, `serviceType?` (`LOCAL|LEGAL`), `latitude?`, `longitude?`, `serviceRadiusKm?`)
- `GET /api/provider/services/:serviceId` → `200 { listing }`
- `PATCH /api/provider/services/:serviceId` → `200 { listing, resubmitted }`
- `POST /api/provider/services/:serviceId/status` (`{ "action": "PAUSE" | "RESUME" | "SUBMIT" | "ARCHIVE" }`) → `200 { listing }`

### 4. Provider Service Areas
- `GET /api/provider/service-areas` → `200 { items, limit: 20 }`
- `POST /api/provider/service-areas` (`{ label?, city?, postalCode?, latitude, longitude, radiusKm }`) → `201 { area }`
- `PATCH /api/provider/service-areas/:areaId` → `200 { area }`
- `DELETE /api/provider/service-areas/:areaId` → `200 { id, deleted: true }`

### 5. Provider Availability & Heartbeat
- `GET /api/provider/availability` (limit `30/min`) → `200 { availability: { isOnline, availabilityStatus, effectiveStatus, lastSeenAt, onlineTtlSeconds, heartbeatIntervalSeconds } }`
- `PATCH /api/provider/availability` (limit `10/min`; `{ isOnline?, availabilityStatus?: "AVAILABLE" | "BUSY" }`) → `200 { availability }`
- `POST /api/provider/availability/heartbeat` (limit `6/min`; empty body `{}`) → `200 { accepted, isOnline, availabilityStatus, effectiveStatus, lastSeenAt, onlineTtlSeconds, heartbeatIntervalSeconds }` (never turns an offline provider online).

### 6. Provider Bookings
- `GET /api/provider/bookings` (`status?`, `scheduledFrom?`, `scheduledTo?`, `page`, `pageSize`) → `200 { items, pagination }`
- `GET /api/provider/bookings/:bookingId` → `200 { booking }` (`404 BOOKING_NOT_FOUND` for another provider's booking)
- `POST /api/provider/bookings/:bookingId/accept` (`{ "scheduledAt": <the time shown> }`, recommended; `409 BOOKING_STATUS_CHANGED` when the customer moved it: reload) → `200 { booking }` (`REQUESTED` → `ACCEPTED`; `409 SLOT_UNAVAILABLE` when another accepted booking is within 60 minutes; reveals full customer address & phone)
- `POST /api/provider/bookings/:bookingId/reject` (`{ "reason"?: string (max 500) }`) → `200 { booking }` (`REQUESTED` → `REJECTED`)
- `POST /api/provider/bookings/:bookingId/start` (empty body `{}`) → `200 { booking }` (`ACCEPTED` → `IN_PROGRESS`)
- `POST /api/provider/bookings/:bookingId/progress` (`{ "note": string (1..500) }`) → `200 { booking }` (stays `IN_PROGRESS`)
- `POST /api/provider/bookings/:bookingId/complete` (`{ "finalAmount": number, "note"?: string (max 500) }`) → `200 { booking }` (`IN_PROGRESS` → `COMPLETED`; `finalAmount` > 0, or 0 / left out for `FREE`; else `400 INVALID_FINAL_AMOUNT`; only an admin can correct it later; paid in cash)
- `POST /api/provider/bookings/:bookingId/cancel` (`{ "reason": string (1..500) }`) → `200 { booking }` (`ACCEPTED` → `CANCELLED`)
- `POST /api/provider/bookings/:bookingId/cash-received` (empty body `{}`) → `200 { booking, alreadyReceived }`. Show "Cash received" when `canMarkCashReceived`.
- Provider bookings also have `commission`: `null`, or `{ percent, amount, netAmount }` once the cash is confirmed (the platform's share of the payment). Customers never see it.
- `POST /api/provider/bookings/:bookingId/quote` (`{ "amount": number, "details"?: string (max 500) }`) → `201 { booking }`. Show when `canSendQuote`. A `QUOTE` booking can be completed only after the customer accepted; a higher price needs a new quote.
- `GET /api/provider/working-hours`, `PUT /api/provider/working-hours` (`{ "days": [{ "weekday": 0..6 (0 = Sunday), "start": "09:00", "end": "18:00" }] }`, India time, replaces the whole week; `[]` = any time)
- `GET /api/provider/cash-summary` (`scheduledFrom?`, `scheduledTo?`) → `200 { currency, received: { bookings, amount }, pending: { bookings, amount } }`
- Show buttons from `canAccept`, `canReject`, `canStart`, `canUpdateProgress`, `canComplete`, `canCancel`.

### Photos (profile photo and provider ID)
The request body is the image file itself, not multipart and not JSON: `http.put(uri, headers: { 'Authorization': ..., 'Content-Type': 'image/jpeg' }, body: await file.readAsBytes())`. JPEG, PNG or WebP, at most 5 MB; make it smaller first (for example `image_picker` with `maxWidth: 2000, imageQuality: 85`). HEIC is refused.
- `PUT /api/users/me/avatar` → `200 { avatarUrl }`; `DELETE` removes it. Show `avatarUrl` as it is (`Image.network`, no token); it changes with every new photo. `404`: show the default picture.
- `GET /api/users/me/provider-documents` → `200 { documentTypes, items: [{ id, documentType, status: "PENDING" | "APPROVED" | "REJECTED", uploadedAt, reviewedAt }] }`. Works after the provider application, before approval (`403 PROVIDER_PROFILE_REQUIRED` without one).
- `PUT /api/users/me/provider-documents/:documentType` (`ID_FRONT`, `ID_BACK`, `SELFIE`, `CERTIFICATE`) → `200 { document }`. Uploading a type again replaces it and starts a new review. The app cannot open an uploaded document again; show its status.
- For Aadhaar, ask for a masked copy (only the last 4 digits visible).
- Errors: `400 INVALID_IMAGE`, `413 PAYLOAD_TOO_LARGE`, `502 STORAGE_FAILED` (try again), `503 UPLOADS_NOT_CONFIGURED`.
- Pushes: `PROVIDER_DOCUMENT_APPROVED`, `PROVIDER_DOCUMENT_REJECTED` (also in `GET /api/notifications`); `data.documentType`.

### Live Location (provider on the way)
- Provider: show "On my way" when `canShareLocation`. After the tap (and the phone's location permission) send `PUT /api/provider/bookings/:bookingId/location` (`{ "latitude": number, "longitude": number }`, at most 7 decimals) every `updateEverySeconds` (15). Stop on `409 LOCATION_NOT_ALLOWED`, after "Start work", or with `DELETE` on the same address when the provider switches sharing off. Show the provider clearly that sharing is on.
- Customer: when `canTrackProvider`, call `GET /api/customer/bookings/:bookingId/provider-location` every `refreshAfterSeconds` while the map is visible. `location: null`: not sharing. `isLive: false`: show "last seen" with `updatedAt`. `distanceKm` is a straight line, not the road distance. `eta`: `null`, or `{ minutes, arrivesAt, roadDistanceKm, calculatedAt }` by road without live traffic (recalculated every 2 minutes): show "Arriving in about N min".
- Push `BOOKING_ON_THE_WAY` to the customer when the provider starts sharing.

### Booking Chat (customers and providers)
The same three calls exist under `/api/customer/bookings/:bookingId` and `/api/provider/bookings/:bookingId`. Show the chat button when `canChat` or when messages exist; the badge is `unreadMessages` (both in the booking detail).
- `GET .../messages` (`afterId?` or `beforeId?`, `limit?` default 50, max 100) → `200 { items: [{ id, isMine, body, createdAt }], hasMore, canSend, unreadCount, otherLastReadAt }`, oldest first. `body: null` = the sender deleted their account.
  - Open the screen without a cursor; load older messages with `beforeId=<first id>`; poll with `afterId=<last id>` every 5 seconds while the screen is visible, and stop when it is not. While there are no messages yet, poll without a cursor.
  - Hide the text field when `canSend` is false. An own message with `createdAt <= otherLastReadAt` was read.
- `POST .../messages` (`{ "body": string (1..1000) }`) → `201 { message }`. `409 CHAT_CLOSED`: reload. After a timeout, poll before sending again: the message may have been saved.
- `POST .../messages/read` (`{ "messageId": <newest shown id> }`) → `200 { unreadCount }`. Call only when a new message from the other side is shown.
- Limits per user: 60 reads and 20 messages per minute (`429 RATE_LIMITED`, `retryAfterSeconds`).
- Push: `data.type == 'BOOKING_MESSAGE'` with `bookingId` and `recipient`, channel `bookings`; open the chat. It is not in `GET /api/notifications`.

### 7. Push Notifications (customers and providers)
- `POST /api/users/me/devices` (`{ "deviceToken": "<FCM token>", "deviceType": "ANDROID" | "IOS" | "WEB" }`) → `200 { device: { id, deviceType, lastSeenAt } }`. Call after login, on app start and in `FirebaseMessaging.instance.onTokenRefresh`.
- `DELETE /api/users/me/devices/:deviceId` → `200 { id, deleted: true }`. Call **before** logout.
- Create the Android notification channel **`bookings`** (high importance).
- On tap, open the booking from `data.bookingId` (a string): `data.recipient == 'PROVIDER'` → provider booking, `CUSTOMER` → customer booking. Types and texts are also in `GET /api/notifications`; see Notifications under Service Bookings in `API_DOCUMENTATION.md`.
- `BOOKING_REMINDER` (both sides): once, within the hour before an accepted booking starts.
- `BOOKING_UNANSWERED` (both sides): the provider did not answer before the booked time. The booking is then `CANCELLED` with `cancelledBy: "SYSTEM"`; offer the customer to book again. The server checks every 5 minutes.

---

## Section C: Authentication & Error Handling

- **Header:** `Authorization: Bearer <appAccessToken>` (JWT `aud: "pbs-app"`, 15m TTL). Admin tokens (`pbs-admin`) are rejected with `401 INVALID_TOKEN`.
- **Roles:** Every user receives `CUSTOMER` on registration. Providers must also hold an `ACTIVE` `SERVICE_PROVIDER` role (`verification_status = 'APPROVED'`).
- **Role Switching (`X-Active-Role`):** Optional header. If sent, it must match an active role the user holds (`403 ROLE_NOT_GRANTED` otherwise), and must match the endpoint's required role (`403 ACTIVE_ROLE_MISMATCH` otherwise).
- **`401` Codes:** `AUTH_REQUIRED`, `INVALID_TOKEN`, `TOKEN_EXPIRED`, `SESSION_REVOKED`, `ACCOUNT_INACTIVE`.
- **`403` Codes:** `ACCOUNT_SUSPENDED`, `ACCOUNT_PENDING`, `ROLE_REQUIRED`, `ROLE_NOT_GRANTED`, `ACTIVE_ROLE_MISMATCH`.

---

## Section D: Business Rules

- **Service & Provider Eligibility:** Catalog service must be `ACTIVE`, `isPublished = true`, and in an active `SERVICE` category. Provider must have `users.status = 'ACTIVE'`, `provider_profiles.verification_status = 'APPROVED'`, `SERVICE_PROVIDER` role, and a `PUBLISHED` + Admin-approved (`approvedAt != null`) listing.
- **Radius Expansion:** Omitting `radiusKm` auto-expands from initial radius (`30 km`) by step (`10 km`) up to max (`60 km`, ceiling `200 km`) until `minResultsBeforeExpand` providers are found. Passing `minDistanceKm` + `radiusKm` returns only the outer ring so Flutter can paginate/expand without duplicates.
- **Booking Scheduling:** `scheduledAt` must be ISO 8601 with timezone offset, between `minLeadMinutes` (`30` min) and `maxAdvanceDays` (`30` days) from server time. Max `10` open `REQUESTED` bookings per customer. Self-booking is forbidden (`400 CANNOT_BOOK_OWN_SERVICE`).
- **Pricing:** `FIXED` -> listing `basePrice`, `HOURLY` -> listing hourly rate, `FREE` -> `"0.00"`, `QUOTE` -> `null` (priceNote explains quote comes later).
- **Statuses & Cancellation:** `REQUESTED`, `ACCEPTED`, `REJECTED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`, `DISPUTED`. Customers can cancel `REQUESTED` anytime, and `ACCEPTED` up to `cancelCutoffMinutes` (`60` min) before `scheduledAt`. Providers can cancel `ACCEPTED` until they start the work.
- **Idempotency:** Sending the same `idempotencyKey` (`8..64` chars) with the same booking parameters replays the existing booking (`200`, `created: false`); reusing it with different parameters returns `409 IDEMPOTENCY_KEY_CONFLICT`.
- **Address Privacy:** Before `ACCEPTED`, providers receive only `customer.name` (first name only) and `area` (`locality`, `city`, `district`, `state`, `postalCode`, `countryCode`) with `address: null`. Full `address`, `latitude`, `longitude`, and `customer.phone` are returned only once `ACCEPTED`. In the same way the customer gets `provider.phone` only once `ACCEPTED` (`null` before, and after a cancellation).

---

## Section E: Flutter Integration Reference

### Customer Flow
1. `GET /api/services/categories` — load active `SERVICE` categories
2. `GET /api/services?categoryId=...` — load published catalog services
3. `GET /api/services/:publicId` — open service details
4. `GET /api/services/:publicId/providers?addressId=...` (or `lat=...&lng=...`) — search providers (use `minDistanceKm` + `radiusKm` to expand ring)
5. User picks a `provider.publicId` from discovery results
6. `GET /api/customer/addresses` (and `POST /api/customer/addresses` if needed) — select saved address with coordinates
7. `POST /api/services/:publicId/bookings` (include `idempotencyKey`) — create booking (`201` / `200`)
8. `GET /api/customer/bookings/:bookingId` — view booking details & `canCancel`
9. `GET /api/customer/bookings` — view booking history
10. `POST /api/customer/bookings/:bookingId/cancel` — cancel when `canCancel === true`

### Provider Flow
1. `GET /api/users/me/roles/SERVICE_PROVIDER` (and `GET /api/provider/availability`) — load provider profile & online state
2. `GET /api/provider/bookings?status=REQUESTED` — load incoming booking requests
3. `GET /api/provider/bookings/:bookingId` — open booking details (sees `area` + first name only while `REQUESTED`)
4. `POST /api/provider/bookings/:bookingId/accept` or `POST /api/provider/bookings/:bookingId/reject`
5. `GET /api/provider/bookings/:bookingId` — refresh booking status (full `address` & `customer.phone` unlocked after `ACCEPTED`)

