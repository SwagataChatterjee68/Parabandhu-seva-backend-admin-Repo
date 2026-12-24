import { http, HttpResponse } from "msw";
import { API } from "./server";

export const NOTICE_ITEMS = [
  {
    publicId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    title: "WBPSC Clerkship Examination 2027",
    organization: "West Bengal Public Service Commission",
    scope: "STATE",
    stateName: "West Bengal",
    noticeType: "RECRUITMENT",
    summary: "Online applications for Clerk posts",
    details: null,
    vacancies: 1200,
    qualification: "Madhyamik pass",
    applicationStartDate: "2027-01-05",
    lastDate: "2027-02-05",
    examDate: "2027-04-20",
    officialUrl: "https://wbpsc.gov.in/",
    attachmentUrl: null,
    isApplicationOpen: false,
    publishedAt: "2026-12-19T06:00:00.000Z",
    status: "PUBLISHED",
    createdBy: "Asha Admin",
    createdAt: "2026-12-19T06:00:00.000Z",
    updatedAt: "2026-12-19T06:00:00.000Z",
  },
  {
    publicId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    title: "SSC CGL 2027 admit card",
    organization: "Staff Selection Commission",
    scope: "CENTRAL",
    stateName: null,
    noticeType: "ADMIT_CARD",
    summary: null,
    details: null,
    vacancies: null,
    qualification: null,
    applicationStartDate: null,
    lastDate: null,
    examDate: null,
    officialUrl: null,
    attachmentUrl: null,
    isApplicationOpen: false,
    publishedAt: null,
    status: "DRAFT",
    createdBy: "Asha Admin",
    createdAt: "2026-12-19T07:00:00.000Z",
    updatedAt: "2026-12-19T07:00:00.000Z",
  },
];

const ok = (message, data, status = 200) => HttpResponse.json({ success: true, message, data }, { status });
const STATUSES = ["DRAFT", "PUBLISHED", "ARCHIVED"];

export const SENT = { status: "SENT", reason: "SENT", message: "Notification sent to app users.", notifiedAt: "2026-12-23T10:00:00.000Z" };

/** In-memory Government notices backend for component tests. */
export function govtNoticesBackend({ notices = NOTICE_ITEMS, push = SENT } = {}) {
  let items = notices.map((n) => ({ ...n }));
  const calls = { list: [], create: [], update: [], status: [], remove: [], notify: [] };

  const handlers = [
    http.get(`${API}/admin/govt-notices`, ({ request }) => {
      const query = Object.fromEntries(new URL(request.url).searchParams.entries());
      calls.list.push(query);
      let base = items;
      if (query.scope) base = base.filter((n) => n.scope === query.scope);
      if (query.type) base = base.filter((n) => n.noticeType === query.type);
      if (query.q) base = base.filter((n) => n.title.toLowerCase().includes(query.q.toLowerCase()));
      const statusCounts = Object.fromEntries(STATUSES.map((s) => [s, base.filter((n) => n.status === s).length]));
      const list = query.status ? base.filter((n) => n.status === query.status) : base;
      return ok("Government job notices", { items: list, pagination: { page: 1, pageSize: 20, total: list.length }, statusCounts });
    }),
    http.post(`${API}/admin/govt-notices`, async ({ request }) => {
      const body = await request.json();
      calls.create.push(body);
      const created = { ...NOTICE_ITEMS[1], ...body, publicId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" };
      items = [created, ...items];
      return ok("Notice created", { notice: created, push: body.status === "PUBLISHED" ? push : null }, 201);
    }),
    http.post(`${API}/admin/govt-notices/:publicId/notify`, ({ params }) => {
      calls.notify.push(params.publicId);
      items = items.map((n) => (n.publicId === params.publicId ? { ...n, notifiedAt: SENT.notifiedAt } : n));
      return ok(SENT.message, { notice: items.find((n) => n.publicId === params.publicId), push: SENT });
    }),
    http.patch(`${API}/admin/govt-notices/:publicId/status`, async ({ params, request }) => {
      const body = await request.json();
      calls.status.push({ publicId: params.publicId, body });
      items = items.map((n) => (n.publicId === params.publicId ? { ...n, status: body.status } : n));
      return ok("Notice status changed", { notice: items.find((n) => n.publicId === params.publicId), push: body.status === "PUBLISHED" ? push : null });
    }),
    http.patch(`${API}/admin/govt-notices/:publicId`, async ({ params, request }) => {
      const body = await request.json();
      calls.update.push({ publicId: params.publicId, body });
      items = items.map((n) => (n.publicId === params.publicId ? { ...n, ...body } : n));
      return ok("Notice updated", { notice: items.find((n) => n.publicId === params.publicId) });
    }),
    http.delete(`${API}/admin/govt-notices/:publicId`, ({ params }) => {
      calls.remove.push(params.publicId);
      items = items.filter((n) => n.publicId !== params.publicId);
      return ok("Notice deleted", { publicId: params.publicId, deleted: true });
    }),
  ];

  return { handlers, calls };
}
