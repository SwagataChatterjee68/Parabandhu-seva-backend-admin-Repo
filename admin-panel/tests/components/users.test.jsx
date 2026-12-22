import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { API, server } from "../msw/server";
import { OTHER_ID, USER_ID, USER_ITEMS, apiError, userDetail, usersBackend } from "../msw/users";
import { renderWithProviders } from "../utils/render";
import { navigation } from "../utils/navigation";
import { UsersView } from "@/features/users/UsersView";
import { UserDetailView } from "@/features/users/UserDetailView";
import { clearAccessToken, setAccessToken } from "@/lib/auth/token-store";

vi.mock("next/navigation", async () => (await import("../utils/navigation")).navigationMock);

const session = vi.hoisted(() => ({ access: { permissions: [], isSuperAdmin: true } }));
vi.mock("@/features/auth/AdminSessionProvider", () => ({ useAdminAccess: () => session.access }));

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

beforeEach(() => {
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  session.access = { permissions: [], isSuperAdmin: true };
  navigation.reset("/dashboard/users", "");
  toasts.success.mockClear();
  toasts.error.mockClear();
});
afterEach(() => clearAccessToken());

const asAdmin = (...permissions) => {
  session.access = { permissions, isSuperAdmin: false };
};
const lastCall = (list) => list.at(-1);

describe("Users list", () => {
  it("loads users from the API with the access token and default paging", async () => {
    const backend = usersBackend();
    server.use(...backend.handlers);
    renderWithProviders(<UsersView />);

    expect(screen.getByLabelText("Loading")).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Users" });
    expect(within(table).getByRole("link", { name: "Asha Test" })).toHaveAttribute("href", `/dashboard/users/${USER_ID}`);
    expect(within(table).getByText("+919800000001")).toBeInTheDocument();
    expect(within(table).getByText("Rider")).toBeInTheDocument();
    expect(within(table).getByText("Admin")).toBeInTheDocument();
    expect(within(table).getByText("Suspended")).toBeInTheDocument();
    expect(within(table).getByText("Never")).toBeInTheDocument();
    expect(backend.calls.authHeaders[0]).toBe("Bearer test-access-token");
    expect(backend.calls.users[0]).toEqual({ page: "1", pageSize: "20" });
    // Mobile cards carry the same people.
    expect(within(screen.getByRole("list", { name: "Users" })).getAllByRole("link")).toHaveLength(USER_ITEMS.length);
  });

  it("debounces the search and keeps it in the URL", async () => {
    const backend = usersBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<UsersView />);
    await screen.findByRole("table", { name: "Users" });

    await user.type(screen.getByRole("searchbox", { name: "Search users" }), "asha");
    expect(backend.calls.users.some((q) => q.q)).toBe(false); // nothing sent while typing
    await waitFor(() => expect(lastCall(backend.calls.users).q).toBe("asha"));
    expect(backend.calls.users.filter((q) => q.q).length).toBe(1); // one request, not one per key
    expect(navigation.router.replace).toHaveBeenLastCalledWith("/dashboard/users?q=asha", { scroll: false });
  });

  it("searches immediately on Enter and clears with the clear button", async () => {
    const backend = usersBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<UsersView />);
    await screen.findByRole("table", { name: "Users" });

    await user.type(screen.getByRole("searchbox", { name: "Search users" }), "+9198{Enter}");
    await waitFor(() => expect(lastCall(backend.calls.users).q).toBe("+9198"));
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    await waitFor(() => expect(lastCall(backend.calls.users).q).toBeUndefined());
    expect(navigation.current.search).toBe("");
  });

  it("reads filters from the URL and maps them to the API query", async () => {
    navigation.reset("/dashboard/users", "status=SUSPENDED&role=customer&from=2026-01-01&to=2026-02-01&page=2&pageSize=50&q=ravi");
    const backend = usersBackend({ usersTotal: 120 });
    server.use(...backend.handlers);
    renderWithProviders(<UsersView />);
    await screen.findByRole("table", { name: "Users" });

    expect(backend.calls.users[0]).toEqual({
      q: "ravi",
      status: "SUSPENDED",
      roleKey: "CUSTOMER",
      registeredFrom: "2026-01-01",
      registeredTo: "2026-02-01",
      page: "2",
      pageSize: "50",
    });
    expect(screen.getByRole("heading", { name: "Customers" })).toBeInTheDocument();
    expect(screen.getByLabelText("Status")).toHaveValue("SUSPENDED");
    expect(screen.getByLabelText("Role")).toHaveValue("CUSTOMER");
    expect(screen.getByLabelText("Registered from")).toHaveValue("2026-01-01");
    expect(screen.getByRole("searchbox", { name: "Search users" })).toHaveValue("ravi");
  });

  it("ignores invalid filter values instead of sending them", async () => {
    navigation.reset("/dashboard/users", "status=BANNED&role=ADMIN&from=2026-02-30&to=nope&page=-3&pageSize=1000");
    const backend = usersBackend();
    server.use(...backend.handlers);
    renderWithProviders(<UsersView />);
    await screen.findByRole("table", { name: "Users" });
    expect(backend.calls.users[0]).toEqual({ page: "1", pageSize: "20" });
  });

  it("changing a filter updates the URL and returns to page 1", async () => {
    navigation.reset("/dashboard/users", "page=3");
    const backend = usersBackend({ usersTotal: 100 });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<UsersView />);
    await screen.findByRole("table", { name: "Users" });

    await user.selectOptions(screen.getByLabelText("Status"), "SUSPENDED");
    expect(navigation.router.replace).toHaveBeenLastCalledWith("/dashboard/users?status=SUSPENDED", { scroll: false });
    await waitFor(() => expect(lastCall(backend.calls.users)).toEqual({ status: "SUSPENDED", page: "1", pageSize: "20" }));

    await user.selectOptions(screen.getByLabelText("Role"), "JOB_SEEKER");
    await waitFor(() => expect(lastCall(backend.calls.users).roleKey).toBe("JOB_SEEKER"));
    expect(screen.getByRole("heading", { name: "Job Seekers" })).toBeInTheDocument();
  });

  it("sorts by registration date (newest first by default)", async () => {
    const backend = usersBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<UsersView />);
    await screen.findByRole("table", { name: "Users" });

    const sort = screen.getByLabelText("Sort by registration");
    expect(sort).toHaveValue("newest");
    await user.selectOptions(sort, "oldest");
    expect(navigation.current.search).toBe("sort=oldest");
    await waitFor(() => expect(lastCall(backend.calls.users)).toEqual({ sort: "oldest", page: "1", pageSize: "20" }));
    await user.selectOptions(sort, "newest");
    expect(navigation.current.search).toBe("");
  });

  it("shows email in its own column", async () => {
    server.use(...usersBackend().handlers);
    renderWithProviders(<UsersView />);
    const table = await screen.findByRole("table", { name: "Users" });
    expect(within(table).getByRole("columnheader", { name: "Email" })).toBeInTheDocument();
    expect(within(table).getByRole("cell", { name: "asha@test.example.com" })).toBeInTheDocument();
  });

  it("paginates with accurate counts", async () => {
    const backend = usersBackend({ usersTotal: 45 });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<UsersView />);
    await screen.findByRole("table", { name: "Users" });

    const pager = screen.getByRole("navigation", { name: "Pagination" });
    expect(pager).toHaveTextContent("Showing 1–20 of 45 users");
    expect(pager).toHaveTextContent("Page 1 of 3");
    expect(within(pager).getByRole("button", { name: "Previous page" })).toBeDisabled();

    await user.click(within(pager).getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(lastCall(backend.calls.users).page).toBe("2"));
    expect(navigation.current.search).toBe("page=2");
    await waitFor(() => expect(screen.getByRole("navigation", { name: "Pagination" })).toHaveTextContent("Showing 21–40 of 45 users"));

    await user.selectOptions(within(screen.getByRole("navigation", { name: "Pagination" })).getByLabelText("Rows per page"), "50");
    await waitFor(() => expect(lastCall(backend.calls.users)).toEqual({ page: "1", pageSize: "50" }));
  });

  it("shows a filtered empty state with a working Clear filters button", async () => {
    navigation.reset("/dashboard/users", "q=nobody&status=DELETED");
    const backend = usersBackend({ users: [] });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<UsersView />);

    expect(await screen.findByText("No users match these filters")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Pagination" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(navigation.current.search).toBe("");
    await waitFor(() => expect(lastCall(backend.calls.users)).toEqual({ page: "1", pageSize: "20" }));
  });

  it("shows the plain empty state when there are no users at all", async () => {
    server.use(...usersBackend({ users: [] }).handlers);
    renderWithProviders(<UsersView />);
    expect(await screen.findByText("No users yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^clear$/i })).toBeDisabled();
  });

  it("shows an error with retry", async () => {
    const backend = usersBackend();
    // The first request fails; returning nothing lets the retry reach the normal handler.
    let fails = true;
    server.use(
      http.get(`${API}/admin/users`, () => {
        if (!fails) return undefined;
        fails = false;
        return apiError(500, "INTERNAL_ERROR", "Something failed on the server");
      }),
      ...backend.handlers
    );
    const user = userEvent.setup();
    renderWithProviders(<UsersView />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load users");
    expect(alert).toHaveTextContent("Something failed on the server");
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("table", { name: "Users" })).toBeInTheDocument();
  });
});

describe("User details", () => {
  it("shows the profile, roles with their statuses and the account", async () => {
    server.use(...usersBackend().handlers);
    renderWithProviders(<UserDetailView publicId={USER_ID} />);

    expect(await screen.findByRole("heading", { name: "Asha Test" })).toBeInTheDocument();
    expect(screen.getByText("Account active")).toBeInTheDocument();
    expect(screen.getByText("asha@test.example.com")).toBeInTheDocument();
    expect(screen.getByText("Verified")).toBeInTheDocument();
    expect(screen.getByText("Not verified")).toBeInTheDocument();
    expect(screen.getByText("Female")).toBeInTheDocument();
    expect(screen.getByText("Test-only bio")).toBeInTheDocument();
    expect(screen.getByText("2 app")).toBeInTheDocument();
    const roles = screen.getByRole("list", { name: "User roles" });
    const [customer, rider] = within(roles).getAllByRole("listitem");
    expect(customer).toHaveTextContent("Customer");
    expect(customer).toHaveTextContent("Active");
    expect(rider).toHaveTextContent("Pending");
    expect(within(rider).getByRole("link", { name: "Review Rider request" })).toHaveAttribute(
      "href",
      `/dashboard/role-requests/${USER_ID}/RIDER`
    );
    expect(screen.getByRole("link", { name: "Back to users" })).toHaveAttribute("href", "/dashboard/users");
  });

  it("suspends after confirmation, sends the reason and reports revoked sessions", async () => {
    let status = "ACTIVE";
    const backend = usersBackend({
      detail: () => userDetail({ status }),
      setStatus: (_id, body) => {
        status = body.status;
        return { user: { id: USER_ID }, previousStatus: "ACTIVE", status: body.status, sessionsRevoked: 2 };
      },
    });
    server.use(...backend.handlers);
    asAdmin("users.view", "users.manage");
    const user = userEvent.setup();
    renderWithProviders(<UserDetailView publicId={USER_ID} />);

    await user.click(await screen.findByRole("button", { name: "Suspend account" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Suspend this account?");
    expect(dialog).toHaveTextContent("signed out of every device");
    expect(backend.calls.status).toHaveLength(0); // nothing happens before confirming

    await user.type(within(dialog).getByLabelText(/reason/i), "  Repeated spam  ");
    await user.click(within(dialog).getByRole("button", { name: "Suspend account" }));

    await waitFor(() => expect(backend.calls.status).toEqual([{ id: USER_ID, body: { status: "SUSPENDED", reason: "Repeated spam" } }]));
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Account suspended", { description: "2 active sessions signed out." }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    // The page reloads the user and now offers Reactivate.
    expect(await screen.findByRole("button", { name: "Reactivate account" })).toBeInTheDocument();
    expect(screen.getByText("Account suspended")).toBeInTheDocument();
  });

  it("will not suspend until a reason of at least 3 characters is given", async () => {
    const backend = usersBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<UserDetailView publicId={USER_ID} />);

    await user.click(await screen.findByRole("button", { name: "Suspend account" }));
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "Suspend account" });
    const reason = within(dialog).getByLabelText(/reason for suspension/i);
    expect(reason).toBeRequired();
    expect(dialog).toHaveTextContent("Required, at least 3 characters.");
    expect(confirm).toBeDisabled();
    await user.type(reason, "  ab ");
    expect(confirm).toBeDisabled(); // spaces do not count
    await user.type(reason, "c");
    expect(confirm).toBeEnabled();
    expect(backend.calls.status).toHaveLength(0);
  });

  it("shows the role-specific details each role holder submitted", async () => {
    server.use(...usersBackend().handlers);
    renderWithProviders(<UserDetailView publicId={USER_ID} />);
    const details = await screen.findByRole("group", { name: "Rider details" });
    expect(details).toHaveTextContent("Vehicle type: Motorcycle");
    expect(details).toHaveTextContent("Vehicle number: —");
    expect(screen.queryByRole("group", { name: "Customer details" })).not.toBeInTheDocument();
  });

  it("reactivates without a reason (no empty reason is sent)", async () => {
    const backend = usersBackend({ detail: () => userDetail({ status: "SUSPENDED" }) });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<UserDetailView publicId={USER_ID} />);

    await user.click(await screen.findByRole("button", { name: "Reactivate account" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Reactivate account" }));
    await waitFor(() => expect(backend.calls.status).toEqual([{ id: USER_ID, body: { status: "ACTIVE" } }]));
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Account reactivated", { description: undefined }));
  });

  it("cancelling the dialog changes nothing", async () => {
    const backend = usersBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<UserDetailView publicId={USER_ID} />);

    await user.click(await screen.findByRole("button", { name: "Suspend account" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(backend.calls.status).toHaveLength(0);
  });

  it("shows the backend's error when the change is refused", async () => {
    const backend = usersBackend({
      setStatus: () => apiError(409, "INVALID_STATUS_TRANSITION", "Cannot suspend an account whose status is SUSPENDED"),
    });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<UserDetailView publicId={USER_ID} />);

    await user.click(await screen.findByRole("button", { name: "Suspend account" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.type(within(dialog).getByLabelText(/reason/i), "Spam");
    await user.click(within(dialog).getByRole("button", { name: "Suspend account" }));
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith("Could not change the account status", {
        description: "Cannot suspend an account whose status is SUSPENDED",
      })
    );
    expect(toasts.success).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("hides status controls without users.manage", async () => {
    server.use(...usersBackend().handlers);
    asAdmin("users.view");
    renderWithProviders(<UserDetailView publicId={USER_ID} />);
    await screen.findByRole("heading", { name: "Asha Test" });
    expect(screen.queryByRole("button", { name: /suspend|reactivate/i })).not.toBeInTheDocument();
    // roles.review is also missing, so no review links either
    expect(screen.queryByRole("link", { name: /review/i })).not.toBeInTheDocument();
  });

  it("offers no controls on the admin's own account or another admin's account", async () => {
    server.use(...usersBackend({ detail: () => userDetail({ isSelf: true, isAdmin: true }) }).handlers);
    const { unmount } = renderWithProviders(<UserDetailView publicId={USER_ID} />);
    expect(await screen.findByText(/This is your own account/)).toBeInTheDocument();
    expect(screen.getByText("You")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /suspend|reactivate/i })).not.toBeInTheDocument();
    unmount();

    server.use(...usersBackend({ detail: () => userDetail({ isAdmin: true }) }).handlers);
    renderWithProviders(<UserDetailView publicId={OTHER_ID} />);
    expect(await screen.findByText(/This is an admin account/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /suspend|reactivate/i })).not.toBeInTheDocument();
  });

  it("shows 'User not found' for an unknown id (no retry)", async () => {
    server.use(...usersBackend({ detail: () => apiError(404, "USER_NOT_FOUND", "User not found") }).handlers);
    renderWithProviders(<UserDetailView publicId={OTHER_ID} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("User not found");
    expect(within(alert).queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("offers retry for other errors", async () => {
    let first = true;
    server.use(
      ...usersBackend({
        detail: () => (first ? ((first = false), apiError(500, "INTERNAL_ERROR", "Server error")) : userDetail()),
      }).handlers
    );
    const user = userEvent.setup();
    renderWithProviders(<UserDetailView publicId={USER_ID} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load this user");
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Asha Test" })).toBeInTheDocument();
  });

  it("never renders sensitive fields even if the API sent them", async () => {
    const leaky = { ...userDetail(), user: { ...userDetail().user, passwordHash: "$2b$12$leak" }, refreshToken: "rt-leak" };
    server.use(...usersBackend({ detail: () => leaky }).handlers);
    const { container } = renderWithProviders(<UserDetailView publicId={USER_ID} />);
    await screen.findByRole("heading", { name: "Asha Test" });
    expect(container.textContent).not.toMatch(/\$2b\$|rt-leak/);
  });
});
