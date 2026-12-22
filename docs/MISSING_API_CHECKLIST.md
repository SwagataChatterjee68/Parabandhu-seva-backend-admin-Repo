# PARA BANDHU SEVA: Missing API Checklist

> Audit date: 2026-12-09 · Canonical ID list. Full per-endpoint specs are in [BACKEND_API_REQUIREMENTS.md §4](BACKEND_API_REQUIREMENTS.md#4-missing-apis); sequencing is in [BACKEND_IMPLEMENTATION_ROADMAP.md](BACKEND_IMPLEMENTATION_ROADMAP.md).
> Nothing here is implemented. Tick a box only when the endpoint is implemented, tested and documented in `backend/docs/API.md` and OpenAPI.

## Legend

**Guard**
- `—` public
- `U` app user: `authenticateUser`, owner-scoped
- `R:ROLE` adds `requireRole('ROLE')`
- `A:perm` means `authenticateAdmin` + `requirePermission('perm')`
- `SA` means `requireSuperAdmin`
- `perm*` marks a permission that **does not exist yet** and must be seeded

**Source** (evidence for the requirement; nothing is invented):
- `PDF`: Blueprint of Para Bandhu APP
- `APP`: a Flutter `*Repository` method (stubbed as NotConnected)
- `ADM`: an admin-panel navigation item marked `available:false`
- `PERM`: an admin permission that exists without an endpoint
- `DB`: a table that exists without an API
- `RM`: the README "Known limitations"
- `M002`: migration 002

**DB**
- `OK`: existing tables are enough
- `GAP`: a schema change is needed (see Requirements §6)
- `Q#`: blocked on an unresolved question

**Priority**
- `P0`: blocks real use or security
- `P1`: core MVP of a module
- `P2`: completes the module or its admin operations
- `P3`: later, or blocked

---

## A. Auth (6)

| ✓ | ID | Method | Endpoint | Guard | Pri | Source | DB |
|---|---|---|---|---|---|---|---|
| [ ] | A-01 | POST | `/api/auth/forgot-password` | — | P1 | RM, rateLimiters (`RATE_LIMIT_PASSWORD_RESET_*` reserved) | GAP |
| [ ] | A-02 | POST | `/api/auth/reset-password` | — | P1 | RM | GAP |
| [ ] | A-03 | POST | `/api/auth/email-verification/request` | U | P2 | RM, DB `users.email_verified_at` | GAP |
| [ ] | A-04 | POST | `/api/auth/email-verification/confirm` | — | P2 | RM | GAP |
| [ ] | A-05 | POST | `/api/auth/otp/request` | — | P3 | PDF ("Mobile OTP"), `RATE_LIMIT_OTP_*` reserved | Q1 |
| [ ] | A-06 | POST | `/api/auth/otp/verify` | — | P3 | PDF | Q1 |

## B. Customer (9)

| ✓ | ID | Method | Endpoint | Guard | Pri | Source | DB |
|---|---|---|---|---|---|---|---|
| [ ] | B-01 | GET | `/api/users/me/addresses` | U | P0 | APP profile_repository, DB user_addresses | OK |
| [ ] | B-02 | POST | `/api/users/me/addresses` | U | P0 | APP `addAddress` | OK |
| [ ] | B-03 | PATCH | `/api/users/me/addresses/:addressId` | U | P2 | DB | OK |
| [ ] | B-04 | DELETE | `/api/users/me/addresses/:addressId` | U | P0 | APP `deleteAddress` | OK |
| [ ] | B-05 | GET | `/api/users/me/emergency-contacts` | U | P2 | APP `loadProfile` | GAP |
| [ ] | B-06 | POST | `/api/users/me/emergency-contacts` | U | P2 | APP `addEmergencyContact` | GAP |
| [ ] | B-07 | DELETE | `/api/users/me/emergency-contacts/:contactId` | U | P2 | APP `deleteEmergencyContact` | GAP |
| [ ] | B-08 | POST | `/api/users/me/devices` | U | P1 | DB user_devices, PDF (push notifications) | OK |
| [ ] | B-09 | DELETE | `/api/users/me/devices/:deviceId` | U | P1 | DB user_devices | OK |

## C. Role Profile: self-service (4)

| ✓ | ID | Method | Endpoint | Guard | Pri | Source | DB |
|---|---|---|---|---|---|---|---|
| [ ] | C-01 | PATCH | `/api/users/me/roles/:roleKey/profile` | U | P1 | PDF (partner profile), RM | OK |
| [ ] | C-02 | GET | `/api/users/me/roles/:roleKey/documents` | U | P0 | PDF (partner verification), APP rider/seller verification | GAP (doctor/advocate/seller/employer have no document table) |
| [ ] | C-03 | POST | `/api/users/me/roles/:roleKey/documents` | U | P0 | PDF, DB provider_documents / rider_documents | GAP |
| [ ] | C-04 | DELETE | `/api/users/me/roles/:roleKey/documents/:documentId` | U | P2 | PDF | GAP |

## D. Role Approval: admin (2)

| ✓ | ID | Method | Endpoint | Guard | Pri | Source | DB |
|---|---|---|---|---|---|---|---|
| [ ] | D-01 | POST | `/api/admin/role-requests/:userPublicId/:roleKey/documents/:documentId/decision` | A:roles.review | P0 | PDF (admin verifies documents) | GAP |
| [ ] | D-02 | GET | `/api/admin/role-documents/:documentId/file` | A:roles.review | P0 | PDF; KYC privacy | GAP |

## E. Service: Local Services, Doctors, Legal, Emergency (41)

| ✓ | ID | Method | Endpoint | Guard | Pri | Source | DB |
|---|---|---|---|---|---|---|---|
| [ ] | E-01 | GET | `/api/services` | — | P1 | APP `search`, PDF | OK |
| [ ] | E-02 | GET | `/api/services/:serviceId` | — | P1 | APP | OK |
| [ ] | E-03 | GET | `/api/providers/:providerPublicId` | — | P1 | APP `fetchProvider` | OK |
| [ ] | E-04 | GET | `/api/providers/:providerPublicId/time-windows` | — | P1 | APP `timeWindows` | GAP |
| [ ] | E-05 | GET | `/api/providers/:providerPublicId/reviews` | — | P1 | PDF ratings, DB reviews | OK |
| [ ] | E-06 | GET | `/api/provider/services` | R:SERVICE_PROVIDER | P1 | PDF partner dashboard | OK |
| [ ] | E-07 | POST | `/api/provider/services` | R:SERVICE_PROVIDER | P1 | PDF, DB service_listings | OK |
| [ ] | E-08 | PATCH | `/api/provider/services/:serviceId` | R:SERVICE_PROVIDER | P1 | PDF | OK |
| [ ] | E-09 | POST | `/api/provider/services/:serviceId/status` | R:SERVICE_PROVIDER | P2 | DB status enum | OK |
| [ ] | E-10 | POST | `/api/provider/services/:serviceId/images` | R:SERVICE_PROVIDER | P2 | DB service_listing_images | OK |
| [ ] | E-11 | DELETE | `/api/provider/services/:serviceId/images/:imageId` | R:SERVICE_PROVIDER | P2 | DB | OK |
| [ ] | E-12 | GET | `/api/provider/service-areas` | R:SERVICE_PROVIDER | P2 | DB service_areas | OK |
| [ ] | E-13 | PUT | `/api/provider/service-areas` | R:SERVICE_PROVIDER | P2 | DB service_areas | OK |
| [ ] | E-14 | GET | `/api/provider/availability` | R:SERVICE_PROVIDER | P1 | APP `timeWindows` | GAP |
| [ ] | E-15 | PUT | `/api/provider/availability` | R:SERVICE_PROVIDER | P1 | APP | GAP |
| [ ] | E-16 | GET | `/api/admin/services` | A:services.approve | P1 | ADM service-listings, PERM | OK |
| [ ] | E-17 | GET | `/api/admin/services/:serviceId` | A:services.approve | P1 | ADM | OK |
| [ ] | E-18 | POST | `/api/admin/services/:serviceId/decision` | A:services.approve | P1 | ADM, PDF (admin approval) | OK |
| [ ] | E-19 | GET | `/api/doctors` | — | P1 | APP `search` | GAP (no location columns) |
| [ ] | E-20 | GET | `/api/doctors/:doctorPublicId` | — | P1 | APP `fetchDoctor` | OK |
| [ ] | E-21 | GET | `/api/doctors/:doctorPublicId/reviews` | — | P2 | APP `reviews` | OK |
| [ ] | E-22 | GET | `/api/doctors/:doctorPublicId/slots` | — | P1 | APP `availableSlots` | OK |
| [ ] | E-23 | GET | `/api/doctors/nearby-clinics` | — | P3 | APP `nearbyClinics` | GAP / Q |
| [ ] | E-24 | GET | `/api/doctor/availability` | R:DOCTOR | P1 | DB doctor_availability | OK |
| [ ] | E-25 | PUT | `/api/doctor/availability` | R:DOCTOR | P1 | DB | OK |
| [ ] | E-26 | GET | `/api/advocates` | — | P1 | APP lawyer `search` | OK |
| [ ] | E-27 | GET | `/api/advocates/:advocatePublicId` | — | P1 | APP `fetchLawyer` | OK |
| [ ] | E-28 | GET | `/api/advocates/:advocatePublicId/slots` | — | P1 | APP `availableSlots` | OK |
| [ ] | E-29 | GET | `/api/advocate/availability` | R:ADVOCATE | P1 | DB advocate_availability | OK |
| [ ] | E-30 | PUT | `/api/advocate/availability` | R:ADVOCATE | P1 | DB | OK |
| [ ] | E-31 | POST | `/api/emergency/sos` | U | P2 | APP `sendSos`, PDF | GAP / Q9 |
| [ ] | E-32 | GET | `/api/emergency/facilities` | — | P2 | APP `facilities` | GAP |
| [ ] | E-33 | POST | `/api/emergency/ambulance-requests` | U | P2 | APP `requestAmbulance` | GAP / Q9 |
| [ ] | E-34 | GET | `/api/emergency/blood-donors` | U | P2 | APP `donors` | GAP / Q9 |
| [ ] | E-35 | POST | `/api/emergency/blood-requests` | U | P2 | APP `requestBlood` | GAP / Q9 |
| [ ] | E-36 | GET | `/api/admin/emergency/sos-alerts` | A:emergency.manage* | P2 | PDF super admin | GAP |
| [ ] | E-37 | POST | `/api/admin/emergency/sos-alerts/:alertId/status` | A:emergency.manage* | P2 | PDF | GAP |
| [ ] | E-38 | GET | `/api/admin/emergency/facilities` | A:emergency.manage* | P2 | APP facilities need a data source | GAP |
| [ ] | E-39 | POST | `/api/admin/emergency/facilities` | A:emergency.manage* | P2 | as above | GAP |
| [ ] | E-40 | PATCH | `/api/admin/emergency/facilities/:facilityId` | A:emergency.manage* | P2 | as above | GAP |
| [ ] | E-41 | GET | `/api/admin/appointments` | A:doctors.manage or advocates.manage | P2 | PERM, ADM doctors/advocates | OK |

## F. Booking: services, appointments, rides, deliveries (40)

| ✓ | ID | Method | Endpoint | Guard | Pri | Source | DB |
|---|---|---|---|---|---|---|---|
| [ ] | F-01 | POST | `/api/service-bookings` | U | P1 | APP `requestBooking` | OK |
| [ ] | F-02 | GET | `/api/service-bookings` | U | P1 | APP `myRequests` | OK |
| [ ] | F-03 | GET | `/api/service-bookings/:bookingCode` | U | P1 | APP | OK |
| [ ] | F-04 | POST | `/api/service-bookings/:bookingCode/cancel` | U | P1 | APP `cancelRequest` | OK |
| [ ] | F-05 | POST | `/api/service-bookings/:bookingCode/quotes/:quoteId/decision` | U | P2 | DB service_quotes | OK |
| [ ] | F-06 | GET | `/api/provider/bookings` | R:SERVICE_PROVIDER | P1 | PDF partner dashboard | OK |
| [ ] | F-07 | POST | `/api/provider/bookings/:bookingCode/status` | R:SERVICE_PROVIDER | P1 | PDF | OK |
| [ ] | F-08 | POST | `/api/provider/bookings/:bookingCode/quotes` | R:SERVICE_PROVIDER | P2 | DB service_quotes | OK |
| [ ] | F-09 | POST | `/api/provider/bookings/:bookingCode/time-logs` | R:SERVICE_PROVIDER | P3 | DB service_time_logs | OK |
| [ ] | F-10 | POST | `/api/doctor-appointments` | U | P1 | APP `requestAppointment` | OK |
| [ ] | F-11 | GET | `/api/doctor-appointments` | U | P1 | APP `myAppointments` | OK |
| [ ] | F-12 | POST | `/api/doctor-appointments/:appointmentCode/cancel` | U | P1 | APP `cancelAppointment` | OK |
| [ ] | F-13 | POST | `/api/doctor-appointments/:appointmentCode/reschedule` | U | P2 | APP `rescheduleAppointment` | OK |
| [ ] | F-14 | GET | `/api/doctor/appointments` | R:DOCTOR | P1 | PDF partner dashboard | OK |
| [ ] | F-15 | POST | `/api/doctor/appointments/:appointmentCode/status` | R:DOCTOR | P1 | PDF | OK |
| [ ] | F-16 | POST | `/api/advocate-appointments` | U | P1 | APP `requestConsultation` | GAP (mode enum) |
| [ ] | F-17 | GET | `/api/advocate-appointments` | U | P1 | PDF | OK |
| [ ] | F-18 | POST | `/api/advocate-appointments/:appointmentCode/cancel` | U | P2 | PDF | OK |
| [ ] | F-19 | GET | `/api/advocate/appointments` | R:ADVOCATE | P1 | PDF | OK |
| [ ] | F-20 | POST | `/api/advocate/appointments/:appointmentCode/status` | R:ADVOCATE | P1 | PDF | OK |
| [ ] | F-21 | POST | `/api/rides/estimate` | U | P1 | APP `estimateFares` | GAP (fare rules) |
| [ ] | F-22 | POST | `/api/rides` | U | P1 | APP `requestRide` | GAP (vehicle type, payment method) |
| [ ] | F-23 | GET | `/api/rides` | U | P1 | APP `myTrips` | OK |
| [ ] | F-24 | GET | `/api/rides/:rideCode` | U | P1 | APP `fetchTrip` | OK |
| [ ] | F-25 | POST | `/api/rides/:rideCode/cancel` | U | P1 | APP `cancelRide` | GAP (cancel reason / by) |
| [ ] | F-26 | GET | `/api/rides/:rideCode/tracking` | U | P2 | DB ride_tracking, PDF | OK |
| [ ] | F-27 | PUT | `/api/rider/availability` | R:RIDER | P1 | APP `setRiderOnline` | OK |
| [ ] | F-28 | POST | `/api/rider/rides/:rideCode/tracking` | R:RIDER | P2 | DB ride_tracking | OK |
| [ ] | F-29 | GET | `/api/rider/ride-requests` | R:RIDER | P1 | APP `incomingRequests` | GAP (offers) |
| [ ] | F-30 | POST | `/api/rider/ride-requests/:rideCode/accept` | R:RIDER | P1 | APP `acceptRideRequest` | OK |
| [ ] | F-31 | POST | `/api/rider/ride-requests/:rideCode/reject` | R:RIDER | P1 | APP `rejectRideRequest` | GAP (offers) |
| [ ] | F-32 | POST | `/api/rider/rides/:rideCode/status` | R:RIDER | P1 | PDF | OK |
| [ ] | F-33 | GET | `/api/rider/rides` | R:RIDER | P2 | PDF partner dashboard | OK |
| [ ] | F-34 | GET | `/api/rider/delivery-requests` | R:RIDER (Q4) | P1 | APP `deliveryRequests` | GAP (offers) / Q4 |
| [ ] | F-35 | POST | `/api/rider/delivery-requests/:taskCode/accept` | R:RIDER (Q4) | P1 | APP `acceptDelivery` | OK |
| [ ] | F-36 | POST | `/api/rider/delivery-requests/:taskCode/reject` | R:RIDER (Q4) | P1 | APP `rejectDelivery` | GAP (offers) |
| [ ] | F-37 | POST | `/api/rider/deliveries/:taskCode/status` | R:RIDER (Q4) | P1 | PDF | OK |
| [ ] | F-38 | GET | `/api/admin/service-bookings` | A:providers.manage | P2 | PERM | OK |
| [ ] | F-39 | GET | `/api/admin/rides` | A:riders.manage | P2 | PERM, ADM riders | OK |
| [ ] | F-40 | GET | `/api/admin/delivery-tasks` | A:riders.manage | P2 | PERM | OK |

## G. Marketplace: Shopping, Food, Local Shop, Buy & Sell, Jobs (79)

| ✓ | ID | Method | Endpoint | Guard | Pri | Source | DB |
|---|---|---|---|---|---|---|---|
| [ ] | G-01 | GET | `/api/products` | — | P1 | APP `searchProducts` | OK |
| [ ] | G-02 | GET | `/api/products/:productId` | — | P1 | APP `fetchProduct` | OK |
| [ ] | G-03 | GET | `/api/products/:productId/reviews` | — | P2 | PDF, DB reviews | OK |
| [ ] | G-04 | GET | `/api/cart` | U | P1 | APP `fetchCart` | OK |
| [ ] | G-05 | POST | `/api/cart/items` | U | P1 | APP `addToCart` | OK (variant: Q12) |
| [ ] | G-06 | PATCH | `/api/cart/items/:productId` | U | P1 | APP `updateCartQuantity` | OK |
| [ ] | G-07 | DELETE | `/api/cart/items/:productId` | U | P1 | APP `removeFromCart` | OK |
| [ ] | G-08 | GET | `/api/wishlist` | U | P2 | APP `fetchWishlist` | GAP |
| [ ] | G-09 | PUT | `/api/wishlist/:productId` | U | P2 | APP `toggleWishlist` | GAP |
| [ ] | G-10 | DELETE | `/api/wishlist/:productId` | U | P2 | APP `toggleWishlist` | GAP |
| [ ] | G-11 | POST | `/api/orders` | U | P1 | APP `placeOrder` | OK |
| [ ] | G-12 | GET | `/api/orders` | U | P1 | APP `myOrders` | OK |
| [ ] | G-13 | GET | `/api/orders/:orderCode` | U | P1 | APP `fetchOrder` | OK |
| [ ] | G-14 | POST | `/api/orders/:orderCode/cancel` | U | P2 | DB order_status CANCELLED | OK |
| [ ] | G-15 | GET | `/api/seller/dashboard` | R:SELLER | P2 | APP `sellerDashboard` | OK |
| [ ] | G-16 | GET | `/api/seller/products` | R:SELLER | P1 | APP `sellerProducts` | OK |
| [ ] | G-17 | POST | `/api/seller/products` | R:SELLER | P1 | APP `saveSellerProduct` | OK |
| [ ] | G-18 | PATCH | `/api/seller/products/:productId` | R:SELLER | P1 | APP `saveSellerProduct` | OK |
| [ ] | G-19 | PUT | `/api/seller/products/:productId/inventory` | R:SELLER | P1 | DB product_inventory | OK |
| [ ] | G-20 | POST | `/api/seller/products/:productId/images` | R:SELLER | P2 | DB product_images | OK |
| [ ] | G-21 | DELETE | `/api/seller/products/:productId/images/:imageId` | R:SELLER | P2 | DB | OK |
| [ ] | G-22 | GET | `/api/seller/orders` | R:SELLER | P1 | APP `sellerOrders` | OK |
| [ ] | G-23 | POST | `/api/seller/orders/:orderCode/status` | R:SELLER | P1 | APP `updateSellerOrderStatus` | GAP (per-seller status) |
| [ ] | G-24 | GET | `/api/admin/products` | A:products.approve | P1 | ADM products, PERM | OK |
| [ ] | G-25 | POST | `/api/admin/products/:productId/decision` | A:products.approve | P1 | ADM, PDF | OK |
| [ ] | G-26 | GET | `/api/admin/orders` | A:orders.view* | P2 | PDF super admin | OK (perm GAP) |
| [ ] | G-27 | GET | `/api/admin/orders/:orderCode` | A:orders.view* | P2 | PDF | OK (perm GAP) |
| [ ] | G-28 | GET | `/api/restaurants` | — | P1 | APP `restaurants` | OK |
| [ ] | G-29 | GET | `/api/restaurants/:restaurantId` | — | P1 | APP `restaurant` | OK |
| [ ] | G-30 | GET | `/api/restaurants/:restaurantId/menu` | — | P1 | APP `menu` | OK |
| [ ] | G-31 | GET | `/api/restaurants/:restaurantId/reviews` | — | P2 | APP `reviews` | OK |
| [ ] | G-32 | POST | `/api/food-orders/quote` | U | P1 | APP `quote` | OK |
| [ ] | G-33 | POST | `/api/food-orders` | U | P1 | APP `createOrder` | GAP (payment method) |
| [ ] | G-34 | GET | `/api/food-orders` | U | P1 | APP `myOrders` | OK |
| [ ] | G-35 | GET | `/api/food-orders/:orderCode` | U | P1 | APP `order` | OK |
| [ ] | G-36 | GET | `/api/restaurant/account` | U | P1 | APP `restaurantAccount` | OK (Q6) |
| [ ] | G-37 | POST | `/api/restaurant` | R:RESTAURANT_OWNER | P1 | APP `registerRestaurant` | OK (Q6) |
| [ ] | G-38 | PATCH | `/api/restaurant` | R:RESTAURANT_OWNER | P2 | PDF | OK |
| [ ] | G-39 | PUT | `/api/restaurant/hours` | R:RESTAURANT_OWNER | P2 | DB restaurant_hours | OK |
| [ ] | G-40 | POST | `/api/restaurant/open-status` | R:RESTAURANT_OWNER | P1 | DB `restaurants.is_open` | OK |
| [ ] | G-41 | GET | `/api/restaurant/menu` | R:RESTAURANT_OWNER | P1 | APP `ownerMenu` | OK |
| [ ] | G-42 | POST | `/api/restaurant/menu/categories` | R:RESTAURANT_OWNER | P1 | DB food_categories | OK |
| [ ] | G-43 | PATCH | `/api/restaurant/menu/categories/:categoryId` | R:RESTAURANT_OWNER | P2 | DB | OK |
| [ ] | G-44 | POST | `/api/restaurant/menu/items` | R:RESTAURANT_OWNER | P1 | PDF, DB food_items | OK |
| [ ] | G-45 | PATCH | `/api/restaurant/menu/items/:itemId` | R:RESTAURANT_OWNER | P1 | APP `setMenuItemAvailability` | OK |
| [ ] | G-46 | DELETE | `/api/restaurant/menu/items/:itemId` | R:RESTAURANT_OWNER | P2 | PDF | OK |
| [ ] | G-47 | GET | `/api/restaurant/orders` | R:RESTAURANT_OWNER | P1 | APP `restaurantOrders` | OK |
| [ ] | G-48 | POST | `/api/restaurant/orders/:orderCode/status` | R:RESTAURANT_OWNER | P1 | APP `updateRestaurantOrder` | OK |
| [ ] | G-49 | GET | `/api/admin/restaurants` | A:restaurants.manage | P1 | ADM restaurants, PERM | OK |
| [ ] | G-50 | GET | `/api/admin/restaurants/:restaurantId` | A:restaurants.manage | P1 | ADM | OK |
| [ ] | G-51 | POST | `/api/admin/restaurants/:restaurantId/decision` | A:restaurants.manage | P1 | ADM, RM ("restaurant approval deferred") | OK |
| [ ] | G-52 | GET | `/api/admin/food-orders` | A:food_orders.view | P2 | ADM food-orders, PERM | OK |
| [ ] | G-53 | GET | `/api/admin/food-orders/:orderCode` | A:food_orders.view | P2 | ADM | OK |
| [ ] | G-54 | GET | `/api/shops` | — | P2 | PDF Local Shop, APP local_shop (in-memory) | GAP / Q5 |
| [ ] | G-55 | GET | `/api/shops/:shopId` | — | P2 | PDF | GAP / Q5 |
| [ ] | G-56 | GET | `/api/shops/:shopId/products` | — | P2 | PDF | GAP / Q5 |
| [ ] | G-57 | GET | `/api/listings` | — | P2 | APP listing `search`, PDF Buy & Sell | GAP |
| [ ] | G-58 | GET | `/api/listings/:listingId` | — | P2 | APP `fetchListing` | GAP |
| [ ] | G-59 | POST | `/api/listings` | U | P2 | APP `post` | GAP |
| [ ] | G-60 | PATCH | `/api/listings/:listingId` | U (owner) | P2 | PDF | GAP |
| [ ] | G-61 | POST | `/api/listings/:listingId/status` | U (owner) | P2 | PDF (mark sold / remove) | GAP |
| [ ] | G-62 | GET | `/api/users/me/listings` | U | P2 | PDF | GAP |
| [ ] | G-63 | GET | `/api/admin/listings` | A:listings.manage* | P2 | PDF super admin | GAP |
| [ ] | G-64 | POST | `/api/admin/listings/:listingId/decision` | A:listings.manage* | P2 | PDF | GAP / Q11 |
| [ ] | G-65 | GET | `/api/jobs` | — | P1 | APP job `search` | OK |
| [ ] | G-66 | GET | `/api/jobs/:jobId` | — | P1 | APP `fetchJob` | OK |
| [ ] | G-67 | POST | `/api/jobs/:jobId/applications` | R:JOB_SEEKER | P1 | APP `submit` | OK |
| [ ] | G-68 | GET | `/api/job-applications` | R:JOB_SEEKER | P1 | APP `myApplications` | OK |
| [ ] | G-69 | POST | `/api/job-applications/:applicationId/withdraw` | R:JOB_SEEKER | P2 | DB status WITHDRAWN | OK |
| [ ] | G-70 | PUT | `/api/jobs/:jobId/save` | U | P3 | DB saved_jobs | OK |
| [ ] | G-71 | DELETE | `/api/jobs/:jobId/save` | U | P3 | DB saved_jobs | OK |
| [ ] | G-72 | POST | `/api/employer/jobs` | R:EMPLOYER | P1 | APP job_posting `publish` | OK |
| [ ] | G-73 | GET | `/api/employer/jobs` | R:EMPLOYER | P1 | PDF | OK |
| [ ] | G-74 | PATCH | `/api/employer/jobs/:jobId` | R:EMPLOYER | P2 | PDF | OK |
| [ ] | G-75 | POST | `/api/employer/jobs/:jobId/close` | R:EMPLOYER | P2 | DB status CLOSED | OK |
| [ ] | G-76 | GET | `/api/employer/jobs/:jobId/applications` | R:EMPLOYER | P1 | PDF | OK |
| [ ] | G-77 | POST | `/api/employer/applications/:applicationId/status` | R:EMPLOYER | P1 | DB application status | OK |
| [ ] | G-78 | GET | `/api/admin/jobs` | A:jobs.manage | P1 | ADM jobs, PERM | OK |
| [ ] | G-79 | POST | `/api/admin/jobs/:jobId/decision` | A:jobs.manage | P1 | ADM, DB PENDING_APPROVAL | OK |

## H. Payment, Wallet, Commission (22)

| ✓ | ID | Method | Endpoint | Guard | Pri | Source | DB |
|---|---|---|---|---|---|---|---|
| [ ] | H-01 | POST | `/api/payments` | U | P1 | PDF payments, APP `confirmPayment` | OK (gateway Q7) |
| [ ] | H-02 | POST | `/api/payments/:paymentCode/verify` | U | P1 | APP food `verifyPayment` | OK |
| [ ] | H-03 | POST | `/api/payments/webhooks/:gateway` | — (signature) | P1 | DB payment_events | OK |
| [ ] | H-04 | GET | `/api/payments` | U | P2 | PDF | OK |
| [ ] | H-05 | GET | `/api/wallet` | U | P2 | APP `walletBalance` | OK |
| [ ] | H-06 | GET | `/api/wallet/transactions` | U | P2 | DB wallet_transactions | OK |
| [ ] | H-07 | GET | `/api/users/me/earnings` | U + any partner role | P2 | APP rider/restaurant/delivery `*Earnings` | OK |
| [ ] | H-08 | GET | `/api/users/me/settlements` | U + partner role | P3 | DB settlements | OK |
| [ ] | H-09 | POST | `/api/users/me/settlements` | U + partner role | P3 | DB settlements | OK |
| [ ] | H-10 | GET | `/api/admin/payments` | A:payments.view | P2 | ADM payments, PERM | OK |
| [ ] | H-11 | GET | `/api/admin/payments/:paymentCode` | A:payments.view | P2 | ADM | OK |
| [ ] | H-12 | GET | `/api/admin/refunds` | A:payments.view | P2 | ADM refunds | OK |
| [ ] | H-13 | POST | `/api/admin/payments/:paymentCode/refunds` | A:payments.refund | P2 | PERM | OK |
| [ ] | H-14 | GET | `/api/admin/wallets` | A:wallets.view | P2 | ADM wallets, PERM | OK |
| [ ] | H-15 | GET | `/api/admin/wallets/:walletId/transactions` | A:wallets.view | P2 | ADM | OK |
| [ ] | H-16 | POST | `/api/admin/wallets/:walletId/adjustments` | A:wallets.adjust | P3 | PERM | OK |
| [ ] | H-17 | GET | `/api/admin/commission-rules` | A:commissions.manage | P2 | ADM commissions, PDF revenue model | OK |
| [ ] | H-18 | POST | `/api/admin/commission-rules` | A:commissions.manage | P2 | PDF | OK |
| [ ] | H-19 | PATCH | `/api/admin/commission-rules/:ruleId` | A:commissions.manage | P2 | PDF | OK |
| [ ] | H-20 | GET | `/api/admin/commissions` | A:commissions.manage | P2 | DB commissions | OK |
| [ ] | H-21 | GET | `/api/admin/settlements` | A:payments.view | P3 | DB settlements | OK |
| [ ] | H-22 | POST | `/api/admin/settlements/:settlementCode/status` | A:payments.refund | P3 | DB | OK |

## I. Notification (4)

| ✓ | ID | Method | Endpoint | Guard | Pri | Source | DB |
|---|---|---|---|---|---|---|---|
| [ ] | I-01 | GET | `/api/notifications` | U | P1 | PDF, DB notifications | OK |
| [ ] | I-02 | GET | `/api/notifications/unread-count` | U | P1 | APP notification_repository (calls `/v1/notifications/unread-count`) | OK |
| [ ] | I-03 | POST | `/api/notifications/:notificationId/read` | U | P1 | PDF | OK |
| [ ] | I-04 | POST | `/api/notifications/read-all` | U | P2 | PDF | OK |

## J. Review, Support, Chat (11)

| ✓ | ID | Method | Endpoint | Guard | Pri | Source | DB |
|---|---|---|---|---|---|---|---|
| [ ] | J-01 | POST | `/api/reviews` | U | P1 | APP `submitReview` (services, food, ride) | GAP (source link) |
| [ ] | J-02 | POST | `/api/conversations` | U | P2 | APP chat `openConversation` | GAP (context link) |
| [ ] | J-03 | GET | `/api/conversations` | U | P2 | PDF | OK |
| [ ] | J-04 | GET | `/api/conversations/:conversationId/messages` | U (participant) | P2 | APP `watchMessages` | OK |
| [ ] | J-05 | POST | `/api/conversations/:conversationId/messages` | U (participant) | P2 | APP `sendText` / `sendPhoto` | OK |
| [ ] | J-06 | POST | `/api/conversations/:conversationId/read` | U (participant) | P3 | DB message_reads | OK |
| [ ] | J-07 | POST | `/api/conversations/:conversationId/report` | U (participant) | P2 | APP `report` | GAP |
| [ ] | J-08 | POST | `/api/users/:userPublicId/block` | U | P2 | APP `blockUser` | GAP |
| [ ] | J-09 | GET | `/api/admin/chat-reports` | A:reports.moderate* | P3 | follows J-07 | GAP |
| [ ] | J-10 | GET | `/api/admin/reviews` | A:reviews.moderate* | P3 | PDF super admin | GAP |
| [ ] | J-11 | POST | `/api/admin/reviews/:reviewId/status` | A:reviews.moderate* | P3 | PDF | GAP |

## K. Admin: platform operations (11)

| ✓ | ID | Method | Endpoint | Guard | Pri | Source | DB |
|---|---|---|---|---|---|---|---|
| [ ] | K-01 | GET | `/api/admin/categories` | A:categories.manage* | P1 | DB categories (prerequisite for E/G) | OK (perm GAP) |
| [ ] | K-02 | POST | `/api/admin/categories` | A:categories.manage* | P1 | DB | OK (perm GAP) |
| [ ] | K-03 | PATCH | `/api/admin/categories/:categoryId` | A:categories.manage* | P1 | DB | OK (perm GAP) |
| [ ] | K-04 | GET | `/api/admin/ads` | A:ads.approve | P3 | PERM, DB advertisements | OK |
| [ ] | K-05 | POST | `/api/admin/ads/:adId/decision` | A:ads.approve | P3 | PERM, DB ad_approvals | OK |
| [ ] | K-06 | GET | `/api/admin/areas` | A:content.manage* | P2 | APP `/v1/areas` needs a data source | GAP |
| [ ] | K-07 | POST | `/api/admin/areas` | A:content.manage* | P2 | as above | GAP |
| [ ] | K-08 | PATCH | `/api/admin/areas/:areaId` | A:content.manage* | P2 | as above | GAP |
| [ ] | K-09 | GET | `/api/admin/content/:key` | A:content.manage* | P3 | APP home header "admin content in the user's language" (api_client.dart:39) | GAP |
| [ ] | K-10 | PUT | `/api/admin/content/:key` | A:content.manage* | P3 | as above | GAP |
| [ ] | K-11 | GET | `/api/admin/reports/revenue` | A:reports.view | P3 | PERM, PDF revenue model | OK |

## L. Super Admin (11)

| ✓ | ID | Method | Endpoint | Guard | Pri | Source | DB |
|---|---|---|---|---|---|---|---|
| [ ] | L-01 | GET | `/api/admin/admins` | A:admins.manage | P2 | ADM admins, PERM | OK |
| [ ] | L-02 | POST | `/api/admin/admins` | A:admins.manage | P2 | ADM | OK |
| [ ] | L-03 | PUT | `/api/admin/admins/:adminId/roles` | A:admins.manage | P2 | ADM admin-roles | OK |
| [ ] | L-04 | POST | `/api/admin/admins/:adminId/status` | A:admins.manage | P2 | ADM | OK |
| [ ] | L-05 | GET | `/api/admin/admin-roles` | A:admins.manage | P2 | ADM admin-roles | OK |
| [ ] | L-06 | POST | `/api/admin/admin-roles` | SA | P2 | ADM | OK |
| [ ] | L-07 | PUT | `/api/admin/admin-roles/:roleId/permissions` | SA | P2 | ADM permissions | OK |
| [ ] | L-08 | GET | `/api/admin/app-roles` | SA | P2 | M002 | OK (if 002 applied, Q3) |
| [ ] | L-09 | POST | `/api/admin/app-roles` | SA | P3 | M002 | Q3 |
| [ ] | L-10 | PATCH | `/api/admin/app-roles/:roleKey` | SA | P2 | M002 | Q3 |
| [ ] | L-11 | POST | `/api/admin/app-roles/:roleKey/status` | SA | P3 | M002 | Q3 |

## M. System (5)

| ✓ | ID | Method | Endpoint | Guard | Pri | Source | DB |
|---|---|---|---|---|---|---|---|
| [ ] | M-01 | POST | `/api/uploads` | U or admin | P0 | needed by C-03, E-10, G-20, J-05, EX-10 avatarUrl | GAP / Q8 |
| [ ] | M-02 | GET | `/api/categories` | — | P1 | DB categories; APP category grids | OK |
| [ ] | M-03 | GET | `/api/areas` | — | P1 | APP area_repository (calls `/v1/areas`) | GAP |
| [ ] | M-04 | GET | `/api/app/home-header` | — | P2 | APP home_header_repository (calls `/v1/app/home-header`) | GAP |
| [ ] | M-05 | GET | `/api/content/:key` | — | P3 | APP `Bundled*ContentRepository` (home, food, ride, jobs, legal, marketplace, local services) | GAP |

---

## Totals

| Group | Count | P0 | P1 | P2 | P3 |
|---|---|---|---|---|---|
| A Auth | 6 | 0 | 2 | 2 | 2 |
| B Customer | 9 | 3 | 2 | 4 | 0 |
| C Role Profile | 4 | 2 | 1 | 1 | 0 |
| D Role Approval | 2 | 2 | 0 | 0 | 0 |
| E Service | 41 | 0 | 23 | 17 | 1 |
| F Booking | 40 | 0 | 29 | 10 | 1 |
| G Marketplace | 79 | 0 | 46 | 31 | 2 |
| H Payment | 22 | 0 | 3 | 14 | 5 |
| I Notification | 4 | 0 | 3 | 1 | 0 |
| J Review/Support/Chat | 11 | 0 | 1 | 6 | 4 |
| K Admin | 11 | 0 | 3 | 3 | 5 |
| L Super Admin | 11 | 0 | 0 | 9 | 2 |
| M System | 5 | 1 | 2 | 1 | 1 |
| **Total** | **245** | **8** | **115** | **99** | **23** |

Partially implemented existing endpoints are tracked separately: PA-01 – PA-06 in [EXISTING_API_INVENTORY.md](EXISTING_API_INVENTORY.md#partial-implementations-detail).

### Non-endpoint prerequisites (also tracked)

- [ ] **NE-01** Decide the API prefix (`/api` vs Flutter `/v1`): Q2
- [ ] **NE-02** Flutter: add an auth flow, token storage and an `Authorization` header to `ApiClient` (frontend work; the backend is ready)
- [ ] **NE-03** DB migration 003 for the P0/P1 gaps (Requirements §6), written and reviewed before the related endpoints
- [ ] **NE-04** Seed new admin permissions (`categories.manage`, `content.manage`, `listings.manage`, `orders.view`, `emergency.manage`, `reviews.moderate`, `reports.moderate`), and update `constants/adminPermissions.js` and the admin panel `constants/permissions.js`
- [ ] **NE-05** Shared helpers: ownership guard, public code generator (`booking_code`, …), geo radius query, idempotency keys, pagination helper reuse
- [ ] **NE-06** Expired-session cleanup job (README known limitation)
- [ ] **NE-07** Fix PA-04: employer suspension should write `SUSPENDED` once migration 002 is confirmed applied (Q3)
- [ ] **NE-08** Push delivery (FCM or another provider) and a notification writer service used by every module (Q10)
