"use client";

import { useParams } from "next/navigation";
import { ServiceListingDetailView } from "./ServiceListingDetailView";

export function ServiceListingDetailRoute() {
  const params = useParams();
  const id = Array.isArray(params?.id) ? params.id[0] : params?.id;
  return <ServiceListingDetailView listingId={id} />;
}

