"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, ExternalLink, Info } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { PageHeader } from "@/components/common/PageHeader";
import { StatusBadge } from "@/components/common/StatusBadge";
import { formatDateTime } from "@/features/users/user-filters";
import { getServiceBooking, serviceBookingKeys } from "@/lib/api/service-bookings";
import { BookingActions } from "./BookingActions";
import {
  BOOKING_STATUS_TONES,
  PAGE_HREF,
  PAGE_TITLE,
  PRICING_TYPE_LABELS,
  actorLabel,
  bookingStatusLabel,
  eventLabel,
  formatBookingPrice,
  mapLink,
  personName,
  providerName,
} from "./booking-format";

function Field({ label, children }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm break-words text-foreground">{children ?? "—"}</dd>
    </div>
  );
}

function BookingStatus({ status }) {
  return <StatusBadge status={status} label={bookingStatusLabel(status)} tone={BOOKING_STATUS_TONES[status]} />;
}

function BackLink() {
  return (
    <Link href={PAGE_HREF} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="size-4" aria-hidden="true" />
      Back to {PAGE_TITLE}
    </Link>
  );
}

const VERIFICATION_LABELS = { APPROVED: "Approved", PENDING: "Pending", REJECTED: "Rejected", SUSPENDED: "Suspended" };
const CANCELLED_BY_LABELS = { CUSTOMER: "Customer", PROVIDER: "Provider", ADMIN: "Admin", SYSTEM: "System" };

const money = (value, currency = "INR") => (value == null ? null : formatBookingPrice({ pricingModel: "FIXED", listedPrice: value, currency }));

/** Read-only event history (service_booking_events), oldest first. */
export function BookingTimeline({ events }) {
  if (!events?.length) return <p className="text-sm text-muted-foreground">No events recorded for this booking.</p>;
  return (
    <ol aria-label="Booking timeline" className="relative space-y-5 border-l border-border pl-5">
      {events.map((e) => (
        <li key={e.id} className="relative">
          <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full bg-brand-green ring-4 ring-background" aria-hidden="true" />
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-foreground">{eventLabel(e.eventType)}</span>
            <span className="flex items-center gap-1.5" aria-label={e.fromStatus ? `From ${bookingStatusLabel(e.fromStatus)} to ${bookingStatusLabel(e.toStatus)}` : `Status ${bookingStatusLabel(e.toStatus)}`}>
              {e.fromStatus && (
                <>
                  <BookingStatus status={e.fromStatus} />
                  <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                </>
              )}
              <BookingStatus status={e.toStatus} />
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {actorLabel(e)} · <time dateTime={e.createdAt}>{formatDateTime(e.createdAt)}</time>
          </p>
          {e.reason && (
            <p className="mt-1 text-sm text-foreground">
              <span className="text-muted-foreground">Reason:</span> {e.reason}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

export function ServiceBookingDetailView({ bookingId }) {
  const detailQuery = useQuery({
    queryKey: serviceBookingKeys.detail(bookingId),
    queryFn: ({ signal }) => getServiceBooking(bookingId, signal),
  });

  if (detailQuery.isLoading) return <LoadingSkeleton count={6} />;
  if (detailQuery.isError) {
    const notFound = detailQuery.error?.status === 404 || detailQuery.error?.status === 400;
    return (
      <div className="space-y-4">
        <BackLink />
        <ErrorState
          title={notFound ? "Booking not found" : "Could not load the booking"}
          error={detailQuery.error}
          onRetry={notFound ? undefined : detailQuery.refetch}
        />
      </div>
    );
  }

  const data = detailQuery.data;
  if (!data?.booking) return null;
  const { booking, serviceSnapshot: service, addressSnapshot: address, events } = data;
  const map = mapLink(address);
  const pricing = booking.pricing ?? {};

  return (
    <div className="space-y-6">
      <BackLink />

      <PageHeader title={`Booking ${booking.bookingCode}`} description={[booking.service?.name, formatDateTime(booking.scheduledAt)].filter(Boolean).join(" · ")} actions={<BookingStatus status={booking.status} />} />

      <p role="note" className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
        <Info className="size-4 shrink-0" aria-hidden="true" />
        The customer and the provider manage the booking in the app. Use the actions here only to settle a problem.
      </p>

      <BookingActions booking={booking} />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Booking information</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-4 sm:grid-cols-3">
                <Field label="Booking code">
                  <span className="font-mono text-xs">{booking.bookingCode}</span>
                </Field>
                <Field label="Status">
                  <BookingStatus status={booking.status} />
                </Field>
                <Field label="Scheduled for">{formatDateTime(booking.scheduledAt)}</Field>
                <Field label="Price">{formatBookingPrice(pricing)}</Field>
                <Field label="Pricing type">{PRICING_TYPE_LABELS[pricing.pricingModel] ?? null}</Field>
                <Field label="Currency">{pricing.currency}</Field>
                {pricing.quotedAmount != null && <Field label="Quoted amount">{money(pricing.quotedAmount, pricing.currency)}</Field>}
                {pricing.finalAmount != null && <Field label="Final amount">{money(pricing.finalAmount, pricing.currency)}</Field>}
                {booking.payment && (
                  <Field label="Cash payment">
                    {booking.payment.status === "PAID" ? `${money(booking.payment.amount, pricing.currency)} received ${formatDateTime(booking.payment.paidAt)}` : "Not confirmed by the provider yet"}
                  </Field>
                )}
                {booking.commission && (
                  <Field label="Platform commission">
                    {`${money(booking.commission.amount, pricing.currency)} (${Number(booking.commission.percent)}%), provider keeps ${money(booking.commission.netAmount, pricing.currency)}`}
                  </Field>
                )}
                <Field label="Created">{formatDateTime(booking.createdAt)}</Field>
                <Field label="Last updated">{formatDateTime(booking.updatedAt)}</Field>
                {booking.respondedAt && <Field label="Provider responded">{formatDateTime(booking.respondedAt)}</Field>}
                {booking.cancelledAt && <Field label="Cancelled">{formatDateTime(booking.cancelledAt)}</Field>}
                {booking.cancelledBy && <Field label="Cancelled by">{CANCELLED_BY_LABELS[booking.cancelledBy] ?? booking.cancelledBy}</Field>}
                {booking.statusReason && <Field label="Reason">{booking.statusReason}</Field>}
              </dl>
              <div className="mt-4">
                <p className="text-xs font-medium text-muted-foreground">Customer note</p>
                <p className="mt-1 text-sm whitespace-pre-wrap text-foreground">{booking.customerNote || "—"}</p>
              </div>
            </CardContent>
          </Card>

          {booking.review && (
            <Card>
              <CardHeader>
                <CardTitle>Customer review</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm font-medium text-foreground">{booking.review.rating} out of 5</p>
                <p className="mt-1 text-sm whitespace-pre-wrap text-foreground">{booking.review.comment || "No comment"}</p>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Service (as booked)</CardTitle>
              <CardDescription>Copied when the booking was made. Later changes to the catalog or listing do not change it.</CardDescription>
            </CardHeader>
            <CardContent>
              {service ? (
                <dl className="grid gap-4 sm:grid-cols-3">
                  <Field label="Service">{service.catalog?.name}</Field>
                  <Field label="Category">{service.category?.name}</Field>
                  <Field label="Listing">{service.listing?.title}</Field>
                  <Field label="Provider name at booking">{service.provider?.displayName}</Field>
                  <Field label="Listed pricing">
                    {service.pricing
                      ? `${PRICING_TYPE_LABELS[service.pricing.pricingModel] ?? service.pricing.pricingModel}${service.pricing.basePrice != null ? ` · ${money(service.pricing.basePrice, service.pricing.currency)}` : ""}`
                      : null}
                  </Field>
                  <Field label="Captured">{formatDateTime(service.capturedAt)}</Field>
                </dl>
              ) : (
                <p className="text-sm text-muted-foreground">No service snapshot was recorded for this booking (made before snapshots existed).</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Event history</CardTitle>
              <CardDescription>Every status change, oldest first.</CardDescription>
            </CardHeader>
            <CardContent>
              <BookingTimeline events={events} />
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Customer</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-3">
                <Field label="Name">{personName(booking.customer)}</Field>
                {booking.customer?.accountStatus && (
                  <Field label="Account">
                    <StatusBadge status={booking.customer.accountStatus} />
                  </Field>
                )}
                {booking.customer?.publicId && (
                  <Field label="Customer ID">
                    <span className="font-mono text-xs">{booking.customer.publicId}</span>
                  </Field>
                )}
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Provider</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-3">
                <Field label="Display name">{providerName(booking.provider)}</Field>
                {booking.provider && !booking.provider.deleted && booking.provider.fullName !== booking.provider.displayName && <Field label="Account name">{booking.provider.fullName}</Field>}
                {booking.provider?.verificationStatus && (
                  <Field label="Verification">
                    <StatusBadge status={booking.provider.verificationStatus} label={VERIFICATION_LABELS[booking.provider.verificationStatus]} />
                  </Field>
                )}
                {booking.provider?.publicId && (
                  <Field label="Provider ID">
                    <span className="font-mono text-xs">{booking.provider.publicId}</span>
                  </Field>
                )}
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Service address (as booked)</CardTitle>
              <CardDescription>The address and contact chosen for the visit.</CardDescription>
            </CardHeader>
            <CardContent>
              {address ? (
                <dl className="grid gap-3">
                  {address.label && <Field label="Label">{address.label}</Field>}
                  <Field label="Contact name">{address.contactName}</Field>
                  <Field label="Contact phone">{address.contactPhone}</Field>
                  <Field label="Address line 1">{address.addressLine1}</Field>
                  <Field label="Locality / area">{address.addressLine2}</Field>
                  {address.landmark && <Field label="Landmark">{address.landmark}</Field>}
                  <Field label="City">{address.city}</Field>
                  <Field label="District">{address.district}</Field>
                  <Field label="State">{address.state}</Field>
                  <Field label="PIN code">{address.postalCode}</Field>
                  <Field label="Country">{address.countryCode}</Field>
                  <Field label="Formatted address">{address.formattedAddress}</Field>
                  <Field label="Coordinates">
                    {map ? (
                      <a href={map} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline">
                        {address.latitude}, {address.longitude}
                        <ExternalLink className="size-3.5" aria-hidden="true" />
                        <span className="sr-only">(open in Google Maps, new tab)</span>
                      </a>
                    ) : null}
                  </Field>
                </dl>
              ) : (
                <p className="text-sm text-muted-foreground">No address snapshot was recorded.</p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
