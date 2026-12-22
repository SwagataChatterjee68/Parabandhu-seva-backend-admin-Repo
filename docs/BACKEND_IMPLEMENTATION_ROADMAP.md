# PARA BANDHU SEVA: Backend Implementation Roadmap

> Audit date: 2026-12-09 · **Nothing below has started.** Implementation begins only after this roadmap and [BACKEND_API_REQUIREMENTS.md](BACKEND_API_REQUIREMENTS.md) are approved.
> IDs refer to [MISSING_API_CHECKLIST.md](MISSING_API_CHECKLIST.md) (endpoints, NE-xx prerequisites) and [EXISTING_API_INVENTORY.md](EXISTING_API_INVENTORY.md) (EX-xx, PA-xx).
> Stage numbers are new and deliberately independent of the README's earlier "Phase 1–9" numbering.

## Ground rules (every stage)

1. JavaScript (CommonJS) only, with no TypeScript. Keep the existing layering (`routes → validate → controller → service`) and the response envelope.
2. Do not change the existing auth, session, role or admin-RBAC architecture. Any change to an EX endpoint is listed explicitly (PA-xx) and approved in its own right.
3. Schema changes go only through reviewed numbered migrations with rollback (`database/migrations/003_…`, `004_…`), applied to a test DB first. The Prisma baseline is updated per `backend/docs/PRISMA_MIGRATIONS.md`.
4. Every endpoint ships with:
   - a Zod validator
   - an integration test in `backend/tests/` covering success, validation, auth, ownership/IDOR, the permission or role guard, and invalid transitions
   - an OpenAPI entry (`src/docs/openapi.js`) and a `backend/docs/API.md` section
   - a Postman request (the `postman.test.js` / `docs.test.js` checks stay green)
5. Admin endpoints ship together with their admin-panel page (flip `available:true` in `navigation.js`), and their tests use the vitest and Playwright suites.
6. "Done" means implemented, tested and integrated. Flutter integration is tracked per stage as a separate frontend item.

---

## Stage 0: Decisions and foundations (no new endpoints)

| Item | Detail | Output |
|---|---|---|
| Answer the blocking questions | Q2 (prefix), Q3 (002 live?), Q7 (gateway, cash, commission), Q8 (storage/e-mail), Q13 (documents), Q20 (mysql2 vs Prisma). The others can wait for their stage | Decision log appended to Requirements §10 |
| NE-03 migration 003 (core) | `uploads`, `user_role_documents`, `password_reset_tokens`, `provider_availability`, `app_areas`, `user_verifications.token_hash`, products/jobs approval columns, `service_listings.approved_by` FK fix (if approved) | `003_core_foundation.sql` + rollback + migration tests |
| NE-04 permissions | Seed the new permission keys; update `constants/adminPermissions.js` and `admin-panel/src/constants/permissions.js` | Seed + dashboardAccess review |
| NE-05 shared helpers | `requireAnyPermission`; ownership helper; code generator; geo bounding-box + Haversine helper; idempotency middleware; HMAC-signed quote helper; `notify()` writer (DB only at first) | Unit tests |
| NE-06 | Expired-session cleanup job | Script + test |
| NE-07 / PA-04 | Employer suspension writes `SUSPENDED` (only if Q3 confirms 002 is live) | Updated roles test |
| PA-06 | Move the RBAC SQL from the controller into a service | No contract change; existing tests pass |
| NE-01 / NE-02 | Agree the prefix; the Flutter team adds the auth flow and token storage against the existing EX-03 – EX-15 | Flutter can sign in against the real backend |

**Exit:** the decisions are recorded, migration 003 is applied to the test DB, and all existing tests are green.

## Stage 1: Platform foundation (P0 + core P1)

Endpoints:
- **Uploads, profile and roles:** M-01 · C-01 – C-04 · D-01, D-02 (+ PA-03 documents in the EX-26 detail, PA-04 document gate)
- **Customer:** B-01 – B-04 · B-08, B-09
- **Auth:** A-01, A-02
- **Notifications:** I-01 – I-04
- **Categories and areas:** K-01 – K-03 · M-02 · M-03 (+ K-06 – K-08 so that areas have a data source)

Admin panel: role-request detail shows documents with approve/reject actions; Categories page; Areas page.
Flutter: login/register, profile and addresses, partner registration with document upload, notifications badge.
**Exit:**
- a user can register, add an address, apply as a RIDER with documents, and get approved by an admin who viewed those documents
- notifications are written for decisions

## Stage 2: Local Services (first full module)

E-01 – E-18 · F-01 – F-09 · J-01 (SERVICE_BOOKING source only) · F-38 · (reviews columns, part of migration 004)
Admin: Service Providers (reuse EX-25 with roleKey), Provider Approvals, Service Listings.
**Exit:** a provider publishes a listing → the admin approves it → a customer finds it by location → books → the provider accepts and completes → the customer reviews it. Pay-at-service only until Stage 5.

## Stage 3: Local Jobs

G-65 – G-79
Admin: Employers (EX-25), Jobs.
**Exit:** an employer posts → the admin approves → a seeker applies → the employer moves the application through its statuses, and the applicant is notified at each step.

## Stage 4: Doctors and Legal

E-19 – E-30 (E-23 waits for Q) · F-10 – F-20 · E-41 (needs the doctor/advocate profile columns, migration 004)
**Exit:** availability → slots → booking without double-booking (concurrency test) → confirm/complete/no-show flows.

## Stage 5: Payments core (needs Q7)

H-01 – H-07 · H-10 – H-12 · H-17 – H-20, plus wiring payment into Stages 2 and 4 (online payment optional per Q7)
**Tests:** signature verification, webhook replay, idempotent create, amount tampering, commission snapshot, ledger balance and refund cap.
Admin: Payments, Refunds (read), Commissions.
**Exit:** an end-to-end sandbox payment with the webhook as the source of truth; commissions and earnings are recorded.

## Stage 6: Online Shopping

G-01 – G-27 · H-13 (refunds) · J-01 (SHOPPING_ORDER) · wishlist and `order_items.fulfilment_status` (migration 005)
**Exit:** seller listing → admin approval → cart → checkout with stock reservation under concurrency → payment → seller fulfilment → delivery.

## Stage 7: Food and delivery (needs Q4, Q6)

G-28 – G-53 · F-34 – F-37 · F-40 · `ride_offers` / dispatch offers table
**Exit:** restaurant registration → admin approval → menu → quote → order → payment → restaurant flow → delivery task offered, accepted and delivered → earnings for the restaurant and the rider.

## Stage 8: Rides

F-21 – F-33 · F-39 · `ride_fare_rules` + rides columns
**Exit:**
- the estimate is signed and cannot be tampered with
- dispatch has a single winner under parallel accepts (race test)
- tracking is visible only to the participants
- completion is followed by payment or cash and earnings

## Stage 9: Buy & Sell, Local Shop, Chat (needs Q5, Q10, Q11)

G-54 – G-64 · J-02 – J-09 · `classified_listings`, `chat_reports`, `user_blocks`, `conversations.context_*`
**Exit:** post a listing → moderation (per Q11) → a buyer chats with the seller through a context-bound conversation → report and block work.

## Stage 10: Emergency (needs Q9)

B-05 – B-07 · E-31 – E-40
**Exit:** SOS records the alert and notifies the emergency contacts and the admin queue; facility search works; the app always keeps direct dialling to emergency numbers.

## Stage 11: Admin and Super Admin completion

- **Admin users and RBAC:** L-01 – L-07
- **App roles:** L-08 – L-11 (+ PA-01 / PA-02 dynamic-role refactor, if Q3 approves)
- **Finance:** H-08, H-09, H-14 – H-16, H-21, H-22
- **Moderation and ads:** J-10, J-11, K-04, K-05
- **Reports and content:** K-09 – K-11, M-04, M-05, A-03, A-04 (+ A-05, A-06 if Q1 approves)
- **Audit logs:** PA-05 filters + the Audit Logs page

**Exit:** every admin-panel navigation item is `available:true`; the last-super-admin protections are tested.

---

## Dependency graph

```
Stage 0 ─► Stage 1 ─┬─► Stage 2 (Local Services) ─┐
                    ├─► Stage 3 (Jobs)            │
                    ├─► Stage 4 (Doctors/Legal) ──┤
                    │                              ▼
                    └──────────────► Stage 5 (Payments, Q7)
                                           ├─► Stage 6 (Shopping)
                                           ├─► Stage 7 (Food + delivery, Q4/Q6)
                                           └─► Stage 8 (Rides)
                    Stage 1 ─► Stage 9 (Buy&Sell / Local Shop / Chat, Q5/Q10/Q11)
                    Stage 1 ─► Stage 10 (Emergency, Q9)
                    all ─────► Stage 11 (Admin completion)
```

## Progress tracker

| Stage | Endpoints | Status |
|---|---|---|
| 0 | 0 (prerequisites NE-01 – NE-07, PA-04, PA-06) | Not started; awaiting approval |
| 1 | 27 (incl. K-06 – K-08) | Not started |
| 2 | 29 (E-01 – E-18, F-01 – F-09, F-38, J-01) | Not started |
| 3 | 15 | Not started |
| 4 | 24 | Not started |
| 5 | 14 | Not started |
| 6 | 28 | Not started |
| 7 | 31 | Not started |
| 8 | 14 | Not started |
| 9 | 19 | Not started |
| 10 | 13 | Not started |
| 11 | 31 | Not started |
| **Total** | **245** | |
