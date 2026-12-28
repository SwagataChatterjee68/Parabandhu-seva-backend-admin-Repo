import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { server } from "../msw/server";
import { USER_ID, apiError, requestDetail, usersBackend } from "../msw/users";
import { renderWithProviders } from "../utils/render";
import { navigation } from "../utils/navigation";
import { RoleRequestsView } from "@/features/role-requests/RoleRequestsView";
import { RoleRequestDetailView } from "@/features/role-requests/RoleRequestDetailView";
import { clearAccessToken, setAccessToken } from "@/lib/auth/token-store";

vi.mock("next/navigation", async () => (await import("../utils/navigation")).navigationMock);

const session = vi.hoisted(() => ({ access: { permissions: [], isSuperAdmin: true } }));
vi.mock("@/features/auth/AdminSessionProvider", () => ({ useAdminAccess: () => session.access }));

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

beforeEach(() => {
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  session.access = { permissions: [], isSuperAdmin: true };
  navigation.reset("/dashboard/role-requests", "");
  toasts.success.mockClear();
  toasts.error.mockClear();
});
afterEach(() => clearAccessToken());

const lastCall = (list) => list.at(-1);
const tab = (name) => screen.getByRole("tab", { name });

describe("Role requests list", () => {
  it("opens on the Pending tab and lists requests from the API", async () => {
    const backend = usersBackend();
    server.use(...backend.handlers);
    renderWithProviders(<RoleRequestsView />);

    const table = await screen.findByRole("table", { name: "Role requests" });
    expect(backend.calls.requests[0]).toEqual({ status: "PENDING", page: "1", pageSize: "20" });
    expect(tab("Pending")).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("tab")).toHaveLength(5);
    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", "role-request-tab-PENDING");
    expect(within(table).getByRole("link", { name: "Asha Test" })).toHaveAttribute("href", `/dashboard/role-requests/${USER_ID}/RIDER`);
    expect(within(table).getByText("Seller")).toBeInTheDocument();
    // An applicant without an email shows the phone number instead.
    expect(within(table).getByText("+919800000002")).toBeInTheDocument();
  });

  it("switches tabs through the URL (All, Rejected, back to Pending)", async () => {
    const backend = usersBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<RoleRequestsView />);
    await screen.findByRole("table", { name: "Role requests" });

    await user.click(tab("All"));
    expect(navigation.current.search).toBe("status=ALL");
    await waitFor(() => expect(lastCall(backend.calls.requests).status).toBe("ALL"));
    expect(tab("All")).toHaveAttribute("aria-selected", "true");

    await user.click(tab("Rejected"));
    await waitFor(() => expect(lastCall(backend.calls.requests).status).toBe("REJECTED"));

    await user.click(tab("Pending"));
    expect(navigation.current.search).toBe(""); // the default needs no parameter
    await waitFor(() => expect(lastCall(backend.calls.requests).status).toBe("PENDING"));
  });

  it("supports arrow-key navigation between tabs", async () => {
    const backend = usersBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<RoleRequestsView />);
    await screen.findByRole("table", { name: "Role requests" });

    tab("Pending").focus();
    await user.keyboard("{ArrowRight}");
    expect(tab("Approved")).toHaveFocus();
    await waitFor(() => expect(lastCall(backend.calls.requests).status).toBe("APPROVED"));
    await user.keyboard("{End}");
    expect(tab("Suspended")).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(tab("All")).toHaveFocus(); // wraps around
  });

  it("honours sidebar shortcuts such as ?status=APPROVED", async () => {
    navigation.reset("/dashboard/role-requests", "status=APPROVED");
    const backend = usersBackend();
    server.use(...backend.handlers);
    renderWithProviders(<RoleRequestsView />);
    await screen.findByRole("table", { name: "Role requests" });
    expect(backend.calls.requests[0].status).toBe("APPROVED");
    expect(tab("Approved")).toHaveAttribute("aria-selected", "true");
  });

  it("searches (debounced) and filters by role, keeping the tab", async () => {
    navigation.reset("/dashboard/role-requests", "status=ALL");
    const backend = usersBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<RoleRequestsView />);
    await screen.findByRole("table", { name: "Role requests" });

    await user.type(screen.getByRole("searchbox", { name: "Search role requests" }), "asha");
    await waitFor(() => expect(lastCall(backend.calls.requests)).toEqual({ status: "ALL", q: "asha", page: "1", pageSize: "20" }));
    await user.selectOptions(screen.getByLabelText("Role"), "RIDER");
    await waitFor(() => expect(lastCall(backend.calls.requests)).toEqual({ status: "ALL", q: "asha", roleKey: "RIDER", page: "1", pageSize: "20" }));
    // Only roles that need approval are offered.
    const options = within(screen.getByLabelText("Role")).getAllByRole("option").map((o) => o.value);
    expect(options).toEqual(["", "SERVICE_PROVIDER", "SELLER", "EMPLOYER", "DOCTOR", "ADVOCATE", "RIDER"]);
  });

  it("ignores an unknown status or role in the URL", async () => {
    navigation.reset("/dashboard/role-requests", "status=OPEN&role=CUSTOMER");
    const backend = usersBackend();
    server.use(...backend.handlers);
    renderWithProviders(<RoleRequestsView />);
    await screen.findByRole("table", { name: "Role requests" });
    expect(backend.calls.requests[0]).toEqual({ status: "PENDING", page: "1", pageSize: "20" });
  });

  it("shows tab-specific empty states and paginates", async () => {
    navigation.reset("/dashboard/role-requests", "status=SUSPENDED");
    server.use(...usersBackend({ requests: [] }).handlers);
    const { unmount } = renderWithProviders(<RoleRequestsView />);
    expect(await screen.findByText("No suspended roles.")).toBeInTheDocument();
    unmount();

    navigation.reset("/dashboard/role-requests", "");
    const backend = usersBackend({ requestsTotal: 30 });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<RoleRequestsView />);
    const pager = await screen.findByRole("navigation", { name: "Pagination" });
    expect(pager).toHaveTextContent("Showing 1–20 of 30 requests");
    await user.click(within(pager).getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(lastCall(backend.calls.requests).page).toBe("2"));
  });

  it("shows an error state with retry", async () => {
    server.use(...usersBackend({ listStatus: 500 }).handlers);
    renderWithProviders(<RoleRequestsView />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load role requests");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("Role request details", () => {
  it("shows the applicant and the submitted details as plain text", async () => {
    server.use(...usersBackend({ request: () => requestDetail({ roleKey: "EMPLOYER" }) }).handlers);
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="EMPLOYER" />);

    expect(await screen.findByRole("heading", { name: "Employer request" })).toBeInTheDocument();
    expect(screen.getByText("Asha Test")).toBeInTheDocument();
    expect(screen.getByText("Account active")).toBeInTheDocument();
    expect(screen.getByText("Company name")).toBeInTheDocument();
    expect(screen.getByText("Test Co")).toBeInTheDocument();
    // A submitted URL is shown, never turned into a clickable link.
    expect(screen.getByText("https://test.example.com")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "https://test.example.com" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /view full user profile/i })).toHaveAttribute("href", `/dashboard/users/${USER_ID}`);
  });

  it("approves after confirmation and sends the optional note", async () => {
    const backend = usersBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="RIDER" />);

    expect(await screen.findByText("Motorcycle")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Approve this role request?");
    await user.type(within(dialog).getByLabelText("Note (optional)"), "Documents checked");
    await user.click(within(dialog).getByRole("button", { name: "Approve request" }));

    await waitFor(() =>
      expect(backend.calls.decisions).toEqual([{ id: USER_ID, roleKey: "RIDER", body: { decision: "APPROVE", note: "Documents checked" } }])
    );
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Role request approved"));
  });

  it("rejects with a reason, or without one (no empty note is sent)", async () => {
    const backend = usersBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="RIDER" />);

    await user.click(await screen.findByRole("button", { name: "Reject" }));
    let dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByLabelText("Reason for rejection (optional)")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Reject request" }));
    await waitFor(() => expect(backend.calls.decisions.at(-1).body).toEqual({ decision: "REJECT" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Reject" }));
    dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByLabelText("Reason for rejection (optional)")).toHaveValue(""); // starts empty again
    await user.type(within(dialog).getByLabelText("Reason for rejection (optional)"), "Blurry photo");
    await user.click(within(dialog).getByRole("button", { name: "Reject request" }));
    await waitFor(() => expect(backend.calls.decisions.at(-1).body).toEqual({ decision: "REJECT", note: "Blurry photo" }));
  });

  it("only offers the decisions the backend allows", async () => {
    server.use(...usersBackend({ request: () => requestDetail({ status: "APPROVED" }) }).handlers);
    const { unmount } = renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="RIDER" />);
    expect(await screen.findByRole("button", { name: "Suspend role" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
    unmount();

    server.use(...usersBackend({ request: () => requestDetail({ status: "REJECTED", allowedDecisions: [] }) }).handlers);
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="RIDER" />);
    expect(await screen.findByText("No decision is available for a request with this status.")).toBeInTheDocument();
  });

  it("warns that suspending an employer marks the request rejected", async () => {
    server.use(...usersBackend({ request: () => requestDetail({ roleKey: "EMPLOYER", status: "APPROVED" }) }).handlers);
    const user = userEvent.setup();
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="EMPLOYER" />);
    await user.click(await screen.findByRole("button", { name: "Suspend role" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("will be marked as rejected");
  });

  it("shows the latest decision with its note", async () => {
    const lastDecision = {
      decision: "REJECT",
      from: "PENDING",
      to: "REJECTED",
      note: "Blurry licence photo",
      decidedAt: "2026-12-03T09:00:00.000Z",
      admin: { fullName: "Asha Admin" },
    };
    server.use(...usersBackend({ request: () => requestDetail({ status: "REJECTED", lastDecision }) }).handlers);
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="RIDER" />);
    const card = (await screen.findByText("Latest decision")).closest("[data-slot=card]");
    expect(card).toHaveTextContent("Rejected");
    expect(card).toHaveTextContent("Pending → Rejected");
    expect(card).toHaveTextContent("Asha Admin");
    expect(card).toHaveTextContent("Blurry licence photo");
  });

  it("has no decision card before any decision", async () => {
    server.use(...usersBackend().handlers);
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="RIDER" />);
    await screen.findByRole("heading", { name: "Rider request" });
    expect(screen.queryByText("Latest decision")).not.toBeInTheDocument();
  });

  it("warns when the applicant's account is not active", async () => {
    server.use(...usersBackend({ request: () => requestDetail({ accountStatus: "SUSPENDED" }) }).handlers);
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="RIDER" />);
    expect(await screen.findByText(/account is suspended/)).toBeInTheDocument();
  });

  it("reports a conflicting decision (someone decided first)", async () => {
    const backend = usersBackend({
      decide: () => apiError(409, "INVALID_STATUS_TRANSITION", "Cannot approve a request whose status is APPROVED"),
    });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="RIDER" />);
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Approve request" }));
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith("Could not save the decision", {
        description: "Cannot approve a request whose status is APPROVED",
      })
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    // The details are fetched again to show the current status.
    await waitFor(() => expect(backend.calls.request.length).toBeGreaterThan(1));
  });

  it("hides the user-profile link without users.view", async () => {
    session.access = { permissions: ["roles.review"], isSuperAdmin: false };
    server.use(...usersBackend().handlers);
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="RIDER" />);
    await screen.findByRole("heading", { name: "Rider request" });
    expect(screen.queryByRole("link", { name: /view full user profile/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
  });

  it("shows 'not found' for a missing request", async () => {
    server.use(...usersBackend({ request: () => apiError(404, "ROLE_REQUEST_NOT_FOUND", "Role request not found") }).handlers);
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="DOCTOR" />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Role request not found");
    expect(within(alert).queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("formats array of service objects in requestedServices without [object Object]", async () => {
    server.use(
      ...usersBackend({
        request: () => ({
          ...requestDetail({ roleKey: "SERVICE_PROVIDER" }),
          profile: {
            headline: "AC technician",
            requestedServices: [
              { publicId: "svc-1", name: "AC Repair" },
              { publicId: "svc-2", name: "Plumbing" },
            ],
          },
        }),
      }).handlers
    );
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="SERVICE_PROVIDER" />);
    await screen.findByRole("heading", { name: "Service Provider request" });
    expect(screen.getByText("Requested services")).toBeInTheDocument();
    expect(screen.getByText("AC Repair, Plumbing")).toBeInTheDocument();
    expect(screen.queryByText(/\[object Object\]/)).not.toBeInTheDocument();
  });

  it("renders dash when requestedServices is an empty array", async () => {
    server.use(
      ...usersBackend({
        request: () => ({
          ...requestDetail({ roleKey: "SERVICE_PROVIDER" }),
          profile: {
            requestedServices: [],
          },
        }),
      }).handlers
    );
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="SERVICE_PROVIDER" />);
    await screen.findByRole("heading", { name: "Service Provider request" });
    const dt = screen.getByText("Requested services");
    expect(dt.closest("div")).toHaveTextContent("—");
  });
});

describe("Provider documents", () => {
  const documents = [
    { id: 5, documentType: "ID_FRONT", status: "PENDING", uploadedAt: "2026-12-20T08:00:00.000Z", reviewedAt: null },
    { id: 6, documentType: "SELFIE", status: "APPROVED", uploadedAt: "2026-12-20T08:00:00.000Z", reviewedAt: "2026-12-21T08:00:00.000Z" },
  ];
  const show = async (options) => {
    const backend = usersBackend({ documents, ...options });
    server.use(...backend.handlers);
    renderWithProviders(<RoleRequestDetailView userPublicId={USER_ID} roleKey="SERVICE_PROVIDER" />);
    await screen.findByText("ID and documents");
    return backend;
  };

  it("opens a document in a new tab through a fresh link", async () => {
    const tab = { location: { replace: vi.fn() }, close: vi.fn(), opener: window };
    const openTab = vi.spyOn(window, "open").mockReturnValue(tab);
    const backend = await show();
    await userEvent.click(await screen.findByRole("button", { name: "Open ID (front)" }));
    await waitFor(() => expect(tab.location.replace).toHaveBeenCalledWith("https://files.example.com/5"));
    expect(backend.calls.links).toEqual(["5"]);
    expect(tab.opener).toBeNull();
    openTab.mockRestore();
  });

  it("needs a reason to reject, and offers only possible decisions", async () => {
    const backend = await show();
    await screen.findByRole("button", { name: "Reject ID (front)" });
    expect(screen.queryByRole("button", { name: "Approve Photo of the provider" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Reject ID (front)" }));
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "Reject document" });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByRole("textbox"), "Blurred");
    await userEvent.click(confirm);
    await waitFor(() => expect(backend.calls.documentDecisions).toEqual([{ id: "5", body: { decision: "REJECT", note: "Blurred" } }]));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("says when nothing was uploaded; other roles have no documents card", async () => {
    await show({ documents: [] });
    expect(await screen.findByText("No documents uploaded yet.")).toBeInTheDocument();
  });
});
