"use client";

import Link from "next/link";
import { PERMISSIONS } from "@/constants/permissions";
import { useAdminAccess } from "@/features/auth/AdminSessionProvider";
import { userDetailHref } from "@/features/users/links";
import { hasAnyPermission } from "@/lib/auth/permissions";
import { advocateHref } from "./legal-text";

/** A name, linked to the page that this admin may open. */
export function PersonLink({ person, advocate = false }) {
  const access = useAdminAccess();
  const href = advocate ? advocateHref(person.publicId) : userDetailHref(person.publicId);
  if (!hasAnyPermission(access, [advocate ? PERMISSIONS.ROLES_REVIEW : PERMISSIONS.USERS_VIEW])) return person.fullName;
  return (
    <Link href={href} className="font-medium text-brand-green hover:underline">
      {person.fullName}
    </Link>
  );
}
