# Service Provider Coverage API: integration contract (Phase 6.9; Admin read APIs Phase 6.11)

How a service provider tells the platform where they work, how the Admin controls the limits, and how customer discovery uses it.

Readers: Flutter developers (provider app screens) and Admin Panel developers (settings page, provider approval).

Base URL: the app's `API_BASE_URL`, which already ends in `/api` (for example `http://10.0.2.2:5000/api`). The paths below are written in full (`/api/...`). When you build the URL from `API_BASE_URL`, drop the leading `/api`.

Every response uses the app-wide envelope: `{ "success": true, "message": "...", "data": { ... } }`, and on errors `{ "success": false, "message": "...", "code": "...", "details": ... }`.

---

## 1. The three parts of coverage

| Part | Level | Stored in | What it is |
| --- | --- | --- | --- |
| Base Location | Provider | `provider_profiles.base_*` | One GPS pin plus descriptive locality, city, district, state, postal code, country code |
| Coverage radius | Service (listing) | `service_listings.service_radius_km` and `provider_requested_services.coverage_radius_km` | How far from the centre the provider travels for this service |
| Additional Service Areas | Service (listing) | `service_areas` rows with `service_catalog_id` = the listing's service | Extra circles (centre + radius) where the provider also works for this service |

The legacy **provider-wide** service areas (`/api/provider/service-areas`, `service_catalog_id` NULL) still exist and still count for every service of the provider.

**Area types are labels only.** `LOCALITY`, `PIN_CODE` and `CITY` describe a circle in words for the provider and the Admin. The platform has no locality or PIN-code boundaries: an area always covers exactly the circle (centre + `radiusKm`). Show it as a circle on the map.

---

## 2. How discovery uses coverage

A customer at point C sees a listing when:

**Customer Discovery Radius** AND ( **effective listing circle covers C** OR **an applicable area circle covers C** )

- **Effective centre:** the listing's own latitude/longitude when both are set (and not 0,0); otherwise the provider's Base Location; otherwise none.
- **Effective listing circle:** effective centre + the listing coverage radius.
- **Applicable areas:** the provider's Additional Service Areas for this service, plus the provider-wide areas. They apply also when the listing has its own coordinates.
- **Distance shown to the customer** (`distanceKm`, rounded, never exact coordinates): measured from the effective centre. Only a listing with no effective centre shows the distance to the nearest area centre that covers the customer. This distance must be within the Customer Discovery Radius.
- **No effective centre and no covering area:** the listing is not shown.
- Each listing (and so each provider, because a provider has one listing per service) appears at most once. Sorting, pagination, availability, privacy, eligibility and rate limits are unchanged.

Practical consequence for the provider app: **a provider without a Base Location and without listing coordinates is found only inside their Additional Service Areas.** Ask for the Base Location during onboarding.

Bookings check coverage with the same rule (`OUTSIDE_SERVICE_AREA` when the address is not covered).

---

## 3. Admin settings (limits)

Stored as `platform_settings` row `provider_coverage`, separate from the customer Discovery settings.

| Setting | Default | Range | Effect |
| --- | --- | --- | --- |
| `defaultRadiusKm` | 10 | > 0, ≤ 200, 2 decimals; ≤ `maxRadiusKm` | Radius of a new listing when the provider chose none |
| `maxRadiusKm` | 50 | > 0, ≤ 200, 2 decimals | Largest radius a provider may save (listing radius and area radius) |
| `maxAreasPerListing` | 5 | 0–20 | Additional Service Areas per listing (0 = none) |
| `allowProviderCoverageUpdatesAfterApproval` | true | boolean | false: approved providers cannot change Base Location, radius or areas |

- **Lowering the maximum never changes saved data.** It only blocks new saves above the limit and makes approval refuse a saved radius above it (section 6).
- Changes reach provider APIs within 60 seconds (immediately on the API instance that saved them). Approval decisions always use the current value.

---

## 4. Provider endpoints

Auth: `Authorization: Bearer <app accessToken>` of an account whose `SERVICE_PROVIDER` role is ACTIVE (approved). Otherwise `403 ROLE_REQUIRED` (or `403 PROVIDER_PROFILE_REQUIRED`). `X-Active-Role`, when sent, must be `SERVICE_PROVIDER`.

| Method | Path | Body | Success |
| --- | --- | --- | --- |
| `GET` | `/api/provider/coverage` | – | `200` overview |
| `GET` | `/api/provider/coverage/base-location` | – | `200 { baseLocation, updatesAllowed }` |
| `PUT` | `/api/provider/coverage/base-location` | Base Location | `200 { baseLocation }` |
| `GET` | `/api/provider/services/{serviceId}/coverage` | – | `200` listing coverage |
| `PATCH` | `/api/provider/services/{serviceId}/coverage` | `{ "coverageRadiusKm": 15 }` | `200` listing coverage |
| `GET` | `/api/provider/services/{serviceId}/service-areas` | – | `200 { items, limit, maxRadiusKm }` |
| `POST` | `/api/provider/services/{serviceId}/service-areas` | Area | `201 { area }` |
| `PATCH` | `/api/provider/services/{serviceId}/service-areas/{areaId}` | Changed area fields | `200 { area }` |
| `DELETE` | `/api/provider/services/{serviceId}/service-areas/{areaId}` | – | `200 { id, deleted: true }` |

`{serviceId}` is the listing `id` from `GET /api/provider/services`. Another provider's listing or area answers `404` (`LISTING_NOT_FOUND`, `SERVICE_AREA_NOT_FOUND`), exactly like an unknown id.

**Every change** (`PUT`, `PATCH`, `POST`, `DELETE`) answers `403 COVERAGE_UPDATES_DISABLED` while the Admin has turned post-approval updates off. Reads still work; use `updatesAllowed` / `settings.updatesAllowed` to disable the edit buttons. No change ever alters the provider's or the listing's approval status.

### 4.1 Base Location

```json
PUT /api/provider/coverage/base-location
{
  "latitude": 22.5726,
  "longitude": 88.3639,
  "locality": "Salt Lake Sector V",
  "city": "Kolkata",
  "district": "North 24 Parganas",
  "state": "West Bengal",
  "postalCode": "700091",
  "countryCode": "IN"
}
```

- `latitude` (−90…90) and `longitude` (−180…180) are required together, JSON numbers, at most 7 decimals. `(0, 0)` is rejected.
- `locality` ≤ 150, `city` / `district` / `state` ≤ 100 characters; `postalCode` 2–12 letters, digits, spaces or hyphens; `countryCode` 2 letters (stored upper-case).
- `PUT` replaces the whole Base Location: a text field left out becomes empty.

Response `baseLocation`: `{ latitude, longitude, locality, city, district, state, postalCode, countryCode, isSet, updatedAt }`.

### 4.2 Listing coverage radius

`PATCH /api/provider/services/12/coverage` with `{ "coverageRadiusKm": 15 }`:

- > 0, at most 2 decimals, and ≤ the current `maxRadiusKm`; above it → `400 COVERAGE_RADIUS_ABOVE_MAXIMUM` (never capped).
- Saved on the listing and on the requested service. The listing keeps its status (no new review).
- An ARCHIVED listing → `409 LISTING_ARCHIVED`.

Listing coverage response:

```json
{
  "listing": { "id": 12, "title": "AC servicing", "status": "PUBLISHED", "service": { "publicId": "…", "name": "AC Repair" } },
  "coverageRadiusKm": 15,
  "radiusAboveCurrentMaximum": false,
  "listingLocation": { "latitude": null, "longitude": null, "isSet": false },
  "effectiveCentre": "BASE_LOCATION",
  "additionalServiceAreas": [ { "id": 101, "areaType": "PIN_CODE", "label": "Salt Lake", "city": null, "postalCode": "700091", "latitude": 22.58, "longitude": 88.42, "radiusKm": 3, "shape": "CIRCLE", "createdAt": "…", "updatedAt": "…" } ],
  "limits": { "maxAreasPerListing": 5, "areasUsed": 1, "maxRadiusKm": 50 }
}
```

- `effectiveCentre`: `LISTING`, `BASE_LOCATION`, or `null` (no centre: the listing is found only inside its areas).
- `radiusAboveCurrentMaximum: true`: the radius was saved before the Admin lowered the maximum. It is kept as it is; the provider can only change it to a value within the new maximum.

The overview (`GET /api/provider/coverage`) returns `{ baseLocation, services: [{ listingId, title, status, service, coverageRadiusKm, radiusAboveCurrentMaximum, effectiveCentre, additionalServiceAreas (count) }], providerWideServiceAreas (count), settings: { defaultRadiusKm, maxRadiusKm, maxAreasPerListing, updatesAllowed } }`.

### 4.3 Additional Service Areas

```json
POST /api/provider/services/12/service-areas
{ "areaType": "PIN_CODE", "postalCode": "700091", "label": "Salt Lake", "latitude": 22.58, "longitude": 88.42, "radiusKm": 3 }
```

| `areaType` | Required descriptive field |
| --- | --- |
| `LOCALITY` | `label` (≤ 120) |
| `PIN_CODE` | `postalCode` |
| `CITY` | `city` (≤ 100) |

- Coordinates: as for the Base Location. `radiusKm` > 0, at most 2 decimals, ≤ `maxRadiusKm`.
- At most `maxAreasPerListing` areas per listing → `409 SERVICE_AREA_LIMIT` with `details: { maxAreasPerListing, areasUsed }`. Parallel requests cannot exceed the limit (the count runs under a row lock).
- The same centre and radius twice on one listing → `409 SERVICE_AREA_DUPLICATE`.
- `PATCH` changes only the fields sent; the result must still carry the field its `areaType` needs. A radius kept from before a lowered maximum stays; a newly sent radius must be within the maximum.
- These endpoints never show or change provider-wide areas.

---

## 5. Provider application ("Become Service Provider" form)

`POST /api/users/me/role-requests` with `roleKey: "SERVICE_PROVIDER"` accepts these extra optional `profile` fields:

```json
{
  "baseLatitude": 22.5726,
  "baseLongitude": 88.3639,
  "baseLocality": "Salt Lake Sector V",
  "baseCity": "Kolkata",
  "baseDistrict": "North 24 Parganas",
  "baseState": "West Bengal",
  "basePostalCode": "700091",
  "baseCountryCode": "IN",
  "servicePublicIds": ["3f2b6c1e-8a4d-4b7e-9c1a-2d5e6f708192"],
  "serviceCoverage": [{ "servicePublicId": "3f2b6c1e-8a4d-4b7e-9c1a-2d5e6f708192", "coverageRadiusKm": 12.5 }]
}
```

- `baseLatitude` and `baseLongitude` together, not `(0, 0)`.
- Each `serviceCoverage` entry must name one of the selected `servicePublicIds`, at most once; radius ≤ the current maximum (`400 COVERAGE_RADIUS_ABOVE_MAXIMUM`).
- A selected service without an entry gets the Admin `defaultRadiusKm` when its listing is created.
- `GET /api/users/me/roles/SERVICE_PROVIDER` returns the saved values, including `serviceCoverage`.

---

## 6. Admin endpoints

Auth: `Authorization: Bearer <admin accessToken>`.

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/admin/settings/provider-coverage` | `services.approve` | Settings, defaults, limits, rules, `version`, last editor, `canEdit` |
| `PUT` | `/api/admin/settings/provider-coverage` | Super Admin | Save all four settings |
| `PATCH` | `/api/admin/provider-coverage/{userPublicId}/services/{servicePublicId}` | `roles.review` | Correct a provider's saved radius for one service |
| `GET` | `/api/admin/providers/{userPublicId}/coverage` | `roles.review` | One provider's complete coverage, read-only (Phase 6.11, §6.4) |
| `GET` | `/api/admin/service-listings?providerPublicId={userPublicId}` | `services.approve` | The existing listings list, filtered to one provider (Phase 6.11, §6.5) |

The Admin never calls the provider endpoints of §4: they need the provider's own token.

### 6.1 Save the settings

```json
PUT /api/admin/settings/provider-coverage
{ "defaultRadiusKm": 10, "maxRadiusKm": 50, "maxAreasPerListing": 5, "allowProviderCoverageUpdatesAfterApproval": true, "expectedVersion": "<version from the GET>" }
```

- `defaultRadiusKm` > `maxRadiusKm` → `400 VALIDATION_ERROR` (field `defaultRadiusKm`).
- A save based on an older GET → `409 SETTINGS_CHANGED`; reload and save again.
- Audited as `PROVIDER_COVERAGE_SETTINGS_UPDATED` with before/after values. Saving the same values changes nothing.

### 6.2 Approval and the maximum radius

Provider approval or re-approval (`POST /api/admin/role-requests/{userPublicId}/SERVICE_PROVIDER/decision`, `APPROVE`) and listing approval (`POST /api/admin/service-listings/{id}/decision`, `APPROVE`) first check every saved radius against the **current** maximum:

```json
{
  "success": false,
  "message": "Approval refused: a saved coverage radius is above the current maximum of 30 km. Correct the radius first (PATCH /api/admin/provider-coverage/{userPublicId}/services/{servicePublicId}); it is never reduced automatically.",
  "code": "COVERAGE_RADIUS_ABOVE_MAXIMUM",
  "details": {
    "maxRadiusKm": 30,
    "services": [ { "servicePublicId": "…", "serviceName": "AC Repair", "savedRadiusKm": 40, "source": "REQUESTED_SERVICE", "maxRadiusKm": 30 } ]
  }
}
```

- HTTP `409`. Nothing is changed: no status change, no role, no listing, and the radius is never capped or overwritten.
- `source`: `REQUESTED_SERVICE` (radius chosen in the application) or `SERVICE_LISTING` (radius of a listing that is not ARCHIVED).
- The Admin corrects the radius, then approves again:

```json
PATCH /api/admin/provider-coverage/{userPublicId}/services/{servicePublicId}
{ "coverageRadiusKm": 25, "note": "Agreed with the provider by phone" }
```

The new radius must be within the current maximum (`400 COVERAGE_RADIUS_ABOVE_MAXIMUM`). It updates the requested-service radius and the listing radius (whichever exist) and never changes a status. Audited as `PROVIDER_COVERAGE_RADIUS_CORRECTED`. `404`: `PROVIDER_NOT_FOUND`, `SERVICE_NOT_FOUND`, or `COVERAGE_SERVICE_NOT_FOUND` (the provider has not requested or listed this service).

### 6.3 Listings created by approval

For each requested service without a listing, approval creates a `PENDING_APPROVAL` listing with the provider's chosen radius, otherwise `defaultRadiusKm`. Existing listings are never changed, so repeated approvals and reconciliation never overwrite a saved radius.

### 6.4 Provider coverage overview (Phase 6.11, read-only)

`GET /api/admin/providers/{userPublicId}/coverage?page=1&pageSize=20`

- **Permission:** `roles.review`. These are the admins who review providers: they already see the Base Location in the role-request detail, and they correct radii (§6.2). Admins with only `services.approve` get `403 PERMISSION_DENIED`.
- **Read-only:** nothing is written. A saved radius above the current maximum is reported (`ABOVE_MAXIMUM`), never capped.
- **Path:** `userPublicId` is the provider's user public id (UUID). Anything else is `400 VALIDATION_ERROR`.
- **Query:** `page` (default 1) and `pageSize` (1–100, default 20) page the listings, ordered by creation. Unknown parameters are `400`.
- **Not found:** an unknown id, a user without a provider profile, or a deleted account is `404 PROVIDER_NOT_FOUND`.
- **Response sections:**

| Field | Content |
| --- | --- |
| `provider` | `userPublicId`, `fullName`, `displayName`, `accountStatus`, `verificationStatus`. No email, phone or contact phone. |
| `baseLocation` | `isSet`, `latitude`, `longitude`, `locality`, `city`, `district`, `state`, `postalCode`, `countryCode`, `updatedAt`. No formatted address: the backend stores the parts only. |
| `settings` | The 4 settings in force (read fresh). `source` is `stored` or `default`. `storedValueInvalid: true` means a saved value exists but is invalid, so the defaults apply. |
| `listings[]` | `listingId`, `title`, `status` (approval is part of the status), `approvedAt`, `service { publicId, name }`, `categoryName`, `coverageRadiusKm`, `maxRadiusKm`, `radiusStatus`, `listingLocation { latitude, longitude, isSet }`, `effectiveCentre`, `additionalServiceAreas { maxPerListing, count, remaining, items[] }`. |
| `pagination` | `page`, `pageSize`, `total` (the provider's listings). |
| `requestedServices[]` | The radius chosen per service in the application: `coverageRadiusKm` (null means the default applies), `effectiveRadiusKm`, `radiusStatus`. |
| `providerWideServiceAreas` | `source: "LEGACY_PROVIDER_WIDE"`. These are legacy areas without a service (`/api/provider/service-areas`). They are **not** Additional Service Areas, belong to no listing, and are never counted against `maxAreasPerListing`. |

- **`radiusStatus`:**
  - `WITHIN_MAXIMUM` or `ABOVE_MAXIMUM`, compared with the current maximum.
  - `USES_DEFAULT` only applies to a requested service without a saved radius. A listing always stores its radius.
- **`effectiveCentre`:** the same rule discovery uses.
  - `LISTING_LOCATION`: the listing's own valid pin.
  - `PROVIDER_BASE_LOCATION`: no valid listing pin, so the Base Location is used.
  - `NO_COVERAGE_CENTRE`: neither exists, so customers find the listing only inside an Additional Service Area.
  - `(0, 0)` is never a valid pin.
- **Additional Service Areas:** a listing's areas are the provider's `service_areas` rows for the listing's service. Each area has:
  - `id` and `listingId`;
  - `areaType` and `descriptiveValue` (LOCALITY: `label`; PIN_CODE: `postalCode`; CITY: `city`). These are labels only, never boundaries.
  - `centre`, `radiusKm`, `radiusStatus`, `shape: "CIRCLE"`, `createdAt` and `updatedAt`.
  - `remaining` is never negative. It is 0 when a lowered limit is already exceeded.
- **Ids:** listings and areas have no separate public id. `listingId` and area `id` are the ids that the existing listing and area APIs already use. No user, profile or catalog database id is returned.
- **Queries:** 5 queries whatever the number of listings (no N+1). Every query is scoped to this provider.

Example (synthetic data):

```json
{
  "success": true,
  "message": "Provider coverage",
  "data": {
    "provider": { "userPublicId": "11111111-1111-4111-8111-000000000050", "fullName": "Demo Provider", "displayName": "Demo AC Works", "accountStatus": "ACTIVE", "verificationStatus": "APPROVED" },
    "baseLocation": { "isSet": true, "latitude": 22.5726, "longitude": 88.3639, "locality": "Salt Lake", "city": "Kolkata", "district": "North 24 Parganas", "state": "West Bengal", "postalCode": "700091", "countryCode": "IN", "updatedAt": "2026-12-16T08:00:00.000Z" },
    "settings": { "defaultRadiusKm": 10, "maxRadiusKm": 50, "maxAreasPerListing": 5, "allowProviderCoverageUpdatesAfterApproval": true, "source": "default", "storedValueInvalid": false },
    "listings": [
      {
        "listingId": 12,
        "title": "AC Repair by Demo Provider",
        "status": "PENDING_APPROVAL",
        "approvedAt": null,
        "service": { "publicId": "22222222-2222-4222-8222-000000000007", "name": "AC Repair" },
        "categoryName": "Home Appliances",
        "coverageRadiusKm": 60,
        "maxRadiusKm": 50,
        "radiusStatus": "ABOVE_MAXIMUM",
        "listingLocation": { "latitude": 22.58, "longitude": 88.4, "isSet": true },
        "effectiveCentre": "LISTING_LOCATION",
        "additionalServiceAreas": {
          "maxPerListing": 5,
          "count": 1,
          "remaining": 4,
          "items": [
            { "id": 101, "listingId": 12, "areaType": "LOCALITY", "descriptiveValue": "Salt Lake Sector V", "label": "Salt Lake Sector V", "city": null, "postalCode": null, "centre": { "latitude": 22.59, "longitude": 88.41 }, "radiusKm": 5, "radiusStatus": "WITHIN_MAXIMUM", "shape": "CIRCLE", "createdAt": "2026-12-16T09:00:00.000Z", "updatedAt": "2026-12-16T09:30:00.000Z" }
          ]
        },
        "createdAt": "2026-12-12T10:00:00.000Z",
        "updatedAt": "2026-12-12T12:00:00.000Z"
      }
    ],
    "pagination": { "page": 1, "pageSize": 20, "total": 1 },
    "requestedServices": [
      { "service": { "publicId": "22222222-2222-4222-8222-000000000007", "name": "AC Repair" }, "coverageRadiusKm": 60, "effectiveRadiusKm": 60, "radiusStatus": "ABOVE_MAXIMUM" }
    ],
    "providerWideServiceAreas": { "source": "LEGACY_PROVIDER_WIDE", "count": 0, "items": [] }
  }
}
```

### 6.5 Listings of one provider (Phase 6.11)

The existing list `GET /api/admin/service-listings` (`services.approve`) accepts an optional `providerPublicId`, which is the provider's user public id:

```
GET /api/admin/service-listings?providerPublicId=11111111-1111-4111-8111-000000000050&status=PUBLISHED&sort=createdAt_asc&page=1&pageSize=20
```

- It combines (AND) with `q`, `categoryId`, `servicePublicId`, `status`, `sort` and pagination, so another provider's listing never matches.
- Without it, the list is exactly as before. `counts` (`total`, `pendingApproval`) stay platform-wide, as they feed the sidebar badges.
- An invalid id is `400 VALIDATION_ERROR` with `details: [{ "field": "providerPublicId", "message": "Invalid provider ID" }]`. An unknown id returns an empty list.

---

## 7. Error codes

| Code | HTTP | When |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | Invalid body or parameters (`details` lists the fields) |
| `COVERAGE_RADIUS_ABOVE_MAXIMUM` | 400 | A radius above the current Admin maximum was sent |
| `COVERAGE_RADIUS_ABOVE_MAXIMUM` | 409 | Approval refused: a saved radius is above the current maximum |
| `ROLE_REQUIRED`, `PROVIDER_PROFILE_REQUIRED` | 403 | Not an active, approved service provider |
| `COVERAGE_UPDATES_DISABLED` | 403 | The Admin turned off coverage changes for approved providers |
| `PERMISSION_DENIED`, `SUPER_ADMIN_REQUIRED` | 403 | Admin without the needed permission |
| `LISTING_NOT_FOUND`, `SERVICE_AREA_NOT_FOUND` | 404 | Unknown, or belongs to another provider / listing |
| `PROVIDER_NOT_FOUND`, `SERVICE_NOT_FOUND`, `COVERAGE_SERVICE_NOT_FOUND` | 404 | Admin radius correction |
| `PROVIDER_NOT_FOUND` | 404 | Admin coverage overview: unknown provider, a user without a provider profile, or a deleted account |
| `SERVICE_AREA_LIMIT` | 409 | `maxAreasPerListing` reached |
| `SERVICE_AREA_DUPLICATE` | 409 | Same centre and radius already saved for this listing |
| `LISTING_ARCHIVED` | 409 | Radius change on an ARCHIVED listing |
| `SETTINGS_CHANGED` | 409 | Stale `expectedVersion` on the settings save |
