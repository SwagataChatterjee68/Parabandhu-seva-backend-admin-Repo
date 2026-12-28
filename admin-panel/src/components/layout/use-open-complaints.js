"use client";

import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { listServiceBookings, serviceBookingKeys } from "@/lib/api/service-bookings";

const CHECK_EVERY_MS = 60_000;

/**
 * Bookings with an open customer complaint, checked every minute while the panel is open.
 * A message appears when the number goes up. Undefined until loaded or when not allowed.
 * @param {boolean} enabled the admin may see service bookings
 */
export function useOpenComplaints(enabled) {
  const { data: count } = useQuery({
    queryKey: [...serviceBookingKeys.all, "open-complaints"],
    queryFn: async ({ signal }) => (await listServiceBookings({ page: 1, pageSize: 1 }, signal)).statusCounts.DISPUTED,
    enabled,
    refetchInterval: CHECK_EVERY_MS,
    staleTime: 30_000,
    retry: false,
  });
  const previous = useRef(undefined);
  useEffect(() => {
    if (count === undefined) return;
    if (previous.current !== undefined && count > previous.current) toast.warning("A customer sent a new complaint about a booking.");
    previous.current = count;
  }, [count]);
  return count;
}
