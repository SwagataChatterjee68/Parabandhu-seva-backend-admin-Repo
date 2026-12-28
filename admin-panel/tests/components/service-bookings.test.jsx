import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { API, server } from "../msw/server";
import { BOOKING_DETAIL, SVC_AC, bookingSettingsBackend, serviceBookingsBackend } from "../msw/service-bookings";
import { renderWithProviders } from "../utils/render";
import { navigation } from "../utils/navigation";
import { ServiceBookingsView } from "@/features/service-bookings/ServiceBookingsView";
import { BookingTimeline, ServiceBookingDetailView } from "@/features/service-bookings/ServiceBookingDetailView";
import {
  BOOKING_STATUS_LABELS,
  actorLabel,
  bookingActionsFor,
  checkFinalAmount,
  formatBookingPrice,
  isDateRangeInvalid,
  mapLink,
  readBookingFilters,
  toBookingListQuery,
} from "@/features/service-bookings/booking-format";
import { ServiceBookingSettingsView } from "@/features/service-booking-settings/ServiceBookingSettingsView";
import { bookingSettingsFormSchema, cutoffRule, describeMinutes } from "@/features/service-booking-settings/settings-schema";
import { NAV_ITEMS } from "@/constants/navigation";
import { buildBreadcrumbs } from "@/components/layout/Breadcrumbs";
import { metadata as listMetadata } from "@/app/dashboard/service-bookings/page";
import { metadata as settingsMetadata } from "@/app/dashboard/service-booking-settings/page";
import { clearAccessToken, setAccessToken } from "@/lib/auth/token-store";

vi.mock("next/navigation", async () => (await import("../utils/navigation")).navigationMock);

const session = vi.hoisted(() => ({ access: { permissions: ["services.approve"], isSuperAdmin: true } }));
vi.mock("@/features/auth/AdminSessionProvider", () => ({ useAdminAccess: () => session.access }));

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

beforeEach(() => {
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  session.access = { permissions: ["services.approve"], isSuperAdmin: true };
  toasts.success.mockClear();
  toasts.error.mockClear();
});
afterEach(() => clearAccessToken());

const bookingsTable = () => screen.findByRole("table", { name: "Service Bookings" });

describe("Service bookings: helpers (pure)", () => {
  it("labels every status; REQUESTED is shown as Pending", () => {
    expect(BOOKING_STATUS_LABELS).toEqual({
      REQUESTED: "Pending",
      ACCEPTED: "Accepted",
      REJECTED: "Rejected",
      IN_PROGRESS: "In Progress",
      COMPLETED: "Completed",
      CANCELLED: "Cancelled",
      DISPUTED: "Disputed",
    });
  });

  it("reads URL filters, ignores unknown values and caps the page size at 50", () => {
    const f = readBookingFilters(new URLSearchParams(`status=PENDING&service=${SVC_AC}&from=2026-12-01&to=bad&sort=scheduled_asc&pageSize=500&q=%20PBS%20`));
    expect(f).toMatchObject({ status: "", service: SVC_AC, from: "2026-12-01", to: "", sort: "scheduled_asc", pageSize: 50 });
    expect(toBookingListQuery(f)).toEqual({ page: 1, pageSize: 50, sortBy: "scheduledAt", sortOrder: "asc", search: "PBS", servicePublicId: SVC_AC, fromDate: "2026-12-01" });
    expect(toBookingListQuery(readBookingFilters(new URLSearchParams("")))).toEqual({ page: 1, pageSize: 20, sortBy: "createdAt", sortOrder: "desc" });
    expect(isDateRangeInvalid({ from: "2026-12-10", to: "2026-12-01" })).toBe(true);
    expect(isDateRangeInvalid({ from: "2026-12-10", to: "2026-12-10" })).toBe(false);
  });

  it("formats prices per pricing type, actors and map links", () => {
    expect(formatBookingPrice({ pricingModel: "FIXED", listedPrice: "1499.00", currency: "INR" })).toBe("₹1,499");
    expect(formatBookingPrice({ pricingModel: "HOURLY", listedPrice: "300.50", currency: "INR" })).toBe("₹300.50 / hour");
    expect(formatBookingPrice({ pricingModel: "QUOTE", listedPrice: null })).toBe("Quote pending");
    expect(formatBookingPrice({ pricingModel: "FREE", listedPrice: "0.00" })).toBe("Free");
    expect(actorLabel({ actorRole: "CUSTOMER", actor: { fullName: "Ritika Sen", deleted: false } })).toBe("Ritika Sen (Customer)");
    expect(actorLabel({ actorRole: "CUSTOMER", actor: { publicId: null, fullName: null, deleted: true } })).toBe("Deleted user (Customer)");
    expect(actorLabel({ actorRole: "SYSTEM", actor: null })).toBe("System");
    expect(mapLink({ latitude: 22.58, longitude: 88.41 })).toBe("https://www.google.com/maps?q=22.58,88.41");
    expect(mapLink({ latitude: null, longitude: 88.41 })).toBeNull();
  });

  it("sidebar, breadcrumbs and titles: both pages under services.approve", () => {
    expect(NAV_ITEMS.find((i) => i.key === "service-bookings")).toMatchObject({ label: "Service Bookings", href: "/dashboard/service-bookings", permissions: ["services.approve"], available: true });
    expect(NAV_ITEMS.find((i) => i.key === "service-booking-settings")).toMatchObject({ label: "Service Booking Settings", href: "/dashboard/service-booking-settings", permissions: ["services.approve"], available: true });
    expect(buildBreadcrumbs("/dashboard/service-bookings/12").map((c) => c.label)).toEqual(["Dashboard", "Service Bookings", "Details"]);
    expect(listMetadata.title).toBe("Service Bookings");
    expect(settingsMetadata.title).toBe("Service Booking Settings");
  });
});

describe("Service bookings list", () => {
  beforeEach(() => navigation.reset("/dashboard/service-bookings", ""));

  it("shows every column with labels, real status counts and View links (no action buttons)", async () => {
    const backend = serviceBookingsBackend();
    server.use(...backend.handlers);
    renderWithProviders(<ServiceBookingsView />);

    const table = await bookingsTable();
    const headers = within(table).getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toEqual(["Booking", "Service", "Customer", "Provider", "Scheduled", "Price", "Pricing type", "Status", "Created", "Actions"]);
    const row = within(table).getByRole("link", { name: "PBS-AAAA-BBBB-01" }).closest("tr");
    expect(within(row).getByText("AC Repair")).toBeInTheDocument();
    expect(within(row).getByText("Ritika Sen")).toBeInTheDocument();
    expect(within(row).getByText("Mohan AC Works")).toBeInTheDocument();
    expect(within(row).getByText("₹300 / hour")).toBeInTheDocument();
    expect(within(row).getByText("Hourly")).toBeInTheDocument();
    expect(within(row).getByText("Pending")).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: "View booking PBS-AAAA-BBBB-01" })).toHaveAttribute("href", "/dashboard/service-bookings/1");

    const cancelled = within(table).getByRole("link", { name: "PBS-EEEE-FFFF-03" }).closest("tr");
    expect(within(cancelled).getByText("Deleted user")).toBeInTheDocument();
    expect(within(cancelled).getByText("Quote pending")).toBeInTheDocument();

    const tabs = screen.getByRole("tablist", { name: "Booking status" });
    expect(within(tabs).getByRole("tab", { name: /All\s*3/ })).toHaveAttribute("aria-selected", "true");
    expect(within(tabs).getByRole("tab", { name: /Pending\s*1/ })).toBeInTheDocument();
    expect(within(tabs).getByRole("tab", { name: /Disputed\s*0/ })).toBeInTheDocument();

    // Read-only: no booking action anywhere on the page.
    for (const name of [/accept/i, /reject/i, /cancel/i, /complete/i, /refund/i, /assign/i, /edit/i, /delete/i]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(backend.calls.list[0]).toEqual({ page: "1", pageSize: "20", sortBy: "createdAt", sortOrder: "desc" });
  });

  it("filters by status tab, search, service, dates and sort (server-side)", async () => {
    const backend = serviceBookingsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceBookingsView />);
    await bookingsTable();

    await user.click(within(screen.getByRole("tablist", { name: "Booking status" })).getByRole("tab", { name: /Accepted\s*1/ }));
    await waitFor(() => expect(backend.calls.list.at(-1).status).toBe("ACCEPTED"));
    await waitFor(() => expect(screen.queryByRole("link", { name: "PBS-AAAA-BBBB-01" })).toBeNull());

    await user.type(screen.getByRole("searchbox", { name: "Search bookings" }), "PBS-CCCC{Enter}");
    await waitFor(() => expect(backend.calls.list.at(-1)).toMatchObject({ search: "PBS-CCCC", status: "ACCEPTED" }));

    await user.selectOptions(await screen.findByLabelText("Service"), SVC_AC);
    await waitFor(() => expect(backend.calls.list.at(-1).servicePublicId).toBe(SVC_AC));

    await user.type(screen.getByLabelText("Scheduled from"), "2026-12-01");
    await waitFor(() => expect(backend.calls.list.at(-1).fromDate).toBe("2026-12-01"));
    await user.type(screen.getByLabelText("Scheduled to"), "2026-12-31");
    await waitFor(() => expect(backend.calls.list.at(-1).toDate).toBe("2026-12-31"));

    await user.selectOptions(screen.getByLabelText("Sort"), "scheduled_asc");
    await waitFor(() => expect(backend.calls.list.at(-1)).toMatchObject({ sortBy: "scheduledAt", sortOrder: "asc" }));
    expect(navigation.current.search).toContain("sort=scheduled_asc");

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(backend.calls.list.at(-1)).toEqual({ page: "1", pageSize: "20", sortBy: "scheduledAt", sortOrder: "asc", status: "ACCEPTED" }));
  });

  it("an invalid date range is shown and not sent to the API", async () => {
    navigation.reset("/dashboard/service-bookings", "from=2026-12-20&to=2026-12-01");
    const backend = serviceBookingsBackend();
    server.use(...backend.handlers);
    renderWithProviders(<ServiceBookingsView />);

    expect(await screen.findByText(/"Scheduled to" must be on or after "Scheduled from"/)).toBeInTheDocument();
    expect(screen.getByLabelText("Scheduled to")).toHaveAttribute("aria-invalid", "true");
    await new Promise((r) => setTimeout(r, 50));
    expect(backend.calls.list).toHaveLength(0);
  });

  it("paginates on the server", async () => {
    navigation.reset("/dashboard/service-bookings", "pageSize=2");
    const backend = serviceBookingsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceBookingsView />);
    await bookingsTable();

    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(backend.calls.list.at(-1)).toMatchObject({ page: "2", pageSize: "2" }));
    expect(await within(await bookingsTable()).findByRole("link", { name: "PBS-EEEE-FFFF-03" })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Rows per page"), "50");
    await waitFor(() => expect(backend.calls.list.at(-1)).toMatchObject({ page: "1", pageSize: "50" }));
  });

  it("empty state without bookings, and a filtered empty state with a reset", async () => {
    server.use(...serviceBookingsBackend({ items: [] }).handlers);
    renderWithProviders(<ServiceBookingsView />);
    expect(await screen.findByText("No service bookings yet")).toBeInTheDocument();
  });

  it("filtered empty state offers to show all bookings", async () => {
    navigation.reset("/dashboard/service-bookings", "q=nobody");
    server.use(...serviceBookingsBackend().handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceBookingsView />);
    expect(await screen.findByText("No matching bookings")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all bookings" }));
    await waitFor(() => expect(navigation.current.search).toBe(""));
  });

  it("loading, then an error with a working retry", async () => {
    const failing = serviceBookingsBackend({ listError: { status: 500, body: { success: false, message: "Something went wrong", code: "INTERNAL_ERROR" } } });
    server.use(...failing.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceBookingsView />);

    expect(await screen.findByText("Could not load service bookings")).toBeInTheDocument();
    expect(screen.getByText("Something went wrong")).toBeInTheDocument();
    server.use(...serviceBookingsBackend().handlers);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await bookingsTable()).toBeInTheDocument();
  });
});

describe("Service booking details", () => {
  it("shows booking info, service and address snapshots, customer, provider and the timeline", async () => {
    const backend = serviceBookingsBackend();
    server.use(...backend.handlers);
    renderWithProviders(<ServiceBookingDetailView bookingId="2" />);

    expect(await screen.findByRole("heading", { name: "Booking PBS-CCCC-DDDD-02" })).toBeInTheDocument();
    expect(backend.calls.detail).toEqual(["2"]);
    expect(screen.getByText("Kitchen sink is leaking")).toBeInTheDocument();

    // Service snapshot (as booked)
    expect(screen.getByText("Service (as booked)")).toBeInTheDocument();
    expect(screen.getByText("Plumbing by Mohan")).toBeInTheDocument();
    expect(screen.getByText("Fixed price · ₹499")).toBeInTheDocument();

    // Address snapshot
    for (const text of ["+919800000501", "12 Lake Road", "Salt Lake", "North 24 Parganas", "700091", "12 Lake Road, Salt Lake, Kolkata, West Bengal 700091"]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    const map = screen.getByRole("link", { name: /22\.58, 88\.41/ });
    expect(map).toHaveAttribute("href", "https://www.google.com/maps?q=22.58,88.41");
    expect(map).toHaveAttribute("target", "_blank");
    expect(map).toHaveAttribute("rel", "noopener noreferrer");

    // Provider
    expect(screen.getAllByText("Mohan AC Works").length).toBeGreaterThan(0);
    expect(screen.getByText("Approved")).toBeInTheDocument();

    // Timeline, oldest first, with a deleted actor and a reason
    const timeline = screen.getByRole("list", { name: "Booking timeline" });
    const entries = within(timeline).getAllByRole("listitem");
    expect(entries.map((li) => li.querySelector("span.text-sm")?.textContent)).toEqual(["Booking requested", "Accepted by provider", "Cancelled"]);
    expect(within(entries[1]).getByText(/Mohan Kumar \(Provider\)/)).toBeInTheDocument();
    expect(within(entries[1]).getByLabelText("From Pending to Accepted")).toBeInTheDocument();
    expect(within(entries[2]).getByText(/Deleted user \(Customer\)/)).toBeInTheDocument();
    expect(within(entries[2]).getByText("Plans changed")).toBeInTheDocument();

    // Only the support actions an ACCEPTED booking allows.
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Mark as completed", "Cancel booking"]);
  });

  it("complete: checks the amount, needs a reason, then allows correcting the amount", async () => {
    const backend = serviceBookingsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceBookingDetailView bookingId="2" />);

    await user.click(await screen.findByRole("button", { name: "Mark as completed" }));
    let dialog = await screen.findByRole("alertdialog");
    const submit = within(dialog).getByRole("button", { name: "Mark as completed" });
    expect(submit).toBeDisabled(); // no reason yet
    await user.type(within(dialog).getByLabelText(/^Reason/), "Provider had no internet");
    await user.click(submit);
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter an amount more than 0");
    expect(backend.calls.actions).toHaveLength(0);
    await user.type(within(dialog).getByLabelText("Final amount (INR)"), "650");
    await user.click(submit);
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Booking completed."));
    expect(backend.calls.actions).toEqual([{ action: "complete", bookingId: "2", body: { finalAmount: "650", reason: "Provider had no internet" } }]);

    await user.click(await screen.findByRole("button", { name: "Correct final amount" }));
    expect(screen.queryByRole("button", { name: "Cancel booking" })).toBeNull();
    dialog = await screen.findByRole("alertdialog");
    const input = within(dialog).getByLabelText("Final amount (INR)");
    expect(input).toHaveValue("650");
    await user.clear(input);
    await user.type(input, "560");
    await user.type(within(dialog).getByLabelText(/^Reason/), "Typing mistake");
    await user.click(within(dialog).getByRole("button", { name: "Correct final amount" }));
    expect(await screen.findByText("₹560")).toBeInTheDocument();
    expect(backend.calls.actions.at(-1)).toMatchObject({ action: "final-amount", body: { finalAmount: "560" } });
  });

  it("cancel: sends the reason; no action is left afterwards", async () => {
    const backend = serviceBookingsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceBookingDetailView bookingId="2" />);
    await user.click(await screen.findByRole("button", { name: "Cancel booking" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.type(within(dialog).getByLabelText(/^Reason/), "Provider is ill");
    await user.click(within(dialog).getByRole("button", { name: "Cancel booking" }));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Booking actions" })).toBeNull());
    expect(backend.calls.actions).toEqual([{ action: "cancel", bookingId: "2", body: { reason: "Provider is ill" } }]);
  });

  it("a booking changed by someone else: shows the error, closes the dialog and reloads", async () => {
    const backend = serviceBookingsBackend({ actionError: { status: 409, body: { success: false, message: "This booking is CANCELLED", code: "INVALID_BOOKING_TRANSITION" } } });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceBookingDetailView bookingId="2" />);
    await user.click(await screen.findByRole("button", { name: "Cancel booking" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.type(within(dialog).getByLabelText(/^Reason/), "Provider is ill");
    await user.click(within(dialog).getByRole("button", { name: "Cancel booking" }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("This booking is CANCELLED"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(backend.calls.detail.length).toBeGreaterThan(1));
  });

  it("complaint: shows payment and review, settles with 0, removes the review", async () => {
    const detail = {
      ...BOOKING_DETAIL,
      booking: {
        ...BOOKING_DETAIL.booking,
        status: "DISPUTED",
        statusReason: "Still leaking",
        pricing: { ...BOOKING_DETAIL.booking.pricing, finalAmount: "650.00" },
        payment: { method: "CASH", status: "PAID", amount: "650.00", paidAt: "2026-12-21T09:00:00.000Z" },
        review: { rating: 1, comment: "rude words", createdAt: "2026-12-21T10:00:00.000Z" },
      },
    };
    const backend = serviceBookingsBackend({ detail });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceBookingDetailView bookingId="2" />);
    expect(await screen.findByText(/^₹650 received/)).toBeInTheDocument();
    expect(screen.getByText("1 out of 5")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Settle complaint" }));
    let dialog = await screen.findByRole("alertdialog");
    const input = within(dialog).getByLabelText("Final amount (INR)");
    expect(input).toHaveValue("650.00");
    await user.clear(input);
    await user.type(input, "0");
    await user.type(within(dialog).getByLabelText(/^Reason/), "Money returned");
    await user.click(within(dialog).getByRole("button", { name: "Settle complaint" }));
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Complaint settled."));
    expect(backend.calls.actions[0]).toEqual({ action: "resolve-dispute", bookingId: "2", body: { finalAmount: "0", reason: "Money returned" } });

    await user.click(await screen.findByRole("button", { name: "Remove review" }));
    dialog = await screen.findByRole("alertdialog");
    await user.type(within(dialog).getByLabelText(/^Reason/), "Abusive words");
    await user.click(within(dialog).getByRole("button", { name: "Remove review" }));
    await waitFor(() => expect(screen.queryByText("rude words")).toBeNull());
    expect(backend.calls.actions[1]).toEqual({ action: "remove-review", bookingId: "2", body: { reason: "Abusive words" } });
  });

  it("actions per status and the amount rule", () => {
    const actions = (status, over) => bookingActionsFor({ status, ...over });
    expect(["REQUESTED", "ACCEPTED", "IN_PROGRESS", "COMPLETED", "DISPUTED", "REJECTED", "CANCELLED"].map((s) => actions(s))).toEqual([["cancel"], ["complete", "cancel"], ["complete", "cancel"], ["correctAmount"], ["resolveDispute"], [], []]);
    expect(actions("COMPLETED", { pricing: { pricingModel: "FREE" }, review: { rating: 1 } })).toEqual(["removeReview"]);
    expect(checkFinalAmount("0", { allowZero: true })).toBeNull();
    for (const ok of ["650", "650.5", " 1.00 "]) expect(checkFinalAmount(ok)).toBeNull();
    for (const bad of ["", "0", "-1", "1.555", "1,000", "abc"]) expect(checkFinalAmount(bad)).not.toBeNull();
  });

  it("a booking without a service snapshot says so", async () => {
    server.use(...serviceBookingsBackend({ detail: { ...BOOKING_DETAIL, serviceSnapshot: null, events: [] } }).handlers);
    renderWithProviders(<ServiceBookingDetailView bookingId="2" />);
    expect(await screen.findByText(/No service snapshot was recorded/)).toBeInTheDocument();
    expect(screen.getByText("No events recorded for this booking.")).toBeInTheDocument();
  });

  it("unknown booking: not found, without a retry button", async () => {
    server.use(...serviceBookingsBackend({ detailError: { status: 404, body: { success: false, message: "Booking not found", code: "BOOKING_NOT_FOUND" } } }).handlers);
    renderWithProviders(<ServiceBookingDetailView bookingId="999" />);
    expect(await screen.findByRole("heading", { name: "Booking not found" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("link", { name: /Back to Service Bookings/ })).toHaveAttribute("href", "/dashboard/service-bookings");
  });

  it("other errors can be retried", async () => {
    server.use(...serviceBookingsBackend({ detailError: { status: 500, body: { success: false, message: "Something went wrong", code: "INTERNAL_ERROR" } } }).handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceBookingDetailView bookingId="2" />);
    expect(await screen.findByText("Could not load the booking")).toBeInTheDocument();
    server.use(...serviceBookingsBackend().handlers);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Booking PBS-CCCC-DDDD-02" })).toBeInTheDocument();
  });

  it("timeline renders a SYSTEM event without an actor", () => {
    renderWithProviders(<BookingTimeline events={[{ id: 1, eventType: "BOOKING_EXPIRED", fromStatus: "REQUESTED", toStatus: "CANCELLED", actorRole: "SYSTEM", actor: null, reason: null, createdAt: "2026-12-15T12:00:00.000Z" }]} />);
    expect(screen.getByText("Expired")).toBeInTheDocument();
    expect(screen.getByText(/^System ·/)).toBeInTheDocument();
  });
});

describe("Service booking settings", () => {
  it("form rules match the backend (0-10080 whole minutes)", () => {
    const ok = (v) => bookingSettingsFormSchema.safeParse({ cancelCutoffMinutes: v }).success;
    expect(ok("0")).toBe(true);
    expect(ok("60")).toBe(true);
    expect(ok("10080")).toBe(true);
    for (const bad of ["", "-1", "10081", "1.5", "abc"]) expect(ok(bad)).toBe(false);
    expect(describeMinutes(90)).toBe("1 hour 30 minutes");
    expect(describeMinutes(1440)).toBe("1 day");
    expect(cutoffRule(0)).toBe("until the scheduled start time");
    expect(cutoffRule(60)).toBe("until 1 hour before the scheduled time");
  });

  it("shows the defaults when nothing is saved, and the fixed pending rule", async () => {
    const backend = bookingSettingsBackend();
    server.use(...backend.handlers);
    renderWithProviders(<ServiceBookingSettingsView />);

    expect(await screen.findByRole("heading", { name: "Service Booking Settings" })).toBeInTheDocument();
    expect(screen.getByLabelText("Accepted bookings: cancellation cutoff")).toHaveValue("60");
    expect(screen.getByText("Using default values")).toBeInTheDocument();
    expect(screen.getByText("Can be cancelled at any time")).toBeInTheDocument();
    expect(screen.getByText("Not saved yet: the default values are in use.")).toBeInTheDocument();
    expect(screen.getByText("30 minutes from now")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled(); // nothing changed yet
  });

  it("Super Admin: validates, asks for confirmation, saves with the version and shows feedback", async () => {
    const backend = bookingSettingsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceBookingSettingsView />);

    const input = await screen.findByLabelText("Accepted bookings: cancellation cutoff");
    await user.clear(input);
    await user.type(input, "20000");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("Must be at most 10080 minutes (7 days)")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).toBeNull();

    await user.clear(input);
    await user.type(input, "90");
    expect(input).toHaveAccessibleDescription(/until 1 hour 30 minutes before the scheduled time/);
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/until 1 hour 30 minutes before the scheduled time \(currently until 1 hour before/)).toBeInTheDocument();
    expect(backend.calls.put).toHaveLength(0); // nothing is sent before confirming
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(backend.calls.put).toEqual([{ cancelCutoffMinutes: 90, expectedVersion: "default" }]));
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Service Booking Settings saved."));
    expect(await screen.findByText(/Last saved .* by Asha Roy\./)).toBeInTheDocument();
    expect(screen.getByText("Saved")).toBeInTheDocument();
  });

  it("cancelling the confirmation sends nothing", async () => {
    const backend = bookingSettingsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceBookingSettingsView />);
    const input = await screen.findByLabelText("Accepted bookings: cancellation cutoff");
    await user.clear(input);
    await user.type(input, "30");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(backend.calls.put).toHaveLength(0);
  });

  it("a save after someone else's change gets 409 and offers to reload", async () => {
    const backend = bookingSettingsBackend({ changedElsewhere: true });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceBookingSettingsView />);

    const input = await screen.findByLabelText("Accepted bookings: cancellation cutoff");
    await user.clear(input);
    await user.type(input, "120");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save" }));

    expect(await screen.findByText(/changed by someone else/, { selector: "span" })).toBeInTheDocument();
    expect(toasts.error).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Reload current settings" }));
    await waitFor(() => expect(screen.getByLabelText("Accepted bookings: cancellation cutoff")).toHaveValue("45"));
    expect(screen.queryByRole("button", { name: "Reload current settings" })).toBeNull();
  });

  it("backend validation errors are shown on the field", async () => {
    const backend = bookingSettingsBackend({
      putError: { status: 400, body: { success: false, message: "Validation failed", code: "VALIDATION_ERROR", details: [{ field: "cancelCutoffMinutes", message: "cancelCutoffMinutes can be at most 10080 (7 days)" }] } },
    });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceBookingSettingsView />);
    const input = await screen.findByLabelText("Accepted bookings: cancellation cutoff");
    await user.clear(input);
    await user.type(input, "100");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("cancelCutoffMinutes can be at most 10080 (7 days)")).toBeInTheDocument();
    expect(toasts.error).toHaveBeenCalledWith("Validation failed");
  });

  it("'Use default value' fills 60 without saving", async () => {
    const backend = bookingSettingsBackend({ stored: { cancelCutoffMinutes: 180 } });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceBookingSettingsView />);
    const input = await screen.findByLabelText("Accepted bookings: cancellation cutoff");
    expect(input).toHaveValue("180");
    await user.click(screen.getByRole("button", { name: "Use default value" }));
    expect(input).toHaveValue("60");
    expect(backend.calls.put).toHaveLength(0);
  });

  it("is read-only for admins who are not Super Admin", async () => {
    session.access = { permissions: ["services.approve"], isSuperAdmin: false };
    server.use(...bookingSettingsBackend({ canEdit: false, stored: { cancelCutoffMinutes: 120 } }).handlers);
    renderWithProviders(<ServiceBookingSettingsView />);

    expect(await screen.findByText(/Only a Super Admin can change them/)).toBeInTheDocument();
    expect(screen.getByLabelText("Accepted bookings: cancellation cutoff")).toBeDisabled();
    expect(screen.getByLabelText("Accepted bookings: cancellation cutoff")).toHaveValue("120");
    expect(screen.queryByRole("button", { name: "Save settings" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Use default value" })).toBeNull();
  });

  it("load error with a working retry", async () => {
    server.use(
      http.get(`${API}/admin/settings/service-booking`, () =>
        HttpResponse.json({ success: false, message: "Something went wrong", code: "INTERNAL_ERROR" }, { status: 500 })
      )
    );
    const user = userEvent.setup();
    renderWithProviders(<ServiceBookingSettingsView />);
    expect(await screen.findByText("Could not load the Service Booking Settings")).toBeInTheDocument();
    server.use(...bookingSettingsBackend().handlers);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Accepted bookings: cancellation cutoff")).toHaveValue("60");
  });
});
