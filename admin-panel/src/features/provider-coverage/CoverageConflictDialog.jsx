"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PERMISSIONS } from "@/constants/permissions";
import { useAdminAccess } from "@/features/auth/AdminSessionProvider";
import { roleRequestHref } from "@/features/users/links";
import { hasAnyPermission } from "@/lib/auth/permissions";
import { RADIUS_SOURCE_LABELS, formatKm } from "./coverage-helpers";
import { RadiusCorrectionDialog } from "./RadiusCorrectionDialog";

/**
 * Shown when an approval is refused with 409 COVERAGE_RADIUS_ABOVE_MAXIMUM.
 * Lists every affected service with its saved radius and the current maximum, and
 * leads to the Admin radius correction. The approval itself is NOT retried here:
 * the admin approves again after correcting, and the backend checks again.
 *
 * @param {object} props
 * @param {ReturnType<typeof import("./coverage-helpers").parseRadiusConflict>} props.conflict
 * @param {string | null | undefined} props.userPublicId the provider (needed for the correction)
 * @param {string} [props.subject] what was being approved, e.g. a listing title
 * @param {() => void} props.onClose
 */
export function CoverageConflictDialog({ conflict, userPublicId, subject, onClose }) {
  const access = useAdminAccess();
  const canCorrect = hasAnyPermission(access, [PERMISSIONS.ROLES_REVIEW]) && Boolean(userPublicId);
  const [editing, setEditing] = useState(null); // service being corrected
  const [corrected, setCorrected] = useState({}); // servicePublicId -> new radius

  if (!conflict) return null;
  const allCorrected = conflict.services.length > 0 && conflict.services.every((s) => s.servicePublicId && corrected[s.servicePublicId] !== undefined);

  return (
    <>
      <Dialog open={!editing} onOpenChange={(open) => (!open ? onClose() : undefined)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="size-5 shrink-0 text-amber-600" aria-hidden="true" />
              Approval blocked: coverage radius too large
            </DialogTitle>
            <DialogDescription>
              {subject ? `${subject} was not approved. ` : "Nothing was approved. "}
              A saved coverage radius is above the current maximum of {formatKm(conflict.maxRadiusKm)}. The radius is never reduced automatically: correct it, then approve again.
            </DialogDescription>
          </DialogHeader>

          <ul className="grid gap-2" aria-label="Services above the maximum radius">
            {conflict.services.map((s, index) => {
              const fixed = s.servicePublicId ? corrected[s.servicePublicId] : undefined;
              return (
                <li key={`${s.servicePublicId ?? "service"}-${s.source ?? ""}-${index}`} className="flex flex-col gap-2 rounded-lg border px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 text-sm">
                    <p className="font-medium text-foreground">{s.serviceName}</p>
                    <p className="text-muted-foreground">
                      Saved radius <span className="font-medium tabular-nums text-destructive">{formatKm(s.savedRadiusKm)}</span> · maximum{" "}
                      <span className="tabular-nums">{formatKm(s.maxRadiusKm)}</span>
                      {s.source && RADIUS_SOURCE_LABELS[s.source] ? ` · ${RADIUS_SOURCE_LABELS[s.source]}` : ""}
                    </p>
                    {fixed !== undefined && (
                      <p className="mt-0.5 flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="size-4" aria-hidden="true" />
                        Corrected to {formatKm(fixed)}
                      </p>
                    )}
                  </div>
                  {canCorrect && s.servicePublicId && fixed === undefined && (
                    <Button type="button" size="sm" variant="outline" onClick={() => setEditing(s)}>
                      <Pencil className="mr-1.5 size-4" aria-hidden="true" />
                      Correct radius
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>

          {!canCorrect && (
            <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
              Only an admin with the role-request review permission can correct a provider&apos;s radius. Ask one to correct it, then approve again.
            </p>
          )}

          {allCorrected && (
            <p role="status" className="rounded-lg bg-brand-green-soft px-3 py-2 text-sm text-foreground">
              All listed radii are corrected. Approve again when you are ready; the server checks the radius again.
            </p>
          )}

          <DialogFooter>
            {canCorrect && userPublicId && (
              <Button asChild variant="ghost">
                <Link href={roleRequestHref(userPublicId, "SERVICE_PROVIDER")}>View provider coverage</Link>
              </Button>
            )}
            <Button type="button" onClick={onClose}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {editing && (
        <RadiusCorrectionDialog
          open
          onOpenChange={(open) => (!open ? setEditing(null) : undefined)}
          userPublicId={userPublicId}
          service={{ publicId: editing.servicePublicId, name: editing.serviceName }}
          savedRadiusKm={editing.savedRadiusKm}
          maxRadiusKm={editing.maxRadiusKm ?? conflict.maxRadiusKm}
          onCorrected={(result) => setCorrected((prev) => ({ ...prev, [editing.servicePublicId]: result?.coverageRadiusKm }))}
        />
      )}
    </>
  );
}
