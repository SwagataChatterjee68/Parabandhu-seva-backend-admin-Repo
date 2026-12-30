"use client";

import { useEffect, useRef, useState } from "react";
import { ExternalLink, FileText, ImageOff, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { UPLOAD_KINDS, fileProblem, isFile } from "@/lib/upload-files";

const THUMB = "size-12 shrink-0 rounded-md object-cover";

function LocalImage({ file, alt }) {
  const ref = useRef(null);
  useEffect(() => {
    const address = URL.createObjectURL(file);
    if (ref.current) ref.current.src = address;
    return () => URL.revokeObjectURL(address);
  }, [file]);
  return <img ref={ref} alt={alt} className={THUMB} />;
}

function Preview({ value, kind, name }) {
  const [failed, setFailed] = useState("");
  if (isFile(value) && value.type.startsWith("image/")) return <LocalImage file={value} alt={`New ${name}`} />;
  const looksLikeImage = kind === "image" || /\.(jpe?g|png|webp)$/i.test(value);
  if (!isFile(value) && looksLikeImage && failed !== value) {
    return <img src={value} alt={`Current ${name}`} className={THUMB} onError={() => setFailed(value)} />;
  }
  const Icon = kind === "image" ? ImageOff : FileText;
  return (
    <span className="flex size-12 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
      <Icon className="size-5" aria-hidden="true" />
    </span>
  );
}

/**
 * Chooses a photo or PDF from the computer. The form uploads it when it is saved.
 * @param {object} props
 * @param {string} props.id id of the file input (for the label)
 * @param {"image"|"document"} props.kind
 * @param {string} props.name what the file is, e.g. "service image"
 * @param {string|File} props.value "" (none), the saved address, or the chosen file
 * @param {(value: string|File) => void} props.onChange
 * @param {boolean} [props.disabled]
 * @param {string} [props.error]
 */
export function FileUploadField({ id, kind, name, value, onChange, disabled = false, error }) {
  const input = useRef(null);
  const [problem, setProblem] = useState("");
  const message = problem || error;

  const choose = (event) => {
    const file = event.target.files?.[0];
    event.target.value = ""; // so the same file can be chosen again
    if (!file) return;
    const reason = fileProblem(file, kind);
    setProblem(reason);
    if (!reason) onChange(file);
  };

  return (
    <div className="grid gap-1.5">
      <input
        ref={input}
        id={id}
        type="file"
        accept={UPLOAD_KINDS[kind].types.join(",")}
        className="sr-only"
        tabIndex={-1}
        disabled={disabled}
        aria-invalid={Boolean(message)}
        onChange={choose}
      />
      <div className="flex items-center gap-3 rounded-lg border border-dashed border-input p-2">
        {value && <Preview value={value} kind={kind} name={name} />}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {isFile(value) && <span className="w-full truncate text-xs text-foreground">{value.name}</span>}
          <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => input.current?.click()} aria-label={`${value ? "Change" : "Choose"} ${name}`}>
            <Upload data-icon="inline-start" aria-hidden="true" />
            {value ? "Change" : "Choose file"}
          </Button>
          {value && !isFile(value) && (
            <Button asChild variant="ghost" size="sm">
              <a href={value} target="_blank" rel="noopener noreferrer" aria-label={`Open ${name}`}>
                <ExternalLink data-icon="inline-start" aria-hidden="true" />
                Open
              </a>
            </Button>
          )}
          {value && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              aria-label={`Remove ${name}`}
              onClick={() => {
                setProblem("");
                onChange("");
              }}
            >
              <X data-icon="inline-start" aria-hidden="true" />
              Remove
            </Button>
          )}
        </div>
      </div>
      {message ? (
        <p role="status" className="text-xs text-destructive">
          {message}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">{UPLOAD_KINDS[kind].hint}</p>
      )}
    </div>
  );
}
