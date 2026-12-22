import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { API, server } from "../msw/server";
import { adminBackend, fail, testProfile } from "../msw/admin-auth";
import { TooltipProvider } from "@/components/ui/tooltip";
import { createQueryClient } from "@/lib/query-client";
import { AdminSessionProvider } from "@/features/auth/AdminSessionProvider";
import { LoginScreen } from "@/features/auth/LoginScreen";
import { AdminShell } from "@/components/auth/AdminShell";
import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { clearAccessToken, getAccessToken } from "@/lib/auth/token-store";
import { emitSessionEnded } from "@/lib/auth/session-events";

const nav = vi.hoisted(() => ({
  pathname: "/dashboard",
  search: "",
  replace: vi.fn(),
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ replace: nav.replace, push: nav.push, prefetch: vi.fn() }),
}));

beforeEach(() => {
  clearAccessToken();
  nav.pathname = "/dashboard";
  nav.search = "";
  nav.replace.mockReset();
  nav.push.mockReset();
});
afterEach(() => clearAccessToken());

function renderApp(ui) {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false } });
  return render(
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
      <QueryClientProvider client={queryClient}>
        <AdminSessionProvider>
          <TooltipProvider delayDuration={0}>{ui}</TooltipProvider>
        </AdminSessionProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

const noRefreshCookie = () => adminBackend({ refresh: () => fail(401, "REFRESH_TOKEN_MISSING", "No admin session. Please log in.") });

describe("Protected dashboard (session restoration)", () => {
  it("restores the session from the refresh cookie after a reload", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    renderApp(<AdminShell>Secret dashboard</AdminShell>);

    expect(screen.getByRole("status")).toHaveTextContent(/checking your session/i);
    expect(await screen.findByText("Secret dashboard")).toBeInTheDocument();
    expect(screen.getByText("Unit Test Admin")).toBeInTheDocument();
    expect(backend.calls).toMatchObject({ refresh: 1, me: 1 });
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("sends signed-out visitors to /login, remembering the page", async () => {
    server.use(...noRefreshCookie().handlers);
    nav.pathname = "/dashboard/audit-logs";
    renderApp(<AdminShell>Secret dashboard</AdminShell>);

    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/login?next=%2Fdashboard%2Faudit-logs"));
    expect(screen.queryByText("Secret dashboard")).not.toBeInTheDocument();
  });

  it("shows a retry screen when the server cannot be reached (and does not log out)", async () => {
    server.use(http.post(`${API}/admin/auth/refresh`, () => HttpResponse.error()));
    renderApp(<AdminShell>Secret dashboard</AdminShell>);

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not check your session/i);
    expect(nav.replace).not.toHaveBeenCalled();

    const backend = adminBackend();
    server.use(...backend.handlers);
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByText("Secret dashboard")).toBeInTheDocument();
  });

  it("a CSRF block during restore shows a security error, not the login page", async () => {
    const backend = adminBackend({ refresh: () => fail(403, "CSRF_CHECK_FAILED", "Request blocked: untrusted origin") });
    server.use(...backend.handlers);
    renderApp(<AdminShell>Secret dashboard</AdminShell>);

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not check your session/i);
    expect(nav.replace).not.toHaveBeenCalled();
    expect(screen.queryByText("Secret dashboard")).not.toBeInTheDocument();
  });

  it("shows only the modules the admin's permissions allow", async () => {
    server.use(...adminBackend({ profile: testProfile({ admin: { permissions: ["audit_logs.view"] } }) }).handlers);
    renderApp(<AdminShell>body</AdminShell>);
    await screen.findByText("body");

    const sidebar = document.querySelector("aside");
    expect(within(sidebar).getByText("Dashboard")).toBeInTheDocument();
    expect(within(sidebar).getByText("Audit Logs")).toBeInTheDocument();
    for (const hidden of ["All Users", "Role Requests", "Payments", "Doctors", "Permissions", "Admin Users"]) {
      expect(within(sidebar).queryByText(hidden)).not.toBeInTheDocument();
    }
  });

  it("shows every module, including Super Admin pages, to the Super Admin", async () => {
    server.use(
      ...adminBackend({ profile: testProfile({ admin: { roles: ["SUPER_ADMIN"], permissions: [], isSuperAdmin: true } }) }).handlers
    );
    renderApp(<AdminShell>body</AdminShell>);
    await screen.findByText("body");
    const sidebar = document.querySelector("aside");
    expect(within(sidebar).getByText("Permissions")).toBeInTheDocument();
    expect(within(sidebar).getByText("Wallets")).toBeInTheDocument();
    expect(screen.getByText("Super Admin")).toBeInTheDocument();
  });

  it("signs out: calls the API, forgets the token and goes to /login", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderApp(<AdminShell>body</AdminShell>);
    await screen.findByText("body");
    expect(getAccessToken()).toBe("access-1");

    await user.click(screen.getByText("Unit Test Admin"));
    await user.click(await screen.findByRole("menuitem", { name: /sign out/i }));

    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/login?reason=signed-out"));
    expect(backend.calls.logout).toBe(1);
    expect(backend.calls.lastLogoutAuth).toBe("Bearer access-1");
    expect(getAccessToken()).toBeNull();
    expect(screen.queryByText("body")).not.toBeInTheDocument();
  });

  it("returns to /login with a reason when the session ends mid-use", async () => {
    server.use(...adminBackend().handlers);
    renderApp(<AdminShell>body</AdminShell>);
    await screen.findByText("body");

    act(() => emitSessionEnded("revoked"));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/login?next=%2Fdashboard&reason=revoked"));
    expect(getAccessToken()).toBeNull();
  });
});

describe("Login page", () => {
  beforeEach(() => {
    nav.pathname = "/login";
  });

  async function openLogin() {
    renderApp(<LoginScreen />);
    return screen.findByRole("heading", { name: "Sign in" });
  }

  it("validates required fields and email format", async () => {
    server.use(...noRefreshCookie().handlers);
    const user = userEvent.setup();
    await openLogin();
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Email is required")).toBeInTheDocument();
    expect(screen.getByText("Password is required")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Email"), "not-an-email");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Enter a valid email address")).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "true");
  });

  it("shows and hides the password", async () => {
    server.use(...noRefreshCookie().handlers);
    const user = userEvent.setup();
    await openLogin();
    const password = screen.getByLabelText("Password");
    expect(password).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(password).toHaveAttribute("type", "text");
    await user.click(screen.getByRole("button", { name: "Hide password" }));
    expect(password).toHaveAttribute("type", "password");
  });

  it("shows a safe error for wrong credentials and clears the password", async () => {
    // MSW uses the first matching handler, so the specific one goes first.
    server.use(
      http.post(`${API}/admin/auth/login`, () => fail(401, "INVALID_CREDENTIALS", "Invalid email or password")),
      ...noRefreshCookie().handlers
    );
    const user = userEvent.setup();
    await openLogin();
    await user.type(screen.getByLabelText("Email"), "admin@test.example.com");
    await user.type(screen.getByLabelText("Password"), "WrongPass1");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password.");
    expect(screen.getByLabelText("Password")).toHaveValue("");
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("explains rate limiting", async () => {
    server.use(
      http.post(`${API}/admin/auth/login`, () =>
        fail(429, "LOGIN_RATE_LIMITED", "Too many failed login attempts.", { retryAfterSeconds: 300 })
      ),
      ...noRefreshCookie().handlers
    );
    const user = userEvent.setup();
    await openLogin();
    await user.type(screen.getByLabelText("Email"), "admin@test.example.com");
    await user.type(screen.getByLabelText("Password"), "WrongPass1");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("try again in 5 minutes");
  });

  it("signs in and continues to the remembered page", async () => {
    const backend = noRefreshCookie();
    server.use(...backend.handlers);
    nav.search = "next=%2Fdashboard%2Faudit-logs";
    const user = userEvent.setup();
    await openLogin();
    await user.type(screen.getByLabelText("Email"), "  admin@test.example.com ");
    await user.type(screen.getByLabelText("Password"), "CorrectPass1");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/dashboard/audit-logs"));
    expect(backend.calls.loginBody).toEqual({ email: "admin@test.example.com", password: "CorrectPass1" });
    expect(getAccessToken()).toBe("access-1");
  });

  it("ignores unsafe ?next= values (open redirect protection)", async () => {
    server.use(...noRefreshCookie().handlers);
    nav.search = "next=%2F%2Fevil.example.com";
    const user = userEvent.setup();
    await openLogin();
    await user.type(screen.getByLabelText("Email"), "admin@test.example.com");
    await user.type(screen.getByLabelText("Password"), "CorrectPass1");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/dashboard"));
  });

  it("explains why the admin was signed out", async () => {
    server.use(...noRefreshCookie().handlers);
    nav.search = "reason=expired";
    await openLogin();
    expect(screen.getByRole("status")).toHaveTextContent("Your session has expired");
  });

  it("skips the form when a session already exists", async () => {
    server.use(...adminBackend().handlers);
    renderApp(<LoginScreen />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/dashboard"));
  });
});

describe("PermissionGuard", () => {
  it("renders the page when the admin has one of the permissions", async () => {
    server.use(...adminBackend({ profile: testProfile({ admin: { permissions: ["audit_logs.view"] } }) }).handlers);
    renderApp(
      <AdminShell>
        <PermissionGuard anyOf={["audit_logs.view"]}>Audit page</PermissionGuard>
      </AdminShell>
    );
    expect(await screen.findByText("Audit page")).toBeInTheDocument();
  });

  it("redirects to the access-denied page otherwise", async () => {
    server.use(...adminBackend({ profile: testProfile({ admin: { permissions: ["audit_logs.view"] } }) }).handlers);
    nav.pathname = "/dashboard/payments";
    renderApp(
      <AdminShell>
        <PermissionGuard anyOf={["payments.view"]}>Payments page</PermissionGuard>
      </AdminShell>
    );
    await waitFor(() =>
      expect(nav.replace).toHaveBeenCalledWith("/dashboard/access-denied?from=%2Fdashboard%2Fpayments")
    );
    expect(screen.queryByText("Payments page")).not.toBeInTheDocument();
  });

  it("superAdminOnly pages ignore ordinary permissions", async () => {
    server.use(...adminBackend({ profile: testProfile({ admin: { permissions: ["admins.manage"] } }) }).handlers);
    renderApp(
      <AdminShell>
        <PermissionGuard superAdminOnly>RBAC page</PermissionGuard>
      </AdminShell>
    );
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith(expect.stringContaining("/dashboard/access-denied")));
  });
});
