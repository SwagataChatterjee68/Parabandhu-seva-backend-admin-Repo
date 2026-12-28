/**
 * MSW handlers for the user-management and role-request endpoints, used ONLY
 * by unit/component tests. Response shapes match backend/docs/API.md exactly;
 * the people below are made-up test inputs (emails end in @test.example.com).
 */
import { http, HttpResponse } from "msw";
import { API } from "./server";

export const USER_ID = "0b6d1c6e-1111-4c4c-9e9e-000000000001";
export const OTHER_ID = "0b6d1c6e-2222-4c4c-9e9e-000000000002";

export const USER_ITEMS = [
  {
    id: USER_ID,
    fullName: "Asha Test",
    email: "asha@test.example.com",
    phone: "+919800000001",
    avatarUrl: null,
    status: "ACTIVE",
    lastLoginAt: "2026-12-06T10:00:00.000Z",
    createdAt: "2026-11-01T08:00:00.000Z",
    activeRoles: ["CUSTOMER", "RIDER"],
    isAdmin: false,
  },
  {
    id: OTHER_ID,
    fullName: "Ravi Admin",
    email: "ravi@test.example.com",
    phone: "+919800000002",
    avatarUrl: null,
    status: "SUSPENDED",
    lastLoginAt: null,
    createdAt: "2026-10-01T08:00:00.000Z",
    activeRoles: [],
    isAdmin: true,
  },
];

export function userDetail({ status = "ACTIVE", isAdmin = false, isSelf = false, allowedActions } = {}) {
  return {
    user: {
      id: USER_ID,
      fullName: "Asha Test",
      email: "asha@test.example.com",
      phone: "+919800000001",
      avatarUrl: null,
      status,
      emailVerified: true,
      phoneVerified: false,
      lastLoginAt: "2026-12-06T10:00:00.000Z",
      createdAt: "2026-11-01T08:00:00.000Z",
    },
    profile: { dateOfBirth: null, gender: "FEMALE", bio: "Test-only bio", preferredLanguage: "en" },
    roles: [
      { roleKey: "CUSTOMER", displayName: "Customer", status: "ACTIVE", approvalRequired: false, requestedAt: "2026-11-01T08:00:00.000Z", profile: null },
      {
        roleKey: "RIDER",
        displayName: "Rider",
        status: "PENDING",
        approvalRequired: true,
        requestedAt: "2026-11-02T08:00:00.000Z",
        profile: { vehicleType: "MOTORCYCLE", vehicleNumber: null },
      },
    ],
    activeRoles: ["CUSTOMER"],
    account: {
      isAdmin,
      isSelf,
      activeSessions: { app: 2, admin: 0 },
      allowedActions: allowedActions ?? (isAdmin || isSelf ? [] : status === "ACTIVE" ? ["SUSPEND"] : status === "SUSPENDED" ? ["REACTIVATE"] : []),
    },
  };
}

export const REQUEST_ITEMS = [
  {
    roleKey: "RIDER",
    status: "PENDING",
    requestedAt: "2026-12-01T08:00:00.000Z",
    user: { id: USER_ID, fullName: "Asha Test", email: "asha@test.example.com", phone: "+919800000001", status: "ACTIVE" },
  },
  {
    roleKey: "SELLER",
    status: "PENDING",
    requestedAt: "2026-12-02T08:00:00.000Z",
    user: { id: OTHER_ID, fullName: "Ravi Seller", email: null, phone: "+919800000002", status: "ACTIVE" },
  },
];

export function requestDetail({ roleKey = "RIDER", status = "PENDING", allowedDecisions, accountStatus = "ACTIVE", lastDecision = null } = {}) {
  const profiles = {
    RIDER: { vehicleType: "MOTORCYCLE", vehicleNumber: "WB01AB1234" },
    EMPLOYER: { companyName: "Test Co", companyDescription: null, websiteUrl: "https://test.example.com" },
    DOCTOR: { specialization: "General", qualification: "MBBS", registrationNo: "REG-1", clinicName: null, consultationFee: "500.00" },
  };
  const defaults = { PENDING: ["APPROVE", "REJECT"], APPROVED: ["SUSPEND"], REJECTED: ["APPROVE"], SUSPENDED: ["APPROVE"] };
  return {
    roleKey,
    status,
    requestedAt: "2026-12-01T08:00:00.000Z",
    user: {
      id: USER_ID,
      fullName: "Asha Test",
      email: "asha@test.example.com",
      phone: "+919800000001",
      status: accountStatus,
      avatarUrl: null,
      createdAt: "2026-11-01T08:00:00.000Z",
    },
    profile: profiles[roleKey] ?? {},
    allowedDecisions: allowedDecisions ?? defaults[status],
    lastDecision,
  };
}

const ok = (data, message = "OK") => HttpResponse.json({ success: true, message, data });
const fail = (status, code, message) => HttpResponse.json({ success: false, message, code }, { status });

const queryOf = (request) => Object.fromEntries(new URL(request.url).searchParams);

/**
 * A small fake of the admin API that records every call.
 * Respond functions may return a Response (e.g. an error) or data.
 */
export function usersBackend({
  users = USER_ITEMS,
  usersTotal,
  detail = () => userDetail(),
  setStatus = (_id, body) => ({
    user: { id: USER_ID },
    previousStatus: body.status === "SUSPENDED" ? "ACTIVE" : "SUSPENDED",
    status: body.status,
    sessionsRevoked: body.status === "SUSPENDED" ? 2 : 0,
  }),
  requests = REQUEST_ITEMS,
  requestsTotal,
  request = (_id, roleKey) => requestDetail({ roleKey }),
  decide = (_id, roleKey, body) => ({ roleKey, user: { id: USER_ID }, previousStatus: "PENDING", status: body.decision === "APPROVE" ? "APPROVED" : "REJECTED" }),
  documents = [],
  decideDocument = (id, body) => ({ document: { id, status: body.decision === "APPROVE" ? "APPROVED" : "REJECTED" } }),
  listStatus = 200,
} = {}) {
  const calls = { users: [], user: [], status: [], requests: [], request: [], decisions: [], authHeaders: [], links: [], documentDecisions: [] };
  const wrap = (value, message) => (value instanceof Response ? value : ok(value, message));

  const handlers = [
    http.get(`${API}/admin/users`, ({ request: req }) => {
      calls.users.push(queryOf(req));
      calls.authHeaders.push(req.headers.get("authorization"));
      if (listStatus !== 200) return fail(listStatus, "INTERNAL_ERROR", "Something failed on the server");
      const q = queryOf(req);
      return ok({ items: users, pagination: { page: Number(q.page), pageSize: Number(q.pageSize), total: usersTotal ?? users.length } });
    }),
    http.get(`${API}/admin/users/:publicId`, ({ params }) => {
      calls.user.push(params.publicId);
      return wrap(detail(params.publicId, calls.user.length));
    }),
    http.post(`${API}/admin/users/:publicId/status`, async ({ params, request: req }) => {
      const body = await req.json();
      calls.status.push({ id: params.publicId, body });
      return wrap(setStatus(params.publicId, body), "User updated");
    }),
    http.get(`${API}/admin/role-requests`, ({ request: req }) => {
      calls.requests.push(queryOf(req));
      if (listStatus !== 200) return fail(listStatus, "INTERNAL_ERROR", "Something failed on the server");
      const q = queryOf(req);
      return ok({ items: requests, pagination: { page: Number(q.page), pageSize: Number(q.pageSize), total: requestsTotal ?? requests.length } });
    }),
    http.get(`${API}/admin/role-requests/:userPublicId/:roleKey`, ({ params }) => {
      calls.request.push({ id: params.userPublicId, roleKey: params.roleKey });
      return wrap(request(params.userPublicId, params.roleKey, calls.request.length));
    }),
    http.get(`${API}/admin/users/:publicId/provider-documents`, () => ok({ items: documents })),
    http.post(`${API}/admin/provider-documents/:id/link`, ({ params }) => {
      calls.links.push(params.id);
      return ok({ url: `https://files.example.com/${params.id}`, expiresInSeconds: 60 });
    }),
    http.post(`${API}/admin/provider-documents/:id/decision`, async ({ params, request: req }) => {
      const body = await req.json();
      calls.documentDecisions.push({ id: params.id, body });
      return wrap(decideDocument(Number(params.id), body));
    }),
    http.post(`${API}/admin/role-requests/:userPublicId/:roleKey/decision`, async ({ params, request: req }) => {
      const body = await req.json();
      calls.decisions.push({ id: params.userPublicId, roleKey: params.roleKey, body });
      return wrap(decide(params.userPublicId, params.roleKey, body), "Decision saved");
    }),
  ];
  return { handlers, calls };
}

export const apiError = (status, code, message) => fail(status, code, message);
