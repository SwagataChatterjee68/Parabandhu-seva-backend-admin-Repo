"use client";

import { useId, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/**
 * Confirmation step for a sensitive admin action, with an optional note.
 * The dialog stays open (and cannot be dismissed) while the request runs; the
 * caller closes it on success. Errors are shown by the caller (toast).
 *
 * @param {object} props
 * @param {boolean} props.open
 * @param {(open: boolean) => void} props.onOpenChange
 * @param {string} props.title
 * @param {import("react").ReactNode} [props.description]
 * @param {string} props.confirmLabel
 * @param {"default" | "destructive"} [props.variant]
 * @param {boolean} [props.pending]
 * @param {(note: string) => void} props.onConfirm receives the trimmed note ("" when empty)
 * @param {{ label: string, placeholder?: string, maxLength?: number, required?: boolean, minLength?: number }} [props.note]
 *   show a note field; `required` keeps the confirm button disabled until it is filled in
 * @param {boolean} [props.blocked] keeps the confirm button disabled (e.g. until a box is ticked)
 * @param {import("react").ReactNode} [props.children] extra content (e.g. a warning)
 */
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel, variant = "default", pending = false, blocked = false, onConfirm, note, children }) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => (!pending ? onOpenChange(next) : undefined)}>
      <AlertDialogContent className="data-[size=default]:sm:max-w-md">
        {/* Rendered only while open, so the note starts empty every time. */}
        <ConfirmDialogBody
          title={title}
          description={description}
          confirmLabel={confirmLabel}
          variant={variant}
          pending={pending}
          blocked={blocked}
          onConfirm={onConfirm}
          note={note}
        >
          {children}
        </ConfirmDialogBody>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ConfirmDialogBody({ title, description, confirmLabel, variant, pending, blocked, onConfirm, note, children }) {
  const [text, setText] = useState("");
  const noteId = useId();
  const max = note?.maxLength ?? 500;
  const min = note?.required ? (note.minLength ?? 1) : 0;
  const missing = text.trim().length < min;

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending && !blocked && !missing) onConfirm(text.trim());
      }}
    >
      <AlertDialogHeader>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        {description && <AlertDialogDescription>{description}</AlertDialogDescription>}
      </AlertDialogHeader>

      {children}

      {note && (
        <div className="grid gap-1.5">
          <label htmlFor={noteId} className="text-sm font-medium text-foreground">
            {note.label}
          </label>
          <textarea
            id={noteId}
            value={text}
            maxLength={max}
            rows={3}
            disabled={pending}
            required={Boolean(note.required)}
            aria-describedby={`${noteId}-hint`}
            placeholder={note.placeholder}
            onChange={(event) => setText(event.target.value)}
            className="w-full min-w-0 resize-y rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30"
          />
          <div id={`${noteId}-hint`} className="flex justify-between gap-2 text-xs text-muted-foreground" aria-live="polite">
            <span>{note.required ? `Required, at least ${min} characters.` : ""}</span>
            <span className="tabular-nums">
              {text.length}/{max}
            </span>
          </div>
        </div>
      )}

      <AlertDialogFooter>
        <AlertDialogCancel type="button" disabled={pending}>
          Cancel
        </AlertDialogCancel>
        <Button type="submit" variant={variant} disabled={pending || blocked || missing}>
          {pending && <Loader2 data-icon="inline-start" className="animate-spin" aria-hidden="true" />}
          {confirmLabel}
        </Button>
      </AlertDialogFooter>
    </form>
  );
}
