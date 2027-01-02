import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http } from "msw";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { API, server } from "../msw/server";
import { ADVOCATE_ID, COMPLAINT, REVIEW, SETTINGS, fail, legalBackend } from "../msw/legal";
import { renderWithProviders } from "../utils/render";
import { navigation } from "../utils/navigation";
import { NAV_GROUPS } from "@/constants/navigation";
import { buildBreadcrumbs } from "@/components/layout/Breadcrumbs";
import { findActiveNavKey } from "@/components/layout/SidebarNav";
import { AdvocateReviewView } from "@/features/legal/AdvocateReviewView";
import { AdvocatesView } from "@/features/legal/AdvocatesView";
import { LegalAppointmentDetailView } from "@/features/legal/LegalAppointmentDetailView";
import { LegalAppointmentsView } from "@/features/legal/LegalAppointmentsView";
import { LegalComplaintDetailView } from "@/features/legal/LegalComplaintDetailView";
import { LegalComplaintsView } from "@/features/legal/LegalComplaintsView";
import { LegalOverviewView } from "@/features/legal/LegalOverviewView";
import { LegalSettingsView } from "@/features/legal/LegalSettingsView";
import { PracticeAreasView } from "@/features/legal/PracticeAreasView";
import { RoleRequestDetailView } from "@/features/role-requests/RoleRequestDetailView";
import { clearAccessToken, setAccessToken } from "@/lib/auth/token-store";

vi.mock("next/navigation", async () => (await import("../utils/navigation")).navigationMock);
const session = vi.hoisted(() => ({ access: null }));
vi.mock("@/features/auth/AdminSessionProvider", () => ({ useAdminAccess: () => session.access }));
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

beforeEach(() => {
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  session.access = { permissions: [], isSuperAdmin: true };
  navigation.reset("/dashboard/legal");
  toasts.success.mockClear();
  toasts.error.mockClear();
});
afterEach(() => {
  clearAccessToken();
  vi.restoreAllMocks();
});

const start = (options) => {
  const backend = legalBackend(options);
  server.use(...backend.handlers);
  return { backend, user: userEvent.setup() };
};
const as = (...permissions) => void (session.access = { permissions, isSuperAdmin: false });
const button = (name) => screen.getByRole("button", { name });
const dialog = () => screen.findByRole("alertdialog");

describe("menu", () => {
  it("has its own group, and the longest path is the active one", () => {
    expect(NAV_GROUPS.find((g) => g.key === "legal").items.map((i) => i.href)).toEqual(["", "/advocates", "/practice-areas", "/appointments", "/complaints", "/settings"].map((p) => `/dashboard/legal${p}`));
    expect(findActiveNavKey(NAV_GROUPS, "/dashboard/legal")).toBe("legal-overview");
    expect(findActiveNavKey(NAV_GROUPS, `/dashboard/legal/advocates/${ADVOCATE_ID}`)).toBe("advocates");
    expect(buildBreadcrumbs("/dashboard/legal/complaints/LP4H8T2WXM").map((c) => c.label)).toEqual(["Dashboard", "Legal Overview", "Legal Complaints", "Details"]);
  });
});

describe("overview", () => {
  it("shows counts and that everything is closed", async () => {
    start();
    renderWithProviders(<LegalOverviewView />);
    expect(await screen.findByText("7")).toBeInTheDocument(); // active cases, a number only
    expect(screen.getByText("New complaints").nextSibling).toHaveTextContent("4");
    const gates = await screen.findByRole("list", { name: "Open in the app" });
    await waitFor(() => expect(within(gates).getAllByText("Closed")).toHaveLength(3));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("warns about overlapping appointments", async () => {
    start({ overview: { overlappingAppointments: 1 } });
    renderWithProviders(<LegalOverviewView />);
    expect(await screen.findByRole("alert")).toHaveTextContent("1 open pair of appointments overlaps");
  });

  it("asks nothing from the server for an admin who only reviews advocates", async () => {
    as("roles.review");
    renderWithProviders(<LegalOverviewView />); // no handlers: any request would fail the test
    expect(screen.getByRole("link", { name: "Review advocates" })).toHaveAttribute("href", "/dashboard/legal/advocates");
    expect(screen.queryByRole("link", { name: "Complaints" })).not.toBeInTheDocument();
    expect(screen.getByText(/You can check advocate applications/)).toBeInTheDocument();
    expect(screen.queryByText("Waiting applications")).not.toBeInTheDocument();
  });
});

describe("advocates", () => {
  it("lists only advocate applications, waiting ones first", async () => {
    const { backend, user } = start();
    renderWithProviders(<AdvocatesView />);
    const table = await screen.findByRole("table", { name: "Advocates" });
    expect(within(table).getByRole("link", { name: "Review Asha Advocate" })).toHaveAttribute("href", `/dashboard/legal/advocates/${ADVOCATE_ID}`);
    expect(backend.last("requests").query).toEqual({ status: "PENDING", roleKey: "ADVOCATE", page: "1", pageSize: "20" });
    await user.click(screen.getByRole("tab", { name: "Approved" }));
    await waitFor(() => expect(backend.last("requests").query).toMatchObject({ status: "APPROVED", roleKey: "ADVOCATE" }));
  });

  it("cannot be approved while something is missing", async () => {
    start({ review: { ...REVIEW, missingForApproval: ["BAR_COUNCIL_ID", "PRACTICE_AREAS"] } });
    renderWithProviders(<AdvocateReviewView publicId={ADVOCATE_ID} />);
    const missing = await screen.findByRole("list", { name: "Missing for approval" });
    expect(within(missing).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Bar Council enrolment certificate or ID (approved)", "At least one practice area"]);
    expect(await screen.findByRole("button", { name: "Approve" })).toBeDisabled();
    expect(button("Reject")).toBeEnabled();
  });

  it("is approved only after the Bar Council check is ticked", async () => {
    const { backend, user } = start();
    renderWithProviders(<AdvocateReviewView publicId={ADVOCATE_ID} />);
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    const confirm = within(await dialog()).getByRole("button", { name: "Approve advocate" });
    expect(confirm).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /Checked with the State Bar Council/ }));
    await user.click(confirm);
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Advocate approved"));
    expect(backend.last("decision").body).toEqual({ decision: "APPROVE", barCouncilChecked: true });
    // The page shows the new state, and the tick is not remembered for a next time.
    await user.click(await screen.findByRole("button", { name: "Suspend" }));
    await user.click(within(await dialog()).getByRole("button", { name: "Suspend advocate" }));
    await waitFor(() => expect(backend.last("decision").body).toEqual({ decision: "SUSPEND" }));
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    expect(within(await dialog()).getByRole("button", { name: "Approve advocate" })).toBeDisabled();
  });

  it("explains a refused approval", async () => {
    const { user } = start();
    server.use(http.post(`${API}/admin/role-requests/:id/ADVOCATE/decision`, () => fail(409, "ADVOCATE_NOT_READY", "Some requirements are missing.", { missing: ["ID_PROOF"] })));
    renderWithProviders(<AdvocateReviewView publicId={ADVOCATE_ID} />);
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("checkbox", { name: /Checked with/ }));
    await user.click(button("Approve advocate"));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("Could not save the decision", { description: "Missing: Government-issued identity proof (approved)" }));
    expect(toasts.success).not.toHaveBeenCalled();
  });

  it("downloads a document without opening it in the panel", async () => {
    const { backend, user } = start();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    URL.createObjectURL = vi.fn(() => "blob:test");
    URL.revokeObjectURL = vi.fn();
    renderWithProviders(<AdvocateReviewView publicId={ADVOCATE_ID} />);
    await user.click(await screen.findByRole("button", { name: /^Download Bar Council/ }));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    expect(click.mock.contexts[0].download).toBe("bar-council-id.pdf");
    expect(URL.createObjectURL.mock.calls[0][0].size).toBe(4);
    expect(backend.calls.filter((c) => c.name === "download")).toHaveLength(1);
  });

  it("rejects a document only with a reason", async () => {
    const { backend, user } = start();
    renderWithProviders(<AdvocateReviewView publicId={ADVOCATE_ID} />);
    expect(await screen.findByText("Not sent yet")).toBeInTheDocument(); // the identity proof
    await user.click(button(/^Reject Bar Council/));
    const confirm = within(await dialog()).getByRole("button", { name: "Reject document" });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText("Reason for the advocate"), "Not readable");
    await user.click(confirm);
    expect(await screen.findByText("Note: Not readable")).toBeInTheDocument();
    expect(backend.last("document").body).toEqual({ decision: "REJECT", note: "Not readable" });
  });

  it("keeps the approved documents of an approved advocate", async () => {
    start({ review: { ...REVIEW, status: "APPROVED", documents: [{ ...REVIEW.documents[0], status: "APPROVED" }] } });
    renderWithProviders(<AdvocateReviewView publicId={ADVOCATE_ID} />);
    expect(await screen.findByRole("button", { name: /^Download/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Reject/ })).not.toBeInTheDocument();
  });

  it("corrects only the changed registration details, with a reason", async () => {
    const { backend, user } = start();
    renderWithProviders(<AdvocateReviewView publicId={ADVOCATE_ID} />);
    await user.click(await screen.findByRole("button", { name: "Correct registration" }));
    await user.type(screen.getByLabelText("Reason"), "New certificate");
    await user.click(button("Save"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Change at least one detail first.");
    fireEvent.change(screen.getByLabelText("Bar registration number"), { target: { value: "WB/9/2016" } });
    await user.click(button("Save"));
    expect(await screen.findByText("WB/9/2016")).toBeInTheDocument();
    expect(backend.last("registration")).toMatchObject({ body: { barRegistrationNo: "WB/9/2016", reason: "New certificate" } });
  });

  it("says so when the advocate does not exist", async () => {
    start();
    renderWithProviders(<AdvocateReviewView publicId="00000000-0000-4000-8000-000000000000" />);
    expect(await screen.findByText("Advocate not found")).toBeInTheDocument();
  });

  it("is decided on its own page, not in the general role requests", async () => {
    start();
    renderWithProviders(<RoleRequestDetailView userPublicId={ADVOCATE_ID} roleKey="ADVOCATE" />);
    expect(await screen.findByRole("link", { name: "Review documents and decide" })).toHaveAttribute("href", `/dashboard/legal/advocates/${ADVOCATE_ID}`);
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });
});

describe("practice areas", () => {
  it("adds, edits and switches off", async () => {
    const { backend, user } = start();
    renderWithProviders(<PracticeAreasView />);
    await screen.findByRole("table", { name: "Practice areas" });
    await user.click(button("New practice area"));
    await user.type(screen.getByLabelText("Name"), "Civil");
    await user.type(screen.getByLabelText("Key"), "family");
    await user.click(button("Add practice area"));
    expect(await screen.findByText("This key is already used")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Key"), { target: { value: "civil" } });
    await user.click(button("Add practice area"));
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Practice area added"));
    expect(backend.last("area-create").body).toEqual({ key: "CIVIL", name: "Civil", description: null, sortOrder: 0 });

    const table = screen.getByRole("table", { name: "Practice areas" });
    await user.click(await within(table).findByRole("button", { name: "Edit Civil" }));
    expect(screen.queryByLabelText("Key")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Sort order (lowest first)"), { target: { value: "5" } });
    await user.click(button("Save changes"));
    await waitFor(() => expect(backend.last("area-update").body).toEqual({ name: "Civil", description: null, sortOrder: 5 }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(within(table).getByRole("button", { name: "Switch off Family" }));
    await user.click(within(await dialog()).getByRole("button", { name: "Switch off" }));
    await waitFor(() => expect(backend.last("area-update").body).toEqual({ isActive: false }));
  });
});

describe("appointments", () => {
  it("filters, and asks for complete codes only", async () => {
    navigation.reset("/dashboard/legal/appointments", `view=UPCOMING&status=CONFIRMED&from=2027-01-01&advocate=${ADVOCATE_ID}`);
    const { backend, user } = start();
    renderWithProviders(<LegalAppointmentsView />);
    const table = await screen.findByRole("table", { name: "Appointments" });
    expect(within(table).getByText("11 Jan 2027, 10:00 am")).toBeInTheDocument(); // India time
    expect(backend.last("appointments").query).toEqual({ view: "UPCOMING", status: "CONFIRMED", from: "2027-01-01", advocatePublicId: ADVOCATE_ID, page: "1", pageSize: "20" });

    const asked = backend.calls.length;
    await user.type(screen.getByRole("searchbox"), "la8f{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Type the complete code");
    expect(backend.calls).toHaveLength(asked);
    await user.type(screen.getByRole("searchbox"), "3kq2zt{Enter}");
    await waitFor(() => expect(backend.last("appointments").query.code).toBe("LA8F3KQ2ZT"));
    await user.click(button("Clear filters"));
    await waitFor(() => expect(backend.last("appointments").query).toEqual({ view: "UPCOMING", page: "1", pageSize: "20" }));
  });

  it("does not ask for an impossible period", async () => {
    navigation.reset("/dashboard/legal/appointments", "from=2027-01-05&to=2027-01-01");
    renderWithProviders(<LegalAppointmentsView />); // no handlers
    expect(screen.getByRole("alert")).toHaveTextContent("The last day must not be before the first day.");
  });

  it("cancels with a reason", async () => {
    const { backend, user } = start();
    renderWithProviders(<LegalAppointmentDetailView code="LA8F3KQ2ZT" />);
    await user.click(await screen.findByRole("button", { name: "Cancel appointment" }));
    const confirm = within(await dialog()).getByRole("button", { name: "Cancel appointment" });
    await user.type(screen.getByLabelText("Reason"), "abc");
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText("Reason"), "def");
    await user.click(confirm);
    expect(await screen.findByText("Cancelled")).toBeInTheDocument();
    expect(backend.last("cancel").body).toEqual({ reason: "abcdef" });
    expect(screen.queryByRole("button", { name: "Cancel appointment" })).not.toBeInTheDocument();
  });

  it("links only to pages that this admin may open", async () => {
    as("advocates.manage");
    start();
    renderWithProviders(<LegalAppointmentDetailView code="LA8F3KQ2ZT" />);
    expect(await screen.findByText("Asha Advocate")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Asha Advocate" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Bimal Client" })).not.toBeInTheDocument();
  });
});

describe("complaints", () => {
  it("filters by status and category", async () => {
    const { backend, user } = start();
    renderWithProviders(<LegalComplaintsView />);
    const table = await screen.findByRole("table", { name: "Complaints" });
    expect(within(table).getByRole("link", { name: COMPLAINT.complaintCode })).toHaveAttribute("href", "/dashboard/legal/complaints/LP4H8T2WXM");
    await user.click(screen.getByRole("tab", { name: "Open" }));
    await user.selectOptions(screen.getByLabelText("Category"), "NO_SHOW");
    await waitFor(() => expect(backend.last("complaints").query).toEqual({ status: "OPEN", category: "NO_SHOW", page: "1", pageSize: "20" }));
  });

  it("is reviewed and then answered", async () => {
    const { backend, user } = start();
    renderWithProviders(<LegalComplaintDetailView code="LP4H8T2WXM" />);
    expect(await screen.findByText("The advocate did not join.")).toBeInTheDocument();
    expect(screen.getByText(/LC7K2M9QXD/).closest("a")).toBeNull(); // there is no case page
    await user.click(button("Start review"));
    await user.click(within(await dialog()).getByRole("button", { name: "Start review" }));
    expect(await screen.findByText("No answer yet.")).toBeInTheDocument();
    expect(backend.last("complaint").body).toEqual({ status: "IN_REVIEW" });
    expect(screen.queryByRole("button", { name: "Start review" })).not.toBeInTheDocument();

    await user.click(button("Resolve"));
    const confirm = within(await dialog()).getByRole("button", { name: "Resolve" });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText("Answer for the client"), "We spoke to the advocate.");
    await user.click(confirm);
    expect(await screen.findByText("We spoke to the advocate.", { selector: "p" })).toBeInTheDocument();
    expect(backend.last("complaint").body).toEqual({ status: "RESOLVED", note: "We spoke to the advocate." });
    await waitFor(() => expect(within(screen.getByRole("group", { name: "Next steps" })).queryAllByRole("button")).toHaveLength(0));
  });
});

describe("settings", () => {
  const save = () => button("Save settings");

  it("keeps the switches locked and says what is missing", async () => {
    start();
    renderWithProviders(<LegalSettingsView />);
    expect(await screen.findByRole("checkbox", { name: "Advocate search in the app" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Appointment booking in the app" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Document upload" })).toBeDisabled();
    expect(within(screen.getByRole("list", { name: "Missing for: Document upload" })).getAllByRole("listitem")).toHaveLength(2);
    expect(within(screen.getByRole("list", { name: "Missing for: Advocate search in the app" })).getByText("No written legal opinion is recorded")).toBeInTheDocument();
    expect(save()).toBeDisabled();
  });

  it("sends back everything unchanged except what was edited", async () => {
    const { backend, user } = start({ loadedKeys: [{ version: 1, fingerprint: "00112233445566aa" }] });
    renderWithProviders(<LegalSettingsView />);
    fireEvent.change(await screen.findByLabelText("Bookable days ahead"), { target: { value: "200" } });
    await user.click(save());
    expect(await screen.findByText("A whole number from 1 to 90")).toBeInTheDocument();
    expect(backend.last("settings")).toBeUndefined();
    fireEvent.change(screen.getByLabelText("Bookable days ahead"), { target: { value: "14" } });
    await user.click(button("Record key version 1"));
    await user.click(screen.getByRole("checkbox", { name: /Two separate key backups/ }));
    await user.click(save());
    await waitFor(() => expect(toasts.success).toHaveBeenCalled());
    expect(backend.last("settings").body).toEqual({
      ...SETTINGS, maxAdvanceDays: 14, documentKeyFingerprints: [{ version: 1, fingerprint: "00112233445566aa" }], uploadConfirmations: { ...SETTINGS.uploadConfirmations, keyBackupsChecked: true }, expectedVersion: "default",
    });
    await waitFor(() => expect(save()).toBeDisabled());
  });

  it("records a complete legal opinion only", async () => {
    const { backend, user } = start();
    renderWithProviders(<LegalSettingsView />);
    await user.click(await screen.findByRole("checkbox", { name: /A written opinion/ }));
    await user.click(save());
    await waitFor(() => expect(screen.getAllByText(/^At least 2 characters$/).length).toBeGreaterThan(3));
    expect(backend.last("settings")).toBeUndefined();

    const opinion = { lawyerName: "C. Example", lawyerEnrolmentNo: "WB/9/2001", opinionDate: "2027-01-02", documentReference: "OP-1", conditions: "None", approvedBy: "Owner" };
    for (const [label, value] of [["Lawyer", opinion.lawyerName], ["Enrolment number of the lawyer", opinion.lawyerEnrolmentNo], ["Date of the opinion", opinion.opinionDate], ["Document reference", opinion.documentReference], ["Conditions", opinion.conditions], ["Approved by", opinion.approvedBy]]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    await user.selectOptions(screen.getByLabelText("Outcome"), "ALLOWED");
    await user.click(screen.getByRole("checkbox", { name: "Advocate search" }));
    await user.click(screen.getByRole("checkbox", { name: /^C1:/ }));
    await user.click(screen.getByRole("checkbox", { name: /^C5:/ }));
    await user.click(save());
    await waitFor(() => expect(backend.last("settings").body.legalOpinion).toEqual({ ...opinion, outcome: "ALLOWED", features: ["DIRECTORY"], topics: ["C1", "C5"] }));
    expect(backend.last("settings").body.directoryEnabled).toBe(false);
  });

  it("opens something only after a confirmation, and can always close it", async () => {
    const { backend, user } = start({ missing: { access: [], uploads: ["SCANNER"] } });
    renderWithProviders(<LegalSettingsView />);
    await user.click(await screen.findByRole("checkbox", { name: "Advocate search in the app" }));
    await user.click(save());
    expect(await dialog()).toHaveTextContent("Advocate search in the app");
    expect(backend.last("settings")).toBeUndefined();
    await user.click(button("Save and open"));
    await waitFor(() => expect(backend.last("settings").body.directoryEnabled).toBe(true));
    expect(await screen.findByText("Open now")).toBeInTheDocument();
  });

  it("can switch off a feature whose conditions are no longer met", async () => {
    const { backend, user } = start({ settings: { ...SETTINGS, directoryEnabled: true } });
    renderWithProviders(<LegalSettingsView />);
    const box = await screen.findByRole("checkbox", { name: "Advocate search in the app" });
    expect(box).toBeEnabled();
    await user.click(box);
    await user.click(save());
    await waitFor(() => expect(backend.last("settings").body.directoryEnabled).toBe(false));
  });

  it("does not overwrite the change of another admin", async () => {
    const { backend, user } = start();
    renderWithProviders(<LegalSettingsView />);
    const version = await screen.findByLabelText("Terms version");
    fireEvent.change(version, { target: { value: "2027-01" } });
    backend.version = "other";
    backend.settings = { ...SETTINGS, consentVersion: "2026-12" };
    await user.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent("changed by someone else");
    expect(save()).toBeDisabled();
    await user.click(button("Reload current settings"));
    await waitFor(() => expect(version).toHaveValue("2026-12"));
  });

  it("is read-only for other admins", async () => {
    as("advocates.manage");
    start({ canEdit: false });
    renderWithProviders(<LegalSettingsView />);
    expect(await screen.findByRole("note")).toHaveTextContent("Only a Super Admin");
    expect(screen.getByLabelText("Disclaimer")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save settings" })).not.toBeInTheDocument();
  });
});
