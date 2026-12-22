import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { server } from "../msw/server";
import { SVC_ID_1, SVC_ID_2, serviceCatalogBackend } from "../msw/services";
import { renderWithProviders } from "../utils/render";
import { navigation } from "../utils/navigation";
import { ServicesView } from "@/features/services/ServicesView";
import { clearAccessToken, setAccessToken } from "@/lib/auth/token-store";

vi.mock("next/navigation", async () => (await import("../utils/navigation")).navigationMock);

// next/link needs the App Router context, which unit tests do not have. This
// stand-in keeps the real href and sends clicks to the mocked router, so a
// test can assert where a click navigates.
vi.mock("next/link", async () => {
  const { navigation: nav } = await import("../utils/navigation");
  return {
    default: ({ href, children, onClick, ...rest }) => (
      <a
        href={href}
        onClick={(event) => {
          onClick?.(event);
          event.preventDefault();
          nav.router.push(href);
        }}
        {...rest}
      >
        {children}
      </a>
    ),
  };
});

const session = vi.hoisted(() => ({ access: { permissions: [], isSuperAdmin: true } }));
vi.mock("@/features/auth/AdminSessionProvider", () => ({ useAdminAccess: () => session.access }));

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

beforeEach(() => {
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  navigation.reset("/dashboard/services", "");
  toasts.success.mockClear();
  toasts.error.mockClear();
});
afterEach(() => clearAccessToken());

const rowOf = (table, name) => within(table).getByRole("link", { name }).closest("tr");

describe("Service Catalog: View action", () => {
  it("shows a View link to the existing detail route on every table row and mobile card", async () => {
    server.use(...serviceCatalogBackend().handlers);
    renderWithProviders(<ServicesView />);

    const table = await screen.findByRole("table", { name: "Services" });
    const view1 = within(table).getByRole("link", { name: "View Full Home Deep Clean" });
    const view2 = within(table).getByRole("link", { name: "View Kitchen Chimney Service" });
    expect(view1).toHaveAttribute("href", `/dashboard/services/${SVC_ID_1}`);
    expect(view2).toHaveAttribute("href", `/dashboard/services/${SVC_ID_2}`);
    expect(view1).toHaveTextContent("View");
    // Visually distinct from the outline Edit button.
    expect(view1).toHaveAttribute("data-variant", "secondary");
    expect(within(table).getByRole("button", { name: "Edit Full Home Deep Clean" })).toHaveAttribute("data-variant", "outline");

    const cards = screen.getByRole("list", { name: "Services" });
    expect(within(cards).getByRole("link", { name: "View Full Home Deep Clean" })).toHaveAttribute("href", `/dashboard/services/${SVC_ID_1}`);
  });

  it("navigates to the service detail page when View is clicked", async () => {
    server.use(...serviceCatalogBackend().handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServicesView />);

    const table = await screen.findByRole("table", { name: "Services" });
    await user.click(within(table).getByRole("link", { name: "View Kitchen Chimney Service" }));
    expect(navigation.router.push).toHaveBeenCalledWith(`/dashboard/services/${SVC_ID_2}`);
  });

  it("keeps Edit, Publish/Unpublish and Activate/Deactivate working next to View", async () => {
    const backend = serviceCatalogBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServicesView />);

    const table = await screen.findByRole("table", { name: "Services" });
    const row = rowOf(table, "Full Home Deep Clean");
    expect(within(row).getAllByRole("link", { name: /View|Full Home Deep Clean/ })).toHaveLength(2);

    // Edit opens the edit dialog
    await user.click(within(row).getByRole("button", { name: "Edit Full Home Deep Clean" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(backend.calls.update).toHaveLength(1));
    expect(backend.calls.update[0].publicId).toBe(SVC_ID_1);

    // Unpublish
    await user.click(within(rowOf(table, "Full Home Deep Clean")).getByRole("button", { name: "Unpublish Full Home Deep Clean" }));
    let confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Unpublish" }));
    await waitFor(() => expect(backend.calls.publish).toEqual([{ publicId: SVC_ID_1, body: { isPublished: false } }]));

    // Deactivate
    await user.click(within(rowOf(table, "Full Home Deep Clean")).getByRole("button", { name: "Deactivate Full Home Deep Clean" }));
    confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Deactivate" }));
    await waitFor(() => expect(backend.calls.status).toEqual([{ publicId: SVC_ID_1, body: { status: "INACTIVE" } }]));

    // Activate the inactive one
    await user.click(within(rowOf(table, "Kitchen Chimney Service")).getByRole("button", { name: "Activate Kitchen Chimney Service" }));
    confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Activate" }));
    await waitFor(() => expect(backend.calls.status.at(-1)).toEqual({ publicId: SVC_ID_2, body: { status: "ACTIVE" } }));

    expect(navigation.router.push).not.toHaveBeenCalled();
  });
});
