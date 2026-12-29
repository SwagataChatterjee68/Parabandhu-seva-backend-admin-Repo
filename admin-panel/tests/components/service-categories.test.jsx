import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { server } from "../msw/server";
import { CATEGORY_ITEMS, serviceCategoriesBackend } from "../msw/service-categories";
import { renderWithProviders } from "../utils/render";
import { navigation } from "../utils/navigation";
import { ServiceCategoriesView } from "@/features/service-categories/ServiceCategoriesView";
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
  navigation.reset("/dashboard/service-categories", "");
  toasts.success.mockClear();
  toasts.error.mockClear();
});
afterEach(() => clearAccessToken());

describe("Service Categories UI", () => {
  it("loads SERVICE categories with bearer token and renders desktop table + mobile cards", async () => {
    const backend = serviceCategoriesBackend();
    server.use(...backend.handlers);
    renderWithProviders(<ServiceCategoriesView />);

    const table = await screen.findByRole("table", { name: "Service Categories" });
    expect(within(table).getAllByText("Home Cleaning")).toHaveLength(2);
    expect(within(table).getByText("home-cleaning")).toBeInTheDocument();
    expect(within(table).getByText("Kitchen Deep Clean")).toBeInTheDocument();
    expect(backend.calls.authHeaders[0]).toBe("Bearer test-access-token");
    expect(within(screen.getByRole("list", { name: "Service Categories" })).getAllByRole("listitem")).toHaveLength(CATEGORY_ITEMS.length);
  });

  it("supports search and status filtering synced with URL state", async () => {
    const backend = serviceCategoriesBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceCategoriesView />);
    await screen.findByRole("table", { name: "Service Categories" });

    await user.type(screen.getByRole("searchbox", { name: "Search categories" }), "Kitchen{Enter}");
    await waitFor(() => expect(backend.calls.list.at(-1).q).toBe("Kitchen"));
    expect(navigation.router.replace).toHaveBeenLastCalledWith("/dashboard/service-categories?q=Kitchen", { scroll: false });

    await user.selectOptions(screen.getByRole("combobox", { name: "Filter by status" }), "false");
    await waitFor(() => expect(backend.calls.list.at(-1).isActive).toBe("false"));
  });

  it("creates a new service category and invalidates the list", async () => {
    const backend = serviceCategoriesBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceCategoriesView />);
    await screen.findByRole("table", { name: "Service Categories" });

    await user.click(screen.getByRole("button", { name: "New Category" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name *"), "Appliance Repair");
    await user.selectOptions(within(dialog).getByLabelText("App icon"), "appliance-repair");
    await user.click(within(dialog).getByRole("button", { name: "Create category" }));

    await waitFor(() => expect(backend.calls.create).toHaveLength(1));
    expect(backend.calls.create[0]).toMatchObject({ name: "Appliance Repair", icon: "appliance-repair" });
    expect(toasts.success).toHaveBeenCalledWith("Service category created.");
    await waitFor(() => {
      const table = screen.getByRole("table", { name: "Service Categories" });
      expect(within(table).getByText("Appliance Repair")).toBeInTheDocument();
    });
  });

  it("edits a category, excludes itself from parent options, and surfaces duplicate slug errors", async () => {
    const backend = serviceCategoriesBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceCategoriesView />);
    await screen.findByRole("table", { name: "Service Categories" });

    await user.click(screen.getByRole("button", { name: "Edit Home Cleaning" }));
    const dialog = await screen.findByRole("dialog");
    const parentSelect = within(dialog).getByRole("combobox", { name: "Parent category" });
    expect(within(parentSelect).queryByRole("option", { name: "Home Cleaning" })).not.toBeInTheDocument();

    const slugInput = within(dialog).getByLabelText("Slug (optional)");
    await user.clear(slugInput);
    await user.type(slugInput, "kitchen-deep-clean");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent("slug already exists"));
    expect(toasts.error).toHaveBeenCalled();
  });

  it("shows unpublish warning on deactivate confirmation and calls status endpoint", async () => {
    const backend = serviceCategoriesBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceCategoriesView />);
    await screen.findByRole("table", { name: "Service Categories" });

    await user.click(screen.getByRole("button", { name: "Deactivate Home Cleaning" }));
    const alert = await screen.findByRole("alertdialog");
    expect(within(alert).getByText(/Deactivating this category will automatically unpublish published services belonging to this category\./i)).toBeInTheDocument();

    await user.click(within(alert).getByRole("button", { name: "Deactivate" }));
    await waitFor(() => expect(backend.calls.status).toHaveLength(1));
    expect(backend.calls.status[0]).toEqual({ id: 1, body: { isActive: false } });
    expect(toasts.success).toHaveBeenCalledWith("Service category deactivated.");
  });

  it("shows clear error on 409 CATEGORY_IN_USE and deletes unused category", async () => {
    const backend = serviceCategoriesBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceCategoriesView />);
    await screen.findByRole("table", { name: "Service Categories" });

    // Category 1 -> 409 CATEGORY_IN_USE
    await user.click(screen.getByRole("button", { name: "Delete Home Cleaning" }));
    let alert = await screen.findByRole("alertdialog");
    await user.click(within(alert).getByRole("button", { name: "Delete category" }));
    await waitFor(() => expect(backend.calls.remove).toEqual([1]));
    expect(toasts.error).toHaveBeenCalledWith("This category is still being used and cannot be deleted. Deactivate it instead.");

    // Category 2 -> deleted
    await user.click(screen.getByRole("button", { name: "Delete Kitchen Deep Clean" }));
    alert = await screen.findByRole("alertdialog");
    await user.click(within(alert).getByRole("button", { name: "Delete category" }));
    await waitFor(() => expect(backend.calls.remove).toEqual([1, 2]));
    expect(toasts.success).toHaveBeenCalledWith("Service category deleted.");
  });

  it("enforces services.approve permission via PermissionGuard", async () => {
    session.access = { permissions: ["users.view"], isSuperAdmin: false };
    renderWithProviders(
      <PermissionGuard anyOf={[PERMISSIONS.SERVICES_APPROVE]}>
        <div>Protected Categories Content</div>
      </PermissionGuard>
    );
    expect(screen.queryByText("Protected Categories Content")).not.toBeInTheDocument();
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith("/dashboard/access-denied?from=%2Fdashboard%2Fservice-categories"));
  });
});

