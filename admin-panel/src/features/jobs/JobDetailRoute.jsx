"use client";

import { useParams } from "next/navigation";
import { JobDetailView } from "./JobDetailView";

/** Reads :publicId from the URL. The backend validates it (400 / 404). */
export function JobDetailRoute() {
  const { publicId } = useParams();
  return <JobDetailView key={publicId} publicId={String(publicId)} />;
}
