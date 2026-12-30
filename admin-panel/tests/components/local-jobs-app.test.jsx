// Admin side of the app's Local Jobs: jobs posted from the app (source USER), their
// applicants, and Government Jobs & Exams notices.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { API, server } from "../msw/server";
import { JOB_ITEMS, jobsBackend } from "../msw/jobs";
import { NOTICE_ITEMS, govtNoticesBackend } from "../msw/govt-notices";
import { renderWithProviders } from "../utils/render";
import { navigation } from "../utils/navigation";
import { JobDetailView } from "@/features/jobs/JobDetailView";
import { GovtNoticesView } from "@/features/govt-notices/GovtNoticesView";
import { JobApplicationsView } from "@/features/job-applications/JobApplicationsView";
import { formatDayHeading, groupByDay, istDayKey, readApplicationFilters } from "@/features/job-applications/application-format";
import { govtNoticeFormSchema, toGovtNoticePayload, EMPTY_GOVT_NOTICE_VALUES } from "@/features/govt-notices/govt-notice-schema";
import { readJobFilters } from "@/features/jobs/job-filters";
import { clearAccessToken, setAccessToken } from "@/lib/auth/token-store";

vi.mock("next/navigation", async () => (await import("../utils/navigation")).navigationMock);

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

const APP_JOB = {
  ...JOB_ITEMS[1],
  publicId: "44444444-4444-4444-8444-444444444444",
  title: "Cook needed for hotel",
  source: "EMPLOYER",
  employer: { companyName: "Hotel Sonar", verificationStatus: "APPROVED", userPublicId: "u-900", userName: "Bimal Saha" },
  companyName: "Hotel Sonar",
  postedBy: { userPublicId: "u-900", fullName: "Bimal Saha", phone: "+919800000000" },
  status: "PENDING_APPROVAL",
  applicationCount: 1,
};

beforeEach(() => {
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  toasts.success.mockClear();
  toasts.error.mockClear();
});
afterEach(() => clearAccessToken());

describe("Jobs posted from the app", () => {
  beforeEach(() => navigation.reset(`/dashboard/jobs/${APP_JOB.publicId}`, ""));

  it("the source filter accepts USER", () => {
    expect(readJobFilters(new URLSearchParams("source=USER")).source).toBe("USER");
  });

  it("shows the app poster, the review note and the applicants; approving publishes it", async () => {
    const backend = jobsBackend({ jobs: [...JOB_ITEMS, APP_JOB] });
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<JobDetailView publicId={APP_JOB.publicId} />);

    expect(await screen.findByRole("heading", { name: APP_JOB.title })).toBeInTheDocument();
    expect(screen.getByText("Posted by employer")).toBeInTheDocument();
    expect(screen.getByText("Bimal Saha")).toBeInTheDocument();
    expect(screen.getByText(/\+919800000000/)).toBeInTheDocument();
    expect(screen.getByText(/posted from the app and is waiting for your review/)).toBeInTheDocument();

    const applicants = await screen.findByRole("list", { name: "Applicants" });
    expect(within(applicants).getByText("Rina Das")).toBeInTheDocument();
    expect(within(applicants).getByText("Shortlisted")).toBeInTheDocument();
    expect(within(applicants).getByRole("link", { name: "Resume link" })).toHaveAttribute("href", "https://example.com/cv.pdf");
    expect(backend.calls.applications).toEqual([APP_JOB.publicId]);

    await user.click(screen.getByRole("button", { name: "Approve & publish" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: /publish/i }));
    await waitFor(() => expect(backend.calls.status[0].body).toEqual({ status: "PUBLISHED" }));
  });

  it("does not ask for applicants when there are none", async () => {
    const backend = jobsBackend({ jobs: [{ ...APP_JOB, applicationCount: 0 }] });
    server.use(...backend.handlers);
    renderWithProviders(<JobDetailView publicId={APP_JOB.publicId} />);
    expect(await screen.findByText("No applications yet.")).toBeInTheDocument();
    expect(backend.calls.applications).toEqual([]);
  });
});

describe("Government notice form rules", () => {
  it("needs a state for STATE notices and ordered dates; builds the API body", () => {
    const base = { ...EMPTY_GOVT_NOTICE_VALUES, title: "WBPSC Clerkship 2027", organization: "WBPSC" };
    const noState = govtNoticeFormSchema.safeParse({ ...base, stateName: "" });
    expect(noState.error.issues.map((i) => i.path[0])).toEqual(["stateName"]);
    const badDates = govtNoticeFormSchema.safeParse({ ...base, applicationStartDate: "2027-02-10", lastDate: "2027-02-01" });
    expect(badDates.error.issues.map((i) => i.path[0])).toEqual(["lastDate"]);
    expect(govtNoticeFormSchema.safeParse({ ...base, officialUrl: "wbpsc.gov.in" }).success).toBe(false);

    const payload = toGovtNoticePayload({ ...base, scope: "CENTRAL", stateName: "West Bengal", vacancies: "40", publish: true });
    expect(payload).toMatchObject({ scope: "CENTRAL", stateName: null, vacancies: 40, status: "PUBLISHED", summary: null, lastDate: null });
    expect(toGovtNoticePayload(base, { isEdit: true }).status).toBeUndefined();
  });
});

describe("Govt Jobs & Exams UI", () => {
  beforeEach(() => navigation.reset("/dashboard/govt-notices", ""));

  it("lists notices with status counts", async () => {
    server.use(...govtNoticesBackend().handlers);
    renderWithProviders(<GovtNoticesView />);
    const list = await screen.findByRole("list", { name: "Government job notices" });
    expect(within(list).getByText(NOTICE_ITEMS[0].title)).toBeInTheDocument();
    expect(within(list).getByText("West Bengal")).toBeInTheDocument();
    expect(within(list).getByText("Admit card")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /All\s*2/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Published\s*1/ })).toBeInTheDocument();
  });

  it("creates and publishes a state notice", async () => {
    const backend = govtNoticesBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<GovtNoticesView />);
    await screen.findByRole("list", { name: "Government job notices" });

    await user.click(screen.getByRole("button", { name: "New notice" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Title *"), "WBSSC Group D Recruitment 2027");
    await user.type(within(dialog).getByLabelText("Organization *"), "WBSSC");
    await user.selectOptions(within(dialog).getByLabelText("Notice type *"), "RECRUITMENT");
    await user.type(within(dialog).getByLabelText("Last date"), "2027-03-01");
    await user.click(within(dialog).getByLabelText(/Publish now/));
    await user.click(within(dialog).getByRole("button", { name: "Publish notice" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(backend.calls.create).toHaveLength(0);
    await user.click(within(confirm).getByRole("button", { name: "Publish and notify" }));

    await waitFor(() => expect(backend.calls.create).toHaveLength(1));
    expect(backend.calls.create[0]).toMatchObject({
      title: "WBSSC Group D Recruitment 2027",
      organization: "WBSSC",
      scope: "STATE",
      stateName: "West Bengal",
      noticeType: "RECRUITMENT",
      lastDate: "2027-03-01",
      status: "PUBLISHED",
    });
    expect(toasts.success).toHaveBeenCalledWith("Notice published.");
    expect(toasts.success).toHaveBeenCalledWith("Notification sent to app users.");
  });

  it("uploads a PDF from the computer and saves its address", async () => {
    const backend = govtNoticesBackend();
    let sent;
    server.use(
      ...backend.handlers,
      http.post(`${API}/admin/uploads/notice-file`, async ({ request }) => {
        sent = [request.headers.get("content-type"), await request.text()];
        return HttpResponse.json({ success: true, message: "ok", data: { url: "https://api.test/api/files/notice-files/1.pdf" } }, { status: 201 });
      })
    );
    const user = userEvent.setup();
    renderWithProviders(<GovtNoticesView />);
    await user.click(await screen.findByRole("button", { name: "New notice" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Title/), "WBP Constable 2027");
    await user.type(within(dialog).getByLabelText(/^Organization/), "WB Police");
    await user.upload(within(dialog).getByLabelText("Notification PDF or photo"), new File(["%PDF-1.4"], "notice.pdf", { type: "application/pdf" }));
    expect(within(dialog).getByText("notice.pdf")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Save notice" }));
    await waitFor(() => expect(backend.calls.create[0]?.attachmentUrl).toBe("https://api.test/api/files/notice-files/1.pdf"));
    expect(sent).toEqual(["application/pdf", "%PDF-1.4"]);
    expect(await screen.findByRole("link", { name: "PDF / photo" })).toHaveAttribute("href", "https://api.test/api/files/notice-files/1.pdf");
  });

  it("offers to send the notification again only while users were not notified", async () => {
    const backend = govtNoticesBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<GovtNoticesView />);
    await user.click(await screen.findByRole("button", { name: `Send notification for ${NOTICE_ITEMS[0].title}` }));
    expect(screen.queryByRole("button", { name: `Send notification for ${NOTICE_ITEMS[1].title}` })).not.toBeInTheDocument();
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Send notification" }));
    expect(await screen.findByText("Users notified")).toBeInTheDocument();
    expect(backend.calls.notify).toEqual([NOTICE_ITEMS[0].publicId]);
    expect(screen.queryByRole("button", { name: /^Send notification for/ })).not.toBeInTheDocument();
  });

  it("shows a failed notification without hiding that the notice was published", async () => {
    const push = { status: "FAILED", reason: "SEND_FAILED", message: "Notification not sent. Please try again.", notifiedAt: null };
    server.use(...govtNoticesBackend({ push }).handlers);
    const user = userEvent.setup();
    renderWithProviders(<GovtNoticesView />);
    await user.click(await screen.findByRole("button", { name: `Publish ${NOTICE_ITEMS[1].title}` }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(push.message));
    expect(toasts.success).toHaveBeenCalledWith("Notice published.");
  });

  it("archives a published notice and deletes a draft after confirming", async () => {
    const backend = govtNoticesBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<GovtNoticesView />);
    await screen.findByRole("list", { name: "Government job notices" });

    await user.click(screen.getByRole("button", { name: `Archive ${NOTICE_ITEMS[0].title}` }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(backend.calls.status).toEqual([{ publicId: NOTICE_ITEMS[0].publicId, body: { status: "ARCHIVED" } }]));
    expect(toasts.success).toHaveBeenCalledWith("Notice archived.");

    await user.click(screen.getByRole("button", { name: `Delete ${NOTICE_ITEMS[1].title}` }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete notice" }));
    await waitFor(() => expect(backend.calls.remove).toEqual([NOTICE_ITEMS[1].publicId]));
  });
});

describe("Job Applications page", () => {
  const RINA = {
    id: 70,
    status: "SHORTLISTED",
    coverLetter: "I can start Monday.",
    resumeUrl: null,
    appliedAt: "2026-12-17T05:30:00.000Z", // 11:00 am IST, 17 Dec
    applicant: { publicId: "u-501", fullName: "Rina Das", phone: "+919811111111", email: null, avatarUrl: null },
    job: { publicId: APP_JOB.publicId, title: "Cook needed for hotel", companyName: "Hotel Sonar", status: "PUBLISHED", city: "Kolkata", locality: "Salt Lake", category: { id: 4, name: "Skilled Work" } },
  };
  const AMIT = { ...RINA, id: 71, status: "APPLIED", coverLetter: null, appliedAt: "2026-12-16T19:00:00.000Z", applicant: { ...RINA.applicant, publicId: "u-502", fullName: "Amit Roy", phone: "+919822222222" } }; // 00:30 am IST, 17 Dec
  const OLD = { ...RINA, id: 72, status: "APPLIED", appliedAt: "2026-12-16T12:00:00.000Z", applicant: { ...RINA.applicant, publicId: "u-503", fullName: "Sima Pal" } }; // 16 Dec

  const backend = () => {
    const calls = [];
    server.use(
      http.get(`${API}/admin/job-applications`, ({ request }) => {
        calls.push(Object.fromEntries(new URL(request.url).searchParams.entries()));
        return HttpResponse.json({
          success: true,
          message: "Job applications",
          data: {
            items: [RINA, AMIT, OLD],
            statusCounts: { APPLIED: 2, SHORTLISTED: 1, INTERVIEW: 0, SELECTED: 0, REJECTED: 0, WITHDRAWN: 0 },
            pagination: { page: 1, pageSize: 20, total: 3 },
          },
        });
      })
    );
    return calls;
  };

  it("groups applications by India-time day and shows who applied for which job", async () => {
    backend();
    navigation.reset("/dashboard/job-applications", "");
    renderWithProviders(<JobApplicationsView />);

    const dec17 = await screen.findByRole("region", { name: formatDayHeading("2026-12-17") });
    expect(within(dec17).getByText("Rina Das")).toBeInTheDocument();
    expect(within(dec17).getByText("Amit Roy")).toBeInTheDocument(); // 00:30 IST is still 17 Dec
    expect(within(dec17).getByText("2 applications")).toBeInTheDocument();
    expect(within(dec17).getAllByRole("link", { name: "Cook needed for hotel" })[0]).toHaveAttribute("href", `/dashboard/jobs/${APP_JOB.publicId}`);
    expect(within(dec17).getByRole("link", { name: "+919811111111" })).toHaveAttribute("href", "tel:+919811111111");
    expect(within(dec17).getByText("Shortlisted")).toBeInTheDocument();

    const dec16 = screen.getByRole("region", { name: formatDayHeading("2026-12-16") });
    expect(within(dec16).getByText("Sima Pal")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /All\s*3/ })).toBeInTheDocument();
  });

  it("sends the job, status and date filters from the URL to the API", async () => {
    const calls = backend();
    navigation.reset("/dashboard/job-applications", `job=${APP_JOB.publicId}&status=APPLIED&from=2026-12-01&to=2026-12-19&from_bad=x`);
    renderWithProviders(<JobApplicationsView />);
    expect(await screen.findByText(/Showing applications for/)).toBeInTheDocument();
    expect(calls[0]).toEqual({ page: "1", pageSize: "20", status: "APPLIED", jobPublicId: APP_JOB.publicId, from: "2026-12-01", to: "2026-12-19" });
  });

  it("day helpers use India time", () => {
    expect(istDayKey("2026-12-16T19:00:00.000Z")).toBe("2026-12-17");
    expect(groupByDay([RINA, AMIT, OLD]).map((g) => [g.day, g.items.length])).toEqual([
      ["2026-12-17", 2],
      ["2026-12-16", 1],
    ]);
    expect(formatDayHeading(istDayKey(new Date()))).toBe("Today");
    expect(readApplicationFilters(new URLSearchParams("job=not-a-uuid&from=19-12-2026")).job).toBe("");
  });
});
