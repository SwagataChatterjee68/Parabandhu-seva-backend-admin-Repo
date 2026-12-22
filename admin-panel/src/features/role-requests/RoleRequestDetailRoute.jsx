"use client";

import { useParams } from "next/navigation";
import { RoleRequestDetailView } from "./RoleRequestDetailView";

/** Reads :userPublicId and :roleKey from the URL. The backend validates both. */
export function RoleRequestDetailRoute() {
  const { userPublicId, roleKey } = useParams();
  const key = String(roleKey).toUpperCase();
  return <RoleRequestDetailView key={`${userPublicId}-${key}`} userPublicId={String(userPublicId)} roleKey={key} />;
}
