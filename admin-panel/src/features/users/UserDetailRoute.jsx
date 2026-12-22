"use client";

import { useParams } from "next/navigation";
import { UserDetailView } from "./UserDetailView";

/** Reads :publicId from the URL. The backend validates it (400 / 404). */
export function UserDetailRoute() {
  const { publicId } = useParams();
  return <UserDetailView key={publicId} publicId={String(publicId)} />;
}
