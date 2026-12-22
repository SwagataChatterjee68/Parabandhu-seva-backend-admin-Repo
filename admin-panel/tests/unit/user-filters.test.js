import { describe, expect, it } from "vitest";
import {
  formatDate,
  hasUserFilters,
  initials,
  isCalendarDate,
  readRoleRequestFilters,
  readUserFilters,
  toRoleRequestListQuery,
  toUserListQuery,
} from "@/features/users/user-filters";
import { fieldLabel, fieldValue } from "@/features/role-requests/profile-fields";
import { pageCount } from "@/components/common/Pagination";
import { APP_ROLES, APPROVAL_ROLE_KEYS, USER_STATUSES, roleLabel } from "@/constants/users";

const params = (s) => new URLSearchParams(s);

describe("isCalendarDate", () => {
  it("accepts real dates only", () => {
    expect(isCalendarDate("2026-12-07")).toBe(true);
    expect(isCalendarDate("2024-02-29")).toBe(true);
    expect(isCalendarDate("2026-02-29")).toBe(false);
    expect(isCalendarDate("2026-13-01")).toBe(false);
    expect(isCalendarDate("07-12-2026")).toBe(false);
    expect(isCalendarDate("")).toBe(false);
    expect(isCalendarDate(null)).toBe(false);
  });
});

describe("readUserFilters / toUserListQuery", () => {
  it("defaults to no filters, page 1 of 20", () => {
    const filters = readUserFilters(params(""));
    expect(filters).toEqual({ q: "", status: "", role: "", from: "", to: "", sort: "newest", page: 1, pageSize: 20 });
    expect(hasUserFilters(filters)).toBe(false);
    expect(toUserListQuery(filters)).toEqual({ page: 1, pageSize: 20 });
  });

  it("maps valid values to the backend's parameter names", () => {
    const filters = readUserFilters(params("q=%20asha%20&status=ACTIVE&role=rider&from=2026-01-01&to=2026-01-31&page=4&pageSize=10"));
    expect(hasUserFilters(filters)).toBe(true);
    expect(toUserListQuery(filters)).toEqual({
      q: "asha",
      status: "ACTIVE",
      roleKey: "RIDER",
      registeredFrom: "2026-01-01",
      registeredTo: "2026-01-31",
      page: 4,
      pageSize: 10,
    });
  });

  it("drops anything invalid", () => {
    const filters = readUserFilters(params(`q=${"x".repeat(150)}&status=active&role=SUPER_ADMIN&page=abc&pageSize=7`));
    expect(filters.q).toHaveLength(100);
    expect(filters.status).toBe("");
    expect(filters.role).toBe("");
    expect(filters.page).toBe(1);
    expect(filters.pageSize).toBe(20);
  });

  it("only sends a non-default sort", () => {
    expect(toUserListQuery(readUserFilters(params("sort=oldest"))).sort).toBe("oldest");
    expect(toUserListQuery(readUserFilters(params("sort=newest"))).sort).toBeUndefined();
    expect(readUserFilters(params("sort=name")).sort).toBe("newest");
  });

  it("drops an end date before the start date", () => {
    expect(readUserFilters(params("from=2026-03-02&to=2026-03-01"))).toMatchObject({ from: "2026-03-02", to: "" });
  });
});

describe("readRoleRequestFilters", () => {
  it("defaults to the PENDING queue like the backend", () => {
    expect(toRoleRequestListQuery(readRoleRequestFilters(params("")))).toEqual({ status: "PENDING", page: 1, pageSize: 20 });
  });

  it("accepts ALL and the four statuses, case-insensitively", () => {
    for (const s of ["all", "PENDING", "approved", "REJECTED", "Suspended"]) {
      expect(readRoleRequestFilters(params(`status=${s}`)).status).toBe(s.toUpperCase());
    }
    expect(readRoleRequestFilters(params("status=OPEN")).status).toBe("PENDING");
  });

  it("only accepts roles that need approval", () => {
    expect(readRoleRequestFilters(params("role=doctor")).role).toBe("DOCTOR");
    expect(readRoleRequestFilters(params("role=CUSTOMER")).role).toBe("");
    expect(toRoleRequestListQuery(readRoleRequestFilters(params("role=seller&q=ravi&status=ALL")))).toEqual({
      status: "ALL",
      roleKey: "SELLER",
      q: "ravi",
      page: 1,
      pageSize: 20,
    });
  });
});

describe("constants mirror the schema", () => {
  it("has the users.status ENUM and the seeded roles", () => {
    expect(USER_STATUSES).toEqual(["ACTIVE", "PENDING", "SUSPENDED", "DELETED"]);
    expect(APP_ROLES.map((r) => r.key).sort()).toEqual(
      ["ADVOCATE", "CUSTOMER", "DOCTOR", "EMPLOYER", "JOB_SEEKER", "RESTAURANT_OWNER", "RIDER", "SELLER", "SERVICE_PROVIDER"]
    );
  });

  it("approval roles match the backend role policy", async () => {
    const { createRequire } = await import("node:module");
    const require = createRequire(import.meta.url);
    const { PROFILE_ROLES } = require("../../../backend/src/constants/rolePolicy.js");
    expect([...APPROVAL_ROLE_KEYS].sort()).toEqual(Object.keys(PROFILE_ROLES).sort());
  });
});

describe("formatting helpers", () => {
  it("formats and labels safely", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate("not a date")).toBe("—");
    expect(formatDate("2026-12-07T06:30:00.000Z")).toMatch(/2026/);
    expect(initials("Asha Roy")).toBe("AR");
    expect(initials("  asha  ")).toBe("A");
    expect(initials("")).toBe("?");
    expect(roleLabel("JOB_SEEKER")).toBe("Job Seeker");
    expect(roleLabel("NEW_ROLE")).toBe("New Role");
    expect(fieldLabel("registrationNo")).toBe("Registration no");
    expect(fieldLabel("businessName")).toBe("Business name");
    expect(fieldValue("vehicleType", "MOTORCYCLE")).toBe("Motorcycle");
    expect(fieldValue("businessName", "ACME")).toBe("ACME");
    expect(fieldValue("clinicName", null)).toBeNull();
    expect(fieldValue("consultationFee", "500.00")).toBe("500.00");
    expect(pageCount(0, 20)).toBe(1);
    expect(pageCount(41, 20)).toBe(3);
  });
});
