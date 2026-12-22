"use client";

import { useParams } from "next/navigation";
import { ServiceDetailView } from "./ServiceDetailView";

/** Reads :publicId from the URL. The backend validates it (400 / 404). */
export function ServiceDetailRoute() {
  const { publicId } = useParams();
  return <ServiceDetailView key={publicId} publicId={String(publicId)} />;
}

