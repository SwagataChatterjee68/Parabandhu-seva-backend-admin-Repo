import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { ALL_PERMISSION_KEYS, SUPER_ADMIN_ROLE } from "@/constants/permissions";
import { NAV_GROUPS, NAV_ITEMS } from "@/constants/navigation";
import { canAccessNavItem, filterNavigation, hasAnyPermission } from "@/lib/auth/permissions";

const require = createRequire(import.meta.url);
const backend = require("../../../backend/src/constants/adminPermissions.js");

describe("permission catalogue", () => {
  it("mirrors the backend's 22 permission keys exactly (no invented permissions)", () => {
    expect([...ALL_PERMISSION_KEYS].sort()).toEqual([...backend.PERMISSION_KEYS].sort());
    expect(ALL_PERMISSION_KEYS).toHaveLength(22);
    expect(SUPER_ADMIN_ROLE).toBe(backend.SUPER_ADMIN_ROLE);
  });

  it("navigation only references permissions the backend defines", () => {
    const known = new Set(backend.PERMISSION_KEYS);
    for (const item of NAV_ITEMS) {
      for (const key of item.permissions) expect(known.has(key), `${item.key}: ${key}`).toBe(true);
    }
  });

  it("navigation keys and hrefs are unique", () => {
    const keys = NAV_ITEMS.map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
    const hrefs = NAV_ITEMS.map((i) => i.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("applies the approved P5 mapping (page permission OR roles.review; employers via jobs.manage)", () => {
    const byKey = Object.fromEntries(NAV_ITEMS.map((i) => [i.key, i]));
    expect(byKey.doctors.permissions).toEqual(["doctors.manage", "roles.review"]);
    expect(byKey.advocates.permissions).toEqual(["roles.review"]); // the list and the review need exactly this one
    expect(byKey["legal-overview"].permissions).toEqual(["advocates.manage", "roles.review"]);
    for (const key of ["legal-practice-areas", "legal-appointments", "legal-complaints", "legal-settings"]) expect(byKey[key].permissions).toEqual(["advocates.manage"]);
    expect(byKey.providers.permissions).toEqual(["providers.manage", "roles.review"]);
    expect(byKey.sellers.permissions).toEqual(["sellers.manage", "roles.review"]);
    expect(byKey.riders.permissions).toEqual(["riders.manage", "roles.review"]);
    expect(byKey.employers.permissions).toEqual(["jobs.manage", "roles.review"]);
  });
});

describe("hasAnyPermission", () => {
  it("denies when there is no admin", () => {
    expect(hasAnyPermission(null, [])).toBe(false);
    expect(hasAnyPermission(undefined, ["users.view"])).toBe(false);
  });

  it("allows an empty requirement for any signed-in admin", () => {
    expect(hasAnyPermission({ permissions: [], isSuperAdmin: false }, [])).toBe(true);
  });

  it("needs at least one matching permission", () => {
    const access = { permissions: ["users.view"], isSuperAdmin: false };
    expect(hasAnyPermission(access, ["users.view", "users.manage"])).toBe(true);
    expect(hasAnyPermission(access, ["users.manage"])).toBe(false);
  });

  it("only trusts isSuperAdmin === true from the backend", () => {
    expect(hasAnyPermission({ permissions: [], isSuperAdmin: true }, ["wallets.adjust"])).toBe(true);
    expect(hasAnyPermission({ permissions: [], isSuperAdmin: "true" }, ["wallets.adjust"])).toBe(false);
    expect(hasAnyPermission({ permissions: [], roles: ["SUPER_ADMIN"] }, ["wallets.adjust"])).toBe(false);
  });
});

describe("navigation filtering", () => {
  const permissionsItem = NAV_ITEMS.find((i) => i.key === "permissions");

  it("shows super-admin-only items to the Super Admin only", () => {
    const everything = { permissions: [...ALL_PERMISSION_KEYS], isSuperAdmin: false };
    expect(canAccessNavItem(permissionsItem, everything)).toBe(false);
    expect(canAccessNavItem(permissionsItem, { permissions: [], isSuperAdmin: true })).toBe(true);
  });

  it("returns nothing for a signed-out visitor", () => {
    expect(filterNavigation(NAV_GROUPS, null)).toEqual([]);
  });

  it("drops groups with no visible items", () => {
    const groups = filterNavigation(NAV_GROUPS, { permissions: ["audit_logs.view"], isSuperAdmin: false });
    expect(groups.map((g) => g.key)).toEqual(["main", "system"]);
    expect(groups[1].items.map((i) => i.key)).toEqual(["privacy-policy", "audit-logs"]); // the policy is readable by every admin
  });

  it("gives a roles.review admin every role-based review page", () => {
    const groups = filterNavigation(NAV_GROUPS, { permissions: ["roles.review"], isSuperAdmin: false });
    const keys = groups.flatMap((g) => g.items.map((i) => i.key));
    expect(keys).toEqual(
      expect.arrayContaining(["role-requests", "providers", "doctors", "advocates", "riders", "sellers", "employers"])
    );
    expect(keys).not.toContain("users");
    expect(keys).not.toContain("payments");
  });

  it("shows every item to the Super Admin", () => {
    const groups = filterNavigation(NAV_GROUPS, { permissions: [], isSuperAdmin: true });
    expect(groups.flatMap((g) => g.items)).toHaveLength(NAV_ITEMS.length);
  });

  it("does not mutate the shared navigation config", () => {
    const before = NAV_GROUPS.map((g) => g.items.length);
    filterNavigation(NAV_GROUPS, { permissions: [], isSuperAdmin: false });
    expect(NAV_GROUPS.map((g) => g.items.length)).toEqual(before);
  });
});
