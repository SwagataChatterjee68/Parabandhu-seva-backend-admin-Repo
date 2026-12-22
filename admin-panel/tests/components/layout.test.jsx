import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../utils/render";
import { AdminLayout, SIDEBAR_COLLAPSED_KEY } from "@/components/layout/AdminLayout";
import { SidebarNav, findActiveNavKey, isNavItemActive } from "@/components/layout/SidebarNav";
import { buildBreadcrumbs } from "@/components/layout/Breadcrumbs";
import { NAV_GROUPS } from "@/constants/navigation";
import { filterNavigation } from "@/lib/auth/permissions";

const navigation = vi.hoisted(() => ({ pathname: "/dashboard", search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

beforeEach(() => {
  navigation.pathname = "/dashboard";
  navigation.search = "";
});

describe("isNavItemActive", () => {
  it("matches the dashboard exactly", () => {
    expect(isNavItemActive("/dashboard", "/dashboard")).toBe(true);
    expect(isNavItemActive("/dashboard", "/dashboard/users")).toBe(false);
  });

  it("matches module pages and their sub-pages, ignoring query strings", () => {
    expect(isNavItemActive("/dashboard/users", "/dashboard/users/abc")).toBe(true);
    expect(isNavItemActive("/dashboard/users?role=CUSTOMER", "/dashboard/users")).toBe(true);
    expect(isNavItemActive("/dashboard/users", "/dashboard/users-archive")).toBe(false);
  });
});

describe("findActiveNavKey (query-string aware)", () => {
  it("highlights exactly one item: the most specific match", () => {
    expect(findActiveNavKey(NAV_GROUPS, "/dashboard/users")).toBe("users");
    expect(findActiveNavKey(NAV_GROUPS, "/dashboard/users", "role=CUSTOMER")).toBe("customers");
    expect(findActiveNavKey(NAV_GROUPS, "/dashboard/users", "role=JOB_SEEKER&status=ACTIVE")).toBe("job-seekers");
    expect(findActiveNavKey(NAV_GROUPS, "/dashboard/users", "role=RIDER")).toBe("users");
    expect(findActiveNavKey(NAV_GROUPS, "/dashboard/users/0b6d1c6e-1111-4c4c-9e9e-000000000001")).toBe("users");
    expect(findActiveNavKey(NAV_GROUPS, "/dashboard/role-requests", "status=APPROVED")).toBe("active-roles");
    expect(findActiveNavKey(NAV_GROUPS, "/dashboard/role-requests", "status=REJECTED")).toBe("rejected-requests");
    expect(findActiveNavKey(NAV_GROUPS, "/dashboard/role-requests", "status=ALL")).toBe("role-requests");
    expect(findActiveNavKey(NAV_GROUPS, "/dashboard")).toBe("dashboard");
  });

  it("never selects an unbuilt module", () => {
    expect(findActiveNavKey(NAV_GROUPS, "/dashboard/payments")).toBeNull();
  });
});

describe("buildBreadcrumbs", () => {
  it("uses navigation labels and marks ids as details", () => {
    expect(buildBreadcrumbs("/dashboard")).toEqual([{ href: "/dashboard", label: "Dashboard" }]);
    expect(buildBreadcrumbs("/dashboard/users/58861407-d2ff")).toEqual([
      { href: "/dashboard", label: "Dashboard" },
      { href: "/dashboard/users", label: "All Users" },
      { href: "/dashboard/users/58861407-d2ff", label: "Details" },
    ]);
    expect(buildBreadcrumbs("/dashboard/audit-logs").at(-1).label).toBe("Audit Logs");
  });

  it("makes one Details crumb for several ids in a row (no links to non-pages)", () => {
    expect(buildBreadcrumbs("/dashboard/role-requests/0b6d1c6e-1111-4c4c-9e9e-000000000001/RIDER")).toEqual([
      { href: "/dashboard", label: "Dashboard" },
      { href: "/dashboard/role-requests", label: "Role Requests" },
      { href: "/dashboard/role-requests/0b6d1c6e-1111-4c4c-9e9e-000000000001/RIDER", label: "Details" },
    ]);
  });
});

describe("SidebarNav", () => {
  it("renders every group with its items", () => {
    renderWithProviders(<SidebarNav groups={NAV_GROUPS} pathname="/dashboard" />);
    // "Main" is shown as top-level links (Dashboard), without a section header.
    for (const group of NAV_GROUPS.filter((g) => g.key !== "main")) {
      expect(screen.getByRole("button", { name: group.label })).toBeInTheDocument();
    }
    expect(screen.getByText("Audit Logs")).toBeInTheDocument();
  });

  it("marks the active page", () => {
    renderWithProviders(<SidebarNav groups={NAV_GROUPS} pathname="/dashboard" />);
    expect(screen.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
  });

  it("renders unbuilt modules as disabled entries, not links", () => {
    renderWithProviders(<SidebarNav groups={NAV_GROUPS} pathname="/dashboard" />);
    const payments = screen.getByLabelText("Payments (coming soon)");
    expect(payments).toHaveAttribute("aria-disabled", "true");
    expect(payments.tagName).toBe("SPAN");
    expect(payments).not.toHaveAttribute("href");
    const available = NAV_GROUPS.flatMap((g) => g.items).filter((item) => item.available);
    // Items of closed sections stay in the page (hidden) until the section is opened.
    expect(screen.getAllByRole("link", { hidden: true }).filter((el) => el.tagName === "A")).toHaveLength(available.length);
  });

  it("opens the section of the current page and folds sections on click", async () => {
    const user = userEvent.setup();
    renderWithProviders(<SidebarNav groups={NAV_GROUPS} pathname="/dashboard/role-requests" />);
    expect(screen.getByRole("button", { name: "Role Management" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Role Requests" })).toHaveAttribute("aria-current", "page");

    const users = screen.getByRole("button", { name: "User Management" });
    expect(users).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "All Users" })).not.toBeInTheDocument();
    await user.click(users);
    expect(users).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "All Users" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Role Management" }));
    expect(screen.queryByRole("link", { name: "Role Requests" })).not.toBeInTheDocument();
  });

  it("links the built Stage E modules (users and role requests)", async () => {
    const user = userEvent.setup();
    renderWithProviders(<SidebarNav groups={NAV_GROUPS} pathname="/dashboard" />);
    await user.click(screen.getByRole("button", { name: "User Management" }));
    await user.click(screen.getByRole("button", { name: "Role Management" }));
    expect(screen.getByRole("link", { name: "All Users" })).toHaveAttribute("href", "/dashboard/users");
    expect(screen.getByRole("link", { name: "Customers" })).toHaveAttribute("href", "/dashboard/users?role=CUSTOMER");
    expect(screen.getByRole("link", { name: "Role Requests" })).toHaveAttribute("href", "/dashboard/role-requests");
    expect(screen.getByRole("link", { name: "Rejected Requests" })).toHaveAttribute("href", "/dashboard/role-requests?status=REJECTED");
  });

  it("marks only the matching filtered shortcut as active", () => {
    renderWithProviders(<SidebarNav groups={NAV_GROUPS} pathname="/dashboard/users" search="role=CUSTOMER" />);
    expect(screen.getByRole("link", { name: "Customers" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "All Users" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "Job Seekers" })).not.toHaveAttribute("aria-current");
  });

  it("hides labels when collapsed but keeps accessible names", () => {
    renderWithProviders(<SidebarNav groups={NAV_GROUPS} pathname="/dashboard" collapsed />);
    expect(screen.queryByText("User Management")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Dashboard" })).toBeInTheDocument();
  });

  it("shows only what a filtered admin may see", () => {
    const groups = filterNavigation(NAV_GROUPS, { permissions: ["payments.view"], isSuperAdmin: false });
    renderWithProviders(<SidebarNav groups={groups} pathname="/dashboard" />);
    expect(screen.getByText("Payments")).toBeInTheDocument();
    expect(screen.getByText("Refunds")).toBeInTheDocument();
    expect(screen.queryByText("All Users")).not.toBeInTheDocument();
    expect(screen.queryByText("Audit Logs")).not.toBeInTheDocument();
  });
});

describe("AdminLayout", () => {
  it("renders the shell, breadcrumbs and page content", () => {
    renderWithProviders(
      <AdminLayout>
        <p>Page body</p>
      </AdminLayout>
    );
    expect(screen.getByRole("main")).toHaveTextContent("Page body");
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getAllByAltText("Para Bandhu Seva logo").length).toBeGreaterThan(0);
    expect(screen.getByRole("navigation", { name: "breadcrumb" })).toHaveTextContent("Dashboard");
    expect(screen.queryByRole("button", { name: /notification/i })).not.toBeInTheDocument();
  });

  it("collapses the desktop sidebar and remembers the choice", async () => {
    const user = userEvent.setup();
    const { container } = renderWithProviders(<AdminLayout>x</AdminLayout>);
    const aside = container.querySelector("aside");
    expect(aside).toHaveAttribute("data-collapsed", "false");

    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(aside).toHaveAttribute("data-collapsed", "true");
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY)).toBe("1");

    await user.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(aside).toHaveAttribute("data-collapsed", "false");
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY)).toBe("0");
  });

  it("restores a collapsed sidebar from the saved preference", () => {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, "1");
    const { container } = renderWithProviders(<AdminLayout>x</AdminLayout>);
    expect(container.querySelector("aside")).toHaveAttribute("data-collapsed", "true");
  });

  it("opens the mobile navigation drawer", async () => {
    const user = userEvent.setup();
    renderWithProviders(<AdminLayout>x</AdminLayout>);
    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).getByRole("link", { name: "Dashboard" })).toBeInTheDocument();
    expect(within(drawer).getByText("Financial Management")).toBeInTheDocument();
  });

  it("shows a signed-out profile until authentication is connected", async () => {
    const user = userEvent.setup();
    renderWithProviders(<AdminLayout>x</AdminLayout>);
    await user.click(screen.getByText("Not signed in"));
    expect(await screen.findByRole("menuitem", { name: /sign out/i })).toHaveAttribute("data-disabled");
  });

  it("shows the admin's name and role when provided", () => {
    renderWithProviders(
      <AdminLayout admin={{ fullName: "Asha Roy", email: "asha@example.com", roles: ["SUPER_ADMIN"] }}>x</AdminLayout>
    );
    expect(screen.getByText("Asha Roy")).toBeInTheDocument();
    expect(screen.getByText("Super Admin")).toBeInTheDocument();
    expect(screen.getByText("AR")).toBeInTheDocument();
  });

  it("toggles dark mode", async () => {
    const user = userEvent.setup();
    renderWithProviders(<AdminLayout>x</AdminLayout>);
    await user.click(await screen.findByRole("button", { name: "Switch to dark theme" }));
    expect(document.documentElement).toHaveClass("dark");
    await user.click(screen.getByRole("button", { name: "Switch to light theme" }));
    expect(document.documentElement).not.toHaveClass("dark");
  });
});
