# Customer Addresses API: Flutter integration contract (Phase 6.7)

How the Flutter app saves, lists, edits and deletes a customer's addresses, and how it uses a saved address to search for service providers.

Base URL: the app's `API_BASE_URL`, which already ends in `/api` (for example `http://10.0.2.2:5000/api`). The paths below are written in full (`/api/...`). When you build the URL from `API_BASE_URL`, drop the leading `/api`.

---

## 1. Headers

| Header | Value | When |
| --- | --- | --- |
| `Authorization` | `Bearer <accessToken>` | Every request in this document |
| `Content-Type` | `application/json` | Requests with a body (`POST`, `PATCH` with fields) |
| `Accept-Language` | `en`, `bn` or `hi` | Optional. The app's ApiClient already sends it; these endpoints ignore it (messages are in English) |
| `X-Active-Role` | Leave it out, or send `CUSTOMER` | Sending another role (such as `SERVICE_PROVIDER`) returns `403 ACTIVE_ROLE_MISMATCH` |

- The access token is the one from `POST /api/auth/login`, `/api/auth/register` or `/api/auth/google`. Every account has the `CUSTOMER` role.
- On `401 TOKEN_EXPIRED`, refresh the token and retry, as for every other signed-in call.

---

## 2. Endpoints

| Method | Path | Body | Success |
| --- | --- | --- | --- |
| `GET` | `/api/customer/addresses` | – | `200` `{ items, defaultAddressId, limit }` |
| `POST` | `/api/customer/addresses` | Address fields | `201` `{ address }` |
| `GET` | `/api/customer/addresses/{id}` | – | `200` `{ address }` |
| `PATCH` | `/api/customer/addresses/{id}` | Only the fields that change | `200` `{ address }` |
| `PATCH` | `/api/customer/addresses/{id}/default` | none (or `{}`) | `200` `{ address }` with `isDefault: true` |
| `DELETE` | `/api/customer/addresses/{id}` | – | `200` `{ id, deleted: true, defaultAddressId }` |

`{id}` is the integer `id` from the address object.

Every response uses the app-wide envelope: `{ "success": true, "message": "...", "data": { ... } }`, and on errors `{ "success": false, "message": "...", "code": "...", "details": [ ... ] }`.

---

## 3. Address fields

### Sent by the app (create / update)

| Field | Type | Required on create | Rules |
| --- | --- | --- | --- |
| `label` | string | no (default `OTHER`) | `HOME`, `WORK` or `OTHER` (case-insensitive) |
| `recipientName` | string or null | no | Up to 150 characters |
| `phone` | string or null | no | Indian mobile number, such as `9876543210` or `+919876543210`. Returned as `+919876543210`. |
| `addressLine1` | string | **yes** | House / flat / building number **and** street / road. 1–255 characters; cannot be blank. |
| `addressLine2` | string or null | no | Area / locality. Up to 255 characters. |
| `landmark` | string or null | no | Up to 150 characters |
| `city` | string | **yes** | 1–100 characters; cannot be blank |
| `district` | string or null | no | Up to 100 characters |
| `state` | string | **yes** | 1–100 characters; cannot be blank |
| `postalCode` | string or null | no | For `countryCode` `IN`: a 6-digit PIN code that doesn't start with 0. Other countries: 2–12 letters, digits, spaces or hyphens. |
| `countryCode` | string | no (default `IN`) | 2 letters |
| `latitude` | number or null | no | −90 to 90, at most 7 decimals |
| `longitude` | number or null | no | −180 to 180, at most 7 decimals |
| `isDefault` | boolean | no | **Create only.** `true` makes this the default. |

Rules:
- Text fields are trimmed. On optional fields, `""` and `null` both clear the value.
- `latitude` and `longitude` always go **together**: both numbers, or both `null` (on `PATCH`, `null` removes the location). Send them as JSON **numbers**, not strings. `0, 0` is rejected.
- Never send `userId`, `customerId`, `id`, `formattedAddress` or `hasLocation`. Unknown fields are rejected with `400`. The owner always comes from the access token.
- `PATCH /api/customer/addresses/{id}` doesn't accept `isDefault`. Use the `/default` endpoint instead.

### Returned by the server (`address` object)

```json
{
  "id": 12,
  "label": "HOME",
  "recipientName": "Ramesh Das",
  "phone": "+919876543210",
  "addressLine1": "12, MG Road",
  "addressLine2": "Salt Lake Sector V",
  "landmark": "City Centre",
  "city": "Kolkata",
  "district": "North 24 Parganas",
  "state": "West Bengal",
  "postalCode": "700091",
  "countryCode": "IN",
  "latitude": 22.5726,
  "longitude": 88.3639,
  "hasLocation": true,
  "formattedAddress": "12, MG Road, Salt Lake Sector V, Near City Centre, Kolkata, North 24 Parganas, West Bengal 700091",
  "isDefault": true,
  "createdAt": "2026-12-16T10:00:00.000Z",
  "updatedAt": "2026-12-16T10:00:00.000Z"
}
```

- `hasLocation` is `false` when the address has no coordinates. Such an address can't be used for provider search, so ask the user to set the location on the map first.
- The server builds `formattedAddress` from the fields above. It is read-only and isn't stored separately. Show it in address lists.

---

## 4. Getting the location (GPS, map pin, search)

The server stores the coordinates the app sends. It doesn't look up addresses from coordinates (no reverse geocoding) and doesn't geocode text. Whatever the source, send the same fields:

| Source in the app | What to send |
| --- | --- |
| **Current GPS location** | `latitude` and `longitude` from the device location. Fill the text fields from the app's reverse-geocoding result if it has one; otherwise let the user type them. |
| **Map pin** | The pin's `latitude` and `longitude`, plus the text fields the user confirms. |
| **Address search** | The selected result's coordinates. Split its text into `addressLine1` (house + street), `addressLine2` (area), `city`, `district`, `state` and `postalCode`. The full one-line search text isn't stored. |
| **Saved address** | Nothing new: use its `id` (see section 7). |

Round coordinates to at most 7 decimals before sending (for example `double.parse(lat.toStringAsFixed(7))`).

---

## 5. Request and response examples

### Create an address (from GPS or a map pin)
`POST /api/customer/addresses`
```json
{
  "label": "HOME",
  "recipientName": "Ramesh Das",
  "phone": "9876543210",
  "addressLine1": "12, MG Road",
  "addressLine2": "Salt Lake Sector V",
  "landmark": "City Centre",
  "city": "Kolkata",
  "district": "North 24 Parganas",
  "state": "West Bengal",
  "postalCode": "700091",
  "latitude": 22.5726,
  "longitude": 88.3639,
  "isDefault": true
}
```
`201 Created`
```json
{ "success": true, "message": "Address saved", "data": { "address": { "id": 12, "label": "HOME", "...": "...", "isDefault": true } } }
```

### List addresses
`GET /api/customer/addresses`
```json
{
  "success": true,
  "message": "Your saved addresses",
  "data": {
    "items": [ { "id": 12, "isDefault": true, "...": "..." }, { "id": 15, "isDefault": false, "...": "..." } ],
    "defaultAddressId": 12,
    "limit": 20
  }
}
```
The default address comes first, then the newest. A customer with no addresses gets `items: []` and `defaultAddressId: null`.

### Update (partial)
`PATCH /api/customer/addresses/15`
```json
{ "landmark": "Opposite City Centre", "latitude": 22.5731, "longitude": 88.3642 }
```
Fields you don't send keep their values. To remove the location, send `{ "latitude": null, "longitude": null }`.

### Set the default
`PATCH /api/customer/addresses/15/default` (no body) → `200 { "data": { "address": { "id": 15, "isDefault": true, ... } } }`

### Delete
`DELETE /api/customer/addresses/12` → `200`
```json
{ "success": true, "message": "Address deleted", "data": { "id": 12, "deleted": true, "defaultAddressId": 15 } }
```

### Error examples
Validation (`400`):
```json
{
  "success": false,
  "message": "Validation failed",
  "code": "VALIDATION_ERROR",
  "details": [ { "field": "longitude", "message": "latitude and longitude must be sent together" } ]
}
```
Unknown id, or another customer's address (`404`):
```json
{ "success": false, "message": "Saved address not found", "code": "ADDRESS_NOT_FOUND" }
```

| HTTP | `code` | When | What the app should do |
| --- | --- | --- | --- |
| 400 | `VALIDATION_ERROR` | A field is invalid. `details[].field` names the field. | Show the message next to that field |
| 401 | `AUTH_REQUIRED`, `INVALID_TOKEN`, `TOKEN_EXPIRED`, `SESSION_REVOKED` | Not signed in, or the session ended | Refresh, or send the user to login |
| 403 | `ROLE_REQUIRED`, `ACTIVE_ROLE_MISMATCH` | No CUSTOMER role, or `X-Active-Role` is another role | Don't send `X-Active-Role` on these calls |
| 404 | `ADDRESS_NOT_FOUND` | Unknown id, or not this customer's | Reload the list |
| 409 | `ADDRESS_LIMIT` | Already 20 addresses | Ask the user to delete one |
| 429 | `RATE_LIMITED` | General limit (100 requests / 15 minutes) | Wait `retryAfterSeconds` |

---

## 6. Default address rules

- A customer with at least one address always has **exactly one** default.
- The first address is always the default, even if `isDefault` is `false`.
- `isDefault: true` on create, or `PATCH /{id}/default`, makes that address the default and clears the previous one in the same step.
- Deleting the default makes the **most recently added** remaining address the default. Its id is returned as `defaultAddressId`, which is `null` when no address is left.
- After any change, refresh the list, or update the local copy from the response.

---

## 7. Using a saved address for provider search

Existing endpoint: `GET /api/services/{servicePublicId}/providers`

Send **either** `addressId` **or** `lat` + `lng`, never both (that returns `400`):

```
GET /api/services/{servicePublicId}/providers?addressId=12
GET /api/services/{servicePublicId}/providers?addressId=12&radiusKm=50&minDistanceKm=40&sort=PRICE_LOW_TO_HIGH&page=1&pageSize=20
GET /api/services/{servicePublicId}/providers?lat=22.5726&lng=88.3639      (current location, not saved)
```

- The server checks that address `12` belongs to the signed-in customer and searches from the coordinates saved on it. Coordinates sent by the app are not used with `addressId`.
- Radius expansion, sorting, pagination and results are exactly the same as a `lat`/`lng` search from the same point.
- The response contains `location: { "source": "ADDRESS" }`. It never contains the customer's address or coordinates.
- Errors: `404 ADDRESS_NOT_FOUND` (not yours or unknown). `400 ADDRESS_LOCATION_MISSING` means the address has no location, so ask the user to set it on the map (`PATCH` with `latitude` and `longitude`) or search with the current location.
- A good default for the search screen is the `defaultAddressId` from the list.
