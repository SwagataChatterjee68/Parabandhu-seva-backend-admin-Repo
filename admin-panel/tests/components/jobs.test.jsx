import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { server } from "../msw/server";
import { JOB_ITEMS, jobsBackend } from "../msw/jobs";
import { renderWithProviders } from "../utils/render";
import { navigation } from "../utils/navigation";
import { JobCategoriesView } from "@/features/job-categories/JobCategoriesView";
import { JobsView } from "@/features/jobs/JobsView";
import { JobDetailView } from "@/features/jobs/JobDetailView";
import { formatSalary, readJobFilters, toJobListQuery } from "@/features/jobs/job-filters";
import { changedFields, jobFormSchema, toJobFormValues, toJobPayload } from "@/features/jobs/job-schema";
import { clearAccessToken, setAccessToken } from "@/lib/auth/token-store";

vi.mock("next/navigation", async () => (await import("../utils/navigation")).navigationMock);

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

const [PUBLISHED_JOB, PENDING_JOB] = JOB_ITEMS;

beforeEach(() => {
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  toasts.success.mockClear();
  toasts.error.mockClear();
});
afterEach(() => clearAccessToken());

describe("Local Jobs helpers", () => {
  it("formats salaries in rupees with the pay period", () => {
    expect(formatSalary({ salaryMin: "9000.00", salaryMax: "12000.00", salaryPeriod: "MONTHLY", currency: "INR" })).toBe("₹9,000 – ₹12,000 per month");
    expect(formatSalary({ salaryMin: "500.00", salaryMax: null, salaryPeriod: "DAILY", currency: "INR" })).toBe("From ₹500 per day");
    expect(formatSalary({ salaryMin: null, salaryMax: null, salaryPeriod: "MONTHLY" })).toBe("Not disclosed");
  });

  it("reads list filters from the URL and ignores unknown values", () => {
    const filters = readJobFilters(new URLSearchParams("status=PUBLISHED&jobType=BOGUS&categoryId=4&sort=deadline&q=%20cook%20"));
    expect(filters).toMatchObject({ status: "PUBLISHED", jobType: "", categoryId: "4", sort: "deadline" });
    expect(toJobListQuery(filters)).toEqual({ page: 1, pageSize: 20, sort: "deadline", q: "cook", categoryId: "4", status: "PUBLISHED" });
  });

  it("validates the job form like the backend and builds the API body", () => {
    const values = { ...toJobFormValues(PUBLISHED_JOB), contactPhone: "", contactEmail: "" };
    const missingContact = jobFormSchema.safeParse(values);
    expect(missingContact.success).toBe(false);
    expect(missingContact.error.issues[0].path).toEqual(["contactPhone"]);

    const badRange = jobFormSchema.safeParse({ ...values, contactPhone: "9876543210", salaryMin: "15000", salaryMax: "9000" });
    expect(badRange.error.issues.map((i) => i.path[0])).toEqual(["salaryMax"]);

    const payload = toJobPayload({ ...values, contactPhone: "9876543210" });
    expect(payload).toMatchObject({ categoryId: 4, vacancies: 2, salaryMin: "9000", contactEmail: null, applicationDeadline: null });
    expect(changedFields(payload, toJobPayload(toJobFormValues(PUBLISHED_JOB)))).toEqual({ contactPhone: "9876543210" });
  });
});

describe("Job Categories UI", () => {
  beforeEach(() => navigation.reset("/dashboard/job-categories", ""));

  it("lists categories with job counts; a category with jobs cannot be deleted", async () => {
    server.use(...jobsBackend().handlers);
    renderWithProviders(<JobCategoriesView />);

    const table = await screen.findByRole("table", { name: "Job Categories" });
    expect(within(table).getByText("Delivery Partner")).toBeInTheDocument();
    expect(within(table).getByRole("link", { name: "2 jobs" })).toHaveAttribute("href", "/dashboard/jobs?categoryId=4");
    expect(within(table).getByRole("button", { name: "Delete Delivery Partner" })).toBeDisabled();
    expect(within(table).getByRole("button", { name: "Delete Cook" })).toBeEnabled();
  });

  it("adds the common categories after confirming", async () => {
    const backend = jobsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<JobCategoriesView />);
    await screen.findByRole("table", { name: "Job Categories" });

    await user.click(screen.getByRole("button", { name: "Add common categories" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Add categories" }));

    await waitFor(() => expect(backend.calls.defaults).toBe(1));
    expect(toasts.success).toHaveBeenCalledWith("2 common job categories added.");
    expect(await screen.findAllByText("Electrician")).not.toHaveLength(0);
  });

  it("creates a category and shows a duplicate slug error from the server", async () => {
    const backend = jobsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<JobCategoriesView />);
    await screen.findByRole("table", { name: "Job Categories" });

    await user.click(screen.getByRole("button", { name: "New Category" }));
    let dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name *"), "Cook");
    await user.click(within(dialog).getByRole("button", { name: "Create category" }));
    expect(await within(dialog).findByText("This slug is already used by another category")).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText("Name *"));
    await user.type(within(dialog).getByLabelText("Name *"), "Security Guard");
    await user.selectOptions(within(dialog).getByLabelText("App icon"), "security");
    await user.click(within(dialog).getByRole("button", { name: "Create category" }));
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Job category created."));
    expect(backend.calls.categoryCreate.at(-1)).toEqual({ name: "Security Guard", description: null, icon: "security", sortOrder: 0, isActive: true });
    dialog = screen.queryByRole("dialog");
    expect(dialog).toBeNull();
  });
});

describe("Local Jobs UI", () => {
  beforeEach(() => navigation.reset("/dashboard/jobs", ""));

  it("shows jobs with status tab counts and filters by status tab", async () => {
    const backend = jobsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<JobsView />);

    const table = await screen.findByRole("table", { name: "Local Jobs" });
    expect(within(table).getByRole("link", { name: PUBLISHED_JOB.title })).toHaveAttribute("href", `/dashboard/jobs/${PUBLISHED_JOB.publicId}`);
    expect(within(table).getByText("₹9,000 – ₹12,000 per month")).toBeInTheDocument();
    expect(within(table).getByText("Not disclosed")).toBeInTheDocument();

    const tabs = screen.getByRole("tablist", { name: "Job status" });
    expect(within(tabs).getByRole("tab", { name: /All\s*2/ })).toHaveAttribute("aria-selected", "true");
    await user.click(within(tabs).getByRole("tab", { name: /Pending approval\s*1/ }));
    await waitFor(() => expect(backend.calls.list.at(-1).status).toBe("PENDING_APPROVAL"));
    await waitFor(() => expect(within(screen.getByRole("table", { name: "Local Jobs" })).queryByText(PUBLISHED_JOB.title)).toBeNull());
  });

  it("posts a new job as a draft, with client-side validation first", async () => {
    const backend = jobsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<JobsView />);
    await screen.findByRole("table", { name: "Local Jobs" });

    await user.click(screen.getByRole("button", { name: "Post a Job" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save as draft" }));
    expect(await within(dialog).findByText("Job title must be at least 3 characters")).toBeInTheDocument();
    expect(within(dialog).getByText("Give a contact phone number or email")).toBeInTheDocument();
    expect(backend.calls.create).toHaveLength(0);

    await user.type(within(dialog).getByLabelText("Job title *"), "Cook for a small hotel");
    await waitFor(() => expect(within(dialog).getByRole("option", { name: "Delivery Partner" })).toBeInTheDocument());
    expect(within(dialog).queryByRole("option", { name: "Cook" })).toBeNull(); // inactive categories are not offered
    await user.selectOptions(within(dialog).getByLabelText("Category *"), "4");
    await user.type(within(dialog).getByLabelText("Description *"), "Cook lunch and dinner for 30 guests.");
    await user.type(within(dialog).getByLabelText("Company / employer name *"), "Hotel Annapurna");
    await user.type(within(dialog).getByLabelText("Contact phone *"), "9876543210");
    await user.type(within(dialog).getByLabelText("Minimum (₹)"), "10000");
    await user.type(within(dialog).getByLabelText("City"), "Howrah");
    await user.click(within(dialog).getByRole("button", { name: "Save as draft" }));

    await waitFor(() => expect(backend.calls.create).toHaveLength(1));
    expect(backend.calls.create[0]).toMatchObject({
      title: "Cook for a small hotel",
      categoryId: 4,
      companyName: "Hotel Annapurna",
      contactPhone: "9876543210",
      salaryMin: "10000",
      salaryMax: null,
      city: "Howrah",
      vacancies: 1,
      status: "DRAFT",
    });
    expect(toasts.success).toHaveBeenCalledWith("Job saved as draft.");
  });

  it("approves a pending employer job from the list", async () => {
    const backend = jobsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<JobsView />);
    const table = await screen.findByRole("table", { name: "Local Jobs" });

    await user.click(within(table).getByRole("button", { name: `Approve & publish ${PENDING_JOB.title}` }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Approve & publish" }));

    await waitFor(() => expect(backend.calls.status).toEqual([{ publicId: PENDING_JOB.publicId, body: { status: "PUBLISHED" } }]));
    expect(toasts.success).toHaveBeenCalledWith("Job approved and published.");
  });

  it("rejecting needs a reason, which is sent to the API", async () => {
    const backend = jobsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<JobsView />);
    const table = await screen.findByRole("table", { name: "Local Jobs" });

    await user.click(within(table).getByRole("button", { name: `Reject ${PENDING_JOB.title}` }));
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "Reject job" });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Reason for rejection"), "Phone number not reachable");
    await user.click(confirm);

    await waitFor(() =>
      expect(backend.calls.status[0].body).toEqual({ status: "REJECTED", reason: "Phone number not reachable" })
    );
  });
});

describe("Job detail UI", () => {
  beforeEach(() => navigation.reset(`/dashboard/jobs/${PUBLISHED_JOB.publicId}`, ""));

  it("shows the job and closes it", async () => {
    const backend = jobsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<JobDetailView publicId={PUBLISHED_JOB.publicId} />);

    expect(await screen.findByRole("heading", { name: PUBLISHED_JOB.title })).toBeInTheDocument();
    expect(screen.getByText("Salt Lake, Kolkata, West Bengal, 700091")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "+919876543210" })).toHaveAttribute("href", "tel:+919876543210");
    // 3 applications: deleting is blocked, closing is offered.
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Close job" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Close job" }));
    await waitFor(() => expect(backend.calls.status[0].body).toEqual({ status: "CLOSED" }));
    expect(await screen.findByRole("button", { name: "Reopen" })).toBeInTheDocument();
  });

  it("edits only the changed fields", async () => {
    const backend = jobsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<JobDetailView publicId={PUBLISHED_JOB.publicId} />);
    await screen.findByRole("heading", { name: PUBLISHED_JOB.title });

    await user.click(screen.getByRole("button", { name: "Edit job" }));
    const dialog = await screen.findByRole("dialog");
    const vacancies = within(dialog).getByLabelText("Vacancies *");
    await user.clear(vacancies);
    await user.type(vacancies, "5");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(backend.calls.update).toEqual([{ publicId: PUBLISHED_JOB.publicId, body: { vacancies: 5 } }]));
    expect(toasts.success).toHaveBeenCalledWith("Job updated.");
  });

  it("deletes a job without applications and returns to the list", async () => {
    const backend = jobsBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<JobDetailView publicId={PENDING_JOB.publicId} />);
    await screen.findByRole("heading", { name: PENDING_JOB.title });
    expect(screen.getByText("Posted by employer")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete job" }));
    await waitFor(() => expect(backend.calls.remove).toEqual([PENDING_JOB.publicId]));
    expect(navigation.router.push).toHaveBeenCalledWith("/dashboard/jobs");
  });
});
