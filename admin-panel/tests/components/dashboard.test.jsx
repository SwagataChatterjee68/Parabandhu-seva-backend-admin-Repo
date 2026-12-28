import { cloneElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { server } from "../msw/server";
import { FULL_SECTIONS, dashboardBackend, sectionsWith, trendsFixture } from "../msw/dashboard";
import { renderWithProviders } from "../utils/render";
import { DashboardView } from "@/features/dashboard/DashboardView";
import { clearAccessToken, setAccessToken } from "@/lib/auth/token-store";
import { onSessionEnded } from "@/lib/auth/session-events";

// The signed-in admin's access, as AdminSessionProvider would provide it.
const session = vi.hoisted(() => ({ access: { permissions: [], isSuperAdmin: true } }));
vi.mock("@/features/auth/AdminSessionProvider", () => ({ useAdminAccess: () => session.access }));

// jsdom has no layout, so give charts a fixed size instead of measuring the page.
vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    ResponsiveContainer: ({ children }) => <div style={{ width: 640, height: 240 }}>{cloneElement(children, { width: 640, height: 240 })}</div>,
  };
});

beforeEach(() => {
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  session.access = { permissions: [], isSuperAdmin: true };
});
afterEach(() => clearAccessToken());

const asAdmin = (...permissions) => {
  session.access = { permissions, isSuperAdmin: false };
};
const stats = () => screen.getByRole("list", { name: "Key statistics" });
const card = (label) => within(stats()).getByRole("listitem", { name: label });
const queryCard = (label) => within(stats()).queryByRole("listitem", { name: label });

const ALL_CARD_LABELS = [
  "Total Users",
  "Total Customers",
  "Total Providers",
  "Total Riders",
  "Pending Role Requests",
  "Active Service Categories",
  "Active Services",
  "Active Provider Listings",
  "Awaiting Listing Approval",
  "Pending Products",
  "Active Jobs",
  "Restaurants",
  "Food Orders",
  "Shopping Orders",
  "Total Payments",
  "Net Collected",
  "Platform Commission",
];

describe("Dashboard as Super Admin", () => {
  it("shows every statistic from the API, formatted, with the access token", async () => {
    const backend = dashboardBackend();
    server.use(...backend.handlers);
    renderWithProviders(<DashboardView />);

    expect(await screen.findByRole("listitem", { name: "Total Users" })).toHaveTextContent("1,234");
    for (const label of ALL_CARD_LABELS) expect(card(label)).toBeInTheDocument();
    expect(card("Total Users")).toHaveTextContent("1,200 active · 30 pending");
    expect(card("Total Customers")).toHaveTextContent("1,100");
    expect(card("Total Providers")).toHaveTextContent("45");
    expect(card("Pending Role Requests")).toHaveTextContent("9");
    expect(card("Active Service Categories")).toHaveTextContent("8");
    expect(card("Active Services")).toHaveTextContent("25");
    expect(card("Active Provider Listings")).toHaveTextContent("70");
    expect(card("Awaiting Listing Approval")).toHaveTextContent("5");
    expect(card("Pending Products")).toHaveTextContent("14");
    expect(card("Restaurants")).toHaveTextContent("15 approved · 9 open now");
    expect(card("Net Collected")).toHaveTextContent("₹2,45,000.00");
    expect(card("Platform Commission")).toHaveTextContent("₹1,250.50");
    expect(backend.calls.authHeaders[0]).toBe("Bearer test-access-token");
  });

  it("shows the approval queues, role breakdown and recent activity", async () => {
    server.use(...dashboardBackend().handlers);
    renderWithProviders(<DashboardView />);

    const queues = await screen.findByRole("list", { name: "Approval queues" });
    expect(within(queues).getAllByRole("listitem")).toHaveLength(6);
    expect(within(queues).getByRole("listitem", { name: "Role requests" })).toHaveTextContent("9");
    expect(within(queues).getByRole("listitem", { name: "Role requests" })).toHaveTextContent("Service providers: 6 · Riders: 3");
    expect(within(queues).getByRole("listitem", { name: "Advertisements" })).toHaveTextContent("0");

    const activity = screen.getByRole("list", { name: "Recent admin activity" });
    expect(within(activity).getByText("Role request approved")).toBeInTheDocument();
    expect(within(activity).getAllByText(/Asha Admin/)).toHaveLength(2);
    expect(screen.getByText("System Status")).toBeInTheDocument();
  });

  it("draws all four trend charts from the API series (30 days by default)", async () => {
    const backend = dashboardBackend();
    server.use(...backend.handlers);
    renderWithProviders(<DashboardView />);

    for (const title of ["User registrations", "Orders", "Payments", "Revenue (commission)"]) {
      expect(await screen.findByRole("region", { name: title })).toBeInTheDocument();
    }
    expect(backend.calls.trendDays).toEqual([30]);
    expect(screen.getByRole("button", { name: "30 days" })).toHaveAttribute("aria-pressed", "true");
    const registrations = screen.getByRole("region", { name: "User registrations" });
    expect(registrations).toHaveTextContent("60 in the last 30 days");
    const svg = within(registrations).getByRole("figure", { name: "User registrations chart" }).querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg.querySelector(".recharts-area")).not.toBeNull();
    expect(screen.getByRole("region", { name: "Payments" })).toHaveTextContent("30 captured · ₹3,000.00");
    expect(screen.getByRole("region", { name: "Revenue (commission)" })).toHaveTextContent("₹300.00 in the last 30 days");
  });

  it("the 7 / 30 / 90-day filter requests that period from the API", async () => {
    const backend = dashboardBackend();
    server.use(...backend.handlers);
    renderWithProviders(<DashboardView />);
    await screen.findByRole("region", { name: "User registrations" });

    await userEvent.click(screen.getByRole("button", { name: "7 days" }));
    await waitFor(() => expect(screen.getByRole("region", { name: "User registrations" })).toHaveTextContent("14 in the last 7 days"));
    expect(screen.getByRole("button", { name: "7 days" })).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(screen.getByRole("button", { name: "90 days" }));
    await waitFor(() => expect(screen.getByRole("region", { name: "User registrations" })).toHaveTextContent("180 in the last 90 days"));
    expect(backend.calls.trendDays).toEqual([30, 7, 90]);
  });
});

describe("Dashboard permission-based rendering", () => {
  it("users.view: only user cards and the registrations chart", async () => {
    asAdmin("users.view");
    const backend = dashboardBackend({ sections: sectionsWith(["users"]), trends: (d) => trendsFixture(d, { keys: ["registrations"] }) });
    server.use(...backend.handlers);
    renderWithProviders(<DashboardView />);

    await screen.findByRole("listitem", { name: "Total Users" });
    const shown = within(screen.getByRole("list", { name: "Key statistics" })).getAllByRole("listitem").map((li) => li.getAttribute("aria-label"));
    expect(shown).toEqual(["Total Users", "Total Customers"]);
    expect(await screen.findByRole("region", { name: "User registrations" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Payments" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Orders" })).not.toBeInTheDocument();
    expect(screen.queryByText("Pending approvals")).not.toBeInTheDocument();
    expect(screen.queryByText("Recent activity")).not.toBeInTheDocument();
    expect(screen.queryByText(/₹/)).not.toBeInTheDocument();
  });

  it("hides money even if the API returned it to an admin without payments.view", async () => {
    asAdmin("users.view");
    server.use(...dashboardBackend({ sections: FULL_SECTIONS, trends: (d) => trendsFixture(d) }).handlers);
    renderWithProviders(<DashboardView />);

    await screen.findByRole("listitem", { name: "Total Users" });
    expect(queryCard("Net Collected")).not.toBeInTheDocument();
    expect(queryCard("Platform Commission")).not.toBeInTheDocument();
    expect(queryCard("Total Payments")).not.toBeInTheDocument();
    await screen.findByRole("region", { name: "User registrations" });
    expect(screen.queryByRole("region", { name: "Revenue (commission)" })).not.toBeInTheDocument();
    expect(screen.queryByText(/₹/)).not.toBeInTheDocument();
  });

  it("roles.review: role cards and only the role-request queue", async () => {
    asAdmin("roles.review");
    const backend = dashboardBackend({
      sections: { ...sectionsWith(["providers", "riders", "roleRequests"]), pendingApprovals: [{ key: "ROLE_REQUESTS", count: 9 }] },
    });
    server.use(...backend.handlers);
    renderWithProviders(<DashboardView />);

    await screen.findByRole("listitem", { name: "Pending Role Requests" });
    expect(card("Total Providers")).toBeInTheDocument();
    expect(card("Total Riders")).toBeInTheDocument();
    expect(queryCard("Total Users")).not.toBeInTheDocument();
    const queues = screen.getByRole("list", { name: "Approval queues" });
    expect(within(queues).getAllByRole("listitem")).toHaveLength(1);
    // roles.review unlocks no trend, so the trends section is not even requested.
    expect(screen.queryByText("Trends")).not.toBeInTheDocument();
    expect(backend.calls.trendDays).toEqual([]);
  });

  it("an admin with no dashboard permissions gets an explanation, not zeros", async () => {
    asAdmin("wallets.adjust");
    const backend = dashboardBackend({ sections: {} });
    server.use(...backend.handlers);
    renderWithProviders(<DashboardView />);

    expect(await screen.findByText("No statistics for your permissions")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Key statistics" })).not.toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(backend.calls.trendDays).toEqual([]);
    expect(screen.getByText("System Status")).toBeInTheDocument();
  });
});

describe("Dashboard data states", () => {
  it("shows real zeros as 0 and empty money/trends as empty states", async () => {
    const zeros = {
      users: { total: 0, byStatus: { ACTIVE: 0, PENDING: 0, SUSPENDED: 0 }, customers: 0 },
      payments: { total: 0, captured: 0, byStatus: { CREATED: 0, PENDING: 0, SUCCESS: 0, FAILED: 0, CANCELLED: 0, REFUNDED: 0, PARTIALLY_REFUNDED: 0 }, amounts: [] },
      revenue: { source: "commissions", commission: [] },
      recentActivity: [],
      pendingApprovals: [{ key: "PRODUCTS", count: 0 }],
    };
    server.use(...dashboardBackend({ sections: zeros, trends: (d) => trendsFixture(d, { empty: true }) }).handlers);
    renderWithProviders(<DashboardView />);

    expect(await screen.findByRole("listitem", { name: "Total Users" })).toHaveTextContent("0");
    expect(card("Total Payments")).toHaveTextContent("0");
    expect(card("Net Collected")).toHaveTextContent("No payments yet");
    expect(card("Platform Commission")).toHaveTextContent("None recorded");
    expect(screen.getByText("Nothing is waiting for approval.")).toBeInTheDocument();
    expect(screen.getByText("No activity yet")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText("No data in this period")).toHaveLength(5));
    expect(screen.getByText("No new accounts were registered in the last 30 days.")).toBeInTheDocument();
  });

  it("shows several currencies without mixing them", async () => {
    const sections = {
      revenue: {
        source: "commissions",
        commission: [
          { currency: "USD", amount: "10.10", records: 1 },
          { currency: "INR", amount: "500.00", records: 4 },
        ],
      },
    };
    server.use(...dashboardBackend({ sections, trends: (d) => trendsFixture(d, { keys: ["revenue"] }) }).handlers);
    renderWithProviders(<DashboardView />);
    const revenue = await screen.findByRole("listitem", { name: "Platform Commission" });
    expect(revenue).toHaveTextContent("₹500.00");
    expect(revenue).toHaveTextContent(/Also .*10\.10/);
  });

  it("shows loading placeholders, then the data", async () => {
    server.use(...dashboardBackend().handlers);
    renderWithProviders(<DashboardView />);
    expect(screen.getByRole("list", { name: "Key statistics" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByLabelText("Loading trends")).toBeInTheDocument();
    await screen.findByRole("listitem", { name: "Total Users" });
  });

  it("a summary error shows a retry; the trends still load on their own", async () => {
    const failing = dashboardBackend({ summaryStatus: 500 });
    server.use(...failing.handlers);
    renderWithProviders(<DashboardView />);

    const alert = await screen.findByText("Could not load dashboard statistics");
    expect(alert.closest("[role=alert]")).toHaveTextContent("Something failed on the server");
    expect(await screen.findByRole("region", { name: "User registrations" })).toBeInTheDocument();

    server.use(...dashboardBackend().handlers);
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByRole("listitem", { name: "Total Users" })).toBeInTheDocument();
  });

  it("a trends error is shown inside the Trends card only", async () => {
    server.use(...dashboardBackend({ trendsStatus: 500 }).handlers);
    renderWithProviders(<DashboardView />);
    expect(await screen.findByText("Could not load trends")).toBeInTheDocument();
    expect(await screen.findByRole("listitem", { name: "Total Users" })).toBeInTheDocument();
  });

  it("a 403 PERMISSION_DENIED shows an error and does NOT sign the admin out", async () => {
    const ended = [];
    const stop = onSessionEnded((reason) => ended.push(reason));
    server.use(...dashboardBackend({ summaryStatus: 403, errorCode: "PERMISSION_DENIED" }).handlers);
    renderWithProviders(<DashboardView />);
    expect(await screen.findByText("Could not load dashboard statistics")).toBeInTheDocument();
    expect(screen.getByText("PERMISSION_DENIED")).toBeInTheDocument();
    expect(ended).toEqual([]);
    stop();
  });
});

describe("Service bookings on the dashboard", () => {
  it("services.approve: bookings, open complaints and the daily chart", async () => {
    asAdmin("services.approve");
    server.use(...dashboardBackend({ sections: sectionsWith(["serviceBookings"]), trends: (d) => trendsFixture(d, { keys: ["serviceBookings"] }) }).handlers);
    renderWithProviders(<DashboardView />);
    expect(await screen.findByRole("listitem", { name: "Service Bookings" })).toHaveTextContent(/64.*3 new today · 4 jobs today · 40 completed/);
    expect(card("Open Complaints")).toHaveTextContent("2");
    expect(await screen.findByRole("region", { name: "Service bookings" })).toHaveTextContent("60 in the last 30 days");
  });
});

describe("Dashboard sections from the new layout", () => {
  it("shows the headline cards first, in the mockup order", async () => {
    server.use(...dashboardBackend().handlers);
    renderWithProviders(<DashboardView />);
    await screen.findByRole("listitem", { name: "Total Users" });
    const order = within(stats()).getAllByRole("listitem").map((li) => li.getAttribute("aria-label"));
    expect(order.slice(0, 5)).toEqual(["Total Users", "Total Riders", "Food Orders", "Net Collected", "Platform Commission"]);
  });

  it("draws users by status from the summary counts", async () => {
    server.use(...dashboardBackend().handlers);
    renderWithProviders(<DashboardView />);
    const legend = await screen.findByRole("list", { name: "Users by status" });
    expect(within(legend).getByRole("listitem", { name: "Active" })).toHaveTextContent("1,200");
    expect(within(legend).getByRole("listitem", { name: "Pending" })).toHaveTextContent("30");
    expect(within(legend).getByRole("listitem", { name: "Suspended" })).toHaveTextContent("4");
    expect(within(legend).getByRole("listitem", { name: "Customers" })).toHaveTextContent("1,100");
    expect(screen.getByRole("figure", { name: "Users by status chart" })).toHaveTextContent("1,234");
  });

  it("links built service areas and marks unbuilt ones as coming soon", async () => {
    server.use(...dashboardBackend().handlers);
    renderWithProviders(<DashboardView />);
    const tiles = await screen.findByRole("list", { name: "Platform services" });
    expect(within(tiles).getByRole("link", { name: "Service Settings" })).toHaveAttribute("href", "/dashboard/services");
    expect(within(tiles).getByRole("link", { name: "Service Categories" })).toHaveAttribute("href", "/dashboard/service-categories");
    expect(within(tiles).getByLabelText("Ride Booking (coming soon)")).toHaveAttribute("aria-disabled", "true");
    expect(within(tiles).queryByRole("link", { name: "Ride Booking" })).not.toBeInTheDocument();
  });

  it("shows revenue & earnings from the trend totals and the summary", async () => {
    server.use(...dashboardBackend().handlers);
    renderWithProviders(<DashboardView />);
    const money = await screen.findByRole("list", { name: "Revenue and earnings" });
    await waitFor(() => expect(within(money).getByRole("listitem", { name: "Collected (30 days)" })).toHaveTextContent("₹3,000.00"));
    expect(within(money).getByRole("listitem", { name: "Commission (30 days)" })).toHaveTextContent("₹300.00");
    expect(within(money).getByRole("listitem", { name: "Commission (all time)" })).toHaveTextContent("₹1,250.50");
  });

  it("users.view: only the user shortcuts, no money and no service tiles", async () => {
    asAdmin("users.view");
    server.use(...dashboardBackend({ sections: sectionsWith(["users"]), trends: (d) => trendsFixture(d, { keys: ["registrations"] }) }).handlers);
    renderWithProviders(<DashboardView />);
    const actions = await screen.findByRole("list", { name: "Quick actions" });
    expect(within(actions).getAllByRole("link").map((a) => a.textContent)).toEqual(["Manage Users"]);
    expect(screen.queryByRole("list", { name: "Platform services" })).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Revenue and earnings" })).not.toBeInTheDocument();
  });

  it("roles.review: only the role-based service areas (only Service Providers is built)", async () => {
    asAdmin("roles.review");
    server.use(...dashboardBackend({ sections: sectionsWith(["providers", "riders", "roleRequests"]) }).handlers);
    renderWithProviders(<DashboardView />);
    const tiles = await screen.findByRole("list", { name: "Platform services" });
    expect(within(tiles).getAllByRole("listitem").map((li) => li.textContent.replace("Soon", ""))).toEqual(["Ride Booking", "Doctor Directory", "Legal Services", "Local Shop", "Service Providers"]);
    expect(within(tiles).getAllByRole("link", { name: "Service Providers" })).toHaveLength(1);
    expect(screen.queryByRole("list", { name: "Users by status" })).not.toBeInTheDocument();
  });
});
