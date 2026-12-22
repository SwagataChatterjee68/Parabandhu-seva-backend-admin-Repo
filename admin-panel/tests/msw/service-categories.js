import { http, HttpResponse } from "msw";
import { API } from "./server";

export const CATEGORY_ITEMS = [
  {
    id: 1,
    parentId: null,
    categoryType: "SERVICE",
    name: "Home Cleaning",
    slug: "home-cleaning",
    description: "Residential cleaning services",
    sortOrder: 1,
    isActive: true,
  },
  {
    id: 2,
    parentId: 1,
    categoryType: "SERVICE",
    name: "Kitchen Deep Clean",
    slug: "kitchen-deep-clean",
    description: null,
    sortOrder: 2,
    isActive: false,
  },
];

export function serviceCategoriesBackend(initialItems = CATEGORY_ITEMS) {
  let items = initialItems.map((c) => ({ ...c }));
  let nextId = 10;
  const calls = { list: [], create: [], update: [], status: [], remove: [], authHeaders: [] };

  const handlers = [
    http.get(`${API}/admin/service-categories`, ({ request }) => {
      calls.authHeaders.push(request.headers.get("authorization"));
      const url = new URL(request.url);
      const q = (url.searchParams.get("q") || "").trim().toLowerCase();
      const isActive = url.searchParams.get("isActive");
      const page = Number(url.searchParams.get("page") || "1");
      const pageSize = Number(url.searchParams.get("pageSize") || "20");
      calls.list.push(Object.fromEntries(url.searchParams.entries()));

      let filtered = items;
      if (q) {
        filtered = filtered.filter((c) => c.name.toLowerCase().includes(q) || c.slug.toLowerCase().includes(q));
      }
      if (isActive === "true" || isActive === "false") {
        const flag = isActive === "true";
        filtered = filtered.filter((c) => c.isActive === flag);
      }

      const start = (page - 1) * pageSize;
      return HttpResponse.json({
        success: true,
        message: "Service categories",
        data: {
          items: filtered.slice(start, start + pageSize),
          pagination: { page, pageSize, total: filtered.length },
        },
      });
    }),

    http.post(`${API}/admin/service-categories`, async ({ request }) => {
      const body = await request.json();
      calls.create.push(body);
      if (body.slug && items.some((c) => c.slug === body.slug)) {
        return HttpResponse.json(
          { success: false, message: "A SERVICE category with this slug already exists", code: "CATEGORY_SLUG_EXISTS" },
          { status: 409 }
        );
      }
      const created = {
        id: nextId++,
        parentId: body.parentId ?? null,
        categoryType: "SERVICE",
        name: body.name,
        slug: body.slug || body.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        description: body.description ?? null,
        sortOrder: body.sortOrder ?? 0,
        isActive: body.isActive ?? true,
      };
      items = [...items, created];
      return HttpResponse.json({ success: true, message: "Service category created", data: { category: created } }, { status: 201 });
    }),

    http.patch(`${API}/admin/service-categories/:id`, async ({ params, request }) => {
      const id = Number(params.id);
      const body = await request.json();
      calls.update.push({ id, body });
      if (body.slug && items.some((c) => c.slug === body.slug && c.id !== id)) {
        return HttpResponse.json(
          { success: false, message: "A SERVICE category with this slug already exists", code: "CATEGORY_SLUG_EXISTS" },
          { status: 409 }
        );
      }
      items = items.map((c) => (c.id === id ? { ...c, ...body } : c));
      const updated = items.find((c) => c.id === id);
      return HttpResponse.json({ success: true, message: "Service category updated", data: { category: updated } });
    }),

    http.patch(`${API}/admin/service-categories/:id/status`, async ({ params, request }) => {
      const id = Number(params.id);
      const body = await request.json();
      calls.status.push({ id, body });
      items = items.map((c) => (c.id === id ? { ...c, isActive: body.isActive } : c));
      const updated = items.find((c) => c.id === id);
      return HttpResponse.json({
        success: true,
        message: body.isActive ? "Service category activated" : "Service category deactivated",
        data: { category: updated },
      });
    }),

    http.delete(`${API}/admin/service-categories/:id`, ({ params }) => {
      const id = Number(params.id);
      calls.remove.push(id);
      if (id === 1) {
        return HttpResponse.json(
          {
            success: false,
            message: "Cannot delete a category that has associated services or child categories. Deactivate it instead.",
            code: "CATEGORY_IN_USE",
          },
          { status: 409 }
        );
      }
      items = items.filter((c) => c.id !== id);
      return HttpResponse.json({ success: true, message: "Service category deleted", data: { id, deleted: true } });
    }),
  ];

  return { handlers, calls };
}

