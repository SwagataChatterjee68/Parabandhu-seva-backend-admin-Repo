import { http, HttpResponse } from "msw";
import { API } from "./server";
import { CATEGORY_ITEMS } from "./service-categories";

export const SVC_ID_1 = "22222222-2222-4222-8222-000000000001";
export const SVC_ID_2 = "22222222-2222-4222-8222-000000000002";

export const SERVICE_ITEMS = [
  {
    publicId: SVC_ID_1,
    categoryId: 1,
    category: { id: 1, name: "Home Cleaning", slug: "home-cleaning", isActive: true },
    name: "Full Home Deep Clean",
    slug: "full-home-deep-clean",
    description: "Complete home sanitization",
    includedServices: ["Floor scrubbing", "Bathroom sanitization"],
    excludedServices: ["External window glass", "Appliance internal repair"],
    additionalCharges: [
      { title: "Balcony Deep Clean", description: "Charged separately for large balconies" },
      { title: "Extra Washroom", description: null },
    ],
    termsAndConditions: "Customer must provide water and electricity access.",
    serviceInstructions: "Clear fragile items before the team arrives.",
    imageUrl: "https://example.com/clean.jpg",
    pricingType: "FIXED",
    price: "1499.00",
    currency: "INR",
    status: "ACTIVE",
    isPublished: true,
    publishedAt: "2026-12-10T10:00:00.000Z",
    createdAt: "2026-12-09T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
  },
  {
    publicId: SVC_ID_2,
    categoryId: 2,
    category: { id: 2, name: "Kitchen Deep Clean", slug: "kitchen-deep-clean", isActive: false },
    name: "Kitchen Chimney Service",
    slug: "kitchen-chimney-service",
    description: "Oil and grease removal",
    includedServices: [],
    excludedServices: [],
    additionalCharges: [],
    termsAndConditions: null,
    serviceInstructions: null,
    imageUrl: null,
    pricingType: "QUOTE",
    price: null,
    currency: "INR",
    status: "INACTIVE",
    isPublished: false,
    publishedAt: null,
    createdAt: "2026-12-08T10:00:00.000Z",
    updatedAt: "2026-12-08T10:00:00.000Z",
  },
];

// Provider listings of SVC_ID_1. Provider pricing differs from the catalog default (1499.00).
export const LISTING_ITEMS = [
  {
    id: 101,
    title: "Deep clean by Asha",
    slug: "deep-clean-by-asha-1a2b3c4d",
    description: "3BHK deep clean",
    serviceType: "LOCAL",
    status: "PENDING_APPROVAL",
    pricing: { pricingModel: "FIXED", basePrice: "1299.00", currency: "INR" },
    location: { latitude: null, longitude: null, serviceRadiusKm: 10 },
    approval: { note: null, approvedAt: null, everApproved: false },
    provider: { providerId: 5, userPublicId: "11111111-1111-4111-8111-000000000005", fullName: "Asha Provider", verificationStatus: "APPROVED" },
    createdAt: "2026-12-13T10:00:00.000Z",
    updatedAt: "2026-12-13T10:00:00.000Z",
  },
  {
    id: 102,
    title: "Hourly cleaning by Ravi",
    slug: "hourly-cleaning-by-ravi-5e6f7a8b",
    description: "Per-hour cleaning",
    serviceType: "LOCAL",
    status: "PUBLISHED",
    pricing: { pricingModel: "HOURLY", basePrice: "350.00", currency: "INR" },
    location: { latitude: null, longitude: null, serviceRadiusKm: 15 },
    approval: { note: null, approvedAt: "2026-12-12T10:00:00.000Z", everApproved: true },
    provider: { providerId: 6, userPublicId: "11111111-1111-4111-8111-000000000006", fullName: "Ravi Provider", verificationStatus: "APPROVED" },
    createdAt: "2026-12-11T10:00:00.000Z",
    updatedAt: "2026-12-12T10:00:00.000Z",
  },
  {
    id: 103,
    title: "Cleaning by Mina",
    slug: "cleaning-by-mina-9c0d1e2f",
    description: "Quote on visit",
    serviceType: "LOCAL",
    status: "PENDING_APPROVAL",
    pricing: { pricingModel: "QUOTE", basePrice: null, currency: "INR" },
    location: { latitude: null, longitude: null, serviceRadiusKm: 10 },
    approval: { note: null, approvedAt: null, everApproved: false },
    provider: { providerId: 7, userPublicId: "11111111-1111-4111-8111-000000000007", fullName: "Mina Provider", verificationStatus: "SUSPENDED" },
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
  },
];

const catalogSummary = (svc) => {
  const reasons = [];
  if (svc.status !== "ACTIVE") reasons.push("CATALOG_INACTIVE");
  if (!svc.isPublished) reasons.push("CATALOG_UNPUBLISHED");
  if (!svc.category?.isActive) reasons.push("CATEGORY_INACTIVE");
  return {
    publicId: svc.publicId,
    name: svc.name,
    slug: svc.slug,
    status: svc.status,
    isPublished: svc.isPublished,
    category: svc.category ? { id: svc.category.id, name: svc.category.name, isActive: svc.category.isActive } : null,
    defaultPricing: { pricingType: svc.pricingType, price: svc.price, currency: svc.currency },
    eligibleForListings: reasons.length === 0,
    unavailableReasons: reasons,
  };
};

export function serviceCatalogBackend(initialItems = SERVICE_ITEMS, categories = CATEGORY_ITEMS, initialListings = { [SVC_ID_1]: LISTING_ITEMS }) {
  let items = initialItems.map((s) => ({ ...s }));
  const listings = Object.fromEntries(Object.entries(initialListings).map(([k, v]) => [k, v.map((l) => ({ ...l }))]));
  let nextNum = 10;
  const calls = { list: [], detail: [], create: [], update: [], status: [], publish: [], listings: [], decisions: [], authHeaders: [] };

  const handlers = [
    http.get(`${API}/admin/services/:publicId/listings`, ({ params, request }) => {
      const url = new URL(request.url);
      const status = url.searchParams.get("status");
      calls.listings.push({ publicId: params.publicId, query: Object.fromEntries(url.searchParams.entries()) });
      const svc = items.find((s) => s.publicId === params.publicId);
      if (!svc) {
        return HttpResponse.json({ success: false, message: "Service not found", code: "SERVICE_NOT_FOUND" }, { status: 404 });
      }
      let rows = listings[params.publicId] ?? [];
      if (status) rows = rows.filter((l) => l.status === status);
      return HttpResponse.json({
        success: true,
        message: "Provider listings",
        data: { service: catalogSummary(svc), items: rows, pagination: { page: 1, pageSize: 20, total: rows.length } },
      });
    }),

    http.post(`${API}/admin/service-listings/:id/decision`, async ({ params, request }) => {
      const body = await request.json();
      const id = Number(params.id);
      calls.decisions.push({ id, body });
      const key = Object.keys(listings).find((k) => listings[k].some((l) => l.id === id));
      if (!key) {
        return HttpResponse.json({ success: false, message: "Service listing not found", code: "LISTING_NOT_FOUND" }, { status: 404 });
      }
      const current = listings[key].find((l) => l.id === id);
      if (body.decision === "APPROVE" && current.status !== "PENDING_APPROVAL") {
        return HttpResponse.json(
          { success: false, message: `A ${current.status} listing cannot be changed with APPROVE`, code: "INVALID_LISTING_TRANSITION" },
          { status: 409 }
        );
      }
      const next =
        body.decision === "APPROVE"
          ? { ...current, status: "PUBLISHED", approval: { note: body.note ?? null, approvedAt: "2026-12-14T10:00:00.000Z", everApproved: true } }
          : { ...current, status: "REJECTED", approval: { ...current.approval, note: body.note } };
      listings[key] = listings[key].map((l) => (l.id === id ? next : l));
      return HttpResponse.json({ success: true, message: body.decision === "APPROVE" ? "Listing approved" : "Listing rejected", data: { listing: next } });
    }),

    http.get(`${API}/admin/service-categories`, () =>
      HttpResponse.json({
        success: true,
        message: "Service categories",
        data: { items: categories, pagination: { page: 1, pageSize: 100, total: categories.length } },
      })
    ),

    http.get(`${API}/admin/services`, ({ request }) => {
      calls.authHeaders.push(request.headers.get("authorization"));
      const url = new URL(request.url);
      const q = (url.searchParams.get("q") || "").trim().toLowerCase();
      const categoryId = url.searchParams.get("categoryId");
      const status = url.searchParams.get("status");
      const isPublished = url.searchParams.get("isPublished");
      const page = Number(url.searchParams.get("page") || "1");
      const pageSize = Number(url.searchParams.get("pageSize") || "20");
      calls.list.push(Object.fromEntries(url.searchParams.entries()));

      let filtered = items;
      if (q) filtered = filtered.filter((s) => s.name.toLowerCase().includes(q) || (s.description || "").toLowerCase().includes(q));
      if (categoryId) filtered = filtered.filter((s) => String(s.categoryId) === categoryId);
      if (status) filtered = filtered.filter((s) => s.status === status);
      if (isPublished === "true" || isPublished === "false") {
        const pub = isPublished === "true";
        filtered = filtered.filter((s) => s.isPublished === pub);
      }

      const start = (page - 1) * pageSize;
      return HttpResponse.json({
        success: true,
        message: "Services",
        data: { items: filtered.slice(start, start + pageSize), pagination: { page, pageSize, total: filtered.length } },
      });
    }),

    http.get(`${API}/admin/services/:publicId`, ({ params }) => {
      calls.detail.push(params.publicId);
      const found = items.find((s) => s.publicId === params.publicId);
      if (!found) {
        return HttpResponse.json({ success: false, message: "Service not found", code: "SERVICE_NOT_FOUND" }, { status: 404 });
      }
      return HttpResponse.json({ success: true, message: "Service", data: { service: found } });
    }),

    http.post(`${API}/admin/services`, async ({ request }) => {
      const body = await request.json();
      calls.create.push(body);
      const slug = body.slug || body.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      if (items.some((s) => s.slug === slug)) {
        return HttpResponse.json(
          { success: false, message: "A service with this slug already exists", code: "SERVICE_SLUG_EXISTS" },
          { status: 409 }
        );
      }
      const cat = categories.find((c) => Number(c.id) === Number(body.categoryId));
      const created = {
        publicId: `22222222-2222-4222-8222-0000000000${nextNum++}`,
        categoryId: Number(body.categoryId),
        category: cat ? { id: cat.id, name: cat.name, slug: cat.slug, isActive: cat.isActive } : undefined,
        name: body.name,
        slug,
        description: body.description ?? null,
        includedServices: Array.isArray(body.includedServices) ? body.includedServices : [],
        excludedServices: Array.isArray(body.excludedServices) ? body.excludedServices : [],
        additionalCharges: Array.isArray(body.additionalCharges) ? body.additionalCharges : [],
        termsAndConditions: body.termsAndConditions ?? null,
        serviceInstructions: body.serviceInstructions ?? null,
        imageUrl: body.imageUrl ?? null,
        pricingType: body.pricingType ?? "QUOTE",
        price: body.price ?? null,
        currency: body.currency ?? "INR",
        status: body.status ?? "ACTIVE",
        isPublished: false,
        publishedAt: null,
        createdAt: "2026-12-12T10:00:00.000Z",
        updatedAt: "2026-12-12T10:00:00.000Z",
      };
      items = [created, ...items];
      return HttpResponse.json({ success: true, message: "Service created", data: { service: created } }, { status: 201 });
    }),

    http.patch(`${API}/admin/services/:publicId`, async ({ params, request }) => {
      const body = await request.json();
      calls.update.push({ publicId: params.publicId, body });
      items = items.map((s) => (s.publicId === params.publicId ? { ...s, ...body } : s));
      const updated = items.find((s) => s.publicId === params.publicId);
      return HttpResponse.json({ success: true, message: "Service updated", data: { service: updated } });
    }),

    http.patch(`${API}/admin/services/:publicId/status`, async ({ params, request }) => {
      const body = await request.json();
      calls.status.push({ publicId: params.publicId, body });
      items = items.map((s) =>
        s.publicId === params.publicId
          ? { ...s, status: body.status, ...(body.status === "INACTIVE" ? { isPublished: false, publishedAt: null } : {}) }
          : s
      );
      const updated = items.find((s) => s.publicId === params.publicId);
      return HttpResponse.json({
        success: true,
        message: body.status === "ACTIVE" ? "Service activated" : "Service deactivated",
        data: { service: updated },
      });
    }),

    http.patch(`${API}/admin/services/:publicId/publish`, async ({ params, request }) => {
      const body = await request.json();
      calls.publish.push({ publicId: params.publicId, body });
      const current = items.find((s) => s.publicId === params.publicId);
      if (body.isPublished && current?.status !== "ACTIVE") {
        return HttpResponse.json(
          { success: false, message: "Inactive services cannot be published. Activate the service first.", code: "SERVICE_INACTIVE_CANNOT_PUBLISH" },
          { status: 400 }
        );
      }
      if (body.isPublished && !current?.category?.isActive) {
        return HttpResponse.json(
          { success: false, message: "Cannot publish a service under an inactive category", code: "CATEGORY_INACTIVE_CANNOT_PUBLISH" },
          { status: 400 }
        );
      }
      items = items.map((s) =>
        s.publicId === params.publicId
          ? { ...s, isPublished: body.isPublished, publishedAt: body.isPublished ? "2026-12-12T10:00:00.000Z" : null }
          : s
      );
      const updated = items.find((s) => s.publicId === params.publicId);
      return HttpResponse.json({
        success: true,
        message: body.isPublished ? "Service published" : "Service unpublished",
        data: { service: updated },
      });
    }),
  ];

  return { handlers, calls };
}

