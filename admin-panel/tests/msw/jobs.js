import { http, HttpResponse } from "msw";
import { API } from "./server";

export const JOB_CATEGORY_ITEMS = [
  { id: 4, parentId: null, categoryType: "JOB", name: "Delivery Partner", slug: "delivery-partner", description: null, sortOrder: 10, isActive: true, jobCount: 2 },
  { id: 5, parentId: null, categoryType: "JOB", name: "Cook", slug: "cook", description: "Home and hotel cooks", sortOrder: 20, isActive: false, jobCount: 0 },
];

const job = (over) => ({
  publicId: "11111111-1111-4111-8111-111111111111",
  title: "Delivery boy for grocery shop",
  description: "Deliver groceries within 3 km on a cycle or bike.",
  source: "ADMIN",
  category: { id: 4, name: "Delivery Partner", slug: "delivery-partner", isActive: true },
  companyName: "Maa Tara Stores",
  contactName: null,
  contactPhone: "+919876543210",
  contactEmail: null,
  employer: null,
  jobType: "FULL_TIME",
  workplaceType: "ONSITE",
  vacancies: 2,
  minExperienceYears: null,
  salaryMin: "9000.00",
  salaryMax: "12000.00",
  salaryPeriod: "MONTHLY",
  currency: "INR",
  address: null,
  locality: "Salt Lake",
  city: "Kolkata",
  state: "West Bengal",
  pincode: "700091",
  applicationDeadline: null,
  status: "PUBLISHED",
  rejectionReason: null,
  publishedAt: "2026-12-10T06:00:00.000Z",
  createdBy: "Asha Admin",
  applicationCount: 3,
  createdAt: "2026-12-10T06:00:00.000Z",
  updatedAt: "2026-12-10T06:00:00.000Z",
  ...over,
});

export const JOB_ITEMS = [
  job(),
  job({
    publicId: "22222222-2222-4222-8222-222222222222",
    title: "Night security guard",
    source: "EMPLOYER",
    companyName: "Green Apartments",
    employer: { companyName: "Green Apartments", verificationStatus: "APPROVED", userPublicId: "u-1", userName: "Ravi Das" },
    status: "PENDING_APPROVAL",
    publishedAt: null,
    applicationCount: 0,
    salaryMin: null,
    salaryMax: null,
  }),
];

const STATUSES = ["DRAFT", "PENDING_APPROVAL", "PUBLISHED", "CLOSED", "REJECTED"];
const ok = (message, data, status = 200) => HttpResponse.json({ success: true, message, data }, { status });
const fail = (status, message, code, details) => HttpResponse.json({ success: false, message, code, ...(details ? { details } : {}) }, { status });

/** In-memory Local Jobs backend for component tests. */
export const APPLICATION_ITEMS = [
  {
    id: 70,
    status: "SHORTLISTED",
    coverLetter: "I have 2 years of delivery experience.",
    resumeUrl: "https://example.com/cv.pdf",
    appliedAt: "2026-12-18T05:30:00.000Z",
    applicant: { publicId: "u-501", fullName: "Rina Das", phone: "+919811111111", email: null, avatarUrl: null },
  },
];

export function jobsBackend({ categories = JOB_CATEGORY_ITEMS, jobs = JOB_ITEMS, applications = APPLICATION_ITEMS } = {}) {
  let cats = categories.map((c) => ({ ...c }));
  let items = jobs.map((j) => ({ ...j }));
  let nextId = 50;
  const calls = { categoryList: [], categoryCreate: [], defaults: 0, categoryStatus: [], categoryDelete: [], list: [], create: [], update: [], status: [], remove: [], applications: [] };

  const handlers = [
    http.get(`${API}/admin/job-categories`, ({ request }) => {
      const url = new URL(request.url);
      calls.categoryList.push(Object.fromEntries(url.searchParams.entries()));
      const q = (url.searchParams.get("q") || "").toLowerCase();
      const isActive = url.searchParams.get("isActive");
      let list = cats.filter((c) => !q || c.name.toLowerCase().includes(q));
      if (isActive) list = list.filter((c) => c.isActive === (isActive === "true"));
      return ok("Job categories", { items: list, pagination: { page: 1, pageSize: 20, total: list.length } });
    }),
    http.post(`${API}/admin/job-categories/defaults`, () => {
      calls.defaults += 1;
      const extra = [
        { name: "Driver", slug: "driver" },
        { name: "Electrician", slug: "electrician" },
      ].filter((d) => !cats.some((c) => c.slug === d.slug));
      for (const d of extra) cats.push({ id: nextId++, parentId: null, categoryType: "JOB", description: null, sortOrder: 0, isActive: true, jobCount: 0, ...d });
      return ok("Added", { added: extra.length, skipped: 2 - extra.length });
    }),
    http.post(`${API}/admin/job-categories`, async ({ request }) => {
      const body = await request.json();
      calls.categoryCreate.push(body);
      const slug = body.slug || body.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      if (cats.some((c) => c.slug === slug)) return fail(409, "A job category with this slug already exists", "CATEGORY_SLUG_EXISTS");
      const created = { id: nextId++, parentId: null, categoryType: "JOB", description: null, sortOrder: 0, isActive: true, jobCount: 0, ...body, slug };
      cats.push(created);
      return ok("Job category created", { category: created }, 201);
    }),
    http.patch(`${API}/admin/job-categories/:id/status`, async ({ params, request }) => {
      const body = await request.json();
      calls.categoryStatus.push({ id: Number(params.id), body });
      cats = cats.map((c) => (c.id === Number(params.id) ? { ...c, isActive: body.isActive } : c));
      return ok("Updated", { category: cats.find((c) => c.id === Number(params.id)) });
    }),
    http.delete(`${API}/admin/job-categories/:id`, ({ params }) => {
      const id = Number(params.id);
      calls.categoryDelete.push(id);
      if (cats.find((c) => c.id === id)?.jobCount > 0) return fail(409, "Cannot delete a category that has jobs.", "CATEGORY_IN_USE");
      cats = cats.filter((c) => c.id !== id);
      return ok("Deleted", { id, deleted: true });
    }),

    http.get(`${API}/admin/jobs`, ({ request }) => {
      const url = new URL(request.url);
      const query = Object.fromEntries(url.searchParams.entries());
      calls.list.push(query);
      let base = items;
      if (query.q) base = base.filter((j) => j.title.toLowerCase().includes(query.q.toLowerCase()));
      if (query.source) base = base.filter((j) => j.source === query.source);
      if (query.categoryId) base = base.filter((j) => String(j.category.id) === query.categoryId);
      const statusCounts = Object.fromEntries(STATUSES.map((s) => [s, base.filter((j) => j.status === s).length]));
      const list = query.status ? base.filter((j) => j.status === query.status) : base;
      return ok("Jobs", { items: list, pagination: { page: 1, pageSize: 20, total: list.length }, statusCounts });
    }),
    http.get(`${API}/admin/jobs/:publicId/applications`, ({ params }) => {
      calls.applications.push(params.publicId);
      const found = items.find((j) => j.publicId === params.publicId);
      if (!found) return fail(404, "Job not found", "JOB_NOT_FOUND");
      return ok("Job applications", {
        job: { publicId: found.publicId, title: found.title, status: found.status },
        items: applications,
        pagination: { page: 1, pageSize: 10, total: applications.length },
      });
    }),
    http.get(`${API}/admin/jobs/:publicId`, ({ params }) => {
      const found = items.find((j) => j.publicId === params.publicId);
      return found ? ok("Job", { job: found }) : fail(404, "Job not found", "JOB_NOT_FOUND");
    }),
    http.post(`${API}/admin/jobs`, async ({ request }) => {
      const body = await request.json();
      calls.create.push(body);
      const cat = cats.find((c) => c.id === body.categoryId);
      if (!cat?.isActive) return fail(400, "Choose an existing job category", "INVALID_CATEGORY", [{ field: "categoryId", message: "Choose an existing job category" }]);
      const created = job({ ...body, publicId: `33333333-3333-4333-8333-33333333333${calls.create.length}`, category: { id: cat.id, name: cat.name, slug: cat.slug, isActive: true }, applicationCount: 0 });
      items = [created, ...items];
      return ok("Job created", { job: created }, 201);
    }),
    http.patch(`${API}/admin/jobs/:publicId/status`, async ({ params, request }) => {
      const body = await request.json();
      calls.status.push({ publicId: params.publicId, body });
      items = items.map((j) => (j.publicId === params.publicId ? { ...j, status: body.status, rejectionReason: body.reason ?? null } : j));
      return ok("Job status updated", { job: items.find((j) => j.publicId === params.publicId) });
    }),
    http.patch(`${API}/admin/jobs/:publicId`, async ({ params, request }) => {
      const body = await request.json();
      calls.update.push({ publicId: params.publicId, body });
      items = items.map((j) => (j.publicId === params.publicId ? { ...j, ...body } : j));
      return ok("Job updated", { job: items.find((j) => j.publicId === params.publicId) });
    }),
    http.delete(`${API}/admin/jobs/:publicId`, ({ params }) => {
      calls.remove.push(params.publicId);
      const found = items.find((j) => j.publicId === params.publicId);
      if (found?.applicationCount > 0) return fail(409, "This job has applications and cannot be deleted. Close it instead.", "JOB_HAS_APPLICATIONS");
      items = items.filter((j) => j.publicId !== params.publicId);
      return ok("Job deleted", { publicId: params.publicId, deleted: true });
    }),
  ];

  return { handlers, calls };
}
