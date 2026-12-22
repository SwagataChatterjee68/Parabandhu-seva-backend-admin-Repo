import { LISTING_UNAVAILABLE_REASONS, PRICING_LABELS } from "@/constants/services";
import { serviceCatalogKeys, serviceListingKeys } from "@/lib/api/services";
import { formatServicePrice } from "@/features/services/service-filters";

export const LISTING_SORT_OPTIONS = [
  { value: "updatedAt_desc", label: "Recently updated" },
  { value: "updatedAt_asc", label: "Oldest updated" },
  { value: "createdAt_desc", label: "Newest created" },
  { value: "createdAt_asc", label: "Oldest created" },
];

export const MAX_DECISION_NOTE_LENGTH = 500;

export function providerDisplayName(listing) {
  return listing?.provider?.displayName || listing?.provider?.fullName || "Unknown provider";
}

export function formatPricingModel(model) {
  return PRICING_LABELS[model] ?? model ?? "—";
}

export function formatProviderPrice(listing) {
  if (!listing?.pricing) return "—";
  return formatServicePrice(listing.pricing.basePrice, listing.pricing.currency, listing.pricing.pricingModel);
}

export function formatCatalogDefaultPrice(listing) {
  const dp = listing?.catalog?.defaultPricing;
  if (!dp) return "—";
  return formatServicePrice(dp.price, dp.currency, dp.pricingType);
}

export function canApproveListing(listing) {
  return (
    listing?.status === "PENDING_APPROVAL" &&
    Boolean(listing?.catalog?.eligibleForListings) &&
    listing?.provider?.verificationStatus === "APPROVED"
  );
}

export function canRejectListing(listing) {
  return listing?.status === "PENDING_APPROVAL";
}

export function canDeactivateListing(listing) {
  return listing?.status === "PUBLISHED" || listing?.status === "PAUSED";
}

export function listingIneligibilityReasons(listing) {
  const reasons = [];
  if (listing?.provider && listing.provider.verificationStatus !== "APPROVED") {
    reasons.push("Provider role is not approved");
  }
  const catalogReasons = listing?.catalog?.unavailableReasons ?? [];
  for (const r of catalogReasons) {
    reasons.push(LISTING_UNAVAILABLE_REASONS[r] || r);
  }
  return reasons;
}

export const LISTING_DECISION_DIALOGS = {
  APPROVE: {
    title: (l) => `Approve "${l.title}"?`,
    description: "The listing goes live on the marketplace with the provider's own pricing.",
    confirmLabel: "Approve",
    variant: "default",
    note: { label: "Note for the provider (optional)", maxLength: MAX_DECISION_NOTE_LENGTH },
  },
  REJECT: {
    title: (l) => `Reject "${l.title}"?`,
    description: "The provider can edit the listing and submit it again.",
    confirmLabel: "Reject",
    variant: "destructive",
    note: { label: "Rejection reason (shown to the provider)", maxLength: MAX_DECISION_NOTE_LENGTH, required: true, minLength: 3 },
  },
  DEACTIVATE: {
    title: (l) => `Deactivate "${l.title}"?`,
    description: "The listing is taken off the marketplace (status Rejected) until the provider changes it and it is approved again.",
    confirmLabel: "Deactivate",
    variant: "destructive",
    note: { label: "Reason (shown to the provider)", maxLength: MAX_DECISION_NOTE_LENGTH, required: true, minLength: 3 },
  },
};

export async function invalidateListingQueries(queryClient) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: serviceListingKeys.all }),
    queryClient.invalidateQueries({ queryKey: serviceCatalogKeys.all }),
    queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
  ]);
}

