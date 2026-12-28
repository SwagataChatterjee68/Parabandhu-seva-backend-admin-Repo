"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  cancelServiceBooking,
  completeServiceBooking,
  correctServiceBookingAmount,
  removeServiceBookingReview,
  resolveServiceBookingDispute,
  serviceBookingKeys,
} from "@/lib/api/service-bookings";
import { bookingActionsFor, checkFinalAmount } from "./booking-format";

const ACTIONS = {
  complete: {
    button: "Mark as completed",
    title: "Mark this booking as completed?",
    description: "Use this when the work was done but the provider did not finish it in the app.",
    success: "Booking completed.",
    send: completeServiceBooking,
    amount: true,
  },
  correctAmount: {
    button: "Correct final amount",
    title: "Correct the final amount?",
    description: "The recorded cash payment is corrected too. The old amount stays in the audit log.",
    success: "Final amount corrected.",
    send: correctServiceBookingAmount,
    amount: true,
  },
  resolveDispute: {
    button: "Settle complaint",
    title: "Settle this complaint?",
    description: "Talk to both sides first. The booking becomes completed again with the amount below (0 when nothing has to be paid). A cash payment already recorded is not changed.",
    success: "Complaint settled.",
    send: resolveServiceBookingDispute,
    amount: true,
    allowZero: true,
  },
  removeReview: {
    button: "Remove review",
    title: "Remove this review?",
    description: "Only for abusive or false reviews. The rating is recalculated and the customer cannot review this booking again.",
    success: "Review removed.",
    send: removeServiceBookingReview,
    destructive: true,
    silent: true,
  },
  cancel: {
    button: "Cancel booking",
    title: "Cancel this booking?",
    description: "This cannot be undone. The customer would have to book again.",
    success: "Booking cancelled.",
    send: cancelServiceBooking,
    destructive: true,
  },
};

/** Support actions for one booking; only those its status allows are shown. */
export function BookingActions({ booking }) {
  const queryClient = useQueryClient();
  const [openKey, setOpenKey] = useState(null);
  const [amount, setAmount] = useState("");
  const [amountError, setAmountError] = useState(null);
  const free = booking.pricing?.pricingModel === "FREE";

  const mutation = useMutation({
    mutationFn: ({ key, body }) => ACTIONS[key].send(booking.id, body),
    onSuccess: (data, { key }) => {
      queryClient.setQueryData(serviceBookingKeys.detail(booking.id), data);
      toast.success(ACTIONS[key].success);
      setOpenKey(null);
    },
    onError: (error) => {
      toast.error(error.message);
      // The booking moved on in the meantime: close and show its current state.
      if (error.status === 409) setOpenKey(null);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: serviceBookingKeys.all }),
  });

  const available = bookingActionsFor(booking);
  if (!available.length) return null;

  const open = (key) => {
    setAmount(key === "complete" ? "" : (booking.pricing?.finalAmount ?? ""));
    setAmountError(null);
    setOpenKey(key);
  };
  const action = openKey ? ACTIONS[openKey] : null;
  const askAmount = Boolean(action?.amount) && !free;

  const confirm = (reason) => {
    const error = askAmount ? checkFinalAmount(amount, { allowZero: action.allowZero }) : null;
    setAmountError(error);
    if (error) return;
    mutation.mutate({ key: openKey, body: { reason, ...(askAmount ? { finalAmount: amount.trim() } : {}) } });
  };

  return (
    <div role="group" aria-label="Booking actions" className="flex flex-wrap gap-2">
      {available.map((key) => (
        <Button key={key} type="button" variant={ACTIONS[key].destructive ? "destructive" : "outline"} onClick={() => open(key)}>
          {ACTIONS[key].button}
        </Button>
      ))}

      <ConfirmDialog
        open={Boolean(action)}
        onOpenChange={(next) => !next && setOpenKey(null)}
        title={action?.title ?? ""}
        description={action ? action.silent ? action.description : `${action.description} The customer and the provider are both notified.` : ""}
        confirmLabel={action?.button ?? ""}
        variant={action?.destructive ? "destructive" : "default"}
        pending={mutation.isPending}
        onConfirm={confirm}
        note={{ label: "Reason (the customer and the provider can see it)", required: true, minLength: 5 }}
      >
        {askAmount && (
          <div className="grid gap-1.5">
            <Label htmlFor="booking-final-amount">Final amount ({booking.pricing?.currency ?? "INR"})</Label>
            <Input
              id="booking-final-amount"
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              disabled={mutation.isPending}
              aria-invalid={Boolean(amountError)}
              aria-describedby={amountError ? "booking-final-amount-error" : undefined}
              onChange={(event) => {
                setAmount(event.target.value);
                setAmountError(null);
              }}
            />
            {amountError && (
              <p id="booking-final-amount-error" role="alert" className="text-xs text-destructive">
                {amountError}
              </p>
            )}
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
