"use client";

import { useParams } from "next/navigation";
import { ServiceBookingDetailView } from "./ServiceBookingDetailView";

/** Reads :bookingId from the URL. The backend validates it (400 / 404). */
export function ServiceBookingDetailRoute() {
  const { bookingId } = useParams();
  return <ServiceBookingDetailView key={bookingId} bookingId={String(bookingId)} />;
}
