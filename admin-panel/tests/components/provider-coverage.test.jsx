import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { API, server } from "../msw/server";
import { USER_ID, requestDetail, usersBackend } from "../msw/users";
import { DEFAULT_COVERAGE, coverageBackend, radiusConflictBody } from "../msw/provider-coverage";
import { renderWithProviders } from "../utils/render";
import { navigation } from "../utils/navigation";
import { NAV_GROUPS, NAV_ITEMS } from "@/constants/navigation";
import { metadata as settingsMetadata } from "@/app/dashboard/provider-coverage-settings/page";
import { ProviderCoverageSettingsView } from "@/features/provider-coverage-settings/ProviderCoverageSettingsView";
import { coverageSettingsFormSchema, describeChanges, toFormValues, toRequestBody } from "@/features/provider-coverage-settings/settings-schema";
import { effectiveCentre, formatBaseAddress, parseRadiusConflict, radiusStatus } from "@/features/provider-coverage/coverage-helpers";
import { correctionSchema } from "@/features/provider-coverage/RadiusCorrectionDialog";
import { RoleRequestDetailView } from "@/features/role-requests/RoleRequestDetailView";
import { ServiceListingDetailView } from "@/features/service-listings/ServiceListingDetailView";
import { PendingApprovalsView } from "@/features/service-listings/PendingApprovalsView";
import { ApiRequestError } from "@/lib/api/client";
import { clearAccessToken, setAccessToken } from "@/lib/auth/token-store";

vi.mock("next/navigation", async () => (await import("../utils/navigation")).navigationMock);

const session = vi.hoisted(() => ({ access: { permissions: [], isSuperAdmin: true } }));
vi.mock("@/features/auth/AdminSessionProvider", () => ({ useAdminAccess: () => session.access }));

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

const SUPER = { permissions: [], isSuperAdmin: true };
const SERVICES_ONLY = { permissions: ["services.approve"], isSuperAdmin: false };
const REVIEWER = { permissions: ["roles.review", "services.approve"], isSuperAdmin: false };
const REVIEW_ONLY = { permissions: ["roles.review"], isSuperAdmin: false };

const SVC_AC = "22222222-2222-4222-8222-0000000000a1";
const SVC_PLUMB = "22222222-2222-4222-8222-0000000000a2";
const PROVIDER_ID = "11111111-1111-4111-8111-000000000005";

beforeEach(() => {
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  session.access = SUPER;
  navigation.reset("/dashboard/provider-coverage-settings", "");
  toasts.success.mockClear();
  toasts.error.mockClear();
});
afterEach(() => clearAccessToken());

/** Fills a text input (clears it first). */
async function fill(user, input, value) {
  await user.clear(input);
  if (value !== "") await user.type(input, value);
}

// ---------------------------------------------------------------------------
describe("Provider coverage: helpers (pure)", () => {
  const parse = (v) => coverageSettingsFormSchema.safeParse({ ...toFormValues(DEFAULT_COVERAGE), ...v });

  it("form rules match the backend: radius > 0, <= 200, 2 decimals; areas 0-20; default <= max", () => {
    expect(parse({}).success).toBe(true);
    expect(parse({ defaultRadiusKm: "7.25", maxRadiusKm: "199.99" }).success).toBe(true);
    expect(parse({ maxRadiusKm: "0" }).success).toBe(false);
    expect(parse({ maxRadiusKm: "200.01" }).success).toBe(false);
    expect(parse({ maxRadiusKm: "12.345" }).success).toBe(false);
    expect(parse({ maxRadiusKm: "-5" }).success).toBe(false);
    expect(parse({ maxRadiusKm: "" }).success).toBe(false);
    expect(parse({ maxAreasPerListing: "0" }).success).toBe(true);
    expect(parse({ maxAreasPerListing: "20" }).success).toBe(true);
    expect(parse({ maxAreasPerListing: "21" }).success).toBe(false);
    expect(parse({ maxAreasPerListing: "2.5" }).success).toBe(false);
    // default equal to max is allowed; greater is not (and the error is on the default field)
    expect(parse({ defaultRadiusKm: "50", maxRadiusKm: "50.00" }).success).toBe(true);
    const bad = parse({ defaultRadiusKm: "60", maxRadiusKm: "50" });
    expect(bad.success).toBe(false);
    expect(bad.error.issues[0].path).toEqual(["defaultRadiusKm"]);
  });

  it("builds the PUT body with numbers and lists the changes", () => {
    expect(toRequestBody({ defaultRadiusKm: "8", maxRadiusKm: "40.5", maxAreasPerListing: "3", allowProviderCoverageUpdatesAfterApproval: false })).toEqual({
      defaultRadiusKm: 8,
      maxRadiusKm: 40.5,
      maxAreasPerListing: 3,
      allowProviderCoverageUpdatesAfterApproval: false,
    });
    expect(describeChanges(DEFAULT_COVERAGE, { ...DEFAULT_COVERAGE, maxRadiusKm: 40, allowProviderCoverageUpdatesAfterApproval: false })).toEqual([
      { key: "maxRadiusKm", label: "Maximum Provider Coverage Radius", from: "50 km", to: "40 km" },
      { key: "allowProviderCoverageUpdatesAfterApproval", label: "Allow Provider Coverage Updates After Approval", from: "Allowed", to: "Not allowed" },
    ]);
  });

  it("reads the approval 409 and ignores other errors", () => {
    const err = new ApiRequestError({ status: 409, ...radiusConflictBody([{ servicePublicId: SVC_AC, serviceName: "AC Repair", savedRadiusKm: 60, source: "REQUESTED_SERVICE" }]) });
    expect(parseRadiusConflict(err)).toMatchObject({ maxRadiusKm: 50, services: [{ servicePublicId: SVC_AC, serviceName: "AC Repair", savedRadiusKm: 60, maxRadiusKm: 50 }] });
    expect(parseRadiusConflict(new ApiRequestError({ status: 409, code: "INVALID_TRANSITION", message: "x" }))).toBeNull();
    // the correction endpoint's 400 with the same code is a validation error, not an approval conflict
    expect(parseRadiusConflict(new ApiRequestError({ status: 400, code: "COVERAGE_RADIUS_ABOVE_MAXIMUM", message: "x" }))).toBeNull();
  });

  it("radius status, coverage centre and address", () => {
    expect(radiusStatus(60, 50).key).toBe("ABOVE_MAXIMUM");
    expect(radiusStatus(50, 50).key).toBe("WITHIN_MAXIMUM");
    expect(radiusStatus(null, 50).key).toBe("DEFAULT");
    expect(radiusStatus(10, null).key).toBe("UNKNOWN");
    expect(effectiveCentre({ latitude: "22.5", longitude: "88.3" }, { baseLatitude: 1, baseLongitude: 2 })).toBe("LISTING");
    expect(effectiveCentre({ latitude: null, longitude: null }, { baseLatitude: 1, baseLongitude: 2 })).toBe("BASE_LOCATION");
    expect(effectiveCentre({}, {})).toBeNull();
    expect(formatBaseAddress({ baseLocality: "Salt Lake", baseCity: "Kolkata", baseState: "West Bengal", basePostalCode: "700091", baseCountryCode: "IN" })).toBe(
      "Salt Lake, Kolkata, West Bengal 700091, IN"
    );
  });

  it("correction form never accepts a radius above the current maximum (no capping)", () => {
    const ok = (v, max) => correctionSchema(max).safeParse({ coverageRadiusKm: v, note: "" }).success;
    expect(ok("50", 50)).toBe(true);
    expect(ok("50.01", 50)).toBe(false);
    expect(ok("150", null)).toBe(true); // maximum unknown: the backend checks it
    expect(ok("201", null)).toBe(false);
    expect(ok("0", 50)).toBe(false);
  });

  it("sidebar: separate item under Service Management, next to the search configuration", () => {
    const group = NAV_GROUPS.find((g) => g.key === "services");
    const keys = group.items.map((i) => i.key);
    expect(keys).toContain("provider-coverage-settings");
    expect(keys).toContain("service-discovery-settings");
    expect(NAV_ITEMS.find((i) => i.key === "provider-coverage-settings")).toMatchObject({
      label: "Provider Coverage Settings",
      href: "/dashboard/provider-coverage-settings",
      permissions: ["services.approve"],
      available: true,
    });
    expect(NAV_ITEMS.find((i) => i.key === "service-discovery-settings").label).toBe("Service Provider Search Configuration");
    expect(settingsMetadata.title).toBe("Provider Coverage Settings");
  });
});

// ---------------------------------------------------------------------------
describe("Provider Coverage Settings page", () => {
  const field = (name) => screen.getByLabelText(name);

  it("loads and shows the saved values", async () => {
    const backend = coverageBackend({ stored: { defaultRadiusKm: 8, maxRadiusKm: 40, maxAreasPerListing: 3, allowProviderCoverageUpdatesAfterApproval: false } });
    server.use(...backend.handlers);
    renderWithProviders(<ProviderCoverageSettingsView />);

    expect(await screen.findByRole("heading", { name: "Provider Coverage Settings" })).toBeInTheDocument();
    expect(field("Default Provider Coverage Radius")).toHaveValue("8");
    expect(field("Maximum Provider Coverage Radius")).toHaveValue("40");
    expect(field("Maximum Additional Service Areas per Listing")).toHaveValue("3");
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(screen.getByText("Saved")).toBeInTheDocument();
    expect(screen.getByText(/Last saved .* by Asha Roy\./)).toBeInTheDocument();
    expect(screen.getByText("Approval is refused while a saved radius is above maxRadiusKm.")).toBeInTheDocument();
    // kept apart from the customer search radius page, with a link to it
    expect(screen.getByRole("link", { name: "Service Provider Search Configuration" })).toHaveAttribute("href", "/dashboard/service-discovery-settings");
  });

  it("shows the defaults (10 km / 50 km / 5 / allowed) when nothing is saved", async () => {
    server.use(...coverageBackend().handlers);
    renderWithProviders(<ProviderCoverageSettingsView />);
    await screen.findByRole("heading", { name: "Provider Coverage Settings" });
    expect(field("Default Provider Coverage Radius")).toHaveValue("10");
    expect(field("Maximum Provider Coverage Radius")).toHaveValue("50");
    expect(field("Maximum Additional Service Areas per Listing")).toHaveValue("5");
    expect(screen.getByRole("checkbox")).toBeChecked();
    expect(screen.getByText("Using default values")).toBeInTheDocument();
    expect(screen.getByText("Not saved yet: the default values are in use.")).toBeInTheDocument();
  });

  it("Super Admin: confirms the changes, saves with the version and shows feedback", async () => {
    const backend = coverageBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ProviderCoverageSettingsView />);
    await screen.findByRole("heading", { name: "Provider Coverage Settings" });

    const save = screen.getByRole("button", { name: "Save settings" });
    expect(save).toBeDisabled(); // nothing changed yet
    await fill(user, field("Maximum Provider Coverage Radius"), "40");
    await user.click(screen.getByRole("checkbox"));
    await user.click(save);

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/Maximum Provider Coverage Radius:/).closest("li")).toHaveTextContent("50 km → 40 km");
    expect(within(dialog).getByText(/Allow Provider Coverage Updates After Approval:/).closest("li")).toHaveTextContent("Allowed → Not allowed");
    expect(backend.calls.put).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Provider Coverage Settings saved."));
    expect(backend.calls.put).toEqual([
      { defaultRadiusKm: 10, maxRadiusKm: 40, maxAreasPerListing: 5, allowProviderCoverageUpdatesAfterApproval: false, expectedVersion: "default" },
    ]);
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(field("Maximum Provider Coverage Radius")).toHaveValue("40");
  });

  it("checks default <= maximum and other limits beside the fields, without saving", async () => {
    const backend = coverageBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ProviderCoverageSettingsView />);
    await screen.findByRole("heading", { name: "Provider Coverage Settings" });

    await fill(user, field("Default Provider Coverage Radius"), "60");
    await fill(user, field("Maximum Additional Service Areas per Listing"), "25");
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    expect(await screen.findByText("The default radius cannot be greater than the maximum radius")).toBeInTheDocument();
    expect(field("Default Provider Coverage Radius")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Must be at most 20")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(backend.calls.put).toHaveLength(0);

    await fill(user, field("Default Provider Coverage Radius"), "10");
    await fill(user, field("Maximum Additional Service Areas per Listing"), "5");
    await fill(user, field("Maximum Provider Coverage Radius"), "250");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("Maximum radius must be at most 200 km")).toBeInTheDocument();
  });

  it("backend validation errors are shown on the field", async () => {
    const backend = coverageBackend({
      putError: {
        status: 400,
        body: { message: "Invalid provider coverage settings", code: "VALIDATION_ERROR", details: [{ field: "maxRadiusKm", message: "maxRadiusKm can have at most 2 decimal places" }] },
      },
    });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ProviderCoverageSettingsView />);
    await screen.findByRole("heading", { name: "Provider Coverage Settings" });

    await fill(user, field("Maximum Provider Coverage Radius"), "45");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save" }));

    expect(await screen.findByText("maxRadiusKm can have at most 2 decimal places")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Invalid provider coverage settings");
    expect(toasts.error).toHaveBeenCalledWith("Invalid provider coverage settings");
  });

  it("a save after someone else's change gets 409 and offers to reload", async () => {
    const backend = coverageBackend({ changedElsewhere: true });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ProviderCoverageSettingsView />);
    await screen.findByRole("heading", { name: "Provider Coverage Settings" });

    await fill(user, field("Maximum Provider Coverage Radius"), "45");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("changed by someone else");
    expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();
    await user.click(within(alert).getByRole("button", { name: "Reload current settings" }));

    await waitFor(() => expect(field("Maximum Provider Coverage Radius")).toHaveValue("30"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(backend.calls.get).toBe(2);
  });

  it("is read-only for admins who are not Super Admin", async () => {
    session.access = SERVICES_ONLY;
    server.use(...coverageBackend({ canEdit: false }).handlers);
    renderWithProviders(<ProviderCoverageSettingsView />);
    await screen.findByRole("heading", { name: "Provider Coverage Settings" });

    expect(screen.getByRole("note")).toHaveTextContent("Only a Super Admin can change them.");
    expect(field("Maximum Provider Coverage Radius")).toBeDisabled();
    expect(field("Default Provider Coverage Radius")).toBeDisabled();
    expect(screen.getByRole("checkbox")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save settings" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use default values" })).not.toBeInTheDocument();
  });

  it("stays read-only when the server says canEdit is false, even for a Super Admin session", async () => {
    server.use(...coverageBackend({ canEdit: false }).handlers);
    renderWithProviders(<ProviderCoverageSettingsView />);
    await screen.findByRole("heading", { name: "Provider Coverage Settings" });
    expect(screen.queryByRole("button", { name: "Save settings" })).not.toBeInTheDocument();
  });

  it("warns when the saved value was invalid and the defaults are in use", async () => {
    server.use(...coverageBackend({ invalidStoredValue: [{ field: "defaultRadiusKm", message: "defaultRadiusKm cannot be greater than maxRadiusKm" }] }).handlers);
    renderWithProviders(<ProviderCoverageSettingsView />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The saved coverage settings were invalid");
    expect(alert).toHaveTextContent("defaultRadiusKm cannot be greater than maxRadiusKm");
  });

  it("loading, then an error with a working retry", async () => {
    let fail = true;
    const backend = coverageBackend();
    server.use(
      http.get(`${API}/admin/settings/provider-coverage`, () =>
        fail ? HttpResponse.json({ success: false, message: "Something failed on the server", code: "INTERNAL_ERROR" }, { status: 500 }) : undefined
      ),
      ...backend.handlers
    );
    const user = userEvent.setup();
    const { container } = renderWithProviders(<ProviderCoverageSettingsView />);
    expect(container.querySelector("[data-slot=skeleton]")).not.toBeNull();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load the Provider Coverage Settings");
    fail = false;
    await user.click(within(alert).getByRole("button", { name: /try again/i }));
    expect(await screen.findByRole("heading", { name: "Provider Coverage Settings" })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
const providerProfile = (over = {}) => ({
  headline: "AC technician",
  baseLatitude: 22.5726,
  baseLongitude: 88.3639,
  baseLocality: "Salt Lake",
  baseCity: "Kolkata",
  baseDistrict: "North 24 Parganas",
  baseState: "West Bengal",
  basePostalCode: "700091",
  baseCountryCode: "IN",
  requestedServices: [
    { publicId: SVC_AC, name: "AC Repair", coverageRadiusKm: 60 },
    { publicId: SVC_PLUMB, name: "Plumbing", coverageRadiusKm: null },
  ],
  ...over,
});

function providerRequestBackend({ profile = providerProfile(), decide } = {}) {
  let current = profile;
  const users = usersBackend({
    request: () => ({ ...requestDetail({ roleKey: "SERVICE_PROVIDER" }), profile: current }),
    ...(decide ? { decide } : {}),
  });
  return {
    handlers: users.handlers,
    calls: users.calls,
    setProfile: (next) => {
      current = next;
    },
  };
}

describe("Provider Coverage overview on a provider role request", () => {
  const card = async () => (await screen.findByText("Provider Coverage Overview")).closest("[data-slot=card]");

  it("shows the Base Location, each service's radius against the maximum, the limits and the areas notice", async () => {
    server.use(...providerRequestBackend().handlers, ...coverageBackend().handlers);
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="SERVICE_PROVIDER" />);
    const section = await card();

    expect(within(section).getByText("Salt Lake, Kolkata, North 24 Parganas, West Bengal 700091, IN")).toBeInTheDocument();
    expect(within(section).getByText("22.5726, 88.3639")).toBeInTheDocument();

    const summary = await within(section).findByLabelText("Current coverage limits");
    expect(summary).toHaveTextContent("Default radius10 km");
    expect(summary).toHaveTextContent("Maximum radius50 km");
    expect(summary).toHaveTextContent("Additional areas per listing5");
    expect(summary).toHaveTextContent("Provider changes after approvalAllowed");

    const list = within(section).getByRole("list", { name: "Requested services coverage" });
    const ac = within(list).getByText("AC Repair").closest("li");
    expect(ac).toHaveTextContent("Requested radius 60 km · maximum 50 km");
    expect(within(ac).getByText("Above maximum")).toBeInTheDocument();
    const plumbing = within(list).getByText("Plumbing").closest("li");
    expect(plumbing).toHaveTextContent("Uses default radius (10 km)");
    expect(within(plumbing).getByText("Uses default radius")).toBeInTheDocument();
  });

  it("empty states: no Base Location and no services", async () => {
    const profile = { headline: "New", requestedServices: [], baseLatitude: null, baseLongitude: null };
    const emptyOverview = {
      provider: { userPublicId: USER_ID, fullName: "Asha", displayName: null, accountStatus: "ACTIVE", verificationStatus: "PENDING" },
      baseLocation: { isSet: false, latitude: null, longitude: null },
      settings: { defaultRadiusKm: 10, maxRadiusKm: 50, maxAreasPerListing: 5, allowProviderCoverageUpdatesAfterApproval: true },
      listings: [],
      pagination: { page: 1, pageSize: 20, total: 0 },
      requestedServices: [],
      providerWideServiceAreas: { source: "LEGACY_PROVIDER_WIDE", count: 0, items: [] },
    };
    server.use(...providerRequestBackend({ profile }).handlers, ...coverageBackend({ overview: emptyOverview }).handlers);
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="SERVICE_PROVIDER" />);
    const section = await card();
    expect(within(section).getByText("No Base Location has been set for this provider.")).toBeInTheDocument();
    expect(within(section).getByText("No requested services")).toBeInTheDocument();
    expect(within(section).getByText(/Without either, customers find the listing only inside its Additional Service Areas/)).toBeInTheDocument();
  });

  it("is not shown for other roles", async () => {
    server.use(...usersBackend().handlers);
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="RIDER" />);
    await screen.findByRole("heading", { name: "Rider request" });
    expect(screen.queryByText("Provider Coverage Overview")).not.toBeInTheDocument();
  });

  it("limits: error with retry, and a message (no request) without services.approve", async () => {
    let failing = true;
    server.use(
      http.get(`${API}/admin/settings/provider-coverage`, () =>
        failing ? HttpResponse.json({ success: false, message: "boom", code: "INTERNAL_ERROR" }, { status: 500 }) : undefined
      ),
      ...providerRequestBackend().handlers,
      ...coverageBackend().handlers
    );
    const user = userEvent.setup();
    const view = renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="SERVICE_PROVIDER" />);
    const section = await card();
    const alert = await within(section).findByRole("alert");
    expect(alert).toHaveTextContent("Could not load the current coverage limits.");
    failing = false;
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await within(section).findByLabelText("Current coverage limits")).toBeInTheDocument();
    view.unmount();

    session.access = REVIEW_ONLY;
    const coverage = coverageBackend();
    server.use(...providerRequestBackend().handlers, ...coverage.handlers);
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="SERVICE_PROVIDER" />);
    const section2 = await card();
    expect(await within(section2).findByLabelText("Current coverage limits")).toBeInTheDocument();
    expect(coverage.calls.get).toBe(0);
    expect(coverage.calls.overview).toHaveLength(1);
    // roles.review can still correct a radius
    expect(within(section2).getAllByRole("button", { name: "Correct radius" })).toHaveLength(2);
  });

  it("corrects a radius: shows saved and maximum, refuses a value above the maximum, then saves and refreshes", async () => {
    session.access = REVIEWER;
    const request = providerRequestBackend();
    const coverage = coverageBackend();
    server.use(...request.handlers, ...coverage.handlers);
    const user = userEvent.setup();
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="SERVICE_PROVIDER" />);
    const section = await card();
    await within(section).findByLabelText("Current coverage limits");

    const ac = within(section).getByText("AC Repair").closest("li");
    await user.click(within(ac).getByRole("button", { name: "Correct radius" }));
    const dialog = await screen.findByRole("dialog", { name: "Correct coverage radius" });
    expect(dialog).toHaveTextContent("Saved radius60 km");
    expect(dialog).toHaveTextContent("Current maximum50 km");
    const input = within(dialog).getByLabelText("New coverage radius");
    expect(input).toHaveValue("60"); // the saved value, not silently capped

    await user.click(within(dialog).getByRole("button", { name: "Save radius" }));
    expect(await within(dialog).findByText("Must be at most the current maximum of 50 km")).toBeInTheDocument();
    expect(input).toHaveValue("60");
    expect(coverage.calls.patch).toHaveLength(0);

    await fill(user, input, "45");
    await user.type(within(dialog).getByLabelText("Note for the audit log (optional)"), "Agreed by phone");
    request.setProfile(providerProfile({ requestedServices: [{ publicId: SVC_AC, name: "AC Repair", coverageRadiusKm: 45 }] }));
    const fetchesBefore = request.calls.request.length;
    await user.click(within(dialog).getByRole("button", { name: "Save radius" }));

    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Coverage radius for AC Repair set to 45 km."));
    expect(coverage.calls.patch).toEqual([{ userPublicId: USER_ID, servicePublicId: SVC_AC, body: { coverageRadiusKm: 45, note: "Agreed by phone" } }]);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(request.calls.request.length).toBeGreaterThan(fetchesBefore));
    await waitFor(() => expect(within(section).getByText("AC Repair").closest("li")).toHaveTextContent("Requested radius 45 km"));
    expect(within(section).getByText("Within maximum")).toBeInTheDocument();
  });

  it("shows a server refusal inside the correction dialog", async () => {
    session.access = REVIEWER;
    const coverage = coverageBackend({
      correctError: {
        status: 400,
        body: {
          message: "Coverage radius can be at most 40 km",
          code: "COVERAGE_RADIUS_ABOVE_MAXIMUM",
          details: [{ field: "coverageRadiusKm", message: "45 km is above the maximum of 40 km" }],
        },
      },
    });
    server.use(...providerRequestBackend().handlers, ...coverage.handlers);
    const user = userEvent.setup();
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="SERVICE_PROVIDER" />);
    const section = await card();
    await within(section).findByLabelText("Current coverage limits");

    await user.click(within(within(section).getByText("AC Repair").closest("li")).getByRole("button", { name: "Correct radius" }));
    const dialog = await screen.findByRole("dialog", { name: "Correct coverage radius" });
    await fill(user, within(dialog).getByLabelText("New coverage radius"), "45");
    await user.click(within(dialog).getByRole("button", { name: "Save radius" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Coverage radius can be at most 40 km");
    expect(within(dialog).getByText("45 km is above the maximum of 40 km")).toBeInTheDocument();
    expect(toasts.success).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
describe("Approval refused: coverage radius above the maximum", () => {
  it("role request: shows the service, saved radius and maximum, and leads to the correction (approval is not retried)", async () => {
    session.access = REVIEWER;
    const conflict = radiusConflictBody([{ servicePublicId: SVC_AC, serviceName: "AC Repair", savedRadiusKm: 60, source: "REQUESTED_SERVICE" }], 50);
    const request = providerRequestBackend({ decide: () => HttpResponse.json(conflict, { status: 409 }) });
    const coverage = coverageBackend();
    server.use(...request.handlers, ...coverage.handlers);
    const user = userEvent.setup();
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="SERVICE_PROVIDER" />);
    await screen.findByRole("heading", { name: "Service Provider request" });

    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: /approve/i }));

    const dialog = await screen.findByRole("dialog", { name: /Approval blocked/ });
    expect(dialog).toHaveTextContent("The service provider request was not approved.");
    expect(dialog).toHaveTextContent("current maximum of 50 km");
    const row = within(within(dialog).getByRole("list", { name: "Services above the maximum radius" })).getByText("AC Repair").closest("li");
    expect(row).toHaveTextContent("Saved radius 60 km · maximum 50 km · Provider application");
    expect(toasts.error).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("link", { name: "View provider coverage" })).toHaveAttribute("href", `/dashboard/role-requests/${USER_ID}/SERVICE_PROVIDER`);

    await user.click(within(row).getByRole("button", { name: "Correct radius" }));
    const correction = await screen.findByRole("dialog", { name: "Correct coverage radius" });
    await fill(user, within(correction).getByLabelText("New coverage radius"), "50");
    await user.click(within(correction).getByRole("button", { name: "Save radius" }));

    const back = await screen.findByRole("dialog", { name: /Approval blocked/ });
    expect(await within(back).findByText("Corrected to 50 km")).toBeInTheDocument();
    expect(within(back).getByRole("status")).toHaveTextContent("Approve again when you are ready");
    expect(coverage.calls.patch).toEqual([{ userPublicId: USER_ID, servicePublicId: SVC_AC, body: { coverageRadiusKm: 50 } }]);
    expect(request.calls.decisions).toHaveLength(1); // never re-approved automatically
  });
});

// ---------------------------------------------------------------------------
function makeListing(over = {}) {
  return {
    id: 7,
    title: "AC Repair by Asha",
    slug: "ac-repair-by-asha",
    description: "Split and window AC",
    serviceType: "LOCAL",
    status: "PENDING_APPROVAL",
    pricing: { pricingModel: "FIXED", basePrice: "499.00", currency: "INR" },
    location: { latitude: "22.5726000", longitude: "88.3639000", serviceRadiusKm: "60.00" },
    approval: { note: null, approvedAt: null, everApproved: false },
    catalog: {
      publicId: SVC_AC,
      name: "AC Repair",
      slug: "ac-repair",
      status: "ACTIVE",
      isPublished: true,
      category: { id: 2, name: "Home Appliances", isActive: true },
      defaultPricing: { pricingType: "QUOTE", price: null, currency: "INR" },
      eligibleForListings: true,
      unavailableReasons: [],
    },
    provider: { providerId: 5, userPublicId: PROVIDER_ID, fullName: "Asha Provider", displayName: "Asha AC", verificationStatus: "APPROVED", experienceYears: 3 },
    images: [],
    createdAt: "2026-12-16T10:00:00.000Z",
    updatedAt: "2026-12-16T10:05:00.000Z",
    ...over,
  };
}

function listingBackend(listing = makeListing(), { conflict = true } = {}) {
  const calls = { decide: [] };
  const handlers = [
    http.get(`${API}/admin/service-listings`, () =>
      HttpResponse.json({
        success: true,
        message: "OK",
        data: { items: [listing], pagination: { page: 1, pageSize: 20, total: 1 }, counts: { total: 1, pendingApproval: 1 } },
      })
    ),
    http.get(`${API}/admin/service-listings/:id`, () => HttpResponse.json({ success: true, message: "OK", data: { listing } })),
    http.post(`${API}/admin/service-listings/:id/decision`, async ({ params, request }) => {
      calls.decide.push({ id: params.id, ...(await request.json()) });
      if (conflict) {
        return HttpResponse.json(
          radiusConflictBody([{ servicePublicId: SVC_AC, serviceName: "AC Repair", savedRadiusKm: 60, source: "SERVICE_LISTING" }], 50),
          { status: 409 }
        );
      }
      return HttpResponse.json({ success: true, message: "OK", data: { listing: { ...listing, status: "PUBLISHED" } } });
    }),
  ];
  return { handlers, calls };
}

describe("Service listing coverage and approval conflicts", () => {
  it("listing detail: shows radius against the maximum, the map pin and the coverage centre", async () => {
    session.access = REVIEWER;
    server.use(...listingBackend().handlers, ...coverageBackend().handlers);
    renderWithProviders(<ServiceListingDetailView listingId="7" />);
    const section = (await screen.findByText("Provider Coverage")).closest("[data-slot=card]");
    await within(section).findByLabelText("Current coverage limits");
    expect(section).toHaveTextContent("Coverage radius60 kmAbove maximum");
    expect(section).toHaveTextContent("Current maximum50 km");
    expect(within(section).getByText("22.5726, 88.3639")).toBeInTheDocument();
    expect(section).toHaveTextContent("Coverage centreListing map pin");
    expect(within(section).getByRole("button", { name: "Correct radius" })).toBeInTheDocument();
  });

  it("listing without a pin: the centre is the provider's Base Location", async () => {
    session.access = REVIEWER;
    server.use(...listingBackend(makeListing({ location: { latitude: null, longitude: null, serviceRadiusKm: "10.00" } })).handlers, ...coverageBackend().handlers);
    renderWithProviders(<ServiceListingDetailView listingId="7" />);
    const section = (await screen.findByText("Provider Coverage")).closest("[data-slot=card]");
    expect(within(section).getByText("The provider's Base Location, if one is set")).toBeInTheDocument();
    expect(within(section).getByRole("link", { name: "View Provider Coverage Overview" })).toHaveAttribute(
      "href",
      `/dashboard/role-requests/${PROVIDER_ID}/SERVICE_PROVIDER`
    );
    expect(await within(section).findByText("Within maximum")).toBeInTheDocument();
  });

  it("listing detail approval 409: shows the conflict; without roles.review there is no correction button", async () => {
    session.access = SERVICES_ONLY;
    const backend = listingBackend();
    server.use(...backend.handlers, ...coverageBackend().handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceListingDetailView listingId="7" />);
    await screen.findByText("Provider Coverage");
    expect(screen.queryByRole("button", { name: "Correct radius" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Approve" }));

    const dialog = await screen.findByRole("dialog", { name: /Approval blocked/ });
    expect(dialog).toHaveTextContent('"AC Repair by Asha" was not approved.');
    expect(dialog).toHaveTextContent("Saved radius 60 km · maximum 50 km · Service listing");
    expect(dialog).toHaveTextContent("Only an admin with the role-request review permission can correct");
    expect(within(dialog).queryByRole("button", { name: "Correct radius" })).not.toBeInTheDocument();
    expect(toasts.error).not.toHaveBeenCalled();
    expect(backend.calls.decide).toHaveLength(1);
  });

  it("pending approvals 409: corrects the listing's provider through the Admin endpoint", async () => {
    session.access = REVIEWER;
    navigation.reset("/dashboard/service-listings/pending-approvals", "");
    const backend = listingBackend();
    const coverage = coverageBackend();
    server.use(...backend.handlers, ...coverage.handlers);
    const user = userEvent.setup();
    renderWithProviders(<PendingApprovalsView />);

    await user.click((await screen.findAllByRole("button", { name: "Approve" }))[0]);
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Approve" }));

    const dialog = await screen.findByRole("dialog", { name: /Approval blocked/ });
    await user.click(within(dialog).getByRole("button", { name: "Correct radius" }));
    const correction = await screen.findByRole("dialog", { name: "Correct coverage radius" });
    expect(correction).toHaveTextContent("Current maximum50 km");
    await fill(user, within(correction).getByLabelText("New coverage radius"), "25.5");
    await user.click(within(correction).getByRole("button", { name: "Save radius" }));

    expect(await screen.findByText("Corrected to 25.5 km")).toBeInTheDocument();
    expect(coverage.calls.patch).toEqual([{ userPublicId: PROVIDER_ID, servicePublicId: SVC_AC, body: { coverageRadiusKm: 25.5 } }]);
    expect(backend.calls.decide).toHaveLength(1);
  });
});
