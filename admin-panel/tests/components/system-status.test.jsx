import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { API, server } from "../msw/server";
import { renderWithProviders } from "../utils/render";
import { SystemStatusCard } from "@/features/system/SystemStatusCard";

const ok = (data) => HttpResponse.json({ success: true, message: "ok", data });

function row(label) {
  return screen.getByText(label).closest("li");
}

describe("SystemStatusCard", () => {
  it("shows both services online with real details", async () => {
    server.use(
      http.get(`${API}/health`, () => ok({ status: "ok", uptimeSeconds: 3725, timestamp: "2026-12-07T00:00:00.000Z" })),
      http.get(`${API}/health/db`, () => ok({ status: "connected", database: "parabandhu_seva", version: "10.4.32-MariaDB", responseTimeMs: 3 }))
    );
    renderWithProviders(<SystemStatusCard />);

    expect(await within(row("Backend API")).findByText("Online")).toBeInTheDocument();
    expect(within(row("Backend API")).getByText("Uptime 1h 2m")).toBeInTheDocument();
    expect(await within(row("Database")).findByText("Online")).toBeInTheDocument();
    expect(within(row("Database")).getByText("MariaDB 10.4.32-MariaDB · 3 ms")).toBeInTheDocument();
  });

  it("shows the database as offline with the backend's safe reason", async () => {
    server.use(
      http.get(`${API}/health`, () => ok({ status: "ok", uptimeSeconds: 5 })),
      http.get(`${API}/health/db`, () =>
        HttpResponse.json(
          { success: false, message: "Database connection failed", data: { status: "disconnected", reason: "Database server is not reachable", errorCode: "ECONNREFUSED" } },
          { status: 503 }
        )
      )
    );
    renderWithProviders(<SystemStatusCard />);

    expect(await within(row("Database")).findByText("Offline")).toBeInTheDocument();
    expect(within(row("Database")).getByText("Database server is not reachable")).toBeInTheDocument();
    expect(await within(row("Backend API")).findByText("Online")).toBeInTheDocument();
  });

  it("shows the API as offline when the backend cannot be reached", async () => {
    server.use(
      http.get(`${API}/health`, () => HttpResponse.error()),
      http.get(`${API}/health/db`, () => HttpResponse.error())
    );
    renderWithProviders(<SystemStatusCard />);

    expect(await within(row("Backend API")).findByText("Offline")).toBeInTheDocument();
    expect(within(row("Backend API")).getByText(/Cannot reach the server/)).toBeInTheDocument();
  });

  it("refreshes on demand", async () => {
    let calls = 0;
    server.use(
      http.get(`${API}/health`, () => {
        calls += 1;
        return ok({ status: "ok", uptimeSeconds: calls });
      }),
      http.get(`${API}/health/db`, () => ok({ status: "connected", version: "10.4.32-MariaDB", responseTimeMs: 1 }))
    );
    renderWithProviders(<SystemStatusCard />);
    await within(row("Backend API")).findByText("Uptime 1s");

    await userEvent.click(screen.getByRole("button", { name: "Refresh system status" }));
    expect(await within(row("Backend API")).findByText("Uptime 2s")).toBeInTheDocument();
  });
});
