import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { API, server } from "../msw/server";
import { SERVICE_ITEMS, SVC_ID_1, SVC_ID_2, serviceCatalogBackend } from "../msw/services";
import { renderWithProviders } from "../utils/render";
import { navigation } from "../utils/navigation";
import { ServicesView } from "@/features/services/ServicesView";
import { ServiceFormDialog } from "@/features/services/ServiceFormDialog";
import { ServiceDetailView } from "@/features/services/ServiceDetailView";
import { serviceFormSchema, toServicePayload } from "@/features/services/service-schema";
import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PERMISSIONS } from "@/constants/permissions";
import { clearAccessToken, setAccessToken } from "@/lib/auth/token-store";

vi.mock("next/navigation", async () => (await import("../utils/navigation")).navigationMock);

const session = vi.hoisted(() => ({ access: { permissions: [], isSuperAdmin: true } }));
vi.mock("@/features/auth/AdminSessionProvider", () => ({ useAdminAccess: () => session.access }));

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

beforeEach(() => {
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  session.access = { permissions: [], isSuperAdmin: true };
  navigation.reset("/dashboard/services", "");
  toasts.success.mockClear();
  toasts.error.mockClear();
});
afterEach(() => clearAccessToken());

describe("Service image upload", () => {
  const photo = () => new File(["photo"], "ac.png", { type: "image/png" });
  const edit = async (backend, uploadHandler) => {
    server.use(...backend.handlers, http.post(`${API}/admin/uploads/service-image`, uploadHandler));
    const user = userEvent.setup({ applyAccept: false });
    const service = SERVICE_ITEMS[0];
    renderWithProviders(<ServiceFormDialog open onOpenChange={() => {}} service={service} />);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: "Home Cleaning" });
    return { user, dialog };
  };

  it("uploads the chosen file on Save and stores its address; a failed save does not upload twice", async () => {
    const backend = serviceCatalogBackend();
    const uploads = [];
    const { user, dialog } = await edit(backend, async ({ request }) => {
      uploads.push([request.headers.get("content-type"), request.headers.get("authorization"), await request.text()]);
      return HttpResponse.json({ success: true, message: "ok", data: { url: "https://api.test/api/files/service-images/1.jpg" } }, { status: 201 });
    });
    expect(within(dialog).queryByPlaceholderText(/https:/)).toBeNull();
    expect(within(dialog).getByRole("img", { name: "Current service image" })).toHaveAttribute("src", SERVICE_ITEMS[0].imageUrl);
    await user.upload(within(dialog).getByLabelText("Service image"), photo());
    expect(within(dialog).getByText("ac.png")).toBeInTheDocument();
    expect(uploads).toHaveLength(0);
    server.use(http.patch(`${API}/admin/services/:publicId`, () => HttpResponse.json({ success: false, message: "Busy", code: "X" }, { status: 409 }), { once: true }));
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Busy");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(backend.calls.update).toHaveLength(1));
    expect(backend.calls.update[0].body.imageUrl).toBe("https://api.test/api/files/service-images/1.jpg");
    expect(uploads).toEqual([["image/png", "Bearer test-access-token", "photo"]]);
  });

  it("refuses a wrong or too large file, removes the image, and saves nothing when the upload fails", async () => {
    const backend = serviceCatalogBackend();
    const { user, dialog } = await edit(backend, () => HttpResponse.json({ success: false, message: "Upload failed", code: "STORAGE_FAILED" }, { status: 502 }));
    const input = within(dialog).getByLabelText("Service image");
    await user.upload(input, new File(["x"], "a.pdf", { type: "application/pdf" }));
    expect(within(dialog).getByText("Choose a JPG, PNG or WebP photo.")).toBeInTheDocument();
    const big = photo();
    Object.defineProperty(big, "size", { value: 16 * 1024 * 1024 });
    await user.upload(input, big);
    expect(within(dialog).getByText("The file is too large (maximum 15 MB).")).toBeInTheDocument();
    await user.upload(input, photo());
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Upload failed");
    expect(backend.calls.update).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Remove service image" }));
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(backend.calls.update[0]?.body.imageUrl).toBeNull());
  });
});

describe("Service Catalog UI", () => {
  it("loads services with bearer token and renders desktop table + mobile cards", async () => {
    const backend = serviceCatalogBackend();
    server.use(...backend.handlers);
    renderWithProviders(<ServicesView />);

    const table = await screen.findByRole("table", { name: "Services" });
    expect(within(table).getByRole("link", { name: "Full Home Deep Clean" })).toHaveAttribute(
      "href",
      `/dashboard/services/${SVC_ID_1}`
    );
    expect(within(table).getByText("INR 1499.00")).toBeInTheDocument();
    expect(within(table).getByText("Published")).toBeInTheDocument();
    expect(backend.calls.authHeaders[0]).toBe("Bearer test-access-token");
    expect(within(screen.getByRole("list", { name: "Services" })).getAllByRole("listitem")).toHaveLength(SERVICE_ITEMS.length);
  });

  it("supports search, category/status/publication filters, and sorting synced with URL", async () => {
    const backend = serviceCatalogBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServicesView />);
    await screen.findByRole("table", { name: "Services" });

    await user.type(screen.getByRole("searchbox", { name: "Search services" }), "Chimney{Enter}");
    await waitFor(() => expect(backend.calls.list.at(-1).q).toBe("Chimney"));

    await user.selectOptions(screen.getByRole("combobox", { name: "Status" }), "INACTIVE");
    await waitFor(() => expect(backend.calls.list.at(-1).status).toBe("INACTIVE"));

    await user.selectOptions(screen.getByRole("combobox", { name: "Publication" }), "false");
    await waitFor(() => expect(backend.calls.list.at(-1).isPublished).toBe("false"));

    await user.selectOptions(screen.getByRole("combobox", { name: "Sort" }), "name_asc");
    await waitFor(() => expect(backend.calls.list.at(-1).sort).toBe("name_asc"));
  });

  it("validates FIXED pricing, disables/omits price for FREE, and handles duplicate slug API error", async () => {
    const backend = serviceCatalogBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServicesView />);
    await screen.findByRole("table", { name: "Services" });

    await user.click(screen.getByRole("button", { name: "New Service" }));
    const dialog = await screen.findByRole("dialog");

    // Only active categories selectable on create (category 2 is Inactive)
    const catSelect = within(dialog).getByRole("combobox", { name: "Category" });
    expect(within(catSelect).queryByRole("option", { name: /Kitchen Deep Clean/ })).not.toBeInTheDocument();

    await user.type(within(dialog).getByLabelText("Name *"), "Consultation Call");
    await user.selectOptions(catSelect, "1");
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Pricing type" }), "FIXED");
    await user.click(within(dialog).getByRole("button", { name: "Create service" }));
    expect(await within(dialog).findByText("Price is required for FIXED services")).toBeInTheDocument();

    // Switch to FREE -> price disabled and omitted from payload
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Pricing type" }), "FREE");
    expect(within(dialog).getByLabelText(/Price/)).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "Create service" }));

    await waitFor(() => expect(backend.calls.create).toHaveLength(1));
    expect(backend.calls.create[0].pricingType).toBe("FREE");
    expect("price" in backend.calls.create[0]).toBe(false);
    expect(toasts.success).toHaveBeenCalledWith("Service created.");

    // Duplicate slug error
    await user.click(await screen.findByRole("button", { name: "New Service" }));
    const dupDialog = await screen.findByRole("dialog");
    await user.type(within(dupDialog).getByLabelText("Name *"), "Full Home Deep Clean");
    await user.selectOptions(within(dupDialog).getByRole("combobox", { name: "Category" }), "1");
    await user.click(within(dupDialog).getByRole("button", { name: "Create service" }));
    await waitFor(() => expect(within(dupDialog).getByRole("alert")).toHaveTextContent("slug already exists"));
  });

  it("handles detail page, status deactivation, and backend publish restriction error", async () => {
    const backend = serviceCatalogBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceDetailView publicId={SVC_ID_2} />);

    expect(await screen.findByRole("heading", { name: "Kitchen Chimney Service" })).toBeInTheDocument();

    // Try publishing an INACTIVE service -> backend returns 400 SERVICE_INACTIVE_CANNOT_PUBLISH
    await user.click(screen.getByRole("button", { name: "Publish" }));
    const alert = await screen.findByRole("alertdialog");
    await user.click(within(alert).getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(backend.calls.publish).toHaveLength(1));
    expect(toasts.error).toHaveBeenCalledWith("Inactive services cannot be published. Activate the service first.");

    // Activate service
    await user.click(screen.getByRole("button", { name: "Activate" }));
    const activateDialog = await screen.findByRole("alertdialog");
    await user.click(within(activateDialog).getByRole("button", { name: "Activate" }));
    await waitFor(() => expect(backend.calls.status[0]).toEqual({ publicId: SVC_ID_2, body: { status: "ACTIVE" } }));
    expect(toasts.success).toHaveBeenCalledWith("Service activated.");
  });

  it("enforces services.approve permission via PermissionGuard", async () => {
    session.access = { permissions: ["users.view"], isSuperAdmin: false };
    renderWithProviders(
      <PermissionGuard anyOf={[PERMISSIONS.SERVICES_APPROVE]}>
        <div>Protected Services Content</div>
      </PermissionGuard>
    );
    expect(screen.queryByText("Protected Services Content")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(navigation.router.replace).toHaveBeenCalledWith("/dashboard/access-denied?from=%2Fdashboard%2Fservices")
    );
  });

  it("edits FIXED and HOURLY services to FREE, clearing stale price and displaying Free", async () => {
    const hourlySvc = {
      ...SERVICE_ITEMS[0],
      publicId: "22222222-2222-4222-8222-000000000003",
      name: "Hourly Electrician",
      slug: "hourly-electrician",
      pricingType: "HOURLY",
      price: "250.00",
    };
    const backend = serviceCatalogBackend([SERVICE_ITEMS[0], hourlySvc]);
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServicesView />);

    const table = await screen.findByRole("table", { name: "Services" });

    // Edit FIXED service -> FREE
    await user.click(within(table).getByRole("button", { name: "Edit Full Home Deep Clean" }));
    let dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Pricing type" }), "FREE");
    expect(within(dialog).getByLabelText(/Price/)).toHaveValue("");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(backend.calls.update).toHaveLength(1));
    expect(backend.calls.update[0].body.pricingType).toBe("FREE");
    expect(backend.calls.update[0].body.price).toBeNull();

    // Edit HOURLY service -> FREE
    await user.click(await within(table).findByRole("button", { name: "Edit Hourly Electrician" }));
    dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Pricing type" }), "FREE");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(backend.calls.update).toHaveLength(2));
    expect(backend.calls.update[1].body.pricingType).toBe("FREE");
    expect(backend.calls.update[1].body.price).toBeNull();

    await waitFor(() => expect(within(table).getAllByText("Free").length).toBeGreaterThanOrEqual(2));
  });

  it("validates QUOTE, FIXED, HOURLY, negative prices, and currency payloads accurately", () => {
    // QUOTE with no price (create omits price; edit sends null)
    const quoteEmpty = serviceFormSchema.safeParse({
      name: "Custom Plumbing",
      categoryId: "1",
      slug: "",
      pricingType: "QUOTE",
      price: "",
      currency: "INR",
      status: "ACTIVE",
    });
    expect(quoteEmpty.success).toBe(true);
    expect("price" in toServicePayload(quoteEmpty.data, { isEdit: false })).toBe(false);
    expect(toServicePayload(quoteEmpty.data, { isEdit: true }).price).toBeNull();

    // QUOTE with valid non-negative price
    const quotePriced = serviceFormSchema.safeParse({
      name: "Custom Plumbing",
      categoryId: "1",
      slug: "",
      pricingType: "QUOTE",
      price: "199.5",
      currency: "inr",
      status: "ACTIVE",
    });
    expect(quotePriced.success).toBe(true);
    expect(toServicePayload(quotePriced.data).price).toBe("199.50");
    expect(toServicePayload(quotePriced.data).currency).toBe("INR");

    // QUOTE / FIXED / HOURLY reject negative price
    for (const pt of ["QUOTE", "FIXED", "HOURLY"]) {
      const neg = serviceFormSchema.safeParse({
        name: "Test",
        categoryId: "1",
        slug: "",
        pricingType: pt,
        price: "-50",
        currency: "INR",
        status: "ACTIVE",
      });
      expect(neg.success).toBe(false);
    }

    // HOURLY requires price
    const hourlyMissing = serviceFormSchema.safeParse({
      name: "Test",
      categoryId: "1",
      slug: "",
      pricingType: "HOURLY",
      price: "",
      currency: "INR",
      status: "ACTIVE",
    });
    expect(hourlyMissing.success).toBe(false);

    // Currency must be 3 letters
    const badCurrency = serviceFormSchema.safeParse({
      name: "Test",
      categoryId: "1",
      slug: "",
      pricingType: "FREE",
      price: "",
      currency: "IN",
      status: "ACTIVE",
    });
    expect(badCurrency.success).toBe(false);
  });

  it("creates a service with all five detail fields including add, reorder, and remove", async () => {
    const backend = serviceCatalogBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup({ delay: null });
    renderWithProviders(<ServicesView />);
    await screen.findByRole("table", { name: "Services" });

    await user.click(screen.getByRole("button", { name: "New Service" }));
    const dialog = await screen.findByRole("dialog");

    await user.type(within(dialog).getByLabelText("Name *"), "AC Servicing Pro");
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Category" }), "1");
    await user.type(within(dialog).getByLabelText("Description"), "Full split AC servicing");

    // Included Services: add 3, remove 1, reorder remaining 2
    await user.click(within(dialog).getByRole("button", { name: "Add included task" }));
    await user.click(within(dialog).getByRole("button", { name: "Add included task" }));
    await user.click(within(dialog).getByRole("button", { name: "Add included task" }));
    await user.type(within(dialog).getByLabelText("Included Services item 1"), "AC inspection");
    await user.type(within(dialog).getByLabelText("Included Services item 2"), "Temporary item");
    await user.type(within(dialog).getByLabelText("Included Services item 3"), "Filter cleaning");
    await user.click(within(dialog).getByRole("button", { name: "Remove Included Services item 2" }));
    await user.click(within(dialog).getByRole("button", { name: "Move Included Services item 2 up" }));

    // Excluded Services: add 2, remove 1
    await user.click(within(dialog).getByRole("button", { name: "Add excluded task" }));
    await user.click(within(dialog).getByRole("button", { name: "Add excluded task" }));
    await user.type(within(dialog).getByLabelText("Excluded Services item 1"), "Spare parts");
    await user.type(within(dialog).getByLabelText("Excluded Services item 2"), "Unneeded item");
    await user.click(within(dialog).getByRole("button", { name: "Remove Excluded Services item 2" }));

    // Additional Charges: add 2 (one with description, one without)
    await user.click(within(dialog).getByRole("button", { name: "Add charge" }));
    await user.click(within(dialog).getByRole("button", { name: "Add charge" }));
    await user.type(within(dialog).getByLabelText("Additional charge 1 title"), "Gas Refill");
    await user.type(within(dialog).getByLabelText("Additional charge 1 description"), "Gas refill is charged separately");
    await user.type(within(dialog).getByLabelText("Additional charge 2 title"), "Copper Pipe");

    await user.type(within(dialog).getByLabelText("Terms & Conditions"), "Warranty applies for 30 days on labour.");
    await user.type(within(dialog).getByLabelText("Service Instructions"), "Keep balcony accessible.");

    await user.click(within(dialog).getByRole("button", { name: "Create service" }));

    await waitFor(() => expect(backend.calls.create).toHaveLength(1));
    expect(backend.calls.create[0]).toMatchObject({
      name: "AC Servicing Pro",
      description: "Full split AC servicing",
      includedServices: ["Filter cleaning", "AC inspection"],
      excludedServices: ["Spare parts"],
      additionalCharges: [
        { title: "Gas Refill", description: "Gas refill is charged separately" },
        { title: "Copper Pipe", description: null },
      ],
      termsAndConditions: "Warranty applies for 30 days on labour.",
      serviceInstructions: "Keep balcony accessible.",
    });
    expect(toasts.success).toHaveBeenCalledWith("Service created.");
  });

  it("populates saved detail fields on edit and persists updates", async () => {
    const backend = serviceCatalogBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServicesView />);
    const table = await screen.findByRole("table", { name: "Services" });

    await user.click(within(table).getByRole("button", { name: "Edit Full Home Deep Clean" }));
    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByLabelText("Included Services item 1")).toHaveValue("Floor scrubbing");
    expect(within(dialog).getByLabelText("Included Services item 2")).toHaveValue("Bathroom sanitization");
    expect(within(dialog).getByLabelText("Excluded Services item 1")).toHaveValue("External window glass");
    expect(within(dialog).getByLabelText("Additional charge 1 title")).toHaveValue("Balcony Deep Clean");
    expect(within(dialog).getByLabelText("Terms & Conditions")).toHaveValue(
      "Customer must provide water and electricity access."
    );
    expect(within(dialog).getByLabelText("Service Instructions")).toHaveValue("Clear fragile items before the team arrives.");

    await user.click(within(dialog).getByRole("button", { name: "Remove Excluded Services item 2" }));
    await user.clear(within(dialog).getByLabelText("Service Instructions"));
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(backend.calls.update).toHaveLength(1));
    expect(backend.calls.update[0].body.excludedServices).toEqual(["External window glass"]);
    expect(backend.calls.update[0].body.serviceInstructions).toBeNull();
    expect(toasts.success).toHaveBeenCalledWith("Service updated.");
  });

  it("shows validation errors for invalid detail items without losing entered data and handles API failure", async () => {
    const backend = serviceCatalogBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup({ delay: null });
    renderWithProviders(<ServicesView />);
    await screen.findByRole("table", { name: "Services" });

    await user.click(screen.getByRole("button", { name: "New Service" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name *"), "Full Home Deep Clean");
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Category" }), "1");

    // Empty included item and empty additional charge title trigger client validation
    await user.click(within(dialog).getByRole("button", { name: "Add included task" }));
    await user.click(within(dialog).getByRole("button", { name: "Add charge" }));
    await user.type(within(dialog).getByLabelText("Terms & Conditions"), "Keep these terms");
    await user.click(within(dialog).getByRole("button", { name: "Create service" }));

    expect(await within(dialog).findByText("Item cannot be empty")).toBeInTheDocument();
    expect(within(dialog).getByText("Title is required")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Terms & Conditions")).toHaveValue("Keep these terms");

    // Fix invalid fields, trigger duplicate slug API error (409), verify data stays intact
    await user.type(within(dialog).getByLabelText("Included Services item 1"), "Vacuuming");
    await user.type(within(dialog).getByLabelText("Additional charge 1 title"), "Parking");
    await user.click(within(dialog).getByRole("button", { name: "Create service" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("slug already exists");
    expect(within(dialog).getByLabelText("Terms & Conditions")).toHaveValue("Keep these terms");
    expect(within(dialog).getByLabelText("Included Services item 1")).toHaveValue("Vacuuming");
  });

  it("renders all six service detail sections and empty states in ServiceDetailView", async () => {
    const backend = serviceCatalogBackend();
    server.use(...backend.handlers);

    const { unmount } = renderWithProviders(<ServiceDetailView publicId={SVC_ID_1} />);
    expect(await screen.findByText("Complete home sanitization")).toBeInTheDocument();
    expect(screen.getByText("Floor scrubbing")).toBeInTheDocument();
    expect(screen.getByText("External window glass")).toBeInTheDocument();
    expect(screen.getByText("Balcony Deep Clean")).toBeInTheDocument();
    expect(screen.getByText("Charged separately for large balconies")).toBeInTheDocument();
    expect(screen.getByText("Customer must provide water and electricity access.")).toBeInTheDocument();
    expect(screen.getByText("Clear fragile items before the team arrives.")).toBeInTheDocument();
    unmount();

    renderWithProviders(<ServiceDetailView publicId={SVC_ID_2} />);
    expect(await screen.findByText("Oil and grease removal")).toBeInTheDocument();
    expect(screen.getByText("No included services specified.")).toBeInTheDocument();
    expect(screen.getByText("No excluded services specified.")).toBeInTheDocument();
    expect(screen.getByText("No additional charges specified.")).toBeInTheDocument();
    expect(screen.getByText("No terms and conditions specified.")).toBeInTheDocument();
    expect(screen.getByText("No service instructions specified.")).toBeInTheDocument();
  });

  it("enforces services.approve permission for ServiceDetailView", async () => {
    session.access = { permissions: ["users.view"], isSuperAdmin: false };
    renderWithProviders(
      <PermissionGuard anyOf={[PERMISSIONS.SERVICES_APPROVE]}>
        <ServiceDetailView publicId={SVC_ID_1} />
      </PermissionGuard>
    );
    expect(screen.queryByText("Complete home sanitization")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(navigation.router.replace).toHaveBeenCalledWith(expect.stringMatching(/^\/dashboard\/access-denied/))
    );
  });
});

