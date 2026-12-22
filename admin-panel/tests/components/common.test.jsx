import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Users } from "lucide-react";
import { StatusBadge, formatStatusLabel } from "@/components/common/StatusBadge";
import { StatCard } from "@/components/common/StatCard";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { PageHeader } from "@/components/common/PageHeader";
import { BrandLogo } from "@/components/common/BrandLogo";
import { formatRoleName, initialsOf } from "@/components/layout/ProfileMenu";
import { formatUptime } from "@/features/system/SystemStatusCard";

describe("StatusBadge", () => {
  it.each([
    ["APPROVED", "success", "Approved"],
    ["PENDING_APPROVAL", "warning", "Pending approval"],
    ["SUSPENDED", "danger", "Suspended"],
    ["DRAFT", "neutral", "Draft"],
    ["SOMETHING_NEW", "neutral", "Something new"],
  ])("%s -> %s", (status, tone, label) => {
    render(<StatusBadge status={status} />);
    const badge = screen.getByText(label);
    expect(badge).toHaveAttribute("data-tone", tone);
  });

  it("formats labels", () => {
    expect(formatStatusLabel("PARTIALLY_REFUNDED")).toBe("Partially refunded");
    expect(formatStatusLabel(undefined)).toBe("");
  });
});

describe("StatCard", () => {
  it("shows the value from props", () => {
    render(<StatCard label="Total Users" value="1,204" icon={Users} />);
    expect(screen.getByText("Total Users")).toBeInTheDocument();
    expect(screen.getByText("1,204")).toBeInTheDocument();
  });

  it("shows a skeleton instead of a number while loading", () => {
    render(<StatCard label="Total Users" value="999" icon={Users} loading />);
    expect(screen.getByLabelText("Loading Total Users")).toBeInTheDocument();
    expect(screen.queryByText("999")).not.toBeInTheDocument();
  });

  it("shows a dash when there is no value", () => {
    render(<StatCard label="Revenue" icon={Users} />);
    expect(screen.getByText("—")).toBeInTheDocument();
  });
});

describe("EmptyState / ErrorState", () => {
  it("renders the empty state text", () => {
    render(<EmptyState title="No users" description="Nothing here yet" />);
    expect(screen.getByRole("heading", { name: "No users" })).toBeInTheDocument();
    expect(screen.getByText("Nothing here yet")).toBeInTheDocument();
  });

  it("shows only the safe message and code, and retries", async () => {
    const onRetry = vi.fn();
    render(<ErrorState error={{ message: "Permission denied", code: "PERMISSION_DENIED" }} onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Permission denied");
    expect(screen.getByText("PERMISSION_DENIED")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe("PageHeader / BrandLogo", () => {
  it("renders the page title as the main heading", () => {
    render(<PageHeader title="Dashboard" description="Overview" actions={<button>Export</button>} />);
    expect(screen.getByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
  });

  it("uses the supplied logo", () => {
    render(<BrandLogo />);
    expect(screen.getByAltText("Para Bandhu Seva logo")).toHaveAttribute("src", "/logo-256.png");
  });
});

describe("formatting helpers", () => {
  it("builds initials", () => {
    expect(initialsOf("Asha Roy")).toBe("AR");
    expect(initialsOf("asha")).toBe("A");
    expect(initialsOf("Anil Kumar Das")).toBe("AD");
    expect(initialsOf("")).toBe("?");
  });

  it("formats admin role names", () => {
    expect(formatRoleName("SUPER_ADMIN")).toBe("Super Admin");
  });

  it("formats uptime", () => {
    expect(formatUptime(42)).toBe("42s");
    expect(formatUptime(125)).toBe("2m");
    expect(formatUptime(3725)).toBe("1h 2m");
    expect(formatUptime(90000)).toBe("1d 1h");
  });
});
