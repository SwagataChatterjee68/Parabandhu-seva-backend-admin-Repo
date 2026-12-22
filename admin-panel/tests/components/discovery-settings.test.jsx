import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { server } from "../msw/server";
import { DEFAULT_SETTINGS, discoverySettingsBackend } from "../msw/discovery-settings";
import { renderWithProviders } from "../utils/render";
import { DiscoverySettingsView, maxRadiusHelp, technicalMaxHelp } from "@/features/discovery-settings/DiscoverySettingsView";
import { previewRadii, toSettingsPayload, toFormValues, discoverySettingsFormSchema, SYSTEM_RADIUS_LIMIT_KM } from "@/features/discovery-settings/settings-schema";
import { PAGE_DESCRIPTION, PAGE_HREF, PAGE_TITLE } from "@/features/discovery-settings/page-text";
import { NAV_ITEMS } from "@/constants/navigation";
import { buildBreadcrumbs } from "@/components/layout/Breadcrumbs";
import { metadata } from "@/app/dashboard/service-discovery-settings/page";

const NAME = "Service Provider Search Configuration";
import { clearAccessToken, setAccessToken } from "@/lib/auth/token-store";

vi.mock("next/navigation", async () => (await import("../utils/navigation")).navigationMock);

const session = vi.hoisted(() => ({ access: { permissions: ["services.approve"], isSuperAdmin: true } }));
vi.mock("@/features/auth/AdminSessionProvider", () => ({ useAdminAccess: () => session.access }));

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

beforeEach(() => {
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  session.access = { permissions: ["services.approve"], isSuperAdmin: true };
  toasts.success.mockClear();
  toasts.error.mockClear();
});
afterEach(() => clearAccessToken());

const field = (label) => screen.getByLabelText(label);
const progression = () => within(screen.getByRole("list", { name: "Radius progression" })).getAllByRole("listitem").map((li) => li.textContent.replace("→", "").trim());

describe("Discovery settings: form rules (pure)", () => {
  it("previews the radius progression like the backend", () => {
    expect(previewRadii({ initialRadiusKm: "30", radiusStepKm: "10", maxRadiusKm: "60" })).toEqual([30, 40, 50, 60]);
    expect(previewRadii({ initialRadiusKm: "30", radiusStepKm: "25", maxRadiusKm: "60" })).toEqual([30, 55, 60]);
    expect(previewRadii({ initialRadiusKm: "1", radiusStepKm: "0.1", maxRadiusKm: "1.3" })).toEqual([1, 1.1, 1.2, 1.3]);
    expect(previewRadii({ initialRadiusKm: "30", radiusStepKm: "0", maxRadiusKm: "60" })).toEqual([]);
    expect(previewRadii({ initialRadiusKm: "60", radiusStepKm: "10", maxRadiusKm: "30" })).toEqual([]);
    expect(previewRadii({ initialRadiusKm: "1", radiusStepKm: "0.01", maxRadiusKm: "60" })).toEqual([]); // too many steps
  });

  it("round-trips settings and validates like the backend", () => {
    const values = toFormValues(DEFAULT_SETTINGS);
    expect(values.initialRadiusKm).toBe("30");
    expect(toSettingsPayload(values)).toEqual(DEFAULT_SETTINGS);
    expect(discoverySettingsFormSchema.safeParse(values).success).toBe(true);
    const bad = (over) => discoverySettingsFormSchema.safeParse({ ...values, ...over }).error.issues.map((i) => i.path[0]);
    expect(bad({ maxRadiusKm: "20" })).toContain("maxRadiusKm");
    expect(bad({ maxRadiusKm: "250" })).toContain("maxRadiusKm");
    expect(bad({ onlineTtlSeconds: "30" })).toContain("onlineTtlSeconds");
    expect(bad({ minResultsBeforeExpand: "1.5" })).toContain("minResultsBeforeExpand");
    expect(bad({ radiusStepKm: "0.5" })).toContain("radiusStepKm");
    expect(bad({ distancePrecisionKm: "0.05" })).toContain("distancePrecisionKm");
    expect(bad({ initialRadiusKm: "abc" })).toContain("initialRadiusKm");
  });

  it("adds an available sidebar item for services.approve", () => {
    const item = NAV_ITEMS.find((i) => i.key === "service-discovery-settings");
    expect(item).toMatchObject({ href: "/dashboard/service-discovery-settings", permissions: ["services.approve"], available: true });
  });
});

describe("Service Provider Search Configuration: name and URL", () => {
  it("uses the approved name everywhere and keeps the existing URL", () => {
    expect(PAGE_TITLE).toBe(NAME);
    expect(PAGE_HREF).toBe("/dashboard/service-discovery-settings");
    expect(PAGE_DESCRIPTION).toBe(
      "Configure how customers find service providers, including search radius, provider availability, distance preferences and result ordering."
    );
  });

  it("sidebar label", () => {
    const item = NAV_ITEMS.find((i) => i.key === "service-discovery-settings");
    expect(item.label).toBe(NAME);
    expect(item.href).toBe("/dashboard/service-discovery-settings");
    expect(NAV_ITEMS.some((i) => i.label === "Discovery Settings")).toBe(false);
  });

  it("breadcrumb", () => {
    const crumbs = buildBreadcrumbs("/dashboard/service-discovery-settings");
    expect(crumbs.at(-1)).toEqual({ href: "/dashboard/service-discovery-settings", label: NAME });
  });

  it("browser tab / metadata title", () => {
    expect(metadata.title).toBe(NAME);
  });
});

describe("Technical maximum radius help text matches the backend rules", () => {
  it("names both ceilings with the backend's numbers", () => {
    expect(SYSTEM_RADIUS_LIMIT_KM).toBe(500); // backend SYSTEM_RADIUS_LIMIT_KM
    expect(technicalMaxHelp(500)).toMatch(/can be set up to 500 km, the fixed system limit/);
    expect(technicalMaxHelp(500)).toMatch(/initial and maximum search radius can never be larger than this/);
    expect(maxRadiusHelp("200")).toMatch(/Cannot exceed the technical maximum radius \(currently 200 km\)\./);
    expect(maxRadiusHelp("")).toMatch(/Cannot exceed the technical maximum radius\.$/);
  });

  it("form rules: technical maximum up to 500; maximum radius never above the technical maximum", () => {
    const values = toFormValues(DEFAULT_SETTINGS);
    const issues = (over) => discoverySettingsFormSchema.safeParse({ ...values, ...over }).error?.issues.map((i) => i.path[0]) ?? [];
    expect(issues({ technicalMaxRadiusKm: "500", maxRadiusKm: "500" })).toEqual([]);
    expect(issues({ technicalMaxRadiusKm: "501" })).toContain("technicalMaxRadiusKm");
    expect(issues({ maxRadiusKm: "201" })).toContain("maxRadiusKm");
    expect(issues({ technicalMaxRadiusKm: "50" })).toContain("maxRadiusKm");
  });
});

describe("Discovery settings page", () => {
  it("shows all 10 settings with help text and the radius preview", async () => {
    const backend = discoverySettingsBackend();
    server.use(...backend.handlers);
    renderWithProviders(<DiscoverySettingsView />);

    expect(await screen.findByRole("heading", { name: NAME })).toBeInTheDocument();
    expect(screen.getByText(PAGE_DESCRIPTION)).toBeInTheDocument();
    expect(screen.getByRole("form", { name: NAME })).toBeInTheDocument();
    expect(backend.calls.get).toBe(1); // same API: GET /api/admin/settings/discovery
    expect(field("Technical maximum radius")).toHaveAccessibleDescription(technicalMaxHelp(500));
    expect(field("Maximum search radius")).toHaveAccessibleDescription(/currently 200 km/);
    expect(screen.queryByText(/The system limit is 500 km/)).not.toBeInTheDocument();
    for (const [label, value] of [
      ["Initial search radius", "30"],
      ["Radius step", "10"],
      ["Maximum search radius", "60"],
      ["Technical maximum radius", "200"],
      ["Minimum providers before expanding", "1"],
      ["Online timeout", "300"],
      ["Distance band", "0"],
      ["Distance rounding", "0.5"],
    ]) {
      expect(field(label)).toHaveValue(value);
      expect(field(label)).toHaveAccessibleDescription();
    }
    expect(field("Hide offline providers")).not.toBeChecked();
    expect(field("Hide busy providers")).not.toBeChecked();
    expect(screen.getByText("Using default values")).toBeInTheDocument();
    expect(progression()).toEqual(["30 km", "40 km", "50 km", "60 km"]);
    expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled(); // nothing changed yet
  });

  it("updates the preview live and saves the complete settings object (Super Admin)", async () => {
    const backend = discoverySettingsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<DiscoverySettingsView />);

    const max = await screen.findByLabelText("Maximum search radius");
    await user.clear(max);
    await user.type(max, "100");
    expect(progression()).toEqual(["30 km", "40 km", "50 km", "60 km", "70 km", "80 km", "90 km", "100 km"]);
    await user.click(field("Hide busy providers"));
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    await waitFor(() => expect(backend.calls.put).toHaveLength(1));
    expect(backend.calls.put[0]).toEqual({ ...DEFAULT_SETTINGS, maxRadiusKm: 100, hideBusyProviders: true });
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Service Provider Search Configuration saved."));
    expect(await screen.findByText(/Last saved .* by Asha Roy\./)).toBeInTheDocument();
  });

  it("blocks invalid values before calling the API", async () => {
    const backend = discoverySettingsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<DiscoverySettingsView />);

    const max = await screen.findByLabelText("Maximum search radius");
    await user.clear(max);
    await user.type(max, "20");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("Maximum radius must be at least the initial radius")).toBeInTheDocument();
    expect(backend.calls.put).toHaveLength(0);
    expect(screen.getByText("Enter valid radius values to see the progression.")).toBeInTheDocument();
  });

  it("shows backend validation errors on the matching field", async () => {
    const backend = discoverySettingsBackend({
      putError: {
        status: 400,
        body: { success: false, message: "Validation failed", code: "VALIDATION_ERROR", details: [{ field: "maxRadiusKm", message: "maxRadiusKm cannot exceed technicalMaxRadiusKm" }] },
      },
    });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<DiscoverySettingsView />);

    const ttl = await screen.findByLabelText("Online timeout");
    await user.clear(ttl);
    await user.type(ttl, "600");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("maxRadiusKm cannot exceed technicalMaxRadiusKm")).toBeInTheDocument();
    expect(toasts.error).toHaveBeenCalledWith("Validation failed");
  });

  it("'Use default values' fills the defaults without saving", async () => {
    const backend = discoverySettingsBackend({ stored: { ...DEFAULT_SETTINGS, maxRadiusKm: 150, hideOfflineProviders: true } });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<DiscoverySettingsView />);

    expect(await screen.findByLabelText("Maximum search radius")).toHaveValue("150");
    expect(screen.getByText("Saved")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Use default values" }));
    expect(field("Maximum search radius")).toHaveValue("60");
    expect(field("Hide offline providers")).not.toBeChecked();
    expect(backend.calls.put).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Save settings" })).toBeEnabled();
  });

  it("is read-only for admins who are not Super Admin", async () => {
    session.access = { permissions: ["services.approve"], isSuperAdmin: false };
    server.use(...discoverySettingsBackend({ canEdit: false }).handlers);
    renderWithProviders(<DiscoverySettingsView />);

    expect(await screen.findByText(/Only a Super Admin can change them/)).toBeInTheDocument();
    expect(field("Initial search radius")).toBeDisabled();
    expect(field("Hide busy providers")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save settings" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use default values" })).not.toBeInTheDocument();
  });

  it("takes the system radius limit from the backend and updates the maximum-radius help live", async () => {
    server.use(...discoverySettingsBackend({ systemRadiusLimitKm: 450 }).handlers);
    const user = userEvent.setup();
    renderWithProviders(<DiscoverySettingsView />);

    const technical = await screen.findByLabelText("Technical maximum radius");
    expect(technical).toHaveAccessibleDescription(/can be set up to 450 km/);
    await user.clear(technical);
    await user.type(technical, "150");
    expect(field("Maximum search radius")).toHaveAccessibleDescription(/currently 150 km/);
  });

  it("warns when the stored settings were invalid", async () => {
    server.use(...discoverySettingsBackend({ invalid: true }).handlers);
    renderWithProviders(<DiscoverySettingsView />);
    expect(await screen.findByText(/The saved settings were invalid/)).toBeInTheDocument();
  });
});
